// Command fakes3 is a test-only, in-memory S3-compatible endpoint.
//
// It exists so the s3 storage driver can be exercised end to end (real HTTP,
// real minio-go client) without Docker or a MinIO install. It implements just
// enough of the protocol for this app: bucket HEAD/PUT, object PUT/GET/HEAD/
// DELETE — including the aws-chunked de-framing that SigV4 streaming uploads
// require — plus a /_debug/objects endpoint used by the e2e assertions.
//
// Never run this in production.
//
//	PORT=9100 go run ./e2e/fakes3
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type server struct {
	mu      sync.Mutex
	objects map[string][]byte
	types   map[string]string
}

func main() {
	srv := &server{objects: map[string][]byte{}, types: map[string]string{}}
	port := os.Getenv("PORT")
	if port == "" {
		port = "9100"
	}
	addr := "127.0.0.1:" + port
	log.Printf("fake s3 listening on http://%s", addr)
	if err := http.ListenAndServe(addr, srv); err != nil {
		log.Fatal(err)
	}
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	log.Printf("%s %s", r.Method, r.URL.Path)
	path := strings.TrimPrefix(r.URL.Path, "/")

	// Debug endpoint: lets the shell suite assert on bucket contents.
	if path == "_debug/objects" {
		s.mu.Lock()
		keys := make([]string, 0, len(s.objects))
		for k := range s.objects {
			keys = append(keys, k)
		}
		s.mu.Unlock()
		sort.Strings(keys)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"keys": keys})
		return
	}

	// Bucket-level request (HEAD for BucketExists, PUT for MakeBucket).
	if !strings.Contains(path, "/") && path != "" {
		switch r.Method {
		case http.MethodHead:
			w.WriteHeader(http.StatusOK)
		case http.MethodPut:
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
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		s.mu.Lock()
		s.objects[key] = body
		s.types[key] = r.Header.Get("Content-Type")
		s.mu.Unlock()
		w.Header().Set("ETag", fmt.Sprintf("%q", "e"+strconv.Itoa(len(body))))
		w.WriteHeader(http.StatusOK)

	case http.MethodDelete:
		s.mu.Lock()
		delete(s.objects, key)
		delete(s.types, key)
		s.mu.Unlock()
		w.WriteHeader(http.StatusNoContent)

	case http.MethodGet, http.MethodHead:
		s.mu.Lock()
		body, ok := s.objects[key]
		ct := s.types[key]
		s.mu.Unlock()
		if !ok {
			w.Header().Set("Content-Type", "application/xml")
			w.WriteHeader(http.StatusNotFound)
			_, _ = io.WriteString(w, `<?xml version="1.0"?><Error><Code>NoSuchKey</Code><Message>missing</Message></Error>`)
			return
		}
		if ct == "" {
			ct = "application/octet-stream"
		}
		w.Header().Set("Content-Type", ct)
		w.Header().Set("Last-Modified", time.Now().UTC().Format(http.TimeFormat))
		// minio-go's Object.Stat asks for a single byte to read metadata.
		if r.Header.Get("Range") == "bytes=0-0" && len(body) > 0 {
			w.Header().Set("Content-Range", fmt.Sprintf("bytes 0-0/%d", len(body)))
			w.Header().Set("Content-Length", "1")
			w.WriteHeader(http.StatusPartialContent)
			_, _ = w.Write(body[:1])
			return
		}
		w.Header().Set("Content-Length", strconv.Itoa(len(body)))
		w.WriteHeader(http.StatusOK)
		if r.Method != http.MethodHead {
			_, _ = w.Write(body)
		}

	default:
		w.WriteHeader(http.StatusMethodNotAllowed)
	}
}

// readUploadBody de-frames aws-chunked streaming uploads, exactly as a real S3
// server does before persisting the object.
func readUploadBody(r *http.Request) ([]byte, error) {
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		return nil, err
	}
	streaming := strings.HasPrefix(r.Header.Get("X-Amz-Content-Sha256"), "STREAMING-")
	if !streaming && !strings.Contains(r.Header.Get("Content-Encoding"), "aws-chunked") {
		return raw, nil
	}
	var out []byte
	for {
		i := bytes.Index(raw, []byte("\r\n"))
		if i < 0 {
			return nil, fmt.Errorf("malformed chunk header")
		}
		header := string(raw[:i])
		raw = raw[i+2:]
		sizeHex := header
		if semi := strings.IndexByte(header, ';'); semi >= 0 {
			sizeHex = header[:semi]
		}
		size, err := strconv.ParseInt(strings.TrimSpace(sizeHex), 16, 64)
		if err != nil {
			return nil, fmt.Errorf("bad chunk size %q", sizeHex)
		}
		if size == 0 {
			return out, nil
		}
		if int64(len(raw)) < size {
			return nil, fmt.Errorf("truncated chunk")
		}
		out = append(out, raw[:size]...)
		raw = raw[size:]
		if len(raw) >= 2 && raw[0] == '\r' && raw[1] == '\n' {
			raw = raw[2:]
		}
	}
}
