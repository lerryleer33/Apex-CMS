package middleware

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/auth"
	"moderncms/internal/ratelimit"
)

// KeyChecker validates a presented API key, enforces its collection scope and,
// on the accounting path, consumes one unit of its quota.
type KeyChecker interface {
	Check(ctx context.Context, keyString, requestedCollection string) ratelimit.Result
	Resolve(ctx context.Context, keyString, requestedCollection string) ratelimit.Result
}

// internalCallKey marks a request that an in-process caller has already
// accounted for. The key is an unexported struct type, so it cannot be forged
// from an HTTP header or query string: only code running in this process can
// put it in a context. Network requests can never take this path.
type internalCallKey struct{}

// WithInternalCall marks ctx as an in-process request whose quota has already
// been charged to an outer request.
func WithInternalCall(ctx context.Context) context.Context {
	return context.WithValue(ctx, internalCallKey{}, true)
}

// IsInternalCall reports whether ctx was marked by WithInternalCall.
func IsInternalCall(ctx context.Context) bool {
	marked, _ := ctx.Value(internalCallKey{}).(bool)
	return marked
}

// APIKeyAuth accepts a CMS API key (cms_live_… / cms_test_…) as a credential in
// its own right, on top of the verified JWT that AuthRequired handles.
//
// This is what makes a key a *scoped* credential rather than just a public-read
// token: the key's role decides whether write routes accept it, its
// allowedCollections decides which collections it may touch, and a request that
// passes through here counts against the key's own quota. Requests without a
// key, or with a JWT, are left untouched for AuthRequired.
//
// It must run before AuthRequired. An unverifiable token is rejected here
// rather than downgraded to an anonymous Viewer, for the same reason
// AuthRequired does that: an expired session and a missing privilege must not
// be indistinguishable to the caller.
func APIKeyAuth(checker KeyChecker) gin.HandlerFunc {
	return func(c *gin.Context) {
		key := PresentedKey(c)
		if key == "" {
			c.Next()
			return
		}

		collection := c.Param("collection")
		if collection == "" {
			collection = c.Query("collection")
		}

		var res ratelimit.Result
		if IsInternalCall(c.Request.Context()) {
			res = checker.Resolve(c.Request.Context(), key, collection)
		} else {
			res = checker.Check(c.Request.Context(), key, collection)
		}

		if res.Limit > 0 {
			c.Header("X-RateLimit-Limit", strconv.Itoa(res.Limit))
			c.Header("X-RateLimit-Remaining", strconv.Itoa(res.Remaining))
		}
		if !res.Reset.IsZero() {
			c.Header("X-RateLimit-Reset", res.Reset.UTC().Format(time.RFC3339Nano))
		}

		// A collection-restricted key may only touch collection routes.
		// Scope used to be checked only when a route carried a collection
		// parameter, so a key scoped to one collection could still batch-
		// delete across collections, empty the trash, list media, or — with
		// an admin role — manage users and mint new keys. MCP is allowed
		// through because its tools re-enter this middleware on the nested
		// request, where the same rule applies to the actual operation.
		if res.Allowed && !scopeAllowsRoute(res.AllowedCollections, c.Request.URL.Path) {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
				"success": false,
				"error":   "This API key is restricted to specific collections and cannot use this endpoint.",
			})
			return
		}

		if !res.Allowed {
			if res.RetryAfter > 0 {
				c.Header("Retry-After", strconv.Itoa(res.RetryAfter))
			}
			reset := ""
			if !res.Reset.IsZero() {
				reset = res.Reset.UTC().Format(time.RFC3339Nano)
			}
			c.AbortWithStatusJSON(res.Status, gin.H{
				"success": false, "error": res.Error,
				"retryAfter": res.RetryAfter, "limit": res.Limit,
				"remaining": 0, "reset": reset,
			})
			return
		}

		// The key speaks for a named principal with a bounded role. Handing it
		// to the rest of the chain as "user" means every existing role check,
		// audit trail and handler keeps working unchanged.
		c.Set("user", UserContext{
			ID:          res.KeyID,
			Name:        res.KeyName,
			Role:        string(roleFromKey(res.Role)),
			WorkspaceID: res.WorkspaceID,
		})
		c.Request = c.Request.WithContext(auth.WithWorkspace(c.Request.Context(), res.WorkspaceID))
		// Remember that this identity came from a key. Routes meant for machines
		// use it to refuse a session token, which has an ID too but is bound to
		// a person and to a browser.
		c.Set(apiKeyIdentityKey, true)
		c.Next()
	}
}

