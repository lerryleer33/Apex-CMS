# Forms, comments, analytics

## Forms

Point any HTML form or fetch at `POST /api/forms/:formName` with a JSON
object (max 64 KB, 50 fields). Submissions land in the studio **Inbox**
(new/read/archived), fire the `form.submit` webhook, and are
honeypot-protected: a filled `_gotcha` or `website` field gets a fake
success and is discarded. Multi-tenant: append `?workspace=ws_<id>`
(the studio snippet includes it automatically).

## Comments

```
POST /api/comments/:collection/:slug   { authorName, authorEmail?, body, parentId? }
GET  /api/comments/:collection/:slug   → approved comments (no email/IP)
```

New comments are `pending` (link-heavy ones go to `spam`) and fire
`comment.create`. Moderate in the studio **Komentar** tab; approved
comments disappear automatically if the article is unpublished.

## Analytics

Privacy-friendly pageviews, no cookies, no raw IPs (daily-rotating
visitor hash):

```bash
curl -X POST https://your-cms.example/api/analytics/view \
  -H 'Content-Type: application/json' \
  -d '{"path":"/blog/hello","collectionSlug":"posts","itemSlug":"hello"}'
```

The studio **Analytics** tab shows views, daily uniques, top pages and
referrers for 7/30/90 days. Rows older than
`ANALYTICS_RETENTION_DAYS` (default 365) are pruned automatically.
