package handlers

import (
	"context"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"mime/multipart"
	"net/http"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/store"
)

// countingReader tracks how many bytes were consumed, so a truncated upload is
// caught even when an object store accepted the advertised size up front.
type countingReader struct {
	r io.Reader
	n int64
}

func (c *countingReader) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	c.n += int64(n)
	return n, err
}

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

	// ---- Validate extension ----
	ext := strings.ToLower(filepath.Ext(header.Filename))
	mimeType, extOK := allowedUploadExt[ext]
	if !extOK {
		fail(c, http.StatusUnsupportedMediaType, "Unsupported file type. Allowed: jpg, jpeg, png, webp, gif, svg, pdf")
		return
	}

	// ---- Validate declared MIME (browser-supplied, advisory) ----
	if mt := header.Header.Get("Content-Type"); mt != "" && !allowedUploadMIME[mt] {
		// Some browsers send generic octet-stream; only reject known-bad types.
		if mt != "application/octet-stream" {
			fail(c, http.StatusUnsupportedMediaType, "Content-Type "+mt+" is not allowed")
			return
		}
	}

	// ---- Sniff actual content (authoritative) ----
	head := make([]byte, 512)
	n, _ := io.ReadFull(file, head)
	sniffed := http.DetectContentType(head)
	if n > 0 {
		if !allowedUploadMIME[sniffed] && sniffed != "text/xml; charset=utf-8" {
			fail(c, http.StatusUnsupportedMediaType, "File content ("+sniffed+") does not match an allowed asset type")
			return
		}
		// SVG sniffed as text/xml is acceptable (it is XML).
	}
	// Rewind for the later image decode pass.
	seeker, canSeek := file.(io.ReadSeeker)
	if !canSeek {
		fail(c, http.StatusInternalServerError, "Upload stream is not seekable")
		return
	}
	if _, err := seeker.Seek(0, io.SeekStart); err != nil {
		fail(c, http.StatusInternalServerError, "Failed to rewind upload stream")
		return
	}

	// ---- Image dimensions (best-effort; PDF/SVG stay 0) ----
	var width, height int
	if mimeType != "application/pdf" {
		if img, _, err := image.DecodeConfig(seeker); err == nil {
			width, height = img.Width, img.Height
		}
		_, _ = seeker.Seek(0, io.SeekStart)
	}

	// ---- Persist through the configured driver: YYYY/MM/<id><ext> ----
	now := time.Now().UTC()
	id := "media_" + itoa(now.UnixMilli()) + "_" + randomHex5()
	key := path.Join(now.Format("2006"), now.Format("01"), id+ext)
	counter := &countingReader{r: file}
	fileURL, err := d.Storage.Put(c.Request.Context(), key, counter, header.Size, mimeType)
	if err != nil {
		fail(c, http.StatusInternalServerError, "Failed to store file: "+err.Error())
		return
	}
	if counter.n != header.Size {
		_ = d.Storage.Delete(c.Request.Context(), key) // don't keep a partial object
		fail(c, http.StatusInternalServerError, "Upload was truncated; please retry")
		return
	}

	// ---- Metadata from form fields ----
	title := strings.TrimSpace(c.PostForm("title"))
	if title == "" {
		base := strings.TrimSuffix(filepath.Base(header.Filename), filepath.Ext(header.Filename))
		title = strings.NewReplacer("-", " ", "_", " ").Replace(base)
	}
	folder := strings.TrimSpace(c.PostForm("folder"))
	if folder == "" {
		folder = "general"
	}
	tags := orDefaultTags(splitTags(c.PostForm("tags")))

	format := strings.TrimPrefix(ext, ".")
	if format == "jpg" {
		format = "jpeg"
	}

	asset := store.MediaAsset{
		ID:              id,
		Filename:        filepath.Base(header.Filename),
		Title:           title,
		AltText:         strings.TrimSpace(c.PostForm("altText")),
		Caption:         strings.TrimSpace(c.PostForm("caption")),
		URL:             fileURL,
		ThumbnailURL:    fileURL,
		MimeType:        mimeType,
		Size:            counter.n,
		Width:           width,
		Height:          height,
		AspectRatio:     aspectRatio(width, height),
		Format:          format,
		Folder:          folder,
		Tags:            tags,
		IsWebPConverted: format == "webp",
		UploadedAt:      now,
		UploadedBy:      middlewareUserName(c),
	}
	if err := d.Queries.InsertMedia(c.Request.Context(), asset); err != nil {
		_ = d.Storage.Delete(c.Request.Context(), key) // no orphan object without a row
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	c.JSON(http.StatusCreated, gin.H{"success": true, "data": asset})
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

// middlewareUserName resolves the acting user's name from the auth context.
func middlewareUserName(c *gin.Context) string {
	if name := c.GetString("userName"); name != "" {
		return name
	}
	if name := c.GetHeader("x-user-name"); name != "" {
		return name
	}
	return "Admin User"
}

// ensure multipart import is used (kept for clarity in signatures)
var _ = multipart.File(nil)
