// Package store — PostgreSQL persistence layer.
//
// The pgstore implements the same data surface the handlers need, backed by
// Postgres via pgx/v5. The schema is created on first run and seed data is
// inserted only when tables are empty.
package store

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"log"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5/pgxpool"

	"moderncms/internal/auth"
	"moderncms/internal/placeholder"
)

//go:embed schema.sql
var schemaSQL string

//go:embed seed/collections.json
var seedCollectionsJSON []byte

//go:embed seed/content_items.json
var seedContentItemsJSON []byte

//go:embed seed/media_assets.json
var seedMediaAssetsJSON []byte

//go:embed seed/rate_limits.json
var seedRateLimitsJSON []byte

// PGConfig holds database connection settings, overridable via env vars.
type PGConfig struct {
	Host     string
	Port     string
	User     string
	Password string
	Database string
}

// DefaultPGConfig returns the local development defaults.
func DefaultPGConfig() PGConfig {
	return PGConfig{
		Host:     envOr("PGHOST", "localhost"),
		Port:     envOr("PGPORT", "5432"),
		User:     envOr("PGUSER", "cms"),
		Password: envOr("PGPASSWORD", "cms_dev_password"),
		Database: envOr("PGDATABASE", "cms"),
	}
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func (c PGConfig) URL() string {
	return fmt.Sprintf("postgres://%s:%s@%s:%s/%s?sslmode=disable",
		c.User, c.Password, c.Host, c.Port, c.Database)
}

// ConnectionString resolves the DSN to connect with. A full DATABASE_URL wins
// when present (Dokploy, Railway, Fly, Heroku… inject one for managed
// databases); otherwise the individual PG* parts are assembled.
func (c PGConfig) ConnectionString() string {
	if url := strings.TrimSpace(os.Getenv("DATABASE_URL")); url != "" {
		return url
	}
	return c.URL()
}

// DSNHost reports the host of a DSN, for log lines that must never include a
// password.
func DSNHost(dsn string) string {
	u, err := url.Parse(strings.TrimSpace(dsn))
	if err != nil {
		return ""
	}
	return u.Hostname()
}

// ValidateConnectionString refuses a DSN that still contains a template
// placeholder.
//
// The deploy example ships DATABASE_URL with placeholders so the shape is
// obvious; an operator who pastes it unchanged gets a database that can never
// resolve, and the failure surfaces as a DNS error from inside pgx — "lookup
// THE_DB_HOST on 127.0.0.11:53: server misbehaving" tells nobody that the
// solution is one variable away. Failing here instead, with the fix in the
// message, turns a mystery outage into an instruction.
func ValidateConnectionString(dsn string) error {
	trimmed := strings.TrimSpace(dsn)
	if trimmed == "" {
		return nil
	}

	host := DSNHost(trimmed)
	found := placeholder.Substrings(trimmed)
	if len(found) == 0 && placeholder.AngleBracketHost(host) {
		found = []string{"<host>"}
	}
	if len(found) == 0 {
		return nil
	}

	// Every placeholder is named: a DSN pasted from the example carries two, and
	// an operator who fixes only the first would hit the next one next boot.
	quoted := make([]string, len(found))
	for i, f := range found {
		quoted[i] = strconv.Quote(f)
	}

	return fmt.Errorf(
		"DATABASE_URL still contains the template placeholder %s, so it can never resolve.\n"+
			"    Either unset DATABASE_URL to use the bundled db service, or set it to a real DSN, e.g.\n"+
			"    DATABASE_URL=\"postgres://cms:YOUR_PASSWORD@db:5432/cms?sslmode=disable\"  (service name inside the same Compose stack: db)",
		strings.Join(quoted, " and "))
}

// Connect opens a pgx pool and ensures the schema + seed data exist.
func Connect(ctx context.Context, cfg PGConfig) (*pgxpool.Pool, error) {
	dsn := cfg.ConnectionString()
	if err := ValidateConnectionString(dsn); err != nil {
		return nil, err
	}
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		return nil, fmt.Errorf("pgxpool.New: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		return nil, fmt.Errorf("ping: %w", err)
	}

	// Idempotent schema bootstrap.
	if _, err := pool.Exec(ctx, schemaSQL); err != nil {
		return nil, fmt.Errorf("apply schema: %w", err)
	}
	if err := seedIfEmpty(ctx, pool); err != nil {
		return nil, fmt.Errorf("seed: %w", err)
	}
	return pool, nil
}

// DemoSeedingEnabled reports whether the built-in demo personas will be created
// on boot. Clients use it to hide demo-only affordances (persona switching,
// pre-filled demo credentials) on deployments that do not have those accounts.
func DemoSeedingEnabled() bool { return demoSeedingEnabled() }

// demoSeedingEnabled reports whether the built-in demo personas should be
// seeded. Enabled by default for local development; set SEED_DEMO_USERS=0
// (or false/no/off) on any publicly reachable deployment.
func demoSeedingEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("SEED_DEMO_USERS"))) {
	case "0", "false", "no", "off":
		return false
	}
	return true
}

