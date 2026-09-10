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
    published_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_content_collection ON content_items(collection_slug);
CREATE INDEX IF NOT EXISTS idx_content_status     ON content_items(collection_slug, status);
CREATE INDEX IF NOT EXISTS idx_content_data_gin   ON content_items USING gin (data jsonb_path_ops);
CREATE UNIQUE INDEX IF NOT EXISTS uq_content_coll_slug ON content_items(collection_slug, slug);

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
