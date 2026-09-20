package secret

import (
	"encoding/base64"
	"errors"
	"slices"
	"strings"
	"testing"
)

func TestCipher_RoundTripsAValue(t *testing.T) {
	c, err := New([]byte("server-secret-under-test"))
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	for _, key := range []string{"sk-or-v1-abcdef", "re_1234567890", "non-ascii-ümlaut", strings.Repeat("x", 4096)} {
		sealed, err := c.Seal(key)
		if err != nil {
			t.Fatalf("Seal(%q): %v", key, err)
		}
		if strings.Contains(sealed, key) && key != "" {
			t.Errorf("sealed value leaks the plaintext: %q", sealed)
		}
		got, err := c.Open(sealed)
		if err != nil {
			t.Fatalf("Open: %v", err)
		}
		if got != key {
			t.Errorf("round trip = %q, want %q", got, key)
		}
	}
}

func TestCipher_SameInputSealsDifferently(t *testing.T) {
	c, _ := New([]byte("server-secret"))
	first, _ := c.Seal("sk-or-v1-same-value")
	second, _ := c.Seal("sk-or-v1-same-value")
	if first == second {
		t.Error("two seals of the same key produced identical ciphertext — the nonce is not random, so rows could be compared")
	}
}

// A rotated JWT_SECRET is the expected cost of keying storage from it. The point
// of this test is that it fails loudly and specifically, so the studio can ask
// for the key again instead of reporting "AI is unconfigured".
func TestCipher_AnotherKeyMaterialCannotOpen(t *testing.T) {
	sealer, _ := New([]byte("original-secret"))
	sealed, _ := sealer.Seal("sk-or-v1-secret")

	afterRotation, _ := New([]byte("rotated-secret"))
	if _, err := afterRotation.Open(sealed); !errors.Is(err, ErrUnreadable) {
		t.Errorf("Open after rotation = %v, want ErrUnreadable", err)
	}
}

func TestCipher_TamperingIsUnreadableNotCorrupt(t *testing.T) {
	c, _ := New([]byte("server-secret"))
	sealed, _ := c.Seal("sk-or-v1-secret")

	// Tampering is done on the decoded bytes, not on the base64 characters: the
	// trailing characters of the last group carry bits a decoder discards, so
	// editing them can leave the ciphertext byte-identical — a weak test that
	// would pass no matter what. Every byte matters here: the nonce, the payload
	// and the authentication tag.
	raw, err := base64.RawStdEncoding.DecodeString(sealed)
	if err != nil {
		t.Fatalf("decode sealed value: %v", err)
	}
	for i := range raw {
		for _, mask := range []byte{0x01, 0x80} {
			tampered := slices.Clone(raw)
			tampered[i] ^= mask
			bad := base64.RawStdEncoding.EncodeToString(tampered)
			if _, err := c.Open(bad); !errors.Is(err, ErrUnreadable) {
				t.Errorf("flipping bit 0x%02x of byte %d still opened (err = %v)", mask, i, err)
			}
		}
	}
	// Truncation must not be read as a shorter secret either.
	for _, n := range []int{0, 1, len(raw) / 2, len(raw) - 1} {
		if _, err := c.Open(base64.RawStdEncoding.EncodeToString(raw[:n])); !errors.Is(err, ErrUnreadable) {
			t.Errorf("Open(truncated to %d bytes) = %v, want ErrUnreadable", n, err)
		}
	}
	for _, bad := range []string{"", "not base64!!", "AAAA"} {
		if _, err := c.Open(bad); !errors.Is(err, ErrUnreadable) {
			t.Errorf("Open(%q) = %v, want ErrUnreadable", bad, err)
		}
	}
}

func TestCipher_KeyMaterialIsRequired(t *testing.T) {
	if _, err := New(nil); err == nil {
		t.Error("New(nil) succeeded; an empty server secret would seal with a well-known key")
	}
	var uninitialised *Cipher
	if _, err := uninitialised.Open("anything"); err == nil {
		t.Error("a nil cipher opened a value")
	}
}

func TestHint_NeverRevealsAShortSecret(t *testing.T) {
	cases := []struct {
		value string
		want  string
	}{
		{"sk-or-v1-abcdef", "cdef"},
		{"abcd", ""},          // the hint would be the whole value
		{"abcde", ""},         // four of five characters is most of the secret
		{"12345678", ""},      // not more than twice the hint length
		{"123456789", "6789"}, // long enough to reveal a tail
		{"", ""},
	}
	for _, tc := range cases {
		if got := Hint(tc.value, 4); got != tc.want {
			t.Errorf("Hint(%q) = %q, want %q", tc.value, got, tc.want)
		}
	}
}
