// Package introspect scans a deployed frontend URL and proposes a CMS schema
// (collections + fields) from the signals that frontend actually exposes: its
// HTML head, its JSON-LD, its sitemap, and the API calls baked into its app
// bundle.
//
// Scanning user-supplied URLs from a server is a server-side request forgery
// risk, so every fetch goes through the Fetcher in this file: http/https only,
// private/loopback/link-local/metadata addresses refused (before the request
// and again on every redirect), a bounded number of redirects, per-request
// timeouts, and hard byte caps on every response.
package introspect

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// BlockedError marks a URL the scanner refuses to fetch. Handlers map it to a
// 400 (the caller's URL is at fault) rather than a 502 (the site is at fault).
type BlockedError struct{ Reason string }

func (e *BlockedError) Error() string { return e.Reason }

// IsBlocked reports whether err came from the SSRF guard.
func IsBlocked(err error) bool {
	var blocked *BlockedError
	return errors.As(err, &blocked)
}

// Config bounds what a single scan is allowed to do.
type Config struct {
	// AllowPrivateHosts disables the private-address guard. Dev/test only:
	// it lets a local fixture server be scanned. Never enable it in a
	// deployment reachable from the internet.
	AllowPrivateHosts bool
	RequestTimeout    time.Duration // per HTTP request
	ScanTimeout       time.Duration // whole scan
	MaxHTMLBytes      int64         // per HTML page
	MaxBundleBytes    int64         // per JS bundle
	MaxBundles        int
	MaxSitemapURLs    int
	MaxSamplePages    int
	MaxSampleItems    int
	MaxRedirects      int
	UserAgent         string
}

// DefaultConfig returns the conservative defaults used in production.
func DefaultConfig() Config {
	return Config{
		RequestTimeout: 15 * time.Second,
		ScanTimeout:    45 * time.Second,
		MaxHTMLBytes:   2 << 20, // 2 MB
		MaxBundleBytes: 4 << 20, // 4 MB per bundle
		MaxBundles:     6,
		MaxSitemapURLs: 40,
		MaxSamplePages: 3,
		MaxSampleItems: 3,
		MaxRedirects:   4,
		UserAgent:      "ModernHeadlessCMS-SchemaScanner/1.2",
	}
}

// withDefaults fills zero fields from DefaultConfig so a partial Config (or a
// zero Config) still produces a working scanner.
func (c Config) withDefaults() Config {
	d := DefaultConfig()
	if c.RequestTimeout <= 0 {
		c.RequestTimeout = d.RequestTimeout
	}
	if c.ScanTimeout <= 0 {
		c.ScanTimeout = d.ScanTimeout
	}
	if c.MaxHTMLBytes <= 0 {
		c.MaxHTMLBytes = d.MaxHTMLBytes
	}
	if c.MaxBundleBytes <= 0 {
		c.MaxBundleBytes = d.MaxBundleBytes
	}
	if c.MaxBundles <= 0 {
		c.MaxBundles = d.MaxBundles
	}
	if c.MaxSitemapURLs <= 0 {
		c.MaxSitemapURLs = d.MaxSitemapURLs
	}
	if c.MaxSamplePages <= 0 {
		c.MaxSamplePages = d.MaxSamplePages
	}
	if c.MaxSampleItems <= 0 {
		c.MaxSampleItems = d.MaxSampleItems
	}
	if c.MaxRedirects <= 0 {
		c.MaxRedirects = d.MaxRedirects
	}
	if strings.TrimSpace(c.UserAgent) == "" {
		c.UserAgent = d.UserAgent
	}
	return c
}

// ConfigFromEnv reads the scanner knobs. Everything is optional: without any
// environment the scanner runs with the safe defaults.
func ConfigFromEnv() Config {
	cfg := DefaultConfig()
	if truthy(os.Getenv("INTROSPECT_ALLOW_PRIVATE")) {
		cfg.AllowPrivateHosts = true
	}
	if secs, err := strconv.Atoi(strings.TrimSpace(os.Getenv("INTROSPECT_TIMEOUT_SECONDS"))); err == nil && secs > 0 {
		cfg.ScanTimeout = time.Duration(secs) * time.Second
		cfg.RequestTimeout = time.Duration(secs) * time.Second / 2
		if cfg.RequestTimeout > 15*time.Second {
			cfg.RequestTimeout = 15 * time.Second
		}
	}
	if n, err := strconv.Atoi(strings.TrimSpace(os.Getenv("INTROSPECT_MAX_BUNDLES"))); err == nil && n > 0 {
		cfg.MaxBundles = n
	}
	return cfg
}

func truthy(v string) bool {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "1", "true", "yes", "on":
		return true
	}
	return false
}

// blockedPrefixes are address ranges a scan must never reach: this server's own
// loopback, the LAN it sits on, cloud metadata endpoints, and the reserved
// ranges that DNS tricks like to point at.
var blockedPrefixes = func() []netip.Prefix {
	raw := []string{
		"0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8",
		"169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24",
		"192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24",
		"203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4",
		"::/128", "::1/128", "64:ff9b::/96", "fc00::/7", "fe80::/10",
		"ff00::/8", "2001:db8::/32",
	}
	out := make([]netip.Prefix, 0, len(raw))
	for _, s := range raw {
		out = append(out, netip.MustParsePrefix(s))
	}
	return out
}()

