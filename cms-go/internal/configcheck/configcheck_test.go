package configcheck

import (
	"strings"
	"testing"
)

// envVars are every variable the checker reads. Each test starts by clearing
// them, so a variable set on the developer's machine cannot change the result.
var envVars = []string{
	"DATABASE_URL", "PGHOST",
	"STORAGE_DRIVER", "S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY", "S3_SECRET_KEY", "S3_PUBLIC_BASE_URL",
	"RESEND_API_KEY", "MAIL_FROM", "APP_URL",
	"JWT_SECRET", "ALLOW_DEV_JWT_SECRET",
	"ADMIN_EMAIL", "ADMIN_PASSWORD",
	"AI_PROVIDER", "GEMINI_API_KEY", "OPENROUTER_API_KEY",
}

func clearEnv(t *testing.T) {
	t.Helper()
	for _, name := range envVars {
		t.Setenv(name, "")
	}
}

func areas(problems []Problem) []string {
	out := make([]string, 0, len(problems))
	for _, p := range problems {
		out = append(out, p.Area)
	}
	return out
}

func hasArea(problems []Problem, area string) bool {
	for _, p := range problems {
		if p.Area == area {
			return true
		}
	}
	return false
}

// The point of this package: a deployment that is wrong in five places must hear
// about all five in one boot, not the first one per rebuild. This is the test
// that fails if the checker ever returns early.
func TestEnvReportsEveryProblemAtOnce(t *testing.T) {
	clearEnv(t)
	t.Setenv("DATABASE_URL", "postgres://cms:THE_PASSWORD@THE_DB_HOST:5432/cms?sslmode=disable")
	t.Setenv("STORAGE_DRIVER", "s3") // no S3_ENDPOINT/BUCKET/keys
	t.Setenv("RESEND_API_KEY", "re_kunci_resend_anda")
	t.Setenv("MAIL_FROM", "Nama Studio") // no address
	t.Setenv("ADMIN_EMAIL", "you@example.com")
	t.Setenv("ADMIN_PASSWORD", "ganti-dengan-yang-kuat")
	t.Setenv("JWT_SECRET", "hasil_openssl_rand_hex_32")
	t.Setenv("AI_PROVIDER", "openrouter")
	t.Setenv("OPENROUTER_API_KEY", "sk-or-v1-...")

	problems := Env()

	for _, area := range []string{"postgres", "storage", "mail", "admin", "auth", "ai"} {
		if !hasArea(problems, area) {
			t.Errorf("area %q was not reported; got %v", area, areas(problems))
		}
	}
	if len(problems) < 6 {
		t.Fatalf("expected at least 6 problems in one pass, got %d: %v", len(problems), areas(problems))
	}
	if !HasFatal(problems) {
		t.Error("a placeholder DSN must be fatal")
	}
}

