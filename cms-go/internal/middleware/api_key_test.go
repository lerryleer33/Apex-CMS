package middleware

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"moderncms/internal/ratelimit"
)

// stubChecker stands in for the PostgreSQL-backed limiter: a test chooses the
// answer the limiter would give, and can see which path was taken.
type stubChecker struct {
	answer       ratelimit.Result
	checkCalls   int
	resolveCalls int
	lastKey      string
	lastColl     string
}

func (s *stubChecker) Check(_ context.Context, keyString, requestedCollection string) ratelimit.Result {
	s.checkCalls++
	s.lastKey, s.lastColl = keyString, requestedCollection
	return s.answer
}

func (s *stubChecker) Resolve(_ context.Context, keyString, requestedCollection string) ratelimit.Result {
	s.resolveCalls++
	s.lastKey, s.lastColl = keyString, requestedCollection
	return s.answer
}

func editorOnlyRouter(checker KeyChecker) *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(APIKeyAuth(checker))
	r.Use(AuthRequired(nil))
	requireEditor := RequireRole(RoleAdmin, RoleEditor)
	r.GET("/api/content/:collection", requireEditor, func(c *gin.Context) {
		role := GetRequestRole(c)
		name := ""
		if raw, ok := c.Get("user"); ok {
			if u, ok := raw.(UserContext); ok {
				name = u.Name
			}
		}
		c.JSON(http.StatusOK, gin.H{"role": string(role), "who": name})
	})
	return r
}

func sendKeyRequest(r *gin.Engine, req *http.Request) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	return rec
}

func keyRequest(method, target, key string) *http.Request {
	req := httptest.NewRequest(method, target, nil)
	req.Header.Set("x-api-key", key)
	return req
}

func TestEditorKeyAuthenticatesAndReachesWriteRoutes(t *testing.T) {
	checker := &stubChecker{answer: ratelimit.Result{
		Allowed: true, Status: 200, Limit: 60, Remaining: 59,
		KeyID: "key_1", KeyName: "Build pipeline", Role: "editor",
	}}
	rec := sendKeyRequest(editorOnlyRouter(checker), keyRequest(http.MethodGet, "/api/content/work", "cms_live_abc"))

	if rec.Code != http.StatusOK {
		t.Fatalf("an editor key should pass an editor route, got %d: %s", rec.Code, rec.Body.String())
	}
	var body map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	if body["role"] != "Editor" || body["who"] != "Build pipeline" {
		t.Errorf("the key's identity should reach the handler, got %v", body)
	}
	if checker.checkCalls != 1 || checker.resolveCalls != 0 {
		t.Errorf("a network request is the accounting path: check=%d resolve=%d",
			checker.checkCalls, checker.resolveCalls)
	}
	if checker.lastColl != "work" {
		t.Errorf("the collection in the path must be checked against the key's scope, got %q", checker.lastColl)
	}
	if got := rec.Header().Get("X-RateLimit-Remaining"); got != "59" {
		t.Errorf("quota headers should be reported, got %q", got)
	}
}

func TestViewerKeyCannotReachWriteRoutes(t *testing.T) {
	checker := &stubChecker{answer: ratelimit.Result{
		Allowed: true, Status: 200, Limit: 60, Remaining: 60,
		KeyID: "key_2", KeyName: "Analytics", Role: "viewer",
	}}
	rec := sendKeyRequest(editorOnlyRouter(checker), keyRequest(http.MethodGet, "/api/content/work", "cms_live_viewer"))

	if rec.Code != http.StatusForbidden {
		t.Fatalf("a viewer key must be refused on a write route, got %d", rec.Code)
	}
	// Refused by role, not by identity: the caller authenticated fine.
	if body := rec.Body.String(); !strings.Contains(body, "Viewer") {
		t.Errorf("the refusal should name the role it saw, got %s", body)
	}
}

func TestRejectedKeyAnswersWithTheLimiterWording(t *testing.T) {
	checker := &stubChecker{answer: ratelimit.Result{
		Allowed: false, Status: 401, Error: "Invalid API Key provided.",
	}}
	rec := sendKeyRequest(editorOnlyRouter(checker), keyRequest(http.MethodGet, "/api/content/work", "cms_live_wrong"))

	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("an invalid key must be 401, got %d", rec.Code)
	}
	var body map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	if body["error"] != "Invalid API Key provided." {
		t.Errorf("the API's wording should pass through, got %v", body["error"])
	}
	if body["success"] != false {
		t.Errorf("a rejection must not look like a success: %v", body)
	}
}

