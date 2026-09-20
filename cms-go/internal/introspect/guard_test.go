package introspect

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestResolveAcceptsHTTPAndHTTPS(t *testing.T) {
	f := NewFetcher(Config{})
	for _, raw := range []string{
		"https://example.com",
		"http://example.com/blog?page=2",
		"http://93.184.216.34/", // public literal: no DNS needed
		"example.com",           // bare host is upgraded to https
	} {
		u, err := f.Resolve(context.Background(), raw)
		if err != nil {
			t.Errorf("Resolve(%q) = %v, want success", raw, err)
			continue
		}
		if u.Scheme != "http" && u.Scheme != "https" {
			t.Errorf("Resolve(%q) scheme = %q", raw, u.Scheme)
		}
	}
}

func TestResolveRejectsNonHTTPSchemes(t *testing.T) {
	f := NewFetcher(Config{})
	for _, raw := range []string{
		"file:///etc/passwd",
		"ftp://example.com/x",
		"gopher://example.com",
		"data:text/html,<h1>x</h1>",
		"javascript:alert(1)",
		"",
	} {
		_, err := f.Resolve(context.Background(), raw)
		if err == nil {
			t.Errorf("Resolve(%q) = nil error, want rejection", raw)
			continue
		}
		if !IsBlocked(err) {
			t.Errorf("Resolve(%q) error = %v, want *BlockedError", raw, err)
		}
	}
}

func TestResolveBlocksPrivateAndMetadataTargets(t *testing.T) {
	f := NewFetcher(Config{})
	for _, raw := range []string{
		"http://localhost/",
		"http://localhost:8080/api",
		"http://app.localhost/",
		"http://127.0.0.1:3000/",
		"http://127.0.0.1.nip.io/",
		"http://10.1.2.3/",
		"http://172.16.5.5/",
		"http://192.168.1.10/",
		"http://169.254.169.254/latest/meta-data/",
		"http://100.64.0.1/",         // carrier-grade NAT
		"http://198.18.0.1/",         // benchmarking range
		"http://0.0.0.0/",            // unspecified
		"http://[::1]/",              // IPv6 loopback
		"http://[fc00::1]/",          // IPv6 unique-local
		"http://[fe80::1]/",          // IPv6 link-local
		"http://2130706433/",         // 127.0.0.1 as a decimal integer
		"http://0x7f000001/",         // 127.0.0.1 as hex
		"http://0177.0.0.1/",         // 127.0.0.1 as octal
		"http://127.1/",              // 127.0.0.1 shorthand
		"http://[::ffff:127.0.0.1]/", // IPv4-mapped loopback
		"http://metadata.google.internal/",
	} {
		if _, err := f.Resolve(context.Background(), raw); err == nil {
			t.Errorf("Resolve(%q) = success, want blocked", raw)
		} else if !IsBlocked(err) {
			t.Errorf("Resolve(%q) error = %v, want *BlockedError", raw, err)
		}
	}
}

func TestResolveStripsCredentials(t *testing.T) {
	f := NewFetcher(Config{})
	u, err := f.Resolve(context.Background(), "http://user:secret@93.184.216.34/")
	if err != nil {
		t.Fatalf("Resolve returned %v", err)
	}
	if u.User != nil {
		t.Fatalf("credentials survived validation: %v", u.User)
	}
}

func TestAllowPrivateHostsDisablesTheGuard(t *testing.T) {
	f := NewFetcher(Config{AllowPrivateHosts: true})
	if !f.AllowPrivateHosts() {
		t.Fatal("AllowPrivateHosts() = false, want true")
	}
	if _, err := f.Resolve(context.Background(), "http://127.0.0.1:9/"); err != nil {
		t.Fatalf("guard should be off, got %v", err)
	}
}

func TestCheckRedirectRevalidatesEveryHop(t *testing.T) {
	f := NewFetcher(Config{})
	req := httptest.NewRequest(http.MethodGet, "http://169.254.169.254/latest/meta-data/", nil)
	via := []*http.Request{httptest.NewRequest(http.MethodGet, "http://example.com/", nil)}

	err := f.client.CheckRedirect(req, via)
	if err == nil {
		t.Fatal("a redirect into the metadata address must be refused")
	}
	if !IsBlocked(err) {
		t.Fatalf("CheckRedirect error = %v, want *BlockedError", err)
	}
}

