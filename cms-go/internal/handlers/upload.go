package handlers

import (
	"bytes"
	"context"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/middleware"
	"moderncms/internal/store"
)

const maxUploadBytes = 25 << 20 // 25 MB

var allowedUploadExt = map[string]string{
	".jpg":  "image/jpeg",
	".jpeg": "image/jpeg",
	".png":  "image/png",
	".webp": "image/webp",
	".gif":  "image/gif",
	".svg":  "image/svg+xml",
	".pdf":  "application/pdf",
}

var allowedUploadMIME = map[string]bool{
	"image/jpeg":      true,
	"image/png":       true,
	"image/webp":      true,
	"image/gif":       true,
	"image/svg+xml":   true,
	"application/pdf": true,
}

// UploadMedia mirrors POST /api/media/upload (multipart/form-data).
//
// Form fields:
//   - file (required): the binary asset
//   - title, altText, caption, folder, tags (comma-separated): optional metadata
//
// The file is validated (extension + declared MIME + sniffed content), handed
// to the configured storage driver under the key YYYY/MM/<id>.<ext>, and a
// media_assets row is created pointing at the URL the driver returned
// (/uploads/... for local disk, an absolute bucket/CDN URL for S3).
func (d *Deps) UploadMedia(c *gin.Context) {
	if blocked := requireWrite(c); blocked {
		return
	}

	// MaxRequestBodySize: multipart memory threshold + headroom for the 25MB cap.
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxUploadBytes+1<<20)
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		fail(c, http.StatusBadRequest, "file is required (multipart/form-data, field name 'file')")
		return
	}
	defer file.Close()

	if header.Size > maxUploadBytes {
		fail(c, http.StatusRequestEntityTooLarge, fmt.Sprintf("File exceeds the %d MB upload limit", maxUploadBytes>>20))
		return
	}

	// Declared MIME is browser-supplied and advisory; the sniffed content
	// check in storeMedia is authoritative. Only reject known-bad types.
	if mt := header.Header.Get("Content-Type"); mt != "" && !allowedUploadMIME[mt] && mt != "application/octet-stream" {
		fail(c, http.StatusUnsupportedMediaType, "Content-Type "+mt+" is not allowed")
		return
	}

	raw, err := io.ReadAll(io.LimitReader(file, maxUploadBytes+1))
	if err != nil || int64(len(raw)) > maxUploadBytes {
		fail(c, http.StatusRequestEntityTooLarge, fmt.Sprintf("File exceeds the %d MB upload limit", maxUploadBytes>>20))
		return
	}
	asset, status, msg := d.storeMedia(c, header.Filename, raw, mediaMeta{
		Title:   c.PostForm("title"),
		AltText: c.PostForm("altText"),
		Caption: c.PostForm("caption"),
		Folder:  c.PostForm("folder"),
		Tags:    splitTags(c.PostForm("tags")),
	}, c.PostForm("register") != "0")
	if msg != "" {
		fail(c, status, msg)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"success": true, "data": asset})
}

// mediaMeta is the descriptive half of an upload, shared by the multipart
// studio upload and the JSON import agents use.
type mediaMeta struct {
	Title   string
	AltText string
	Caption string
	Folder  string
	Tags    []string
}

// storeMedia validates raw bytes exactly as a studio upload is validated
// (extension, sniffed content, SVG active content), stores them through
// the configured driver, and records the library row unless register is
// false. It returns an HTTP status and message instead of writing the
// response, so both entry points share one pipeline.
func (d *Deps) storeMedia(c *gin.Context, filename string, raw []byte, meta mediaMeta, register bool) (store.MediaAsset, int, string) {
	if int64(len(raw)) > maxUploadBytes {
		return store.MediaAsset{}, http.StatusRequestEntityTooLarge, fmt.Sprintf("File exceeds the %d MB upload limit", maxUploadBytes>>20)
	}
	ext := strings.ToLower(filepath.Ext(filename))
	mimeType, extOK := allowedUploadExt[ext]
	if !extOK {
		return store.MediaAsset{}, http.StatusUnsupportedMediaType, "Unsupported file type. Allowed: jpg, jpeg, png, webp, gif, svg, pdf"
	}
	head := raw
	if len(head) > 512 {
		head = head[:512]
	}
	sniffed := http.DetectContentType(head)
	isSVG := ext == ".svg" && bytes.Contains(bytes.ToLower(head), []byte("<svg"))
	if len(raw) > 0 && !allowedUploadMIME[sniffed] && sniffed != "text/xml; charset=utf-8" && !isSVG {
		return store.MediaAsset{}, http.StatusUnsupportedMediaType, "File content (" + sniffed + ") does not match an allowed asset type"
	}
	// SVG is XML that can carry script. It is served from this origin, so
	// an uploaded <script> or onload handler would run in the studio's
	// origin for whoever opens the file directly. Reject active content
	// at the door; the serving headers (CSP sandbox) are the second line.
	if ext == ".svg" {
		if reason := svgActiveContent(raw); reason != "" {
			return store.MediaAsset{}, http.StatusUnsupportedMediaType, "SVG rejected: " + reason
		}
	}

	var width, height int
	if mimeType != "application/pdf" {
		if img, _, err := image.DecodeConfig(bytes.NewReader(raw)); err == nil {
			width, height = img.Width, img.Height
		}
	}

	now := time.Now().UTC()
	id := "media_" + itoa(now.UnixMilli()) + "_" + randomHex5()
	key := path.Join(now.Format("2006"), now.Format("01"), id+ext)
	fileURL, err := d.Storage.Put(c.Request.Context(), key, bytes.NewReader(raw), int64(len(raw)), mimeType)
	if err != nil {
		return store.MediaAsset{}, http.StatusInternalServerError, "Failed to store file: " + err.Error()
	}

	title := strings.TrimSpace(meta.Title)
	if title == "" {
		base := strings.TrimSuffix(filepath.Base(filename), filepath.Ext(filename))
		title = strings.NewReplacer("-", " ", "_", " ").Replace(base)
	}
	folder := strings.TrimSpace(meta.Folder)
	if folder == "" {
		folder = "general"
	}
	format := strings.TrimPrefix(ext, ".")
	if format == "jpg" {
		format = "jpeg"
	}
	asset := store.MediaAsset{
		ID:              id,
		Filename:        filepath.Base(filename),
		Title:           title,
		AltText:         strings.TrimSpace(meta.AltText),
		Caption:         strings.TrimSpace(meta.Caption),
		URL:             fileURL,
		ThumbnailURL:    fileURL,
		MimeType:        mimeType,
		Size:            int64(len(raw)),
		Width:           width,
		Height:          height,
		AspectRatio:     aspectRatio(width, height),
		Format:          format,
		Folder:          folder,
		Tags:            orDefaultTags(meta.Tags),
		IsWebPConverted: format == "webp",
		UploadedAt:      now,
		UploadedBy:      middleware.UserName(c),
	}
	// register=false stores the file without a library row: the WebP
	// conversion flow uploads the converted file, then records it on the
	// original asset instead of creating a duplicate.
	if !register {
		return asset, http.StatusCreated, ""
	}
	if err := d.Queries.InsertMedia(c.Request.Context(), asset); err != nil {
		_ = d.Storage.Delete(c.Request.Context(), key) // no orphan object without a row
		return store.MediaAsset{}, http.StatusInternalServerError, err.Error()
	}
	return asset, http.StatusCreated, ""
}