func TestCollectionScopeRefusalKeepsItsOwnStatus(t *testing.T) {
	checker := &stubChecker{answer: ratelimit.Result{
		Allowed: false, Status: 403,
		Error: "API Key 'Analytics' does not have permissions to access collection 'secrets'.",
		KeyID: "key_2", KeyName: "Analytics", Role: "viewer",
	}}
	rec := sendKeyRequest(editorOnlyRouter(checker), keyRequest(http.MethodGet, "/api/content/secrets", "cms_live_scoped"))

	if rec.Code != http.StatusForbidden {
		t.Fatalf("a scope refusal is 403, got %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "does not have permissions") {
		t.Errorf("the scope refusal should be explained, got %s", rec.Body.String())
	}
}

func TestRateLimitedKeyReportsRetryAfter(t *testing.T) {
	checker := &stubChecker{answer: ratelimit.Result{
		Allowed: false, Status: 429, Limit: 60, RetryAfter: 42,
		Error: "Rate limit threshold exceeded: Maximum 60 requests/minute reached for key 'Analytics'.",
	}}
	rec := sendKeyRequest(editorOnlyRouter(checker), keyRequest(http.MethodGet, "/api/content/work", "cms_live_busy"))

	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429, got %d", rec.Code)
	}
	if got := rec.Header().Get("Retry-After"); got != "42" {
		t.Errorf("Retry-After should be 42, got %q", got)
	}
	var body map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	if body["limit"] != float64(60) || body["remaining"] != float64(0) {
		t.Errorf("a 429 body should describe the quota, got %v", body)
	}
}

// A tool call inside /api/mcp makes several API requests; the outer request was
// already charged, so the nested ones must not be charged again — otherwise the
// operator's quota would depend on how a tool happens to be implemented.
func TestNestedToolCallsResolveInsteadOfConsumingQuota(t *testing.T) {
	checker := &stubChecker{answer: ratelimit.Result{
		Allowed: true, Status: 200, KeyID: "key_1", KeyName: "Claude Desktop", Role: "editor",
	}}
	r := editorOnlyRouter(checker)

	req := keyRequest(http.MethodGet, "/api/content/work", "cms_live_nested")
	req = req.WithContext(WithInternalCall(req.Context()))
	rec := sendKeyRequest(r, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("the nested call should still succeed, got %d", rec.Code)
	}
	if checker.resolveCalls != 1 || checker.checkCalls != 0 {
		t.Errorf("a nested call must resolve, not charge: check=%d resolve=%d",
			checker.checkCalls, checker.resolveCalls)
	}
	if got := rec.Header().Get("X-RateLimit-Limit"); got != "" {
		t.Errorf("a nested call has no quota of its own to report, got limit %q", got)
	}
}

// The marker must not be forgeable from the network: a header that claims to be
// an internal call has to be ignored.
func TestInternalMarkerCannotBeForgedByAHeader(t *testing.T) {
	checker := &stubChecker{answer: ratelimit.Result{
		Allowed: true, Status: 200, Limit: 60, Remaining: 59, KeyID: "key_1", Role: "editor",
	}}
	req := keyRequest(http.MethodGet, "/api/content/work", "cms_live_nested")
	req.Header.Set("X-MCP-Internal", "1")

	sendKeyRequest(editorOnlyRouter(checker), req)
	if checker.checkCalls != 1 {
		t.Errorf("a network request must always be charged: check=%d resolve=%d",
			checker.checkCalls, checker.resolveCalls)
	}
}

func TestSessionTokensAreLeftToAuthRequired(t *testing.T) {
	checker := &stubChecker{}
	rec := sendKeyRequest(editorOnlyRouter(checker), func() *http.Request {
		req := httptest.NewRequest(http.MethodGet, "/api/content/work", nil)
		req.Header.Set("Authorization", "Bearer eyJhbGciOiJIUzI1NiJ9.not-a-real-jwt")
		return req
	}())

	if checker.checkCalls != 0 || checker.resolveCalls != 0 {
		t.Errorf("a JWT is not an API key: check=%d resolve=%d", checker.checkCalls, checker.resolveCalls)
	}
	// AuthRequired sees an unverifiable token and rejects it, rather than
	// downgrading the caller to an anonymous Viewer.
	if rec.Code != http.StatusUnauthorized {
		t.Errorf("an unverifiable token is 401, got %d", rec.Code)
	}
}
