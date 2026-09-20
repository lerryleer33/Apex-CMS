package handlers

import (
	"encoding/json"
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
	if c.Request.TLS != nil || strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https") {
		scheme = "https"
	}
	return scheme + "://" + c.Request.Host
}

// slugify normalizes a collection slug: lowercase, [^a-z0-9_-] -> '-'.
func slugify(s string) string {
	s = strings.ToLower(s)
	var b strings.Builder
	for _, r := range s {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '_', r == '-':
			b.WriteRune(r)
		default:
			b.WriteByte('-')
		}
	}
	return b.String()
}

// contentSlugify normalizes an item slug from a title.
func contentSlugify(s string) string {
	s = strings.ToLower(s)
	var b strings.Builder
	lastDash := false
	for _, r := range s {
		valid := (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9')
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
