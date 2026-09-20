package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"time"
)

// ResetTokenTTL is how long a password-reset link stays usable. It is short on
// purpose: the link is delivered out-of-band (the server log on this
// deployment), so this window is what bounds how long a leaked link is worth
// anything.
const ResetTokenTTL = 30 * time.Minute

// NewResetToken mints a single-use password-reset token. It returns the value
// that goes into the link, plus the digest to store; the plaintext is never
// persisted or logged anywhere but the link itself, so a database leak cannot
// be replayed against the API.
//
// 32 random bytes from crypto/rand: guessing one has the same odds as guessing
// a session secret, which is what makes a reset endpoint safe to expose
// without authentication.
func NewResetToken() (token, hash string, err error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", "", err
	}
	token = base64.RawURLEncoding.EncodeToString(raw)
	return token, HashResetToken(token), nil
}

// HashResetToken maps a token to the value stored in password_resets. Reset
// lookups go through this digest, so the stored rows are useless to anyone who
// reads them.
func HashResetToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}
