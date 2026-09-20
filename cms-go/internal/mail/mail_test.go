package mail

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// capture stands in for the provider and records what the client sent.
type capture struct {
	auth        string
	contentType string
	body        map[string]any
	raw         string
}

func stubProvider(t *testing.T, status int, answer string) (*capture, *httptest.Server) {
	t.Helper()
	got := &capture{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/emails" {
			t.Errorf("unexpected path %q, want /emails", r.URL.Path)
		}
		got.auth = r.Header.Get("Authorization")
		got.contentType = r.Header.Get("Content-Type")
		raw, _ := io.ReadAll(r.Body)
		got.raw = string(raw)
		_ = json.Unmarshal(raw, &got.body)
		w.WriteHeader(status)
		_, _ = w.Write([]byte(answer))
	}))
	t.Cleanup(srv.Close)
	return got, srv
}

func TestSendPostsWhatResendExpects(t *testing.T) {
	got, srv := stubProvider(t, http.StatusOK, `{"id":"3f1c"}`)
	r := &Resend{APIKey: "re_test_key", From: "Studio <cms@example.com>", BaseURL: srv.URL}

	err := r.Send(context.Background(), Message{
		To:      "lerry@example.com",
		Subject: "Reset your password",
		Text:    "link: https://cms.example.com/reset-password?token=abc",
		HTML:    "<p>link</p>",
	})
	if err != nil {
		t.Fatalf("Send returned %v, want nil", err)
	}

	if got.auth != "Bearer re_test_key" {
		t.Errorf("Authorization = %q, want the bearer key", got.auth)
	}
	if got.contentType != "application/json" {
		t.Errorf("Content-Type = %q, want application/json", got.contentType)
	}
	if from, _ := got.body["from"].(string); from != "Studio <cms@example.com>" {
		t.Errorf("from = %v, want the configured sender", got.body["from"])
	}
	to, ok := got.body["to"].([]any)
	if !ok || len(to) != 1 || to[0] != "lerry@example.com" {
		t.Errorf("to = %v, want a one-element array with the recipient", got.body["to"])
	}
	if subj, _ := got.body["subject"].(string); subj != "Reset your password" {
		t.Errorf("subject = %v", got.body["subject"])
	}
	if text, _ := got.body["text"].(string); !strings.Contains(text, "token=abc") {
		t.Errorf("text lost the link: %v", got.body["text"])
	}
	if html, _ := got.body["html"].(string); html != "<p>link</p>" {
		t.Errorf("html = %v", got.body["html"])
	}
}

func TestSendOmitsHTMLEntirelyWhenEmpty(t *testing.T) {
	got, srv := stubProvider(t, http.StatusOK, `{"id":"x"}`)
	r := &Resend{APIKey: "k", From: "cms@example.com", BaseURL: srv.URL}
	if err := r.Send(context.Background(), Message{To: "a@b.c", Subject: "s", Text: "t"}); err != nil {
		t.Fatalf("Send: %v", err)
	}
	if _, present := got.body["html"]; present {
		t.Errorf("html was sent as %v, want the key omitted", got.body["html"])
	}
}

// A rejected message must surface the provider's own words: "401" alone tells an
// operator nothing, while the body usually names the problem (unverified domain,
// bad key).
func TestSendReportsProviderRejection(t *testing.T) {
	_, srv := stubProvider(t, http.StatusForbidden, `{"message":"domain is not verified"}`)
	r := &Resend{APIKey: "k", From: "cms@example.com", BaseURL: srv.URL}

	err := r.Send(context.Background(), Message{To: "a@b.c", Subject: "s", Text: "t"})
	if err == nil {
		t.Fatal("Send returned nil for a 403, want an error")
	}
	for _, want := range []string{"403", "domain is not verified"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q does not mention %q", err, want)
		}
	}
}

func TestSendRefusesWithoutKeyOrRecipient(t *testing.T) {
	r := &Resend{From: "cms@example.com", BaseURL: "http://127.0.0.1:1"}
	if err := r.Send(context.Background(), Message{To: "a@b.c", Subject: "s"}); err == nil {
		t.Error("Send with an empty API key returned nil, want an error")
	}
	r = &Resend{APIKey: "k", From: "cms@example.com", BaseURL: "http://127.0.0.1:1"}
	if err := r.Send(context.Background(), Message{Subject: "s"}); err == nil {
		t.Error("Send without a recipient returned nil, want an error")
	}
}

// An unreachable provider must fail loudly rather than silently dropping mail.
func TestSendReportsTransportFailure(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	url := srv.URL
	srv.Close() // nothing is listening now

	r := &Resend{APIKey: "k", From: "cms@example.com", BaseURL: url}
	if err := r.Send(context.Background(), Message{To: "a@b.c", Subject: "s", Text: "t"}); err == nil {
		t.Fatal("Send to a closed server returned nil, want an error")
	}
}

func TestFromEnv(t *testing.T) {
	cases := []struct {
		name    string
		env     map[string]string
		wantNil bool
		wantErr bool
		from    string
		base    string
	}{
		{name: "unset means the log fallback", env: nil, wantNil: true},
		{name: "key only uses the testing sender and default host", env: map[string]string{"RESEND_API_KEY": "re_k"}, from: DefaultFrom, base: DefaultBaseURL},
		{name: "all three respected", env: map[string]string{"RESEND_API_KEY": "re_k", "MAIL_FROM": "Studio <cms@example.com>", "RESEND_API_BASE": "http://127.0.0.1:9200/"}, from: "Studio <cms@example.com>", base: "http://127.0.0.1:9200/"},
		{name: "a MAIL_FROM without an address is refused", env: map[string]string{"RESEND_API_KEY": "re_k", "MAIL_FROM": "Studio"}, wantErr: true},
		{name: "whitespace-only key means unset", env: map[string]string{"RESEND_API_KEY": "   "}, wantNil: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			for _, k := range []string{"RESEND_API_KEY", "MAIL_FROM", "RESEND_API_BASE"} {
				t.Setenv(k, "")
				if v, ok := tc.env[k]; ok {
					t.Setenv(k, v)
				}
			}
			sender, err := FromEnv()
			if tc.wantErr {
				if err == nil {
					t.Fatal("FromEnv returned nil error, want a rejected configuration")
				}
				return
			}
			if err != nil {
				t.Fatalf("FromEnv: %v", err)
			}
			if tc.wantNil {
				if sender != nil {
					t.Fatalf("FromEnv = %T, want nil", sender)
				}
				return
			}
			r, ok := sender.(*Resend)
			if !ok {
				t.Fatalf("FromEnv = %T, want *Resend", sender)
			}
			if r.From != tc.from || r.BaseURL != tc.base {
				t.Errorf("FromEnv = from %q base %q, want %q / %q", r.From, r.BaseURL, tc.from, tc.base)
			}
			if r.Kind() != ProviderResend {
				t.Errorf("Kind() = %q, want %q", r.Kind(), ProviderResend)
			}
		})
	}
}
