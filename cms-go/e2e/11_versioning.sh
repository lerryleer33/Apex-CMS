#!/usr/bin/env bash
# E2E: content versioning — snapshots on create/update, listing, restore
# (restore appends a new version), RBAC on restore.
set -euo pipefail
cd "$(dirname "$0")"
source ./helpers.sh

section "11 — Content Versioning"

VER_TITLE="Versioned $(uid)"
VSLUG="ver-$(uid)"

cleanup() {
  ROLE=Admin http DELETE "/content/articles/$VSLUG" > /dev/null 2>&1 || true
}
trap cleanup EXIT

# 1. Create → revision 1 exists.
body=$(ROLE=Editor http POST /content/articles "{\"data\":{\"title\":\"$VER_TITLE\"},\"slug\":\"$VSLUG\"}")
assert_json "create success"                  "$body" '.success' "true"
ITEM_ID=$(echo "$body" | jq -r '.data.id')

body=$(http GET "/revisions/articles/$ITEM_ID")
assert_json "revision 1 on create"            "$body" '.data[0].version' "1"
assert_json "r1 carries title"                "$body" '.data[0].data.title' "$VER_TITLE"
# Attribution comes from the verified session, never from a fixed default:
# an Editor's edit must not be recorded as somebody else.
assert_json "r1 credits the Editor who created it" "$body" '.data[0].editedBy' "Elena Rostova"

# 2. Update → revision 2; data reflects the new title.
body=$(ROLE=Editor http PUT "/content/articles/$ITEM_ID" '{"data":{"title":"Versioned v2"}}')
assert_json "update success"                  "$body" '.success' "true"

body=$(http GET "/revisions/articles/$ITEM_ID")
assert_json "revision 2 on update"            "$body" '.data[0].version' "2"
assert_json "r2 carries new title"            "$body" '.data[0].data.title' "Versioned v2"
assert_json "r2 credits the Editor who updated it" "$body" '.data[0].editedBy' "Elena Rostova"
assert_json "list ordered newest first"       "$body" '.data[1].version' "1"

# 3. Restore v1 → title reverts, and the restore itself is revision 3.
REV1=$(echo "$body" | jq -r '[.data[] | select(.version==1)][0].id')
body=$(ROLE=Admin http POST "/revisions/articles/$ITEM_ID/$REV1/restore")
assert_json "restore success"                 "$body" '.success' "true"
assert_json "restored title is original"      "$body" '.data.data.title' "$VER_TITLE"

body=$(http GET "/revisions/articles/$ITEM_ID")
assert_json "restore appended version 3"      "$body" '.data[0].version' "3"
assert_json "v3 snapshot holds restored data" "$body" '.data[0].data.title' "$VER_TITLE"
assert_json "the restore is credited to the Admin who ran it" "$body" '.data[0].editedBy | startswith("Alex Rivera")' "true"

# 4. Item state reflects the restore.
body=$(http GET "/content/articles/$ITEM_ID")
assert_json "item carries restored title"     "$body" '.data.data.title' "$VER_TITLE"

# 5. RBAC: viewer cannot restore.
VIEWER_TOKEN=$(role_token Viewer)
CODE=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/revisions/articles/$ITEM_ID/$REV1/restore" \
  -H "Authorization: Bearer $VIEWER_TOKEN")
assert_ne "viewer restore forbidden"          "$CODE" "200"

# 6. Unknown revision → 404.
ADMIN_TOKEN=$(role_token Admin)
CODE=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/revisions/articles/$ITEM_ID/rev_does_not_exist/restore" \
  -H "Authorization: Bearer $ADMIN_TOKEN")
assert_eq "unknown revision is 404"           "$CODE" "404"

section "Retention: prune beyond the per-item cap"

# 7. Drive one item past a small retention cap via the prune SQL directly,
#    simulating what the scheduler's RETENTION_REVISIONS does each tick.
#    (The scheduler runs the same query with keep=RETENTION_REVISIONS|20.)
RET_TITLE="Retention $(uid)"
RTARGET=$(ROLE=Editor http POST /content/articles "{\"data\":{\"title\":\"$RET_TITLE\"},\"slug\":\"ret-$(uid)\"}" | jq -r '.data.id')
for i in 1 2 3 4 5 6; do
  ROLE=Editor http PUT "/content/articles/$RTARGET" "{\"data\":{\"title\":\"$RET_TITLE v$i\"}}" > /dev/null
done
BEFORE_PRUNE=$(http GET "/revisions/articles/$RTARGET" | jq '.data | length')
assert_eq "7 revisions accumulated"           "$BEFORE_PRUNE" "7"

# Prune to the last 3 via the same windowed-delete the scheduler uses.
PGPORT_USED="${PGPORT:-5432}"
PRUNED=$(psql -h localhost -p "$PGPORT_USED" -U "${PGUSER:-cms}" -d cms -Atc \
  "WITH del AS (DELETE FROM content_revisions WHERE id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY item_id ORDER BY version DESC) AS rn FROM content_revisions) ranked WHERE rn > 3) RETURNING id) SELECT count(*) FROM del" | tr -d '[:space:]')
assert_eq "prune removed 4 rows"              "$PRUNED" "4"

AFTER=$(http GET "/revisions/articles/$RTARGET" | jq -c '[.data[].version]')
assert_eq "newest 3 survive (7,6,5)"          "$AFTER" '[7,6,5]'

# 8. Version numbers keep their identity after pruning (no renumbering).
REV5=$(http GET "/revisions/articles/$RTARGET" | jq -r '[.data[] | select(.version==5)][0].id')
assert_contains "v5 id still version-stamped" "$REV5" "_5"

ROLE=Admin http DELETE "/content/articles/$RTARGET" > /dev/null

summary
