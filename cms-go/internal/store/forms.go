package store

import (
	"context"
	"encoding/json"
	"time"

	"moderncms/internal/auth"
)

// FormSubmission is one message a public website form sent into the CMS:
// a contact form, a lead capture, a quote request. The form name is the
// slug in the submit URL; the fields are whatever the form posted.
type FormSubmission struct {
	ID        string                     `json:"id"`
	Form      string                     `json:"form"`
	Data      map[string]json.RawMessage `json:"data"`
	Status    string                     `json:"status"` // new | read | archived
	SourceIP  string                     `json:"sourceIp,omitempty"`
	UserAgent string                     `json:"userAgent,omitempty"`
	CreatedAt time.Time                  `json:"createdAt"`
}

func (q *Queries) InsertFormSubmission(ctx context.Context, sub FormSubmission) error {
	ws := auth.WorkspaceFromContext(ctx)
	data, err := json.Marshal(sub.Data)
	if err != nil {
		return err
	}
	_, err = q.Pool.Exec(ctx,
		`INSERT INTO form_submissions (id, workspace_id, form, data, status, source_ip, user_agent, created_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
		sub.ID, ws, sub.Form, data, sub.Status, sub.SourceIP, sub.UserAgent, sub.CreatedAt)
	return err
}

// ListFormSubmissions returns the inbox newest first. An empty status or
// form means no filter on that axis.
func (q *Queries) ListFormSubmissions(ctx context.Context, status, form string, limit, offset int) ([]FormSubmission, int, error) {
	ws := auth.WorkspaceFromContext(ctx)
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	if offset < 0 {
		offset = 0
	}
	var total int
	if err := q.Pool.QueryRow(ctx,
		`SELECT count(*) FROM form_submissions
		 WHERE workspace_id=$1 AND ($2='' OR status=$2) AND ($3='' OR form=$3)`,
		ws, status, form).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := q.Pool.Query(ctx,
		`SELECT id, form, data, status, source_ip, user_agent, created_at
		 FROM form_submissions
		 WHERE workspace_id=$1 AND ($2='' OR status=$2) AND ($3='' OR form=$3)
		 ORDER BY created_at DESC LIMIT $4 OFFSET $5`,
		ws, status, form, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	subs := []FormSubmission{}
	for rows.Next() {
		var sub FormSubmission
		var data []byte
		if err := rows.Scan(&sub.ID, &sub.Form, &data, &sub.Status, &sub.SourceIP, &sub.UserAgent, &sub.CreatedAt); err != nil {
			return nil, 0, err
		}
		if err := json.Unmarshal(data, &sub.Data); err != nil {
			sub.Data = map[string]json.RawMessage{}
		}
		subs = append(subs, sub)
	}
	return subs, total, rows.Err()
}

func (q *Queries) UpdateFormSubmissionStatus(ctx context.Context, id, status string) (bool, error) {
	ws := auth.WorkspaceFromContext(ctx)
	tag, err := q.Pool.Exec(ctx,
		`UPDATE form_submissions SET status=$3 WHERE workspace_id=$1 AND id=$2`, ws, id, status)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

func (q *Queries) DeleteFormSubmission(ctx context.Context, id string) (bool, error) {
	ws := auth.WorkspaceFromContext(ctx)
	tag, err := q.Pool.Exec(ctx,
		`DELETE FROM form_submissions WHERE workspace_id=$1 AND id=$2`, ws, id)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}
