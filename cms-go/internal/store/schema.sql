-- Modern Headless CMS — PostgreSQL schema (v1)
-- Applied automatically on server startup if tables are missing.

CREATE TABLE IF NOT EXISTS collections (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    slug        TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    icon        TEXT NOT NULL DEFAULT 'Database',
    fields      JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS content_items (
    id              TEXT PRIMARY KEY,
    collection_slug TEXT NOT NULL REFERENCES collections(slug) ON DELETE CASCADE,
    status          TEXT NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft', 'published', 'archived')),
    slug            TEXT NOT NULL,
    data            JSONB NOT NULL DEFAULT '{}'::jsonb,
    seo             JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    published_at    TIMESTAMPTZ,
    publish_at      TIMESTAMPTZ
);

-- Scheduled publishing: migration-safe column add + partial index for the ticker.
ALTER TABLE content_items ADD COLUMN IF NOT EXISTS publish_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_content_publish_due
    ON content_items (publish_at)
    WHERE status = 'draft' AND publish_at IS NOT NULL;

-- Trash / soft delete: trashed items stay queryable for restore until purged.
ALTER TABLE content_items ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE content_items ADD COLUMN IF NOT EXISTS deleted_by TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_content_deleted
    ON content_items (deleted_at)
    WHERE deleted_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_content_collection ON content_items(collection_slug);
CREATE INDEX IF NOT EXISTS idx_content_status     ON content_items(collection_slug, status);
CREATE INDEX IF NOT EXISTS idx_content_data_gin   ON content_items USING gin (data jsonb_path_ops);
-- Slug uniqueness only applies to live items: a trashed item releases its
-- slug so a new item can claim it (restore re-suffixes on collision).
DROP INDEX IF EXISTS uq_content_coll_slug;
CREATE UNIQUE INDEX IF NOT EXISTS uq_content_coll_slug
    ON content_items(collection_slug, slug)
    WHERE deleted_at IS NULL;

-- Content revisions: immutable snapshot of data+seo taken on every create/update.
CREATE TABLE IF NOT EXISTS content_revisions (
    id              TEXT PRIMARY KEY,
    item_id         TEXT NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
    version         INTEGER NOT NULL,
    data            JSONB NOT NULL DEFAULT '{}'::jsonb,
    seo             JSONB NOT NULL DEFAULT '{}'::jsonb,
    slug            TEXT NOT NULL,
    status          TEXT NOT NULL,
    edited_by       TEXT NOT NULL DEFAULT '',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (item_id, version)
);
CREATE INDEX IF NOT EXISTS idx_revisions_item ON content_revisions(item_id, version DESC);

CREATE TABLE IF NOT EXISTS webhooks (
    id                        TEXT PRIMARY KEY,
    name                      TEXT NOT NULL,
    url                       TEXT NOT NULL,
    events                    JSONB NOT NULL DEFAULT '[]'::jsonb,
    collections               JSONB NOT NULL DEFAULT '["*"]'::jsonb,
    secret                    TEXT NOT NULL DEFAULT '',
    enabled                   BOOLEAN NOT NULL DEFAULT true,
    created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_delivery_status      TEXT NOT NULL DEFAULT 'idle',
    last_delivery_status_code INT NOT NULL DEFAULT 0,
    last_delivery_at          TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id            TEXT PRIMARY KEY,
    webhook_id    TEXT NOT NULL,
    webhook_name  TEXT NOT NULL,
    event         TEXT NOT NULL,
    url           TEXT NOT NULL,
    collection    TEXT NOT NULL,
    status        TEXT NOT NULL,
    status_code   INT  NOT NULL DEFAULT 0,
    duration_ms   BIGINT NOT NULL DEFAULT 0,
    payload       JSONB NOT NULL,
    response_body TEXT NOT NULL DEFAULT '',
    error         TEXT NOT NULL DEFAULT '',
    signature     TEXT NOT NULL DEFAULT '',
    timestamp     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_deliveries_time ON webhook_deliveries(timestamp DESC);

CREATE TABLE IF NOT EXISTS api_keys (
    id                   TEXT PRIMARY KEY,
    name                 TEXT NOT NULL,
    key_prefix           TEXT NOT NULL UNIQUE,
    full_key             TEXT,
    environment          TEXT NOT NULL DEFAULT 'production',
    allowed_collections  JSONB NOT NULL DEFAULT '["*"]'::jsonb,
    requests_per_minute  INT NOT NULL DEFAULT 60,
    requests_per_hour    INT NOT NULL DEFAULT 1500,
    requests_per_day     INT NOT NULL DEFAULT 25000,
    burst_limit          INT NOT NULL DEFAULT 15,
    strategy             TEXT NOT NULL DEFAULT 'sliding_window',
    action_on_breach     TEXT NOT NULL DEFAULT 'reject_429',
    enabled              BOOLEAN NOT NULL DEFAULT true,
    minute_count         INT NOT NULL DEFAULT 0,
    hour_count           INT NOT NULL DEFAULT 0,
    day_count            INT NOT NULL DEFAULT 0,
    last_request_at      TEXT NOT NULL DEFAULT '',
    reset_minute_at      TIMESTAMPTZ NOT NULL DEFAULT now() + interval '1 minute',
    reset_hour_at        TIMESTAMPTZ NOT NULL DEFAULT now() + interval '1 hour',
    reset_day_at         TIMESTAMPTZ NOT NULL DEFAULT now() + interval '1 day',
    breach_count         INT NOT NULL DEFAULT 0,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- An API key is a scoped credential, not just a public-read token: its role
-- decides whether write routes accept it, and allowed_collections decides which
-- collections it may touch. The default is viewer, so keys that predate roles
-- cannot write anything they could not write before. Runs after the CREATE so
-- a fresh database gets the column too.
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'viewer';

CREATE TABLE IF NOT EXISTS media_assets (
    id                 TEXT PRIMARY KEY,
    filename           TEXT NOT NULL,
    title              TEXT NOT NULL,
    alt_text           TEXT NOT NULL DEFAULT '',
    caption            TEXT NOT NULL DEFAULT '',
    url                TEXT NOT NULL,
    thumbnail_url      TEXT NOT NULL DEFAULT '',
    mime_type          TEXT NOT NULL DEFAULT 'image/jpeg',
    size               BIGINT NOT NULL DEFAULT 0,
    width              INT NOT NULL DEFAULT 0,
    height             INT NOT NULL DEFAULT 0,
    aspect_ratio       TEXT NOT NULL DEFAULT '',
    format             TEXT NOT NULL DEFAULT 'jpeg',
    folder             TEXT NOT NULL DEFAULT 'general',
    tags               JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_webp_converted  BOOLEAN NOT NULL DEFAULT false,
    uploaded_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    uploaded_by        TEXT NOT NULL DEFAULT '',
    used_in_count      INT NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_media_folder ON media_assets(folder);

CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'Viewer'
                  CHECK (role IN ('Admin', 'Editor', 'Viewer')),
    avatar        TEXT NOT NULL DEFAULT '',
    title         TEXT NOT NULL DEFAULT '',
    session_version INT NOT NULL DEFAULT 1,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Password resets: single-use, short-lived links for "I forgot my password".
-- Only the SHA-256 digest of the token is stored, so a database leak cannot be
-- replayed against the API, and used_at makes each token good exactly once
-- (the consuming UPDATE is atomic, so two concurrent requests cannot both win).
CREATE TABLE IF NOT EXISTS password_resets (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id, created_at DESC);

-- AI provider settings: the provider, model and key an operator picked in the
-- studio (Settings -> AI & Models). One row, id = 'default'.
--
-- api_key_sealed holds the credential encrypted with a key derived from
-- JWT_SECRET (see internal/secret), so a database dump or a restored backup does
-- not hand out a billable provider key. api_key_hint keeps the last characters
-- for display only — it is never enough to reconstruct the key. Rotating
-- JWT_SECRET makes the sealed value unreadable, which the API reports as
-- "unreadable" so the key can be entered again rather than silently ignored.
CREATE TABLE IF NOT EXISTS ai_settings (
    id             TEXT PRIMARY KEY,
    provider       TEXT NOT NULL,
    model          TEXT NOT NULL DEFAULT '',
    base_url       TEXT NOT NULL DEFAULT '',
    api_key_sealed TEXT NOT NULL DEFAULT '',
    api_key_hint   TEXT NOT NULL DEFAULT '',
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by     TEXT NOT NULL DEFAULT ''
);

-- Deployments configured before the endpoint became selectable: an empty value
-- means "use the provider's own endpoint", which is what they had.
ALTER TABLE ai_settings ADD COLUMN IF NOT EXISTS base_url TEXT NOT NULL DEFAULT '';

-- ---------- Multi-tenant workspaces & verifikasi email ----------

ALTER TABLE users ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INT NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS email_verifications (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_email_verifications_user ON email_verifications(user_id, created_at DESC);

ALTER TABLE collections ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE content_items ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE content_revisions ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE webhooks ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE webhook_deliveries ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE media_assets ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default';
ALTER TABLE ai_settings ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'default';

-- Ganti constraint unik slug global menjadi unik per workspace agar tiap tenant bisa memiliki slug yang sama.
ALTER TABLE content_items DROP CONSTRAINT IF EXISTS content_items_collection_slug_fkey;
ALTER TABLE collections DROP CONSTRAINT IF EXISTS collections_slug_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_collections_ws_slug ON collections(workspace_id, slug);

DROP INDEX IF EXISTS uq_content_coll_slug;
CREATE UNIQUE INDEX IF NOT EXISTS uq_content_coll_slug
    ON content_items(workspace_id, collection_slug, slug)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_collections_ws ON collections(workspace_id);
CREATE INDEX IF NOT EXISTS idx_content_ws ON content_items(workspace_id, collection_slug);
CREATE INDEX IF NOT EXISTS idx_webhooks_ws ON webhooks(workspace_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_ws ON api_keys(workspace_id);

-- API keys are stored as SHA-256 digests, never plaintext. Rows written
-- before that change still hold the key itself; hash them in place. The
-- LIKE guard makes this a no-op once migrated (a hex digest cannot start
-- with cms_), and existing keys keep working because authentication hashes
-- the presented key the same way.
UPDATE api_keys
   SET full_key = encode(sha256(convert_to(full_key, 'UTF8')), 'hex')
 WHERE full_key LIKE 'cms\_%';
CREATE INDEX IF NOT EXISTS idx_media_ws ON media_assets(workspace_id, folder);
CREATE INDEX IF NOT EXISTS idx_users_ws ON users(workspace_id);

-- ---------- Workspace invites, MFA, webhook retry ----------

CREATE TABLE IF NOT EXISTS workspace_invites (
    id           TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    email        TEXT NOT NULL,
    role         TEXT NOT NULL DEFAULT 'Editor',
    token_hash   TEXT NOT NULL UNIQUE,
    invited_by   TEXT NOT NULL DEFAULT '',
    expires_at   TIMESTAMPTZ NOT NULL,
    accepted_at  TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_invites_ws ON workspace_invites(workspace_id, created_at DESC);

-- TOTP secret, sealed with the server secret like AI keys; enabled only
-- after the user proves a code from their authenticator.
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT false;

-- Failed deliveries retry with backoff: attempts counts tries so far,
-- next_attempt_at is when the scheduler may try again (NULL = done).
ALTER TABLE webhook_deliveries ADD COLUMN IF NOT EXISTS attempts INT NOT NULL DEFAULT 1;
ALTER TABLE webhook_deliveries ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_deliveries_retry ON webhook_deliveries(next_attempt_at)
    WHERE next_attempt_at IS NOT NULL;

-- Form submissions: messages public website forms post into the CMS.
CREATE TABLE IF NOT EXISTS form_submissions (
    id           TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL DEFAULT 'default',
    form         TEXT NOT NULL,
    data         JSONB NOT NULL DEFAULT '{}'::jsonb,
    status       TEXT NOT NULL DEFAULT 'new'
                 CHECK (status IN ('new', 'read', 'archived')),
    source_ip    TEXT NOT NULL DEFAULT '',
    user_agent   TEXT NOT NULL DEFAULT '',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_form_submissions_ws
    ON form_submissions(workspace_id, status, created_at DESC);

-- Reader comments, moderated by default (pending until approved).
CREATE TABLE IF NOT EXISTS comments (
    id              TEXT PRIMARY KEY,
    workspace_id    TEXT NOT NULL DEFAULT 'default',
    collection_slug TEXT NOT NULL,
    item_slug       TEXT NOT NULL,
    parent_id       TEXT NOT NULL DEFAULT '',
    author_name     TEXT NOT NULL,
    author_email    TEXT NOT NULL DEFAULT '',
    body            TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'approved', 'spam')),
    source_ip       TEXT NOT NULL DEFAULT '',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_comments_ws
    ON comments(workspace_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comments_item
    ON comments(workspace_id, collection_slug, item_slug, status);

-- Privacy-light pageviews: visitor_hash rotates daily, no raw IP stored.
CREATE TABLE IF NOT EXISTS page_views (
    id              BIGSERIAL PRIMARY KEY,
    workspace_id    TEXT NOT NULL DEFAULT 'default',
    path            TEXT NOT NULL,
    collection_slug TEXT NOT NULL DEFAULT '',
    item_slug       TEXT NOT NULL DEFAULT '',
    referrer_host   TEXT NOT NULL DEFAULT '',
    visitor_hash    TEXT NOT NULL DEFAULT '',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_page_views_ws_time
    ON page_views(workspace_id, created_at DESC);

-- Synchronous plugin hooks (filter before save), distinct from webhooks.
CREATE TABLE IF NOT EXISTS plugin_hooks (
    id              TEXT PRIMARY KEY,
    workspace_id    TEXT NOT NULL DEFAULT 'default',
    name            TEXT NOT NULL,
    event           TEXT NOT NULL
                    CHECK (event IN ('content.before_create', 'content.before_update')),
    collection_slug TEXT NOT NULL DEFAULT '',
    url             TEXT NOT NULL,
    secret          TEXT NOT NULL DEFAULT '',
    enabled         BOOLEAN NOT NULL DEFAULT true,
    fail_closed     BOOLEAN NOT NULL DEFAULT false,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_plugin_hooks_ws
    ON plugin_hooks(workspace_id, event, enabled);

-- Granular role permissions per collection. No row = role defaults
-- (Editor full content access, Viewer read published). fields NULL =
-- all fields; otherwise a JSON list of allowed data keys.
CREATE TABLE IF NOT EXISTS role_permissions (
    workspace_id    TEXT NOT NULL DEFAULT 'default',
    role            TEXT NOT NULL CHECK (role IN ('Editor', 'Viewer')),
    collection_slug TEXT NOT NULL,
    can_read        BOOLEAN NOT NULL DEFAULT true,
    can_create      BOOLEAN NOT NULL DEFAULT false,
    can_update      BOOLEAN NOT NULL DEFAULT false,
    can_delete      BOOLEAN NOT NULL DEFAULT false,
    fields          JSONB,
    PRIMARY KEY (workspace_id, role, collection_slug)
);

-- ---------- OAuth sign-in (Google / GitHub) ----------

-- One row per external identity linked to a CMS account. A user can link one
-- identity per provider; an identity belongs to exactly one user. Email is
-- kept for operator diagnostics only — lookups go through the provider's
-- immutable subject id, never the address.
CREATE TABLE IF NOT EXISTS oauth_identities (
    provider         TEXT NOT NULL CHECK (provider IN ('google', 'github')),
    provider_user_id TEXT NOT NULL,
    user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email            TEXT NOT NULL DEFAULT '',
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (provider, provider_user_id),
    UNIQUE (provider, user_id)
);
CREATE INDEX IF NOT EXISTS idx_oauth_identities_user ON oauth_identities(user_id);

-- Short-lived single-use handoff codes between the OAuth callback and the
-- SPA. Only the SHA-256 digest is stored, so a database read cannot be
-- replayed as a login; the browser receives the plaintext once in the
-- redirect fragment and exchanges it for a session JWT immediately.
CREATE TABLE IF NOT EXISTS oauth_login_codes (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash  TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_oauth_login_codes_user ON oauth_login_codes(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_log (
    id BIGSERIAL PRIMARY KEY,
    workspace_id TEXT NOT NULL DEFAULT 'default',
    actor TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    collection_slug TEXT NOT NULL DEFAULT '',
    item_slug TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_workspace_time ON audit_log(workspace_id, created_at DESC);

ALTER TABLE collections ADD COLUMN IF NOT EXISTS require_approval BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE content_items ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT '';
ALTER TABLE content_items ADD COLUMN IF NOT EXISTS reviewed_by TEXT NOT NULL DEFAULT '';
ALTER TABLE content_items ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

ALTER TABLE content_items ADD COLUMN IF NOT EXISTS translations JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id TEXT PRIMARY KEY,
  client_name TEXT NOT NULL DEFAULT '',
  redirect_uris JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL DEFAULT 'default',
  role TEXT NOT NULL DEFAULT 'editor',
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_refresh (
  token_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL DEFAULT 'default',
  role TEXT NOT NULL DEFAULT 'editor',
  key_id TEXT NOT NULL DEFAULT '',
  expires_at TIMESTAMPTZ NOT NULL
);
