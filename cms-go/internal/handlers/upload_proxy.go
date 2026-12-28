package handlers

import (
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"moderncms/internal/storage"
)

// UploadProxy streams /uploads/*key out of a storage backend whose objects are
// not publicly reachable (an S3/MinIO bucket without public read access).
//
// It exists so switching to object storage needs no reverse-proxy or bucket
// policy changes: this server keeps honouring the /uploads/... URLs it hands
// out. When S3_PUBLIC_BASE_URL is set, media is fetched straight from the
// bucket/CDN instead and this route only serves URLs written before the switch.
func UploadProxy(store storage.Store) gin.HandlerFunc {
	return func(c *gin.Context) {
		key := strings.TrimPrefix(c.Param("key"), "/")
		obj, err := storage.Open(c.Request.Context(), store, key)
		if err != nil {
			if errors.Is(err, storage.ErrNotFound) {
				fail(c, http.StatusNotFound, "File not found")
				return
			}
			fail(c, http.StatusBadGateway, "Storage error: "+err.Error())
			return
		}
		defer obj.Body.Close()

		contentType := obj.ContentType
		if contentType == "" {
			contentType = "application/octet-stream"
		}
		// Object keys embed a unique id, so the bytes behind a key never change.
		UploadSecurityHeaders(c)
		c.Header("Cache-Control", "public, max-age=31536000, immutable")
		c.Header("Content-Type", contentType)
		if obj.Size > 0 {
			c.Header("Content-Length", strconv.FormatInt(obj.Size, 10))
		}
		if !obj.ModTime.IsZero() {
			c.Header("Last-Modified", obj.ModTime.UTC().Format(http.TimeFormat))
		}
		if c.Request.Method == http.MethodHead {
			c.Status(http.StatusOK)
			return
		}
		c.Status(http.StatusOK)
		_, _ = io.Copy(c.Writer, obj.Body)
	}
}
