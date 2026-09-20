// Real authentication handlers: register, login, session, user management.
package handlers

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/auth"
	"moderncms/internal/mail"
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

// passwordResetCooldown throttles minting reset links: a request inside this
// window is answered exactly like a fresh one but issues nothing, so the public
// endpoint cannot be used to flood the log with usable links.
const passwordResetCooldown = 60 * time.Second

// ForgotPassword mirrors POST /api/auth/forgot-password.
//
// No mail server is configured on this deployment, so the single-use link is
// written to the server log, where the operator reads it (Dokploy's log view,
// `docker logs`, journald). The answer is deliberately identical whether or not
// the email belongs to an account: that is what keeps a public endpoint from
// becoming a user directory.
func (d *Deps) ForgotPassword(c *gin.Context) {
	var body struct {
		Email string `json:"email"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Invalid JSON body")
		return
	}
	email := strings.ToLower(strings.TrimSpace(body.Email))
	if email == "" {
		fail(c, http.StatusBadRequest, "Email is required")
		return
	}

	minutes := int(auth.ResetTokenTTL.Minutes())
	// The answer depends on how this deployment delivers mail, never on whether
	// the account exists — that is what keeps the endpoint unenumerable.
	delivery := "server-log"
	if d.Mail != nil {
		delivery = "email"
	}
	reply := gin.H{
		"message":          resetIssuedMessage(delivery, minutes),
		"delivery":         delivery,
		"expiresInMinutes": minutes,
	}

	ctx := c.Request.Context()
	u, err := d.Queries.GetUserByEmail(ctx, email)
	if err != nil || u == nil {
		ok(c, reply, nil) // no such account: indistinguishable from a real request
		return
	}
	if last, err := d.Queries.LastPasswordResetAt(ctx, u.ID); err == nil && last != nil && time.Since(*last) < passwordResetCooldown {
		ok(c, reply, nil) // a link was issued moments ago; do not mint another
		return
	}
	token, hash, err := auth.NewResetToken()
	if err != nil {
		fail(c, http.StatusInternalServerError, "Could not create a reset token")
		return
	}
	id := fmt.Sprintf("pr_%d", time.Now().UnixNano())
	if err := d.Queries.CreatePasswordReset(ctx, id, u.ID, hash, time.Now().UTC().Add(auth.ResetTokenTTL)); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	base := publicBaseURL(c)
	if d.Mail == nil {
		logPasswordResetLink(base, u.Email, token)
		ok(c, reply, nil)
		return
	}
	link := fmt.Sprintf("%s/reset-password?token=%s", base, token)
	if err := d.Mail.Send(ctx, passwordResetMessage(u.Email, link, minutes)); err != nil {
		// A provider outage must not lock the owner out of their own account, so
		// the link still lands somewhere they can reach: the server log.
		log.Printf("[password-reset] emailing %s failed (%v) — link written to this log instead", u.Email, err)
		logPasswordResetLink(base, u.Email, token)
		reply["delivery"] = "server-log"
		reply["message"] = resetIssuedMessage("server-log", minutes)
		ok(c, reply, nil)
		return
	}
	// Deliberately not "link for …": that phrasing marks the fallback below, and an
	// operator greps for it to find links that never reached an inbox.
	log.Printf("[password-reset] emailed to %s via %s", u.Email, d.Mail.Kind())
	ok(c, reply, nil)
}

// logPasswordResetLink writes the one-time link to the only out-of-band channel
// this deployment has. It is the single place the plaintext token appears: the
// API response never carries it, and the database stores only its digest.
//
// The base URL comes from the request when APP_URL is unset, so the link an
// operator copies out of the log is the one the user can actually open —
// a hardcoded localhost would have to be edited by hand on every reset.
// resetIssuedMessage is the one answer the endpoint gives, worded for the
// transport this deployment actually uses.
func resetIssuedMessage(delivery string, minutes int) string {
	if delivery == "email" {
		return fmt.Sprintf("If that email has an account, a single-use reset link is on its way to it. It expires in %d minutes.", minutes)
	}
	return fmt.Sprintf("If that email has an account, a single-use reset link has been issued. It is written to the server log and expires in %d minutes.", minutes)
}

// passwordResetMessage is the email itself: the link, its lifetime, and a line
// telling the recipient what to do if they did not ask for it.
func passwordResetMessage(to, link string, minutes int) mail.Message {
	return mail.Message{
		To:      to,
		Subject: "Reset your CMS password",
		Text: fmt.Sprintf(
			"Someone asked to reset the password for this address.\n\n"+
				"Choose a new password: %s\n\n"+
				"The link works once and expires in %d minutes. If you did not ask for it, ignore this email — nothing has changed.",
			link, minutes),
		HTML: fmt.Sprintf(
			`<div style="font-family:Georgia,'Times New Roman',serif;font-size:16px;line-height:1.6;color:#111">`+
				`<h1 style="font-size:22px;margin:0 0 16px">Reset your password</h1>`+
				`<p style="margin:0 0 16px">Someone asked to reset the password for this address.</p>`+
				`<p style="margin:0 0 16px"><a href="%s" style="color:#111">Choose a new password</a> — or paste this into your browser:<br><code>%s</code></p>`+
				`<p style="margin:0 0 16px">The link works once and expires in %d minutes.</p>`+
				`<p style="margin:0;color:#555">If you did not ask for it, ignore this email — nothing has changed.</p>`+
				`</div>`,
			link, link, minutes),
	}
}

func logPasswordResetLink(base, email, token string) {
	log.Printf("[password-reset] link for %s (single use, valid %s): %s/reset-password?token=%s",
		email, auth.ResetTokenTTL, base, token)
}

// ResetPassword mirrors POST /api/auth/reset-password.
func (d *Deps) ResetPassword(c *gin.Context) {
	var body struct {
		Token       string `json:"token"`
		NewPassword string `json:"newPassword"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Invalid JSON body")
		return
	}
	token := strings.TrimSpace(body.Token)
	if token == "" {
		fail(c, http.StatusBadRequest, "A reset token is required.")
		return
	}
	// Validate and hash the new password BEFORE spending the token: a rejected
	// password must not burn the link the user just dug out of the log.
	hash, err := auth.HashPassword(body.NewPassword)
	if err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	ctx := c.Request.Context()
	userID, err := d.Queries.ConsumePasswordReset(ctx, auth.HashResetToken(token))
	if err != nil {
		// Invalid, already used, and expired are one case on purpose: telling
		// them apart would let a caller probe tokens.
		c.JSON(http.StatusUnauthorized, gin.H{
			"success": false,
			"error":   "This reset link is invalid, already used, or expired.",
			"code":    "invalid_reset_token",
		})
		return
	}
	if err := d.Queries.UpdateUserPassword(ctx, userID, hash); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	// Every other link issued for this account is stale from here on.
	_ = d.Queries.InvalidatePasswordResets(ctx, userID)
	ok(c, gin.H{"message": "Password updated. Sign in with your new password."}, nil)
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
