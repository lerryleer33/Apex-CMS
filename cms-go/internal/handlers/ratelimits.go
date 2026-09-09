package handlers

import (
	"crypto/rand"
	"encoding/hex"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/middleware"
	"moderncms/internal/ratelimit"
	"moderncms/internal/store"
)

// ListAPIKeys mirrors GET /api/rate-limits/keys.
func (d *Deps) ListAPIKeys(c *gin.Context) {
	ratelimit.RefreshExpiredWindows(d.Store)
	d.Store.RLock()
	defer d.Store.RUnlock()
	ok(c, d.Store.APIKeys, gin.H{"meta": gin.H{"total": len(d.Store.APIKeys)}})
}

// CreateAPIKey mirrors POST /api/rate-limits/keys.
func (d *Deps) CreateAPIKey(c *gin.Context) {
	if blocked := requireAdmin(c); blocked {
		return
	}
	var body struct {
		Name               string   `json:"name"`
		Environment        string   `json:"environment"`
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
	key := store.APIKey{
		ID:                 "key_" + itoa(now.UnixMilli()) + "_" + randomHex5(),
		Name:               strings.TrimSpace(body.Name),
		KeyPrefix:          keyPrefix,
		FullKey:            fullKey,
		Environment:        env,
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

	d.Store.Lock()
	d.Store.APIKeys = append([]store.APIKey{key}, d.Store.APIKeys...)
	d.Store.Unlock()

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

	d.Store.Lock()
	defer d.Store.Unlock()
	for i := range d.Store.APIKeys {
		k := &d.Store.APIKeys[i]
		if k.ID != id {
			continue
		}
		if v, has := body["name"]; has {
			if s, ok := v.(string); ok {
				k.Name = strings.TrimSpace(s)
			}
		}
		k.RequestsPerMinute = intFrom(body["requestsPerMinute"], k.RequestsPerMinute, 1)
		k.RequestsPerHour = intFrom(body["requestsPerHour"], k.RequestsPerHour, 10)
		k.RequestsPerDay = intFrom(body["requestsPerDay"], k.RequestsPerDay, 100)
		k.BurstLimit = intFrom(body["burstLimit"], k.BurstLimit, 1)
		if v, has := body["strategy"]; has {
			if s, ok := v.(string); ok && s != "" {
				k.Strategy = s
			}
		}
		if v, has := body["actionOnBreach"]; has {
			if s, ok := v.(string); ok && s != "" {
				k.ActionOnBreach = s
			}
		}
		if v, has := body["enabled"]; has {
			if b, ok := v.(bool); ok {
				k.Enabled = b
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
					k.AllowedCollections = list
				}
			}
		}
		k.UpdatedAt = time.Now().UTC()
		ok(c, *k, nil)
		return
	}
	fail(c, http.StatusNotFound, "API Key rate limit configuration not found.")
}

// DeleteAPIKey mirrors DELETE /api/rate-limits/keys/:id.
func (d *Deps) DeleteAPIKey(c *gin.Context) {
	if blocked := requireAdmin(c); blocked {
		return
	}
	id := c.Param("id")

	d.Store.Lock()
	defer d.Store.Unlock()
	var name string
	found := false
	kept := d.Store.APIKeys[:0]
	for _, k := range d.Store.APIKeys {
		if k.ID == id {
			found = true
			name = k.Name
			continue
		}
		kept = append(kept, k)
	}
	d.Store.APIKeys = kept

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

	d.Store.Lock()
	defer d.Store.Unlock()
	for i := range d.Store.APIKeys {
		k := &d.Store.APIKeys[i]
		if k.ID != id {
			continue
		}
		now := time.Now().UTC()
		k.CurrentUsage.MinuteCount = 0
		k.CurrentUsage.HourCount = 0
		k.CurrentUsage.BreachCount = 0
		k.CurrentUsage.ResetMinuteAt = now.Add(time.Minute)
		k.CurrentUsage.ResetHourAt = now.Add(time.Hour)
		k.UpdatedAt = now
		ok(c, *k, gin.H{"message": "Quota window counters reset for '" + k.Name + "'."})
		return
	}
	fail(c, http.StatusNotFound, "API Key not found.")
}

// SimulateRateLimit mirrors POST /api/rate-limits/simulate.
func (d *Deps) SimulateRateLimit(c *gin.Context) {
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

	d.Store.RLock()
	var fullKey string
	found := false
	var snapshot store.APIKey
	for i := range d.Store.APIKeys {
		k := &d.Store.APIKeys[i]
		if k.ID == body.KeyID || k.FullKey == body.KeyID || k.KeyPrefix == body.KeyID {
			fullKey = k.FullKey
			if fullKey == "" {
				fullKey = k.ID
			}
			snapshot = *k
			found = true
			break
		}
	}
	d.Store.RUnlock()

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
		last = ratelimit.Check(d.Store, fullKey, body.Collection)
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

var _ = middleware.RoleAdmin
