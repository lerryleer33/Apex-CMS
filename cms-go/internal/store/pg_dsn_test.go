package store

import (
	"strings"
	"testing"
)

// A DSN copied verbatim from the deploy example must be refused with a message
// that names the fix. This test exists because that exact mistake took a
// production deployment down: the container could not resolve THE_DB_HOST and
// the only visible error was a DNS failure from pgx.
func TestValidateConnectionStringRefusesTemplatePlaceholders(t *testing.T) {
	refused := []struct {
		name string
		dsn  string
		says string
	}{
		{
			name: "the deploy example's DATABASE_URL, pasted unchanged",
			dsn:  "postgres://cms:THE_PASSWORD@THE_DB_HOST:5432/cms?sslmode=disable",
			says: "THE_PASSWORD",
		},
		{
			name: "the placeholder host alone",
			dsn:  "postgres://cms:real-password@THE_DB_HOST:5432/cms",
			says: "THE_DB_HOST",
		},
		{
			name: "angle-bracket placeholders",
			dsn:  "postgres://cms:secret@<db-host>:5432/cms",
			says: "placeholder",
		},
	}

	for _, tc := range refused {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateConnectionString(tc.dsn)
			if err == nil {
				t.Fatalf("a placeholder DSN must be refused: %s", tc.dsn)
			}
			if !strings.Contains(err.Error(), tc.says) {
				t.Errorf("the refusal should name %q, got %q", tc.says, err.Error())
			}
			// The message has to say what to do, not just what is wrong.
			for _, want := range []string{"DATABASE_URL", "db:5432"} {
				if !strings.Contains(err.Error(), want) {
					t.Errorf("the refusal should mention %q, got %q", want, err.Error())
				}
			}
		})
	}
}

func TestValidateConnectionStringAcceptsRealDSNs(t *testing.T) {
	accepted := map[string]string{
		"the bundled Compose service":      "postgres://cms:cms_dev_password@db:5432/cms?sslmode=disable",
		"a managed Postgres":               "postgres://user:s3cret@db.abc123.us-east-1.rds.amazonaws.com:5432/cms?sslmode=require",
		"a password that merely looks":     "postgres://cms:change_me_2024@localhost:5432/cms",
		"empty (the caller assembles PG*)": "",
	}
	for name, dsn := range accepted {
		t.Run(name, func(t *testing.T) {
			if err := ValidateConnectionString(dsn); err != nil {
				t.Errorf("a real DSN must pass: %v", err)
			}
		})
	}
}

func TestDSNHostNeverLeaksThePassword(t *testing.T) {
	host := DSNHost("postgres://cms:super-secret@db.internal:5432/cms")
	if host != "db.internal" {
		t.Errorf("expected the host, got %q", host)
	}
	if strings.Contains(host, "super-secret") {
		t.Error("a log line built from DSNHost must never carry the password")
	}
}
