---
name: apex-cms-agent
description: Read and write content in Apex CMS over MCP and REST — collections, entries, media, SEO, translation, SDKs.
---

# Apex CMS Agent

Use when working with Apex CMS (Modern-headless-CMS): creating or
publishing content, building a frontend against it, wiring an AI agent
to it via MCP, or extending the CMS itself. Live instance for Kotlin:
https://apexcms.id — repo `/Users/mac/Documents/Modern-headless-CMS`
(GitHub lerryleer33/Modern-headless-CMS), docs in `docs/`.

## Connect an agent (MCP first)

- HTTP MCP endpoint: `POST /api/mcp`, auth header `x-api-key`.
  Stdio binary `cms-mcp` also exists (`CMS_BASE_URL` + `CMS_API_KEY`).
- 12 tools: `cms_status`, `list_collections`, `list_content`,
  `get_content`, `list_media`, `upload_media`, `create_content`
  (starts as draft), `update_content`, `publish_content`,
  `delete_content` (to trash), `optimize_seo`, `translate_content`.
- Create a dedicated key per agent: role Editor, scope only the
  collections it needs — never reuse the frontend Viewer key, never
  hand an agent an Admin `*` key for daily work.
- Cloudflare in front bans default Python/curl-library user agents
  (error 1010): always send a named `User-Agent`.
- Keys are hashed; the full key shows once at creation. A key pasted
  in chat is exposed — rotate it, enter the new one via secure entry.

## Content model

- Collections are dynamic: 11 field types (text, textarea, markdown,
  slug, image, select, date, number, boolean, json, relation).
  Inspect `GET /api/collections` before writing; validate against the
  schema — the API rejects wrong types, bad select values, and
  missing required fields on publish (drafts may be incomplete).
- Relation fields store target slugs (string, or list when many).
  Read embedded with `?populate=field` or GraphQL subfields:
  `data { author { slug data { title } } }`. Writing a relation to a
  missing slug is a 422.
- i18n: default language in `data`, variants in
  `translations: { "en": { "title": "..." } }`. Read merged with
  `?locale=en` (REST) or `locale:"en"` (GraphQL); uncovered fields
  fall back to the default language.
- Workflow: draft → published → archived, scheduled publish via
  `publishAt`. Collections with `requireApproval` hold Editor
  publishes as draft+pending until an Admin approves
  (`POST /api/content/:collection/:id/review`). Audit log (Admin):
  `GET /api/audit-log`.
- Anonymous/Viewer reads see published only. Granular permissions
  (Admin-set, per role+collection+field allowlist) apply on REST,
  GraphQL, batch, studio list, and populate targets.

## Read/write APIs

- REST: `GET /api/content/:collection?status&search&sort&limit&page&populate&fields&locale`,
  `GET/PUT/DELETE /api/content/:collection/:idOrSlug`,
  `POST /api/content/:collection`. Envelope `{success, data, meta}`.
- GraphQL: `POST /api/graphql` — query-only, `collections`,
  `content(...)`, `item(...)`; no mutations/fragments/introspection.
- Media: `POST /api/media/import` {url|dataBase64, filename, aiAltText}
  fills alt text via AI; transforms
  `GET /api/media/transform?id=&w=&h=&fit=cover|contain&q=&format=`
  (JPEG/PNG out, no WebP encode; ETag + long cache).
- Engagement: `POST /api/forms/:form` (honeypot `_gotcha`),
  comments with moderation, `POST /api/analytics/view` beacon.
- Webhooks (HMAC + retry) and plugin hooks
  (`content.before_create|before_update`, transform or reject).
- Backup: Admin `GET /api/backup/export`, `POST /api/backup/import`
  (merge, never deletes; media metadata only, no secrets).

## SDKs (all zero-dependency, same API, v1.1.0+)

- TypeScript: `npm install @apex-cms/sdk`
- Python: `pip install apex-cms`
- PHP: `composer require apex-cms/sdk` (repo lerryleer33/apex-cms-php;
  sync `sdk-php/` changes there + new tag)
- Go: `go get github.com/lerryleer33/Modern-headless-CMS/sdk-go`
  (methods take `context.Context` first)

`createClient({baseUrl, apiKey})` → `content(slug).list/get/create/
update/publish/remove`, `media`, `graphql`, `submitForm`, `comments`,
`trackView`, `translate`. List/get accept `locale` and `populate`.
Demo websites: `/Users/mac/Documents/apex-sdk-tests`.

## Extending the CMS

- Go/Gin + PostgreSQL backend (`cms-go/`), React 19 studio (`src/`),
  single binary. Schema changes: append idempotent DDL to
  `cms-go/internal/store/schema.sql` — it runs at boot; a syntax error
  there takes the whole site down, so verify quoting carefully and
  test boot against a real database when possible.
- Before editing, sync files from the Mac (Kotlin commits his own
  redesigns/OAuth); never overwrite his commits with a stale copy.
- Verify: `go vet ./...`, `go test ./...`, `tsc --noEmit`,
  `vite build`, then live-test on apexcms.id with a throwaway
  collection and delete it after.
- Commit on Kotlin's word; he pushes (GitHub token in his Mac
  keychain) and redeploys; then verify live before claiming done.
- Publishing SDKs is Kotlin's step (npm `--auth-type=web` + staged
  approval, PyPI token via twine, Packagist from the PHP repo tag);
  prepare versions/builds and give exact commands.
- Redis is deliberately not used yet (single instance); revisit for
  multi-instance. Public content cache headers are set; edge HITs
  need a Cloudflare Cache Rule for `/api/content/*`.

## Safety rules

- Draft first, publish on explicit approval; show invented/example
  content as draft before it goes live.
- Deletions, DNS, deploys, and pushes only on Kotlin's explicit word.
- Never repeat API keys/passwords from chat; treat them as exposed.
