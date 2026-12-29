package middleware

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func perfRouter() *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(PublicCache(), Gzip())
	r.GET("/api/content/posts", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"data": strings.Repeat("x", 1000)})
	})
	r.GET("/api/content/missing", func(c *gin.Context) {
		c.JSON(http.StatusNotFound, gin.H{"error": "nope"})
	})
	r.GET("/assets/app-abc.js", func(c *gin.Context) {
		c.Data(http.StatusOK, "application/javascript", []byte("console.log(1)"))
	})
	return r
}

func TestGzipAndPublicCache(t *testing.T) {
	r := perfRouter()

	req := httptest.NewRequest(http.MethodGet, "/api/content/posts", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("expected gzip, got %q", rec.Header().Get("Content-Encoding"))
	}
	if !strings.Contains(rec.Header().Get("Cache-Control"), "s-maxage=60") {
		t.Fatalf("expected public cache, got %q", rec.Header().Get("Cache-Control"))
	}
	gz, err := gzip.NewReader(rec.Body)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(gz)
	if !strings.Contains(string(body), strings.Repeat("x", 100)) {
		t.Fatal("gunzipped body wrong")
	}

	// Authenticated: never cacheable.
	req = httptest.NewRequest(http.MethodGet, "/api/content/posts", nil)
	req.Header.Set("Authorization", "Bearer x")
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Header().Get("Cache-Control") != "" {
		t.Fatalf("auth response must not be cacheable, got %q", rec.Header().Get("Cache-Control"))
	}

	// 404: not cached.
	req = httptest.NewRequest(http.MethodGet, "/api/content/missing", nil)
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Header().Get("Cache-Control") != "" {
		t.Fatalf("404 must not be cached, got %q", rec.Header().Get("Cache-Control"))
	}

	// Hashed assets: immutable.
	req = httptest.NewRequest(http.MethodGet, "/assets/app-abc.js", nil)
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if !strings.Contains(rec.Header().Get("Cache-Control"), "immutable") {
		t.Fatalf("asset cache wrong: %q", rec.Header().Get("Cache-Control"))
	}
}