func isBlockedAddr(addr netip.Addr) bool {
	if !addr.IsValid() {
		return true
	}
	addr = addr.Unmap()
	if addr.IsLoopback() || addr.IsPrivate() || addr.IsUnspecified() ||
		addr.IsLinkLocalUnicast() || addr.IsLinkLocalMulticast() ||
		addr.IsMulticast() || addr.IsInterfaceLocalMulticast() {
		return true
	}
	for _, p := range blockedPrefixes {
		if p.Contains(addr) {
			return true
		}
	}
	return false
}

// decodeNumericHost decodes the alternative IPv4 spellings that resolvers
// accept but string comparison misses: http://2130706433, http://0x7f.1,
// http://0177.0.0.1, http://127.1. Without this, such a host would be handed
// to DNS and could sidestep the literal-address check.
func decodeNumericHost(host string) (netip.Addr, bool) {
	host = strings.TrimSuffix(strings.TrimSpace(host), ".")
	if host == "" || strings.Contains(host, ":") {
		return netip.Addr{}, false
	}
	parts := strings.Split(host, ".")
	if len(parts) > 4 {
		return netip.Addr{}, false
	}
	nums := make([]uint64, 0, len(parts))
	for _, p := range parts {
		n, ok := parseNumericPart(p)
		if !ok {
			return netip.Addr{}, false
		}
		nums = append(nums, n)
	}
	var v uint64
	switch len(nums) {
	case 1:
		if nums[0] > 0xFFFFFFFF {
			return netip.Addr{}, false
		}
		v = nums[0]
	case 2:
		if nums[0] > 0xFF || nums[1] > 0xFFFFFF {
			return netip.Addr{}, false
		}
		v = nums[0]<<24 | nums[1]
	case 3:
		if nums[0] > 0xFF || nums[1] > 0xFF || nums[2] > 0xFFFF {
			return netip.Addr{}, false
		}
		v = nums[0]<<24 | nums[1]<<16 | nums[2]
	case 4:
		for _, n := range nums {
			if n > 0xFF {
				return netip.Addr{}, false
			}
		}
		v = nums[0]<<24 | nums[1]<<16 | nums[2]<<8 | nums[3]
	}
	return netip.AddrFrom4([4]byte{byte(v >> 24), byte(v >> 16), byte(v >> 8), byte(v)}), true
}

func parseNumericPart(p string) (uint64, bool) {
	if p == "" {
		return 0, false
	}
	if strings.HasPrefix(p, "0x") || strings.HasPrefix(p, "0X") {
		if len(p) == 2 {
			return 0, false
		}
		n, err := strconv.ParseUint(p[2:], 16, 32)
		return n, err == nil
	}
	if len(p) > 1 && p[0] == '0' {
		n, err := strconv.ParseUint(p[1:], 8, 32)
		return n, err == nil
	}
	n, err := strconv.ParseUint(p, 10, 32)
	return n, err == nil
}

// MetadataHosts are hostnames that exist to hand out cloud credentials.
var metadataHosts = map[string]bool{
	"metadata.google.internal": true,
	"metadata.goog":            true,
	"instance-data":            true,
}

// Document is one fetched response, already capped to the requested byte limit.
type Document struct {
	URL         string
	Status      int
	ContentType string
	Body        []byte
	Truncated   bool
}

// Fetcher performs guarded HTTP GETs.
type Fetcher struct {
	cfg    Config
	client *http.Client
}

// NewFetcher builds a Fetcher. The guard is enforced twice: once when a URL is
// validated, and again inside the dialer, which catches a hostname that
// answers publicly at validation time and privately at connect time.
func NewFetcher(cfg Config) *Fetcher {
	cfg = cfg.withDefaults()
	f := &Fetcher{cfg: cfg}

	control := func(network, address string, _ syscall.RawConn) error {
		if cfg.AllowPrivateHosts {
			return nil
		}
		host, _, err := net.SplitHostPort(address)
		if err != nil {
			return fmt.Errorf("scanner: unexpected dial address %q", address)
		}
		addr, err := netip.ParseAddr(strings.Trim(host, "[]"))
		if err != nil {
			return fmt.Errorf("scanner: unexpected dial address %q", address)
		}
		if isBlockedAddr(addr) {
			return fmt.Errorf("scanner: address %s is not scannable", addr)
		}
		return nil
	}
	dialer := &net.Dialer{Timeout: cfg.RequestTimeout, KeepAlive: 30 * time.Second, Control: control}

	f.client = &http.Client{
		Transport: &http.Transport{
			DialContext:           dialer.DialContext,
			TLSHandshakeTimeout:   cfg.RequestTimeout,
			ResponseHeaderTimeout: cfg.RequestTimeout,
			MaxIdleConns:          8,
			IdleConnTimeout:       30 * time.Second,
		},
	}
	f.client.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) > cfg.MaxRedirects {
			return fmt.Errorf("scanner: stopped after %d redirects", cfg.MaxRedirects)
		}
		_, err := f.Resolve(req.Context(), req.URL.String())
		return err
	}
	return f
}

