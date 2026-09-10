package store

import (
	"context"
	"encoding/json"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Queries wraps a pgx pool with CMS-specific data access.
type Queries struct {
	Pool *pgxpool.Pool
}

// NewQueries builds a Queries facade over the pool.
func NewQueries(pool *pgxpool.Pool) *Queries { return &Queries{Pool: pool} }

// ---------- Collections ----------

func (q *Queries) ListCollections(ctx context.Context) ([]CollectionSchema, error) {
	rows, err := q.Pool.Query(ctx,
		`SELECT id, name, slug, description, icon, fields, created_at, updated_at FROM collections ORDER BY created_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []CollectionSchema
	for rows.Next() {
		var c CollectionSchema
		var fields []byte
		if err := rows.Scan(&c.ID, &c.Name, &c.Slug, &c.Description, &c.Icon, &fields, &c.CreatedAt, &c.UpdatedAt); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(fields, &c.Fields); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (q *Queries) GetCollectionBySlugOrID(ctx context.Context, key string) (*CollectionSchema, error) {
	var c CollectionSchema
	var fields []byte
	err := q.Pool.QueryRow(ctx,
		`SELECT id, name, slug, description, icon, fields, created_at, updated_at
		 FROM collections WHERE id = $1 OR slug = $1`, key).
		Scan(&c.ID, &c.Name, &c.Slug, &c.Description, &c.Icon, &fields, &c.CreatedAt, &c.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(fields, &c.Fields); err != nil {
		return nil, err
	}
	return &c, nil
}

func (q *Queries) InsertCollection(ctx context.Context, c CollectionSchema) error {
	fields, err := json.Marshal(c.Fields)
	if err != nil {
		return err
	}
	_, err = q.Pool.Exec(ctx,
		`INSERT INTO collections (id, name, slug, description, icon, fields, created_at, updated_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
		c.ID, c.Name, c.Slug, c.Description, c.Icon, fields, c.CreatedAt, c.UpdatedAt)
	return err
}

// UpsertCollection overwrites all mutable columns for an existing collection.
func (q *Queries) UpsertCollection(ctx context.Context, c CollectionSchema) error {
	fields, err := json.Marshal(c.Fields)
	if err != nil {
		return err
	}
	_, err = q.Pool.Exec(ctx,
		`UPDATE collections SET name=$2, slug=$3, description=$4, icon=$5, fields=$6, updated_at=$7 WHERE id=$1`,
		c.ID, c.Name, c.Slug, c.Description, c.Icon, fields, c.UpdatedAt)
	return err
}

// DeleteCollection removes a collection; content cascades via FK.
func (q *Queries) DeleteCollection(ctx context.Context, id string) error {
	_, err := q.Pool.Exec(ctx, `DELETE FROM collections WHERE id=$1`, id)
	return err
}

// ---------- Content items ----------

func (q *Queries) ListContentByCollection(ctx context.Context, collection string) ([]ContentItem, error) {
	rows, err := q.Pool.Query(ctx,
		`SELECT id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at
		 FROM content_items WHERE collection_slug = $1`, collection)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanContentItems(rows)
}

func (q *Queries) ListAllContent(ctx context.Context) ([]ContentItem, error) {
	rows, err := q.Pool.Query(ctx,
		`SELECT id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at
		 FROM content_items`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanContentItems(rows)
}

func (q *Queries) GetContent(ctx context.Context, collection, idOrSlug string) (*ContentItem, error) {
	var it ContentItem
	var data, seo []byte
	err := q.Pool.QueryRow(ctx,
		`SELECT id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at
		 FROM content_items WHERE collection_slug = $1 AND (id = $2 OR slug = $2)`,
		collection, idOrSlug).
		Scan(&it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo, &it.CreatedAt, &it.UpdatedAt, &it.PublishedAt)
	if err != nil {
		return nil, err
	}
	if err := unmarshalItem(&it, data, seo); err != nil {
		return nil, err
	}
	return &it, nil
}

func (q *Queries) GetContentByID(ctx context.Context, id string) (*ContentItem, error) {
	var it ContentItem
	var data, seo []byte
	err := q.Pool.QueryRow(ctx,
		`SELECT id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at
		 FROM content_items WHERE id = $1`, id).
		Scan(&it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo, &it.CreatedAt, &it.UpdatedAt, &it.PublishedAt)
	if err != nil {
		return nil, err
	}
	if err := unmarshalItem(&it, data, seo); err != nil {
		return nil, err
	}
	return &it, nil
}

func (q *Queries) InsertContent(ctx context.Context, it ContentItem) error {
	data, err := json.Marshal(it.Data)
	if err != nil {
		return err
	}
	seo, err := json.Marshal(it.SEO)
	if err != nil {
		return err
	}
	_, err = q.Pool.Exec(ctx,
		`INSERT INTO content_items (id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
		it.ID, it.CollectionSlug, it.Status, it.Slug, data, seo, it.CreatedAt, it.UpdatedAt, it.PublishedAt)
	return err
}

// UpdateContent deep-merges data/seo JSONB in the database and updates scalars.
func (q *Queries) UpdateContent(ctx context.Context, id string, status, slug *string, dataPatch, seoPatch []byte, publishedAt *time.Time) (*ContentItem, error) {
	var it ContentItem
	var data, seo []byte
	err := q.Pool.QueryRow(ctx,
		`UPDATE content_items SET
		   status       = COALESCE($2, status),
		   slug         = COALESCE($3, slug),
		   data         = CASE WHEN $4::jsonb IS NULL THEN data ELSE data || $4::jsonb END,
		   seo          = CASE WHEN $5::jsonb IS NULL THEN seo  ELSE seo  || $5::jsonb END,
		   published_at = COALESCE($6, published_at),
		   updated_at   = now()
		 WHERE id = $1
		 RETURNING id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at`,
		id, status, slug, dataPatch, seoPatch, publishedAt).
		Scan(&it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo, &it.CreatedAt, &it.UpdatedAt, &it.PublishedAt)
	if err != nil {
		return nil, err
	}
	if err := unmarshalItem(&it, data, seo); err != nil {
		return nil, err
	}
	return &it, nil
}

func (q *Queries) DeleteContent(ctx context.Context, id string) (*ContentItem, error) {
	var it ContentItem
	var data, seo []byte
	err := q.Pool.QueryRow(ctx,
		`DELETE FROM content_items WHERE id = $1
		 RETURNING id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at`,
		id).
		Scan(&it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo, &it.CreatedAt, &it.UpdatedAt, &it.PublishedAt)
	if err != nil {
		return nil, err
	}
	if err := unmarshalItem(&it, data, seo); err != nil {
		return nil, err
	}
	return &it, nil
}

// ---------- Webhooks ----------

func (q *Queries) GetWebhook(ctx context.Context, id string) (*WebhookSubscription, error) {
	var w WebhookSubscription
	var events, cols []byte
	err := q.Pool.QueryRow(ctx,
		`SELECT id, name, url, events, collections, secret, enabled, created_at, updated_at,
		        last_delivery_status, last_delivery_status_code, last_delivery_at
		 FROM webhooks WHERE id=$1`, id).
		Scan(&w.ID, &w.Name, &w.URL, &events, &cols, &w.Secret, &w.Enabled,
			&w.CreatedAt, &w.UpdatedAt, &w.LastDeliveryStatus, &w.LastDeliveryStatusCode, &w.LastDeliveryAt)
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(events, &w.Events); err != nil {
		return nil, err
	}
	if err := json.Unmarshal(cols, &w.Collections); err != nil {
		return nil, err
	}
	return &w, nil
}

func (q *Queries) InsertWebhook(ctx context.Context, w WebhookSubscription) error {
	events, err := json.Marshal(w.Events)
	if err != nil {
		return err
	}
	cols, err := json.Marshal(w.Collections)
	if err != nil {
		return err
	}
	_, err = q.Pool.Exec(ctx,
		`INSERT INTO webhooks (id, name, url, events, collections, secret, enabled, created_at, updated_at, last_delivery_status)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
		w.ID, w.Name, w.URL, events, cols, w.Secret, w.Enabled, w.CreatedAt, w.UpdatedAt, w.LastDeliveryStatus)
	return err
}

// UpdateWebhook merges the patch JSON onto the stored row.
func (q *Queries) UpdateWebhook(ctx context.Context, id string, patch map[string]interface{}) (*WebhookSubscription, error) {
	cur, err := q.GetWebhook(ctx, id)
	if err != nil {
		return nil, err
	}
	patchRaw, err := json.Marshal(patch)
	if err != nil {
		return nil, err
	}
	merged, err := mergeJSON(jsonMarshalMust(*cur), patchRaw)
	if err != nil {
		return nil, err
	}
	var updated WebhookSubscription
	if err := json.Unmarshal(merged, &updated); err != nil {
		return nil, err
	}
	updated.ID = cur.ID
	updated.CreatedAt = cur.CreatedAt
	updated.UpdatedAt = time.Now().UTC()
	events, _ := json.Marshal(updated.Events)
	cols, _ := json.Marshal(updated.Collections)
	_, err = q.Pool.Exec(ctx,
		`UPDATE webhooks SET name=$2, url=$3, events=$4, collections=$5, secret=$6, enabled=$7, updated_at=$8 WHERE id=$1`,
		id, updated.Name, updated.URL, events, cols, updated.Secret, updated.Enabled, updated.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return &updated, nil
}

func (q *Queries) DeleteWebhook(ctx context.Context, id string) (bool, error) {
	tag, err := q.Pool.Exec(ctx, `DELETE FROM webhooks WHERE id=$1`, id)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

func (q *Queries) ListDeliveries(ctx context.Context, limit int) ([]WebhookDeliveryLog, error) {
	rows, err := q.Pool.Query(ctx,
		`SELECT id, webhook_id, webhook_name, event, url, collection, status, status_code, duration_ms,
		        payload, response_body, error, signature, timestamp
		 FROM webhook_deliveries ORDER BY timestamp DESC LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []WebhookDeliveryLog
	for rows.Next() {
		var l WebhookDeliveryLog
		var payload []byte
		if err := rows.Scan(&l.ID, &l.WebhookID, &l.WebhookName, &l.Event, &l.URL, &l.Collection, &l.Status,
			&l.StatusCode, &l.DurationMs, &payload, &l.ResponseBody, &l.Error, &l.Signature, &l.Timestamp); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(payload, &l.Payload); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

func (q *Queries) ClearDeliveries(ctx context.Context) error {
	_, err := q.Pool.Exec(ctx, `DELETE FROM webhook_deliveries`)
	return err
}

type WebhookRow struct {
	WebhookSubscription
}

func (q *Queries) ListWebhooks(ctx context.Context) ([]WebhookSubscription, error) {
	rows, err := q.Pool.Query(ctx,
		`SELECT id, name, url, events, collections, secret, enabled, created_at, updated_at,
		        last_delivery_status, last_delivery_status_code, last_delivery_at
		 FROM webhooks ORDER BY created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []WebhookSubscription
	for rows.Next() {
		var w WebhookSubscription
		var events, cols []byte
		if err := rows.Scan(&w.ID, &w.Name, &w.URL, &events, &cols, &w.Secret, &w.Enabled,
			&w.CreatedAt, &w.UpdatedAt, &w.LastDeliveryStatus, &w.LastDeliveryStatusCode, &w.LastDeliveryAt); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(events, &w.Events); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(cols, &w.Collections); err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

func (q *Queries) UpdateWebhookDeliveryStatus(ctx context.Context, id string, status string, code int, at string) error {
	_, err := q.Pool.Exec(ctx,
		`UPDATE webhooks SET last_delivery_status=$2, last_delivery_status_code=$3, last_delivery_at=$4 WHERE id=$1`,
		id, status, code, at)
	return err
}

func (q *Queries) InsertDelivery(ctx context.Context, log WebhookDeliveryLog) error {
	payload, err := json.Marshal(log.Payload)
	if err != nil {
		return err
	}
	_, err = q.Pool.Exec(ctx,
		`INSERT INTO webhook_deliveries (id, webhook_id, webhook_name, event, url, collection, status,
		                                 status_code, duration_ms, payload, response_body, error, signature, timestamp)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
		log.ID, log.WebhookID, log.WebhookName, log.Event, log.URL, log.Collection, log.Status,
		log.StatusCode, log.DurationMs, payload, log.ResponseBody, log.Error, log.Signature, log.Timestamp)
	return err
}

// ---------- Media ----------

func (q *Queries) ListMedia(ctx context.Context) ([]MediaAsset, error) {
	rows, err := q.Pool.Query(ctx,
		`SELECT id, filename, title, alt_text, caption, url, thumbnail_url, mime_type,
		        size, width, height, aspect_ratio, format, folder, tags,
		        is_webp_converted, uploaded_at, uploaded_by, used_in_count
		 FROM media_assets ORDER BY uploaded_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []MediaAsset
	for rows.Next() {
		var a MediaAsset
		var tags []byte
		if err := rows.Scan(&a.ID, &a.Filename, &a.Title, &a.AltText, &a.Caption, &a.URL, &a.ThumbnailURL, &a.MimeType,
			&a.Size, &a.Width, &a.Height, &a.AspectRatio, &a.Format, &a.Folder, &tags,
			&a.IsWebPConverted, &a.UploadedAt, &a.UploadedBy, &a.UsedInCount); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(tags, &a.Tags); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (q *Queries) InsertMedia(ctx context.Context, a MediaAsset) error {
	tags, err := json.Marshal(a.Tags)
	if err != nil {
		return err
	}
	_, err = q.Pool.Exec(ctx,
		`INSERT INTO media_assets (id, filename, title, alt_text, caption, url, thumbnail_url, mime_type,
		                           size, width, height, aspect_ratio, format, folder, tags,
		                           is_webp_converted, uploaded_at, uploaded_by, used_in_count)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
		a.ID, a.Filename, a.Title, a.AltText, a.Caption, a.URL, a.ThumbnailURL, a.MimeType,
		a.Size, a.Width, a.Height, a.AspectRatio, a.Format, a.Folder, tags,
		a.IsWebPConverted, a.UploadedAt, a.UploadedBy, a.UsedInCount)
	return err
}

func (q *Queries) GetMedia(ctx context.Context, id string) (*MediaAsset, error) {
	var a MediaAsset
	var tags []byte
	err := q.Pool.QueryRow(ctx,
		`SELECT id, filename, title, alt_text, caption, url, thumbnail_url, mime_type,
		        size, width, height, aspect_ratio, format, folder, tags,
		        is_webp_converted, uploaded_at, uploaded_by, used_in_count
		 FROM media_assets WHERE id=$1`, id).
		Scan(&a.ID, &a.Filename, &a.Title, &a.AltText, &a.Caption, &a.URL, &a.ThumbnailURL, &a.MimeType,
			&a.Size, &a.Width, &a.Height, &a.AspectRatio, &a.Format, &a.Folder, &tags,
			&a.IsWebPConverted, &a.UploadedAt, &a.UploadedBy, &a.UsedInCount)
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(tags, &a.Tags); err != nil {
		return nil, err
	}
	return &a, nil
}

// UpdateMedia merges the patch JSON onto the stored asset row.
func (q *Queries) UpdateMedia(ctx context.Context, id string, patch map[string]interface{}) (*MediaAsset, error) {
	cur, err := q.GetMedia(ctx, id)
	if err != nil {
		return nil, err
	}
	patchRaw, err := json.Marshal(patch)
	if err != nil {
		return nil, err
	}
	merged, err := mergeJSON(jsonMarshalMust(*cur), patchRaw)
	if err != nil {
		return nil, err
	}
	var updated MediaAsset
	if err := json.Unmarshal(merged, &updated); err != nil {
		return nil, err
	}
	tags, _ := json.Marshal(updated.Tags)
	_, err = q.Pool.Exec(ctx,
		`UPDATE media_assets SET title=$2, alt_text=$3, caption=$4, folder=$5, tags=$6 WHERE id=$1`,
		id, updated.Title, updated.AltText, updated.Caption, updated.Folder, tags)
	if err != nil {
		return nil, err
	}
	return &updated, nil
}

func (q *Queries) DeleteMedia(ctx context.Context, id string) (bool, error) {
	tag, err := q.Pool.Exec(ctx, `DELETE FROM media_assets WHERE id=$1`, id)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

// UpdateMediaWebP marks an asset as WebP with new size/URL.
func (q *Queries) UpdateMediaWebP(ctx context.Context, id string, size int64, url string) (*MediaAsset, error) {
	if url != "" {
		_, err := q.Pool.Exec(ctx,
			`UPDATE media_assets SET format='webp', mime_type='image/webp',
			        filename = regexp_replace(filename, '\.[^.]+$', '') || '.webp',
			        size=$2, url=$3, thumbnail_url=$3, is_webp_converted=true WHERE id=$1`,
			id, size, url)
		if err != nil {
			return nil, err
		}
	} else {
		_, err := q.Pool.Exec(ctx,
			`UPDATE media_assets SET format='webp', mime_type='image/webp',
			        filename = regexp_replace(filename, '\.[^.]+$', '') || '.webp',
			        size=$2, is_webp_converted=true WHERE id=$1`,
			id, size)
		if err != nil {
			return nil, err
		}
	}
	return q.GetMedia(ctx, id)
}

// ---------- API keys ----------

func (q *Queries) ListAPIKeys(ctx context.Context) ([]APIKey, error) {
	rows, err := q.Pool.Query(ctx,
		`SELECT id, name, key_prefix, full_key, environment, allowed_collections,
		        requests_per_minute, requests_per_hour, requests_per_day, burst_limit,
		        strategy, action_on_breach, enabled,
		        minute_count, hour_count, day_count, last_request_at,
		        reset_minute_at, reset_hour_at, reset_day_at, breach_count,
		        created_at, updated_at
		 FROM api_keys ORDER BY created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []APIKey
	for rows.Next() {
		k, err := scanAPIKey(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *k)
	}
	return out, rows.Err()
}

func (q *Queries) InsertAPIKey(ctx context.Context, k APIKey) error {
	cols, err := json.Marshal(k.AllowedCollections)
	if err != nil {
		return err
	}
	_, err = q.Pool.Exec(ctx,
		`INSERT INTO api_keys (id, name, key_prefix, full_key, environment, allowed_collections,
		                       requests_per_minute, requests_per_hour, requests_per_day, burst_limit,
		                       strategy, action_on_breach, enabled, created_at, updated_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
		k.ID, k.Name, k.KeyPrefix, k.FullKey, k.Environment, cols,
		k.RequestsPerMinute, k.RequestsPerHour, k.RequestsPerDay, k.BurstLimit,
		k.Strategy, k.ActionOnBreach, k.Enabled, k.CreatedAt, k.UpdatedAt)
	return err
}

// InsertAPIKeyUpdate persists all mutable columns of an API key.
func (q *Queries) InsertAPIKeyUpdate(ctx context.Context, k APIKey) error {
	cols, err := json.Marshal(k.AllowedCollections)
	if err != nil {
		return err
	}
	_, err = q.Pool.Exec(ctx,
		`UPDATE api_keys SET name=$2, allowed_collections=$3, requests_per_minute=$4,
		        requests_per_hour=$5, requests_per_day=$6, burst_limit=$7, strategy=$8,
		        action_on_breach=$9, enabled=$10, updated_at=$11 WHERE id=$1`,
		k.ID, k.Name, cols, k.RequestsPerMinute, k.RequestsPerHour, k.RequestsPerDay,
		k.BurstLimit, k.Strategy, k.ActionOnBreach, k.Enabled, k.UpdatedAt)
	return err
}

func (q *Queries) DeleteAPIKey(ctx context.Context, id string) (string, bool, error) {
	var name string
	err := q.Pool.QueryRow(ctx, `DELETE FROM api_keys WHERE id=$1 RETURNING name`, id).Scan(&name)
	if err != nil {
		return "", false, err
	}
	return name, true, nil
}

func (q *Queries) ResetAPIKey(ctx context.Context, id string) (*APIKey, error) {
	_, err := q.Pool.Exec(ctx,
		`UPDATE api_keys SET minute_count=0, hour_count=0, breach_count=0,
		        reset_minute_at=now()+interval '1 minute', reset_hour_at=now()+interval '1 hour', updated_at=now()
		 WHERE id=$1`, id)
	if err != nil {
		return nil, err
	}
	return q.getAPIKey(ctx, id)
}

func (q *Queries) getAPIKey(ctx context.Context, id string) (*APIKey, error) {
	row := q.Pool.QueryRow(ctx,
		`SELECT id, name, key_prefix, full_key, environment, allowed_collections,
		        requests_per_minute, requests_per_hour, requests_per_day, burst_limit,
		        strategy, action_on_breach, enabled,
		        minute_count, hour_count, day_count, last_request_at,
		        reset_minute_at, reset_hour_at, reset_day_at, breach_count,
		        created_at, updated_at
		 FROM api_keys WHERE id=$1`, id)
	return scanAPIKey(row)
}

// mergeJSON is used by the merge-style updaters above.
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

func jsonMarshalMust(v interface{}) []byte {
	b, _ := json.Marshal(v)
	return b
}

// ---------- helpers ----------

type rowScanner interface {
	Scan(dest ...any) error
}

func scanContentItems(rows interface {
	Next() bool
	Scan(dest ...any) error
	Close()
	Err() error
}) ([]ContentItem, error) {
	var out []ContentItem
	for rows.Next() {
		var it ContentItem
		var data, seo []byte
		if err := rows.Scan(&it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo,
			&it.CreatedAt, &it.UpdatedAt, &it.PublishedAt); err != nil {
			return nil, err
		}
		if err := unmarshalItem(&it, data, seo); err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

func unmarshalItem(it *ContentItem, data, seo []byte) error {
	it.Data = map[string]json.RawMessage{}
	if err := json.Unmarshal(data, &it.Data); err != nil {
		return err
	}
	if err := json.Unmarshal(seo, &it.SEO); err != nil {
		return err
	}
	return nil
}

func scanAPIKey(row rowScanner) (*APIKey, error) {
	var k APIKey
	var cols []byte
	var fullKey *string
	err := row.Scan(&k.ID, &k.Name, &k.KeyPrefix, &fullKey, &k.Environment, &cols,
		&k.RequestsPerMinute, &k.RequestsPerHour, &k.RequestsPerDay, &k.BurstLimit,
		&k.Strategy, &k.ActionOnBreach, &k.Enabled,
		&k.CurrentUsage.MinuteCount, &k.CurrentUsage.HourCount, &k.CurrentUsage.DayCount, &k.CurrentUsage.LastRequestAt,
		&k.CurrentUsage.ResetMinuteAt, &k.CurrentUsage.ResetHourAt, &k.CurrentUsage.ResetDayAt, &k.CurrentUsage.BreachCount,
		&k.CreatedAt, &k.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if fullKey != nil {
		k.FullKey = *fullKey
	}
	if err := json.Unmarshal(cols, &k.AllowedCollections); err != nil {
		return nil, err
	}
	return &k, nil
}