func TestCheckRedirectStopsAfterMaxRedirects(t *testing.T) {
	f := NewFetcher(Config{MaxRedirects: 2, AllowPrivateHosts: true})
	var via []*http.Request
	for i := 0; i < 3; i++ {
		via = append(via, httptest.NewRequest(http.MethodGet, "http://example.com/", nil))
	}
	req := httptest.NewRequest(http.MethodGet, "http://example.com/", nil)
	if err := f.client.CheckRedirect(req, via); err == nil {
		t.Fatal("expected the redirect limit to be enforced")
	}
}

func TestGetCapsTheBodyAndReportsTruncation(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, strings.Repeat("a", 5000))
	}))
	defer srv.Close()

	f := NewFetcher(Config{AllowPrivateHosts: true, MaxHTMLBytes: 1024})
	doc, err := f.Get(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("Get returned %v", err)
	}
	if len(doc.Body) != 1024 {
		t.Errorf("body length = %d, want the 1024-byte cap", len(doc.Body))
	}
	if !doc.Truncated {
		t.Error("Truncated = false, want true")
	}
	if doc.Status != http.StatusOK {
		t.Errorf("status = %d, want 200", doc.Status)
	}
	if doc.URL != srv.URL {
		t.Errorf("URL = %q, want %q", doc.URL, srv.URL)
	}
}

func TestGetReturnsNonOKResponsesWithoutError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.NotFound(w, r)
	}))
	defer srv.Close()

	f := NewFetcher(Config{AllowPrivateHosts: true})
	doc, err := f.Get(context.Background(), srv.URL+"/missing")
	if err != nil {
		t.Fatalf("a 404 should be reported, not raised: %v", err)
	}
	if doc.Status != http.StatusNotFound {
		t.Errorf("status = %d, want 404", doc.Status)
	}
}

func TestGetSendsAUserAgent(t *testing.T) {
	var got string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r.Header.Get("User-Agent")
		fmt.Fprint(w, "ok")
	}))
	defer srv.Close()

	f := NewFetcher(Config{AllowPrivateHosts: true})
	if _, err := f.Get(context.Background(), srv.URL); err != nil {
		t.Fatalf("Get returned %v", err)
	}
	if got == "" || !strings.Contains(got, "SchemaScanner") {
		t.Errorf("User-Agent = %q, want a scanner identity", got)
	}
}

func TestConfigFromEnvDefaultsAreSafe(t *testing.T) {
	t.Setenv("INTROSPECT_ALLOW_PRIVATE", "")
	t.Setenv("INTROSPECT_TIMEOUT_SECONDS", "")
	t.Setenv("INTROSPECT_MAX_BUNDLES", "")

	cfg := ConfigFromEnv()
	if cfg.AllowPrivateHosts {
		t.Error("the private-address guard must be on by default")
	}
	if cfg.ScanTimeout <= 0 || cfg.MaxBundles <= 0 {
		t.Errorf("defaults not applied: %+v", cfg)
	}

	t.Setenv("INTROSPECT_ALLOW_PRIVATE", "1")
	t.Setenv("INTROSPECT_MAX_BUNDLES", "2")
	cfg = ConfigFromEnv()
	if !cfg.AllowPrivateHosts {
		t.Error("INTROSPECT_ALLOW_PRIVATE=1 should disable the guard")
	}
	if cfg.MaxBundles != 2 {
		t.Errorf("MaxBundles = %d, want 2", cfg.MaxBundles)
	}
}

func TestDecodeNumericHost(t *testing.T) {
	cases := map[string]string{
		"2130706433": "127.0.0.1",
		"0x7f000001": "127.0.0.1",
		"0177.0.0.1": "127.0.0.1",
		"127.1":      "127.0.0.1",
		"0":          "0.0.0.0",
		// A bare number is a numeric host too; the guard only has to refuse it
		// when the decoded address is private, so this stays allowed.
		"3000": "0.0.11.184",
	}
	for host, want := range cases {
		addr, ok := decodeNumericHost(host)
		if !ok {
			t.Errorf("decodeNumericHost(%q) failed", host)
			continue
		}
		if addr.String() != want {
			t.Errorf("decodeNumericHost(%q) = %s, want %s", host, addr, want)
		}
	}
	for _, host := range []string{"example.com", "blog.example.com", "1.2.3.4.5", "1.2.3.4.example"} {
		if addr, ok := decodeNumericHost(host); ok {
			t.Errorf("decodeNumericHost(%q) = %s, want not numeric", host, addr)
		}
	}
}
