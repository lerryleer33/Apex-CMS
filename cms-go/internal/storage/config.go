package storage

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
)

// Drivers accepted by STORAGE_DRIVER.
const (
	DriverLocal = "local"
	DriverS3    = "s3"
)

// Config is the resolved storage configuration.
type Config struct {
	Driver   string
	LocalDir string
	S3       S3Config
}

// S3Config describes an S3-compatible bucket.
type S3Config struct {
	Endpoint     string // host[:port]; a scheme is honored and stripped
	Secure       bool
	Region       string
	Bucket       string
	AccessKey    string
	SecretKey    string
	Prefix       string // optional key prefix inside the bucket
	PublicBase   string // optional absolute base URL (CDN / public bucket)
	UsePathStyle bool
	CreateBucket bool
}

// FromEnv builds a Config from the process environment. It validates whatever
// driver is selected and returns a descriptive error instead of failing later
// on the first upload.
func FromEnv() (Config, error) {
	cfg := Config{
		Driver:   strings.ToLower(strings.TrimSpace(envOr("STORAGE_DRIVER", DriverLocal))),
		LocalDir: envOr("UPLOAD_DIR", "uploads"),
	}

	switch cfg.Driver {
	case DriverLocal:
		return cfg, nil

	case DriverS3:
		rawEndpoint := strings.TrimSpace(os.Getenv("S3_ENDPOINT"))
		if rawEndpoint == "" {
			return cfg, errors.New("STORAGE_DRIVER=s3 requires S3_ENDPOINT (e.g. minio:9000 or https://s3.example.com)")
		}
		endpoint, secureFromScheme, hasScheme := splitEndpoint(rawEndpoint)
		cfg.S3 = S3Config{
			Endpoint:     endpoint,
			Secure:       boolEnvDefault("S3_USE_SSL", !hasScheme || secureFromScheme),
			Region:       envOr("S3_REGION", "us-east-1"),
			Bucket:       strings.TrimSpace(os.Getenv("S3_BUCKET")),
			AccessKey:    os.Getenv("S3_ACCESS_KEY"),
			SecretKey:    os.Getenv("S3_SECRET_KEY"),
			Prefix:       strings.Trim(strings.TrimSpace(os.Getenv("S3_PREFIX")), "/"),
			PublicBase:   strings.TrimRight(strings.TrimSpace(os.Getenv("S3_PUBLIC_BASE_URL")), "/"),
			UsePathStyle: boolEnvDefault("S3_PATH_STYLE", true),
			CreateBucket: boolEnvDefault("S3_CREATE_BUCKET", true),
		}
		if cfg.S3.Bucket == "" {
			return cfg, errors.New("STORAGE_DRIVER=s3 requires S3_BUCKET")
		}
		if cfg.S3.AccessKey == "" || cfg.S3.SecretKey == "" {
			return cfg, errors.New("STORAGE_DRIVER=s3 requires S3_ACCESS_KEY and S3_SECRET_KEY")
		}
		if cfg.S3.Prefix != "" {
			cfg.S3.Prefix += "/"
		}
		if cfg.S3.PublicBase != "" {
			if _, err := url.Parse(cfg.S3.PublicBase); err != nil {
				return cfg, fmt.Errorf("S3_PUBLIC_BASE_URL is not a valid URL: %w", err)
			}
		}
		return cfg, nil

	default:
		return cfg, fmt.Errorf("unknown STORAGE_DRIVER %q (want %q or %q)", cfg.Driver, DriverLocal, DriverS3)
	}
}

// splitEndpoint separates an optional scheme from host[:port]. hasScheme reports
// whether a scheme was present, so callers can let an explicit
// http:// (plain) or https:// (TLS) override S3_USE_SSL.
func splitEndpoint(raw string) (endpoint string, secure bool, hasScheme bool) {
	if i := strings.Index(raw, "://"); i >= 0 {
		return raw[i+3:], strings.EqualFold(raw[:i], "https"), true
	}
	return raw, true, false
}

// New builds the Store described by cfg.
func New(cfg Config) (Store, error) {
	switch cfg.Driver {
	case DriverLocal:
		return NewLocal(cfg.LocalDir)
	case DriverS3:
		return NewS3(cfg.S3)
	default:
		return nil, fmt.Errorf("unknown storage driver %q", cfg.Driver)
	}
}

// NewFromEnv is the wiring entry point used by main.
func NewFromEnv() (Store, error) {
	cfg, err := FromEnv()
	if err != nil {
		return nil, err
	}
	return New(cfg)
}

func envOr(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func boolEnvDefault(key string, def bool) bool {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return def
	}
	v, err := strconv.ParseBool(raw)
	if err != nil {
		return def
	}
	return v
}
