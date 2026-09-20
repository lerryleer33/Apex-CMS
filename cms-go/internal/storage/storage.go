// Package storage abstracts where uploaded media lives.
//
// Two drivers are supported, selected at runtime with STORAGE_DRIVER:
//
//	local (default) — files under UPLOAD_DIR, served by the app at /uploads/*
//	s3              — any S3-compatible object store (MinIO, Ceph, R2, AWS S3)
//
// Handlers only ever talk to the Store interface, so switching drivers never
// touches upload logic. Object keys are slash-separated and relative, e.g.
// "2026/09/media_1789876392833_xtphg.png".
package storage

import (
	"context"
	"errors"
	"io"
	"time"
)

// ErrNotFound reports a missing object.
var ErrNotFound = errors.New("storage: object not found")

// Object is a stored object opened for reading.
type Object struct {
	Body        io.ReadCloser
	ContentType string
	Size        int64
	ModTime     time.Time
}

// Store persists media objects and resolves the public URL they are served
// from. Delete operations treat a missing object as success: deleting twice is
// never an error, so retries and cleanup paths stay simple.
type Store interface {
	// Kind identifies the active driver ("local" or "s3") for logs and health.
	Kind() string

	// Put stores body under key (size bytes, contentType) and returns the
	// public URL to serve it from.
	Put(ctx context.Context, key string, body io.Reader, size int64, contentType string) (string, error)

	// Delete removes key.
	Delete(ctx context.Context, key string) error

	// DeleteURL removes the object a public URL points at. URLs this store did
	// not generate (external links, another driver's URLs) are ignored.
	DeleteURL(ctx context.Context, url string) error
}

// Opener is implemented by stores whose objects are not publicly reachable, so
// the app streams them through its own /uploads route instead.
type Opener interface {
	Open(ctx context.Context, key string) (Object, error)
}

// Open is a convenience helper for callers that only have a Store.
func Open(ctx context.Context, s Store, key string) (Object, error) {
	opener, ok := s.(Opener)
	if !ok {
		return Object{}, ErrNotFound
	}
	return opener.Open(ctx, key)
}
