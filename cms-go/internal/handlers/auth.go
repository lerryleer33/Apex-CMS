// Real authentication handlers: register, login, session, user management.
package handlers

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/auth"
	"moderncms/internal/middleware"
	"moderncms/internal/store"
)

func initialsOf(name string) string {
	fields := strings.Fields(strings.TrimSpace(name))
	out := ""
	for _, f := range fields {
		out += f[:1]
		if len(out) >= 2 {
			break
		}
	}
	if out == "" {
		out = "U"
	}
	return strings.ToUpper(out)
}

func publicUser(u *store.User) gin.H {
	return gin.H{
		"id":    u.ID,
		"name":  u.Name,
		"email": u.Email,
		"role":  u.Role,
		"avatar": func() string {
			if u.Avatar != "" {
				return u.Avatar
			}
			return initialsOf(u.Name)
		}(),
		"title":     u.Title,
		"createdAt": u.CreatedAt,
	}
}

// sessionPayload is the response body for register/login/me.
func sessionPayload(u *store.User) (gin.H, error) {
	token, err := auth.SignToken(u.ID, u.Name, u.Email, u.Role)
	if err != nil {
		return nil, err
	}
	return gin.H{
		"token": token,
		"user":  publicUser(u),
	}, nil
}

// Register mirrors POST /api/auth/register.
// Role is chosen by the server, never the client: the very first account
// becomes Admin; everyone else starts as Viewer.
func (d *Deps) Register(c *gin.Context) {
	var body struct {
		Name     string `json:"name"`
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Invalid JSON body")
		return
	}
	name := strings.TrimSpace(body.Name)
	email := strings.ToLower(strings.TrimSpace(body.Email))
	if name == "" || email == "" || body.Password == "" {
		fail(c, http.StatusBadRequest, "Name, email, and password are required")
		return
	}
	if !strings.Contains(email, "@") || strings.ContainsAny(email, " \t") {
		fail(c, http.StatusBadRequest, "Please provide a valid email address")
		return
	}
	hash, err := auth.HashPassword(body.Password)
	if err != nil {
		fail(c, http.StatusBadRequest, err.Error()) // e.g. password too short
		return
	}

	ctx := c.Request.Context()
	if existing, _ := d.Queries.GetUserByEmail(ctx, email); existing != nil {
		fail(c, http.StatusConflict, "An account with this email already exists. Please sign in.")
		return
	}

	count, err := d.Queries.CountUsers(ctx)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	role := middleware.RoleViewer
	if count == 0 {
		role = middleware.RoleAdmin // bootstrap: first account owns the studio
	}

	u := store.User{
		ID:           "user_" + email,
		Name:         name,
		Email:        email,
		PasswordHash: hash,
		Role:         string(role),
		Avatar:       initialsOf(name),
		CreatedAt:    time.Now().UTC(),
		UpdatedAt:    time.Now().UTC(),
	}
	if err := d.Queries.InsertUser(ctx, u); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}

	payload, err := sessionPayload(&u)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	c.JSON(http.StatusCreated, gin.H{"success": true, "data": payload})
}

// Login mirrors POST /api/auth/login.
func (d *Deps) Login(c *gin.Context) {
	var body struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Invalid JSON body")
		return
	}
	email := strings.ToLower(strings.TrimSpace(body.Email))

	u, err := d.Queries.GetUserByEmail(c.Request.Context(), email)
	if err != nil || !auth.CheckPassword(u.PasswordHash, body.Password) {
		// Uniform message: do not reveal whether the email exists.
		fail(c, http.StatusUnauthorized, "Incorrect email or password.")
		return
	}

	payload, err := sessionPayload(u)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	ok(c, payload, nil)
}

// Me mirrors GET /api/auth/me. With a valid token it returns the session
// user; anonymously it reports the effective (Viewer) identity so clients
// can render least-privilege UI state.
func (d *Deps) Me(c *gin.Context) {
	permFor := func(role middleware.Role) gin.H {
		return gin.H{
			"canManageCollections": role == middleware.RoleAdmin,
			"canDeleteCollections": role == middleware.RoleAdmin,
			"canManageWebhooks":    role == middleware.RoleAdmin,
			"canWriteContent":      role == middleware.RoleAdmin || role == middleware.RoleEditor,
			"isReadOnly":           role == middleware.RoleViewer,
		}
	}

	claims, _ := c.Get("claims")
	cl, okClaim := claims.(*auth.Claims)
	if !okClaim {
		ok(c, gin.H{
			"user":        gin.H{"id": "", "name": "Guest", "email": "", "role": string(middleware.RoleViewer), "avatar": "G", "title": "Anonymous"},
			"permissions": permFor(middleware.RoleViewer),
		}, nil)
		return
	}
	u, err := d.Queries.GetUserByID(c.Request.Context(), cl.UserID)
	if err != nil {
		fail(c, http.StatusUnauthorized, "Session user no longer exists")
		return
	}
	role := middleware.Role(u.Role)
	ok(c, gin.H{"user": publicUser(u), "permissions": permFor(role)}, nil)
}

