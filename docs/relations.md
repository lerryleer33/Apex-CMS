# Relations

A `relation` field points at another collection. In **Schema → Add
field → Relation**, pick the target collection and whether it holds
many items. Values store target **slugs**: one string, or a JSON list
when Many is on.

```json
{ "title": "Halo", "author": "rani", "tags": ["go", "cms"] }
```

Writes verify every slug exists in the target collection (422
otherwise). The editor shows a dropdown (single) or chip picker (many).

## Populate

```
GET /api/content/posts?populate=author,tags
GET /api/content/posts/halo?populate=*
```

Relation values are replaced with embedded items
`{ id, slug, status, collectionSlug, data }`, loaded in one bulk query
per relation field. Public readers only receive **published** targets;
missing or unpublished targets become `null`. Without `populate`, raw
slugs are returned.
