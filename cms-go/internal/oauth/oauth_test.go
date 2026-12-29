package oauth

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestFromEnvEnablesOnlyFullyConfiguredProviders(t *testing.T) {
	t.Setenv("GOOGLE_CLIENT_ID", "")
	t.Setenv("GOOGLE_CLIENT_SECRET", "")
	t.Setenv("GITHUB_CLIENT_ID", "")
	t.Setenv("GITHUB_CLIENT_SECRET", "")

	svc := FromEnv()
	if got := svc.Enabled(); got[ProviderGoogle] || got[ProviderGitHub] {
		t.Fatalf("unconfigured providers should be disabled, got %v", got)
	}
	if _, err := svc.Provider(ProviderGoogle); err == nil {
		t.Fatal("unconfigured provider should not resolve")
	}

	t.Setenv("GOOGLE_CLIENT_ID", "google-id")
	if got := FromEnv().Enabled(); got[ProviderGoogle] {
		t.Fatal("a client id without a secret must not enable Google")
	}

	t.Setenv("GOOGLE_CLIENT_SECRET", "google-secret")
	t.Setenv("GITHUB_CLIENT_ID", "github-id")
	t.Setenv("GITHUB_CLIENT_SECRET", "github-secret")

	enabled := FromEnv().Enabled()
	if !enabled[ProviderGoogle] || !enabled[ProviderGitHub] {
		t.Fatalf("fully configured providers should be enabled, got %v", enabled)
	}
}

func TestFromEnvRefusesDocumentedPlaceholders(t *testing.T) {
	t.Setenv("GOOGLE_CLIENT_ID", "your-google-client-id.apps.googleusercontent.com")
	t.Setenv("GOOGLE_CLIENT_SECRET", "your-google-client-secret")
	t.Setenv("GITHUB_CLIENT_ID", "real-id")
	t.Setenv("GITHUB_CLIENT_SECRET", "your-github-client-secret")

	enabled := FromEnv().Enabled()
	if enabled[ProviderGoogle] || enabled[ProviderGitHub] {
		t.Fatalf("placeholder credentials must leave providers disabled, got %v", enabled)
	}
}

func TestAuthorizationURLAndRedirect(t *testing.T) {
	p := &Provider{
		ID:              ProviderGoogle,
		AuthURL:         "https://accounts.example.com/o/oauth2/v2/auth",
		Scopes:          []string{"openid", "email", "profile"},
		ClientID:        "client-123",
		ClientSecret:    "secret",
		ExtraAuthParams: map[string]string{"prompt": "select_account"},
	}
	if got := p.RedirectURL("https://cms.example.com/"); got != "https://cms.example.com/api/auth/oauth/google/callback" {
		t.Fatalf("RedirectURL = %q", got)
	}
	p.RedirectURI = "https://override.example.com/cb"
	if got := p.RedirectURL("https://cms.example.com"); got != "https://override.example.com/cb" {
		t.Fatalf("explicit RedirectURI ignored: %q", got)
	}

	p.RedirectURI = ""
	raw := p.AuthorizationURL("state-xyz", "https://cms.example.com/api/auth/oauth/google/callback")
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatalf("parse auth URL: %v", err)
	}
	q := u.Query()
	for key, want := range map[string]string{
		"client_id":     "client-123",
		"redirect_uri":  "https://cms.example.com/api/auth/oauth/google/callback",
		"response_type": "code",
		"scope":         "openid email profile",
		"state":         "state-xyz",
		"prompt":        "select_account",
	} {
		if q.Get(key) != want {
			t.Errorf("%s = %q, want %q", key, q.Get(key), want)
		}
	}
}

