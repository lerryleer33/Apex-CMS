// Package oauth implements the Google and GitHub OAuth 2.0 sign-in flows.
//
// It deliberately uses net/http directly rather than a provider SDK: both
// providers expose a plain authorization-code flow with a JSON token response
// and a JSON user profile, and keeping the calls visible here makes the exact
// endpoints, scopes and verification rules easy to audit and to point at a
// local stand-in during tests.
package oauth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"moderncms/internal/placeholder"
)

const (
	ProviderGoogle = "google"
	ProviderGitHub = "github"
)

// ErrNotConfigured is returned when a provider has no usable client
// credentials on this deployment.
var ErrNotConfigured = errors.New("oauth provider is not configured")

// Provider is everything needed to run one authorization-code flow.
type Provider struct {
	ID           string
	Name         string
	AuthURL      string
	TokenURL     string
	UserInfoURL  string
	EmailsURL    string // GitHub only: the scoped address list
	Scopes       []string
	ClientID     string
	ClientSecret string
	// RedirectURI overrides the callback derived from the public base URL.
	// Leave empty unless the provider requires a URI that differs from
	// <APP_URL>/api/auth/oauth/<id>/callback.
	RedirectURI string
	// ExtraAuthParams are appended to the authorization redirect (for
	// example Google's prompt=select_account).
	ExtraAuthParams map[string]string
}

// Service holds the configured providers and the HTTP client used to reach
// them. A provider is enabled only when its client id and secret are both set
// to real values.
type Service struct {
	Google     *Provider
	GitHub     *Provider
	HTTPClient *http.Client
}

// ExternalUser is the verified identity returned by a provider. Email is
// always lower-cased and verified by the provider before it gets here.
type ExternalUser struct {
	Provider       string
	ProviderUserID string
	Email          string
	Name           string
}

// FromEnv reads GOOGLE_CLIENT_ID/SECRET and GITHUB_CLIENT_ID/SECRET (plus
// optional *_REDIRECT_URI overrides).
func FromEnv() *Service {
	return &Service{
		Google:     providerFromEnv(ProviderGoogle),
		GitHub:     providerFromEnv(ProviderGitHub),
		HTTPClient: &http.Client{Timeout: 15 * time.Second},
	}
}

func envTrim(name string) string {
	return strings.TrimSpace(os.Getenv(name))
}

func configuredCredential(v string) bool {
	return v != "" && !placeholder.Is(v)
}

func providerFromEnv(id string) *Provider {
	prefix := strings.ToUpper(id)
	clientID := envTrim(prefix + "_CLIENT_ID")
	clientSecret := envTrim(prefix + "_CLIENT_SECRET")
	if !configuredCredential(clientID) || !configuredCredential(clientSecret) {
		return nil
	}
	redirect := envTrim(prefix + "_REDIRECT_URI")
	switch id {
	case ProviderGoogle:
		return &Provider{
			ID:              ProviderGoogle,
			Name:            "Google",
			AuthURL:         "https://accounts.google.com/o/oauth2/v2/auth",
			TokenURL:        "https://oauth2.googleapis.com/token",
			UserInfoURL:     "https://openidconnect.googleapis.com/v1/userinfo",
			Scopes:          []string{"openid", "email", "profile"},
			ClientID:        clientID,
			ClientSecret:    clientSecret,
			RedirectURI:     redirect,
			ExtraAuthParams: map[string]string{"prompt": "select_account"},
		}
	case ProviderGitHub:
		return &Provider{
			ID:           ProviderGitHub,
			Name:         "GitHub",
			AuthURL:      "https://github.com/login/oauth/authorize",
			TokenURL:     "https://github.com/login/oauth/access_token",
			UserInfoURL:  "https://api.github.com/user",
			EmailsURL:    "https://api.github.com/user/emails",
			Scopes:       []string{"read:user", "user:email"},
			ClientID:     clientID,
			ClientSecret: clientSecret,
			RedirectURI:  redirect,
		}
	}
	return nil
}

// Provider returns a configured provider by id, or ErrNotConfigured.
func (s *Service) Provider(id string) (*Provider, error) {
	if s == nil {
		return nil, ErrNotConfigured
	}
	var p *Provider
	switch strings.ToLower(strings.TrimSpace(id)) {
	case ProviderGoogle:
		p = s.Google
	case ProviderGitHub:
		p = s.GitHub
	}
	if p == nil || p.ClientID == "" || p.ClientSecret == "" {
		return nil, ErrNotConfigured
	}
	return p, nil
}

// Enabled reports which providers a deployment can offer on its sign-in
// screens. The frontend renders buttons only for these.
func (s *Service) Enabled() map[string]bool {
	return map[string]bool{
		ProviderGoogle: s.enabled(ProviderGoogle),
		ProviderGitHub: s.enabled(ProviderGitHub),
	}
}

func (s *Service) enabled(id string) bool {
	_, err := s.Provider(id)
	return err == nil
}

// RedirectURL is the callback registered with the provider.
func (p *Provider) RedirectURL(base string) string {
	if strings.TrimSpace(p.RedirectURI) != "" {
		return strings.TrimSpace(p.RedirectURI)
	}
	return strings.TrimRight(base, "/") + "/api/auth/oauth/" + p.ID + "/callback"
}

// AuthorizationURL builds the browser redirect that starts the flow.
func (p *Provider) AuthorizationURL(state, redirectURI string) string {
	u, err := url.Parse(p.AuthURL)
	if err != nil {
		return p.AuthURL
	}
	q := u.Query()
	q.Set("client_id", p.ClientID)
	q.Set("redirect_uri", redirectURI)
	q.Set("response_type", "code")
	q.Set("scope", strings.Join(p.Scopes, " "))
	q.Set("state", state)
	for k, v := range p.ExtraAuthParams {
		q.Set(k, v)
	}
	u.RawQuery = q.Encode()
	return u.String()
}