// ChangePassword mirrors PUT /api/auth/password (self-service).
func (d *Deps) ChangePassword(c *gin.Context) {
	claims, _ := c.Get("claims")
	cl, okClaim := claims.(*auth.Claims)
	if !okClaim {
		fail(c, http.StatusUnauthorized, "Not authenticated")
		return
	}
	var body struct {
		CurrentPassword string `json:"currentPassword"`
		NewPassword     string `json:"newPassword"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Invalid JSON body")
		return
	}
	ctx := c.Request.Context()
	u, err := d.Queries.GetUserByID(ctx, cl.UserID)
	if err != nil {
		fail(c, http.StatusUnauthorized, "Not authenticated")
		return
	}
	if !auth.CheckPassword(u.PasswordHash, body.CurrentPassword) {
		fail(c, http.StatusForbidden, "Current password is incorrect.")
		return
	}
	hash, err := auth.HashPassword(body.NewPassword)
	if err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	if err := d.Queries.UpdateUserPassword(ctx, u.ID, hash); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	ok(c, gin.H{"message": "Password updated"}, nil)
}

// ListUsers mirrors GET /api/auth/users (Admin only).
func (d *Deps) ListUsers(c *gin.Context) {
	users, err := d.Queries.ListUsers(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	out := make([]gin.H, 0, len(users))
	for i := range users {
		out = append(out, publicUser(&users[i]))
	}
	ok(c, out, gin.H{"meta": gin.H{"total": len(out)}})
}

// UpdateUserRole mirrors PUT /api/auth/users/:id/role (Admin only).
// The last remaining Admin cannot be demoted.
func (d *Deps) UpdateUserRole(c *gin.Context) {
	id := c.Param("id")
	var body struct {
		Role string `json:"role"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Invalid JSON body")
		return
	}
	role := auth.NormalizeRole(body.Role)
	if role == "" {
		fail(c, http.StatusBadRequest, "Role must be Admin, Editor, or Viewer")
		return
	}
	ctx := c.Request.Context()
	target, err := d.Queries.GetUserByID(ctx, id)
	if err != nil {
		fail(c, http.StatusNotFound, "User not found")
		return
	}
	if target.Role == string(middleware.RoleAdmin) && role != string(middleware.RoleAdmin) {
		admins, err := d.countAdmins(ctx)
		if err != nil {
			fail(c, http.StatusInternalServerError, err.Error())
			return
		}
		if admins <= 1 {
			fail(c, http.StatusConflict, "Cannot demote the last remaining Admin")
			return
		}
	}
	if err := d.Queries.UpdateUserRole(ctx, id, role); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	updated, _ := d.Queries.GetUserByID(ctx, id)
	ok(c, publicUser(updated), nil)
}

// DeleteUser mirrors DELETE /api/auth/users/:id (Admin only).
// The last remaining Admin cannot be deleted; admins cannot delete themselves.
func (d *Deps) DeleteUser(c *gin.Context) {
	id := c.Param("id")
	claims, _ := c.Get("claims")
	cl, okClaim := claims.(*auth.Claims)
	if !okClaim || cl.UserID == id {
		fail(c, http.StatusBadRequest, "You cannot delete your own account")
		return
	}
	ctx := c.Request.Context()
	target, err := d.Queries.GetUserByID(ctx, id)
	if err != nil {
		fail(c, http.StatusNotFound, "User not found")
		return
	}
	if target.Role == string(middleware.RoleAdmin) {
		admins, err := d.countAdmins(ctx)
		if err != nil {
			fail(c, http.StatusInternalServerError, err.Error())
			return
		}
		if admins <= 1 {
			fail(c, http.StatusConflict, "Cannot delete the last remaining Admin")
			return
		}
	}
	if err := d.Queries.DeleteUser(ctx, id); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	ok(c, gin.H{"message": "User deleted", "id": id}, nil)
}

func (d *Deps) countAdmins(ctx context.Context) (int, error) {
	users, err := d.Queries.ListUsers(ctx)
	if err != nil {
		return 0, err
	}
	n := 0
	for _, u := range users {
		if u.Role == "Admin" {
			n++
		}
	}
	return n, nil
}
