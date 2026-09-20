package storage

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

// S3Store keeps objects in any S3-compatible bucket (MinIO, Ceph, R2, AWS S3).
//
// URLs come in two flavours, decided by S3_PUBLIC_BASE_URL:
//   - set   → absolute URLs pointing straight at the bucket/CDN; clients fetch
//     media without touching this server
//   - unset → /uploads/<key> URLs streamed through this server, so a private
//     bucket works with no extra reverse-proxy configuration
type S3Store struct {
	client *minio.Client
	cfg    S3Config
}

// NewS3 connects to the endpoint and makes sure the bucket exists.
func NewS3(cfg S3Config) (*S3Store, error) {
	client, err := minio.New(cfg.Endpoint, &minio.Options{
		Creds:        credentials.NewStaticV4(cfg.AccessKey, cfg.SecretKey, ""),
		Secure:       cfg.Secure,
		Region:       cfg.Region,
		BucketLookup: bucketLookup(cfg.UsePathStyle),
	})
	if err != nil {
		return nil, fmt.Errorf("s3 client: %w", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	exists, err := client.BucketExists(ctx, cfg.Bucket)
	if err != nil {
		return nil, fmt.Errorf("s3 bucket %q unreachable at %s: %w", cfg.Bucket, cfg.Endpoint, err)
	}
	if !exists {
		if !cfg.CreateBucket {
			return nil, fmt.Errorf("s3 bucket %q does not exist (S3_CREATE_BUCKET=false)", cfg.Bucket)
		}
		if err := client.MakeBucket(ctx, cfg.Bucket, minio.MakeBucketOptions{Region: cfg.Region}); err != nil {
			return nil, fmt.Errorf("s3 create bucket %q: %w", cfg.Bucket, err)
		}
		log.Printf("[storage] created s3 bucket %q at %s", cfg.Bucket, cfg.Endpoint)
	}
	return &S3Store{client: client, cfg: cfg}, nil
}

func bucketLookup(pathStyle bool) minio.BucketLookupType {
	if pathStyle {
		return minio.BucketLookupPath
	}
	return minio.BucketLookupDNS
}

func (s *S3Store) Kind() string { return DriverS3 }

// URL builds the public URL for a key.
func (s *S3Store) URL(key string) string {
	if s.cfg.PublicBase != "" {
		return s.cfg.PublicBase + "/" + s.cfg.Prefix + key
	}
	return URLPrefix + key
}

// Put uploads the object and returns the URL that serves it.
func (s *S3Store) Put(ctx context.Context, key string, body io.Reader, size int64, contentType string) (string, error) {
	clean, err := cleanKey(key)
	if err != nil {
		return "", err
	}
	_, err = s.client.PutObject(ctx, s.cfg.Bucket, s.cfg.Prefix+clean, body, size,
		minio.PutObjectOptions{ContentType: contentType})
	if err != nil {
		return "", fmt.Errorf("s3 put: %w", err)
	}
	return s.URL(clean), nil
}

// Delete removes an object. S3 answers 204 for missing keys, so deletion stays
// idempotent without extra lookups.
func (s *S3Store) Delete(ctx context.Context, key string) error {
	clean, err := cleanKey(key)
	if err != nil {
		return nil
	}
	if err := s.client.RemoveObject(ctx, s.cfg.Bucket, s.cfg.Prefix+clean, minio.RemoveObjectOptions{}); err != nil {
		return fmt.Errorf("s3 delete: %w", err)
	}
	return nil
}

// DeleteURL removes the object a URL points at, ignoring URLs from elsewhere.
func (s *S3Store) DeleteURL(ctx context.Context, url string) error {
	key, ok := s.KeyFromURL(url)
	if !ok {
		return nil
	}
	return s.Delete(ctx, key)
}

// KeyFromURL reverses URL for keys this store generated, accepting both the
// absolute (public base) and relative (/uploads) forms.
func (s *S3Store) KeyFromURL(url string) (string, bool) {
	url = stripQuery(url)
	if s.cfg.PublicBase != "" && strings.HasPrefix(url, s.cfg.PublicBase+"/") {
		stored := strings.TrimPrefix(url, s.cfg.PublicBase+"/")
		return strings.TrimPrefix(stored, s.cfg.Prefix), true
	}
	if strings.HasPrefix(url, URLPrefix) {
		return strings.TrimPrefix(url, URLPrefix), true
	}
	return "", false
}

// Open streams an object; used by the /uploads proxy route.
func (s *S3Store) Open(ctx context.Context, key string) (Object, error) {
	clean, err := cleanKey(key)
	if err != nil {
		return Object{}, ErrNotFound
	}
	obj, err := s.client.GetObject(ctx, s.cfg.Bucket, s.cfg.Prefix+clean, minio.GetObjectOptions{})
	if err != nil {
		return Object{}, err
	}
	// Stat performs the HEAD that surfaces missing objects and metadata.
	info, err := obj.Stat()
	if err != nil {
		_ = obj.Close()
		if isNotFound(err) {
			return Object{}, ErrNotFound
		}
		return Object{}, err
	}
	return Object{
		Body:        obj,
		ContentType: info.ContentType,
		Size:        info.Size,
		ModTime:     info.LastModified,
	}, nil
}

func isNotFound(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, ErrNotFound) {
		return true
	}
	resp := minio.ToErrorResponse(err)
	return resp.StatusCode == http.StatusNotFound || resp.Code == "NoSuchKey" || resp.Code == "NoSuchBucket"
}
