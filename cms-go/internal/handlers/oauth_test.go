package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"moderncms/internal/oauth"
)

func TestValidOAuthStateCookie(t *testing.T) {
	if !validOAuthStateCookie("google:abc", "google", "abc") {
		t.Fatal("matching provider and state should validate")
	}
	for _, tc := range []struct{ cookie, provider, state string }{
		{"github:abc", "google", "abc"},
		{"google:abc", "google", "abd"},
		{"google:", "google", ""},
		{"abc", "google", "abc"},
	} {
		if validOAuthStateCookie(tc.cookie, tc.provider, tc.state) {
			t.Errorf("state %+v should not validate", tc)
		}
	}
}

func oauthTestRouter(d *Deps) *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/api/auth/oauth/:provider/start", d.OAuthStart)
	r.GET("/api/auth/oauth/:provider/callback", d.OAuthCallback)
	return r
}

func TestOAuthStartRedirectsAndSetsStateCookie(t *testing.T) {
	t.Setenv("APP_URL", "https://cms.example.com")
	d := &Deps{OAuth: &oauth.Service{Google: &oauth.Provider{
		ID: oauth.ProviderGoogle, AuthURL: "https://accounts.example.com/auth",
		Scopes: []string{"openid", "email"}, ClientID: "id", ClientSecret: "secret",
	}}}
	r := oauthTestRouter(d)

	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/auth/oauth/google/start", nil))
	if w.Code != http.StatusFound {
		t.Fatalf("status = %d, body %s", w.Code, w.Body.String())
	}
	loc, err := url.Parse(w.Header().Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	state := loc.Query().Get("state")
	if state == "" || loc.Query().Get("client_id") != "id" {
		t.Fatalf("unexpected redirect: %s", loc)
	}
	if loc.Query().Get("redirect_uri") != "https://cms.example.com/api/auth/oauth/google/callback" {
		t.Fatalf("redirect_uri = %q", loc.Query().Get("redirect_uri"))
	}
	cookies := w.Result().Cookies()
	if len(cookies) != 1 {
		t.Fatalf("expected one state cookie, got %d", len(cookies))
	}
	c := cookies[0]
	if c.Name != oauthStateCookie || c.Value != "google:"+state || !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteLaxMode {
		t.Fatalf("unexpected cookie: %+v", c)
	}
	if c.Path != oauthStateCookiePath || c.MaxAge <= 0 {
		t.Fatalf("cookie scope/lifetime wrong: %+v", c)
	}
}

func TestOAuthStartDisabledProviderRedirectsToLogin(t *testing.T) {
	t.Setenv("APP_URL", "https://cms.example.com")
	d := &Deps{OAuth: &oauth.Service{}}
	w := httptest.NewRecorder()
	oauthTestRouter(d).ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/auth/oauth/google/start", nil))
	if w.Code != http.StatusFound {
		t.Fatalf("status = %d", w.Code)
	}
	if got := w.Header().Get("Location"); got != "https://cms.example.com/login?oauth_error=provider_disabled" {
		t.Fatalf("Location = %q", got)
	}
}

func TestOAuthCallbackRejectsMissingOrMismatchedState(t *testing.T) {
	t.Setenv("APP_URL", "https://cms.example.com")
	d := &Deps{OAuth: &oauth.Service{Google: &oauth.Provider{
		ID: oauth.ProviderGoogle, AuthURL: "https://accounts.example.com/auth",
		TokenURL: "https://accounts.example.com/token", ClientID: "id", ClientSecret: "secret",
	}}}
	r := oauthTestRouter(d)

	// No state cookie at all.
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/auth/oauth/google/callback?code=x&state=abc", nil))
	if w.Code != http.StatusFound || w.Header().Get("Location") != "https://cms.example.com/login?oauth_error=state" {
		t.Fatalf("missing cookie: status=%d location=%q", w.Code, w.Header().Get("Location"))
	}

	// Cookie belongs to a different provider/state.
	req := httptest.NewRequest(http.MethodGet, "/api/auth/oauth/google/callback?code=x&state=abc", nil)
	req.AddCookie(&http.Cookie{Name: oauthStateCookie, Value: "github:abc"})
	w = httptest.NewRecorder()
	r.ServeHTTP(w, req)
	if w.Header().Get("Location") != "https://cms.example.com/login?oauth_error=state" {
		t.Fatalf("mismatched cookie: location=%q", w.Header().Get("Location"))
	}
	// The state cookie is cleared on the way out.
	if cookies := w.Result().Cookies(); len(cookies) != 1 || cookies[0].MaxAge >= 0 {
		t.Fatalf("state cookie not cleared: %+v", cookies)
	}
}

func TestOAuthCallbackProviderDeniedRedirectsCleanly(t *testing.T) {
	t.Setenv("APP_URL", "https://cms.example.com")
	d := &Deps{OAuth: &oauth.Service{GitHub: &oauth.Provider{
		ID: oauth.ProviderGitHub, AuthURL: "https://github.example.com/auth",
		TokenURL: "https://github.example.com/token", UserInfoURL: "https://github.example.com/user",
		EmailsURL: "https://github.example.com/emails", ClientID: "id", ClientSecret: "secret",
	}}}
	req := httptest.NewRequest(http.MethodGet, "/api/auth/oauth/github/callback?error=access_denied&state=abc", nil)
	req.AddCookie(&http.Cookie{Name: oauthStateCookie, Value: "github:abc"})
	w := httptest.NewRecorder()
	oauthTestRouter(d).ServeHTTP(w, req)
	if got := w.Header().Get("Location"); got != "https://cms.example.com/login?oauth_error=denied" {
		t.Fatalf("Location = %q", got)
	}
}

func TestOAuthExchangeRequiresCode(t *testing.T) {
	t.Setenv("APP_URL", "https://cms.example.com")
	d := &Deps{}
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.POST("/api/auth/oauth/exchange", d.OAuthExchange)

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/auth/oauth/exchange", strings.NewReader(`{}`))
	req.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w, req)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, body %s", w.Code, w.Body.String())
	}
	var body map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body["success"] != false {
		t.Fatalf("unexpected body: %v", body)
	}
}
