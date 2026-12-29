package store

import (
	"context"
	"time"

	"moderncms/internal/auth"
)

// PluginHook is a synchronous filter: before content is saved, the CMS
// POSTs the pending item to the hook URL. The endpoint may return
// {"data": {...}} to transform fields, or {"reject": "reason"} / a
// non-2xx status to block the save. Webhooks notify after the fact;
// hooks decide before it.
type PluginHook struct {
	ID         string    `json:"id"`
	Name       string    `json:"name"`
	Event      string    `json:"event"` // content.before_create | content.before_update
	Collection string    `json:"collection,omitempty"`
	URL        string    `json:"url"`
	Secret     string    `json:"secret,omitempty"`
	Enabled    bool      `json:"enabled"`
	FailClosed bool      `json:"failClosed"`
	CreatedAt  time.Time `json:"createdAt"`
}

const (
	HookBeforeCreate = "content.before_create"
	HookBeforeUpdate = "content.before_update"
)

func (q *Queries) ListHooks(ctx context.Context) ([]PluginHook, error) {
	ws := auth.WorkspaceFromContext(ctx)
	rows, err := q.Pool.Query(ctx,
		`SELECT id, name, event, collection_slug, url, secret, enabled, fail_closed, created_at
		 FROM plugin_hooks WHERE workspace_id=$1 ORDER BY created_at`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	hooks := []PluginHook{}
	for rows.Next() {
		var h PluginHook
		if err := rows.Scan(&h.ID, &h.Name, &h.Event, &h.Collection, &h.URL, &h.Secret, &h.Enabled, &h.FailClosed, &h.CreatedAt); err != nil {
			return nil, err
		}
		hooks = append(hooks, h)
	}
	return hooks, rows.Err()
}

// HooksFor returns enabled hooks for one event and collection.
func (q *Queries) HooksFor(ctx context.Context, event, collection string) ([]PluginHook, error) {
	ws := auth.WorkspaceFromContext(ctx)
	rows, err := q.Pool.Query(ctx,
		`SELECT id, name, event, collection_slug, url, secret, enabled, fail_closed, created_at
		 FROM plugin_hooks
		 WHERE workspace_id=$1 AND enabled AND event=$2 AND (collection_slug='' OR collection_slug=$3)
		 ORDER BY created_at`, ws, event, collection)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	hooks := []PluginHook{}
	for rows.Next() {
		var h PluginHook
		if err := rows.Scan(&h.ID, &h.Name, &h.Event, &h.Collection, &h.URL, &h.Secret, &h.Enabled, &h.FailClosed, &h.CreatedAt); err != nil {
			return nil, err
		}
		hooks = append(hooks, h)
	}
	return hooks, rows.Err()
}

func (q *Queries) InsertHook(ctx context.Context, h PluginHook) error {
	ws := auth.WorkspaceFromContext(ctx)
	_, err := q.Pool.Exec(ctx,
		`INSERT INTO plugin_hooks (id, workspace_id, name, event, collection_slug, url, secret, enabled, fail_closed, created_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
		h.ID, ws, h.Name, h.Event, h.Collection, h.URL, h.Secret, h.Enabled, h.FailClosed, h.CreatedAt)
	return err
}

func (q *Queries) UpdateHookEnabled(ctx context.Context, id string, enabled bool) (bool, error) {
	ws := auth.WorkspaceFromContext(ctx)
	tag, err := q.Pool.Exec(ctx,
		`UPDATE plugin_hooks SET enabled=$3 WHERE workspace_id=$1 AND id=$2`, ws, id, enabled)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

func (q *Queries) DeleteHook(ctx context.Context, id string) (bool, error) {
	ws := auth.WorkspaceFromContext(ctx)
	tag, err := q.Pool.Exec(ctx,
		`DELETE FROM plugin_hooks WHERE workspace_id=$1 AND id=$2`, ws, id)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}
