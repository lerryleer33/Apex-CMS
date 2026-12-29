// Package configcheck inspects a deployment's environment as a whole and reports
// every problem it can see, not just the first one.
//
// The reason is the shape of the failure, not tidiness. Boot used to stop at the
// first broken setting, so fixing a deployment meant one rebuild per problem:
// an operator removed a placeholder DATABASE_URL, redeployed, hit a missing
// S3_BUCKET, redeployed again. Each round costs a build and a log read. This
// collects the whole set for the price of one.
//
// Two deliberate properties:
//
//   - Nothing here touches the network. It is a pure function of the
//     environment, so it is safe to run before anything is opened and it can be
//     unit-tested by setting variables.
//   - Severity follows whether running is worse than not running. A public
//     signing secret is Fatal — every session it issues is forgeable —
//     unless the operator explicitly opted into it for local development.
//     A placeholder Admin login only warns: no account is seeded, and the
//     deployment still works.
package configcheck

import (
	"fmt"
	"io"
	"os"
	"strings"

	"moderncms/internal/ai"
	"moderncms/internal/auth"
	"moderncms/internal/mail"
	"moderncms/internal/placeholder"
	"moderncms/internal/storage"
	"moderncms/internal/store"
)

// Severity separates "the process cannot start" from "the process starts wrong".
type Severity int

const (
	// SeverityWarning: boot continues, but the deployment is not what it looks
	// like — a published signing secret, a public Admin login, a credential that
	// is actually a documentation value.
	SeverityWarning Severity = iota
	// SeverityFatal: the process must not start.
	SeverityFatal
)

// Problem is one thing wrong with the deployment.
type Problem struct {
	Severity Severity
	// Area names the subsystem an operator should look at: postgres, storage,
	// mail, admin, auth, ai.
	Area string
	// Detail says what is wrong, in the operator's terms.
	Detail string
	// Fix is the action that resolves it. Empty when Detail already carries it.
	Fix string
}

// Fatal builds a problem that must stop the boot.
func Fatal(area, detail, fix string) Problem {
	return Problem{Severity: SeverityFatal, Area: area, Detail: detail, Fix: fix}
}

// Warn builds a problem that lets the boot continue.
func Warn(area, detail, fix string) Problem {
	return Problem{Severity: SeverityWarning, Area: area, Detail: detail, Fix: fix}
}

// HasFatal reports whether any problem must stop the boot.
func HasFatal(problems []Problem) bool {
	for _, p := range problems {
		if p.Severity == SeverityFatal {
			return true
		}
	}
	return false
}

