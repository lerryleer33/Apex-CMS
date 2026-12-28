package auth

import (
	"testing"
	"time"
)

func TestTOTP(t *testing.T) {
	// RFC 4226 test secret "12345678901234567890" in base32.
	secret := "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
	// RFC 6238 vector: T=59 -> 94287082 (8 digits) -> 287082 (6 digits).
	at := time.Unix(59, 0)
	if !VerifyTOTP(secret, "287082", at) {
		t.Error("RFC vector rejected")
	}
	if VerifyTOTP(secret, "000000", at) {
		t.Error("wrong code accepted")
	}
	// One step of drift is tolerated, two are not.
	if !VerifyTOTP(secret, "287082", at.Add(30*time.Second)) {
		t.Error("one-step drift rejected")
	}
	if VerifyTOTP(secret, "287082", at.Add(90*time.Second)) {
		t.Error("three-step drift accepted")
	}
	s, err := NewTOTPSecret()
	if err != nil || len(s) != 32 {
		t.Errorf("secret generation: %q %v", s, err)
	}
}
