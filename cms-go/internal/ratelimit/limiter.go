// Package ratelimit implements tiered per-key request throttling with
// minute/hour/day windows, backed by PostgreSQL for durability.
package ratelimit

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Result is the outcome of one rate-limit check.
type Result struct {
	Allowed     bool
	Status      int
	Error       string
	Limit       int
	Remaining   int
	Reset       time.Time
	RetryAfter  int
	KeyID       string
	KeyName     string
	WorkspaceID string
	// Role is what the key is allowed to do — the same vocabulary the per-user
	// roles use. A key never carries more than an Admin explicitly gave it, and
	// an unreadable or missing role degrades to "viewer".
	Role string
	// AllowedCollections is the key's collection scope ("*" = unrestricted).
	// The middleware needs it to confine a restricted key to collection
	// routes; without it, scope was only checked when a route happened to
	// carry a collection parameter.
	AllowedCollections []string
}

// Limiter performs atomic rate-limit checks against PostgreSQL.
type Limiter struct {
	Pool *pgxpool.Pool
}

// NewLimiter builds a Limiter over the given pool.
func NewLimiter(pool *pgxpool.Pool) *Limiter { return &Limiter{Pool: pool} }

// HashKey is how an API key is stored: only its SHA-256 digest ever reaches
// the database, so a leaked row (or a leaked list response) cannot be
// replayed as a credential. The plaintext is shown once, at creation.
func HashKey(key string) string {
	sum := sha256.Sum256([]byte(key))
	return hex.EncodeToString(sum[:])
}

// Check validates the presented key string and atomically records the
// request if allowed. Windows reset lazily when elapsed. The whole check
// runs in a single UPDATE ... RETURNING so concurrent requests are safe.
func (l *Limiter) Check(ctx context.Context, keyString, requestedCollection string) Result {
	cleanKey := strings.TrimSpace(keyString)
	if lower := strings.ToLower(cleanKey); strings.HasPrefix(lower, "bearer ") {
		cleanKey = strings.TrimSpace(cleanKey[7:])
	}
	// Only the full key authenticates. The prefix and the id are display
	// identifiers (the prefix is printed in the studio); accepting either
	// would shrink the credential to the 6 hex characters of the prefix.
	return l.check(ctx, "full_key", HashKey(cleanKey), requestedCollection)
}

// CheckByID charges a request against a key identified by its row id. It
// exists for the Admin-only quota simulator, which must not need the
// plaintext key (it is hashed at rest and shown only at creation). It is
// not reachable from request authentication.
func (l *Limiter) CheckByID(ctx context.Context, id, requestedCollection string) Result {
	return l.check(ctx, "id", id, requestedCollection)
}

// check is the shared accounting path. lookupColumn is one of the two
// literals above, never caller input.
func (l *Limiter) check(ctx context.Context, lookupColumn, lookupValue, requestedCollection string) Result {

	// Single atomic statement: refresh expired windows, count the breach
	// or the request, and return the resulting state.
	row := l.Pool.QueryRow(ctx, `
		WITH k AS (
			SELECT * FROM api_keys
			WHERE `+lookupColumn+` = $1
			LIMIT 1
		),
		refreshed AS (
			UPDATE api_keys SET
				minute_count    = CASE WHEN now() > reset_minute_at THEN 0 ELSE minute_count END,
				reset_minute_at = CASE WHEN now() > reset_minute_at THEN now() + interval '1 minute' ELSE reset_minute_at END,
				hour_count      = CASE WHEN now() > reset_hour_at THEN 0 ELSE hour_count END,
				reset_hour_at   = CASE WHEN now() > reset_hour_at THEN now() + interval '1 hour' ELSE reset_hour_at END,
				day_count       = CASE WHEN now() > reset_day_at THEN 0 ELSE day_count END,
				reset_day_at    = CASE WHEN now() > reset_day_at THEN now() + interval '1 day' ELSE reset_day_at END
			WHERE id IN (SELECT id FROM k)
			RETURNING *
		)
		SELECT r.id, r.name, r.role, r.requests_per_minute, r.requests_per_hour, r.requests_per_day,
		       r.enabled, r.allowed_collections,
		       r.minute_count, r.hour_count, r.day_count,
		       r.reset_minute_at, r.reset_hour_at, r.reset_day_at, r.breach_count, r.workspace_id
		FROM refreshed r`,
		lookupValue)

	var (
		id, name, role, workspaceID      string
		limit, limitHour, limitDay       int
		minute, hour, day, breaches      int
		enabled                          bool
		allowedCollections               []byte
		resetMinute, resetHour, resetDay time.Time
	)
	if err := row.Scan(&id, &name, &role, &limit, &limitHour, &limitDay, &enabled, &allowedCollections,
		&minute, &hour, &day, &resetMinute, &resetHour, &resetDay, &breaches, &workspaceID); err != nil {
		return Result{Allowed: false, Status: 401, Error: "Invalid API Key provided."}
	}
	role = NormalizeRole(role)

	var collections []string
	_ = jsonUnmarshal(allowedCollections, &collections)

	if !enabled {
		return Result{Allowed: false, Status: 403, Role: role, AllowedCollections: collections,
			Error: fmt.Sprintf("API Key '%s' has been disabled by an administrator.", name),
			KeyID: id, KeyName: name}
	}

	if requestedCollection != "" && !contains(collections, "*") && !contains(collections, requestedCollection) {
		return Result{Allowed: false, Status: 403, Role: role, AllowedCollections: collections,
			Error: fmt.Sprintf("API Key '%s' does not have permissions to access collection '%s'.", name, requestedCollection),
			KeyID: id, KeyName: name}
	}

	// All three windows are enforced, tightest breach first. The hour
	// and day limits were stored and displayed for a long time without
	// ever rejecting a request — a quota that only exists in the UI is
	// worse than none, because operators rely on it.
	windows := []struct {
		count, limit int
		reset        time.Time
		unit         string
	}{
		{minute, limit, resetMinute, "minute"},
		{hour, limitHour, resetHour, "hour"},
		{day, limitDay, resetDay, "day"},
	}
	for _, w := range windows {
		if w.limit > 0 && w.count >= w.limit {
			_, _ = l.Pool.Exec(ctx, `UPDATE api_keys SET breach_count = breach_count + 1 WHERE id = $1`, id)
			retry := int(time.Until(w.reset).Seconds())
			if retry < 1 {
				retry = 1
			}
			return Result{
				Allowed: false, Status: 429, Role: role, AllowedCollections: collections,
				Error: fmt.Sprintf("Rate limit threshold exceeded: Maximum %d requests/%s reached for key '%s'.", w.limit, w.unit, name),
				Limit: w.limit, Remaining: 0,
				Reset: w.reset, RetryAfter: retry,
				KeyID: id, KeyName: name,
			}
		}
	}

	// Record the request.
	newMinute := minute + 1
	_, _ = l.Pool.Exec(ctx,
		`UPDATE api_keys SET minute_count=$2, hour_count=hour_count+1, day_count=day_count+1,
		                       last_request_at=$3 WHERE id=$1`,
		id, newMinute, time.Now().UTC().Format(time.RFC3339))

	remaining := limit - newMinute
	if remaining < 0 {
		remaining = 0
	}
	return Result{Allowed: true, Status: 200, Role: role, AllowedCollections: collections, Limit: limit, Remaining: remaining, Reset: resetMinute, KeyID: id, KeyName: name, WorkspaceID: workspaceID}
}