// Severity is the whole reason this is not one flat list: a published
// signing secret stops the boot (every session would be forgeable), while a
// placeholder Admin login only warns (no account is seeded).
func TestEnvSeparatesFatalFromWarning(t *testing.T) {
	cases := []struct {
		name     string
		set      map[string]string
		area     string
		severity Severity
	}{
		{
			name:     "a placeholder DSN stops boot",
			set:      map[string]string{"DATABASE_URL": "postgres://cms:x@THE_DB_HOST:5432/cms"},
			area:     "postgres",
			severity: SeverityFatal,
		},
		{
			name:     "an s3 driver without its variables stops boot",
			set:      map[string]string{"STORAGE_DRIVER": "s3"},
			area:     "storage",
			severity: SeverityFatal,
		},
		{
			name:     "a MAIL_FROM without an address stops boot",
			set:      map[string]string{"RESEND_API_KEY": "re_real", "MAIL_FROM": "Studio"},
			area:     "mail",
			severity: SeverityFatal,
		},
		{
			name:     "a too-short ADMIN_PASSWORD stops boot",
			set:      map[string]string{"ADMIN_EMAIL": "owner@cms-studio.io", "ADMIN_PASSWORD": "short"},
			area:     "admin",
			severity: SeverityFatal,
		},
		{
			name:     "a placeholder Admin login only warns",
			set:      map[string]string{"ADMIN_EMAIL": "you@example.com", "ADMIN_PASSWORD": "ganti-dengan-yang-kuat"},
			area:     "admin",
			severity: SeverityWarning,
		},
		{
			name:     "a published signing secret stops boot",
			set:      map[string]string{"JWT_SECRET": "hasil_openssl_rand_hex_32"},
			area:     "auth",
			severity: SeverityFatal,
		},
		{
			name:     "an unset signing secret stops boot",
			set:      map[string]string{},
			area:     "auth",
			severity: SeverityFatal,
		},
		{
			name:     "email without APP_URL stops boot",
			set:      map[string]string{"RESEND_API_KEY": "re_real_key", "JWT_SECRET": "a-real-signing-secret-value"},
			area:     "mail",
			severity: SeverityFatal,
		},
		{
			name:     "the dev secret only warns when explicitly allowed",
			set:      map[string]string{"ALLOW_DEV_JWT_SECRET": "1"},
			area:     "auth",
			severity: SeverityWarning,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			clearEnv(t)
			for k, v := range tc.set {
				t.Setenv(k, v)
			}

			problems := Env()
			var found *Problem
			for i, p := range problems {
				if p.Area == tc.area {
					found = &problems[i]
					break
				}
			}
			if found == nil {
				t.Fatalf("no %q problem reported", tc.area)
			}
			if found.Severity != tc.severity {
				t.Errorf("%s severity = %v, want %v", tc.area, found.Severity, tc.severity)
			}
			if found.Detail == "" {
				t.Errorf("%s problem has no detail", tc.area)
			}
		})
	}
}

// A deployment that is configured properly must produce nothing at all. A
// checker that nags on a healthy deployment gets muted, and a muted checker is
// the same as no checker.
func TestEnvOnAWorkingDeploymentIsSilent(t *testing.T) {
	clearEnv(t)
	t.Setenv("DATABASE_URL", "postgres://cms:real-password@db:5432/cms?sslmode=disable")
	t.Setenv("STORAGE_DRIVER", "s3")
	t.Setenv("S3_ENDPOINT", "minio:9000")
	t.Setenv("S3_BUCKET", "media")
	t.Setenv("S3_ACCESS_KEY", "cms")
	t.Setenv("S3_SECRET_KEY", "a-real-bucket-secret")
	t.Setenv("S3_PUBLIC_BASE_URL", "https://cdn.bulktube.pro")
	t.Setenv("RESEND_API_KEY", "re_9cQ2mVxT4pLdR7sK1wZb")
	t.Setenv("MAIL_FROM", "Studio <link@boedifiqih.tech>")
	t.Setenv("APP_URL", "https://cms.example.com")
	t.Setenv("JWT_SECRET", "9f2c1b7a4e6d8c0f3a5b7d9e1c2f4a6b8d0e2c4f6a8b0d2e4f6a8b0c2d4e6f8a")
	t.Setenv("ADMIN_EMAIL", "owner@cms-studio.io")
	t.Setenv("ADMIN_PASSWORD", "a-real-strong-password")
	t.Setenv("AI_PROVIDER", "openrouter")
	t.Setenv("OPENROUTER_API_KEY", "sk-or-v1-real")

	if problems := Env(); len(problems) != 0 {
		t.Fatalf("a working deployment reported problems: %v", areas(problems))
	}
}

// The local development defaults must not read as a broken deployment: an
// unconfigured AI provider and local disk storage are both supported states.
func TestEnvOnLocalDevelopmentOnlyWarnsAboutTheSecret(t *testing.T) {
	clearEnv(t)
	t.Setenv("STORAGE_DRIVER", "local")
	t.Setenv("ALLOW_DEV_JWT_SECRET", "1")

	problems := Env()
	if HasFatal(problems) {
		t.Fatalf("local defaults must not be fatal: %v", areas(problems))
	}
	if len(problems) != 1 || problems[0].Area != "auth" {
		t.Fatalf("expected only the signing-secret warning, got %v", areas(problems))
	}
}

