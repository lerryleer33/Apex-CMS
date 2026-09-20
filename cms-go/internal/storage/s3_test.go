package storage

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeS3 is a tiny protocol-level S3 endpoint: enough for the minio-go client's
// HEAD bucket, PUT object, ranged GET (Stat), HEAD and DELETE calls. It stores
// bytes in memory and records every request so tests can assert on the wire.
type fakeS3 struct {
	mu           sync.Mutex
	bucketExists bool
	objects      map[string][]byte
	contentTypes map[string]string
	requests     []string
	authHeaders  []string
}

func newFakeS3() *fakeS3 {
	return &fakeS3{
		bucketExists: true,
		objects:      map[string][]byte{},
		contentTypes: map[string]string{},
	}
}

func (f *fakeS3) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	f.requests = append(f.requests, r.Method+" "+r.URL.Path)
	f.authHeaders = append(f.authHeaders, r.Header.Get("Authorization"))
	f.mu.Unlock()

	path := strings.TrimPrefix(r.URL.Path, "/")

	// Bucket-level request (no key).
	if !strings.Contains(path, "/") {
		switch r.Method {
		case http.MethodHead:
			if f.bucketExists {
				w.WriteHeader(http.StatusOK)
				return
			}
			w.WriteHeader(http.StatusNotFound)
		case http.MethodPut: // MakeBucket
			f.mu.Lock()
			f.bucketExists = true
			f.mu.Unlock()
			w.WriteHeader(http.StatusOK)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
		return
	}

	key := path[strings.Index(path, "/")+1:]
	switch r.Method {
	case http.MethodPut:
		body, err := readUploadBody(r)
		if err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		f.mu.Lock()
		f.objects[key] = body
		f.contentTypes[key] = r.Header.Get("Content-Type")
		f.mu.Unlock()
		w.Header().Set("ETag", fmt.Sprintf("%q", "e"+strconv.Itoa(len(body))))
		w.WriteHeader(http.StatusOK)

	case http.MethodDelete:
		f.mu.Lock()
		delete(f.objects, key)
		delete(f.contentTypes, key)
		f.mu.Unlock()
		w.WriteHeader(http.StatusNoContent)

	case http.MethodGet, http.MethodHead:
		f.mu.Lock()
		body, ok := f.objects[key]
		ct := f.contentTypes[key]
		f.mu.Unlock()
		if !ok {
			w.Header().Set("Content-Type", "application/xml")
			w.WriteHeader(http.StatusNotFound)
			_, _ = io.WriteString(w, `<?xml version="1.0"?><Error><Code>NoSuchKey</Code><Message>missing</Message></Error>`)
			return
		}
		w.Header().Set("Content-Type", ct)
		w.Header().Set("Last-Modified", time.Now().UTC().Format(http.TimeFormat))
		// minio-go's Object.Stat issues a ranged GET for metadata only.
		if r.Header.Get("Range") == "bytes=0-0" && len(body) > 0 {
			w.Header().Set("Content-Range", fmt.Sprintf("bytes 0-0/%d", len(body)))
			w.Header().Set("Content-Length", "1")
			w.WriteHeader(http.StatusPartialContent)
			_, _ = w.Write(body[:1])
			return
		}
		w.Header().Set("Content-Length", strconv.Itoa(len(body)))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(body)
	}
}

// readUploadBody returns the object bytes from an upload request. minio-go
// signs uploads with a streaming SigV4 payload, so the body arrives
// aws-chunked; a real S3 server de-chunks before storing, and the fake has to
// do the same or assertions would compare against framing bytes.
func readUploadBody(r *http.Request) ([]byte, error) {
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		return nil, err
	}
	streaming := strings.HasPrefix(r.Header.Get("X-Amz-Content-Sha256"), "STREAMING-")
	if !streaming && !strings.Contains(r.Header.Get("Content-Encoding"), "aws-chunked") {
		return raw, nil
	}
	return dechunk(raw)
}

