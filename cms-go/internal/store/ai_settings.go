package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"moderncms/internal/auth"
)

// AISettingsID is the primary key of the single settings row. One deployment has
// one AI configuration, so a constant key keeps the table honest: there is no
// way to end up with two rows that disagree.
const AISettingsID = "default"

// AISettings is what an operator chose in Settings -> AI & Models.
//
// SealedKey is ciphertext (see internal/secret) and is never sent to a client;
// KeyHint is the display-only tail.
type AISettings struct {
	Provider string
	Model    string
	// Base is an operator-supplied endpoint, empty for the provider's own.
	// Alibaba issues keys per region, so for Model Studio this is part of the
	// credential's identity rather than a preference.
	Base      string
	SealedKey string
	KeyHint   string
	UpdatedAt time.Time
	UpdatedBy string
}

// GetAISettings reads the stored configuration. A deployment that has never been
// configured returns (nil, nil) rather than an error: "not configured" is a
// normal state, not a fault.
func (q *Queries) GetAISettings(ctx context.Context) (*AISettings, error) {
	ws := auth.WorkspaceFromContext(ctx)
	var s AISettings
	err := q.Pool.QueryRow(ctx,
		`SELECT provider, model, base_url, api_key_sealed, api_key_hint, updated_at, updated_by
		   FROM ai_settings WHERE id = $1`, ws).
		Scan(&s.Provider, &s.Model, &s.Base, &s.SealedKey, &s.KeyHint, &s.UpdatedAt, &s.UpdatedBy)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &s, nil
}

// SaveAISettings writes the configuration, replacing whatever was there. The
// caller passes SealedKey and KeyHint; this layer stores strings and does not
// hold the cipher, so a database that is read without the server secret yields
// nothing usable.
func (q *Queries) SaveAISettings(ctx context.Context, s AISettings) error {
	ws := auth.WorkspaceFromContext(ctx)
	_, err := q.Pool.Exec(ctx,
		`INSERT INTO ai_settings (id, workspace_id, provider, model, base_url, api_key_sealed, api_key_hint, updated_at, updated_by)
		 VALUES ($1, $1, $2, $3, $4, $5, $6, now(), $7)
		 ON CONFLICT (id) DO UPDATE SET
		   provider       = EXCLUDED.provider,
		   model          = EXCLUDED.model,
		   base_url       = EXCLUDED.base_url,
		   api_key_sealed = EXCLUDED.api_key_sealed,
		   api_key_hint   = EXCLUDED.api_key_hint,
		   updated_at     = now(),
		   updated_by     = EXCLUDED.updated_by`,
		ws, s.Provider, s.Model, s.Base, s.SealedKey, s.KeyHint, s.UpdatedBy)
	return err
}

// DeleteAISettings drops the stored configuration so the deployment falls back
// to its environment. Returns false when there was nothing to delete.
func (q *Queries) DeleteAISettings(ctx context.Context) (bool, error) {
	ws := auth.WorkspaceFromContext(ctx)
	tag, err := q.Pool.Exec(ctx, `DELETE FROM ai_settings WHERE id = $1`, ws)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}