// A provider that was selected but has no key is worth saying out loud: every AI
// feature quietly returns its deterministic result, which reads as "the AI is
// bad" rather than "the AI was never configured".
func TestEnvNoticesASelectedProviderWithNoKey(t *testing.T) {
	clearEnv(t)
	t.Setenv("AI_PROVIDER", "gemini")

	problems := Env()
	var found *Problem
	for i, p := range problems {
		if p.Area == "ai" {
			found = &problems[i]
		}
	}
	if found == nil {
		t.Fatalf("a selected provider without a key was not reported: %v", areas(problems))
	}
	if !strings.Contains(found.Detail, "GEMINI_API_KEY") {
		t.Errorf("the report must name the missing variable, got %q", found.Detail)
	}
	if found.Severity != SeverityWarning {
		t.Error("AI is optional, so this must not stop the boot")
	}

	// The other provider's placeholder is dead weight while gemini is selected.
	t.Setenv("OPENROUTER_API_KEY", "sk-or-v1-...")
	for _, p := range Env() {
		if p.Area == "ai" && strings.Contains(p.Detail, "OPENROUTER_API_KEY") {
			t.Errorf("an unused provider's placeholder was reported: %q", p.Detail)
		}
	}
}

// The report is what an operator actually reads, so it has to carry every
// problem, its severity, and — when there is a single obvious action — the fix.
func TestReportCarriesEveryProblemAndItsFix(t *testing.T) {
	clearEnv(t)
	t.Setenv("DATABASE_URL", "postgres://cms:THE_PASSWORD@THE_DB_HOST:5432/cms?sslmode=disable")
	t.Setenv("JWT_SECRET", "hasil_openssl_rand_hex_32")

	problems := Env()
	var out strings.Builder
	Report(&out, problems, "configuration check")
	rendered := out.String()

	for _, want := range []string{
		"configuration check",
		"2 problems (2 fatal)",
		"1. [fatal] postgres",
		"2. [fatal] auth",
		"THE_DB_HOST",
		"openssl rand -hex 32",
		"Nothing was started. Fix all 2 above, then deploy once.",
	} {
		if !strings.Contains(rendered, want) {
			t.Errorf("the report is missing %q:\n%s", want, rendered)
		}
	}
}

// With warnings only, the report must not claim that nothing started — that
// sentence would be a lie, and it would send an operator looking for a crash.
func TestReportDoesNotClaimAStopWhenBootContinues(t *testing.T) {
	var out strings.Builder
	Report(&out, []Problem{Warn("auth", "JWT_SECRET is not set", "openssl rand -hex 32")}, "configuration check")
	rendered := out.String()

	if strings.Contains(rendered, "Nothing was started") {
		t.Errorf("a warnings-only report must not say nothing started:\n%s", rendered)
	}
	if !strings.Contains(rendered, "Boot continues") {
		t.Errorf("a warnings-only report must say the boot continues:\n%s", rendered)
	}
	if !strings.Contains(rendered, "1 problem (1 warning)") {
		t.Errorf("singular wording is wrong:\n%s", rendered)
	}
}

// A multi-line detail must stay inside its own numbered entry, or the block
// reads as if the fix instructions were additional problems.
func TestReportKeepsMultiLineDetailInOneEntry(t *testing.T) {
	var out strings.Builder
	Report(&out, []Problem{
		Fatal("postgres", "first line\n    second line\n    third line", ""),
	}, "configuration check")
	rendered := out.String()

	if strings.Count(rendered, "\n  1. ") != 1 {
		t.Errorf("the entry was split:\n%s", rendered)
	}
	for _, line := range []string{"second line", "third line"} {
		if !strings.Contains(rendered, "     "+line) {
			t.Errorf("continuation %q lost its indentation:\n%s", line, rendered)
		}
	}
}

func TestReportIsSilentWithoutProblems(t *testing.T) {
	var out strings.Builder
	Report(&out, nil, "configuration check")
	if out.String() != "" {
		t.Errorf("an empty report wrote %q", out.String())
	}
}
