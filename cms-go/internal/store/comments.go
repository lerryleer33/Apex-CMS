package store

import (
	"context"
	"time"

	"moderncms/internal/auth"
)

// Comment is one reader comment on a content item. AuthorEmail is for
// moderation only and is never returned by the public list endpoint.
type Comment struct {
	ID             string    `json:"id"`
	CollectionSlug string    `json:"collectionSlug"`
	ItemSlug       string    `json:"itemSlug"`
	ParentID       string    `json:"parentId,omitempty"`
	AuthorName     string    `json:"authorName"`
	AuthorEmail    string    `json:"authorEmail,omitempty"`
	Body           string    `json:"body"`
	Status         string    `json:"status"` // pending | approved | spam
	SourceIP       string    `json:"sourceIp,omitempty"`
	CreatedAt      time.Time `json:"createdAt"`
}

func (q *Queries) InsertComment(ctx context.Context, cm Comment) error {
	ws := auth.WorkspaceFromContext(ctx)
	_, err := q.Pool.Exec(ctx,
		`INSERT INTO comments (id, workspace_id, collection_slug, item_slug, parent_id, author_name, author_email, body, status, source_ip, created_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
		cm.ID, ws, cm.CollectionSlug, cm.ItemSlug, cm.ParentID, cm.AuthorName, cm.AuthorEmail, cm.Body, cm.Status, cm.SourceIP, cm.CreatedAt)
	return err
}

// ListComments returns comments newest first. Empty filters mean all;
// publicOnly strips the moderation fields (email, IP) from every row.
func (q *Queries) ListComments(ctx context.Context, collection, itemSlug, status string, limit, offset int, publicOnly bool) ([]Comment, int, error) {
	ws := auth.WorkspaceFromContext(ctx)
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	if offset < 0 {
		offset = 0
	}
	var total int
	if err := q.Pool.QueryRow(ctx,
		`SELECT count(*) FROM comments
		 WHERE workspace_id=$1 AND ($2='' OR collection_slug=$2) AND ($3='' OR item_slug=$3) AND ($4='' OR status=$4)`,
		ws, collection, itemSlug, status).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := q.Pool.Query(ctx,
		`SELECT id, collection_slug, item_slug, parent_id, author_name, author_email, body, status, source_ip, created_at
		 FROM comments
		 WHERE workspace_id=$1 AND ($2='' OR collection_slug=$2) AND ($3='' OR item_slug=$3) AND ($4='' OR status=$4)
		 ORDER BY created_at DESC LIMIT $5 OFFSET $6`,
		ws, collection, itemSlug, status, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	comments := []Comment{}
	for rows.Next() {
		var cm Comment
		if err := rows.Scan(&cm.ID, &cm.CollectionSlug, &cm.ItemSlug, &cm.ParentID, &cm.AuthorName, &cm.AuthorEmail, &cm.Body, &cm.Status, &cm.SourceIP, &cm.CreatedAt); err != nil {
			return nil, 0, err
		}
		if publicOnly {
			cm.AuthorEmail = ""
			cm.SourceIP = ""
		}
		comments = append(comments, cm)
	}
	return comments, total, rows.Err()
}

func (q *Queries) UpdateCommentStatus(ctx context.Context, id, status string) (bool, error) {
	ws := auth.WorkspaceFromContext(ctx)
	tag, err := q.Pool.Exec(ctx,
		`UPDATE comments SET status=$3 WHERE workspace_id=$1 AND id=$2`, ws, id, status)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

func (q *Queries) DeleteComment(ctx context.Context, id string) (bool, error) {
	ws := auth.WorkspaceFromContext(ctx)
	tag, err := q.Pool.Exec(ctx,
		`DELETE FROM comments WHERE workspace_id=$1 AND id=$2`, ws, id)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

// GetComment reads one comment in the workspace, for parent validation.
func (q *Queries) GetComment(ctx context.Context, id string) (*Comment, error) {
	ws := auth.WorkspaceFromContext(ctx)
	var cm Comment
	err := q.Pool.QueryRow(ctx,
		`SELECT id, collection_slug, item_slug, parent_id, author_name, author_email, body, status, source_ip, created_at
		 FROM comments WHERE workspace_id=$1 AND id=$2`, ws, id).
		Scan(&cm.ID, &cm.CollectionSlug, &cm.ItemSlug, &cm.ParentID, &cm.AuthorName, &cm.AuthorEmail, &cm.Body, &cm.Status, &cm.SourceIP, &cm.CreatedAt)
	if err != nil {
		return nil, err
	}
	return &cm, nil
}
