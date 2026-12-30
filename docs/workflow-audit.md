# Workflow approval & audit log

## Approval

Turn on **Workflow approval** for a collection in Schema. From then on,
an Editor (or Editor API key) publishing in that collection does not go
live: the item stays a draft with `reviewStatus: "pending"`. An Admin
approves or rejects it from the content list, or via API:

```http
POST /api/content/:collection/:id/review   (Admin)
{"decision": "approve"}   → published, reviewStatus "approved"
{"decision": "reject"}    → stays draft, reviewStatus "rejected"
```

Admins publish directly as before. Scheduled publishing never promotes
a pending item. Items expose `reviewStatus`, `reviewedBy`, `reviewedAt`.

## Audit log

Every content create/update/delete, approve/reject, and collection
create/update/delete is recorded with actor, role, collection, item and
time. Admins read it in the studio (**Administration → Audit Log**) or:

```http
GET /api/audit-log?action=content.update&collection=posts&limit=50&offset=0
```
