// Package ratelimit implements tiered per-key request throttling with
// minute/hour/day windows, mirroring the previous Express behavior.
package ratelimit

import (
	"fmt"
	"strings"
	"time"

	"moderncms/internal/store"
)

// Result is the outcome of one rate-limit check.
type Result struct {
	Allowed    bool
	Status     int
	Error      string
	Limit      int
	Remaining  int
	Reset      time.Time
	RetryAfter int
	Key        *store.APIKey
}

// Check validates the presented key string against the store and records
// the request if allowed. Windows reset lazily when elapsed.
func Check(s *store.Store, keyString string, requestedCollection string) Result {
	cleanKey := strings.TrimSpace(keyString)
	if lower := strings.ToLower(cleanKey); strings.HasPrefix(lower, "bearer ") {
		cleanKey = strings.TrimSpace(cleanKey[7:])
	}

	s.Lock()
	defer s.Unlock()

	var key *store.APIKey
	for i := range s.APIKeys {
		k := &s.APIKeys[i]
		if k.FullKey == cleanKey || k.KeyPrefix == cleanKey || k.ID == cleanKey {
			key = k
			break
		}
	}
	if key == nil {
		return Result{Allowed: false, Status: 401, Error: "Invalid API Key provided."}
	}
	if !key.Enabled {
		return Result{Allowed: false, Status: 403, Error: fmt.Sprintf("API Key '%s' has been disabled by an administrator.", key.Name)}
	}

	// Collection scope
	if requestedCollection != "" && !contains(key.AllowedCollections, "*") && !contains(key.AllowedCollections, requestedCollection) {
		return Result{Allowed: false, Status: 403, Error: fmt.Sprintf("API Key '%s' does not have permissions to access collection '%s'.", key.Name, requestedCollection)}
	}

	now := time.Now()
	u := &key.CurrentUsage
	if now.After(u.ResetMinuteAt) {
		u.MinuteCount = 0
		u.ResetMinuteAt = now.Add(time.Minute)
	}
	if now.After(u.ResetHourAt) {
		u.HourCount = 0
		u.ResetHourAt = now.Add(time.Hour)
	}
	if now.After(u.ResetDayAt) {
		u.DayCount = 0
		u.ResetDayAt = now.Add(24 * time.Hour)
	}

	if u.MinuteCount >= key.RequestsPerMinute {
		u.BreachCount++
		retry := int(time.Until(u.ResetMinuteAt).Seconds())
		if retry < 1 {
			retry = 1
		}
		return Result{
			Allowed: false, Status: 429,
			Error:      fmt.Sprintf("Rate limit threshold exceeded: Maximum %d requests/minute reached for key '%s'.", key.RequestsPerMinute, key.Name),
			Limit:      key.RequestsPerMinute, Remaining: 0,
			Reset: u.ResetMinuteAt, RetryAfter: retry, Key: key,
		}
	}

	u.MinuteCount++
	u.HourCount++
	u.DayCount++
	u.LastRequestAt = now.UTC().Format(time.RFC3339)

	remaining := key.RequestsPerMinute - u.MinuteCount
	if remaining < 0 {
		remaining = 0
	}
	return Result{Allowed: true, Status: 200, Limit: key.RequestsPerMinute, Remaining: remaining, Reset: u.ResetMinuteAt, Key: key}
}

// RefreshExpiredWindows zeroes counters whose windows elapsed; used by GET /keys.
func RefreshExpiredWindows(s *store.Store) {
	s.Lock()
	defer s.Unlock()
	now := time.Now()
	for i := range s.APIKeys {
		u := &s.APIKeys[i].CurrentUsage
		if now.After(u.ResetMinuteAt) {
			u.MinuteCount = 0
			u.ResetMinuteAt = now.Add(time.Minute)
		}
		if now.After(u.ResetHourAt) {
			u.HourCount = 0
			u.ResetHourAt = now.Add(time.Hour)
		}
		if now.After(u.ResetDayAt) {
			u.DayCount = 0
			u.ResetDayAt = now.Add(24 * time.Hour)
		}
	}
}

func contains(list []string, v string) bool {
	for _, item := range list {
		if item == v {
			return true
		}
	}
	return false
}
