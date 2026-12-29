package middleware

import (
	"compress/gzip"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// gzipWriter compresses text responses. Flush passes through so the
// slow-AI heartbeat still reaches the client.
type gzipWriter struct {
	gin.ResponseWriter
	gz *gzip.Writer
}

func (w *gzipWriter) Write(b []byte) (int, error) {
	if w.Header().Get("Content-Encoding") == "" {
		ct := w.Header().Get("Content-Type")
		if compressible(ct) && w.Status() == http.StatusOK {
			w.Header().Set("Content-Encoding", "gzip")
			w.Header().Del("Content-Length")
			w.gz = gzip.NewWriter(w.ResponseWriter)
		} else {
			w.Header().Set("Content-Encoding", "identity")
		}
	}
	if w.gz != nil {
		return w.gz.Write(b)
	}
	return w.ResponseWriter.Write(b)
}

func (w *gzipWriter) Flush() {
	if w.gz != nil {
		_ = w.gz.Flush()
	}
	w.ResponseWriter.Flush()
}

func compressible(ct string) bool {
	for _, prefix := range []string{"application/json", "text/", "application/javascript", "image/svg+xml", "application/xml"} {
		if strings.HasPrefix(ct, prefix) {
			return true
		}
	}
	return false
}

// Gzip compresses JSON/text/JS/CSS responses when the client accepts
// it. Binary media and range requests pass through untouched.
func Gzip() gin.HandlerFunc {
	return func(c *gin.Context) {
		if !strings.Contains(c.GetHeader("Accept-Encoding"), "gzip") || c.GetHeader("Range") != "" {
			c.Next()
			return
		}
		c.Header("Vary", "Accept-Encoding")
		gw := &gzipWriter{ResponseWriter: c.Writer}
		c.Writer = gw
		c.Next()
		if gw.gz != nil {
			_ = gw.gz.Close()
		}
		// Never leak the internal identity marker.
		if c.Writer.Header().Get("Content-Encoding") == "identity" {
			c.Writer.Header().Del("Content-Encoding")
		}
	}
}

// cacheWriter stamps Cache-Control just before the status line goes
// out, only for 200s.
type cacheWriter struct {
	gin.ResponseWriter
	value string
}

func (w *cacheWriter) WriteHeader(code int) {
	if code == http.StatusOK && w.value != "" {
		w.Header().Set("Cache-Control", w.value)
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *cacheWriter) Write(b []byte) (int, error) {
	if !w.Written() {
		// Gin records the status before anything is written; honour
		// it instead of assuming 200 (a 404 must not become cacheable).
		w.WriteHeader(w.Status())
	}
	return w.ResponseWriter.Write(b)
}

// PublicCache lets CDNs cache anonymous published-content reads for a
// minute (stale while revalidating) and hashed studio assets forever.
// Authenticated requests are never marked cacheable: their responses
// may include drafts.
func PublicCache() gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.Request.Method == http.MethodGet &&
			c.GetHeader("Authorization") == "" && c.GetHeader("x-api-key") == "" && c.Query("apiKey") == "" {
			path := c.Request.URL.Path
			value := ""
			switch {
			case strings.HasPrefix(path, "/assets/"):
				value = "public, max-age=31536000, immutable"
			case strings.HasPrefix(path, "/api/content/"),
				path == "/api/seo/sitemap.xml", path == "/api/seo/robots.txt":
				value = "public, s-maxage=60, stale-while-revalidate=300"
			}
			if value != "" {
				c.Writer = &cacheWriter{ResponseWriter: c.Writer, value: value}
			}
		}
		c.Next()
	}
}
