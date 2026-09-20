#!/usr/bin/env bash
# E2E: real backend auth — bcrypt register/login, JWT sessions, per-user RBAC.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/helpers.sh"

section "09 — Backend Auth (JWT + bcrypt)"

UNIQ="$(uid)"
NEW_EMAIL="e2e-$UNIQ@cms-studio.io"
ADMIN_EMAIL="alex.rivera@cms-studio.io"

# 1. Register: succeeds, returns a token, role is assigned server-side.
REG=$(curl -s -X POST "$BASE/auth/register" \
  -H 'Content-Type: application/json' \
  -d "{\"name\":\"E2E Tester\",\"email\":\"$NEW_EMAIL\",\"password\":\"sup3rsecret!\"}")
assert_json "register returns success"     "$REG" '.success' "true"
TOKEN=$(echo "$REG" | jq -r '.data.token')
assert_ne "register returns a JWT"         "$TOKEN" ""
assert_json "new account starts as Viewer" "$REG" '.data.user.role' "Viewer"
NEW_ID=$(echo "$REG" | jq -r '.data.user.id')

# 2. Duplicate registration is rejected.
DUP=$(curl -s -X POST "$BASE/auth/register" \
  -H 'Content-Type: application/json' \
  -d "{\"name\":\"E2E Tester\",\"email\":\"$NEW_EMAIL\",\"password\":\"sup3rsecret!\"}")
assert_json "duplicate email rejected"     "$DUP" '.success' "false"

# 3. Weak password rejected by bcrypt rules.
WEAK=$(curl -s -X POST "$BASE/auth/register" \
  -H 'Content-Type: application/json' \
  -d "{\"name\":\"Weak PW\",\"email\":\"weak-$UNIQ@cms-studio.io\",\"password\":\"short\"}")
assert_json "weak password rejected"       "$WEAK" '.success' "false"

# 4. Login with wrong password fails with a uniform message.
BADLOGIN=$(curl -s -X POST "$BASE/auth/login" \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"$NEW_EMAIL\",\"password\":\"wrongpassword\"}")
assert_json "wrong password rejected"      "$BADLOGIN" '.success' "false"

# 5. Login with correct password returns a valid session.
LOGIN=$(curl -s -X POST "$BASE/auth/login" \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"$NEW_EMAIL\",\"password\":\"sup3rsecret!\"}")
assert_json "login succeeds"               "$LOGIN" '.success' "true"
VIEWER_TOKEN=$(echo "$LOGIN" | jq -r '.data.token')
assert_ne "viewer session token issued"    "$VIEWER_TOKEN" ""

# 6. Demo persona logs in with the seeded password.
DEMO=$(curl -s -X POST "$BASE/auth/login" \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"demo1234\"}")
assert_json "demo admin login works"       "$DEMO" '.data.user.role' "Admin"
ADMIN_TOKEN=$(echo "$DEMO" | jq -r '.data.token')

# 7. /auth/me reflects the authenticated user.
ME=$(curl -s "$BASE/auth/me" -H "Authorization: Bearer $VIEWER_TOKEN")
assert_json "auth/me returns the session user" "$ME" '.data.user.email' "$NEW_EMAIL"

# 8. Header spoofing no longer grants privileges: Admin-only endpoint
#    rejects an anonymous request that claims x-user-role: Admin.
SPOOF=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/auth/users" -H "x-user-role: Admin")
assert_ne "x-user-role header does not grant Admin" "$SPOOF" "200"

# 9. Viewer token is forbidden from admin endpoints.
V403=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/auth/users" -H "Authorization: Bearer $VIEWER_TOKEN")
assert_eq "viewer gets 403 on /auth/users" "$V403" "403"

# 10. Viewer token cannot write content.
C403=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/content/articles" \
  -H "Authorization: Bearer $VIEWER_TOKEN" -H 'Content-Type: application/json' \
  -d '{"data":{"title":"nope"}}')
assert_eq "viewer gets 403 on content write" "$C403" "403"

# 11. Admin token can list users.
ULIST=$(curl -s "$BASE/auth/users" -H "Authorization: Bearer $ADMIN_TOKEN")
assert_json "admin can list users"         "$ULIST" '.success' "true"

# 12. Last-admin protection: demoting the only admin fails.
ALEX_ID=$(echo "$ULIST" | jq -r '.data[] | select(.email=="'"$ADMIN_EMAIL"'") | .id')
DEMOTE=$(curl -s -X PUT "$BASE/auth/users/$ALEX_ID/role" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"role":"Viewer"}')
assert_json "cannot demote last admin"     "$DEMOTE" '.success' "false"