// ValidatePublicURL reports whether raw is an http(s) URL that resolves
// only to public addresses. Webhook registration uses it so a subscription
// cannot point at internal services or the cloud metadata endpoint.
func ValidatePublicURL(ctx context.Context, raw string) error {
	_, err := NewFetcher(DefaultConfig()).Resolve(ctx, raw)
	return err
}

// PublicHTTPClient returns a client whose dialer refuses private,
// loopback, link-local and metadata addresses at connect time (so DNS
// rebinding between validation and delivery does not help), and which does
// not follow redirects. Webhook delivery uses it for every target except
// the built-in mock receiver.
func PublicHTTPClient(timeout time.Duration) *http.Client {
	cfg := DefaultConfig()
	cfg.RequestTimeout = timeout
	f := NewFetcher(cfg)
	f.client.Timeout = timeout
	f.client.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		return http.ErrUseLastResponse
	}
	return f.client
}

// AllowPrivateHosts reports whether the guard is disabled (dev/test).
func (f *Fetcher) AllowPrivateHosts() bool { return f.cfg.AllowPrivateHosts }

// Resolve validates a URL and returns it parsed. A bare host ("example.com") is
// upgraded to https; anything that is not http(s), has no host, or points at a
// blocked address is refused with a *BlockedError.
func (f *Fetcher) Resolve(ctx context.Context, raw string) (*url.URL, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, &BlockedError{Reason: "A frontend URL is required"}
	}
	if !strings.Contains(trimmed, "://") {
		trimmed = "https://" + trimmed
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return nil, &BlockedError{Reason: fmt.Sprintf("URL is not valid: %v", err)}
	}
	switch strings.ToLower(u.Scheme) {
	case "http", "https":
	default:
		return nil, &BlockedError{Reason: fmt.Sprintf("Only http:// and https:// URLs can be scanned (got %q)", u.Scheme)}
	}
	host := u.Hostname()
	if host == "" {
		return nil, &BlockedError{Reason: "URL has no host"}
	}
	// Credentials in the URL serve no purpose here and would leak into logs.
	u.User = nil
	if f.cfg.AllowPrivateHosts {
		return u, nil
	}
	if addr, ok := decodeNumericHost(host); ok {
		if isBlockedAddr(addr) {
			return nil, &BlockedError{Reason: fmt.Sprintf("%s is a private address (%s) — this server will not scan internal networks", host, addr)}
		}
		return u, nil
	}
	lower := strings.ToLower(host)
	if lower == "localhost" || strings.HasSuffix(lower, ".localhost") || metadataHosts[lower] {
		return nil, &BlockedError{Reason: fmt.Sprintf("%s is a private address — this server will not scan internal networks", host)}
	}
	addrs, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		return nil, fmt.Errorf("cannot resolve host %q: %w", host, err)
	}
	if len(addrs) == 0 {
		return nil, fmt.Errorf("host %q did not resolve to any address", host)
	}
	for _, addr := range addrs {
		if isBlockedAddr(addr) {
			return nil, &BlockedError{Reason: fmt.Sprintf("%s resolves to a private address (%s) — this server will not scan internal networks", host, addr.Unmap())}
		}
	}
	return u, nil
}

// Get fetches a URL capped at MaxHTMLBytes.
func (f *Fetcher) Get(ctx context.Context, raw string) (*Document, error) {
	return f.GetLimited(ctx, raw, f.cfg.MaxHTMLBytes)
}

// GetLimited fetches a URL capped at limit bytes. Non-2xx responses are
// returned (not an error) so callers can skip a missing sitemap or bundle while
// treating a failing entry page as fatal.
func (f *Fetcher) GetLimited(ctx context.Context, raw string, limit int64) (*Document, error) {
	if limit <= 0 {
		limit = f.cfg.MaxHTMLBytes
	}
	u, err := f.Resolve(ctx, raw)
	if err != nil {
		return nil, err
	}
	reqCtx, cancel := context.WithTimeout(ctx, f.cfg.RequestTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, fmt.Errorf("cannot build a request for %s: %w", u, err)
	}
	req.Header.Set("User-Agent", f.cfg.UserAgent)
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml,application/javascript,text/javascript,text/plain,*/*;q=0.5")

	resp, err := f.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("cannot fetch %s: %w", u, err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, fmt.Errorf("cannot read %s: %w", u, err)
	}
	truncated := int64(len(body)) > limit
	if truncated {
		body = body[:limit]
	}
	final := u.String()
	if resp.Request != nil && resp.Request.URL != nil {
		final = resp.Request.URL.String()
	}
	return &Document{
		URL:         final,
		Status:      resp.StatusCode,
		ContentType: resp.Header.Get("Content-Type"),
		Body:        body,
		Truncated:   truncated,
	}, nil
}
