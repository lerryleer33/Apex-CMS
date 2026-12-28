#!/usr/bin/env bash
# E2E: trash / soft-delete — soft delete keeps items recoverable; purge is the only permanent path.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/helpers.sh"

section "12 — Trash (soft-delete + restore)"

UNIQ="$(uid)"
COL="articles"
ADMIN_TOKEN="$(role_token Admin)"
VIEWER_TOKEN="$(role_token Viewer)"

TITLE_A="Trash Probe A $UNIQ"
TITLE_B="Trash Probe B $UNIQ"

# ---- 1. Create two drafts
RA=$(curl -s -X POST "$BASE/content/$COL" -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d "{\"data\":{\"title\":\"$TITLE_A\",\"body\":\"a\"},\"status\":\"draft\"}")
ID_A=$(echo "$RA" | jq -r '.data.id // empty')
assert_ne "created item A" "$ID_A" ""

RB=$(curl -s -X POST "$BASE/content/$COL" -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d "{\"data\":{\"title\":\"$TITLE_B\",\"body\":\"b\"},\"status\":\"draft\"}")
ID_B=$(echo "$RB" | jq -r '.data.id // empty')
assert_ne "created item B" "$ID_B" ""

# ---- 2. Soft-delete A: gone from content, present in trash
CODE=$(curl -s -o /dev/null -w '%{http_code}' -X DELETE "$BASE/content/$COL/$ID_A" -H "Authorization: Bearer $ADMIN_TOKEN")
assert_eq "soft-delete returns 200" "$CODE" "200"

CODE=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/content/$COL/$ID_A" -H "Authorization: Bearer $ADMIN_TOKEN")
assert_eq "soft-deleted item is 404 on content GET" "$CODE" "404"

TRASH=$(curl -s "$BASE/trash" -H "Authorization: Bearer $ADMIN_TOKEN")
FOUND=$(echo "$TRASH" | jq -r --arg id "$ID_A" '[.data[]? | select(.id==$id)] | length')
assert_eq "soft-deleted item appears in trash list" "$FOUND" "1"
DEL_AT=$(echo "$TRASH" | jq -r --arg id "$ID_A" '.data[]? | select(.id==$id) | .deletedAt // empty' | head -1)
assert_ne "trashed item carries deletedAt" "$DEL_AT" ""
DEL_BY=$(echo "$TRASH" | jq -r --arg id "$ID_A" '.data[]? | select(.id==$id) | .deletedBy // empty' | head -1)
assert_eq "soft delete credits the Admin who did it" "$DEL_BY" "Alex Rivera"

# ---- 3. Trashed item releases its slug
RC=$(curl -s -X POST "$BASE/content/$COL" -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d "{\"data\":{\"title\":\"$TITLE_A\",\"body\":\"slug reuse\"},\"status\":\"draft\"}")
ID_C=$(echo "$RC" | jq -r '.data.id // empty')
assert_ne "slug of trashed item is reusable" "$ID_C" ""
CODE=$(curl -s -o /dev/null -w '%{http_code}' -X DELETE "$BASE/content/$COL/$ID_C" -H "Authorization: Bearer $ADMIN_TOKEN")
assert_eq "cleanup: soft-delete C" "$CODE" "200"

# ---- 4. Viewer cannot delete/restore/purge
CODE=$(curl -s -o /dev/null -w '%{http_code}' -X DELETE "$BASE/content/$COL/$ID_B" -H "Authorization: Bearer $VIEWER_TOKEN")
assert_eq "viewer cannot soft-delete" "$CODE" "403"

CODE=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/trash/$ID_A/restore" -H "Authorization: Bearer $VIEWER_TOKEN")
assert_eq "viewer cannot restore" "$CODE" "403"

CODE=$(curl -s -o /dev/null -w '%{http_code}' -X DELETE "$BASE/trash/$ID_A" -H "Authorization: Bearer $VIEWER_TOKEN")
assert_eq "viewer cannot purge" "$CODE" "403"

# Admin soft-deletes B so it lands in trash for the purge test below.
CODE=$(curl -s -o /dev/null -w '%{http_code}' -X DELETE "$BASE/content/$COL/$ID_B" -H "Authorization: Bearer $ADMIN_TOKEN")
assert_eq "admin soft-delete of B returns 200" "$CODE" "200"
CODE=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/content/$COL/$ID_B" -H "Authorization: Bearer $ADMIN_TOKEN")
assert_eq "B is 404 on content GET after soft-delete" "$CODE" "404"

# ---- 5. Restore A — back in content, removed from trash
CODE=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/trash/$ID_A/restore" -H "Authorization: Bearer $ADMIN_TOKEN")
assert_eq "restore returns 200" "$CODE" "200"

GOT=$(curl -s "$BASE/content/$COL/$ID_A" -H "Authorization: Bearer $ADMIN_TOKEN")
T=$(echo "$GOT" | jq -r '.data.data.title // empty')
assert_eq "restored item is back with original content" "$T" "$TITLE_A"
DEAD=$(echo "$GOT" | jq -r '.data.deletedAt // empty')
assert_eq "restored item has cleared deletedAt" "$DEAD" ""

TRASH2=$(curl -s "$BASE/trash" -H "Authorization: Bearer $ADMIN_TOKEN")
GONE=$(echo "$TRASH2" | jq -r --arg id "$ID_A" '[.data[]? | select(.id==$id)] | length')
assert_eq "restored item removed from trash list" "$GONE" "0"

# ---- 6. Purge B permanently
CODE=$(curl -s -o /dev/null -w '%{http_code}' -X DELETE "$BASE/trash/$ID_B" -H "Authorization: Bearer $ADMIN_TOKEN")
assert_eq "purge returns 200" "$CODE" "200"
CODE=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/content/$COL/$ID_B" -H "Authorization: Bearer $ADMIN_TOKEN")
assert_eq "purged item is gone from content" "$CODE" "404"
TRASH3=$(curl -s "$BASE/trash" -H "Authorization: Bearer $ADMIN_TOKEN")
GONE2=$(echo "$TRASH3" | jq -r --arg id "$ID_B" '[.data[]? | select(.id==$id)] | length')
assert_eq "purged item gone from trash" "$GONE2" "0"

# ---- 7. purge-expired is admin-only and a safe no-op when nothing expired
CODE=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/trash/purge-expired" -H "Authorization: Bearer $ADMIN_TOKEN")
assert_eq "purge-expired runs for admin" "$CODE" "200"

CODE=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/trash/purge-expired" -H "Authorization: Bearer $VIEWER_TOKEN")
assert_eq "viewer cannot run purge-expired" "$CODE" "403"

# ---- 8. Cleanup leftovers so shared-DB reruns stay clean
for ID in "$ID_A" "$ID_C"; do
  curl -s -o /dev/null -X DELETE "$BASE/content/$COL/$ID" -H "Authorization: Bearer $ADMIN_TOKEN"
  curl -s -o /dev/null -X DELETE "$BASE/trash/$ID" -H "Authorization: Bearer $ADMIN_TOKEN"
done

# ---- 9. trash list is not public
CODE=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/trash")
assert_eq "anon cannot list trash" "$CODE" "401"
CODE=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/trash" -H "Authorization: Bearer $VIEWER_TOKEN")
assert_eq "viewer cannot list trash" "$CODE" "403"

summary
