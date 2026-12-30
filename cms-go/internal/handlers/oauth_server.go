package handlers

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/auth"
	"moderncms/internal/middleware"
	"moderncms/internal/store"
)

// OAuth 2.1 authorization server for MCP clients (Claude, Antigravity,
// Cursor marketplaces require it; API keys stay for direct use).
// The access token issued is a real, revocable API key named after the
// client, so scope, quota, audit and revocation keep working unchanged.

func oauthHash(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

func oauthRandom(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

func (d *Deps) OAuthDiscovery(c *gin.Context) {
	base := publicBaseURL(c)
	c.JSON(http.StatusOK, gin.H{
		"issuer":                                base,
		"authorization_endpoint":                base + "/oauth/authorize",
		"token_endpoint":                        base + "/oauth/token",
		"registration_endpoint":                 base + "/oauth/register",
		"response_types_supported":              []string{"code"},
		"grant_types_supported":                 []string{"authorization_code", "refresh_token"},
		"code_challenge_methods_supported":      []string{"S256"},
		"token_endpoint_auth_methods_supported": []string{"none"},
		"scopes_supported":                      []string{"mcp"},
	})
}

func (d *Deps) OAuthProtectedResource(c *gin.Context) {
	base := publicBaseURL(c)
	c.JSON(http.StatusOK, gin.H{
		"resource":              base + "/api/mcp",
		"authorization_servers": []string{base},
		"scopes_supported":      []string{"mcp"},
	})
}

// OAuthRegister is RFC 7591 dynamic client registration (public clients).
func (d *Deps) OAuthRegister(c *gin.Context) {
	var body struct {
		ClientName   string   `json:"client_name"`
		RedirectURIs []string `json:"redirect_uris"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || len(body.RedirectURIs) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid_client_metadata", "error_description": "redirect_uris is required"})
		return
	}
	for _, u := range body.RedirectURIs {
		if !strings.HasPrefix(u, "https://") && !strings.HasPrefix(u, "http://localhost") && !strings.HasPrefix(u, "http://127.0.0.1") {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid_redirect_uri"})
			return
		}
	}
	client := store.OAuthClient{
		ClientID:     "client_" + oauthRandom(18),
		ClientName:   strings.TrimSpace(body.ClientName),
		RedirectURIs: body.RedirectURIs,
	}
	if client.ClientName == "" {
		client.ClientName = "MCP client"
	}
	if err := d.Queries.InsertOAuthClient(c.Request.Context(), client); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "server_error"})
		return
	}
	c.JSON(http.StatusCreated, gin.H{
		"client_id":                  client.ClientID,
		"client_name":                client.ClientName,
		"redirect_uris":              client.RedirectURIs,
		"grant_types":                []string{"authorization_code", "refresh_token"},
		"response_types":             []string{"code"},
		"token_endpoint_auth_method": "none",
	})
}

// OAuthAuthorizeInfo tells the consent page who is asking.
func (d *Deps) OAuthAuthorizeInfo(c *gin.Context) {
	client, err := d.Queries.GetOAuthClient(c.Request.Context(), c.Query("client_id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid_client"})
		return
	}
	ok(c, gin.H{"clientName": client.ClientName}, nil)
}

// OAuthAuthorizeApprove mints a single-use code after the signed-in user
// consents in the browser. Role is capped at Editor: an agent never needs
// Admin, and the key it receives is visible and revocable in Studio.
func (d *Deps) OAuthAuthorizeApprove(c *gin.Context) {
	user, exists := c.Get("user")
	uc, isUser := user.(middleware.UserContext)
	if !exists || !isUser || middleware.AuthenticatedByKey(c) {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "login_required"})
		return
	}
	var body struct {
		ClientID      string `json:"clientId"`
		RedirectURI   string `json:"redirectUri"`
		CodeChallenge string `json:"codeChallenge"`
		State         string `json:"state"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || body.CodeChallenge == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid_request"})
		return
	}
	client, err := d.Queries.GetOAuthClient(c.Request.Context(), body.ClientID)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid_client"})
		return
	}
	allowed := false
	for _, u := range client.RedirectURIs {
		if u == body.RedirectURI {
			allowed = true
		}
	}
	if !allowed {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid_redirect_uri"})
		return
	}
	role := "editor"
	if middleware.GetRequestRole(c) == middleware.RoleViewer {
		role = "viewer"
	}
	code := oauthRandom(32)
	ws := uc.WorkspaceID
	if ws == "" {
		ws = auth.WorkspaceFromContext(c.Request.Context())
	}
	err = d.Queries.InsertOAuthCode(c.Request.Context(), oauthHash(code), store.OAuthCode{
		ClientID: body.ClientID, UserID: uc.ID, WorkspaceID: ws, Role: role,
		RedirectURI: body.RedirectURI, Challenge: body.CodeChallenge,
		ExpiresAt: time.Now().Add(10 * time.Minute),
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "server_error"})
		return
	}
	redirect := body.RedirectURI
	sep := "?"
	if strings.Contains(redirect, "?") {
		sep = "&"
	}
	redirect += sep + "code=" + code
	if body.State != "" {
		redirect += "&state=" + body.State
	}
	ok(c, gin.H{"redirect": redirect}, nil)
}