// scopeAllowsRoute reports whether a key with this collection scope may use
// a route at all. Unrestricted ("*") keys may use anything their role
// allows; restricted keys only collection content, its revisions, whoami,
// and MCP (whose nested calls are checked again here).
func scopeAllowsRoute(allowed []string, path string) bool {
	for _, a := range allowed {
		if a == "*" {
			return true
		}
	}
	switch {
	case path == "/api/keys/whoami", path == "/api/mcp":
		return true
	case strings.HasPrefix(path, "/api/content/batch/"), strings.HasPrefix(path, "/api/content-batch/"):
		return false // batch items span collections; scope cannot be proven per item here
	case strings.HasPrefix(path, "/api/content/"), strings.HasPrefix(path, "/api/revisions/"):
		return true
	}
	return false
}

// apiKeyIdentityKey marks a gin context whose identity was established by an
// API key rather than by a session token.
const apiKeyIdentityKey = "apiKeyIdentity"

// AuthenticatedByKey reports whether this request was authenticated with an API
// key. A session identity has an ID too, so "is there a user?" is not enough to
// tell a machine apart from a browser.
func AuthenticatedByKey(c *gin.Context) bool {
	byKey, _ := c.Get(apiKeyIdentityKey)
	marked, _ := byKey.(bool)
	return marked
}

// IsAPIKey reports whether s looks like a CMS API key.
func IsAPIKey(s string) bool {
	lower := strings.ToLower(strings.TrimSpace(s))
	return strings.HasPrefix(lower, "cms_live_") || strings.HasPrefix(lower, "cms_test_")
}

// PresentedKey finds a key in the three places the API documents: the x-api-key
// header, a Bearer token, or the apiKey query parameter (which browsers and the
// studio's API playground can use without custom headers).
//
// It is exported because the MCP transport needs the raw key: tools answer by
// calling this server's own API, and those nested requests must carry the same
// credential the caller presented.
func PresentedKey(c *gin.Context) string {
	if k := strings.TrimSpace(c.GetHeader("x-api-key")); k != "" {
		return k
	}
	if raw := auth.BearerToken(c.GetHeader("Authorization")); IsAPIKey(raw) {
		return strings.TrimSpace(raw)
	}
	if k := strings.TrimSpace(c.Query("apiKey")); IsAPIKey(k) {
		return k
	}
	return ""
}

// roleFromKey narrows a stored role onto a middleware Role. Anything the CMS
// does not recognise is a Viewer — least privilege, never Admin.
func roleFromKey(role string) Role {
	switch ratelimit.NormalizeRole(role) {
	case "admin":
		return RoleAdmin
	case "editor":
		return RoleEditor
	default:
		return RoleViewer
	}
}

// APIKeyRequired rejects requests that were not authenticated by an API key. It
// exists for routes whose callers are machines by definition — the MCP endpoint
// and the key introspection endpoint.
//
// A session token is refused even when its owner is an Admin: a machine
// credential is a scoped, revocable, named thing, and letting a browser session
// stand in for one would hide which key an agent acted as.
func APIKeyRequired() gin.HandlerFunc {
	return func(c *gin.Context) {
		if !AuthenticatedByKey(c) {
			c.Header("WWW-Authenticate", `Bearer resource_metadata="/.well-known/oauth-protected-resource"`)
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"success": false,
				"error": "This endpoint requires a CMS API key. Create one in the studio's API tab " +
					"and send it as x-api-key or as a Bearer token.",
				"code": "api_key_required",
			})
			return
		}
		c.Next()
	}
}
