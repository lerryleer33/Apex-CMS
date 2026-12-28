// Package middleware provides authentication and role-based access control
// for the CMS API. Roles come from verified JWT sessions (per-user), never
// from client-controlled headers.
package middleware

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"strings"

	"github.com/gin-gonic/gin"

	"moderncms/internal/auth"
)

// Role is a user role recognized by the CMS.
type Role string

const (
	RoleAdmin  Role = "Admin"
	RoleEditor Role = "Editor"
	RoleViewer Role = "Viewer"
)

// devHeaderTrustEnabled reports whether legacy x-user-role header trust is
// enabled. It exists only for existing e2e suites and local development;
// production sets JWT_SECRET (or DEV_HEADER_AUTH != "1") and the header is
// then ignored entirely.
func devHeaderTrustEnabled() bool {
	if os.Getenv("JWT_SECRET") != "" {
		return false // real secret configured -> header trust is off
	}
	return os.Getenv("DEV_HEADER_AUTH") == "1"
}

// GetRequestRole resolves the caller role. Preference order:
//  1. Verified JWT (Authorization: Bearer ...) — always accepted. A token that
//     does not verify is rejected by AuthRequired before handlers run.
//  2. x-user-role header — only when DEV_HEADER_AUTH=1 and no JWT_SECRET.
//  3. Viewer — least privilege; never default to Admin.
func GetRequestRole(c *gin.Context) Role {
	if user, exists := c.Get("user"); exists {
		if u, ok := user.(UserContext); ok {
			return Role(u.Role)
		}
	}
	if claims := claimsFromContext(c); claims != nil {
		return Role(claims.Role)
	}
	if devHeaderTrustEnabled() {
		switch strings.ToLower(c.GetHeader("x-user-role")) {
		case "admin":
			return RoleAdmin
		case "editor":
			return RoleEditor
		case "viewer":
			return RoleViewer
		}
	}
	return RoleViewer
}

// UserContext is the authenticated identity attached to a request.
type UserContext struct {
	ID          string
	Name        string
	Email       string
	Role        string
	WorkspaceID string
}

// AuthRequired resolves the caller identity from the Bearer token and stores
// it in the request context.
//
// Two cases are deliberately different:
//
//   - No Authorization header at all: the request continues as an anonymous
//     Viewer (least privilege), so public read routes keep serving. Routes that
//     need a role answer 401 via RequireRole.
//   - An Authorization header that does not verify (expired, tampered, signed
//     with another secret, malformed): the request is rejected with 401 here
//     and never continues. Downgrading such a request to an anonymous Viewer
//     used to surface on role-protected routes as 403 "role is Viewer", which
//     a client cannot tell apart from a genuine permission problem — an expired
//     session looked like a missing privilege.
//
// DEV_HEADER_AUTH=1 (and no JWT_SECRET) still honours the x-user-role header for
// requests that present no token, matching the legacy e2e setup.
// SessionUser is the live account state behind a session token.
type SessionUser struct {
	ID             string
	Name           string
	Email          string
	Role           string
	WorkspaceID    string
	SessionVersion int
}

// SessionLookup loads the account a token claims to be. It returns
// ErrSessionUserGone when the account no longer exists.
type SessionLookup func(ctx context.Context, userID string) (*SessionUser, error)

// ErrSessionUserGone marks a token whose account was deleted.
var ErrSessionUserGone = errors.New("session user no longer exists")

// AuthRequired resolves the caller identity from the Bearer <redacted> and stores
// it in the request context.
//
// When a SessionLookup is supplied, the token is checked against the live
// account on every request: a deleted account, or a session generation
// bumped by a password/role change, revokes the token immediately instead
// of at its 24h expiry, and role/workspace come from the database rather
// than from claims minted hours ago. A nil lookup (unit tests) trusts the
// claims alone.
func AuthRequired(lookup SessionLookup) gin.HandlerFunc {
	return func(c *gin.Context) {
		// APIKeyAuth runs first and may already have established who the
		// caller is. A key is not a JWT, so falling through to the token
		// checks below would replace a valid identity with "anonymous".
		if _, ok := c.Get("user"); ok {
			c.Next()
			return
		}

		if raw := auth.BearerToken(c.GetHeader("Authorization")); raw != "" {
			// An API key presented as a Bearer token is only meaningful when
			// APIKeyAuth is in the chain. Reaching this point with one means
			// the token cannot be verified here — answering 401 is honest,
			// while treating it as an anonymous Viewer would hide the reason.
			if IsAPIKey(raw) {
				abortUnauthorized(c, fmt.Errorf("API keys are not session tokens"))
				return
			}
			claims, err := auth.ParseToken(raw)
			if err != nil {
				abortUnauthorized(c, err)
				return
			}
			if lookup != nil {
				live, lerr := lookup(c.Request.Context(), claims.UserID)
				if errors.Is(lerr, ErrSessionUserGone) || (lerr == nil && live.SessionVersion != claims.SessionVersion) {
					c.Header("WWW-Authenticate", `Bearer <redacted>"session_revoked"`)
					c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
						"success": false,
						"error":   "This session has been revoked. Sign in again with POST /api/auth/login.",
						"code":    "session_revoked",
					})
					return
				}
				if lerr != nil {
					c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{
						"success": false,
						"error":   "Session check unavailable. Try again shortly.",
						"code":    "session_check_unavailable",
					})
					return
				}
				// The database is the identity; claims are a snapshot.
				claims.Name, claims.Email = live.Name, live.Email
				claims.Role, claims.WorkspaceID = live.Role, live.WorkspaceID
			}
			c.Set("claims", claims)
			c.Set("user", UserContext{
				ID:          claims.UserID,
				Name:        claims.Name,
				Email:       claims.Email,
				Role:        claims.Role,
				WorkspaceID: claims.WorkspaceID,
			})
			c.Request = c.Request.WithContext(auth.WithWorkspace(c.Request.Context(), claims.WorkspaceID))
			c.Next()
			return
		}

		if devHeaderTrustEnabled() {
			role := RoleViewer
			switch strings.ToLower(c.GetHeader("x-user-role")) {
			case "admin":
				role = RoleAdmin
			case "editor":
				role = RoleEditor
			case "viewer":
				role = RoleViewer
			}
			name := c.GetHeader("x-user-name")
			if name == "" {
				name = "Dev " + string(role)
			}
			c.Set("user", UserContext{ID: "dev-" + string(role), Name: name, Role: string(role)})
			c.Next()
			return
		}

		// No credentials were presented: continue as anonymous Viewer.
		// RequireRole answers 401 for anything that needs a real identity.
		c.Set("user", UserContext{ID: "", Name: "Guest", Role: string(RoleViewer)})
		c.Next()
	}
}