func TestExchangeGoogle(t *testing.T) {
	var sawTokenForm bool
	mux := http.NewServeMux()
	mux.HandleFunc("/token", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			t.Errorf("token method = %s", r.Method)
		}
		if err := r.ParseForm(); err != nil {
			t.Errorf("parse form: %v", err)
		}
		sawTokenForm = r.PostForm.Get("code") == "good-code" &&
			r.PostForm.Get("client_id") == "id" &&
			r.PostForm.Get("client_secret") == "secret" &&
			r.PostForm.Get("redirect_uri") == "https://cms.example.com/cb"
		_ = json.NewEncoder(w).Encode(map[string]string{"access_token": "tok", "token_type": "Bearer"})
	})
	mux.HandleFunc("/userinfo", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tok" {
			t.Errorf("missing bearer token: %q", r.Header.Get("Authorization"))
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"sub": "12345", "email": "Person@Gmail.com", "email_verified": true, "name": "Ada Lovelace",
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	svc := &Service{HTTPClient: srv.Client()}
	p := &Provider{
		ID: ProviderGoogle, TokenURL: srv.URL + "/token", UserInfoURL: srv.URL + "/userinfo",
		ClientID: "id", ClientSecret: "secret",
	}
	u, err := svc.Exchange(context.Background(), p, "good-code", "https://cms.example.com/cb")
	if err != nil {
		t.Fatalf("Exchange: %v", err)
	}
	if !sawTokenForm {
		t.Error("token request did not carry the expected authorization-code form")
	}
	if u.ProviderUserID != "12345" || u.Email != "person@gmail.com" || u.Name != "Ada Lovelace" {
		t.Fatalf("unexpected user: %+v", u)
	}
}

func TestExchangeGoogleRejectsUnverifiedEmail(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/token", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]string{"access_token": "tok"})
	})
	mux.HandleFunc("/userinfo", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"sub": "1", "email": "victim@example.com", "email_verified": false, "name": "Victim",
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	svc := &Service{HTTPClient: srv.Client()}
	p := &Provider{ID: ProviderGoogle, TokenURL: srv.URL + "/token", UserInfoURL: srv.URL + "/userinfo", ClientID: "id", ClientSecret: "secret"}
	_, err := svc.Exchange(context.Background(), p, "code", "https://cms.example.com/cb")
	if err == nil || !strings.Contains(err.Error(), "verified email") {
		t.Fatalf("expected verified-email error, got %v", err)
	}
}

func TestExchangeGitHubChoosesVerifiedPrimaryEmail(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/token", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]string{"access_token": "gh-tok"})
	})
	mux.HandleFunc("/user", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("User-Agent") == "" {
			t.Error("GitHub API request must carry a User-Agent")
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"id": 98765, "login": "octocat", "name": "", "email": nil})
	})
	mux.HandleFunc("/emails", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode([]map[string]any{
			{"email": "old@example.com", "primary": false, "verified": true},
			{"email": "primary@example.com", "primary": true, "verified": true},
			{"email": "unverified@example.com", "primary": false, "verified": false},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	svc := &Service{HTTPClient: srv.Client()}
	p := &Provider{
		ID: ProviderGitHub, TokenURL: srv.URL + "/token", UserInfoURL: srv.URL + "/user", EmailsURL: srv.URL + "/emails",
		ClientID: "id", ClientSecret: "secret",
	}
	u, err := svc.Exchange(context.Background(), p, "code", "https://cms.example.com/cb")
	if err != nil {
		t.Fatalf("Exchange: %v", err)
	}
	if u.ProviderUserID != "98765" || u.Email != "primary@example.com" || u.Name != "octocat" {
		t.Fatalf("unexpected user: %+v", u)
	}
}

func TestExchangeGitHubRejectsNoVerifiedEmail(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/token", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]string{"access_token": "gh-tok"})
	})
	mux.HandleFunc("/user", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"id": 1, "login": "ghost", "name": "Ghost"})
	})
	mux.HandleFunc("/emails", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode([]map[string]any{
			{"email": "unverified@example.com", "primary": true, "verified": false},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	svc := &Service{HTTPClient: srv.Client()}
	p := &Provider{
		ID: ProviderGitHub, TokenURL: srv.URL + "/token", UserInfoURL: srv.URL + "/user", EmailsURL: srv.URL + "/emails",
		ClientID: "id", ClientSecret: "secret",
	}
	_, err := svc.Exchange(context.Background(), p, "code", "https://cms.example.com/cb")
	if err == nil || !strings.Contains(err.Error(), "verified email") {
		t.Fatalf("expected verified-email error, got %v", err)
	}
}
