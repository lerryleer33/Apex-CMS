package handlers

import (
	"encoding/base64"
	"io"
	"net/http"
	"net/url"
	"path"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/introspect"
)

// importMediaBody is the JSON shape agents use to add media without a
// multipart form: either a public URL the server fetches, or the bytes
// themselves base64-encoded. Exactly one of url / dataBase64 is required.
type importMediaBody struct {
	URL        string   `json:"url"`
	DataBase64 string   `json:"dataBase64"`
	Filename   string   `json:"filename"`
	Title      string   `json:"title"`
	AltText    string   `json:"altText"`
	Caption    string   `json:"caption"`
	Folder     string   `json:"folder"`
	Tags       []string `json:"tags"`
	// Context describes where the image will be used; it steers the AI
	// alt text when altText is left empty.
	Context string `json:"context"`
	// AIAltText defaults to true: an empty altText is filled by the
	// configured AI provider (rule-based fallback when none is set).
	// Pass false to keep altText exactly as given, even when empty.
	AIAltText *bool `json:"aiAltText"`
}

// ImportMedia mirrors POST /api/media/import. It exists for MCP agents and
// other API clients that cannot send multipart forms: the same validation
// and storage pipeline as a studio upload runs on the fetched or decoded
// bytes, and the asset lands in the media library with a real URL.
func (d *Deps) ImportMedia(c *gin.Context) {
	// 25 MB of file is ~34 MB of base64; cap before decoding anything.
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 36<<20)
	if blocked := requireWrite(c); blocked {
		return
	}
	var body importMediaBody
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	writeSlowJSON(c, func() (int, gin.H) { return d.importMediaResult(c, body) })
}

func (d *Deps) importMediaResult(c *gin.Context, body importMediaBody) (int, gin.H) {
	raw, filename, status, msg := fetchImportBytes(c, body)
	if msg != "" {
		return status, gin.H{"success": false, "error": msg}
	}

	meta := mediaMeta{
		Title:   body.Title,
		AltText: body.AltText,
		Caption: body.Caption,
		Folder:  body.Folder,
		Tags:    body.Tags,
	}
	altSource := "provided"
	if strings.TrimSpace(meta.AltText) == "" && (body.AIAltText == nil || *body.AIAltText) {
		_, alt := d.aiAltTextResult(c, aiAltTextBody{
			Filename: filename,
			Title:    meta.Title,
			Context:  body.Context,
		})
		data, _ := alt["data"].(gin.H)
		if data != nil {
			meta.AltText = str(data["altText"])
			if strings.TrimSpace(meta.Caption) == "" {
				meta.Caption = str(data["caption"])
			}
			if len(meta.Tags) == 0 {
				meta.Tags = stringList(data["suggestedTags"])
			}
		}
		if meta.AltText != "" {
			altSource = "ai"
			if alt["source"] == "smart_fallback" {
				altSource = "fallback"
			}
		}
	}

	asset, status, msg := d.storeMedia(c, filename, raw, meta, true)
	if msg != "" {
		return status, gin.H{"success": false, "error": msg}
	}
	return http.StatusCreated, okBody(asset, gin.H{"altTextSource": altSource})
}

// fetchImportBytes resolves the two input shapes to raw bytes plus the
// filename that decides the stored extension. URL fetches go through the
// same SSRF guard as webhook and schema import: public addresses only,
// no redirects to private ones, bounded size and time.
func fetchImportBytes(c *gin.Context, body importMediaBody) ([]byte, string, int, string) {
	hasURL := strings.TrimSpace(body.URL) != ""
	hasData := strings.TrimSpace(body.DataBase64) != ""
	if hasURL == hasData {
		return nil, "", http.StatusBadRequest, "pass exactly one of url or dataBase64"
	}
	if hasData {
		raw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(body.DataBase64))
		if err != nil {
			return nil, "", http.StatusBadRequest, "dataBase64 is not valid base64"
		}
		if strings.TrimSpace(body.Filename) == "" {
			return nil, "", http.StatusBadRequest, "filename is required with dataBase64 (its extension decides the asset type)"
		}
		return raw, body.Filename, 0, ""
	}

	// Resolve normalizes the URL (bare host -> https, userinfo dropped)
	// and validates it; fetch the normalized form, never the raw input.
	// Redirects are followed manually, revalidating every hop, because
	// CDN image URLs redirect as a matter of course.
	fetcher := introspect.NewFetcher(introspect.DefaultConfig())
	current := body.URL
	var res *http.Response
	for hop := 0; ; hop++ {
		resolved, err := fetcher.Resolve(c.Request.Context(), current)
		if err != nil {
			return nil, "", http.StatusBadRequest, "url rejected: " + err.Error()
		}
		req, err := http.NewRequestWithContext(c.Request.Context(), http.MethodGet, resolved.String(), nil)
		if err != nil {
			return nil, "", http.StatusBadRequest, "url is not a valid address"
		}
		req.Header.Set("User-Agent", "ApexCMS-MediaImport/1.0")
		req.Header.Set("Accept", "image/*,application/pdf")
		res, err = introspect.PublicHTTPClient(30 * time.Second).Do(req)
		if err != nil {
			return nil, "", http.StatusBadGateway, "could not fetch url: " + err.Error()
		}
		if res.StatusCode >= 300 && res.StatusCode < 400 && res.Header.Get("Location") != "" {
			next := res.Header.Get("Location")
			res.Body.Close()
			if hop >= 3 {
				return nil, "", http.StatusBadGateway, "url redirected too many times"
			}
			if ref, err := url.Parse(next); err == nil && !ref.IsAbs() {
				next = resolved.ResolveReference(ref).String()
			}
			current = next
			continue
		}
		break
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return nil, "", http.StatusBadGateway, "url answered HTTP " + res.Status
	}
	raw, err := io.ReadAll(io.LimitReader(res.Body, maxUploadBytes+1))
	if err == nil && len(raw) == 0 {
		return nil, "", http.StatusBadGateway, "url answered with an empty file"
	}
	if err != nil {
		return nil, "", http.StatusBadGateway, "could not read url response"
	}
	if int64(len(raw)) > maxUploadBytes {
		return nil, "", http.StatusRequestEntityTooLarge, "remote file exceeds the upload limit"
	}
	filename := strings.TrimSpace(body.Filename)
	if filename == "" {
		if u, err := url.Parse(body.URL); err == nil {
			filename = path.Base(u.Path)
		}
	}
	if filename == "" || filename == "." || filename == "/" || !strings.Contains(filename, ".") {
		ext := extForMIME(res.Header.Get("Content-Type"))
		if ext == "" {
			return nil, "", http.StatusBadRequest, "cannot tell the file type from the url; pass filename with an extension"
		}
		filename = "imported" + ext
	}
	return raw, filename, 0, ""
}

func extForMIME(mime string) string {
	mime = strings.TrimSpace(strings.Split(mime, ";")[0])
	for ext, m := range allowedUploadExt {
		if m == mime {
			return ext
		}
	}
	return ""
}

func stringList(v any) []string {
	items, ok := v.([]any)
	if !ok {
		if strs, ok := v.([]string); ok {
			return strs
		}
		return nil
	}
	out := make([]string, 0, len(items))
	for _, item := range items {
		if s := strings.TrimSpace(str(item)); s != "" {
			out = append(out, s)
		}
	}
	return out
}