// dechunk strips SigV4 streaming chunk framing:
//
//	<hex-size>;chunk-signature=<sig>\r\n<data>\r\n … 0;chunk-signature=<sig>\r\n\r\n
func dechunk(raw []byte) ([]byte, error) {
	var out []byte
	for {
		i := bytes.Index(raw, []byte("\r\n"))
		if i < 0 {
			return nil, errors.New("malformed chunk header")
		}
		header := string(raw[:i])
		raw = raw[i+2:]
		sizeHex := header
		if semi := strings.IndexByte(header, ';'); semi >= 0 {
			sizeHex = header[:semi]
		}
		size, err := strconv.ParseInt(strings.TrimSpace(sizeHex), 16, 64)
		if err != nil {
			return nil, fmt.Errorf("bad chunk size %q: %w", sizeHex, err)
		}
		if size == 0 {
			return out, nil // final chunk
		}
		if int64(len(raw)) < size {
			return nil, errors.New("truncated chunk")
		}
		out = append(out, raw[:size]...)
		raw = raw[size:]
		if len(raw) >= 2 && raw[0] == '\r' && raw[1] == '\n' {
			raw = raw[2:]
		}
	}
}

func (f *fakeS3) recorded() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.requests...)
}

func (f *fakeS3) object(key string) ([]byte, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	b, ok := f.objects[key]
	return b, ok
}

func newS3TestStore(t *testing.T, fake *fakeS3, tweak func(*S3Config)) *S3Store {
	t.Helper()
	srv := httptest.NewServer(fake)
	t.Cleanup(srv.Close)

	cfg := S3Config{
		Endpoint:     strings.TrimPrefix(srv.URL, "http://"),
		Secure:       false,
		Region:       "us-east-1",
		Bucket:       "media",
		AccessKey:    "test-access-key",
		SecretKey:    "test-secret-key",
		UsePathStyle: true,
		CreateBucket: true,
	}
	if tweak != nil {
		tweak(&cfg)
	}
	store, err := NewS3(cfg)
	if err != nil {
		t.Fatalf("NewS3: %v", err)
	}
	return store
}

func TestS3PutUploadsObjectAndSignsRequest(t *testing.T) {
	fake := newFakeS3()
	store := newS3TestStore(t, fake, nil)
	ctx := context.Background()

	body := []byte("\x89PNG fake bytes")
	url, err := store.Put(ctx, "2026/09/media_1_ab.png", strings.NewReader(string(body)), int64(len(body)), "image/png")
	if err != nil {
		t.Fatalf("Put: %v", err)
	}
	if url != "/uploads/2026/09/media_1_ab.png" {
		t.Errorf("url = %q, want the /uploads fallback when no public base is set", url)
	}
	if store.Kind() != DriverS3 {
		t.Errorf("Kind = %q, want %q", store.Kind(), DriverS3)
	}

	stored, ok := fake.object("2026/09/media_1_ab.png")
	if !ok || string(stored) != string(body) {
		t.Errorf("bucket object = %q (present=%v), want the uploaded bytes", stored, ok)
	}

	var sawPut bool
	for _, req := range fake.recorded() {
		if req == "PUT /media/2026/09/media_1_ab.png" {
			sawPut = true
		}
	}
	if !sawPut {
		t.Errorf("expected a path-style PUT to the bucket, saw %v", fake.recorded())
	}
	for _, auth := range fake.authHeaders {
		if auth != "" && !strings.HasPrefix(auth, "AWS4-HMAC-SHA256 ") {
			t.Errorf("request should be SigV4-signed, got %q", auth)
		}
	}
}

func TestS3URLAndKeyMapping(t *testing.T) {
	cases := []struct {
		name       string
		prefix     string
		publicBase string
		wantURL    string
		wantStored string
	}{
		{"proxied, no prefix", "", "", "/uploads/2026/09/a.png", "2026/09/a.png"},
		{"public base", "", "https://cdn.example.com", "https://cdn.example.com/2026/09/a.png", "2026/09/a.png"},
		{"public base with prefix", "cms/", "https://cdn.example.com/media", "https://cdn.example.com/media/cms/2026/09/a.png", "cms/2026/09/a.png"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			fake := newFakeS3()
			store := newS3TestStore(t, fake, func(c *S3Config) {
				c.Prefix = tc.prefix
				c.PublicBase = tc.publicBase
			})

			url, err := store.Put(context.Background(), "2026/09/a.png", strings.NewReader("x"), 1, "image/png")
			if err != nil {
				t.Fatalf("Put: %v", err)
			}
			if url != tc.wantURL {
				t.Errorf("url = %q, want %q", url, tc.wantURL)
			}
			if _, ok := fake.object(tc.wantStored); !ok {
				t.Errorf("object not stored under %q", tc.wantStored)
			}

			key, ok := store.KeyFromURL(url)
			if !ok || key != "2026/09/a.png" {
				t.Errorf("KeyFromURL(%q) = (%q, %v), want the original key", url, key, ok)
			}
			if _, ok := store.KeyFromURL("https://elsewhere.example.com/a.png"); ok {
				t.Error("foreign URL should not map to a key")
			}
		})
	}
}

