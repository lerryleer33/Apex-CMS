package store

import (
	"context"
	"encoding/json"

	"moderncms/internal/auth"
)

// RolePermission narrows what a role may do in one collection.
// Fields nil means every field.
type RolePermission struct {
	Role           string   `json:"role"`
	CollectionSlug string   `json:"collectionSlug"`
	CanRead        bool     `json:"canRead"`
	CanCreate      bool     `json:"canCreate"`
	CanUpdate      bool     `json:"canUpdate"`
	CanDelete      bool     `json:"canDelete"`
	Fields         []string `json:"fields,omitempty"`
}

func (q *Queries) ListRolePermissions(ctx context.Context) ([]RolePermission, error) {
	ws := auth.WorkspaceFromContext(ctx)
	rows, err := q.Pool.Query(ctx,
		`SELECT role, collection_slug, can_read, can_create, can_update, can_delete, fields
		 FROM role_permissions WHERE workspace_id = $1 ORDER BY role, collection_slug`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []RolePermission{}
	for rows.Next() {
		var p RolePermission
		var fields []byte
		if err := rows.Scan(&p.Role, &p.CollectionSlug, &p.CanRead, &p.CanCreate, &p.CanUpdate, &p.CanDelete, &fields); err != nil {
			return nil, err
		}
		if len(fields) > 0 {
			_ = json.Unmarshal(fields, &p.Fields)
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// RolePermissionFor returns nil when no rule exists (role defaults).
func (q *Queries) RolePermissionFor(ctx context.Context, role, collection string) (*RolePermission, error) {
	ws := auth.WorkspaceFromContext(ctx)
	var p RolePermission
	var fields []byte
	err := q.Pool.QueryRow(ctx,
		`SELECT role, collection_slug, can_read, can_create, can_update, can_delete, fields
		 FROM role_permissions WHERE workspace_id = $1 AND role = $2 AND collection_slug = $3`,
		ws, role, collection).Scan(&p.Role, &p.CollectionSlug, &p.CanRead, &p.CanCreate, &p.CanUpdate, &p.CanDelete, &fields)
	if err != nil {
		return nil, nil // no rule is the common case, not an error
	}
	if len(fields) > 0 {
		_ = json.Unmarshal(fields, &p.Fields)
	}
	return &p, nil
}

func (q *Queries) UpsertRolePermission(ctx context.Context, p RolePermission) error {
	ws := auth.WorkspaceFromContext(ctx)
	var fields []byte
	if p.Fields != nil {
		fields, _ = json.Marshal(p.Fields)
	}
	_, err := q.Pool.Exec(ctx,
		`INSERT INTO role_permissions (workspace_id, role, collection_slug, can_read, can_create, can_update, can_delete, fields)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
		 ON CONFLICT (workspace_id, role, collection_slug)
		 DO UPDATE SET can_read=$4, can_create=$5, can_update=$6, can_delete=$7, fields=$8`,
		ws, p.Role, p.CollectionSlug, p.CanRead, p.CanCreate, p.CanUpdate, p.CanDelete, fields)
	return err
}

func (q *Queries) DeleteRolePermission(ctx context.Context, role, collection string) error {
	ws := auth.WorkspaceFromContext(ctx)
	_, err := q.Pool.Exec(ctx,
		`DELETE FROM role_permissions WHERE workspace_id = $1 AND role = $2 AND collection_slug = $3`,
		ws, role, collection)
	return err
}
