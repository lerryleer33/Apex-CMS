package handlers

import (
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/auth"
	"moderncms/internal/store"
)

// MFA setup is two steps on purpose: setup stores a sealed secret but
// does not enable anything; enable requires a code from the
// authenticator, proving the user actually saved it. Enabling or
// disabling revokes other sessions (SetUserMFA bumps session_version),
// and the acting session gets a fresh token back.

func (d *Deps) currentUser(c *gin.Context) (*store.User, bool) {
	claims, _ := c.Get("claims")
	cl, ok := claims.(*auth.Claims)
	if !ok {
		fail(c, http.StatusUnauthorized, "Not authenticated")
		return nil, false
	}
	u, err := d.Queries.GetUserByID(c.Request.Context(), cl.UserID)
	if err != nil {
		fail(c, http.StatusUnauthorized, "Not authenticated")
		return nil, false
	}
	return u, true
}

func (d *Deps) openMFASecret(u *store.User) (string, error) {
	cipher, err := d.aiCipher()
	if err != nil {
		return "", err
	}
	return cipher.Open(u.MFASecret)
}

// MFASetup mirrors POST /api/auth/mfa/setup.
func (d *Deps) MFASetup(c *gin.Context) {
	u, found := d.currentUser(c)
	if !found {
		return
	}
	if u.MFAEnabled {
		fail(c, http.StatusConflict, "MFA is already enabled. Disable it first to re-enroll.")
		return
	}
	secretValue, err := auth.NewTOTPSecret()
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	cipher, err := d.aiCipher()
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	sealed, err := cipher.Seal(secretValue)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	// Stored disabled; SetUserMFA would revoke sessions, so write the
	// pending secret without the version bump via enabled=false path
	// only when replacing — simplest: direct update, no revocation.
	if _, err := d.Queries.Pool.Exec(c.Request.Context(),
		`UPDATE users SET mfa_secret=$2, mfa_enabled=false WHERE id=$1`, u.ID, sealed); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	ok(c, gin.H{
		"secret":     secretValue,
		"otpauthUrl": auth.TOTPURL("Modern CMS", u.Email, secretValue),
	}, nil)
}

// MFAEnable mirrors POST /api/auth/mfa/enable {code}.
func (d *Deps) MFAEnable(c *gin.Context) {
	u, found := d.currentUser(c)
	if !found {
		return
	}
	var body struct {
		Code string `json:"code"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Invalid JSON body")
		return
	}
	if u.MFASecret == "" {
		fail(c, http.StatusBadRequest, "Start MFA setup first.")
		return
	}
	secretValue, err := d.openMFASecret(u)
	if err != nil {
		fail(c, http.StatusInternalServerError, "Stored MFA secret cannot be read; run setup again.")
		return
	}
	if !auth.VerifyTOTP(secretValue, body.Code, time.Now()) {
		fail(c, http.StatusBadRequest, "That code does not match. Check your authenticator and try again.")
		return
	}
	if err := d.Queries.SetUserMFA(c.Request.Context(), u.ID, u.MFASecret, true); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	fresh, err := d.Queries.GetUserByID(c.Request.Context(), u.ID)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	payload, err := sessionPayload(fresh)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	payload["message"] = "MFA enabled. Other sessions have been signed out."
	ok(c, payload, nil)
}

// MFADisable mirrors POST /api/auth/mfa/disable {password, code}.
func (d *Deps) MFADisable(c *gin.Context) {
	u, found := d.currentUser(c)
	if !found {
		return
	}
	var body struct {
		Password string `json:"password"`
		Code     string `json:"code"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Invalid JSON body")
		return
	}
	if !u.MFAEnabled {
		fail(c, http.StatusConflict, "MFA is not enabled.")
		return
	}
	if !auth.CheckPassword(u.PasswordHash, body.Password) {
		fail(c, http.StatusForbidden, "Current password is incorrect.")
		return
	}
	secretValue, err := d.openMFASecret(u)
	if err != nil || !auth.VerifyTOTP(secretValue, body.Code, time.Now()) {
		fail(c, http.StatusBadRequest, "That code does not match.")
		return
	}
	if err := d.Queries.SetUserMFA(c.Request.Context(), u.ID, "", false); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	fresh, err := d.Queries.GetUserByID(c.Request.Context(), u.ID)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	payload, err := sessionPayload(fresh)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	payload["message"] = "MFA disabled. Other sessions have been signed out."
	ok(c, payload, nil)
}
