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
	"os"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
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

// Connect opens a pgx pool and ensures the schema + seed data exist.
func Connect(ctx context.Context, cfg PGConfig) (*pgxpool.Pool, error) {
	pool, err := pgxpool.New(ctx, cfg.URL())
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

// seedIfEmpty inserts seed rows only when their tables are still empty,
// so user data is never overwritten across restarts.
func seedIfEmpty(ctx context.Context, pool *pgxpool.Pool) error {
	var n int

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
				ID: "wh_sample_frontend_revalidate",
				Name: "Frontend On-Demand Revalidate (Next.js / Astro ISR)",
				URL: "/api/webhooks/mock-receiver",
				Events: []WebhookEvent{EventCreate, EventUpdate, EventDelete},
				Collections: []string{"*"},
				Secret: "whsec_prod_99f471cb789b882",
				Enabled: true,
				CreatedAt: now, UpdatedAt: now, LastDeliveryStatus: "idle",
			},
			{
				ID: "wh_sample_search_indexer",
				Name: "Algolia Search Index Synchronizer",
				URL: "https://api.search-sync.example.com/webhooks/v1/content",
				Events: []WebhookEvent{EventCreate, EventUpdate, EventDelete},
				Collections: []string{"articles"},
				Secret: "whsec_algolia_sync_key_4432",
				Enabled: false,
				CreatedAt: now, UpdatedAt: now, LastDeliveryStatus: "idle",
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
