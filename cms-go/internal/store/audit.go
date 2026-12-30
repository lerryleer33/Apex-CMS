package store

import (
	"context"
	"time"

	"moderncms/internal/auth"
)

// AuditEntry is one recorded administrative/content action.
type AuditEntry struct {
	ID             int64     `json:"id"`
	Actor          string    `json:"actor"`
	Role           string    `json:"role"`
	Action         string    `json:"action"`
	CollectionSlug string    `json:"collectionSlug"`
	ItemSlug       string    `json:"itemSlug"`
	Detail         string    `json:"detail"`
	CreatedAt      time.Time `json:"createdAt"`
}

func (q *Queries) InsertAudit(ctx context.Context, e AuditEntry) error {
	_, err := q.Pool.Exec(ctx,
		`INSERT INTO audit_log (workspace_id, actor, role, action, collection_slug, item_slug, detail)
		 VALUES ($1,$2,$3,$4,$5,$6,$7)`,
		auth.WorkspaceFromContext(ctx), e.Actor, e.Role, e.Action, e.CollectionSlug, e.ItemSlug, e.Detail)
	return err
}

func (q *Queries) ListAudit(ctx context.Context, action, collection string, limit, offset int) ([]AuditEntry, int, error) {
	if limit < 1 || limit > 200 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	ws := auth.WorkspaceFromContext(ctx)
	var total int
	if err := q.Pool.QueryRow(ctx,
		`SELECT count(*) FROM audit_log WHERE workspace_id=$1
		   AND ($2='' OR action=$2) AND ($3='' OR collection_slug=$3)`,
		ws, action, collection).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := q.Pool.Query(ctx,
		`SELECT id, actor, role, action, collection_slug, item_slug, detail, created_at
		   FROM audit_log WHERE workspace_id=$1
		   AND ($2='' OR action=$2) AND ($3='' OR collection_slug=$3)
		  ORDER BY created_at DESC, id DESC LIMIT $4 OFFSET $5`,
		ws, action, collection, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	entries := []AuditEntry{}
	for rows.Next() {
		var e AuditEntry
		if err := rows.Scan(&e.ID, &e.Actor, &e.Role, &e.Action, &e.CollectionSlug, &e.ItemSlug, &e.Detail, &e.CreatedAt); err != nil {
			return nil, 0, err
		}
		entries = append(entries, e)
	}
	return entries, total, rows.Err()
}

// PruneAudit deletes entries older than the retention window (all workspaces).
func (q *Queries) PruneAudit(ctx context.Context, retentionDays int) (int64, error) {
	if retentionDays < 1 {
		retentionDays = 365
	}
	tag, err := q.Pool.Exec(ctx,
		`DELETE FROM audit_log WHERE created_at < now() - make_interval(days => $1)`, retentionDays)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

// SetReviewStatus records a workflow decision on an item.
func (q *Queries) SetReviewStatus(ctx context.Context, id, status, by string) error {
	_, err := q.Pool.Exec(ctx,
		`UPDATE content_items SET review_status=$3, reviewed_by=$4, reviewed_at=now()
		  WHERE workspace_id=$1 AND id=$2`,
		auth.WorkspaceFromContext(ctx), id, status, by)
	return err
}
