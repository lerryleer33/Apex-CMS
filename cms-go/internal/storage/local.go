package storage

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// URLPrefix is the route the app serves stored media from.
const URLPrefix = "/uploads/"

// LocalStore keeps objects as files under Dir — the default driver, and the
// behaviour every previous release had.
type LocalStore struct {
	Dir string
}

// NewLocal builds a disk-backed store rooted at dir.
func NewLocal(dir string) (*LocalStore, error) {
	if strings.TrimSpace(dir) == "" {
		dir = "uploads"
	}
	return &LocalStore{Dir: dir}, nil
}

func (s *LocalStore) Kind() string { return DriverLocal }

// Put writes the object and returns its /uploads/... URL. A partial write never
// survives: the file is removed when the copy fails or the byte count differs.
func (s *LocalStore) Put(_ context.Context, key string, body io.Reader, size int64, _ string) (string, error) {
	clean, err := cleanKey(key)
	if err != nil {
		return "", err
	}
	abs := filepath.Join(s.Dir, filepath.FromSlash(clean))
	if err := os.MkdirAll(filepath.Dir(abs), 0o755); err != nil {
		return "", fmt.Errorf("create upload directory: %w", err)
	}
	out, err := os.Create(abs)
	if err != nil {
		return "", fmt.Errorf("create file: %w", err)
	}
	written, copyErr := io.Copy(out, body)
	closeErr := out.Close()
	if copyErr != nil || closeErr != nil {
		_ = os.Remove(abs)
		return "", fmt.Errorf("write file: %v", errors.Join(copyErr, closeErr))
	}
	if size >= 0 && written != size {
		_ = os.Remove(abs)
		return "", fmt.Errorf("stored %d bytes, expected %d", written, size)
	}
	return URLPrefix + clean, nil
}

// Delete removes a key. A missing file is not an error.
func (s *LocalStore) Delete(_ context.Context, key string) error {
	clean, err := cleanKey(key)
	if err != nil {
		return nil // not a key this store could have written
	}
	if err := os.Remove(filepath.Join(s.Dir, filepath.FromSlash(clean))); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// DeleteURL removes the file a /uploads/... URL points at, ignoring anything
// else (external URLs are not ours to delete).
func (s *LocalStore) DeleteURL(ctx context.Context, url string) error {
	key, ok := s.KeyFromURL(url)
	if !ok {
		return nil
	}
	return s.Delete(ctx, key)
}

// KeyFromURL maps a locally served URL back to its key.
func (s *LocalStore) KeyFromURL(url string) (string, bool) {
	url = stripQuery(url)
	if !strings.HasPrefix(url, URLPrefix) {
		return "", false
	}
	return strings.TrimPrefix(url, URLPrefix), true
}

// cleanKey normalizes a relative object key and rejects traversal attempts.
func cleanKey(key string) (string, error) {
	k := strings.TrimPrefix(strings.TrimSpace(key), "/")
	if k == "" {
		return "", errors.New("storage: empty object key")
	}
	if strings.Contains(k, "..") {
		return "", errors.New("storage: object key must not contain '..'")
	}
	return path.Clean(k), nil
}

func stripQuery(u string) string {
	if i := strings.IndexAny(u, "?#"); i >= 0 {
		return u[:i]
	}
	return u
}
