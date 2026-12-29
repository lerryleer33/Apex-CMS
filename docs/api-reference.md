# API reference

Use the base URL of your deployment followed by `/api`. Most REST responses use `{ success, data, meta?, error? }`. Send JSON bodies with `Content-Type: application/json`. GraphQL, MCP, media transforms, sitemap, and robots responses follow their respective formats.

Send `Authorization: Bearer <JWT>` for a Studio session or `x-api-key: cms_live_…` for an API key. Anonymous and Viewer requests can read published entries. **Editor+** means Editor or Admin. See [Permissions](permissions.md) for collection rules and key restrictions.

## Health and authentication

| Method | Path | Access |
|---|---|---|
| GET | `/api/health` | Public |
| POST | `/api/auth/register`, `/api/auth/login` | Public |
| POST | `/api/auth/verify-email`, `/api/auth/resend-verification` | Public |
| POST | `/api/auth/forgot-password`, `/api/auth/reset-password` | Public |
| GET | `/api/auth/me` | Session |
| PUT | `/api/auth/password` | Session |
| POST | `/api/auth/mfa/setup`, `/api/auth/mfa/enable`, `/api/auth/mfa/disable` | Session |
| GET, POST | `/api/auth/invites` | Admin |
| DELETE | `/api/auth/invites/:id` | Admin |
| GET | `/api/auth/users` | Admin |
| PUT | `/api/auth/users/:id/role` | Admin |
| DELETE | `/api/auth/users/:id` | Admin |

## Content and schema

See [Content API](content-api.md) for filters, pagination, and write payloads.

| Method | Path | Access |
|---|---|---|
| GET, POST | `/api/collections` | GET public, POST Admin |
| PUT, DELETE | `/api/collections/:id` | Admin |
| GET | `/api/content` | Public or unrestricted key |
| GET, POST | `/api/content/:collection` | GET public, POST Editor+ |
| GET | `/api/content/:collection/:idOrSlug` | Public |
| PUT, DELETE | `/api/content/:collection/:id` | Editor+ |
| POST | `/api/content/batch/status`, `/api/content/batch/delete` | Editor+ |
| GET | `/api/revisions/:collection/:id` | Editor+ |
| POST | `/api/revisions/:collection/:id/:revisionId/restore` | Editor+ |
| GET | `/api/trash` | Editor+ |
| POST | `/api/trash/:id/restore`, `/api/trash/purge-expired` | Editor+ |
| DELETE | `/api/trash/:id` | Editor+ |
| POST | `/api/trash/empty` | Admin |
| POST | `/api/introspect/scan` | Admin |

## Media and SEO

See [Media](media.md) for import and image transform parameters.

| Method | Path | Access |
|---|---|---|
| GET | `/api/media` | Authenticated |
| POST | `/api/media`, `/api/media/upload`, `/api/media/import`, `/api/media/ai-alt-text` | Editor+ |
| PUT, DELETE | `/api/media/:id` | Editor+ |
| POST | `/api/media/:id/convert-webp` | Editor+ |
| GET | `/api/media/transform` | Public |
| GET | `/api/seo/sitemap.xml`, `/api/seo/robots.txt` | Public |

## Engagement

| Method | Path | Access |
|---|---|---|
| POST | `/api/forms/:form` | Public |
| GET | `/api/form-submissions` | Editor+ |
| PUT, DELETE | `/api/form-submissions/:id` | Editor+ |
| GET, POST | `/api/comments/:collection/:slug` | Public |
| GET | `/api/comments` | Editor+ |
| PUT, DELETE | `/api/comments/:id` | Editor+ |
| POST | `/api/analytics/view` | Public |
| GET | `/api/analytics/summary` | Editor+ |

## Integrations and administration

| Method | Path | Access |
|---|---|---|
| POST | `/api/graphql` | Public or unrestricted key |
| POST | `/api/mcp` | API key |
| GET | `/api/keys/whoami` | API key |
| GET, PUT | `/api/permissions` | Admin |
| GET, POST | `/api/rate-limits/keys` | Admin |
| PUT, DELETE | `/api/rate-limits/keys/:id` | Admin |
| POST | `/api/rate-limits/keys/:id/reset`, `/api/rate-limits/simulate` | Admin |
| GET, POST | `/api/webhooks`, `/api/hooks` | Admin |
| PUT, DELETE | `/api/webhooks/:id`, `/api/hooks/:id` | Admin |
| GET, DELETE | `/api/webhooks/deliveries` | Admin |
| POST | `/api/webhooks/:id/test` | Admin |
| POST | `/api/webhooks/mock-receiver` | Public demo receiver |
| GET | `/api/backup/export` | Admin |
| POST | `/api/backup/import` | Admin |
| GET, PUT, DELETE | `/api/settings/ai` | Admin |
| POST | `/api/settings/ai/test`, `/api/settings/ai/models` | Admin |
| POST | `/api/ai/translate`, `/api/ai/generate-content`, `/api/ai/seo-optimize` | Editor+ |

## Common error responses

| Status | Meaning |
|---|---|
| 400 | Invalid request syntax or parameters |
| 401 | Missing, expired, or invalid credentials |
| 403 | Role or scope does not allow access |
| 404 | Resource or route unavailable |
| 422 | Payload failed validation |
| 429 | Request limit reached |
| 503 | Service or required provider unavailable |