// BootstrapAdminFromEnv resolves ADMIN_EMAIL/ADMIN_PASSWORD and reports whether
// they may be used to seed the first Admin. A placeholder is refused rather than
// fatal: booting safely without an owner account beats refusing to boot at all,
// because the operator can still register (the first account on an empty
// database is promoted to Admin).
func BootstrapAdminFromEnv() (email, password, why string) {
	email = strings.ToLower(strings.TrimSpace(os.Getenv("ADMIN_EMAIL")))
	password = os.Getenv("ADMIN_PASSWORD")

	if placeholder.Is(email) {
		return "", "", fmt.Sprintf("ADMIN_EMAIL is still the documented placeholder %q", email)
	}
	if placeholder.Is(password) {
		return "", "", fmt.Sprintf("ADMIN_PASSWORD is still the documented placeholder %q", password)
	}
	return email, password, ""
}

// seedBootstrapAdmin creates the first Admin account from ADMIN_EMAIL and
// ADMIN_PASSWORD. An existing user with that email is left untouched (password
// changes go through /api/auth/password), so the env vars stay declarative and
// never silently reset a live credential.
func seedBootstrapAdmin(ctx context.Context, pool *pgxpool.Pool) error {
	// A documented placeholder is a skip, not an error: the boot-time
	// configuration check (internal/configcheck) reports it as a warning, so the
	// reason is not repeated here.
	email, password, why := BootstrapAdminFromEnv()
	if why != "" || email == "" || password == "" {
		return nil
	}
	if len(password) < auth.MinPasswordLength {
		return fmt.Errorf("ADMIN_PASSWORD must be at least %d characters", auth.MinPasswordLength)
	}
	hash, err := auth.HashPassword(password)
	if err != nil {
		return err
	}
	// An existing account keeps its own password: ADMIN_PASSWORD seeds the
	// first Admin, it does not rotate a live credential. Operators expect the
	// opposite often enough that the log has to say so out loud.
	var exists bool
	if err := pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE email = $1)`, email).Scan(&exists); err == nil && exists {
		log.Printf("[bootstrap] ADMIN_EMAIL=%s already exists — ADMIN_PASSWORD is ignored for existing accounts. To recover access use POST /api/auth/forgot-password (the link is written to this log) or, while signed in, PUT /api/auth/password.", email)
		return nil
	}

	name := envOr("ADMIN_NAME", "Site Admin")
	id := "user_admin_" + strings.NewReplacer("@", "_", ".", "_").Replace(email)
	_, err = pool.Exec(ctx,
		`INSERT INTO users (id, name, email, password_hash, role, avatar, title, created_at, updated_at)
		 VALUES ($1,$2,$3,$4,'Admin',$5,'Administrator',now(),now()) ON CONFLICT (email) DO NOTHING`,
		id, name, email, hash, InitialsOf(name, "SA"))
	if err != nil {
		return fmt.Errorf("bootstrap admin: %w", err)
	}
	return nil
}

// InitialsOf mengambil maksimal dua inisial huruf kapital berbasis rune UTF-8.
func InitialsOf(name, fallback string) string {
	var runes []rune
	for _, field := range strings.Fields(name) {
		r, _ := utf8.DecodeRuneInString(field)
		if r != utf8.RuneError {
			runes = append(runes, unicode.ToUpper(r))
			if len(runes) == 2 {
				break
			}
		}
	}
	if len(runes) == 0 {
		return fallback
	}
	return string(runes)
}

// seedIfEmpty inserts seed rows only when their tables are still empty,
// so user data is never overwritten across restarts.
func seedIfEmpty(ctx context.Context, pool *pgxpool.Pool) error {
	var n int

	// Demo personas: ensured on every boot (idempotent) so local login
	// credentials always work, even on existing databases. Disable in
	// production with SEED_DEMO_USERS=0 — otherwise a publicly reachable
	// deployment ships a known Admin password.
	if demoSeedingEnabled() {
		demoPassword := envOr("DEMO_PASSWORD", "demo1234")
		demoUsers := []User{
			{ID: "user_admin_alex", Name: "Alex Rivera", Email: "alex.rivera@cms-studio.io",
				Role: "Admin", Avatar: "AR", Title: "Lead Systems Architect"},
			{ID: "user_editor_elena", Name: "Elena Rostova", Email: "elena.rostova@cms-studio.io",
				Role: "Editor", Avatar: "ER", Title: "Senior Content Strategist"},
			{ID: "user_viewer_marcus", Name: "Marcus Chen", Email: "marcus.chen@cms-studio.io",
				Role: "Viewer", Avatar: "MC", Title: "Auditor & Stakeholder"},
		}
		for _, u := range demoUsers {
			hash, err := auth.HashPassword(demoPassword)
			if err != nil {
				return err
			}
			u.PasswordHash = hash
			_, _ = pool.Exec(ctx,
				`INSERT INTO users (id, name, email, password_hash, role, avatar, title, created_at, updated_at)
				 VALUES ($1,$2,$3,$4,$5,$6,$7,now(),now()) ON CONFLICT (email) DO NOTHING`,
				u.ID, u.Name, u.Email, u.PasswordHash, u.Role, u.Avatar, u.Title)
		}
	}

	// Bootstrap admin: created from ADMIN_EMAIL/ADMIN_PASSWORD when both are
	// set, so a fresh production database has a real owner account instead of
	// a demo persona.
	if err := seedBootstrapAdmin(ctx, pool); err != nil {
		return err
	}

	if err := pool.QueryRow(ctx, `SELECT count(*) FROM collections`).Scan(&n); err != nil {
		return err
	}
	if n == 0 {
		var collections []CollectionSchema
		if err := json.Unmarshal(seedCollectionsJSON, &collections); err != nil {
			return err
		}
		for _, c := range collections {
			fields, _ := json.Marshal(c.Fields)
			_, err := pool.Exec(ctx,
				`INSERT INTO collections (id, name, slug, description, icon, fields, created_at, updated_at)
				 VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (slug) DO NOTHING`,
				c.ID, c.Name, c.Slug, c.Description, c.Icon, fields, c.CreatedAt, c.UpdatedAt)
			if err != nil {
				return err
			}
		}
	}

	if err := pool.QueryRow(ctx, `SELECT count(*) FROM content_items`).Scan(&n); err != nil {
		return err
	}
	if n == 0 {
		var items []ContentItem
		if err := json.Unmarshal(seedContentItemsJSON, &items); err != nil {
			return err
		}
		for _, it := range items {
			data, _ := json.Marshal(it.Data)
			seo, _ := json.Marshal(it.SEO)
			_, err := pool.Exec(ctx,
				`INSERT INTO content_items (id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at)
				 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (id) DO NOTHING`,
				it.ID, it.CollectionSlug, it.Status, it.Slug, data, seo, it.CreatedAt, it.UpdatedAt, it.PublishedAt)
			if err != nil {
				return err
			}
		}
	}

	if err := pool.QueryRow(ctx, `SELECT count(*) FROM media_assets`).Scan(&n); err != nil {
		return err
	}
	if n == 0 {
		var assets []MediaAsset
		if err := json.Unmarshal(seedMediaAssetsJSON, &assets); err != nil {
			return err
		}
		for _, a := range assets {
			tags, _ := json.Marshal(a.Tags)
			_, err := pool.Exec(ctx,
				`INSERT INTO media_assets (id, filename, title, alt_text, caption, url, thumbnail_url, mime_type,
				                           size, width, height, aspect_ratio, format, folder, tags,
				                           is_webp_converted, uploaded_at, uploaded_by, used_in_count)
				 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
				 ON CONFLICT (id) DO NOTHING`,
				a.ID, a.Filename, a.Title, a.AltText, a.Caption, a.URL, a.ThumbnailURL, a.MimeType,
				a.Size, a.Width, a.Height, a.AspectRatio, a.Format, a.Folder, tags,
				a.IsWebPConverted, a.UploadedAt, a.UploadedBy, a.UsedInCount)
			if err != nil {
				return err
			}
		}
	}

	if err := pool.QueryRow(ctx, `SELECT count(*) FROM api_keys`).Scan(&n); err != nil {
		return err
	}
	if n == 0 {
		var keys []APIKey
		if err := json.Unmarshal(seedRateLimitsJSON, &keys); err != nil {
			return err
		}
		for _, k := range keys {
			cols, _ := json.Marshal(k.AllowedCollections)
			_, err := pool.Exec(ctx,
				`INSERT INTO api_keys (id, name, key_prefix, full_key, environment, allowed_collections,
				                       requests_per_minute, requests_per_hour, requests_per_day, burst_limit,
				                       strategy, action_on_breach, enabled, breach_count, created_at, updated_at)
				 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
				 ON CONFLICT (id) DO NOTHING`,
				k.ID, k.Name, k.KeyPrefix, k.FullKey, k.Environment, cols,
				k.RequestsPerMinute, k.RequestsPerHour, k.RequestsPerDay, k.BurstLimit,
				k.Strategy, k.ActionOnBreach, k.Enabled, k.CurrentUsage.BreachCount, k.CreatedAt, k.UpdatedAt)
			if err != nil {
				return err
			}
		}
	}

	if err := pool.QueryRow(ctx, `SELECT count(*) FROM webhooks`).Scan(&n); err != nil {
		return err
	}
	if n == 0 {
		now := time.Now().UTC()
		defaults := []WebhookSubscription{
			{
				ID:          "wh_sample_frontend_revalidate",
				Name:        "Frontend On-Demand Revalidate (Next.js / Astro ISR)",
				URL:         "/api/webhooks/mock-receiver",
				Events:      []WebhookEvent{EventCreate, EventUpdate, EventDelete},
				Collections: []string{"*"},
				Secret:      "whsec_prod_99f471cb789b882",
				Enabled:     true,
				CreatedAt:   now, UpdatedAt: now, LastDeliveryStatus: "idle",
			},
			{
				ID:          "wh_sample_search_indexer",
				Name:        "Algolia Search Index Synchronizer",
				URL:         "https://api.search-sync.example.com/webhooks/v1/content",
				Events:      []WebhookEvent{EventCreate, EventUpdate, EventDelete},
				Collections: []string{"articles"},
				Secret:      "whsec_algolia_sync_key_4432",
				Enabled:     false,
				CreatedAt:   now, UpdatedAt: now, LastDeliveryStatus: "idle",
			},
		}
		for _, w := range defaults {
			events, _ := json.Marshal(w.Events)
			cols, _ := json.Marshal(w.Collections)
			_, err := pool.Exec(ctx,
				`INSERT INTO webhooks (id, name, url, events, collections, secret, enabled, created_at, updated_at, last_delivery_status)
				 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (id) DO NOTHING`,
				w.ID, w.Name, w.URL, events, cols, w.Secret, w.Enabled, w.CreatedAt, w.UpdatedAt, w.LastDeliveryStatus)
			if err != nil {
				return err
			}
		}
	}

	return nil
}
