package middleware

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"

	"moderncms/internal/auth"
)

// resetAuthEnv puts the middleware in its production configuration: a signing
// secret is set, so legacy x-user-role header trust is off.
func resetAuthEnv(t *testing.T) {
	t.Helper()
	t.Setenv("JWT_SECRET", "unit-test-secret")
	t.Setenv("DEV_HEADER_AUTH", "")
}

// router wires the middleware exactly like main.go does: authenticate every
// request, then gate privileged routes with RequireRole.
func router() *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(AuthRequired(nil))
	r.GET("/api/public", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{
			"role":          string(GetRequestRole(c)),
			"authenticated": authenticated(c),
		})
	})
	r.GET("/api/admin", RequireRole(RoleAdmin), func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"ok": true})
	})
	return r
}

// signToken builds a token for an arbitrary secret and expiry, which is how the
// test produces what auth.SignToken never would: an expired session and a token
// signed with the wrong secret.
func signToken(t *testing.T, secret []byte, role string, expiry time.Time) string {
	t.Helper()
	claims := auth.Claims{
		UserID: "user_forged",
		Name:   "Forged User",
		Email:  "forged@test.io",
		Role:   role,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   "user_forged",
			IssuedAt:  jwt.NewNumericDate(expiry.Add(-2 * time.Hour)),
			ExpiresAt: jwt.NewNumericDate(expiry),
			Issuer:    "modern-headless-cms",
		},
	}
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(secret)
	if err != nil {
		t.Fatalf("signing test token: %v", err)
	}
	return signed
}

// do performs a request with an optional raw Authorization header value.
func do(t *testing.T, r *gin.Engine, path, authorization string) (*httptest.ResponseRecorder, map[string]interface{}) {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	if authorization != "" {
		req.Header.Set("Authorization", authorization)
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	body := map[string]interface{}{}
	if w.Body.Len() > 0 {
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
			t.Fatalf("decoding response %q: %v", w.Body.String(), err)
		}
	}
	return w, body
}

func TestAuthRequiredAndRequireRole(t *testing.T) {
	resetAuthEnv(t)
	validAdmin, err := auth.SignToken("user_admin", "Admin User", "admin@test.io", "Admin")
	if err != nil {
		t.Fatalf("SignToken: %v", err)
	}
	validViewer, err := auth.SignToken("user_viewer", "Viewer User", "viewer@test.io", "Viewer")
	if err != nil {
		t.Fatalf("SignToken: %v", err)
	}
	expiredAdmin := signToken(t, auth.ServerSecret(), "Admin", time.Now().Add(-time.Minute))
	wrongSecretAdmin := signToken(t, []byte("some-other-secret"), "Admin", time.Now().Add(time.Hour))

	cases := []struct {
		name          string
		path          string
		authorization string
		wantStatus    int
		wantCode      string // response "code" field; "" means no code expected
	}{
		{
			name:       "anonymous request without credentials stays an anonymous Viewer",
			path:       "/api/public",
			wantStatus: http.StatusOK,
		},
		{
			name:       "anonymous request to a privileged route is 401, not 403",
			path:       "/api/admin",
			wantStatus: http.StatusUnauthorized,
			wantCode:   "unauthenticated",
		},
		{
			name:          "valid Admin token works",
			path:          "/api/admin",
			authorization: "Bearer " + validAdmin,
			wantStatus:    http.StatusOK,
		},
		{
			name:          "valid Viewer token is 403: signed in, too little privilege",
			path:          "/api/admin",
			authorization: "Bearer " + validViewer,
			wantStatus:    http.StatusForbidden,
		},
		{
			name:          "expired token is 401 (token_expired), never 403",
			path:          "/api/admin",
			authorization: "Bearer " + expiredAdmin,
			wantStatus:    http.StatusUnauthorized,
			wantCode:      "token_expired",
		},
		{
			name:          "expired token on a public route is rejected too",
			path:          "/api/public",
			authorization: "Bearer " + expiredAdmin,
			wantStatus:    http.StatusUnauthorized,
			wantCode:      "token_expired",
		},
		{
			name:          "token signed with another secret is 401 (invalid_token)",
			path:          "/api/admin",
			authorization: "Bearer " + wrongSecretAdmin,
			wantStatus:    http.StatusUnauthorized,
			wantCode:      "invalid_token",
		},
		{
			name:          "malformed token is 401 (invalid_token)",
			path:          "/api/admin",
			authorization: "Bearer not-a-jwt",
			wantStatus:    http.StatusUnauthorized,
			wantCode:      "invalid_token",
		},
		{
			name:          "non-Bearer credentials count as no credentials at all",
			path:          "/api/admin",
			authorization: "Basic YWRtaW46YWRtaW4=",
			wantStatus:    http.StatusUnauthorized,
			wantCode:      "unauthenticated",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w, body := do(t, router(), tc.path, tc.authorization)
			if w.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d (body %s)", w.Code, tc.wantStatus, w.Body.String())
			}
			if tc.wantCode == "" {
				return
			}
			if got, _ := body["code"].(string); got != tc.wantCode {
				t.Fatalf("code = %q, want %q (body %s)", got, tc.wantCode, w.Body.String())
			}
		})
	}
}

func TestAuthRequiredRejectsPresentedCredentialsPerRFC6750(t *testing.T) {
	resetAuthEnv(t)
	expired := signToken(t, auth.ServerSecret(), "Admin", time.Now().Add(-time.Minute))

	w, _ := do(t, router(), "/api/admin", "Bearer "+expired)
	if got := w.Header().Get("WWW-Authenticate"); got != `Bearer error="token_expired"` {
		t.Fatalf("WWW-Authenticate = %q, want the RFC 6750 error challenge", got)
	}
}

func TestGetRequestRoleNeverEscalatesOnAnonymousRequests(t *testing.T) {
	resetAuthEnv(t)
	w, body := do(t, router(), "/api/public", "")
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", w.Code)
	}
	if body["role"] != string(RoleViewer) {
		t.Fatalf("anonymous role = %v, want Viewer", body["role"])
	}
	if body["authenticated"] != false {
		t.Fatalf("anonymous request must not be authenticated (body %s)", w.Body.String())
	}
}

// DEV_HEADER_AUTH=1 keeps the legacy header fallback alive for local work and
// the older e2e suites, but only when no token was presented: a token that
// fails to verify is still rejected, so dev mode cannot be used to turn a bad
// token into an Admin session.
func TestDevHeaderTrustAppliesOnlyWithoutAToken(t *testing.T) {
	t.Setenv("JWT_SECRET", "")
	t.Setenv("DEV_HEADER_AUTH", "1")

	req := httptest.NewRequest(http.MethodGet, "/api/admin", nil)
	req.Header.Set("x-user-role", "Admin")
	w := httptest.NewRecorder()
	router().ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("dev header fallback: status = %d, want 200 (body %s)", w.Code, w.Body.String())
	}

	expired := signToken(t, auth.ServerSecret(), "Admin", time.Now().Add(-time.Minute))
	req = httptest.NewRequest(http.MethodGet, "/api/admin", nil)
	req.Header.Set("x-user-role", "Admin")
	req.Header.Set("Authorization", "Bearer "+expired)
	w = httptest.NewRecorder()
	router().ServeHTTP(w, req)
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("dev mode with a bad token: status = %d, want 401 (body %s)", w.Code, w.Body.String())
	}
}
