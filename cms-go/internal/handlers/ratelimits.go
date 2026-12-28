package handlers

import (
	"crypto/rand"
	"encoding/hex"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/auth"
	"moderncms/internal/ratelimit"
	"moderncms/internal/store"
)

// ListAPIKeys mirrors GET /api/rate-limits/keys. Admin-only: the list is
// credential inventory (names, roles, scopes, usage), and it used to be
// readable without any login at all. fullKey is never in it — keys are
// hashed at rest and shown once, in the create response.
func (d *Deps) ListAPIKeys(c *gin.Context) {
	if blocked := requireAdmin(c); blocked {
		return
	}
	d.Limiter.RefreshExpiredWindows(c.Request.Context(), auth.WorkspaceFromContext(c.Request.Context()))
	keys, err := d.Queries.ListAPIKeys(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if keys == nil {
		keys = []store.APIKey{}
	}
	ok(c, keys, gin.H{"meta": gin.H{"total": len(keys)}})
}

// CreateAPIKey mirrors POST /api/rate-limits/keys.
func (d *Deps) CreateAPIKey(c *gin.Context) {
	if blocked := requireAdmin(c); blocked {
		return
	}
	var body struct {
		Name               string   `json:"name"`
		Environment        string   `json:"environment"`
		Role               string   `json:"role"`
		AllowedCollections []string `json:"allowedCollections"`
		RequestsPerMinute  int      `json:"requestsPerMinute"`
		RequestsPerHour    int      `json:"requestsPerHour"`
		RequestsPerDay     int      `json:"requestsPerDay"`
		BurstLimit         int      `json:"burstLimit"`
		Strategy           string   `json:"strategy"`
		ActionOnBreach     string   `json:"actionOnBreach"`
		Enabled            *bool    `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(body.Name) == "" {
		fail(c, http.StatusBadRequest, "API Key name is required.")
		return
	}

	env := body.Environment
	if env == "" {
		env = "production"
	}
	prefix := "cms_test_"
	if env == "production" {
		prefix = "cms_live_"
	}
	randBytes := make([]byte, 12)
	_, _ = rand.Read(randBytes)
	randomHex := hex.EncodeToString(randBytes)
	fullKey := prefix + randomHex
	keyPrefix := prefix + randomHex[:6]

	enabled := true
	if body.Enabled != nil {
		enabled = *body.Enabled
	}

	now := time.Now().UTC()
	// A role that was asked for but is not one of the three is rejected, for the
	// same reason UpdateAPIKey rejects it: silently issuing a read-only key when
	// an operator asked for a writer costs an afternoon of debugging.
	role := ratelimit.RoleViewer
	if strings.TrimSpace(body.Role) != "" {
		role = normalizeKeyRole(body.Role)
		if role == "" {
			fail(c, http.StatusBadRequest, "role must be viewer, editor or admin")
			return
		}
	}

	key := store.APIKey{
		ID:                 "key_" + itoa(now.UnixMilli()) + "_" + randomHex5(),
		Name:               strings.TrimSpace(body.Name),
		KeyPrefix:          keyPrefix,
		FullKey:            fullKey,
		Environment:        env,
		Role:               role,
		AllowedCollections: defaultStar(body.AllowedCollections),
		RequestsPerMinute:  clampMin(body.RequestsPerMinute, 1, 60),
		RequestsPerHour:    clampMin(body.RequestsPerHour, 10, 1500),
		RequestsPerDay:     clampMin(body.RequestsPerDay, 100, 25000),
		BurstLimit:         clampMin(body.BurstLimit, 1, 15),
		Strategy:           orDefault(body.Strategy, "sliding_window"),
		ActionOnBreach:     orDefault(body.ActionOnBreach, "reject_429"),
		Enabled:            enabled,
		CurrentUsage: store.UsageWindow{
			ResetMinuteAt: now.Add(time.Minute),
			ResetHourAt:   now.Add(time.Hour),
			ResetDayAt:    now.Add(24 * time.Hour),
		},
		CreatedAt: now,
		UpdatedAt: now,
	}

	if err := d.Queries.InsertAPIKey(c.Request.Context(), key); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}

	c.JSON(http.StatusCreated, gin.H{"success": true, "data": key})
}

// UpdateAPIKey mirrors PUT /api/rate-limits/keys/:id.
func (d *Deps) UpdateAPIKey(c *gin.Context) {
	if blocked := requireAdmin(c); blocked {
		return
	}
	id := c.Param("id")
	var body map[string]interface{}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}

	// Load current key, apply the patch, persist.
	ctx := c.Request.Context()
	keys, err := d.Queries.ListAPIKeys(ctx)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	var cur *store.APIKey
	for i := range keys {
		if keys[i].ID == id {
			cur = &keys[i]
			break
		}
	}
	if cur == nil {
		fail(c, http.StatusNotFound, "API Key rate limit configuration not found.")
		return
	}

	if v, has := body["name"]; has {
		if s, ok := v.(string); ok {
			cur.Name = strings.TrimSpace(s)
		}
	}
	// A role change is how an operator gives a key write access — or takes it
	// away. An unrecognised value is rejected rather than silently ignored,
	// because "I set it to write and it stayed read-only" is the failure mode
	// that costs an hour.
	if v, has := body["role"]; has {
		role := normalizeKeyRole(v)
		if role == "" {
			fail(c, http.StatusBadRequest, "role must be viewer, editor or admin")
			return
		}
		cur.Role = role
	}
	cur.RequestsPerMinute = intFrom(body["requestsPerMinute"], cur.RequestsPerMinute, 1)
	cur.RequestsPerHour = intFrom(body["requestsPerHour"], cur.RequestsPerHour, 10)
	cur.RequestsPerDay = intFrom(body["requestsPerDay"], cur.RequestsPerDay, 100)
	cur.BurstLimit = intFrom(body["burstLimit"], cur.BurstLimit, 1)
	if v, has := body["strategy"]; has {
		if s, ok := v.(string); ok && s != "" {
			cur.Strategy = s
		}
	}
	if v, has := body["actionOnBreach"]; has {
		if s, ok := v.(string); ok && s != "" {
			cur.ActionOnBreach = s
		}
	}
	if v, has := body["enabled"]; has {
		if b, ok := v.(bool); ok {
			cur.Enabled = b
		}
	}
	if v, has := body["allowedCollections"]; has {
		if arr, ok := v.([]interface{}); ok && len(arr) > 0 {
			list := make([]string, 0, len(arr))
			for _, e := range arr {
				if s, ok := e.(string); ok {
					list = append(list, s)
				}
			}
			if len(list) > 0 {
				cur.AllowedCollections = list
			}
		}
	}
	cur.UpdatedAt = time.Now().UTC()
	if err := d.Queries.InsertAPIKeyUpdate(ctx, *cur); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	ok(c, cur, nil)
}

// DeleteAPIKey mirrors DELETE /api/rate-limits/keys/:id.
func (d *Deps) DeleteAPIKey(c *gin.Context) {
	if blocked := requireAdmin(c); blocked {
		return
	}
	id := c.Param("id")

	name, found, err := d.Queries.DeleteAPIKey(c.Request.Context(), id)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if !found {
		fail(c, http.StatusNotFound, "API Key not found.")
		return
	}
	ok(c, nil, gin.H{"message": "API Key '" + name + "' and its rate limit threshold removed."})
}

// ResetAPIKey mirrors POST /api/rate-limits/keys/:id/reset.
func (d *Deps) ResetAPIKey(c *gin.Context) {
	if blocked := requireAdmin(c); blocked {
		return
	}
	id := c.Param("id")

	k, err := d.Queries.ResetAPIKey(c.Request.Context(), id)
	if err != nil {
		fail(c, http.StatusNotFound, "API Key not found.")
		return
	}
	ok(c, k, gin.H{"message": "Quota window counters reset for '" + k.Name + "'."})
}

// SimulateRateLimit mirrors POST /api/rate-limits/simulate. Admin-only: it
// spends a key's real quota.
func (d *Deps) SimulateRateLimit(c *gin.Context) {
	if blocked := requireAdmin(c); blocked {
		return
	}
	var body struct {
		KeyID      string `json:"keyId"`
		Count      int    `json:"count"`
		Collection string `json:"collection"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	if body.Collection == "" {
		body.Collection = "articles"
	}

	// Resolve the key by id within the caller's workspace. The plaintext
	// key is not available here (hashed at rest), so the charge goes
	// through CheckByID instead of presenting the key.
	keys, err := d.Queries.ListAPIKeys(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	found := false
	var snapshot store.APIKey
	for _, k := range keys {
		if k.ID == body.KeyID {
			snapshot = k
			found = true
			break
		}
	}
	if !found {
		fail(c, http.StatusNotFound, "API Key not found for simulation.")
		return
	}

	count := body.Count
	if count < 1 {
		count = 1
	}
	if count > 50 {
		count = 50
	}

	var last ratelimit.Result
	for i := 0; i < count; i++ {
		last = d.Limiter.CheckByID(c.Request.Context(), snapshot.ID, body.Collection)
		if !last.Allowed {
			break
		}
	}

	headers := gin.H{
		"X-RateLimit-Limit":     last.Limit,
		"X-RateLimit-Remaining": last.Remaining,
	}
	if !last.Reset.IsZero() {
		headers["X-RateLimit-Reset"] = last.Reset.UTC().Format(time.RFC3339Nano)
	}
	if last.RetryAfter > 0 {
		headers["Retry-After"] = strconv.Itoa(last.RetryAfter)
	}

	c.JSON(last.Status, gin.H{
		"success":    last.Allowed,
		"statusCode": last.Status,
		"headers":    headers,
		"error":      last.Error,
		"retryAfter": last.RetryAfter,
		"key":        snapshot,
	})
}

// normalizeKeyRole maps a requested role onto the three the CMS understands, or
// returns "" when the value is not one of them.
func normalizeKeyRole(v interface{}) string {
	s, ok := v.(string)
	if !ok {
		return ""
	}
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "admin":
		return "admin"
	case "editor":
		return "editor"
	case "viewer":
		return "viewer"
	}
	return ""
}

func defaultStar(list []string) []string {
	if len(list) == 0 {
		return []string{"*"}
	}
	return list
}

func clampMin(v, min, def int) int {
	if v == 0 {
		v = def
	}
	if v < min {
		return min
	}
	return v
}

func orDefault(s, def string) string {
	if s == "" {
		return def
	}
	return s
}

func intFrom(v interface{}, cur, min int) int {
	if v == nil {
		return cur
	}
	n, ok := v.(float64)
	if !ok {
		return cur
	}
	i := int(n)
	if i < min {
		return min
	}
	return i
}