func TestS3DeleteURLRemovesMappedObjectOnly(t *testing.T) {
	fake := newFakeS3()
	store := newS3TestStore(t, fake, func(c *S3Config) {
		c.Prefix = "media/"
		c.PublicBase = "https://cdn.example.com"
	})
	ctx := context.Background()

	url, err := store.Put(ctx, "2026/09/gone.png", strings.NewReader("x"), 1, "image/png")
	if err != nil {
		t.Fatalf("Put: %v", err)
	}
	if err := store.DeleteURL(ctx, url); err != nil {
		t.Fatalf("DeleteURL: %v", err)
	}
	if _, ok := fake.object("media/2026/09/gone.png"); ok {
		t.Error("object should have been removed from the bucket")
	}

	before := len(fake.recorded())
	if err := store.DeleteURL(ctx, "https://cdn.example.com.br/not-ours.png"); err != nil {
		t.Fatalf("foreign URL should be ignored, got %v", err)
	}
	if after := len(fake.recorded()); after != before {
		t.Errorf("foreign URL triggered %d extra request(s)", after-before)
	}
}

func TestS3OpenStreamsObjectAndReportsMissing(t *testing.T) {
	fake := newFakeS3()
	store := newS3TestStore(t, fake, nil)
	ctx := context.Background()

	body := "served-through-the-app"
	if _, err := store.Put(ctx, "2026/09/a.png", strings.NewReader(body), int64(len(body)), "image/png"); err != nil {
		t.Fatalf("Put: %v", err)
	}

	obj, err := store.Open(ctx, "2026/09/a.png")
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer obj.Body.Close()
	got, err := io.ReadAll(obj.Body)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if string(got) != body {
		t.Errorf("body = %q, want %q", got, body)
	}
	if obj.ContentType != "image/png" {
		t.Errorf("content type = %q, want image/png", obj.ContentType)
	}
	if obj.Size != int64(len(body)) {
		t.Errorf("size = %d, want %d", obj.Size, len(body))
	}

	if _, err := store.Open(ctx, "2026/09/missing.png"); !errors.Is(err, ErrNotFound) {
		t.Errorf("missing object error = %v, want ErrNotFound", err)
	}
}

func TestS3CreatesMissingBucketOnlyWhenAllowed(t *testing.T) {
	fake := newFakeS3()
	fake.bucketExists = false

	store := newS3TestStore(t, fake, nil)
	if _, err := store.Put(context.Background(), "2026/09/a.png", strings.NewReader("x"), 1, "image/png"); err != nil {
		t.Fatalf("Put after bucket bootstrap: %v", err)
	}

	missingAgain := newFakeS3()
	missingAgain.bucketExists = false
	if _, err := newS3TestStoreErr(missingAgain, false); err == nil {
		t.Error("NewS3 should fail when the bucket is missing and creation is disabled")
	}
}

// newS3TestStoreErr builds a store with bucket creation disabled and returns
// its construction error, mirroring NewS3 failure at boot.
func newS3TestStoreErr(fake *fakeS3, create bool) (*S3Store, error) {
	srv := httptest.NewServer(fake)
	defer srv.Close()
	return NewS3(S3Config{
		Endpoint:     strings.TrimPrefix(srv.URL, "http://"),
		Region:       "us-east-1",
		Bucket:       "media",
		AccessKey:    "k",
		SecretKey:    "s",
		UsePathStyle: true,
		CreateBucket: create,
	})
}
