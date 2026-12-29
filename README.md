# Modern Headless CMS

A modern, lightweight headless CMS with a **Go (Gin)** backend and a **React 19 + TypeScript** frontend. Dynamic collections, a template library, a Directus-style REST content API with per-key rate limiting, webhook delivery with HMAC signing, a media/DAM library, an SEO suite, and role-based access control — all in a single deployable binary.

> ⚠️ **Before exposing this publicly.** Content lives in PostgreSQL and sessions are real JWTs signed with `JWT_SECRET` — the server refuses to boot without a real one (local development can opt into the published dev secret with `ALLOW_DEV_JWT_SECRET=1`). Set or clear `ADMIN_EMAIL`/`ADMIN_PASSWORD` (a leftover template value re-creates a public Admin account on every restart), and keep `DEV_HEADER_AUTH` off. See [DEPLOY-DOKPLOY.md](DEPLOY-DOKPLOY.md).

---

## Table of Contents

- [Features](#features)
- [Architecture](#architecture)
- [Tech Stack](#tech-stack)
- [Quick Start](#quick-start)
- [API Reference](#api-reference)
- [RBAC Roles](#rbac-roles)
- [API Keys & Rate Limiting](#api-keys--rate-limiting)
- [Webhooks](#webhooks)
- [AI Features](#ai-features)
- [Model Context Protocol (MCP)](#model-context-protocol-mcp)
- [SEO Suite](#seo-suite)
- [Project Structure](#project-structure)
- [Environment Variables](#environment-variables)
- [Roadmap & Known Limitations](#roadmap--known-limitations)

---

## Features

### Content Management
- **Dynamic collections** — define schemas at runtime with 10 field types (text, textarea, markdown, number, boolean, date, select, image, slug, JSON), defaults, placeholders, and validation hints
- **Directus-style REST API** — filtering by status, full-text search, sorting on any field, pagination, and sparse fieldsets (`?fields=title,seo`)
- **Batch operations** — bulk status updates and atomic bulk deletes with a single request
- **Template library** — ready-made collection blueprints (blog, products, docs, events) with seed content, one-click install
- **Import from a frontend URL** — point the CMS at an already-deployed frontend and it reads what that frontend actually exposes (HTML head, JSON-LD, sitemap, and the `/api/content/*` calls plus field names baked into its JS bundle) to propose collections, field types, confidence scores and the evidence behind each one. Nothing is created until you review and tick it; sample items are lifted from real pages as drafts
- **Draft → published → archived** workflow with automatic `publishedAt` timestamping

### API Infrastructure
- **Per-key rate limiting** — independent minute/hour/day windows per API key, collection-level scoping, breach counting, a live quota simulator, and standard `X-RateLimit-*` / `Retry-After` response headers
- **Webhooks** — subscribe endpoints to `content.create` / `content.update` / `content.delete` events filtered by collection; deliveries are signed with **HMAC-SHA256** (`X-CMS-Signature-256`), timeout-guarded, and fully logged (last 100 deliveries)
- **Built-in mock receiver** — test webhook wiring instantly without an external endpoint

### Media & SEO
- **Media library (DAM)** — upload via drag-and-drop or URL, folders, tagging, aspect-ratio detection, missing-alt-text auditing, and WebP conversion with savings estimates
- **SEO hub** — live SEO audit scoring, Google SERP preview, `sitemap.xml` and `robots.txt` generation, per-item JSON-LD structured data

### Platform
- **RBAC** — Admin / Editor / Viewer roles enforced on both client and server
- **AI assistance** — SEO metadata, content drafting, and media alt-text from **Gemini, OpenRouter or Alibaba Qwen**, plus optional refinement of imported schemas (names, descriptions, field types) that can never invent or drop a field. The provider, model and API key are set in **Settings → AI & Models** in the studio — no redeployment — and the key is stored encrypted; every AI feature falls back to a rule-based generator when no provider is configured
- **MCP server** — the same content, exposed to agents over the Model Context Protocol: a local `cms-mcp` binary for Claude Desktop / Cursor / Claude Code, and a streamable HTTP endpoint at `/api/mcp` for remote agents. Tools read and write content, and every call is bounded by the API key's role and collection scope
- **Single binary deployment** — the Go server serves the built SPA and the full API from one process

---

## Architecture

```
┌─────────────────────────────────────────────────────┐
│  Production (one process)                           │
│                                                     │
│  cms-server (Go binary, port 3000)                  │
│  ├── /api/*        REST API (Gin router)            │
│  ├── /assets/*     built frontend (dist/)           │
│  └── /*            SPA fallback (index.html)        │
└─────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────┐
│  Development (two processes)                        │
│                                                     │
│  Vite dev server (5173)  ──proxy /api──▶  cms-go    │
│  HMR + fast refresh                        :3000    │
└─────────────────────────────────────────────────────┘
```

All data lives in **PostgreSQL** (`cms-go/internal/store`): the schema is created automatically on first run and seed data is inserted only when tables are empty — never overwriting your content. Dynamic content fields are stored as `jsonb`, so the API accepts the same free-form payloads the React editor produces.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Backend | Go 1.27, [Gin](https://github.com/gin-gonic/gin), [pgx/v5](https://github.com/jackc/pgx) |
| Database | PostgreSQL 14+ (JSONB for dynamic fields) |
| Frontend | React 19, TypeScript (zero `any`), Vite 6, Tailwind CSS 4 |
| Animation | Motion (Framer Motion) |
| Icons | lucide-react |
| AI | Google Gemini, OpenRouter, Alibaba Qwen or Cloudflare Workers AI — chosen in Settings → AI & Models, with `AI_PROVIDER`/`GEMINI_API_KEY`/`OPENROUTER_API_KEY`/`QWEN_API_KEY`/`CLOUDFLARE_API_TOKEN` as deploy-time defaults (all optional). An Alibaba key is bound to the region that issued it and Workers AI is account-scoped, so the screen also takes an endpoint |

---

## Quick Start

### Prerequisites
- Go ≥ 1.23
- Node.js ≥ 20

### 1. Development (hot reload)

```bash
# Terminal 1 — Go API on :3000
npm run server:dev          # or: cd cms-go && go run .

# Terminal 2 — Vite dev server on :5173 (proxies /api → :3000)
npm run dev
```

Open http://localhost:5173.

### 2. Production (single binary)

```bash
npm run build               # builds the SPA into dist/
npm run server:build        # compiles cms-go/cms-server
npm run server:start        # serves API + SPA on :3000
```

Open http://localhost:3000.

### 3. PostgreSQL

The API needs a Postgres database. Defaults to `postgres://cms:cms_dev_password@localhost:5432/cms` (see [Environment Variables](#environment-variables)):

```sql
CREATE USER cms WITH PASSWORD 'cms_dev_password' CREATEDB;
CREATE DATABASE cms OWNER cms;
```

Schema + seed data are applied automatically on first start.

### 4. Optional: enable AI features

The intended path is the studio: sign in as an Admin, open **Settings → AI & Models**, pick a
provider (Gemini, OpenRouter or Alibaba Qwen), paste a key, choose a model, and press **Test connection**. Nothing
is redeployed and nothing is added to the environment.

```bash
# Or set a deploy-time default, e.g. to have AI ready before the first sign-in:
export AI_PROVIDER="openrouter"
export OPENROUTER_API_KEY="sk-or-v1-…"
export AI_MODEL="openai/gpt-4o-mini"   # optional; each provider has a default
```

Without either, all AI endpoints return deterministic rule-based results instead of erroring.

| Where | Wins when | Stored as |
|---|---|---|
| Settings → AI & Models | always, while usable | the key sealed with AES-256-GCM, under a key derived from `JWT_SECRET` |
| `AI_PROVIDER` + `OPENROUTER_API_KEY` / `GEMINI_API_KEY` / `QWEN_API_KEY` (+ `QWEN_API_BASE`) | nothing stored, or the stored key cannot be decrypted | plain environment variables |

Rotating `JWT_SECRET` therefore makes a stored key unreadable by design: the studio reports
`unreadable`, the deployment falls back to its environment, and the key is entered again. A key never
travels back out of the server — the API reports only that one is set, plus its last four characters.

---

## API Reference

Base URL: `http://localhost:3000/api`

| Method | Endpoint | Role | Description |
|---|---|---|---|
| GET | `/health` | — | Health check + capability flags |
| POST | `/auth/register` | — | Create an account (the role is assigned server-side, never from the body) |
| POST | `/auth/login` | — | Exchange email + password for a JWT (24 h) |
| GET | `/auth/oauth/:provider/start` | — | Start Google or GitHub sign-in (`provider` = `google` \| `github`); redirects to the provider |
| GET | `/auth/oauth/:provider/callback` | — | Provider redirect target; links/creates the account and redirects to the SPA with a one-time code |
| POST | `/auth/oauth/exchange` | — | Exchange the one-time OAuth code `{ code }` for a session JWT |
| GET | `/auth/me` | — | Session user + permission set (anonymous → Viewer Guest) |
| PUT | `/auth/password` | signed in | Change your own password |
| POST | `/auth/forgot-password` | — | Ask for a single-use reset link, emailed when `RESEND_API_KEY` is set (answers identically for unknown emails) |
| POST | `/auth/reset-password` | — | Spend a reset token: `{ token, newPassword }` |
| GET | `/auth/users` | Admin | List accounts |
| PUT | `/auth/users/:id/role` | Admin | Change a user's role (the last Admin cannot be demoted) |
| DELETE | `/auth/users/:id` | Admin | Delete an account (never yourself or the last Admin) |
| GET | `/collections` | — | List collection schemas |
| POST | `/collections` | Admin | Create a collection (optionally with `seedItems`) |
| PUT | `/collections/:id` | Admin | Update a collection |
| DELETE | `/collections/:id` | Admin | Delete a collection **and its content** |
| GET | `/content/:collection` | —¹ | List items — `?status=&search=&sort=&page=&limit=&fields=` |
| GET | `/content/:collection/:idOrSlug` | —¹ | Fetch a single item |
| POST | `/content/:collection` | Editor+ | Create an item |
| PUT | `/content/:collection/:id` | Editor+ | Update an item (deep-merges `data` and `seo`) |
| DELETE | `/content/:collection/:id` | Editor+ | Delete an item |
| POST | `/content/batch/status` | Editor+ | Bulk status update `{ ids, status }` |
| POST | `/content/batch/delete` | Editor+ | Bulk delete `{ ids }` |
| POST | `/content-batch/*` | Editor+ | Legacy aliases for the batch endpoints |
| GET | `/webhooks` | — | List webhook subscriptions |
| POST | `/webhooks` | Admin | Register a webhook |
| PUT | `/webhooks/:id` | Admin | Update a webhook |
| DELETE | `/webhooks/:id` | Admin | Delete a webhook |
| POST | `/webhooks/:id/test` | Admin | Send a signed test ping (synchronous) |
| GET | `/webhooks/deliveries` | — | Recent delivery logs (last 100) |
| DELETE | `/webhooks/deliveries` | Admin | Clear delivery logs |
| POST | `/webhooks/mock-receiver` | — | Built-in test receiver |
| GET | `/rate-limits/keys` | — | List API keys + live usage |
| POST | `/rate-limits/keys` | Admin | Issue a new API key |
| PUT | `/rate-limits/keys/:id` | Admin | Update limits/settings |
| DELETE | `/rate-limits/keys/:id` | Admin | Revoke a key |
| POST | `/rate-limits/keys/:id/reset` | Admin | Reset quota windows |
| POST | `/rate-limits/simulate` | — | Replay N requests against a key to preview 429s |
| GET | `/media` | — | List assets — `?search=&folder=&format=&seoAudit=&sortBy=` |
| POST | `/media` | Editor+ | Register an asset |
| PUT | `/media/:id` | Editor+ | Update title/alt/caption/folder/tags |
| DELETE | `/media/:id` | Editor+ | Delete an asset |
| POST | `/media/:id/convert-webp` | Editor+ | Mark/replace asset as WebP |
| POST | `/media/ai-alt-text` | Editor+ | Generate alt text (AI or rule-based) |
| GET | `/seo/sitemap.xml` | — | Sitemap of published, indexable items |
| GET | `/seo/robots.txt` | — | robots.txt with sitemap pointer |
| GET | `/settings/ai` | Admin | Which provider, model and source (database/environment/none) is in effect, plus the provider catalogue. Reports only whether a key is set, never the key |
| PUT | `/settings/ai` | Admin | Store provider, model and API key (`{ provider, model, apiKey }`); an omitted key keeps the stored one for the same provider |
| DELETE | `/settings/ai` | Admin | Forget the stored configuration and fall back to the environment |
| POST | `/settings/ai/test` | Admin | Test a draft or the live configuration against the provider (a tiny JSON probe) |
| GET | `/settings/ai/models` | Admin | Live model catalogue for a provider, with built-in suggestions as the fallback |
| POST | `/ai/seo-optimize` | Editor+ | Generate SEO metadata for content |
| POST | `/ai/generate-content` | Editor+ | Generate article draft/summary/SEO |
| GET | `/keys/whoami` | API key | Which key is this: its name, role, scope and live quota. Key-only — a session token is refused |
| POST | `/mcp` | API key | Model Context Protocol (streamable HTTP) |
| POST | `/introspect/scan` | Admin | Scan a deployed frontend URL and propose a schema (`{ url, useAi? }`) — read-only, creates nothing |

¹ An API key is a scoped credential, not just a public-read token: it carries a **role** (viewer / editor / admin) as well as its collection scope, and it is accepted as `x-api-key`, `?apiKey=`, or a Bearer token. Every route enforces it in one place, so a key cannot reach one endpoint under weaker rules than another, and the request is charged to the key's quota once. A Bearer value that is neither a valid key nor a valid session is rejected with 401 rather than ignored — an expired session must not look like a missing privilege.

### Authentication

Sessions are JWTs (HS256, 24 h, signed with `JWT_SECRET`). Log in, then send `Authorization: Bearer <token>`:

```bash
TOKEN=$(curl -s -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","password":"..."}' | jq -r '.data.token')

curl -X POST http://localhost:3000/api/content/articles \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"data": {"title": "Hello Go", "excerpt": "First post"}, "status": "published"}'
```

The status code tells a client what to do next, which matters because a session that quietly degrades to an anonymous Viewer is indistinguishable from a permission problem:

| Status | `code` | Meaning |
|---|---|---|
| 401 | `unauthenticated` | No `Authorization` header at all — sign in |
| 401 | `token_expired` | Signature verified but `exp` has passed — sign in again |
| 401 | `invalid_token` | Bad signature or malformed token — stop sending it |
| 403 | — | Signed in, but the account's role lacks the privilege; `currentRole` names the active role |

A token that was presented but does not verify is always **401**; requests with no header at all stay anonymous (`/auth/me` answers the Viewer Guest and public reads keep working). 401 responses also carry `WWW-Authenticate: Bearer error="..."` per RFC 6750.

### Social sign-in (Google / GitHub)

Set both credentials for a provider and its button appears on the sign-in and registration screens; leave either unset and the provider stays hidden. Register these exact callback URLs in the provider consoles:

```bash
GOOGLE_CLIENT_ID="…apps.googleusercontent.com"
GOOGLE_CLIENT_SECRET="…"
GITHUB_CLIENT_ID="…"
GITHUB_CLIENT_SECRET="…"
APP_URL="https://cms.example.com"   # callbacks become <APP_URL>/api/auth/oauth/<provider>/callback
```

The flow uses the OAuth 2.0 authorization-code grant with a short-lived HttpOnly `state` cookie (CSRF protection) and requires a provider-verified email address. An existing account with that verified email is linked to the identity; an unverified pre-registration is claimed (its password is neutralised and its other sessions revoked); otherwise a new verified account with its own workspace is created. After the callback the browser receives a single-use, two-minute code in the URL fragment, which `POST /api/auth/oauth/exchange` swaps for the normal session JWT. `GET /api/health` reports configured providers under `capabilities.oauth`.

### Password reset

A forgotten password is recovered with a single-use link. Delivery depends on one variable:

```bash
# Email through Resend (https://resend.com) — what a real deployment wants.
RESEND_API_KEY="re_…"
MAIL_FROM="Studio <cms@your-domain.com>"   # must be verified with Resend

curl -X POST http://localhost:3000/api/auth/forgot-password \
  -H 'Content-Type: application/json' -d '{"email":"you@example.com"}'

# → { "success": true, "data": { "delivery": "email", "expiresInMinutes": 30, ... } }
```

`GET /api/health` reports which transport is live under `capabilities.mail` (`resend`, or `none`), and the studio's recovery screen words its next steps from that — it never promises an email a deployment cannot send.

With no `RESEND_API_KEY` the link is written to the **server log** instead, where the operator reads it (Dokploy's log view, `docker logs`, journald):

```bash
# → { "success": true, "data": { "delivery": "server-log", "expiresInMinutes": 30, ... } }
# docker logs <container> | grep password-reset
# [password-reset] link for you@example.com (single use, valid 30m0s): http://…/reset-password?token=…
```

The email itself is a designed document rather than a styled paragraph: the studio's editorial palette on a paper card, a serif headline, monospace labels, a table-based ink button and the single red accent used as a marker. It is layout-table based and inline-styled so it survives Outlook and Gmail, carries its own dark-mode palette (`prefers-color-scheme`, which resolves to the studio's `ink paper, paper ink` tokens), flexes down to a 390px phone without overflowing, and is entirely self-contained — no images, no tracking pixel, no external CSS, so the reset link is the only thing that leaves the server. `cms-go/internal/handlers/reset_email_test.go` pins that design (including escaping the link and the recipient address, both of which are attacker-influenceable) and suite 16 re-checks it through the payload Resend actually received.

The log is also the fallback when the provider rejects a message, so a Resend outage can never lock the owner out: the reason is logged and the link still lands somewhere reachable. `MAIL_FROM` defaults to Resend's shared testing sender (`onboarding@resend.dev`), which only delivers to the address that owns the API key — set a verified domain before going live. `RESEND_API_BASE` overrides the API host, which is how the end-to-end suite points the client at a local stand-in.

Open the link and the studio walks through setting a new password (`/reset-password?token=…`). The same thing over the API:

```bash
curl -X POST http://localhost:3000/api/auth/reset-password \
  -H 'Content-Type: application/json' \
  -d '{"token":"…","newPassword":"a-long-enough-one"}'
```

| Property | How it is enforced |
|---|---|
| Single use | The row is claimed atomically (`UPDATE … WHERE used_at IS NULL`), so a replay is 401 |
| Only a digest is stored | The plaintext token exists exactly once — in the log line; the table holds its SHA-256 |
| Expires in 30 minutes | Checked by the database (`expires_at > now()`), not by the handler's clock |
| No user directory | Unknown, throttled and real emails receive byte-identical answers, and the response never carries the token |
| One live link at a time | A successful reset invalidates every other pending link for that account |
| No wasted links | The new password is validated **before** the token is spent, so a rejected password does not burn it |
| 401, not 403 | Invalid, already used and expired are deliberately one answer (`code: invalid_reset_token`); separating them would let a caller probe tokens |

Two limits worth knowing: **a reset does not revoke sessions already issued** (sessions are stateless JWTs), so a stolen token stays valid until it expires — rotating `JWT_SECRET` is what invalidates them, while `PUT /auth/password` remains the way to change a password you still know. And **email is best-effort**: a send failure is logged and retried by nobody, so the operator should still watch for the `[password-reset] … failed` line if users report missing messages.

### Example

```bash
# List published articles, newest first, sparse fields
curl "http://localhost:3000/api/content/articles?status=published&sort=createdAt:desc&fields=title,excerpt,seo&limit=10"

# Create an item (fires content.create webhooks) — needs an Editor or Admin token
curl -X POST http://localhost:3000/api/content/articles \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{"data": {"title": "Hello Go", "excerpt": "First post"}, "status": "published"}'

# Batch publish
curl -X POST http://localhost:3000/api/content/batch/status \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{"ids": ["art_1", "art_2"], "status": "published"}'
```

All responses share a consistent envelope:

```json
{ "success": true, "data": ..., "meta": { "total": 1, "page": 1, "limit": 50, "pageCount": 1 } }
```

Errors: `{ "success": false, "error": "..." }` with proper HTTP status codes (400, 401, 403, 404, 409, 429, 502).

---

## RBAC Roles

Roles come from the verified JWT session — per user, assigned server-side — and never from a client-supplied header. A request without a token is an anonymous Viewer, so the default is least privilege rather than Admin. The frontend attaches the token automatically via `authFetch` and hides UI the active role cannot use; on a 401 it drops the session and returns to the landing page.

| Capability | Admin | Editor | Viewer |
|---|---|---|---|
| Read all content & settings | ✅ | ✅ | ✅ |
| Create / edit / delete content | ✅ | ✅ | ❌ |
| Batch operations | ✅ | ✅ | ❌ |
| Media management | ✅ | ✅ | ❌ |
| AI generation | ✅ | ✅ | ❌ |
| Manage collections (schema) | ✅ | ❌ | ❌ |
| Manage webhooks | ✅ | ❌ | ❌ |
| Issue / revoke API keys | ✅ | ❌ | ❌ |

```bash
# A signed-in Viewer hitting an Admin-only route
curl -X POST http://localhost:3000/api/collections \
  -H "Authorization: Bearer $VIEWER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name": "X", "slug": "x"}'
# → 403 { "error": "Forbidden: Action requires Admin privileges. ..." }

# The same call with no token at all
curl -X POST http://localhost:3000/api/collections \
  -H "Content-Type: application/json" \
  -d '{"name": "X", "slug": "x"}'
# → 401 { "code": "unauthenticated", "error": "Authentication required: ..." }
```

Granular permissions narrow Editor/Viewer per collection (Admin always has
full access): `GET/PUT /api/permissions` (Admin only) sets read/create/
update/delete plus an optional field allowlist per role and collection.
No rule means role defaults; `{"reset": true}` removes a rule. Rules govern
signed-in users and API keys, never anonymous public reads. The studio
matrix lives at the bottom of the Users screen.

Relations connect collections: a `relation` field points at a target
collection and stores target slug(s) — one string, or a list with
`"many": true`. Writes verify targets exist. Reads accept
`?populate=field1,field2` (or `populate=*`) to embed target items
(`{id, slug, status, collectionSlug, data}`) in one bulk query per field;
public readers only receive published targets, others become `null`.

---

## API Keys & Rate Limiting

Keys are prefixed by environment: `cms_live_*` (production) or `cms_test_*` (otherwise).

Each key carries a **role**, in the same vocabulary users have:

- **`viewer`** (default) — read only. Safe to hand to a build, a dashboard, or a reader agent
- **`editor`** — may create, update, publish and delete content, and may use the AI endpoints
- **`admin`** — everything, including schema and key management

The role is set in the studio's **API → Rate Limits** tab (or `POST /api/rate-limits/keys` with `{"role":"editor"}`), shown as a badge on each key, and can be changed at any time. Asking for a role that does not exist is a `400`, never a silent downgrade — an operator who asked for a writer must not be handed a read-only key.

Each key also carries independent **minute / hour / day** request windows plus:

- **Collection scope** — `["*"]` or an explicit allowlist; out-of-scope requests return `403`
- **Breach counting** — every 429 increments the key's breach counter (visible in the UI)
- **Lazy window resets** — counters reset automatically when their window elapses

Responses on key-authenticated content reads include standard headers:

```
X-RateLimit-Limit: 120
X-RateLimit-Remaining: 117
X-RateLimit-Reset: 2026-09-09T18:12:32Z
Retry-After: 12          # only on 429
```

Use the **Rate Limits Studio** in the UI (or `POST /api/rate-limits/simulate`) to burst-test a key and watch 429 behavior live.

---

## Webhooks

### Subscribing

Register a webhook with an optional signing secret and event/collection filters:

```bash
curl -X POST http://localhost:3000/api/webhooks \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "name": "Next.js ISR Revalidator",
    "url": "https://mysite.com/api/revalidate",
    "events": ["content.create", "content.update"],
    "collections": ["articles"],
    "secret": "whsec_my_shared_secret"
  }'
```

### Payload

```json
{
  "event": "content.create",
  "timestamp": "2026-09-10T01:03:57Z",
  "collection": "articles",
  "data": { "id": "item_...", "slug": "hello-go", "data": { "title": "Hello Go" }, "...": "..." }
}
```

### Verifying signatures

Compute HMAC-SHA256 of the **raw request body** with your secret and compare it to `X-CMS-Signature-256`:

```js
const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
if (req.headers['x-cms-signature-256'] !== expected) return res.status(401).end();
```

Delivery metadata also arrives via `X-CMS-Event` and `X-CMS-Delivery` headers. Every attempt (success or failure, with status code, duration, and truncated response body) is recorded in `GET /api/webhooks/deliveries`.

Relative URLs (e.g. `/api/webhooks/mock-receiver`) are resolved against the server itself — great for instant sandbox testing.

---

## AI Features

All AI endpoints follow the same contract:

- **With a provider configured** (studio, or a deploy-time default) — content is sent to Gemini,
  OpenRouter or Alibaba Qwen, whichever is in effect, with a strict JSON response schema
- **Without the key** — a deterministic rule-based generator produces sensible metadata/drafts, tagged
  `source: "smart_fallback"` with `reason: "not_configured"`
- **On API failure** — graceful fallback, tagged `source: "smart_fallback"` with `reason: "provider_error"`
  (or `invalid_response`), plus the provider's name and its own words, so a degraded answer is never
  mistaken for a bad model
- **While it waits** — a generation is not streamed, so the server writes a newline every
  `AI_HEARTBEAT_SECONDS` (default 10) to keep the connection visibly alive; a proxy in front would
  otherwise cut a healthy request (Cloudflare gives an origin 100 seconds) and the studio would
  receive an HTML error page instead of JSON

| Endpoint | Generates |
|---|---|
| `POST /api/ai/seo-optimize` | Meta title (50–60 chars), meta description (120–155), focus keyword, JSON-LD, recommendations |
| `POST /api/ai/generate-content` | Full markdown draft, excerpt, SEO meta, read time, key takeaways |
| `POST /api/media/ai-alt-text` | WCAG-conscious alt text, editorial caption, tags, SEO advice |

---

## SDK & Documentation

Official clients, all zero-dependency: [TypeScript](sdk/README.md)
(`npm install @apex-cms/sdk`), [Python](sdk-python/README.md)
(`pip install apex-cms`), [PHP](sdk-php/README.md)
(`composer require apex-cms/sdk`), and [Go](sdk-go/README.md)
(`go get github.com/lerryleer33/Modern-headless-CMS/sdk-go`).
Open `/docs` on any running Apex deployment, or browse the [documentation in this repository](docs/README.md). The guides cover getting
started, content API, relations, permissions, media transforms,
GraphQL, forms/comments/analytics, webhooks & hooks, AI, MCP, backup,
deployment, and the complete API reference.

## GraphQL

`POST /api/graphql` with `{"query": "...", "variables": {...}}` reads the same
content as REST: `collections`, `content(collection, limit, offset, search, status)`
and `item(collection, slug)`, with aliases, variables and nested selection
(`data { title }`, `seo { metaTitle }`). Anonymous and Viewer identities only
see published content. Mutations, fragments, directives and introspection are
not supported — writes go through REST or MCP. API keys restricted to specific
collections cannot use GraphQL yet; use an unrestricted Viewer key or REST.

## Model Context Protocol (MCP)

The CMS can act as an [MCP](https://modelcontextprotocol.io) server, so an agent can read and change content directly: "publish the three work items that are still drafts" becomes a tool call instead of a script.

Tools are a layer over the HTTP API, not over the database. That is the whole design: a tool call passes through the same authentication, role checks, collection scope and rate limiting as any other API call, so an agent can never do something the API would refuse.

### Two transports

**stdio** — for a client running on your machine (Claude Desktop, Cursor, Claude Code). The binary ships with the repo:

```bash
go build -o cms-mcp ./cms-go/cmd/cms-mcp
export CMS_URL="https://cms.example.com"
export CMS_API_KEY="cms_live_…"      # an editor-role key is needed to write
./cms-mcp
```

Point a client at it:

```json
{
  "mcpServers": {
    "apex-cms": {
      "command": "/usr/local/bin/cms-mcp",
      "env": { "CMS_URL": "https://cms.example.com", "CMS_API_KEY": "cms_live_…" }
    }
  }
}
```

`cms-mcp` verifies the key before it speaks the protocol and reports what it is on stderr (`connected to … as "Editor key" (editor)`). An MCP client only ever says "server exited", so the diagnosis — wrong URL, revoked key, read-only key — has to happen before the handshake.

**Streamable HTTP** — for agents that cannot run a local process. Same domain as the API, so no extra port or certificate:

```bash
curl -s https://cms.example.com/api/mcp \
  -H "x-api-key: cms_live_…" -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

The endpoint is key-only: a session JWT is refused, even an Admin's, because a machine identity has to be a named, scoped, revocable thing. Requests are stateless — each one carries its own key and builds the tools that key is allowed to use, so a session id is never a bearer credential.

### Tools

| Tool | What it does | Notes |
|---|---|---|
| `cms_status` | Version, active capabilities, item counts | read-only |
| `list_collections` | Collections and the fields they define | read this before writing |
| `list_content` | Compact table of items (id, title, slug, status, updated) | `status` / `search` / `limit` filters |
| `get_content` | One item in full | id or slug |
| `list_media` | Uploaded assets with URLs and alt text | read-only |
| `create_content` | Create an item | starts as a draft |
| `update_content` | Change fields of an item | versioned; fields you omit are untouched |
| `publish_content` | Move between draft / published / archived | or schedule with `publishAt` |
| `delete_content` | Move an item to the trash | recoverable, flagged destructive |
| `optimize_seo` | SEO metadata from the configured provider | falls back to the rule-based generator |
| `upload_media` | Add an image/PDF from a public URL or base64 bytes | AI writes alt text when omitted; same validation as studio upload |
| `translate_content` | Translate field texts ID<->EN | markdown/URLs/code preserved; apply with update_content |

Workspace backup lives in Settings: one JSON document with collection schemas, all content and media metadata (never users, API keys or AI keys). Import merges by slug and never deletes, so the same file is safe to import twice; media files stay in storage and their URLs travel with the metadata. The API is `GET /api/backup/export` and `POST /api/backup/import`, Admin only.

Website forms post JSON to `POST /api/forms/<form-name>` (public, throttled per IP, honeypot field `_gotcha`); messages land in the studio Inbox tab and fan out to webhooks subscribed to `form.submit`. Tenants add `?workspace=ws_<id>`.

### What is enforced, and what is not

- The key's **role** decides whether write tools exist at all for that caller: a `viewer` key gets a refusal that names the role it needs, not a mystery 403.
- The key's **collection scope** decides which collections it may touch, and the refusal says so.
- A tool call is charged to the key's quota **once** per MCP request, not once per underlying API call.
- Failures come back as tool errors with the API's own wording (`Collection does not exist`), not as protocol errors — the model can correct itself.

Not there yet: resources and prompts (only tools), no per-tool audit trail beyond the API's own logs, and no OAuth — a key is the only credential.

---

## SEO Suite

- **Live audit scoring** (0–100) in the editor — title/meta lengths, keyword presence, slug hygiene, robots directives
- **Google SERP preview** — pixel-faithful search-result rendering with fallbacks to content fields
- **`GET /api/seo/sitemap.xml`** — all published items; honors `noindex` in robots metadata, canonical URLs, and a `0.9` priority boost for featured content. Set `APP_URL` for absolute canonical links.
- **`GET /api/seo/robots.txt`** — sensible defaults with a sitemap pointer

---

## Project Structure

```
.
├── cms-go/                        # Go backend (module: moderncms)
│   ├── main.go                    # Router wiring, CORS, static serving
│   └── internal/
│       ├── store/                 # Domain types, queries, schema, in-memory store
│       │   └── seed/              # Embedded seed data (JSON)
│       ├── auth/                  # bcrypt, JWT sessions, reset-token primitives
│       ├── storage/               # Media backends (local disk, S3/MinIO)
│       ├── middleware/            # RBAC role resolution & enforcement
│       ├── ratelimit/             # Tiered window limiter
│       ├── webhook/               # Signed delivery & dispatch
│       └── handlers/              # HTTP handlers by domain
│           ├── system.go          #   health, auth/me, collections
│           ├── auth.go            #   register, login, me, password, reset
│           ├── content.go         #   content CRUD + batch
│           ├── webhooks.go        #   webhook CRUD, test ping, logs
│           ├── ratelimits.go      #   API key management + simulator
│           ├── media.go           #   DAM
│           ├── seo.go             #   sitemap, robots, AI endpoints
│           ├── ai_settings.go     #   provider/model/key resolution + settings API
│           └── util.go            #   merge/coerce/projection helpers
├── src/                           # React frontend
│   ├── App.tsx                    # Shell, view routing, data orchestration
│   ├── types.ts                   # Shared domain types (zero any)
│   ├── utils/                     # seoAuditor, fieldValue coercion helpers
│   ├── context/AuthContext.tsx    # Role state + authFetch
│   ├── routes.ts                  # URL ↔ screen mapping (incl. reset links)
│   ├── data/                      # Initial/collection template data
│   └── components/                # 17 feature components (studio, editor,
│                                  #   webhooks, media, SEO, API explorer, …)
├── package.json                   # npm scripts for both stacks
└── vite.config.ts                 # React + Tailwind, /api proxy → :3000
```

---

## Environment Variables

| Variable | Required | Purpose |
|---|---|---|
| `AI_PROVIDER` | No | Deploy-time default provider: `gemini`, `openrouter`, `qwen` or `cloudflare`. Empty infers it from whichever key is set |
| `AI_MODEL` | No | Deploy-time default model id |
| `QWEN_API_KEY` | No | Alibaba Model Studio (Qwen) key; `DASHSCOPE_API_KEY` is accepted as well, and the value stored in the studio wins over both |
| `QWEN_API_BASE` | No | Model Studio endpoint for the region the key was created in. Alibaba keys do not work across regions, and the studio's **Base URL** field overrides this without a redeploy |
| `GEMINI_API_KEY` | No | Gemini key; the value stored in the studio wins over it |
| `OPENROUTER_API_KEY` | No | OpenRouter key; the value stored in the studio wins over it |
| `CLOUDFLARE_API_TOKEN` | No | Cloudflare Workers AI token (`CLOUDFLARE_API_KEY` accepted too); the value stored in the studio wins over it |
| `CLOUDFLARE_ACCOUNT_ID` | No | Cloudflare account id; builds the account-scoped Workers AI endpoint when no base URL is stored |
| `OPENROUTER_API_BASE`, `GEMINI_API_BASE`, `CLOUDFLARE_API_BASE` | No | Override the provider API hosts (proxies, the e2e suite's stand-ins) |
| `APP_URL` | With email / OAuth | Public base URL used in `sitemap.xml` / `robots.txt`, emailed reset/verification links, and OAuth callback URLs. Required when `RESEND_API_KEY` is set — emailed links are never built from the request Host header. Derived from the request host if unset and email/OAuth are off |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | No | Google OAuth 2.0 sign-in. Both must be real values; the Google button appears only when they are. Redirect URI: `<APP_URL>/api/auth/oauth/google/callback` |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | No | GitHub OAuth App sign-in. Both must be real values; the GitHub button appears only when they are. Redirect URI: `<APP_URL>/api/auth/oauth/github/callback` |
| `GOOGLE_REDIRECT_URI`, `GITHUB_REDIRECT_URI` | No | Explicit callback URL override when it differs from `<APP_URL>/api/auth/oauth/<provider>/callback` |
| `TRUSTED_PROXIES` | No | Comma-separated proxy IPs/CIDRs whose `X-Forwarded-*` headers may be believed (client IP for auth throttling, forwarded proto). Unset = forwarded headers are ignored |
| `PGHOST` | No | PostgreSQL host (default `localhost`) |
| `PGPORT` | No | PostgreSQL port (default `5432`) |
| `PGUSER` | No | Database user (default `cms`) |
| `PGPASSWORD` | No | Database password (default `cms_dev_password`) |
| `PGDATABASE` | No | Database name (default `cms`) |

---

## Roadmap & Known Limitations

This project is a feature-rich boilerplate, not yet a hardened production system:

- **Reset links are delivered through the server log.** `POST /api/auth/forgot-password` mints a single-use link, but with no mail server configured it is written to the log for the operator to relay. Swap in an email provider for real self-service, and consider recording a password-changed-at timestamp so a reset can revoke sessions that were already issued.
- **No pagination cap or query cost limits** on list endpoints.
- **One deployment, one tenant.** There is no workspace or organisation boundary; every account sees every collection it has the role for.

Coverage today: `go test ./...` for the scanner, storage, auth middleware, the reset-token primitives, the Resend client and the deploy env contract (every variable promised in `.env.deploy.example` must be forwarded by `docker-compose.dokploy.yml`, because compose only passes the names its `environment:` block lists), plus 17 end-to-end suites (`cms-go/e2e/run.sh`) covering auth/RBAC, content, webhooks, rate limits, media (local + S3), SEO/AI, scheduling, versioning, trash, schema import, SPA persistence, introspection, password reset, email delivery through a stand-in Resend endpoint, and AI provider settings against stand-ins for both providers.

Contributions welcome — pick an item above or open an issue with your own idea.

---

## License

SPDX-License-Identifier: Apache-2.0
