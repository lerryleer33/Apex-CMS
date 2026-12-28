package store

import (
	"context"
	"errors"
	"strings"
	"time"

	"moderncms/internal/auth"
)

// WorkspaceInvite is a pending invitation to join a workspace. Only the
// token digest is stored; the link itself is shown once, at creation.
type WorkspaceInvite struct {
	ID          string     `json:"id"`
	WorkspaceID string     `json:"-"`
	Email       string     `json:"email"`
	Role        string     `json:"role"`
	InvitedBy   string     `json:"invitedBy"`
	ExpiresAt   time.Time  `json:"expiresAt"`
	AcceptedAt  *time.Time `json:"acceptedAt,omitempty"`
	CreatedAt   time.Time  `json:"createdAt"`
}

// ErrInviteInvalid covers unknown, expired, accepted, and wrong-email
// invites alike: the register endpoint must not become an oracle for
// which invites exist.
var ErrInviteInvalid = errors.New("invite invalid")

func (q *Queries) CreateInvite(ctx context.Context, inv WorkspaceInvite, tokenHash string) error {
	_, err := q.Pool.Exec(ctx,
		`INSERT INTO workspace_invites (id, workspace_id, email, role, token_hash, invited_by, expires_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7)`,
		inv.ID, auth.WorkspaceFromContext(ctx), strings.ToLower(inv.Email), inv.Role, tokenHash, inv.InvitedBy, inv.ExpiresAt)
	return err
}

func (q *Queries) ListInvites(ctx context.Context) ([]WorkspaceInvite, error) {
	rows, err := q.Pool.Query(ctx,
		`SELECT id, workspace_id, email, role, invited_by, expires_at, accepted_at, created_at
		 FROM workspace_invites WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 100`,
		auth.WorkspaceFromContext(ctx))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []WorkspaceInvite{}
	for rows.Next() {
		var inv WorkspaceInvite
		if err := rows.Scan(&inv.ID, &inv.WorkspaceID, &inv.Email, &inv.Role, &inv.InvitedBy,
			&inv.ExpiresAt, &inv.AcceptedAt, &inv.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, inv)
	}
	return out, rows.Err()
}

func (q *Queries) DeleteInvite(ctx context.Context, id string) error {
	_, err := q.Pool.Exec(ctx,
		`DELETE FROM workspace_invites WHERE workspace_id=$1 AND id=$2`,
		auth.WorkspaceFromContext(ctx), id)
	return err
}

// RegisterWithInvite creates the account inside the invited workspace
// with the invited role. Possessing the single-use link sent to that
// email is the verification, so the account starts verified and signed
// in. The invite is consumed in the same transaction as the insert.
func (q *Queries) RegisterWithInvite(ctx context.Context, u User, tokenHash string) (User, error) {
	tx, err := q.Pool.Begin(ctx)
	if err != nil {
		return User{}, err
	}
	defer tx.Rollback(ctx)

	email := strings.ToLower(u.Email)
	var exists bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE email=$1)`, email).Scan(&exists); err != nil {
		return User{}, err
	}
	if exists {
		return User{}, ErrUserExists
	}

	var ws, role string
	err = tx.QueryRow(ctx,
		`UPDATE workspace_invites SET accepted_at=now()
		 WHERE token_hash=$1 AND email=$2 AND accepted_at IS NULL AND expires_at>now()
		 RETURNING workspace_id, role`, tokenHash, email).Scan(&ws, &role)
	if err != nil {
		return User{}, ErrInviteInvalid
	}

	u.Email = email
	u.WorkspaceID = ws
	u.Role = role
	u.EmailVerified = true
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

// SetUserMFA stores the sealed TOTP secret and enabled flag. Enabling or
// disabling bumps session_version: other sessions must re-prove.
func (q *Queries) SetUserMFA(ctx context.Context, userID, sealedSecret string, enabled bool) error {
	_, err := q.Pool.Exec(ctx,
		`UPDATE users SET mfa_secret=$2, mfa_enabled=$3, session_version=session_version+1, updated_at=now()
		 WHERE id=$1`, userID, sealedSecret, enabled)
	return err
}
