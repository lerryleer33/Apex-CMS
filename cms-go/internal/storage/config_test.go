package storage

import (
	"strings"
	"testing"
)

// clearStorageEnv blanks every variable this package reads so tests never
// inherit a developer's shell configuration.
func clearStorageEnv(t *testing.T) {
	t.Helper()
	for _, key := range []string{
		"STORAGE_DRIVER", "UPLOAD_DIR", "S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY",
		"S3_SECRET_KEY", "S3_REGION", "S3_PREFIX", "S3_PUBLIC_BASE_URL",
		"S3_USE_SSL", "S3_PATH_STYLE", "S3_CREATE_BUCKET",
	} {
		t.Setenv(key, "")
	}
}

func TestFromEnvDefaultsToLocalDisk(t *testing.T) {
	clearStorageEnv(t)

	cfg, err := FromEnv()
	if err != nil {
		t.Fatalf("FromEnv: %v", err)
	}
	if cfg.Driver != DriverLocal {
		t.Errorf("driver = %q, want %q", cfg.Driver, DriverLocal)
	}
	if cfg.LocalDir != "uploads" {
		t.Errorf("local dir = %q, want %q", cfg.LocalDir, "uploads")
	}
}

func TestFromEnvHonoursUploadDir(t *testing.T) {
	clearStorageEnv(t)
	t.Setenv("UPLOAD_DIR", "/app/uploads")

	cfg, err := FromEnv()
	if err != nil {
		t.Fatalf("FromEnv: %v", err)
	}
	if cfg.LocalDir != "/app/uploads" {
		t.Errorf("local dir = %q, want /app/uploads", cfg.LocalDir)
	}
}

func TestFromEnvRejectsUnknownDriver(t *testing.T) {
	clearStorageEnv(t)
	t.Setenv("STORAGE_DRIVER", "dropbox")

	if _, err := FromEnv(); err == nil {
		t.Fatal("expected an error for an unknown driver")
	} else if !strings.Contains(err.Error(), "STORAGE_DRIVER") {
		t.Errorf("error should name the variable, got: %v", err)
	}
}

func TestFromEnvS3RequiresEndpointBucketAndCredentials(t *testing.T) {
	cases := []struct {
		name string
		env  map[string]string
		want string
	}{
		{"endpoint", map[string]string{"S3_BUCKET": "media", "S3_ACCESS_KEY": "k", "S3_SECRET_KEY": "s"}, "S3_ENDPOINT"},
		{"bucket", map[string]string{"S3_ENDPOINT": "minio:9000", "S3_ACCESS_KEY": "k", "S3_SECRET_KEY": "s"}, "S3_BUCKET"},
		{"credentials", map[string]string{"S3_ENDPOINT": "minio:9000", "S3_BUCKET": "media"}, "S3_ACCESS_KEY and S3_SECRET_KEY"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			clearStorageEnv(t)
			t.Setenv("STORAGE_DRIVER", DriverS3)
			for k, v := range tc.env {
				t.Setenv(k, v)
			}
			_, err := FromEnv()
			if err == nil {
				t.Fatalf("expected an error naming %s", tc.want)
			}
			if !strings.Contains(err.Error(), tc.want) {
				t.Errorf("error = %q, want it to mention %q", err, tc.want)
			}
		})
	}
}

func TestFromEnvS3SchemeDrivesTLS(t *testing.T) {
	cases := []struct {
		name       string
		endpoint   string
		useSSL     string
		wantHost   string
		wantSecure bool
	}{
		{"https scheme", "https://s3.example.com", "", "s3.example.com", true},
		{"http scheme", "http://minio.local:9000", "", "minio.local:9000", false},
		{"bare host defaults to TLS", "s3.example.com", "", "s3.example.com", true},
		{"bare host with explicit plain", "minio:9000", "false", "minio:9000", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			clearStorageEnv(t)
			t.Setenv("STORAGE_DRIVER", "S3") // driver matching is case-insensitive
			t.Setenv("S3_ENDPOINT", tc.endpoint)
			t.Setenv("S3_BUCKET", "media")
			t.Setenv("S3_ACCESS_KEY", "key")
			t.Setenv("S3_SECRET_KEY", "secret")
			if tc.useSSL != "" {
				t.Setenv("S3_USE_SSL", tc.useSSL)
			}

			cfg, err := FromEnv()
			if err != nil {
				t.Fatalf("FromEnv: %v", err)
			}
			if cfg.S3.Endpoint != tc.wantHost {
				t.Errorf("endpoint = %q, want %q", cfg.S3.Endpoint, tc.wantHost)
			}
			if cfg.S3.Secure != tc.wantSecure {
				t.Errorf("secure = %v, want %v", cfg.S3.Secure, tc.wantSecure)
			}
			if !cfg.S3.UsePathStyle {
				t.Error("path style should default to on for MinIO-style endpoints")
			}
		})
	}
}

func TestFromEnvS3NormalizesPrefixAndPublicBase(t *testing.T) {
	clearStorageEnv(t)
	t.Setenv("STORAGE_DRIVER", DriverS3)
	t.Setenv("S3_ENDPOINT", "minio:9000")
	t.Setenv("S3_BUCKET", "media")
	t.Setenv("S3_ACCESS_KEY", "key")
	t.Setenv("S3_SECRET_KEY", "secret")
	t.Setenv("S3_PREFIX", "/cms/media/")
	t.Setenv("S3_PUBLIC_BASE_URL", "https://cdn.example.com/media/")

	cfg, err := FromEnv()
	if err != nil {
		t.Fatalf("FromEnv: %v", err)
	}
	if cfg.S3.Prefix != "cms/media/" {
		t.Errorf("prefix = %q, want %q (trimmed, single trailing slash)", cfg.S3.Prefix, "cms/media/")
	}
	if cfg.S3.PublicBase != "https://cdn.example.com/media" {
		t.Errorf("public base = %q, want trailing slash trimmed", cfg.S3.PublicBase)
	}
}
