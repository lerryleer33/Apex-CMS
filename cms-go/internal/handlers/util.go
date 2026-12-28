package handlers

import (
	"encoding/json"
	"net"
	"os"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"moderncms/internal/store"
)

// publicBaseURL is the origin this deployment is reachable at, used wherever a
// URL has to survive outside the request that produced it (sitemaps, and the
// password-reset link an operator reads out of the log). APP_URL wins when set;
// otherwise it is derived from the request, honouring the TLS-terminating proxy
// in front of it — behind Dokploy/Traefik `Request.TLS` is nil on our own
// connection, so `X-Forwarded-Proto` is what says the browser used https.
func publicBaseURL(c *gin.Context) string {
	if v := strings.TrimRight(strings.TrimSpace(os.Getenv("APP_URL")), "/"); v != "" {
		return v
	}
	scheme := "http"
	// X-Forwarded-Proto is only believable from a configured proxy; a
	// direct client can set it to anything. Same rule as ClientIP.
	if c.Request.TLS != nil ||
		(strings.TrimSpace(os.Getenv("TRUSTED_PROXIES")) != "" && strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https")) {
		scheme = "https"
	}
	host := c.Request.Host
	if !validHost(host) {
		// A malformed Host must not flow into emailed links or sitemaps.
		host = "localhost"
	}
	return scheme + "://" + host
}

// validHost reports whether a Host header value is a plain host[:port].
func validHost(host string) bool {
	if host == "" || strings.ContainsAny(host, " \t/\\@#?<>\"") {
		return false
	}
	h, port, err := net.SplitHostPort(host)
	if err != nil {
		h = host // no port
	} else if port == "" {
		return false
	}
	if h == "" {
		return false
	}
	if ip := net.ParseIP(strings.Trim(h, "[]")); ip != nil {
		return true
	}
	for _, r := range h {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '.' || r == '_') {
			return false
		}
	}
	return true
}

// slugify normalizes a slug from a title or a typed value: lowercase,
// [a-z0-9_] kept, everything else collapses to single dashes, trimmed.
func slugify(s string) string {
	s = strings.ToLower(s)
	var b strings.Builder
	lastDash := false
	for _, r := range s {
		valid := (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '_'
		if valid {
			b.WriteRune(r)
			lastDash = false
		} else if !lastDash {
			b.WriteByte('-')
			lastDash = true
		}
	}
	return strings.Trim(b.String(), "-")
}

func itoa(n int64) string { return strconv.FormatInt(n, 10) }

// strIn reports whether the list contains v.
func strIn(list []string, v string) bool {
	for _, s := range list {
		if s == v {
			return true
		}
	}
	return false
}

func jsonMarshalMust(v interface{}) []byte {
	b, _ := json.Marshal(v)
	return b
}

// mergeJSON shallow-merges two JSON objects (patch wins).
func mergeJSON(base, patch []byte) ([]byte, error) {
	var baseMap, patchMap map[string]interface{}
	if err := json.Unmarshal(base, &baseMap); err != nil {
		return nil, err
	}
	if err := json.Unmarshal(patch, &patchMap); err != nil {
		return nil, err
	}
	for k, v := range patchMap {
		baseMap[k] = v
	}
	return json.Marshal(baseMap)
}

// rawFieldText extracts a display string from a dynamic JSON field value.
// Numbers/booleans stringify; arrays/objects/null yield "".
func rawFieldText(raw json.RawMessage) string {
	if len(raw) == 0 {
		return ""
	}
	var v interface{}
	if err := json.Unmarshal(raw, &v); err != nil {
		return ""
	}
	switch t := v.(type) {
	case string:
		return t
	case float64:
		if t == float64(int64(t)) {
			return strconv.FormatInt(int64(t), 10)
		}
		return strconv.FormatFloat(t, 'f', -1, 64)
	case bool:
		return strconv.FormatBool(t)
	default:
		return ""
	}
}

// fieldProjection builds the field-filtered output for ?fields= queries.
func fieldProjection(item store.ContentItem, fields []string) map[string]interface{} {
	out := map[string]interface{}{
		"id":     item.ID,
		"status": item.Status,
		"slug":   item.Slug,
	}
	for _, f := range fields {
		switch f {
		case "seo":
			out["seo"] = item.SEO
		case "createdAt":
			out["createdAt"] = item.CreatedAt
		case "publishedAt":
			out["publishedAt"] = item.PublishedAt
		case "updatedAt":
			out["updatedAt"] = item.UpdatedAt
		default:
			if raw, exists := item.Data[f]; exists {
				var v interface{}
				if err := json.Unmarshal(raw, &v); err == nil {
					out[f] = v
				}
			}
		}
	}
	return out
}