func (d *Deps) issueOAuthTokens(c *gin.Context, clientID, userID, workspace, role string) bool {
	ctx := auth.WithWorkspace(c.Request.Context(), workspace)
	client, _ := d.Queries.GetOAuthClient(ctx, clientID)
	name := "OAuth client"
	if client != nil && client.ClientName != "" {
		name = "OAuth: " + client.ClientName
	}
	randBytes := make([]byte, 12)
	_, _ = rand.Read(randBytes)
	randomHex := hex.EncodeToString(randBytes)
	fullKey := "cms_live_" + randomHex
	now := time.Now().UTC()
	key := store.APIKey{
		ID: "key_" + itoa(now.UnixMilli()) + "_" + randomHex5(), Name: name,
		KeyPrefix: "cms_live_" + randomHex[:6], FullKey: fullKey,
		Environment: "production", Role: role, AllowedCollections: []string{"*"},
		RequestsPerMinute: 120, RequestsPerHour: 3000, RequestsPerDay: 50000,
		BurstLimit: 25, Strategy: "sliding_window", ActionOnBreach: "reject_429",
		Enabled: true, CreatedAt: now, UpdatedAt: now,
	}
	if err := d.Queries.InsertAPIKey(ctx, key); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "server_error"})
		return false
	}
	refresh := oauthRandom(32)
	_ = d.Queries.InsertOAuthRefresh(ctx, oauthHash(refresh), store.OAuthRefresh{
		ClientID: clientID, UserID: userID, WorkspaceID: workspace, Role: role,
		KeyID: key.ID, ExpiresAt: now.Add(90 * 24 * time.Hour),
	})
	c.JSON(http.StatusOK, gin.H{
		"access_token": fullKey, "token_type": "Bearer",
		"expires_in": 90 * 24 * 3600, "refresh_token": refresh, "scope": "mcp",
	})
	return true
}

func (d *Deps) OAuthToken(c *gin.Context) {
	grant := c.PostForm("grant_type")
	switch grant {
	case "authorization_code":
		code, err := d.Queries.ConsumeOAuthCode(c.Request.Context(), oauthHash(c.PostForm("code")))
		if err != nil || time.Now().After(code.ExpiresAt) ||
			code.ClientID != c.PostForm("client_id") || code.RedirectURI != c.PostForm("redirect_uri") {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid_grant"})
			return
		}
		sum := sha256.Sum256([]byte(c.PostForm("code_verifier")))
		if base64.RawURLEncoding.EncodeToString(sum[:]) != code.Challenge {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid_grant", "error_description": "PKCE verification failed"})
			return
		}
		d.issueOAuthTokens(c, code.ClientID, code.UserID, code.WorkspaceID, code.Role)
	case "refresh_token":
		r, err := d.Queries.ConsumeOAuthRefresh(c.Request.Context(), oauthHash(c.PostForm("refresh_token")))
		if err != nil || time.Now().After(r.ExpiresAt) {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid_grant"})
			return
		}
		// Rotate: the old access key dies with the old refresh token.
		ctx := auth.WithWorkspace(c.Request.Context(), r.WorkspaceID)
		_, _, _ = d.Queries.DeleteAPIKey(ctx, r.KeyID)
		d.issueOAuthTokens(c, r.ClientID, r.UserID, r.WorkspaceID, r.Role)
	default:
		c.JSON(http.StatusBadRequest, gin.H{"error": "unsupported_grant_type"})
	}
}
