// Package middleware provides authentication and role-based access control
// for the CMS API. Roles come from verified JWT sessions (per-user), never
// from client-controlled headers.
package middleware

import (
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
//  1. Verified JWT (Authorization: Bearer ...) — always accepted.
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
	ID    string
	Name  string
	Email string
	Role  string
}

// AuthRequired verifies the Bearer token and stores the user context.
// With DEV_HEADER_AUTH=1 (and no JWT_SECRET), unauthenticated requests fall
// back to the x-user-role header for backwards compatibility with the e2e
// suites. Otherwise a valid token is mandatory and the default role is Viewer.
func AuthRequired() gin.HandlerFunc {
	return func(c *gin.Context) {
		if raw := auth.BearerToken(c.GetHeader("Authorization")); raw != "" {
			if claims, err := auth.ParseToken(raw); err == nil {
				c.Set("claims", claims)
				c.Set("user", UserContext{
					ID:    claims.UserID,
					Name:  claims.Name,
					Email: claims.Email,
					Role:  claims.Role,
				})
				c.Next()
				return
			}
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

		// No valid token: continue as anonymous Viewer. Write-protected
		// routes reject via RequireRole; clients should call
		// /api/auth/login to obtain a token.
		c.Set("user", UserContext{ID: "", Name: "Guest", Role: string(RoleViewer)})
		c.Next()
	}
}

// RequireRole rejects requests whose authenticated role is not in allowed.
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
		status := http.StatusForbidden
		if role == RoleViewer && roleNotAllowed(allowed) {
			// Distinguish "not signed in" from "signed in with too little
			// privilege" when no token was presented.
			if _, hasClaims := c.Get("claims"); !hasClaims && !devHeaderTrustEnabled() {
				if raw := auth.BearerToken(c.GetHeader("Authorization")); raw == "" {
					status = http.StatusUnauthorized
				}
			}
		}
		c.AbortWithStatusJSON(status, gin.H{
			"success":       false,
			"error":         "Forbidden: Action requires " + strings.Join(names, " or ") + " privileges. Currently active role is '" + string(role) + "'.",
			"currentRole":   role,
			"requiredRoles": allowed,
		})
	}
}

func roleNotAllowed(allowed []Role) bool {
	for _, a := range allowed {
		if a == RoleViewer {
			return false
		}
	}
	return true
}

// UserName resolves the acting user's display name from the verified
// session, with legacy header fallback in dev mode.
func UserName(c *gin.Context, role Role) string {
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
	switch role {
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