// svgActiveContent names the first active-content pattern in an SVG, or
// "" when it is a plain drawing. This is a denylist on purpose: parsing
// and re-serializing SVG safely is a library's job, and rejecting the
// dangerous shapes keeps legitimate icons and illustrations working.
func svgActiveContent(raw []byte) string {
	lower := bytes.ToLower(raw)
	for _, pat := range []struct{ needle, reason string }{
		{"<script", "it contains a <script> element"},
		{"<foreignobject", "it contains a <foreignObject> element"},
		{"javascript:", "it contains a javascript: URL"},
		{"<iframe", "it contains an <iframe> element"},
		{"<embed", "it contains an <embed> element"},
		{"<object", "it contains an <object> element"},
		{"<!entity", "it declares XML entities"},
	} {
		if bytes.Contains(lower, []byte(pat.needle)) {
			return pat.reason
		}
	}
	// Event-handler attributes: onload=, onclick=, onerror=, ...
	for i := 0; i+3 < len(lower); i++ {
		if lower[i] == 'o' && lower[i+1] == 'n' && (i == 0 || lower[i-1] == ' ' || lower[i-1] == '\t' || lower[i-1] == '\n') {
			j := i + 2
			for j < len(lower) && lower[j] >= 'a' && lower[j] <= 'z' {
				j++
			}
			k := j
			for k < len(lower) && (lower[k] == ' ' || lower[k] == '\t') {
				k++
			}
			if j > i+2 && k < len(lower) && lower[k] == '=' {
				return "it contains an event-handler attribute (" + string(lower[i:j]) + ")"
			}
		}
	}
	return ""
}

// ServeUploads serves the local uploads directory file by file. Gin's
// Static would also render a directory listing for /uploads/ itself,
// handing anonymous callers an index of every tenant's files; here a
// directory is a 404 and only real files are served, with headers that
// keep an SVG or PDF from executing in this origin.
func ServeUploads(dir string) gin.HandlerFunc {
	return func(c *gin.Context) {
		key := strings.TrimPrefix(c.Param("key"), "/")
		clean := path.Clean("/" + key)
		full := filepath.Join(dir, filepath.FromSlash(strings.TrimPrefix(clean, "/")))
		if !strings.HasPrefix(full, filepath.Clean(dir)+string(filepath.Separator)) {
			fail(c, http.StatusNotFound, "File not found")
			return
		}
		info, err := os.Stat(full)
		if err != nil || info.IsDir() {
			fail(c, http.StatusNotFound, "File not found")
			return
		}
		UploadSecurityHeaders(c)
		c.File(full)
	}
}

// UploadSecurityHeaders keeps uploaded files inert in this origin: no
// sniffing into another type, and a sandbox CSP so even a scripted SVG
// that predates upload validation cannot run as this site.
func UploadSecurityHeaders(c *gin.Context) {
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Content-Security-Policy", "sandbox")
}

// deleteMediaFile removes the stored object behind a media URL, ignoring errors.
// URLs from elsewhere (external links) are left alone by the storage driver.
// A missing object is not an error, so repeated cleanup stays safe.
func (d *Deps) deleteMediaFile(ctx context.Context, url string) {
	if d.Storage == nil || url == "" {
		return
	}
	_ = d.Storage.DeleteURL(ctx, url)
}

func splitTags(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if t := strings.ToLower(strings.TrimSpace(p)); t != "" {
			out = append(out, t)
		}
	}
	return out
}
