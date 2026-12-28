package ratelimit

import "testing"

// Keys are stored as digests: the stored value must never be usable as the
// key itself, and hashing must be stable so authentication can look the
// presented key up by its digest.
func TestHashKey(t *testing.T) {
	key := "cms_live_0123456789abcdef01234567"
	h := HashKey(key)
	if h == key {
		t.Fatal("HashKey returned the plaintext key")
	}
	if len(h) != 64 {
		t.Fatalf("HashKey length = %d, want 64 hex chars", len(h))
	}
	if HashKey(key) != h {
		t.Fatal("HashKey is not deterministic")
	}
	if HashKey(key+"x") == h {
		t.Fatal("different keys hashed to the same digest")
	}
	// The prefix and id are display identifiers; their digests must not
	// collide with the full key's, or they would authenticate again.
	if HashKey(key[:15]) == h {
		t.Fatal("key prefix hashes to the full key digest")
	}
}
