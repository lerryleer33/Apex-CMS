// Package secret seals small credentials — today, AI provider API keys an
// operator types into the studio — before they are written to the database.
//
// The database is the one place a credential can outlive the process: it is
// dumped, copied into staging, backed up nightly, and often readable by more
// people than the server's environment. Sealing with a key that only the running
// process can derive means such a copy is inert.
//
// The key comes from JWT_SECRET through HKDF, so no new environment variable is
// introduced and no second secret has to be rotated. The cost is deliberate and
// documented: rotating JWT_SECRET makes previously sealed values unreadable, and
// Open reports that as ErrUnreadable so callers can ask for the value again
// instead of failing obscurely.
package secret

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
)

// info binds the derived key to this one purpose. Deriving with a label rather
// than using the server secret directly means the same JWT_SECRET can key other
// features later without any of them sharing a key.
const info = "apex-cms/ai-provider-keys/v1"

// ErrUnreadable reports a value that this server secret cannot open: a rotated
// JWT_SECRET, a value from another deployment, or a tampered row. Callers should
// treat it as "re-enter the credential", never as "no credential configured".
var ErrUnreadable = errors.New("secret: value cannot be decrypted with this server secret")

// Cipher seals and opens short values with AES-256-GCM.
type Cipher struct{ aead cipher.AEAD }

// New derives a sealing key from arbitrary key material (this is JWT_SECRET).
// The same material always yields the same key, which is what makes sealed
// values survive a restart.
func New(keyMaterial []byte) (*Cipher, error) {
	if len(keyMaterial) == 0 {
		return nil, errors.New("secret: key material is empty")
	}
	key, err := hkdf.Key(sha256.New, keyMaterial, nil, info, 32)
	if err != nil {
		return nil, fmt.Errorf("secret: derive key: %w", err)
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("secret: build cipher: %w", err)
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("secret: build GCM: %w", err)
	}
	return &Cipher{aead: aead}, nil
}

// Seal encrypts plaintext and returns base64(nonce || ciphertext). A fresh
// random nonce per call means sealing the same key twice yields different
// ciphertext, so rows cannot be compared to learn that two deployments share a
// credential.
func (c *Cipher) Seal(plaintext string) (string, error) {
	if c == nil || c.aead == nil {
		return "", errors.New("secret: cipher is not initialised")
	}
	nonce := make([]byte, c.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", fmt.Errorf("secret: nonce: %w", err)
	}
	sealed := c.aead.Seal(nonce, nonce, []byte(plaintext), nil)
	return base64.RawStdEncoding.EncodeToString(sealed), nil
}

// Open reverses Seal. Every failure — wrong key, truncated value, a byte
// flipped — comes back as ErrUnreadable, because the caller's response is the
// same in all of those cases and the distinction would only leak detail.
func (c *Cipher) Open(sealed string) (string, error) {
	if c == nil || c.aead == nil {
		return "", errors.New("secret: cipher is not initialised")
	}
	raw, err := base64.RawStdEncoding.DecodeString(strings.TrimSpace(sealed))
	if err != nil {
		return "", ErrUnreadable
	}
	size := c.aead.NonceSize()
	if len(raw) < size {
		return "", ErrUnreadable
	}
	plain, err := c.aead.Open(nil, raw[:size], raw[size:], nil)
	if err != nil {
		return "", ErrUnreadable
	}
	return string(plain), nil
}

// Hint is what the studio may show about a stored credential: the last few
// characters, never anything close to the whole value. A value has to be more
// than twice the hint length before any of it is shown — four characters of a
// five-character secret would be most of the secret. Real provider keys are tens
// of characters, so this only ever hides short values.
func Hint(value string, length int) string {
	value = strings.TrimSpace(value)
	if length <= 0 || len(value) <= length*2 {
		return ""
	}
	return value[len(value)-length:]
}
