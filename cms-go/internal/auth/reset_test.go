package auth

import (
	"strings"
	"testing"
	"time"
)

// A reset token is the only thing standing between a public endpoint and an
// account takeover, so its entropy and its digest are worth pinning down.
func TestNewResetToken(t *testing.T) {
	token, hash, err := NewResetToken()
	if err != nil {
		t.Fatalf("NewResetToken: %v", err)
	}
	if len(token) < 40 {
		t.Fatalf("token is too short to be unguessable: %d chars", len(token))
	}
	if strings.ContainsAny(token, "+/=") {
		t.Fatalf("token must survive a URL query string, got %q", token)
	}
	if hash != HashResetToken(token) {
		t.Fatalf("returned hash does not match HashResetToken(token)")
	}
	if len(hash) != 64 {
		t.Fatalf("hash should be a 64-char sha256 hex digest, got %d chars", len(hash))
	}
	if strings.Contains(hash, token) {
		t.Fatalf("the stored digest must not contain the token itself")
	}
}

func TestNewResetTokenIsUnique(t *testing.T) {
	seen := make(map[string]bool, 512)
	for i := 0; i < 512; i++ {
		token, _, err := NewResetToken()
		if err != nil {
			t.Fatalf("NewResetToken: %v", err)
		}
		if seen[token] {
			t.Fatalf("token collision after %d draws: %q", i, token)
		}
		seen[token] = true
	}
}

func TestHashResetTokenIsStableAndOneWay(t *testing.T) {
	const token = "P8sQ2rLmT4vXyZ0aBcDeFgHiJkLmNoPqRsTuVwXyZ0a"
	first := HashResetToken(token)
	if first != HashResetToken(token) {
		t.Fatalf("hashing the same token twice produced different digests")
	}
	if first == HashResetToken(token+"x") {
		t.Fatalf("a different token must produce a different digest")
	}
	if strings.Contains(strings.ToLower(first), token) {
		t.Fatalf("digest leaks the token")
	}
}

func TestResetTokenTTLIsShortButUsable(t *testing.T) {
	if ResetTokenTTL < 5*time.Minute {
		t.Fatalf("a reset link that dies in %s is unusable in practice", ResetTokenTTL)
	}
	if ResetTokenTTL > time.Hour {
		t.Fatalf("a reset link valid for %s is too long-lived for a log-delivered secret", ResetTokenTTL)
	}
}
