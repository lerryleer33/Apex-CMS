package handlers

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/auth"
	"moderncms/internal/oauth"
	"moderncms/internal/store"
)

const (
	oauthStateCookie     = "cms_oauth_state"
	oauthStateCookiePath = "/api/auth/oauth"
	oauthStateTTL        = 10 * time.Minute
	oauthLoginCodeTTL    = 2 * time.Minute
)

func (d *Deps) oauthService() *oauth.Service {
	if d.OAuth != nil {
		return d.OAuth
	}
	return oauth.FromEnv()
}

func newOAuthState() (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(raw), nil
}

func oauthSecureCookie(c *gin.Context) bool {
	return strings.HasPrefix(strings.ToLower(publicBaseURL(c)), "https://")
}

func clearOAuthStateCookie(c *gin.Context) {
	http.SetCookie(c.Writer, &http.Cookie{
		Name:     oauthStateCookie,
		Value:    "",
		Path:     oauthStateCookiePath,
		MaxAge:   -1,
		Expires:  time.Unix(1, 0),
		HttpOnly: true,
		Secure:   oauthSecureCookie(c),
		SameSite: http.SameSiteLaxMode,
	})
}

func oauthRedirectError(c *gin.Context, code string) {
	c.Header("Cache-Control", "no-store")
	target := publicBaseURL(c) + "/login?oauth_error=" + url.QueryEscape(code)
	c.Redirect(http.StatusFound, target)
}

// OAuthStart redirects the browser to the provider's consent screen. The
// random state is stored in a short-lived HttpOnly cookie scoped to the OAuth
// routes and checked again on the callback, which is what stops a login CSRF
// (an attacker-supplied code being planted in a victim's browser).
func (d *Deps) OAuthStart(c *gin.Context) {
	p, err := d.oauthService().Provider(c.Param("provider"))
	if err != nil {
		oauthRedirectError(c, "provider_disabled")
		return
	}
	state, err := newOAuthState()
	if err != nil {
		oauthRedirectError(c, "failed")
		return
	}
	http.SetCookie(c.Writer, &http.Cookie{
		Name:     oauthStateCookie,
		Value:    p.ID + ":" + state,
		Path:     oauthStateCookiePath,
		MaxAge:   int(oauthStateTTL.Seconds()),
		Expires:  time.Now().Add(oauthStateTTL),
		HttpOnly: true,
		Secure:   oauthSecureCookie(c),
		SameSite: http.SameSiteLaxMode,
	})
	c.Header("Cache-Control", "no-store")
	redirectURI := p.RedirectURL(publicBaseURL(c))
	c.Redirect(http.StatusFound, p.AuthorizationURL(state, redirectURI))
}

func validOAuthStateCookie(cookieValue, provider, state string) bool {
	parts := strings.SplitN(cookieValue, ":", 2)
	if len(parts) != 2 || parts[0] != provider || parts[1] == "" || state == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(parts[1]), []byte(state)) == 1
}

// OAuthCallback verifies the provider's redirect, resolves the external
// identity to an account, and hands the browser a short-lived single-use code
// (in the URL fragment, so it never reaches server logs) to exchange for a
// session JWT.
func (d *Deps) OAuthCallback(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	p, err := d.oauthService().Provider(c.Param("provider"))
	if err != nil {
		oauthRedirectError(c, "provider_disabled")
		return
	}
	cookieValue, cookieErr := c.Cookie(oauthStateCookie)
	clearOAuthStateCookie(c)
	if cookieErr != nil {
		oauthRedirectError(c, "state")
		return
	}
	if providerErr := strings.TrimSpace(c.Query("error")); providerErr != "" {
		if providerErr == "access_denied" {
			oauthRedirectError(c, "denied")
			return
		}
		oauthRedirectError(c, "failed")
		return
	}
	if !validOAuthStateCookie(cookieValue, p.ID, c.Query("state")) {
		oauthRedirectError(c, "state")
		return
	}
	code := strings.TrimSpace(c.Query("code"))
	if code == "" {
		oauthRedirectError(c, "failed")
		return
	}

	ctx := c.Request.Context()
	redirectURI := p.RedirectURL(publicBaseURL(c))
	external, err := d.oauthService().Exchange(ctx, p, code, redirectURI)
	if err != nil {
		log.Printf("[oauth] %s callback failed: %v", p.ID, err)
		if strings.Contains(err.Error(), "verified email") {
			oauthRedirectError(c, "email_unverified")
		} else {
			oauthRedirectError(c, "failed")
		}
		return
	}
	u, err := d.Queries.UpsertOAuthUser(ctx, store.OAuthProfile{
		Provider:       external.Provider,
		ProviderUserID: external.ProviderUserID,
		Email:          external.Email,
		Name:           external.Name,
	})
	if err != nil {
		log.Printf("[oauth] %s account resolution failed for %s: %v", p.ID, external.Email, err)
		oauthRedirectError(c, "failed")
		return
	}

	loginCode, codeHash, err := auth.NewResetToken()
	if err != nil {
		oauthRedirectError(c, "failed")
		return
	}
	if err := d.Queries.CreateOAuthLoginCode(
		ctx,
		"oc_"+strconv.FormatInt(time.Now().UnixNano(), 10),
		u.ID,
		codeHash,
		time.Now().UTC().Add(oauthLoginCodeTTL),
	); err != nil {
		log.Printf("[oauth] could not store handoff code for %s: %v", u.ID, err)
		oauthRedirectError(c, "failed")
		return
	}
	c.Redirect(http.StatusFound, publicBaseURL(c)+"/oauth/callback#code="+url.QueryEscape(loginCode))
}

// OAuthExchange spends the one-time handoff code from the callback and returns
// the same session payload as POST /api/auth/login.
func (d *Deps) OAuthExchange(c *gin.Context) {
	var body struct {
		Code string `json:"code"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "Invalid JSON body")
		return
	}
	code := strings.TrimSpace(body.Code)
	if code == "" {
		fail(c, http.StatusBadRequest, "A sign-in code is required.")
		return
	}
	userID, err := d.Queries.ConsumeOAuthLoginCode(c.Request.Context(), auth.HashResetToken(code))
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{
			"success": false,
			"error":   "This sign-in link is invalid, already used, or expired. Please try again.",
			"code":    "invalid_oauth_code",
		})
		return
	}
	u, err := d.Queries.GetUserByID(c.Request.Context(), userID)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{
			"success": false,
			"error":   "This sign-in link is invalid, already used, or expired. Please try again.",
			"code":    "invalid_oauth_code",
		})
		return
	}
	payload, err := sessionPayload(u)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	ok(c, payload, nil)
}