// abortUnauthorized rejects a request whose presented credentials did not
// verify. The response code separates an expired session (clients should sign
// in again, or refresh) from a token that was never valid (clients should stop
// sending it), and WWW-Authenticate carries the same reason per RFC 6750.
func abortUnauthorized(c *gin.Context, err error) {
	code := "invalid_token"
	message := "Invalid session token. Sign in again with POST /api/auth/login."
	if auth.IsExpiredToken(err) {
		code = "token_expired"
		message = "Session expired. Sign in again with POST /api/auth/login."
	}
	c.Header("WWW-Authenticate", `Bearer error="`+code+`"`)
	c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
		"success": false,
		"error":   message,
		"code":    code,
	})
}

// RequireRole rejects requests whose verified identity lacks one of the allowed
// roles. The status code states which of the two problems it is: 401 when no
// identity was presented (or no privilege exists to consider), 403 when an
// authenticated caller simply lacks the privilege.
func RequireRole(allowed ...Role) gin.HandlerFunc {
	return func(c *gin.Context) {
		role := GetRequestRole(c)
		for _, a := range allowed {
			if role == a {
				c.Next()
				return
			}
		}
		names := make([]string, len(allowed))
		for i, a := range allowed {
			names[i] = string(a)
		}
		if !authenticated(c) {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"success":       false,
				"error":         "Authentication required: this action needs " + strings.Join(names, " or ") + " privileges. Sign in with POST /api/auth/login.",
				"code":          "unauthenticated",
				"currentRole":   role,
				"requiredRoles": allowed,
			})
			return
		}
		c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
			"success":       false,
			"error":         "Forbidden: Action requires " + strings.Join(names, " or ") + " privileges. Currently active role is '" + string(role) + "'.",
			"currentRole":   role,
			"requiredRoles": allowed,
		})
	}
}

// CanReadUnpublished reports whether the caller may see draft and archived
// content: an authenticated Editor or Admin (session or API key). Anonymous
// callers and Viewer keys are public readers — published content only, no
// matter what status filter they ask for.
func CanReadUnpublished(c *gin.Context) bool {
	if !authenticated(c) {
		return false
	}
	role := GetRequestRole(c)
	return role == RoleAdmin || role == RoleEditor
}

// RequireAuthenticated rejects anonymous callers while accepting any real
// identity (session or API key, any role). For inventory-style reads — the
// media library — that are not public content.
func RequireAuthenticated() gin.HandlerFunc {
	return func(c *gin.Context) {
		if !authenticated(c) {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"success": false,
				"error":   "Authentication required. Sign in with POST /api/auth/login or present an API key.",
				"code":    "unauthenticated",
			})
			return
		}
		c.Next()
	}
}

// authenticated reports whether AuthRequired attached a verified identity.
// A token that failed to verify never reaches this point: AuthRequired already
// rejected the request with 401.
func authenticated(c *gin.Context) bool {
	if claimsFromContext(c) != nil {
		return true
	}
	if user, exists := c.Get("user"); exists {
		if u, ok := user.(UserContext); ok && u.ID != "" {
			return true
		}
	}
	return false
}

// UserName resolves the acting user's display name for the audit fields the
// handlers persist (revision author, who soft-deleted an item, who uploaded an
// asset). It reads the verified session that AuthRequired attached, so the name
// recorded is the account that really made the change. The role-based fallback
// covers identities without a display name; write handlers require a role, so
// anonymous requests never get this far.
func UserName(c *gin.Context) string {
	if user, exists := c.Get("user"); exists {
		if u, ok := user.(UserContext); ok && u.Name != "" {
			return u.Name
		}
	}
	if devHeaderTrustEnabled() {
		if name := c.GetHeader("x-user-name"); name != "" {
			return name
		}
	}
	switch GetRequestRole(c) {
	case RoleAdmin:
		return "Admin User"
	case RoleEditor:
		return "Editor User"
	default:
		return "Viewer User"
	}
}

// claimsFromContext fetches parsed JWT claims if present.
func claimsFromContext(c *gin.Context) *auth.Claims {
	if v, exists := c.Get("claims"); exists {
		if claims, ok := v.(*auth.Claims); ok {
			return claims
		}
	}
	return nil
}
