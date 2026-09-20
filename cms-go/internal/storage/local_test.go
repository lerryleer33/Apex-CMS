package storage

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func newLocal(t *testing.T) (*LocalStore, string) {
	t.Helper()
	dir := t.TempDir()
	store, err := NewLocal(dir)
	if err != nil {
		t.Fatalf("NewLocal: %v", err)
	}
	return store, dir
}

func TestLocalPutWritesFileAndReturnsUploadsURL(t *testing.T) {
	store, dir := newLocal(t)
	ctx := context.Background()

	body := "png-bytes"
	url, err := store.Put(ctx, "2026/09/media_1_ab.png", strings.NewReader(body), int64(len(body)), "image/png")
	if err != nil {
		t.Fatalf("Put: %v", err)
	}
	if url != "/uploads/2026/09/media_1_ab.png" {
		t.Errorf("url = %q, want the /uploads contract", url)
	}

	onDisk, err := os.ReadFile(filepath.Join(dir, "2026", "09", "media_1_ab.png"))
	if err != nil {
		t.Fatalf("file missing on disk: %v", err)
	}
	if string(onDisk) != body {
		t.Errorf("disk content = %q, want %q", onDisk, body)
	}
}

func TestLocalDeleteURLRemovesFileAndIgnoresForeignURLs(t *testing.T) {
	store, dir := newLocal(t)
	ctx := context.Background()

	if _, err := store.Put(ctx, "2026/09/a.png", strings.NewReader("x"), 1, "image/png"); err != nil {
		t.Fatalf("Put: %v", err)
	}
	if err := store.DeleteURL(ctx, "/uploads/2026/09/a.png"); err != nil {
		t.Fatalf("DeleteURL: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "2026", "09", "a.png")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("file should be gone, stat err = %v", err)
	}

	// External URLs and repeats must be quiet no-ops.
	if err := store.DeleteURL(ctx, "https://cdn.example.com/whatever.png"); err != nil {
		t.Errorf("external URL should be ignored, got %v", err)
	}
	if err := store.DeleteURL(ctx, "/uploads/2026/09/a.png"); err != nil {
		t.Errorf("deleting twice should succeed, got %v", err)
	}
}

func TestLocalPutRejectsTraversalKeys(t *testing.T) {
	store, dir := newLocal(t)

	if _, err := store.Put(context.Background(), "../../etc/passwd", strings.NewReader("x"), 1, "text/plain"); err == nil {
		t.Fatal("expected traversal key to be rejected")
	}
	if _, err := os.Stat(filepath.Join(dir, "..", "..", "etc", "passwd")); !errors.Is(err, os.ErrNotExist) {
		t.Error("no file should be written outside the storage root")
	}
}

func TestLocalPutRemovesPartialFileOnSizeMismatch(t *testing.T) {
	store, dir := newLocal(t)

	// Advertised size larger than the stream: nothing may be left behind.
	if _, err := store.Put(context.Background(), "2026/09/trunc.png", strings.NewReader("short"), 99, "image/png"); err == nil {
		t.Fatal("expected a size-mismatch error")
	}
	if _, err := os.Stat(filepath.Join(dir, "2026", "09", "trunc.png")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("partial file should have been removed, stat err = %v", err)
	}
}

func TestLocalKeyFromURL(t *testing.T) {
	store, _ := newLocal(t)

	if key, ok := store.KeyFromURL("/uploads/2026/09/a.png"); !ok || key != "2026/09/a.png" {
		t.Errorf("KeyFromURL = (%q, %v), want (2026/09/a.png, true)", key, ok)
	}
	if _, ok := store.KeyFromURL("https://elsewhere.example.com/a.png"); ok {
		t.Error("foreign URL should not map to a key")
	}
}
