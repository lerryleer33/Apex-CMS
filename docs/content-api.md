# Content API

Base: `/api/content/:collection`. Anonymous and Viewer identities only
see `published` items; Editor/Admin see everything. Responses use the
envelope `{ success, data, meta? }`.

## List

```
GET /api/content/posts?status=published&search=rust&sort=createdAt:desc&limit=20&page=1&populate=author&fields=title,excerpt
```

- `status` draft|published|archived (public readers are forced to published)
- `search` matches title/name/excerpt/summary/slug/focus keyword
- `sort` `createdAt|updatedAt|status|slug` or a data field, `:desc` suffix
- `limit` 1–200 (default 50), `page` from 1; `meta` carries total/pageCount
- `populate` embeds relation targets — see [Relations](relations.md)
- `fields` projects data keys

`GET /api/content` returns every item in the workspace in one query
(studio use; restricted API keys cannot use it).

## Get / create / update / delete

```
GET    /api/content/posts/:idOrSlug?populate=*
POST   /api/content/posts            { data, status?, slug?, publishAt? }
PUT    /api/content/posts/:id        { data?, status?, slug?, publishAt? }
DELETE /api/content/posts/:id        → moves to trash
POST   /api/content/batch/status     { ids, status }   (max 500)
POST   /api/content/batch/delete     { ids }           (max 500)
```

Writes are validated against the collection schema: JSON types must
match field types, select values must be defined options, required
fields must be filled when publishing, relation slugs must exist.
Drafts may be incomplete. `publishAt` on a draft schedules automatic
publishing. Every update stores a revision; restore via
`GET /api/revisions/:collection/:id` lists revisions. Restore from the Studio History tab or use `POST /api/revisions/:collection/:id/:revisionId/restore`.

Anonymous published reads carry `Cache-Control: public, s-maxage=60,
stale-while-revalidate=300` and gzip — put a CDN in front for edge
caching (Cloudflare needs a Cache Rule for `/api/content/*`).