// Env inspects the environment and returns every problem it finds. Order is
// stable — the report is read by humans comparing two boots.
func Env() []Problem {
	var problems []Problem

	// Postgres. A DSN still carrying a template placeholder can never resolve,
	// and the driver reports that as a DNS failure that names neither the
	// variable nor the fix.
	if err := store.ValidateConnectionString(strings.TrimSpace(os.Getenv("DATABASE_URL"))); err != nil {
		problems = append(problems, Fatal("postgres", err.Error(), ""))
	}

	// Media storage. FromEnv validates the selected driver without connecting,
	// so a missing S3 variable is reported here rather than on the first upload.
	if _, err := storage.FromEnv(); err != nil {
		problems = append(problems, Fatal("storage", err.Error(),
			"set the missing variables, or use STORAGE_DRIVER=local to keep uploads on disk in this container"))
	}

	// Email. FromEnv parses MAIL_FROM and returns nil when email is simply not
	// configured, which is a supported state (reset links go to the log).
	if _, err := mail.FromEnv(); err != nil {
		problems = append(problems, Fatal("mail", err.Error(),
			"MAIL_FROM takes the form: Studio <address@your-domain>"))
	}
	// Emailed links must not be built from the request Host header: an
	// attacker can request a reset for a victim with Host: evil.example
	// and the victim's inbox receives a genuine token on the attacker's
	// domain. With mail configured, APP_URL is therefore required.
	if strings.TrimSpace(os.Getenv("RESEND_API_KEY")) != "" && !placeholder.Is(strings.TrimSpace(os.Getenv("RESEND_API_KEY"))) &&
		strings.TrimSpace(os.Getenv("APP_URL")) == "" {
		problems = append(problems, Fatal("mail",
			"APP_URL is not set, but email is configured — password-reset and verification links would be built from the request Host header, which an attacker controls.",
			"set APP_URL to this deployment's public origin, e.g. APP_URL=https://cms.example.com"))
	}
	if v := strings.TrimSpace(os.Getenv("RESEND_API_KEY")); v != "" && placeholder.Is(v) {
		problems = append(problems, Warn("mail",
			fmt.Sprintf("RESEND_API_KEY is still the documented placeholder %q. The provider will reject every message, so a password reset looks like a Resend outage rather than a missing key.", v),
			"put a real re_… key here, or remove the variable to write reset links to this log instead"))
	}

	// Bootstrap Admin. The same resolver the seeding path uses, so the report and
	// the behaviour cannot disagree.
	email, password, skipped := store.BootstrapAdminFromEnv()
	switch {
	case skipped != "":
		problems = append(problems, Warn("admin", skipped+" — no Admin account was seeded",
			"set real values, or register through the UI: the first account on an empty database is promoted to Admin"))
	case email != "" && len(password) < auth.MinPasswordLength:
		problems = append(problems, Fatal("admin",
			fmt.Sprintf("ADMIN_PASSWORD must be at least %d characters", auth.MinPasswordLength),
			"either shorten nothing and use a longer password, or remove ADMIN_EMAIL/ADMIN_PASSWORD and register through the UI"))
	}

	// Session signing. Fatal by default: with the published fallback secret
	// anyone who has read the source can forge an Admin token for any
	// workspace, and stored AI keys are sealed under the same secret. Local
	// development opts in explicitly with ALLOW_DEV_JWT_SECRET=1, which
	// downgrades this to a warning that still shows on every boot.
	if auth.UsingDevelopmentSecret() {
		detail := "JWT_SECRET is not set (or is the documented placeholder) — sessions would be signed with a secret published in this repository, so anyone who has read the source can forge an Admin token."
		fix := "generate one with: openssl rand -hex 32 (local development only: ALLOW_DEV_JWT_SECRET=1)"
		if auth.DevSecretAllowed() {
			problems = append(problems, Warn("auth", detail+" ALLOW_DEV_JWT_SECRET is set, so boot continues.", fix))
		} else {
			problems = append(problems, Fatal("auth", detail, fix))
		}
	}

	// OAuth sign-in providers. Both are optional; a half-configured provider or
	// one still carrying the documented placeholder would otherwise render a
	// button that only fails after the user leaves the site, so warn at boot.
	oauthConfigured := false
	for _, c := range []struct {
		name   string
		idVar  string
		secVar string
	}{
		{"Google", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"},
		{"GitHub", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"},
	} {
		id := strings.TrimSpace(os.Getenv(c.idVar))
		secret := strings.TrimSpace(os.Getenv(c.secVar))
		switch {
		case id == "" && secret == "":
			// Not configured: sign-in buttons stay hidden, which is supported.
		case id == "" || secret == "":
			setVar, missingVar := c.idVar, c.secVar
			if id == "" {
				setVar, missingVar = c.secVar, c.idVar
			}
			problems = append(problems, Warn("oauth",
				fmt.Sprintf("%s sign-in is half-configured: %s is set but %s is not, so its button stays hidden.", c.name, setVar, missingVar),
				fmt.Sprintf("set both %s and %s, or remove both", c.idVar, c.secVar)))
		case placeholder.Is(id) || placeholder.Is(secret):
			problems = append(problems, Warn("oauth",
				fmt.Sprintf("%s sign-in still uses a documented placeholder credential, so it is disabled.", c.name),
				fmt.Sprintf("put the real client id and secret in %s / %s, or remove both to hide the button", c.idVar, c.secVar)))
		default:
			oauthConfigured = true
		}
	}
	if oauthConfigured && strings.TrimSpace(os.Getenv("APP_URL")) == "" {
		problems = append(problems, Warn("oauth",
			"OAuth sign-in is configured but APP_URL is not set, so the callback URL is derived from the request Host header and may not match the URI registered with the provider.",
			"set APP_URL to this deployment's public origin, e.g. APP_URL=https://cms.example.com"))
	}

	// AI provider credentials. AI is optional, so none of this stops the boot.
	// What it stops is the confusion: a selected provider with no usable key, or
	// a key that is really a documentation value, both read as "the AI is bad"
	// rather than "the AI was never configured".
	selected := strings.ToLower(strings.TrimSpace(os.Getenv("AI_PROVIDER")))
	for _, c := range []struct {
		// envs are the variable names this provider's key travels under, most
		// preferred first. Alibaba's own documentation says DASHSCOPE_API_KEY
		// while this project says QWEN_API_KEY; reporting "not set" while the
		// other name holds a working key would be a false alarm.
		envs     []string
		provider string
	}{
		{[]string{"OPENROUTER_API_KEY"}, ai.ProviderOpenRouter},
		{[]string{"GEMINI_API_KEY"}, ai.ProviderGemini},
		{[]string{"QWEN_API_KEY", "DASHSCOPE_API_KEY"}, ai.ProviderQwen},
		{[]string{"CLOUDFLARE_API_TOKEN", "CLOUDFLARE_API_KEY"}, ai.ProviderCloudflare},
	} {
		name := strings.Join(c.envs, " or ")
		raw := ""
		for _, e := range c.envs {
			if v := strings.TrimSpace(os.Getenv(e)); v != "" {
				raw = v
				break
			}
		}
		isSelected := selected == c.provider
		// Only the provider this deployment actually selected is worth
		// reporting; a placeholder in the other one is dead weight.
		if selected != "" && !isSelected {
			continue
		}

		switch {
		case raw != "" && placeholder.Is(raw):
			problems = append(problems, Warn("ai",
				fmt.Sprintf("%s is still the documented placeholder %q, so it does not configure %s.", name, raw, c.provider),
				"put a real key here, set one in the studio (Settings → AI & Models), or remove the variable"))
		case raw == "" && isSelected:
			problems = append(problems, Warn("ai",
				fmt.Sprintf("AI_PROVIDER=%s but %s is not set, so every AI feature falls back to its deterministic result.", selected, name),
				fmt.Sprintf("put a real key in %s, or set one in the studio (Settings → AI & Models), which takes precedence", name)))
		}
	}

	return problems
}

// Report writes the problems as one block an operator can act on in a single
// pass. heading names the phase: "configuration check" before anything is
// opened, "startup" for failures that only appear once a connection is tried.
func Report(w io.Writer, problems []Problem, heading string) {
	if len(problems) == 0 {
		return
	}

	fatals, warnings := 0, 0
	for _, p := range problems {
		if p.Severity == SeverityFatal {
			fatals++
			continue
		}
		warnings++
	}

	fmt.Fprintf(w, "\n[Modern Headless CMS] %s: %s\n", heading, summarise(len(problems), fatals, warnings))
	for i, p := range problems {
		// The area is already in the heading, and subsystem errors tend to
		// repeat it ("mail: MAIL_FROM must …"). Strip one copy so the line reads
		// as a sentence rather than as a stutter.
		detail := strings.TrimPrefix(p.Detail, p.Area+": ")

		fmt.Fprintf(w, "  %d. [%s] %s: %s\n", i+1, label(p.Severity), p.Area, firstLine(detail))
		if rest := continuation(detail); rest != "" {
			fmt.Fprintf(w, "     %s\n", rest)
		}
		if p.Fix != "" {
			fmt.Fprintf(w, "     fix: %s\n", p.Fix)
		}
	}

	if fatals > 0 {
		fmt.Fprintf(w, "Nothing was started. Fix all %d above, then deploy once.\n", len(problems))
	} else {
		fmt.Fprintln(w, "Boot continues. The warnings above matter in production and are invisible from outside.")
	}
}

func summarise(total, fatals, warnings int) string {
	nouns := make([]string, 0, 2)
	if fatals > 0 {
		nouns = append(nouns, fmt.Sprintf("%d fatal", fatals))
	}
	if warnings > 0 {
		nouns = append(nouns, fmt.Sprintf("%d warning%s", warnings, plural(warnings)))
	}
	return fmt.Sprintf("%d problem%s (%s)", total, plural(total), strings.Join(nouns, ", "))
}

func plural(n int) string {
	if n == 1 {
		return ""
	}
	return "s"
}

func label(s Severity) string {
	if s == SeverityFatal {
		return "fatal"
	}
	return "warning"
}

func firstLine(detail string) string {
	if i := strings.Index(detail, "\n"); i >= 0 {
		return strings.TrimSpace(detail[:i])
	}
	return strings.TrimSpace(detail)
}

// continuation renders every line after the first, so a multi-line detail keeps
// the block's indentation instead of looking like a new problem.
func continuation(detail string) string {
	if i := strings.Index(detail, "\n"); i >= 0 {
		var b strings.Builder
		for j, ln := range strings.Split(strings.TrimRight(detail[i+1:], "\n"), "\n") {
			if j > 0 {
				b.WriteString("\n     ")
			}
			b.WriteString(strings.TrimSpace(ln))
		}
		return b.String()
	}
	return ""
}