// Resolve validates a presented key and returns its identity without counting
// the request. Check is the accounting path; Resolve exists for requests that
// are already accounted for by an outer call — an MCP tool call makes several
// API requests per session action, and charging each of them would make the
// operator's configured quota depend on how a tool is implemented.
func (l *Limiter) Resolve(ctx context.Context, keyString, requestedCollection string) Result {
	cleanKey := strings.TrimSpace(keyString)
	if lower := strings.ToLower(cleanKey); strings.HasPrefix(lower, "bearer ") {
		cleanKey = strings.TrimSpace(cleanKey[7:])
	}

	var (
		id, name, role, workspaceID string
		enabled                     bool
		allowedCollections          []byte
		limit, minute, hour, day    int
	)
	err := l.Pool.QueryRow(ctx, `
		SELECT id, name, role, enabled, allowed_collections,
		       requests_per_minute, minute_count, hour_count, day_count, workspace_id
		FROM api_keys
		WHERE full_key = $1
		LIMIT 1`, HashKey(cleanKey)).
		Scan(&id, &name, &role, &enabled, &allowedCollections, &limit, &minute, &hour, &day, &workspaceID)
	if err != nil {
		return Result{Allowed: false, Status: 401, Error: "Invalid API Key provided."}
	}
	role = NormalizeRole(role)

	var collections []string
	_ = jsonUnmarshal(allowedCollections, &collections)

	if !enabled {
		return Result{Allowed: false, Status: 403, Role: role, AllowedCollections: collections,
			Error: fmt.Sprintf("API Key '%s' has been disabled by an administrator.", name),
			KeyID: id, KeyName: name}
	}
	if requestedCollection != "" && !contains(collections, "*") && !contains(collections, requestedCollection) {
		return Result{Allowed: false, Status: 403, Role: role, AllowedCollections: collections,
			Error: fmt.Sprintf("API Key '%s' does not have permissions to access collection '%s'.", name, requestedCollection),
			KeyID: id, KeyName: name}
	}
	// Limit 0 tells callers there is no counter to report for this request.
	return Result{Allowed: true, Status: 200, Role: role, AllowedCollections: collections, KeyID: id, KeyName: name, WorkspaceID: workspaceID}
}

// RoleViewer is the role an API key carries unless an Admin grants more.
const RoleViewer = "viewer"

// NormalizeRole maps a stored role onto the three the CMS understands. An
// unknown or empty value is a Viewer: a key that was written by hand, or by a
// future version that added a role, must not gain write access by accident.
func NormalizeRole(role string) string {
	switch strings.ToLower(strings.TrimSpace(role)) {
	case "admin":
		return "admin"
	case "editor":
		return "editor"
	default:
		return RoleViewer
	}
}

// RefreshExpiredWindows eagerly zeroes counters whose windows elapsed; used
// by GET /keys so the UI sees fresh numbers even without traffic. Scoped to
// one workspace: listing keys must not write to every tenant's rows.
func (l *Limiter) RefreshExpiredWindows(ctx context.Context, workspaceID string) {
	_, _ = l.Pool.Exec(ctx, `
		UPDATE api_keys SET
			minute_count    = CASE WHEN now() > reset_minute_at THEN 0 ELSE minute_count END,
			reset_minute_at = CASE WHEN now() > reset_minute_at THEN now() + interval '1 minute' ELSE reset_minute_at END,
			hour_count      = CASE WHEN now() > reset_hour_at THEN 0 ELSE hour_count END,
			reset_hour_at   = CASE WHEN now() > reset_hour_at THEN now() + interval '1 hour' ELSE reset_hour_at END,
			day_count       = CASE WHEN now() > reset_day_at THEN 0 ELSE day_count END,
			reset_day_at    = CASE WHEN now() > reset_day_at THEN now() + interval '1 day' ELSE reset_day_at END
		WHERE workspace_id = $1`, workspaceID)
}

func contains(list []string, v string) bool {
	for _, item := range list {
		if item == v {
			return true
		}
	}
	return false
}
