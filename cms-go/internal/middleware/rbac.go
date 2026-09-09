// Package middleware provides role-based access control for the CMS API.
package middleware

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// Role is a user role recognized by the CMS.
type Role string

const (
	RoleAdmin  Role = "Admin"
	RoleEditor Role = "Editor"
	RoleViewer Role = "Viewer"
)

// GetRequestRole resolves the caller role from the x-user-role header,
// falling back to the Authorization header, defaulting to Admin.
func GetRequestRole(c *gin.Context) Role {
	header := strings.ToLower(c.GetHeader("x-user-role"))
	switch header {
	case "admin":
		return RoleAdmin
	case "editor":
		return RoleEditor
	case "viewer":
		return RoleViewer
	}
	auth := strings.ToLower(c.GetHeader("Authorization"))
	if strings.Contains(auth, "editor") {
		return RoleEditor
	}
	if strings.Contains(auth, "viewer") {
		return RoleViewer
	}
	return RoleAdmin
}

// RequireRole rejects requests whose role is not in allowed.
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
		c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
			"success":       false,
			"error":         "Forbidden: Action requires " + strings.Join(names, " or ") + " privileges. Currently active role is '" + string(role) + "'.",
			"currentRole":   role,
			"requiredRoles": allowed,
		})
	}
}

// UserName resolves the display name from the x-user-name header.
func UserName(c *gin.Context, role Role) string {
	if name := c.GetHeader("x-user-name"); name != "" {
		return name
	}
	switch role {
	case RoleAdmin:
		return "Alex Rivera"
	case RoleEditor:
		return "Elena Rostova"
	default:
		return "Marcus Chen"
	}
}
