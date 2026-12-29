// Package placeholder recognises the values this repository publishes as
// documentation.
//
// Every example value here is one paste away from being live configuration, and
// a pasted example fails differently depending on where it lands:
//
//   - in DATABASE_URL it is fatal and shows up as a DNS error,
//   - in JWT_SECRET it is silent and hands out forgeable Admin tokens,
//   - in ADMIN_PASSWORD it is silent and creates a public Admin login.
//
// The vocabulary is kept in one place so a new documented placeholder is
// recognised everywhere at once, instead of each guard drifting to its own list.
package placeholder

import (
	"sort"
	"strings"
)

// documented holds the exact values (compared case-insensitively, trimmed) that
// appear in .env.deploy.example and DEPLOY-DOKPLOY.md as things to replace.
var documented = []string{
	// JWT_SECRET
	"change-me-openssl-rand-hex-32",
	"hasil_openssl_rand_hex_32",
	"dev-only-insecure-secret-change-me", // the in-code development fallback

	// ADMIN_EMAIL / ADMIN_PASSWORD
	"you@example.com",
	"admin@example.com",
	"email-anda@domain-anda",
	"at-least-8-characters",
	"ganti-dengan-yang-kuat",
	"password-yang-kuat",

	// Third-party credentials
	"re_kunci_resend_anda",
	"your-api-key",
	"my_gemini_api_key",
	"sk-or-v1-...",
	"sk-your-dashscope-key",

	// OAuth client credentials
	"your-google-client-id.apps.googleusercontent.com",
	"your-google-client-secret",
	"your-github-client-id",
	"your-github-client-secret",
}

// documentedSubstrings catch values embedded in a larger string, where an exact
// match never fires — the placeholder inside a DSN, for example.
var documentedSubstrings = []string{
	"THE_DB_HOST",
	"THE_PASSWORD",
	"PASSWORD_ANDA",
}

// Is reports whether v is a documented placeholder.
func Is(v string) bool {
	trimmed := strings.TrimSpace(v)
	if trimmed == "" {
		return false
	}
	lower := strings.ToLower(trimmed)
	for _, d := range documented {
		if lower == d {
			return true
		}
	}
	return false
}

// Substrings returns every documented placeholder found inside v, ordered by
// where they appear. Use it for values that embed the placeholder, such as a
// DSN: one pasted from the example contains two of them, and naming only one
// would send the operator back for a second round.
func Substrings(v string) []string {
	type hit struct {
		at   int
		name string
	}
	var hits []hit
	for _, d := range documentedSubstrings {
		if i := strings.Index(v, d); i >= 0 {
			hits = append(hits, hit{at: i, name: d})
		}
	}
	sort.Slice(hits, func(i, j int) bool { return hits[i].at < hits[j].at })

	out := make([]string, 0, len(hits))
	for _, h := range hits {
		out = append(out, h.name)
	}
	return out
}

// AngleBracketHost reports whether v wraps a value in angle brackets, the shape
// used for values an operator must substitute ("<host>", "<a real password>").
func AngleBracketHost(v string) bool {
	return strings.Contains(v, "<") || strings.Contains(v, ">")
}
