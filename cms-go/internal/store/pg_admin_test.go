package store

import (
	"strings"
	"testing"
)

// A placeholder copied verbatim from the deploy guide must not create an Admin
// account. This test exists because that exact mistake is one paste away: the
// guide's env block ships `ADMIN_EMAIL=you@example.com` with a password that
// reads like an instruction, and seeding it hands over a public site to anyone
// who has read the repository.
func TestBootstrapAdminRefusesDocumentedPlaceholders(t *testing.T) {
	refused := []struct {
		name     string
		email    string
		password string
		says     string
	}{
		{
			name:     "the deploy guide's pair, pasted unchanged",
			email:    "you@example.com",
			password: "ganti-dengan-yang-kuat",
			says:     "ADMIN_EMAIL",
		},
		{
			name:     "the example file's pair",
			email:    "admin@example.com",
			password: "at-least-8-characters",
			says:     "ADMIN_EMAIL",
		},
		{
			name:     "only the password is a placeholder",
			email:    "owner@cms-studio.io",
			password: "ganti-dengan-yang-kuat",
			says:     "ADMIN_PASSWORD",
		},
		{
			name:     "only the email is a placeholder",
			email:    "you@example.com",
			password: "a-real-strong-password",
			says:     "ADMIN_EMAIL",
		},
		{
			name:     "placeholder survives casing and padding",
			email:    "  YOU@Example.com\n",
			password: "at-least-8-characters",
			says:     "placeholder",
		},
	}

	for _, tc := range refused {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("ADMIN_EMAIL", tc.email)
			t.Setenv("ADMIN_PASSWORD", tc.password)

			email, password, why := BootstrapAdminFromEnv()
			if why == "" {
				t.Fatalf("a placeholder must be refused, got email=%q password=%q", email, password)
			}
			if !strings.Contains(why, tc.says) {
				t.Errorf("the reason must name the variable to fix, got %q", why)
			}
			if email != "" || password != "" {
				t.Errorf("a refused pair must not carry credentials through: email=%q password=%q", email, password)
			}
		})
	}
}

// Real values still seed, and an unset pair is simply "nothing to do" — not an
// error, so a deployment that deliberately registers through the UI keeps
// booting.
func TestBootstrapAdminAcceptsRealValuesAndEmpty(t *testing.T) {
	t.Setenv("ADMIN_EMAIL", "owner@cms-studio.io")
	t.Setenv("ADMIN_PASSWORD", "a-real-strong-password")
	email, password, why := BootstrapAdminFromEnv()
	if why != "" {
		t.Fatalf("real credentials were refused: %s", why)
	}
	if email != "owner@cms-studio.io" || password != "a-real-strong-password" {
		t.Errorf("real credentials were mangled: email=%q password=%q", email, password)
	}

	t.Setenv("ADMIN_EMAIL", "")
	t.Setenv("ADMIN_PASSWORD", "")
	email, password, why = BootstrapAdminFromEnv()
	if why != "" || email != "" || password != "" {
		t.Errorf("an unset pair should be a quiet no-op, got email=%q password=%q why=%q", email, password, why)
	}

	// Only one of the two set: still a no-op, because the boot loop requires
	// both to create an account.
	t.Setenv("ADMIN_EMAIL", "owner@cms-studio.io")
	t.Setenv("ADMIN_PASSWORD", "")
	email, password, why = BootstrapAdminFromEnv()
	if why != "" || email == "" || password != "" {
		t.Errorf("half a pair should pass through as a no-op, got email=%q password=%q why=%q", email, password, why)
	}
}

func TestInitialsOf(t *testing.T) {
	cases := []struct {
		name, fallback, want string
	}{
		{"Alex Rivera", "U", "AR"},
		{"  Élodie   Åberg ", "U", "ÉÅ"},
		{"日本語 テスト", "U", "日テ"},
		{"", "SA", "SA"},
		{"   ", "U", "U"},
	}
	for _, tc := range cases {
		if got := InitialsOf(tc.name, tc.fallback); got != tc.want {
			t.Errorf("InitialsOf(%q, %q) = %q, want %q", tc.name, tc.fallback, got, tc.want)
		}
	}
}
