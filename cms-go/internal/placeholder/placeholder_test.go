package placeholder

import "testing"

// Every value shipped as documentation must be recognised. The JWT_SECRET line
// in DEPLOY-DOKPLOY.md is the reason this test exists: it was not recognised, so
// pasting it produced a deployment that looked configured while signing sessions
// with a secret published in the repository.
func TestIsRecognisesEveryDocumentedValue(t *testing.T) {
	documented := []string{
		"change-me-openssl-rand-hex-32",
		"hasil_openssl_rand_hex_32",
		"dev-only-insecure-secret-change-me",
		"you@example.com",
		"admin@example.com",
		"email-anda@domain-anda",
		"at-least-8-characters",
		"ganti-dengan-yang-kuat",
		"password-yang-kuat",
		"re_kunci_resend_anda",
		"your-api-key",
		"my_gemini_api_key",
		"sk-or-v1-...",
		"sk-your-dashscope-key",
	}
	for _, v := range documented {
		if !Is(v) {
			t.Errorf("%q is documented in this repository and must be recognised", v)
		}
	}

	// Casing and surrounding whitespace must not defeat the check: the deploy
	// guide's values are pasted by hand, often with a trailing newline.
	for _, v := range []string{"  HASIL_OPENSSL_RAND_HEX_32\n", " You@Example.com "} {
		if !Is(v) {
			t.Errorf("%q must be recognised regardless of casing or padding", v)
		}
	}
}

// A guard that fires on a legitimate value is worse than no guard, so real
// secrets and real addresses have to pass cleanly.
func TestIsLeavesRealValuesAlone(t *testing.T) {
	real := []string{
		"",
		"   ",
		"9f2c1b7a4e6d8c0f3a5b7d9e1c2f4a6b8d0e2c4f6a8b0d2e4f6a8b0c2d4e6f8a",
		"owner@cms-studio.io",
		"lerryleer@gmail.com",
		"a-real-strong-password",
		"re_9cQ2mVxT4pLdR7sK1wZb",
		// "example" alone is a legitimate word, not a reserved placeholder.
		"example@cms-studio.io",
		"MY-PASSWORD-VAULT",
	}
	for _, v := range real {
		if Is(v) {
			t.Errorf("%q is a real value and must not be treated as a placeholder", v)
		}
	}
}

func TestSubstringsFindsPlaceholdersInsideValues(t *testing.T) {
	cases := []struct {
		value string
		want  []string
	}{
		// Two wrong values in one DSN: the operator needs to hear about both,
		// in the order they appear.
		{"postgres://cms:THE_PASSWORD@THE_DB_HOST:5432/cms?sslmode=disable", []string{"THE_PASSWORD", "THE_DB_HOST"}},
		{"postgres://cms:THE_PASSWORD@db:5432/cms", []string{"THE_PASSWORD"}},
		{"postgres://cms:PASSWORD_ANDA@db:5432/cms", []string{"PASSWORD_ANDA"}},
		{"postgres://cms:real@db:5432/cms?sslmode=disable", nil},
		// A password that merely contains "password" is not a placeholder.
		{"postgres://cms:my-password-2026@db:5432/cms", nil},
	}
	for _, tc := range cases {
		got := Substrings(tc.value)
		if len(got) != len(tc.want) {
			t.Errorf("Substrings(%q) = %v, want %v", tc.value, got, tc.want)
			continue
		}
		for i := range got {
			if got[i] != tc.want[i] {
				t.Errorf("Substrings(%q) = %v, want %v", tc.value, got, tc.want)
				break
			}
		}
	}
}

func TestAngleBracketHost(t *testing.T) {
	for _, v := range []string{"<host>", "<db-host>:5432", "host>", "<host"} {
		if !AngleBracketHost(v) {
			t.Errorf("%q is a substitution marker", v)
		}
	}
	for _, v := range []string{"db", "cms-db.internal", "127.0.0.1:5432", ""} {
		if AngleBracketHost(v) {
			t.Errorf("%q is a real host", v)
		}
	}
}
