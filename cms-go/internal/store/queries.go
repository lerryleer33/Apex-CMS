package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"moderncms/internal/auth"
	"moderncms/internal/ratelimit"
)

// Queries wraps a pgx pool with CMS-specific data access.
type Queries struct {
	Pool *pgxpool.Pool
}

// NewQueries builds a Queries facade over the pool.
func NewQueries(pool *pgxpool.Pool) *Queries { return &Queries{Pool: pool} }

// ---------- Collections ----------

func (q *Queries) ListCollections(ctx context.Context) ([]CollectionSchema, error) {
	ws := auth.WorkspaceFromContext(ctx)
	rows, err := q.Pool.Query(ctx,
		`SELECT id, name, slug, description, icon, fields, require_approval, created_at, updated_at FROM collections WHERE workspace_id = $1 ORDER BY created_at`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []CollectionSchema
	for rows.Next() {
		var c CollectionSchema
		var fields []byte
		if err := rows.Scan(&c.ID, &c.Name, &c.Slug, &c.Description, &c.Icon, &fields, &c.RequireApproval, &c.CreatedAt, &c.UpdatedAt); err != nil {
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
	ws := auth.WorkspaceFromContext(ctx)
	var c CollectionSchema
	var fields []byte
	err := q.Pool.QueryRow(ctx,
		`SELECT id, name, slug, description, icon, fields, require_approval, created_at, updated_at
		 FROM collections WHERE workspace_id = $1 AND (id = $2 OR slug = $2)`, ws, key).
		Scan(&c.ID, &c.Name, &c.Slug, &c.Description, &c.Icon, &fields, &c.RequireApproval, &c.CreatedAt, &c.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(fields, &c.Fields); err != nil {
		return nil, err
	}
	return &c, nil
}

func (q *Queries) InsertCollection(ctx context.Context, c CollectionSchema) error {
	ws := auth.WorkspaceFromContext(ctx)
	fields, err := json.Marshal(c.Fields)
	if err != nil {
		return err
	}
	_, err = q.Pool.Exec(ctx,
		`INSERT INTO collections (id, workspace_id, name, slug, description, icon, fields, require_approval, created_at, updated_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
		c.ID, ws, c.Name, c.Slug, c.Description, c.Icon, fields, c.RequireApproval, c.CreatedAt, c.UpdatedAt)
	return err
}

// UpsertCollection overwrites all mutable columns for an existing collection.
// UpsertCollection updates a collection. When the slug changes, every
// content item moves with it in the same transaction: items reference
// their collection by slug, so renaming only the collection row used to
// orphan the whole collection's content.
func (q *Queries) UpsertCollection(ctx context.Context, c CollectionSchema, oldSlug string) error {
	ws := auth.WorkspaceFromContext(ctx)
	fields, err := json.Marshal(c.Fields)
	if err != nil {
		return err
	}
	tx, err := q.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx,
		`UPDATE collections SET name=$3, slug=$4, description=$5, icon=$6, fields=$7, require_approval=$8, updated_at=$9 WHERE workspace_id=$1 AND id=$2`,
		ws, c.ID, c.Name, c.Slug, c.Description, c.Icon, fields, c.RequireApproval, c.UpdatedAt); err != nil {
		return err
	}
	if oldSlug != "" && oldSlug != c.Slug {
		if _, err := tx.Exec(ctx,
			`UPDATE content_items SET collection_slug=$3 WHERE workspace_id=$1 AND collection_slug=$2`,
			ws, oldSlug, c.Slug); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

// DeleteCollection menghapus koleksi dan seluruh kontennya pada workspace aktif.
func (q *Queries) DeleteCollection(ctx context.Context, id string) error {
	ws := auth.WorkspaceFromContext(ctx)
	tx, err := q.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var slug string
	if err := tx.QueryRow(ctx, `DELETE FROM collections WHERE workspace_id=$1 AND id=$2 RETURNING slug`, ws, id).Scan(&slug); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM content_items WHERE workspace_id=$1 AND collection_slug=$2`, ws, slug); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// ---------- Content items ----------

// ListContentPage returns one page of a collection plus the total match
// count, with filtering, search, sorting, and the page window all in SQL.
// The handler used to load the whole collection into memory and slice it,
// so a large collection cost its full size on every list request — and
// limit was uncapped, so one request could ask for all of it anyway.
func (q *Queries) ListContentPage(ctx context.Context, collection, status, search, sortField string, sortDesc bool, limit, offset int) ([]ContentItem, int, error) {
	ws := auth.WorkspaceFromContext(ctx)
	where := `workspace_id = $1 AND collection_slug = $2 AND deleted_at IS NULL`
	args := []interface{}{ws, collection}
	if status != "" {
		args = append(args, status)
		where += fmt.Sprintf(` AND status = $%d`, len(args))
	}
	if search != "" {
		args = append(args, "%"+search+"%")
		where += fmt.Sprintf(` AND (data->>'title' ILIKE $%d OR data->>'name' ILIKE $%d
			OR data->>'excerpt' ILIKE $%d OR data->>'summary' ILIKE $%d
			OR slug ILIKE $%d OR seo->>'focusKeyword' ILIKE $%d)`,
			len(args), len(args), len(args), len(args), len(args), len(args))
	}
	var total int
	if err := q.Pool.QueryRow(ctx, `SELECT count(*) FROM content_items WHERE `+where, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	order := "created_at DESC"
	switch sortField {
	case "createdAt", "updatedAt":
		col := "created_at"
		if sortField == "updatedAt" {
			col = "updated_at"
		}
		order = col + " ASC"
		if sortDesc {
			order = col + " DESC"
		}
	case "status", "slug":
		order = sortField + " ASC"
		if sortDesc {
			order = sortField + " DESC"
		}
	case "":
		// default above
	default:
		// A data field: sort by its text form. The field name is bound as
		// a parameter, never interpolated.
		args = append(args, sortField)
		order = fmt.Sprintf(`data->>$%d ASC NULLS LAST`, len(args))
		if sortDesc {
			order = fmt.Sprintf(`data->>$%d DESC NULLS LAST`, len(args))
		}
	}
	args = append(args, limit, offset)
	rows, err := q.Pool.Query(ctx,
		`SELECT id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at, publish_at, deleted_at, deleted_by, review_status, reviewed_by, reviewed_at, translations
		 FROM content_items WHERE `+where+` ORDER BY `+order+fmt.Sprintf(` LIMIT $%d OFFSET $%d`, len(args)-1, len(args)),
		args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	items, err := scanContentItems(rows)
	return items, total, err
}

// WorkspaceExists reports whether a workspace id belongs to anyone: a
// registered tenant's user row or any collection. The public sitemap
// uses it so ?workspace=typo answers 404 instead of an empty sitemap
// that looks like a site with no pages.
func (q *Queries) WorkspaceExists(ctx context.Context, id string) (bool, error) {
	var exists bool
	err := q.Pool.QueryRow(ctx,
		`SELECT EXISTS(SELECT 1 FROM users WHERE workspace_id=$1)
		     OR EXISTS(SELECT 1 FROM collections WHERE workspace_id=$1)`, id).Scan(&exists)
	return exists, err
}

func (q *Queries) ListAllContent(ctx context.Context) ([]ContentItem, error) {
	ws := auth.WorkspaceFromContext(ctx)
	rows, err := q.Pool.Query(ctx,
		`SELECT id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at, publish_at, deleted_at, deleted_by, review_status, reviewed_by, reviewed_at, translations
		 FROM content_items WHERE workspace_id = $1 AND deleted_at IS NULL`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanContentItems(rows)
}

// GetContentBySlug matches the slug column only, unlike GetContent whose
// id-or-slug match is for API convenience. Backup import needs the exact
// row it would overwrite.
func (q *Queries) GetContentBySlug(ctx context.Context, collection, slug string) (*ContentItem, error) {
	ws := auth.WorkspaceFromContext(ctx)
	var it ContentItem
	var data, seo []byte
	err := q.Pool.QueryRow(ctx,
		`SELECT id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at, publish_at, deleted_at, deleted_by, review_status, reviewed_by, reviewed_at, translations
		 FROM content_items WHERE workspace_id = $1 AND collection_slug = $2 AND slug = $3 AND deleted_at IS NULL`,
		ws, collection, slug).
		Scan(&it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo, &it.CreatedAt, &it.UpdatedAt, &it.PublishedAt, &it.PublishAt, &it.DeletedAt, &it.DeletedBy, &it.ReviewStatus, &it.ReviewedBy, &it.ReviewedAt, &it.Translations)
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal(data, &it.Data)
	_ = json.Unmarshal(seo, &it.SEO)
	return &it, nil
}

func (q *Queries) GetContent(ctx context.Context, collection, idOrSlug string) (*ContentItem, error) {
	ws := auth.WorkspaceFromContext(ctx)
	var it ContentItem
	var data, seo []byte
	err := q.Pool.QueryRow(ctx,
		`SELECT id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at, publish_at, deleted_at, deleted_by, review_status, reviewed_by, reviewed_at, translations
		 FROM content_items WHERE workspace_id = $1 AND collection_slug = $2 AND (id = $3 OR slug = $3) AND deleted_at IS NULL`,
		ws, collection, idOrSlug).
		Scan(&it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo, &it.CreatedAt, &it.UpdatedAt, &it.PublishedAt, &it.PublishAt, &it.DeletedAt, &it.DeletedBy, &it.ReviewStatus, &it.ReviewedBy, &it.ReviewedAt, &it.Translations)
	if err != nil {
		return nil, err
	}
	if err := unmarshalItem(&it, data, seo); err != nil {
		return nil, err
	}
	return &it, nil
}

func (q *Queries) GetContentByID(ctx context.Context, id string) (*ContentItem, error) {
	ws := auth.WorkspaceFromContext(ctx)
	var it ContentItem
	var data, seo []byte
	err := q.Pool.QueryRow(ctx,
		`SELECT id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at, publish_at, deleted_at, deleted_by, review_status, reviewed_by, reviewed_at, translations
		 FROM content_items WHERE workspace_id = $1 AND id = $2 AND deleted_at IS NULL`, ws, id).
		Scan(&it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo, &it.CreatedAt, &it.UpdatedAt, &it.PublishedAt, &it.PublishAt, &it.DeletedAt, &it.DeletedBy, &it.ReviewStatus, &it.ReviewedBy, &it.ReviewedAt, &it.Translations)
	if err != nil {
		return nil, err
	}
	if err := unmarshalItem(&it, data, seo); err != nil {
		return nil, err
	}
	return &it, nil
}

func (q *Queries) InsertContent(ctx context.Context, it ContentItem) error {
	ws := auth.WorkspaceFromContext(ctx)
	data, err := json.Marshal(it.Data)
	if err != nil {
		return err
	}
	seo, err := json.Marshal(it.SEO)
	if err != nil {
		return err
	}
	_, err = q.Pool.Exec(ctx,
		`INSERT INTO content_items (id, workspace_id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at, publish_at, translations)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
		it.ID, ws, it.CollectionSlug, it.Status, it.Slug, data, seo, it.CreatedAt, it.UpdatedAt, it.PublishedAt, it.PublishAt, translationsJSON(it))
	return err
}

// UpdateContent deep-merges data/seo JSONB in the database and updates scalars.
// publishAt is written verbatim (never COALESCE): callers pass the resolved
// value — current one when untouched, nil to clear a schedule.
func (q *Queries) UpdateContent(ctx context.Context, id string, status, slug *string, dataPatch, seoPatch []byte, publishedAt, publishAt *time.Time) (*ContentItem, error) {
	ws := auth.WorkspaceFromContext(ctx)
	var it ContentItem
	var data, seo []byte
	err := q.Pool.QueryRow(ctx,
		`UPDATE content_items SET
		   status       = COALESCE($2, status),
		   slug         = COALESCE($3, slug),
		   data         = CASE WHEN $4::jsonb IS NULL THEN data ELSE data || $4::jsonb END,
		   seo          = CASE WHEN $5::jsonb IS NULL THEN seo  ELSE seo  || $5::jsonb END,
		   published_at = COALESCE($6, published_at),
		   publish_at   = $7,
		   updated_at   = now()
		 WHERE workspace_id = $8 AND id = $1 AND deleted_at IS NULL
		 RETURNING id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at, publish_at, deleted_at, deleted_by, review_status, reviewed_by, reviewed_at, translations`,
		id, status, slug, dataPatch, seoPatch, publishedAt, publishAt, ws).
		Scan(&it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo, &it.CreatedAt, &it.UpdatedAt, &it.PublishedAt, &it.PublishAt, &it.DeletedAt, &it.DeletedBy, &it.ReviewStatus, &it.ReviewedBy, &it.ReviewedAt, &it.Translations)
	if err != nil {
		return nil, err
	}
	if err := unmarshalItem(&it, data, seo); err != nil {
		return nil, err
	}
	return &it, nil
}

func (q *Queries) DeleteContent(ctx context.Context, id string) (*ContentItem, error) {
	ws := auth.WorkspaceFromContext(ctx)
	var it ContentItem
	var data, seo []byte
	err := q.Pool.QueryRow(ctx,
		`DELETE FROM content_items WHERE workspace_id = $1 AND id = $2
		 RETURNING id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at, publish_at, deleted_at, deleted_by, review_status, reviewed_by, reviewed_at, translations`,
		ws, id).
		Scan(&it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo, &it.CreatedAt, &it.UpdatedAt, &it.PublishedAt, &it.PublishAt, &it.DeletedAt, &it.DeletedBy, &it.ReviewStatus, &it.ReviewedBy, &it.ReviewedAt, &it.Translations)
	if err != nil {
		return nil, err
	}
	if err := unmarshalItem(&it, data, seo); err != nil {
		return nil, err
	}
	return &it, nil
}

// DueScheduledContent returns draft items whose publish_at has passed.
func (q *Queries) DueScheduledContent(ctx context.Context, now time.Time) ([]ContentItem, error) {
	rows, err := q.Pool.Query(ctx,
		`SELECT workspace_id, id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at, publish_at, deleted_at, deleted_by, review_status, reviewed_by, reviewed_at, translations
		 FROM content_items
		 WHERE status = 'draft' AND publish_at IS NOT NULL AND publish_at <= $1 AND deleted_at IS NULL`, now)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ContentItem
	for rows.Next() {
		var it ContentItem
		var data, seo []byte
		if err := rows.Scan(&it.WorkspaceID, &it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo,
			&it.CreatedAt, &it.UpdatedAt, &it.PublishedAt, &it.PublishAt, &it.DeletedAt, &it.DeletedBy, &it.ReviewStatus, &it.ReviewedBy, &it.ReviewedAt, &it.Translations); err != nil {
			return nil, err
		}
		if err := unmarshalItem(&it, data, seo); err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

// PublishIfDue atomively promotes a still-draft item whose publish_at has
// passed. Returns nil when the item was already published, rescheduled, or
// deleted in the meantime — making the scheduler idempotent under races.
func (q *Queries) PublishIfDue(ctx context.Context, id string, now time.Time) (*ContentItem, error) {
	var it ContentItem
	var data, seo []byte
	err := q.Pool.QueryRow(ctx,
		`UPDATE content_items SET
		   status       = 'published',
		   published_at = now(),
		   publish_at   = NULL,
		   updated_at   = now()
		 WHERE id = $1 AND status = 'draft' AND publish_at IS NOT NULL AND publish_at <= $2 AND deleted_at IS NULL AND review_status <> 'pending'
		 RETURNING workspace_id, id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at, publish_at, deleted_at, deleted_by, review_status, reviewed_by, reviewed_at, translations`,
		id, now).
		Scan(&it.WorkspaceID, &it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo, &it.CreatedAt, &it.UpdatedAt, &it.PublishedAt, &it.PublishAt, &it.DeletedAt, &it.DeletedBy, &it.ReviewStatus, &it.ReviewedBy, &it.ReviewedAt, &it.Translations)
	if err != nil {
		if err == pgx.ErrNoRows {
			return nil, nil
		}
		return nil, err
	}
	if err := unmarshalItem(&it, data, seo); err != nil {
		return nil, err
	}
	return &it, nil
}

// PruneRevisions keeps only the newest keepN revisions per item and returns
// how many rows were removed. Versions are NOT renumbered — version numbers
// are stable identifiers, and gaps are expected after pruning.
func (q *Queries) PruneRevisions(ctx context.Context, keepN int) (int64, error) {
	tag, err := q.Pool.Exec(ctx, `
		DELETE FROM content_revisions
		WHERE id IN (
			SELECT id FROM (
				SELECT id, ROW_NUMBER() OVER (PARTITION BY item_id ORDER BY version DESC) AS rn
				FROM content_revisions
			) ranked
			WHERE rn > $1
		)`, keepN)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

// ---------- Content revisions ----------

// InsertRevision stores an immutable snapshot with the next version number.
func (q *Queries) InsertRevision(ctx context.Context, itemID, slug, status, editedBy string, data, seo []byte) error {
	ws := auth.WorkspaceFromContext(ctx)
	_, err := q.Pool.Exec(ctx, `
		INSERT INTO content_revisions (id, workspace_id, item_id, version, data, seo, slug, status, edited_by, created_at)
		SELECT 'rev_' || $1::text || '_' || (COALESCE(MAX(version), 0) + 1),
		       $7, $1, COALESCE(MAX(version), 0) + 1, $2, $3, $4, $5, $6, now()
		FROM content_revisions WHERE item_id = $1`,
		itemID, data, seo, slug, status, editedBy, ws)
	return err
}

// ListRevisions returns an item's revisions, newest first.
func (q *Queries) ListRevisions(ctx context.Context, itemID string, limit int) ([]ContentRevision, error) {
	rows, err := q.Pool.Query(ctx, `
		SELECT id, item_id, version, data, seo, slug, status, edited_by, created_at
		FROM content_revisions WHERE item_id = $1 ORDER BY version DESC LIMIT $2`,
		itemID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []ContentRevision
	for rows.Next() {
		var r ContentRevision
		var data, seo []byte
		if err := rows.Scan(&r.ID, &r.ItemID, &r.Version, &data, &seo, &r.Slug, &r.Status, &r.EditedBy, &r.CreatedAt); err != nil {
			return nil, err
		}
		r.Data = map[string]json.RawMessage{}
		if err := json.Unmarshal(data, &r.Data); err != nil {
			return nil, err
		}
		r.SEO = json.RawMessage(seo)
		out = append(out, r)
	}
	return out, rows.Err()
}

// GetRevision returns one revision of an item.
func (q *Queries) GetRevision(ctx context.Context, itemID, revisionID string) (*ContentRevision, error) {
	var r ContentRevision
	var data, seo []byte
	err := q.Pool.QueryRow(ctx, `
		SELECT id, item_id, version, data, seo, slug, status, edited_by, created_at
		FROM content_revisions WHERE item_id = $1 AND id = $2`,
		itemID, revisionID).
		Scan(&r.ID, &r.ItemID, &r.Version, &data, &seo, &r.Slug, &r.Status, &r.EditedBy, &r.CreatedAt)
	if err != nil {
		return nil, err
	}
	r.Data = map[string]json.RawMessage{}
	if err := json.Unmarshal(data, &r.Data); err != nil {
		return nil, err
	}
	r.SEO = json.RawMessage(seo)
	return &r, nil
}

// ---------- Webhooks ----------

func (q *Queries) GetWebhook(ctx context.Context, id string) (*WebhookSubscription, error) {
	ws := auth.WorkspaceFromContext(ctx)
	var w WebhookSubscription
	var events, cols []byte
	err := q.Pool.QueryRow(ctx,
		`SELECT id, name, url, events, collections, secret, enabled, created_at, updated_at,
		        last_delivery_status, last_delivery_status_code, last_delivery_at
		 FROM webhooks WHERE workspace_id=$1 AND id=$2`, ws, id).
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
	ws := auth.WorkspaceFromContext(ctx)
	events, err := json.Marshal(w.Events)
	if err != nil {
		return err
	}
	cols, err := json.Marshal(w.Collections)
	if err != nil {
		return err
	}
	_, err = q.Pool.Exec(ctx,
		`INSERT INTO webhooks (id, workspace_id, name, url, events, collections, secret, enabled, created_at, updated_at, last_delivery_status)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
		w.ID, ws, w.Name, w.URL, events, cols, w.Secret, w.Enabled, w.CreatedAt, w.UpdatedAt, w.LastDeliveryStatus)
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
	ws := auth.WorkspaceFromContext(ctx)
	_, err = q.Pool.Exec(ctx,
		`UPDATE webhooks SET name=$3, url=$4, events=$5, collections=$6, secret=$7, enabled=$8, updated_at=$9 WHERE workspace_id=$1 AND id=$2`,
		ws, id, updated.Name, updated.URL, events, cols, updated.Secret, updated.Enabled, updated.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return &updated, nil
}

func (q *Queries) DeleteWebhook(ctx context.Context, id string) (bool, error) {
	ws := auth.WorkspaceFromContext(ctx)
	tag, err := q.Pool.Exec(ctx, `DELETE FROM webhooks WHERE workspace_id=$1 AND id=$2`, ws, id)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

func (q *Queries) ListDeliveries(ctx context.Context, limit int) ([]WebhookDeliveryLog, error) {
	ws := auth.WorkspaceFromContext(ctx)
	rows, err := q.Pool.Query(ctx,
		`SELECT id, webhook_id, webhook_name, event, url, collection, status, status_code, duration_ms,
		        payload, response_body, error, signature, timestamp, attempts, next_attempt_at
		 FROM webhook_deliveries WHERE workspace_id=$1 ORDER BY timestamp DESC LIMIT $2`, ws, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []WebhookDeliveryLog
	for rows.Next() {
		var l WebhookDeliveryLog
		var payload []byte
		if err := rows.Scan(&l.ID, &l.WebhookID, &l.WebhookName, &l.Event, &l.URL, &l.Collection, &l.Status,
			&l.StatusCode, &l.DurationMs, &payload, &l.ResponseBody, &l.Error, &l.Signature, &l.Timestamp,
			&l.Attempts, &l.NextAttemptAt); err != nil {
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
	ws := auth.WorkspaceFromContext(ctx)
	_, err := q.Pool.Exec(ctx, `DELETE FROM webhook_deliveries WHERE workspace_id=$1`, ws)
	return err
}

type WebhookRow struct {
	WebhookSubscription
}

func (q *Queries) ListWebhooks(ctx context.Context) ([]WebhookSubscription, error) {
	ws := auth.WorkspaceFromContext(ctx)
	rows, err := q.Pool.Query(ctx,
		`SELECT id, name, url, events, collections, secret, enabled, created_at, updated_at,
		        last_delivery_status, last_delivery_status_code, last_delivery_at
		 FROM webhooks WHERE workspace_id=$1 ORDER BY created_at DESC`, ws)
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
	ws := auth.WorkspaceFromContext(ctx)
	_, err := q.Pool.Exec(ctx,
		`UPDATE webhooks SET last_delivery_status=$3, last_delivery_status_code=$4, last_delivery_at=$5 WHERE workspace_id=$1 AND id=$2`,
		ws, id, status, code, at)
	return err
}

func (q *Queries) InsertDelivery(ctx context.Context, log WebhookDeliveryLog) error {
	ws := auth.WorkspaceFromContext(ctx)
	payload, err := json.Marshal(log.Payload)
	if err != nil {
		return err
	}
	if log.Attempts < 1 {
		log.Attempts = 1
	}
	_, err = q.Pool.Exec(ctx,
		`INSERT INTO webhook_deliveries (id, workspace_id, webhook_id, webhook_name, event, url, collection, status,
		                                 status_code, duration_ms, payload, response_body, error, signature, timestamp,
		                                 attempts, next_attempt_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
		log.ID, ws, log.WebhookID, log.WebhookName, log.Event, log.URL, log.Collection, log.Status,
		log.StatusCode, log.DurationMs, payload, log.ResponseBody, log.Error, log.Signature, log.Timestamp,
		log.Attempts, log.NextAttemptAt)
	return err
}

// ClaimDueDeliveries atomically takes failed deliveries whose retry time
// has come, clearing next_attempt_at so two scheduler ticks (or two
// instances) cannot retry the same delivery twice.
func (q *Queries) ClaimDueDeliveries(ctx context.Context, limit int) ([]WebhookDeliveryLog, error) {
	rows, err := q.Pool.Query(ctx,
		`UPDATE webhook_deliveries SET next_attempt_at=NULL
		 WHERE id IN (SELECT id FROM webhook_deliveries
		              WHERE status='failed' AND next_attempt_at IS NOT NULL AND next_attempt_at<=now()
		              ORDER BY next_attempt_at LIMIT $1)
		 RETURNING id, workspace_id, webhook_id, webhook_name, event, url, collection, status,
		           status_code, duration_ms, payload, response_body, error, signature, timestamp, attempts`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []WebhookDeliveryLog{}
	for rows.Next() {
		var l WebhookDeliveryLog
		var payload []byte
		if err := rows.Scan(&l.ID, &l.WorkspaceID, &l.WebhookID, &l.WebhookName, &l.Event, &l.URL,
			&l.Collection, &l.Status, &l.StatusCode, &l.DurationMs, &payload, &l.ResponseBody,
			&l.Error, &l.Signature, &l.Timestamp, &l.Attempts); err != nil {
			return nil, err
		}
		_ = json.Unmarshal(payload, &l.Payload)
		out = append(out, l)
	}
	return out, rows.Err()
}

// UpdateDeliveryAttempt records a retry's outcome on the same row.
func (q *Queries) UpdateDeliveryAttempt(ctx context.Context, log WebhookDeliveryLog) error {
	_, err := q.Pool.Exec(ctx,
		`UPDATE webhook_deliveries
		 SET status=$2, status_code=$3, duration_ms=$4, response_body=$5, error=$6,
		     signature=$7, attempts=$8, next_attempt_at=$9, timestamp=now()
		 WHERE id=$1`,
		log.ID, log.Status, log.StatusCode, log.DurationMs, log.ResponseBody, log.Error,
		log.Signature, log.Attempts, log.NextAttemptAt)
	return err
}

// GetWebhookByID fetches one subscription in the context workspace.
func (q *Queries) GetWebhookByID(ctx context.Context, id string) (*WebhookSubscription, error) {
	hooks, err := q.ListWebhooks(ctx)
	if err != nil {
		return nil, err
	}
	for i := range hooks {
		if hooks[i].ID == id {
			return &hooks[i], nil
		}
	}
	return nil, errors.New("webhook not found")
}

// ---------- Media ----------

func (q *Queries) ListMedia(ctx context.Context) ([]MediaAsset, error) {
	ws := auth.WorkspaceFromContext(ctx)
	rows, err := q.Pool.Query(ctx,
		`SELECT id, filename, title, alt_text, caption, url, thumbnail_url, mime_type,
		        size, width, height, aspect_ratio, format, folder, tags,
		        is_webp_converted, uploaded_at, uploaded_by, used_in_count
		 FROM media_assets WHERE workspace_id=$1 ORDER BY uploaded_at DESC LIMIT 1000`, ws)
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
	ws := auth.WorkspaceFromContext(ctx)
	tags, err := json.Marshal(a.Tags)
	if err != nil {
		return err
	}
	_, err = q.Pool.Exec(ctx,
		`INSERT INTO media_assets (id, workspace_id, filename, title, alt_text, caption, url, thumbnail_url, mime_type,
		                           size, width, height, aspect_ratio, format, folder, tags,
		                           is_webp_converted, uploaded_at, uploaded_by, used_in_count)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
		a.ID, ws, a.Filename, a.Title, a.AltText, a.Caption, a.URL, a.ThumbnailURL, a.MimeType,
		a.Size, a.Width, a.Height, a.AspectRatio, a.Format, a.Folder, tags,
		a.IsWebPConverted, a.UploadedAt, a.UploadedBy, a.UsedInCount)
	return err
}

func (q *Queries) GetMedia(ctx context.Context, id string) (*MediaAsset, error) {
	ws := auth.WorkspaceFromContext(ctx)
	var a MediaAsset
	var tags []byte
	err := q.Pool.QueryRow(ctx,
		`SELECT id, filename, title, alt_text, caption, url, thumbnail_url, mime_type,
		        size, width, height, aspect_ratio, format, folder, tags,
		        is_webp_converted, uploaded_at, uploaded_by, used_in_count
		 FROM media_assets WHERE workspace_id=$1 AND id=$2`, ws, id).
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
		`UPDATE media_assets SET title=$2, alt_text=$3, caption=$4, folder=$5, tags=$6 WHERE workspace_id=$7 AND id=$1`,
		id, updated.Title, updated.AltText, updated.Caption, updated.Folder, tags, auth.WorkspaceFromContext(ctx))
	if err != nil {
		return nil, err
	}
	return &updated, nil
}

func (q *Queries) DeleteMedia(ctx context.Context, id string) (bool, error) {
	ws := auth.WorkspaceFromContext(ctx)
	tag, err := q.Pool.Exec(ctx, `DELETE FROM media_assets WHERE workspace_id=$1 AND id=$2`, ws, id)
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
			        size=$2, url=$3, thumbnail_url=$3, is_webp_converted=true WHERE workspace_id=$4 AND id=$1`,
			id, size, url, auth.WorkspaceFromContext(ctx))
		if err != nil {
			return nil, err
		}
	} else {
		_, err := q.Pool.Exec(ctx,
			`UPDATE media_assets SET format='webp', mime_type='image/webp',
			        filename = regexp_replace(filename, '\.[^.]+$', '') || '.webp',
			        size=$2, is_webp_converted=true WHERE workspace_id=$3 AND id=$1`,
			id, size, auth.WorkspaceFromContext(ctx))
		if err != nil {
			return nil, err
		}
	}
	return q.GetMedia(ctx, id)
}

// ---------- API keys ----------

func (q *Queries) ListAPIKeys(ctx context.Context) ([]APIKey, error) {
	ws := auth.WorkspaceFromContext(ctx)
	rows, err := q.Pool.Query(ctx,
		`SELECT id, name, role, key_prefix, NULL, environment, allowed_collections,
		        requests_per_minute, requests_per_hour, requests_per_day, burst_limit,
		        strategy, action_on_breach, enabled,
		        minute_count, hour_count, day_count, last_request_at,
		        reset_minute_at, reset_hour_at, reset_day_at, breach_count,
		        created_at, updated_at
		 FROM api_keys WHERE workspace_id=$1 ORDER BY created_at DESC`, ws)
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

// InsertAPIKey stores only the key's digest (see ratelimit.HashKey); the
// caller's copy keeps the plaintext so the create response can show it once.
func (q *Queries) InsertAPIKey(ctx context.Context, k APIKey) error {
	ws := auth.WorkspaceFromContext(ctx)
	cols, err := json.Marshal(k.AllowedCollections)
	if err != nil {
		return err
	}
	_, err = q.Pool.Exec(ctx,
		`INSERT INTO api_keys (id, workspace_id, name, key_prefix, full_key, environment, allowed_collections,
		                       requests_per_minute, requests_per_hour, requests_per_day, burst_limit,
		                       strategy, action_on_breach, enabled, role, created_at, updated_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
		k.ID, ws, k.Name, k.KeyPrefix, ratelimit.HashKey(k.FullKey), k.Environment, cols,
		k.RequestsPerMinute, k.RequestsPerHour, k.RequestsPerDay, k.BurstLimit,
		k.Strategy, k.ActionOnBreach, k.Enabled, k.Role, k.CreatedAt, k.UpdatedAt)
	return err
}

// InsertAPIKeyUpdate persists all mutable columns of an API key.
func (q *Queries) InsertAPIKeyUpdate(ctx context.Context, k APIKey) error {
	ws := auth.WorkspaceFromContext(ctx)
	cols, err := json.Marshal(k.AllowedCollections)
	if err != nil {
		return err
	}
	_, err = q.Pool.Exec(ctx,
		`UPDATE api_keys SET name=$3, allowed_collections=$4, requests_per_minute=$5,
		        requests_per_hour=$6, requests_per_day=$7, burst_limit=$8, strategy=$9,
		        action_on_breach=$10, enabled=$11, role=$12, updated_at=$13 WHERE workspace_id=$1 AND id=$2`,
		ws, k.ID, k.Name, cols, k.RequestsPerMinute, k.RequestsPerHour, k.RequestsPerDay,
		k.BurstLimit, k.Strategy, k.ActionOnBreach, k.Enabled, k.Role, k.UpdatedAt)
	return err
}

func (q *Queries) DeleteAPIKey(ctx context.Context, id string) (string, bool, error) {
	ws := auth.WorkspaceFromContext(ctx)
	var name string
	err := q.Pool.QueryRow(ctx, `DELETE FROM api_keys WHERE workspace_id=$1 AND id=$2 RETURNING name`, ws, id).Scan(&name)
	if err != nil {
		return "", false, err
	}
	return name, true, nil
}

func (q *Queries) ResetAPIKey(ctx context.Context, id string) (*APIKey, error) {
	ws := auth.WorkspaceFromContext(ctx)
	_, err := q.Pool.Exec(ctx,
		`UPDATE api_keys SET minute_count=0, hour_count=0, breach_count=0,
		        reset_minute_at=now()+interval '1 minute', reset_hour_at=now()+interval '1 hour', updated_at=now()
		 WHERE workspace_id=$1 AND id=$2`, ws, id)
	if err != nil {
		return nil, err
	}
	return q.getAPIKey(ctx, id)
}

func (q *Queries) getAPIKey(ctx context.Context, id string) (*APIKey, error) {
	ws := auth.WorkspaceFromContext(ctx)
	row := q.Pool.QueryRow(ctx,
		`SELECT id, name, role, key_prefix, NULL, environment, allowed_collections,
		        requests_per_minute, requests_per_hour, requests_per_day, burst_limit,
		        strategy, action_on_breach, enabled,
		        minute_count, hour_count, day_count, last_request_at,
		        reset_minute_at, reset_hour_at, reset_day_at, breach_count,
		        created_at, updated_at
		 FROM api_keys WHERE workspace_id=$1 AND id=$2`, ws, id)
	return scanAPIKey(row)
}

// ---------- Users ----------

func scanUser(row rowScanner) (*User, error) {
	var u User
	err := row.Scan(&u.ID, &u.Name, &u.Email, &u.PasswordHash, &u.Role,
		&u.WorkspaceID, &u.EmailVerified, &u.Avatar, &u.Title, &u.SessionVersion, &u.CreatedAt, &u.UpdatedAt,
		&u.MFASecret, &u.MFAEnabled)
	if err != nil {
		return nil, err
	}
	return &u, nil
}

func (q *Queries) GetUserByEmail(ctx context.Context, email string) (*User, error) {
	return scanUser(q.Pool.QueryRow(ctx,
		`SELECT id, name, email, password_hash, role, workspace_id, email_verified, avatar, title, session_version, created_at, updated_at, mfa_secret, mfa_enabled
		 FROM users WHERE email = $1`, strings.ToLower(email)))
}

func (q *Queries) GetUserByID(ctx context.Context, id string) (*User, error) {
	return scanUser(q.Pool.QueryRow(ctx,
		`SELECT id, name, email, password_hash, role, workspace_id, email_verified, avatar, title, session_version, created_at, updated_at, mfa_secret, mfa_enabled
		 FROM users WHERE id = $1`, id))
}

func (q *Queries) ListUsers(ctx context.Context) ([]User, error) {
	ws := auth.WorkspaceFromContext(ctx)
	rows, err := q.Pool.Query(ctx,
		`SELECT id, name, email, password_hash, role, workspace_id, email_verified, avatar, title, session_version, created_at, updated_at, mfa_secret, mfa_enabled
		 FROM users WHERE workspace_id = $1 ORDER BY created_at`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []User
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *u)
	}
	return out, rows.Err()
}

func (q *Queries) CountUsers(ctx context.Context) (int, error) {
	var n int
	err := q.Pool.QueryRow(ctx, `SELECT count(*) FROM users`).Scan(&n)
	return n, err
}

// ErrUserExists menandakan email sudah terdaftar pada tabel users.
var ErrUserExists = errors.New("user already exists")

// RegisterUser mendaftarkan pengguna baru dengan workspace terpisah (Admin di workspace-nya sendiri)
// dan status email_verified = false hingga tautan verifikasi dikonfirmasi.
func (q *Queries) RegisterUser(ctx context.Context, u User) (User, error) {
	tx, err := q.Pool.Begin(ctx)
	if err != nil {
		return User{}, err
	}
	defer tx.Rollback(ctx)

	email := strings.ToLower(u.Email)
	var exists bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE email = $1)`, email).Scan(&exists); err != nil {
		return User{}, err
	}
	if exists {
		return User{}, ErrUserExists
	}

	u.Email = email
	if strings.TrimSpace(u.WorkspaceID) == "" {
		u.WorkspaceID = "ws_" + u.ID
	}
	u.Role = "Admin"
	u.EmailVerified = false
	u.SessionVersion = 1

	_, err = tx.Exec(ctx,
		`INSERT INTO users (id, name, email, password_hash, role, workspace_id, email_verified, avatar, title, created_at, updated_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
		u.ID, u.Name, u.Email, u.PasswordHash, u.Role, u.WorkspaceID, u.EmailVerified,
		u.Avatar, u.Title, u.CreatedAt, u.UpdatedAt)
	if err != nil {
		return User{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return User{}, err
	}
	return u, nil
}

// CreateEmailVerification menyimpan digest token verifikasi email sekali pakai.
func (q *Queries) CreateEmailVerification(ctx context.Context, id, userID, tokenHash string, expiresAt time.Time) error {
	_, err := q.Pool.Exec(ctx,
		`INSERT INTO email_verifications (id, user_id, token_hash, expires_at) VALUES ($1,$2,$3,$4)`,
		id, userID, tokenHash, expiresAt)
	return err
}

// LastEmailVerificationAt melaporkan waktu token verifikasi terbaru untuk cooldown resend.
func (q *Queries) LastEmailVerificationAt(ctx context.Context, userID string) (*time.Time, error) {
	var at time.Time
	err := q.Pool.QueryRow(ctx,
		`SELECT created_at FROM email_verifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
		userID).Scan(&at)
	if err != nil {
		return nil, err
	}
	return &at, nil
}

// ConsumeEmailVerification memvalidasi token verifikasi secara atomik dan mengaktifkan akun user.
func (q *Queries) ConsumeEmailVerification(ctx context.Context, tokenHash string) (*User, error) {
	tx, err := q.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	var userID string
	err = tx.QueryRow(ctx,
		`UPDATE email_verifications SET used_at = now()
		 WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
		 RETURNING user_id`, tokenHash).Scan(&userID)
	if err != nil {
		return nil, err
	}

	u, err := scanUser(tx.QueryRow(ctx,
		`UPDATE users SET email_verified = true, updated_at = now()
		 WHERE id = $1
		 RETURNING id, name, email, password_hash, role, workspace_id, email_verified, avatar, title, session_version, created_at, updated_at, mfa_secret, mfa_enabled`,
		userID))
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return u, nil
}

// UpdateUserRole also bumps the session generation: a demoted (or
// promoted) user's existing tokens carry the old role in their claims, so
// they must stop working rather than keep the old privileges for 24h.
func (q *Queries) UpdateUserRole(ctx context.Context, id, role string) error {
	_, err := q.Pool.Exec(ctx,
		`UPDATE users SET role=$2, session_version=session_version+1, updated_at=now() WHERE id=$1`, id, role)
	return err
}

// UpdateUserPassword bumps the session generation for the same reason: a
// password change is how a user evicts a stolen session, and it only works
// if the stolen token dies with it.
func (q *Queries) UpdateUserPassword(ctx context.Context, id, passwordHash string) error {
	_, err := q.Pool.Exec(ctx,
		`UPDATE users SET password_hash=$2, session_version=session_version+1, updated_at=now() WHERE id=$1`, id, passwordHash)
	return err
}

func (q *Queries) DeleteUser(ctx context.Context, id string) error {
	_, err := q.Pool.Exec(ctx, `DELETE FROM users WHERE id=$1`, id)
	return err
}

// CreatePasswordReset stores the digest of a single-use reset token. The
// plaintext token never reaches the database.
func (q *Queries) CreatePasswordReset(ctx context.Context, id, userID, tokenHash string, expiresAt time.Time) error {
	_, err := q.Pool.Exec(ctx,
		`INSERT INTO password_resets (id, user_id, token_hash, expires_at) VALUES ($1,$2,$3,$4)`,
		id, userID, tokenHash, expiresAt)
	return err
}

// ConsumePasswordReset spends a reset token and returns the user it belongs to.
//
// The single-use guarantee is enforced by the database: one UPDATE matching
// only unused, unexpired rows, so two concurrent requests carrying the same
// token cannot both succeed. pgx.ErrNoRows means the token is invalid, already
// spent, or expired — the caller must not tell them apart.
func (q *Queries) ConsumePasswordReset(ctx context.Context, tokenHash string) (string, error) {
	var userID string
	err := q.Pool.QueryRow(ctx,
		`UPDATE password_resets SET used_at = now()
		 WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
		 RETURNING user_id`, tokenHash).Scan(&userID)
	return userID, err
}

// LastPasswordResetAt reports when the newest reset token was minted for a
// user; the handler uses it to throttle repeated reset requests.
func (q *Queries) LastPasswordResetAt(ctx context.Context, userID string) (*time.Time, error) {
	var at time.Time
	err := q.Pool.QueryRow(ctx,
		`SELECT created_at FROM password_resets WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
		userID).Scan(&at)
	if err != nil {
		return nil, err
	}
	return &at, nil
}

// InvalidatePasswordResets spends every outstanding token for a user. Called
// after a successful reset, so an older link cannot reset the password again.
func (q *Queries) InvalidatePasswordResets(ctx context.Context, userID string) error {
	_, err := q.Pool.Exec(ctx,
		`UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, userID)
	return err
}

// SoftDeleteContent moves an item to trash (sets deleted_at/deleted_by) and
// clears any pending publish schedule — trashed drafts never auto-publish.
func (q *Queries) SoftDeleteContent(ctx context.Context, id, deletedBy string) (*ContentItem, error) {
	ws := auth.WorkspaceFromContext(ctx)
	var it ContentItem
	var data, seo []byte
	err := q.Pool.QueryRow(ctx,
		`UPDATE content_items SET deleted_at = now(), deleted_by = $3, publish_at = NULL, updated_at = now()
		 WHERE workspace_id = $1 AND id = $2 AND deleted_at IS NULL
		 RETURNING id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at, publish_at, deleted_at, deleted_by, review_status, reviewed_by, reviewed_at, translations`,
		ws, id, deletedBy).
		Scan(&it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo, &it.CreatedAt, &it.UpdatedAt, &it.PublishedAt, &it.PublishAt, &it.DeletedAt, &it.DeletedBy, &it.ReviewStatus, &it.ReviewedBy, &it.ReviewedAt, &it.Translations)
	if err != nil {
		return nil, err
	}
	if err := unmarshalItem(&it, data, seo); err != nil {
		return nil, err
	}
	return &it, nil
}

// ListTrash returns all trashed items for the active workspace, newest deletion first.
func (q *Queries) ListTrash(ctx context.Context) ([]ContentItem, error) {
	ws := auth.WorkspaceFromContext(ctx)
	rows, err := q.Pool.Query(ctx,
		`SELECT id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at, publish_at, deleted_at, deleted_by, review_status, reviewed_by, reviewed_at, translations
		 FROM content_items WHERE workspace_id = $1 AND deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 500`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanContentItems(rows)
}

// GetTrashedContent fetches one trashed item by id in the active workspace.
func (q *Queries) GetTrashedContent(ctx context.Context, id string) (*ContentItem, error) {
	ws := auth.WorkspaceFromContext(ctx)
	var it ContentItem
	var data, seo []byte
	err := q.Pool.QueryRow(ctx,
		`SELECT id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at, publish_at, deleted_at, deleted_by, review_status, reviewed_by, reviewed_at, translations
		 FROM content_items WHERE workspace_id = $1 AND id = $2 AND deleted_at IS NOT NULL`, ws, id).
		Scan(&it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo, &it.CreatedAt, &it.UpdatedAt, &it.PublishedAt, &it.PublishAt, &it.DeletedAt, &it.DeletedBy, &it.ReviewStatus, &it.ReviewedBy, &it.ReviewedAt, &it.Translations)
	if err != nil {
		return nil, err
	}
	if err := unmarshalItem(&it, data, seo); err != nil {
		return nil, err
	}
	return &it, nil
}

// RestoreFromTrash brings an item back to life, re-suffixing its slug when a
// live item has since claimed it (trash releases slugs by design).
func (q *Queries) RestoreFromTrash(ctx context.Context, id string) (*ContentItem, error) {
	ws := auth.WorkspaceFromContext(ctx)
	var it ContentItem
	var data, seo []byte
	err := q.Pool.QueryRow(ctx, `
		UPDATE content_items SET
		  deleted_at  = NULL,
		  deleted_by  = '',
		  slug        = CASE
		    WHEN EXISTS (SELECT 1 FROM content_items live
		                 WHERE live.workspace_id = content_items.workspace_id
		                   AND live.collection_slug = content_items.collection_slug
		                   AND live.slug = content_items.slug
		                   AND live.deleted_at IS NULL)
		      THEN content_items.slug || '-restored-' || substr(md5(random()::text), 1, 4)
		    ELSE slug END,
		  updated_at  = now()
		 WHERE workspace_id = $1 AND id = $2 AND deleted_at IS NOT NULL
		 RETURNING id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at, publish_at, deleted_at, deleted_by, review_status, reviewed_by, reviewed_at, translations`, ws, id).
		Scan(&it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo, &it.CreatedAt, &it.UpdatedAt, &it.PublishedAt, &it.PublishAt, &it.DeletedAt, &it.DeletedBy, &it.ReviewStatus, &it.ReviewedBy, &it.ReviewedAt, &it.Translations)
	if err != nil {
		return nil, err
	}
	if err := unmarshalItem(&it, data, seo); err != nil {
		return nil, err
	}
	return &it, nil
}

// PurgedItem is the minimal identity of a permanently deleted row.
type PurgedItem struct {
	WorkspaceID    string `json:"-"`
	ID             string `json:"id"`
	CollectionSlug string `json:"collectionSlug"`
	Slug           string `json:"slug"`
	Status         string `json:"status"`
}

// PurgeTrashItems permanently deletes trashed items older than the given age
// across all workspaces (used by the background scheduler).
func (q *Queries) PurgeTrashItems(ctx context.Context, olderThan time.Duration) ([]PurgedItem, error) {
	rows, err := q.Pool.Query(ctx, `
		DELETE FROM content_items
		 WHERE deleted_at IS NOT NULL AND deleted_at < $1
		 RETURNING workspace_id, id, collection_slug, slug, status`, time.Now().UTC().Add(-olderThan))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []PurgedItem
	for rows.Next() {
		var p PurgedItem
		if err := rows.Scan(&p.WorkspaceID, &p.ID, &p.CollectionSlug, &p.Slug, &p.Status); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// PurgeTrashItemsInWorkspace menghapus permanen item di trash hanya untuk workspace aktif.
func (q *Queries) PurgeTrashItemsInWorkspace(ctx context.Context, olderThan time.Duration) ([]PurgedItem, error) {
	ws := auth.WorkspaceFromContext(ctx)
	rows, err := q.Pool.Query(ctx, `
		DELETE FROM content_items
		 WHERE workspace_id = $1 AND deleted_at IS NOT NULL AND deleted_at < $2
		 RETURNING workspace_id, id, collection_slug, slug, status`, ws, time.Now().UTC().Add(-olderThan))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []PurgedItem
	for rows.Next() {
		var p PurgedItem
		if err := rows.Scan(&p.WorkspaceID, &p.ID, &p.CollectionSlug, &p.Slug, &p.Status); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// PurgeTrashItem permanently deletes one trashed item by id in the active workspace.
func (q *Queries) PurgeTrashItem(ctx context.Context, id string) (*ContentItem, error) {
	ws := auth.WorkspaceFromContext(ctx)
	var it ContentItem
	var data, seo []byte
	err := q.Pool.QueryRow(ctx,
		`DELETE FROM content_items WHERE workspace_id = $1 AND id = $2 AND deleted_at IS NOT NULL
		 RETURNING id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at, publish_at, deleted_at, deleted_by, review_status, reviewed_by, reviewed_at, translations`,
		ws, id).
		Scan(&it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo, &it.CreatedAt, &it.UpdatedAt, &it.PublishedAt, &it.PublishAt, &it.DeletedAt, &it.DeletedBy, &it.ReviewStatus, &it.ReviewedBy, &it.ReviewedAt, &it.Translations)
	if err != nil {
		return nil, err
	}
	if err := unmarshalItem(&it, data, seo); err != nil {
		return nil, err
	}
	return &it, nil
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
			&it.CreatedAt, &it.UpdatedAt, &it.PublishedAt, &it.PublishAt, &it.DeletedAt, &it.DeletedBy, &it.ReviewStatus, &it.ReviewedBy, &it.ReviewedAt, &it.Translations); err != nil {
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
	err := row.Scan(&k.ID, &k.Name, &k.Role, &k.KeyPrefix, &fullKey, &k.Environment, &cols,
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

// GetContentByIDs loads many items in one query (batch operations used
// to fetch them one by one).
func (q *Queries) GetContentByIDs(ctx context.Context, ids []string) (map[string]*ContentItem, error) {
	ws := auth.WorkspaceFromContext(ctx)
	rows, err := q.Pool.Query(ctx,
		`SELECT id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at, publish_at, deleted_at, deleted_by, review_status, reviewed_by, reviewed_at, translations
		 FROM content_items WHERE workspace_id = $1 AND id = ANY($2) AND deleted_at IS NULL`, ws, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]*ContentItem{}
	for rows.Next() {
		var it ContentItem
		var data, seo []byte
		if err := rows.Scan(&it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo, &it.CreatedAt, &it.UpdatedAt, &it.PublishedAt, &it.PublishAt, &it.DeletedAt, &it.DeletedBy, &it.ReviewStatus, &it.ReviewedBy, &it.ReviewedAt, &it.Translations); err != nil {
			return nil, err
		}
		if err := unmarshalItem(&it, data, seo); err != nil {
			return nil, err
		}
		item := it
		out[it.ID] = &item
	}
	return out, rows.Err()
}

// SoftDeleteContentBatch trashes many items in one UPDATE.
func (q *Queries) SoftDeleteContentBatch(ctx context.Context, ids []string, deletedBy string) ([]ContentItem, error) {
	ws := auth.WorkspaceFromContext(ctx)
	rows, err := q.Pool.Query(ctx,
		`UPDATE content_items SET deleted_at = now(), deleted_by = $3, publish_at = NULL, updated_at = now()
		 WHERE workspace_id = $1 AND id = ANY($2) AND deleted_at IS NULL
		 RETURNING id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at, publish_at, deleted_at, deleted_by, review_status, reviewed_by, reviewed_at, translations`,
		ws, ids, deletedBy)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ContentItem{}
	for rows.Next() {
		var it ContentItem
		var data, seo []byte
		if err := rows.Scan(&it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo, &it.CreatedAt, &it.UpdatedAt, &it.PublishedAt, &it.PublishAt, &it.DeletedAt, &it.DeletedBy, &it.ReviewStatus, &it.ReviewedBy, &it.ReviewedAt, &it.Translations); err != nil {
			return nil, err
		}
		if err := unmarshalItem(&it, data, seo); err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

// ListMediaIDs returns every media id in the workspace (backup import
// existence checks without a query per asset).
func (q *Queries) ListMediaIDs(ctx context.Context) (map[string]bool, error) {
	ws := auth.WorkspaceFromContext(ctx)
	rows, err := q.Pool.Query(ctx, `SELECT id FROM media_assets WHERE workspace_id = $1`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out[id] = true
	}
	return out, rows.Err()
}

// GetContentBySlugs loads items of one collection by slug in one query
// (relation populate / existence checks).
func (q *Queries) GetContentBySlugs(ctx context.Context, collection string, slugs []string) (map[string]*ContentItem, error) {
	ws := auth.WorkspaceFromContext(ctx)
	rows, err := q.Pool.Query(ctx,
		`SELECT id, collection_slug, status, slug, data, seo, created_at, updated_at, published_at, publish_at, deleted_at, deleted_by, review_status, reviewed_by, reviewed_at, translations
		 FROM content_items WHERE workspace_id = $1 AND collection_slug = $2 AND slug = ANY($3) AND deleted_at IS NULL`,
		ws, collection, slugs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]*ContentItem{}
	for rows.Next() {
		var it ContentItem
		var data, seo []byte
		if err := rows.Scan(&it.ID, &it.CollectionSlug, &it.Status, &it.Slug, &data, &seo, &it.CreatedAt, &it.UpdatedAt, &it.PublishedAt, &it.PublishAt, &it.DeletedAt, &it.DeletedBy, &it.ReviewStatus, &it.ReviewedBy, &it.ReviewedAt, &it.Translations); err != nil {
			return nil, err
		}
		if err := unmarshalItem(&it, data, seo); err != nil {
			return nil, err
		}
		item := it
		out[it.Slug] = &item
	}
	return out, rows.Err()
}

func translationsJSON(it ContentItem) []byte {
	if it.Translations == nil {
		return []byte("{}")
	}
	raw, err := json.Marshal(it.Translations)
	if err != nil {
		return []byte("{}")
	}
	return raw
}

// SetTranslations replaces an item's locale variants.
func (q *Queries) SetTranslations(ctx context.Context, id string, translations map[string]map[string]json.RawMessage) error {
	raw, err := json.Marshal(translations)
	if err != nil {
		return err
	}
	_, err = q.Pool.Exec(ctx,
		`UPDATE content_items SET translations=$3 WHERE workspace_id=$1 AND id=$2`,
		auth.WorkspaceFromContext(ctx), id, raw)
	return err
}
