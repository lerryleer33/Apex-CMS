# Permissions

## Roles

| Capability | Admin | Editor | Viewer |
|---|---|---|---|
| Read content | ✅ | ✅ | published |
| Create/edit/delete content, media, AI | ✅ | ✅ | ❌ |
| Schema, users, webhooks, keys, backup, permissions | ✅ | ❌ | ❌ |

Roles come from the verified JWT; no token means anonymous Viewer.
Changing a role or password revokes existing sessions. MFA (TOTP) is
available per account in Users. Workspace invites join a user to your
workspace with a chosen role.

## Granular rules

Admins can narrow Editor/Viewer **per collection** in the matrix at
the bottom of the Users screen, or via API:

```bash
curl -X PUT https://your-cms.example/api/permissions \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"role":"Editor","collectionSlug":"posts","canRead":true,
       "canCreate":false,"canUpdate":true,"canDelete":false,
       "fields":["title","body"]}'
```

- No rule = role defaults. `{"reset": true}` removes a rule.
- `fields` is an allowlist: other keys are hidden on read and rejected
  on write. Omit for all fields.
- Rules govern signed-in users and API keys — never anonymous public
  reads, so your website keeps working.

## API keys

Create keys in **API & Keys**. A key has a role, optional collection
scope, and per-minute/hour/day rate limits. Keys are stored hashed and
shown once. Use a **Viewer, collection-scoped** key in frontends and a
separate **Editor** key for agents/integrations so either can be
revoked independently. Send as `x-api-key: cms_live_…`.

Granular rules apply on every read/write path: REST list/get, GraphQL
`content`/`item`, batch delete, the studio-wide `GET /api/content`
list, and populated relation targets (REST `?populate=` and GraphQL
subfield expansion).
