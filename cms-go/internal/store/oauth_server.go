package store

import (
	"context"
	"encoding/json"
	"time"
)

type OAuthClient struct {
	ClientID     string
	ClientName   string
	RedirectURIs []string
}

func (q *Queries) InsertOAuthClient(ctx context.Context, c OAuthClient) error {
	uris, _ := json.Marshal(c.RedirectURIs)
	_, err := q.Pool.Exec(ctx, `INSERT INTO oauth_clients (client_id, client_name, redirect_uris) VALUES ($1,$2,$3)`,
		c.ClientID, c.ClientName, uris)
	return err
}

func (q *Queries) GetOAuthClient(ctx context.Context, id string) (*OAuthClient, error) {
	var c OAuthClient
	var uris []byte
	err := q.Pool.QueryRow(ctx, `SELECT client_id, client_name, redirect_uris FROM oauth_clients WHERE client_id=$1`, id).
		Scan(&c.ClientID, &c.ClientName, &uris)
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal(uris, &c.RedirectURIs)
	return &c, nil
}

type OAuthCode struct {
	ClientID, UserID, WorkspaceID, Role, RedirectURI, Challenge string
	ExpiresAt                                                   time.Time
}

func (q *Queries) InsertOAuthCode(ctx context.Context, hash string, c OAuthCode) error {
	_, err := q.Pool.Exec(ctx, `INSERT INTO oauth_codes (code_hash, client_id, user_id, workspace_id, role, redirect_uri, code_challenge, expires_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, hash, c.ClientID, c.UserID, c.WorkspaceID, c.Role, c.RedirectURI, c.Challenge, c.ExpiresAt)
	return err
}

// ConsumeOAuthCode deletes and returns the code: single use by construction.
func (q *Queries) ConsumeOAuthCode(ctx context.Context, hash string) (*OAuthCode, error) {
	var c OAuthCode
	err := q.Pool.QueryRow(ctx, `DELETE FROM oauth_codes WHERE code_hash=$1
		RETURNING client_id, user_id, workspace_id, role, redirect_uri, code_challenge, expires_at`, hash).
		Scan(&c.ClientID, &c.UserID, &c.WorkspaceID, &c.Role, &c.RedirectURI, &c.Challenge, &c.ExpiresAt)
	if err != nil {
		return nil, err
	}
	return &c, nil
}

type OAuthRefresh struct {
	ClientID, UserID, WorkspaceID, Role, KeyID string
	ExpiresAt                                  time.Time
}

func (q *Queries) InsertOAuthRefresh(ctx context.Context, hash string, r OAuthRefresh) error {
	_, err := q.Pool.Exec(ctx, `INSERT INTO oauth_refresh (token_hash, client_id, user_id, workspace_id, role, key_id, expires_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7)`, hash, r.ClientID, r.UserID, r.WorkspaceID, r.Role, r.KeyID, r.ExpiresAt)
	return err
}

func (q *Queries) ConsumeOAuthRefresh(ctx context.Context, hash string) (*OAuthRefresh, error) {
	var r OAuthRefresh
	err := q.Pool.QueryRow(ctx, `DELETE FROM oauth_refresh WHERE token_hash=$1
		RETURNING client_id, user_id, workspace_id, role, key_id, expires_at`, hash).
		Scan(&r.ClientID, &r.UserID, &r.WorkspaceID, &r.Role, &r.KeyID, &r.ExpiresAt)
	if err != nil {
		return nil, err
	}
	return &r, nil
}
