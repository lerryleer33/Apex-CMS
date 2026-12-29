# API reference

Envelope `{ success, data, meta?, error? }`. Auth: `Authorization:
Bearer <JWT>` (studio) or `x-api-key: cms_live_…`. Roles: Admin >
Editor > Viewer; anonymous = Viewer (published only).

## Content & schema
| Method | Path | Role |
|---|---|---|
| GET | `/api/collections` | any |
| POST/PUT/DELETE | `/api/collections[/:id]` | Admin |
| GET | `/api/content` | any (not restricted keys) |
| GET | `/api/content/:collection` | any |
| GET | `/api/content/:collection/:idOrSlug` | any |
| POST | `/api/content/:collection` | Editor+ |
| PUT/DELETE | `/api/content/:collection/:id` | Editor+ |
| POST | `/api/content/batch/status` · `/batch/delete` | Editor+ |
| GET | `/api/revisions/:itemId` | Editor+ |
| GET/DELETE | `/api/trash[/:id]` | Editor+ |

## Media
| GET | `/api/media` | signed-in |
| POST | `/api/media/upload` · `/api/media/import` · `/api/media` | Editor+ |
| PUT/DELETE | `/api/media/:id` | Editor+ |
| GET | `/api/media/transform?id=&w=&h=&fit=&q=&format=` | public |

## Engagement
| POST | `/api/forms/:form` | public (throttled) |
| GET/PUT/DELETE | `/api/form-submissions[/:id]` | Editor+ |
| POST/GET | `/api/comments/:collection/:slug` | public |
| GET/PUT/DELETE | `/api/comments[/:id]` | Editor+ |
| POST | `/api/analytics/view` | public (throttled) |
| GET | `/api/analytics/summary?days=` | Editor+ |

## Admin & integrations
| GET/PUT | `/api/permissions` | Admin |
| GET/POST/PUT/DELETE | `/api/webhooks[/:id]`, `/api/hooks[/:id]` | Admin |
| GET/POST | `/api/backup/export` · `/api/backup/import` | Admin |
| POST | `/api/graphql` | any (not restricted keys) |
| POST | `/api/mcp` | API key |
| POST | `/api/ai/translate`, AI generate/SEO endpoints | Editor+ |
| GET | `/api/seo/sitemap.xml` · `/api/seo/robots.txt` (`?workspace=`) | public |
| GET | `/api/health` | public |
| POST | `/api/auth/register|login|invites|mfa/*` | varies |
