// Package mail sends transactional email through an HTTP provider.
//
// Resend is the only provider wired today. With no RESEND_API_KEY the package
// reports "no sender" and callers fall back to writing the message to the server
// log, so a self-hosted deployment without an email account can still recover a
// password. Nothing here is provider-specific beyond the request shape.
package mail

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

// DefaultBaseURL is the Resend API host. RESEND_API_BASE overrides it, which is
// how tests point the client at a local stub.
const DefaultBaseURL = "https://api.resend.com"

// Provider names, reported by /api/health and by the boot log.
const (
	ProviderResend = "resend"
	ProviderNone   = "none"
)

// DefaultFrom is Resend's shared testing sender. It only delivers to the address
// that owns the API key, so production deployments must set MAIL_FROM to an
// address on a domain they have verified with Resend.
const DefaultFrom = "onboarding@resend.dev"

// Message is one transactional email. Text is required, HTML optional.
type Message struct {
	To      string
	Subject string
	Text    string
	HTML    string
}

// Sender delivers a Message. Implementations must be safe for concurrent use.
type Sender interface {
	Send(ctx context.Context, msg Message) error
	// Kind names the transport (ProviderResend).
	Kind() string
}

// Resend posts to the Resend REST API: https://resend.com/docs/api-reference/emails/send-email
type Resend struct {
	APIKey  string
	From    string
	BaseURL string
	Client  *http.Client
}

// Kind implements Sender.
func (r *Resend) Kind() string { return ProviderResend }

// Send delivers one message and returns an error that says what the provider
// answered, so the caller can log something actionable.
func (r *Resend) Send(ctx context.Context, msg Message) error {
	if strings.TrimSpace(r.APIKey) == "" {
		return errors.New("mail: RESEND_API_KEY is empty")
	}
	if strings.TrimSpace(msg.To) == "" {
		return errors.New("mail: message has no recipient")
	}

	payload := map[string]any{
		"from":    r.From,
		"to":      []string{msg.To},
		"subject": msg.Subject,
		"text":    msg.Text,
	}
	if msg.HTML != "" {
		payload["html"] = msg.HTML
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return fmt.Errorf("mail: encode message: %w", err)
	}

	base := strings.TrimRight(strings.TrimSpace(r.BaseURL), "/")
	if base == "" {
		base = DefaultBaseURL
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/emails", bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("mail: build request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+r.APIKey)
	req.Header.Set("Content-Type", "application/json")

	client := r.Client
	if client == nil {
		// A hung provider must not hold the request handler open indefinitely.
		client = &http.Client{Timeout: 15 * time.Second}
	}
	res, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("mail: sending to %s failed: %w", ProviderResend, err)
	}
	defer res.Body.Close()

	raw, _ := io.ReadAll(io.LimitReader(res.Body, 8<<10))
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return fmt.Errorf("mail: %s rejected the message (%d): %s",
			ProviderResend, res.StatusCode, strings.TrimSpace(string(raw)))
	}
	return nil
}

// FromEnv builds the sender the environment asks for. It returns (nil, nil) when
// email is not configured, which callers read as "use the log fallback".
//
//	RESEND_API_KEY   – when set, email goes through Resend
//	MAIL_FROM        – verified sender, e.g. "Studio <cms@example.com>"
//	RESEND_API_BASE  – API host override (tests, self-hosted proxy)
func FromEnv() (Sender, error) {
	key := strings.TrimSpace(os.Getenv("RESEND_API_KEY"))
	if key == "" {
		return nil, nil
	}

	from := strings.TrimSpace(os.Getenv("MAIL_FROM"))
	if from == "" {
		from = DefaultFrom
	}
	if !strings.Contains(from, "@") {
		return nil, fmt.Errorf("mail: MAIL_FROM must contain an email address (got %q)", from)
	}

	base := strings.TrimSpace(os.Getenv("RESEND_API_BASE"))
	if base == "" {
		base = DefaultBaseURL
	}
	return &Resend{APIKey: key, From: from, BaseURL: base}, nil
}
