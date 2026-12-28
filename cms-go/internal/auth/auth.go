// Package auth provides password hashing and JWT session tokens for the CMS.
package auth

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/bcrypt"

	"moderncms/internal/placeholder"
)

// Claims are the session claims embedded in every token.
type Claims struct {
	UserID      string `json:"uid"`
	Name        string `json:"name"`
	Email       string `json:"email"`
	Role        string `json:"role"`
	WorkspaceID string `json:"wid,omitempty"`
	// SessionVersion is the user's session generation at issue time. A
	// password change/reset or role change bumps the stored generation,
	// which revokes every token issued before it — a JWT alone cannot be
	// un-issued, so the version is what makes revocation possible.
	SessionVersion int `json:"sv,omitempty"`
	jwt.RegisteredClaims
}

// DefaultWorkspaceID adalah workspace bawaan untuk deployment single-tenant atau data lama.
const DefaultWorkspaceID = "default"

type workspaceCtxKey struct{}

// WithWorkspace menyimpan workspace ID ke dalam context agar query store terisolasi per tenant.
func WithWorkspace(ctx context.Context, workspaceID string) context.Context {
	if strings.TrimSpace(workspaceID) == "" {
		workspaceID = DefaultWorkspaceID
	}
	return context.WithValue(ctx, workspaceCtxKey{}, workspaceID)
}

// WorkspaceFromContext mengambil workspace ID dari context, default ke DefaultWorkspaceID.
func WorkspaceFromContext(ctx context.Context) string {
	if v, ok := ctx.Value(workspaceCtxKey{}).(string); ok && strings.TrimSpace(v) != "" {
		return v
	}
	return DefaultWorkspaceID
}

// MinPasswordLength is the shortest password this system accepts. It is exported
// so deployment configuration can be checked against the same rule the hashing
// path enforces, instead of restating the number somewhere else.
const MinPasswordLength = 8

// HashPassword hashes a plaintext password with bcrypt (cost 12).
func HashPassword(password string) (string, error) {
	if len(password) < MinPasswordLength {
		return "", errors.New("password must be at least 8 characters")
	}
	bytes, err := bcrypt.GenerateFromPassword([]byte(password), 12)
	if err != nil {
		return "", err
	}
	return string(bytes), nil
}

// CheckPassword verifies a plaintext password against a bcrypt hash.
func CheckPassword(hash, password string) bool {
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) == nil
}

// devFallbackSecret is the signing secret printed in this repository. It is
// only ever used when the operator explicitly opts in with
// ALLOW_DEV_JWT_SECRET=1 (local development); configcheck refuses to boot
// otherwise, because anyone who has read the source can forge an Admin
// token for any workspace with it.
const devFallbackSecret = "dev-only-insecure-secret-change-me"

// ServerSecret resolves the JWT signing secret. A fixed dev secret keeps
// dev/test frictionless; production must set JWT_SECRET.
//
// A documented placeholder is treated exactly like an unset value: it is
// published in this repository, so signing with it is no better than signing
// with the development fallback — it only looks configured. Falling back here
// means a wrong paste cannot quietly become the production signing key, and
// UsingDevelopmentSecret reports the state through /api/health and the boot log
// instead of leaving it invisible.
func ServerSecret() []byte {
	s := strings.TrimSpace(os.Getenv("JWT_SECRET"))
	if s == "" || placeholder.Is(s) {
		return []byte(devFallbackSecret)
	}
	return []byte(s)
}

// UsingDevelopmentSecret reports whether sessions are signed with a secret that
// is printed in this repository. Sessions on such a deployment can be forged by
// anyone who has read the source, so it is reported through /api/health — a
// check an operator can run from outside the container, rather than a warning
// buried in a log nobody reads.
func UsingDevelopmentSecret() bool {
	s := strings.TrimSpace(os.Getenv("JWT_SECRET"))
	return s == "" || placeholder.Is(s)
}

// DevSecretAllowed reports the explicit local-development opt-in to the
// published fallback secret. It is never implied by a missing JWT_SECRET:
// forgetting the variable on a deployment must stop the boot, not silently
// sign sessions with a public secret.
func DevSecretAllowed() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("ALLOW_DEV_JWT_SECRET"))) {
	case "1", "true", "yes", "on":
		return true
	}
	return false
}

// SignToken issues an HS256 session token valid for 24 hours.
func SignToken(userID, name, email, role string) (string, error) {
	return SignTokenWithWorkspace(userID, name, email, role, DefaultWorkspaceID, 0)
}

// SignTokenWithWorkspace menerbitkan JWT session yang terikat ke workspace
// tertentu dan generasi sesi user saat ini.
func SignTokenWithWorkspace(userID, name, email, role, workspaceID string, sessionVersion int) (string, error) {
	if strings.TrimSpace(workspaceID) == "" {
		workspaceID = DefaultWorkspaceID
	}
	claims := Claims{
		UserID:         userID,
		Name:           name,
		Email:          email,
		Role:           role,
		WorkspaceID:    workspaceID,
		SessionVersion: sessionVersion,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   userID,
			IssuedAt:  jwt.NewNumericDate(time.Now()),
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(24 * time.Hour)),
			Issuer:    "modern-headless-cms",
		},
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return token.SignedString(ServerSecret())
}

// ParseToken validates a token string and returns its claims.
func ParseToken(tokenString string) (*Claims, error) {
	claims := &Claims{}
	token, err := jwt.ParseWithClaims(tokenString, claims, func(t *jwt.Token) (interface{}, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("unexpected signing method: %v", t.Header["alg"])
		}
		return ServerSecret(), nil
	})
	if err != nil {
		return nil, err
	}
	if !token.Valid {
		return nil, errors.New("invalid token")
	}
	return claims, nil
}

// IsExpiredToken reports whether a ParseToken failure was caused by the exp
// claim being in the past. Callers use it to tell "your session ran out" apart
// from "this token was never valid" (bad signature, malformed, wrong alg).
func IsExpiredToken(err error) bool {
	return errors.Is(err, jwt.ErrTokenExpired)
}

// BearerToken extracts the raw token from an "Authorization: Bearer x" header.
func BearerToken(header string) string {
	header = strings.TrimSpace(header)
	if len(header) > 7 && strings.EqualFold(header[:7], "Bearer ") {
		return strings.TrimSpace(header[7:])
	}
	return ""
}

// NormalizeRole validates a role string, returning a non-empty role or "".
func NormalizeRole(role string) string {
	switch role {
	case "Admin", "Editor", "Viewer":
		return role
	}
	return ""
}
