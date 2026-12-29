# Webhooks & plugin hooks

## Webhooks (after the fact)

Subscribe an HTTPS endpoint to `content.create`, `content.update`,
`content.delete`, `form.submit`, or `comment.create`, optionally
scoped to collections. Payloads are signed
`X-CMS-Signature: sha256=<HMAC>` with your secret; deliveries retry up
to 5 times with backoff and are logged in the studio. Private/loopback
URLs are rejected (SSRF guard), except the built-in mock receiver.

## Plugin hooks (before save)

Synchronous filters that can transform or reject content before it is
stored. Admin-managed in the Webhooks tab; events
`content.before_create` / `content.before_update`, optionally per
collection. The CMS POSTs `{ event, collection, item: {slug, status,
data} }` with `X-CMS-Hook` and, when a secret is set (stored sealed),
an HMAC signature. Reply:

- `{"data": {...}}` — merge these fields (re-validated)
- `{"reject": "reason"}` or non-2xx — refuse the save
- plain 2xx — approve unchanged

3s timeout per hook, max 10 per event. Fail-open by default; enable
**fail-closed** to block saves when the endpoint is down. Hooks run on
create, update, batch status, backup import, and scheduled publish.