# 12b. Guards and hygiene the user-management screen depends on: it disables
# "delete" for your own row, and it renders whatever the list endpoint returns —
# so the list must never carry credential material.
SELF_DELETE=$(curl -s -o /dev/null -w "%{http_code}" -X DELETE "$BASE/auth/users/$ALEX_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN")
assert_eq "admin cannot delete their own account" "$SELF_DELETE" "400"
assert_json "user list carries no password material" "$ULIST" \
  '.data | map(has("passwordHash") or has("password_hash") or has("password")) | any' "false"

# 13. Role upgrade path: admin promotes the new viewer to Editor, who can then write.
PROMOTE=$(curl -s -X PUT "$BASE/auth/users/$NEW_ID/role" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"role":"Editor"}')
assert_json "admin promotes viewer to Editor" "$PROMOTE" '.data.role' "Editor"

# Fresh token carries the new role.
RELOGIN=$(curl -s -X POST "$BASE/auth/login" \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"$NEW_EMAIL\",\"password\":\"sup3rsecret!\"}")
EDITOR_TOKEN=$(echo "$RELOGIN" | jq -r '.data.token')
COLS=$(curl -s "$BASE/collections" -H "Authorization: Bearer $EDITOR_TOKEN")
FIRST_COL=$(echo "$COLS" | jq -r '.data[0].slug')
CREATE=$(curl -s -X POST "$BASE/content/$FIRST_COL" \
  -H "Authorization: Bearer $EDITOR_TOKEN" -H 'Content-Type: application/json' \
  -d '{"data":{"title":"E2E auth probe item"}}')
assert_json "promoted Editor can write content" "$CREATE" '.success' "true"
CREATED_ID=$(echo "$CREATE" | jq -r '.data.id // empty')
if [ -n "$CREATED_ID" ] && [ "$CREATED_ID" != "null" ]; then
  curl -s -o /dev/null -X DELETE "$BASE/content/$FIRST_COL/$CREATED_ID" -H "Authorization: Bearer $EDITOR_TOKEN"
fi

# 14. Tampered token is rejected: the session falls back to anonymous Guest,
#      never to the token's claimed identity.
# Tamper the signature's FIRST character, not the last: the final base64url
# character of a 32-byte HMAC carries only padding bits, so swapping it can
# decode to the very same signature and leave the token valid — which made this
# assertion pass or fail depending on the token. The first character always
# changes a real byte.
SIG_SEG="${VIEWER_TOKEN##*.}"
SIG_HEAD="${SIG_SEG:0:1}"
if [ "$SIG_HEAD" = "A" ]; then
  SIG_HEAD="B"
else
  SIG_HEAD="A"
fi
TAMPERED_TOKEN="${VIEWER_TOKEN%.*}.${SIG_HEAD}${SIG_SEG:1}"
assert_ne "the tampered token really differs from the original" "$TAMPERED_TOKEN" "$VIEWER_TOKEN"
TAMPERED_ME=$(curl -s "$BASE/auth/me" -H "Authorization: Bearer $TAMPERED_TOKEN")
assert_json "tampered token is not authenticated" "$TAMPERED_ME" '.data.user.id' ""
TAMPER_USERS=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/auth/users" \
  -H "Authorization: Bearer $TAMPERED_TOKEN")
assert_ne "tampered token cannot list users" "$TAMPER_USERS" "200"

# 15. Password change + re-login.
PWCHG=$(curl -s -X PUT "$BASE/auth/password" \
  -H "Authorization: Bearer $EDITOR_TOKEN" -H 'Content-Type: application/json' \
  -d '{"currentPassword":"sup3rsecret!","newPassword":"r0tated-secret!"}')
assert_json "password change works"        "$PWCHG" '.success' "true"
RELOGIN2=$(curl -s -X POST "$BASE/auth/login" \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"$NEW_EMAIL\",\"password\":\"r0tated-secret!\"}")
assert_json "login with rotated password"  "$RELOGIN2" '.success' "true"

# 16. Admin deletes the test user; deleted user's token stops working.
DELUSER=$(curl -s -X DELETE "$BASE/auth/users/$NEW_ID" -H "Authorization: Bearer $ADMIN_TOKEN")
assert_json "admin deletes test user"      "$DELUSER" '.success' "true"
DEADTOKEN=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/auth/me" -H "Authorization: Bearer $EDITOR_TOKEN")
assert_ne "deleted user's token is stale"  "$DEADTOKEN" "200"

summary
