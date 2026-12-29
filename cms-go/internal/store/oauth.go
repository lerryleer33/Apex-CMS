package store

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// OAuthPasswordSentinel is stored as the password hash for accounts created
// through an OAuth provider. It is not a valid bcrypt hash, so password
// sign-in for an OAuth-only account always fails until the user sets a
// password through recovery.
const OAuthPasswordSentinel = "!oauth"

// OAuthProfile is the verified external identity an OAuth provider returned.
type OAuthProfile struct {
	Provider       string
	ProviderUserID string
	Email          string
	Name           string
}

// ErrOAuthIdentityConflict is returned when an existing account already has a
// different identity linked for the same provider.
var ErrOAuthIdentityConflict = errors.New("a different identity is already linked for this provider")

const oauthUserColumns = `id, name, email, password_hash, role, workspace_id, email_verified, avatar, title, session_version, created_at, updated_at, mfa_secret, mfa_enabled`

// UpsertOAuthUser resolves a verified external identity to a CMS account:
//
//  1. a previously linked identity signs straight in;
//  2. otherwise an existing account with the same email is linked — if that
//     account was never email-verified, it is claimed (password neutralised,
//     session generation bumped) so someone who pre-registered the address
//     cannot keep a password login to the claimed account;
//  3. otherwise a fresh verified account with its own workspace is created.
//
// Advisory transaction locks serialise two simultaneous callbacks for the
// same identity/email so neither can insert a duplicate account.
func (q *Queries) UpsertOAuthUser(ctx context.Context, p OAuthProfile) (*User, error) {
	email := strings.ToLower(strings.TrimSpace(p.Email))
	name := strings.TrimSpace(p.Name)
	if name == "" {
		name = email
	}

	tx, err := q.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, "oauth:"+p.Provider+":"+p.ProviderUserID); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, "email:"+email); err != nil {
		return nil, err
	}

	// 1. Already linked?
	u, err := scanUser(tx.QueryRow(ctx,
		`SELECT u.`+strings.ReplaceAll(oauthUserColumns, ", ", ", u.")+`
		 FROM users u JOIN oauth_identities i ON i.user_id = u.id
		 WHERE i.provider = $1 AND i.provider_user_id = $2`,
		p.Provider, p.ProviderUserID))
	if err == nil {
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		return u, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}

	// 2. Existing account with the same verified email?
	u, err = scanUser(tx.QueryRow(ctx,
		`SELECT `+oauthUserColumns+` FROM users WHERE email = $1 FOR UPDATE`, email))
	if err == nil {
		if _, err := tx.Exec(ctx,
			`INSERT INTO oauth_identities (provider, provider_user_id, user_id, email)
			 VALUES ($1,$2,$3,$4)`,
			p.Provider, p.ProviderUserID, u.ID, email); err != nil {
			if strings.Contains(err.Error(), "oauth_identities") {
				return nil, ErrOAuthIdentityConflict
			}
			return nil, err
		}
		if !u.EmailVerified {
			// Claim an unverified pre-registration: the provider has now
			// proven mailbox ownership, so the old password must stop working.
			u, err = scanUser(tx.QueryRow(ctx,
				`UPDATE users SET password_hash=$2, email_verified=true, name=$3, avatar=$4,
				        session_version=session_version+1, updated_at=now()
				 WHERE id=$1
				 RETURNING `+oauthUserColumns,
				u.ID, OAuthPasswordSentinel, name, InitialsOf(name, "U")))
			if err != nil {
				return nil, err
			}
		}
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		return u, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}

	// 3. Brand-new account, verified by the provider, with its own workspace.
	now := time.Now().UTC()
	id := "user_" + p.Provider + "_" + p.ProviderUserID
	u = &User{
		ID:             id,
		Name:           name,
		Email:          email,
		PasswordHash:   OAuthPasswordSentinel,
		Role:           "Admin",
		WorkspaceID:    "ws_" + id,
		EmailVerified:  true,
		Avatar:         InitialsOf(name, "U"),
		SessionVersion: 1,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if _, err := tx.Exec(ctx,
		`INSERT INTO users (id, name, email, password_hash, role, workspace_id, email_verified, avatar, title, session_version, created_at, updated_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
		u.ID, u.Name, u.Email, u.PasswordHash, u.Role, u.WorkspaceID, u.EmailVerified,
		u.Avatar, u.Title, u.SessionVersion, u.CreatedAt, u.UpdatedAt); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx,
		`INSERT INTO oauth_identities (provider, provider_user_id, user_id, email)
		 VALUES ($1,$2,$3,$4)`,
		p.Provider, p.ProviderUserID, u.ID, email); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return u, nil
}

// CreateOAuthLoginCode stores the digest of a single-use handoff code.
func (q *Queries) CreateOAuthLoginCode(ctx context.Context, id, userID, codeHash string, expiresAt time.Time) error {
	_, err := q.Pool.Exec(ctx,
		`INSERT INTO oauth_login_codes (id, user_id, code_hash, expires_at) VALUES ($1,$2,$3,$4)`,
		id, userID, codeHash, expiresAt)
	return err
}

// ConsumeOAuthLoginCode atomically spends a handoff code and returns the user
// it belongs to. The database enforces single use and expiry.
func (q *Queries) ConsumeOAuthLoginCode(ctx context.Context, codeHash string) (string, error) {
	var userID string
	err := q.Pool.QueryRow(ctx,
		`UPDATE oauth_login_codes SET used_at = now()
		 WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now()
		 RETURNING user_id`, codeHash).Scan(&userID)
	return userID, err
}
