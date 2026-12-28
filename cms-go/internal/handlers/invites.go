package handlers

import (
	"fmt"
	"html"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/auth"
	"moderncms/internal/mail"
	"moderncms/internal/store"
)

const inviteTTL = 7 * 24 * time.Hour

// CreateInvite mirrors POST /api/auth/invites (Admin). The invite link is
// single-use, bound to the invited email, and expires in a week. It is
// emailed when a mailer is configured; the link is also returned to the
// Admin who created it, so it can be shared directly.
func (d *Deps) CreateInvite(c *gin.Context) {
	var body struct {
		Email string `json:"email"`
		Role  string `json:"role"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Invalid JSON body")
		return
	}
	email := strings.ToLower(strings.TrimSpace(body.Email))
	if !strings.Contains(email, "@") || strings.ContainsAny(email, " \t") {
		fail(c, http.StatusBadRequest, "Please provide a valid email address")
		return
	}
	role := strings.TrimSpace(body.Role)
	switch role {
	case "Admin", "Editor", "Viewer":
	default:
		fail(c, http.StatusBadRequest, "Role must be Admin, Editor, or Viewer")
		return
	}
	ctx := c.Request.Context()
	if existing, err := d.Queries.GetUserByEmail(ctx, email); err == nil && existing != nil {
		fail(c, http.StatusConflict, "That email already has an account.")
		return
	}
	token, hash, err := auth.NewResetToken()
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	claims, _ := c.Get("claims")
	invitedBy := ""
	if cl, ok := claims.(*auth.Claims); ok {
		invitedBy = cl.Email
	}
	inv := store.WorkspaceInvite{
		ID:        fmt.Sprintf("inv_%d", time.Now().UnixNano()),
		Email:     email,
		Role:      role,
		InvitedBy: invitedBy,
		ExpiresAt: time.Now().UTC().Add(inviteTTL),
	}
	if err := d.Queries.CreateInvite(ctx, inv, hash); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	link := fmt.Sprintf("%s/register?invite=%s", publicBaseURL(c), token)
	delivery := "link"
	if d.Mail != nil {
		msg := inviteEmailMessage(email, role, link)
		if err := d.Mail.Send(ctx, msg); err == nil {
			delivery = "email"
		} else {
			log.Printf("[invite] emailing %s failed (%v); Admin can share the link", email, err)
		}
	}
	ok(c, gin.H{
		"id": inv.ID, "email": email, "role": role,
		"expiresAt": inv.ExpiresAt, "inviteLink": link, "delivery": delivery,
	}, nil)
}

// ListInvites mirrors GET /api/auth/invites (Admin).
func (d *Deps) ListInvites(c *gin.Context) {
	invites, err := d.Queries.ListInvites(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	ok(c, invites, nil)
}

// DeleteInvite mirrors DELETE /api/auth/invites/:id (Admin).
func (d *Deps) DeleteInvite(c *gin.Context) {
	if err := d.Queries.DeleteInvite(c.Request.Context(), c.Param("id")); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	ok(c, gin.H{"deleted": true}, nil)
}

// inviteEmailMessage is plain on purpose: the Admin also gets the link
// back in the response, so email is a convenience, not the only path.
func inviteEmailMessage(to, role, link string) mail.Message {
	body := fmt.Sprintf("You have been invited to join a CMS workspace as %s.\n\nOpen this link to create your account:\n\n%s\n\nThe link works once, for %s only, and expires in 7 days.\n", role, link, to)
	return mail.Message{
		To:      to,
		Subject: "You are invited to a CMS workspace",
		Text:    body,
		HTML:    "<p>You have been invited to join a CMS workspace as <strong>" + html.EscapeString(role) + "</strong>.</p><p><a href=\"" + html.EscapeString(link) + "\">Create your account</a></p><p>The link works once and expires in 7 days.</p>",
	}
}