type tokenResponse struct {
	AccessToken      string `json:"access_token"`
	TokenType        string `json:"token_type"`
	Error            string `json:"error"`
	ErrorDescription string `json:"error_description"`
}

// Exchange swaps the authorization code for an access token and resolves the
// provider's verified profile.
func (s *Service) Exchange(ctx context.Context, p *Provider, code, redirectURI string) (*ExternalUser, error) {
	if p == nil || p.ClientID == "" || p.ClientSecret == "" {
		return nil, ErrNotConfigured
	}
	client := s.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}

	form := url.Values{}
	form.Set("grant_type", "authorization_code")
	form.Set("code", code)
	form.Set("redirect_uri", redirectURI)
	form.Set("client_id", p.ClientID)
	form.Set("client_secret", p.ClientSecret)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.TokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return nil, fmt.Errorf("oauth: build token request: %w", err)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("oauth: token exchange: %w", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("oauth: read token response: %w", err)
	}
	var tok tokenResponse
	if err := json.Unmarshal(body, &tok); err != nil {
		return nil, fmt.Errorf("oauth: decode token response (HTTP %d): %w", resp.StatusCode, err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 || tok.Error != "" {
		detail := tok.Error
		if tok.ErrorDescription != "" {
			detail += ": " + tok.ErrorDescription
		}
		if detail == "" {
			detail = fmt.Sprintf("HTTP %d", resp.StatusCode)
		}
		return nil, fmt.Errorf("oauth: token exchange rejected: %s", detail)
	}
	if tok.AccessToken == "" {
		return nil, errors.New("oauth: token response did not include an access token")
	}

	switch p.ID {
	case ProviderGoogle:
		return fetchGoogleUser(ctx, client, p, tok.AccessToken)
	case ProviderGitHub:
		return fetchGitHubUser(ctx, client, p, tok.AccessToken)
	default:
		return nil, fmt.Errorf("oauth: unsupported provider %q", p.ID)
	}
}

func getJSON(ctx context.Context, client *http.Client, url, accessToken string, accept string, headers map[string]string, out interface{}) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	if accept != "" {
		req.Header.Set("Accept", accept)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	if err := json.Unmarshal(body, out); err != nil {
		return err
	}
	return nil
}

type googleProfile struct {
	Sub           string `json:"sub"`
	Email         string `json:"email"`
	EmailVerified bool   `json:"email_verified"`
	Name          string `json:"name"`
}

func fetchGoogleUser(ctx context.Context, client *http.Client, p *Provider, accessToken string) (*ExternalUser, error) {
	var profile googleProfile
	if err := getJSON(ctx, client, p.UserInfoURL, accessToken, "application/json", nil, &profile); err != nil {
		return nil, fmt.Errorf("oauth: fetch Google profile: %w", err)
	}
	email := strings.ToLower(strings.TrimSpace(profile.Email))
	if strings.TrimSpace(profile.Sub) == "" {
		return nil, errors.New("oauth: Google profile has no subject id")
	}
	if email == "" || !profile.EmailVerified {
		return nil, errors.New("oauth: Google account has no verified email address")
	}
	name := strings.TrimSpace(profile.Name)
	if name == "" {
		name = email
	}
	return &ExternalUser{
		Provider:       ProviderGoogle,
		ProviderUserID: strings.TrimSpace(profile.Sub),
		Email:          email,
		Name:           name,
	}, nil
}

type githubProfile struct {
	ID    int64  `json:"id"`
	Login string `json:"login"`
	Name  string `json:"name"`
	Email string `json:"email"`
}

type githubEmail struct {
	Email    string `json:"email"`
	Primary  bool   `json:"primary"`
	Verified bool   `json:"verified"`
}

func fetchGitHubUser(ctx context.Context, client *http.Client, p *Provider, accessToken string) (*ExternalUser, error) {
	headers := map[string]string{
		"User-Agent":           "modern-headless-cms",
		"X-GitHub-Api-Version": "2022-11-28",
	}
	var profile githubProfile
	if err := getJSON(ctx, client, p.UserInfoURL, accessToken, "application/vnd.github+json", headers, &profile); err != nil {
		return nil, fmt.Errorf("oauth: fetch GitHub profile: %w", err)
	}
	if profile.ID == 0 {
		return nil, errors.New("oauth: GitHub profile has no id")
	}
	var emails []githubEmail
	if err := getJSON(ctx, client, p.EmailsURL, accessToken, "application/vnd.github+json", headers, &emails); err != nil {
		return nil, fmt.Errorf("oauth: fetch GitHub emails: %w", err)
	}
	// Prefer the primary verified address; otherwise take any verified one.
	// Never fall back to an unverified address: it would let someone claim an
	// email they do not control.
	var email string
	for _, e := range emails {
		if e.Verified && e.Primary {
			email = e.Email
			break
		}
	}
	if email == "" {
		for _, e := range emails {
			if e.Verified {
				email = e.Email
				break
			}
		}
	}
	email = strings.ToLower(strings.TrimSpace(email))
	if email == "" {
		return nil, errors.New("oauth: GitHub account has no verified email address")
	}
	name := strings.TrimSpace(profile.Name)
	if name == "" {
		name = strings.TrimSpace(profile.Login)
	}
	if name == "" {
		name = email
	}
	return &ExternalUser{
		Provider:       ProviderGitHub,
		ProviderUserID: strconv.FormatInt(profile.ID, 10),
		Email:          email,
		Name:           name,
	}, nil
}
