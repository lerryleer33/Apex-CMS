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

# 14. Tampered token is rejected with 401: a token that was presented but does
#      not verify is never silently downgraded to an anonymous Viewer (which
#      used to surface as 403 "role is Viewer" on role-protected routes) and is
#      never trusted for the identity it claims.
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
TAMPERED_ME_CODE=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/auth/me" \
  -H "Authorization: Bearer $TAMPERED_TOKEN")
assert_eq "tampered token is rejected with 401" "$TAMPERED_ME_CODE" "401"
TAMPERED_ME=$(curl -s "$BASE/auth/me" -H "Authorization: Bearer $TAMPERED_TOKEN")
assert_json "tampered token carries no identity at all" "$TAMPERED_ME" '.data.user.id' "null"
TAMPERED_ME_USERS=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/auth/users" \
  -H "Authorization: Bearer $TAMPERED_TOKEN")
assert_eq "tampered token cannot list users (401, not 403)" "$TAMPERED_ME_USERS" "401"

# 14b. 401 vs 403: statuses must let a client tell "sign in again" apart from
#      "your role is too low". Same route, three credential states.
NOAUTH_CODE=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/auth/users")
assert_eq "no credentials at all is 401" "$NOAUTH_CODE" "401"
NOAUTH_BODY=$(curl -s "$BASE/auth/users")
assert_json "anonymous 401 says authentication is required" "$NOAUTH_BODY" '.code' "unauthenticated"
assert_json "no-header /auth/me stays an anonymous Viewer" \
  "$(curl -s "$BASE/auth/me")" '.data.user.role' "Viewer"
V403B=$(curl -s "$BASE/auth/users" -H "Authorization: Bearer $VIEWER_TOKEN")
assert_json "valid Viewer stays 403 with its own code path" "$V403B" '.code' "null"
assert_json "valid Viewer 403 still names the active role" "$V403B" '.currentRole' "Viewer"

# Mint a token we control: <role> and an expiry offset in seconds. Signed with
# the running server's secret, so `exp` is the only thing wrong with it.
forge_token() {
  python3 - "$1" "$2" "${3:-${JWT_SECRET:-dev-only-insecure-secret-change-me}}" <<'PYEOF'
import base64, hashlib, hmac, json, sys, time
role, offset, secret = sys.argv[1], int(sys.argv[2]), sys.argv[3]
def seg(raw): return base64.urlsafe_b64encode(raw).rstrip(b'=').decode()
now = int(time.time())
header = seg(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
payload = seg(json.dumps({"uid": "user_forged", "name": "Forged", "email": "forged@e2e.test",
                          "role": role, "iss": "modern-headless-cms", "sub": "user_forged",
                          "iat": now, "exp": now + offset}, separators=(",", ":")).encode())
sig = seg(hmac.new(secret.encode(), f"{header}.{payload}".encode(), hashlib.sha256).digest())
print(f"{header}.{payload}.{sig}")
PYEOF
}

EXPIRED_TOKEN=$(forge_token Admin -60)
assert_ne "the forged token is well formed" "$EXPIRED_TOKEN" ""
EXPIRED_ME=$(curl -s "$BASE/auth/me" -H "Authorization: Bearer $EXPIRED_TOKEN")
assert_eq "expired token on /auth/me is 401" \
  "$(curl -s -o /dev/null -w "%{http_code}" "$BASE/auth/me" -H "Authorization: Bearer $EXPIRED_TOKEN")" "401"
assert_json "expired token reports token_expired" "$EXPIRED_ME" '.code' "token_expired"
assert_contains "expired token asks the client to sign in again" "$EXPIRED_ME" "Session expired"
assert_json "expired token is not rewritten into a Viewer role" "$EXPIRED_ME" '.currentRole' "null"
EXPIRED_USERS=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/auth/users" \
  -H "Authorization: Bearer $EXPIRED_TOKEN")
assert_eq "expired Admin token cannot list users" "$EXPIRED_USERS" "401"

# A signature from another secret must not buy Admin: this is the same probe
# used to confirm the old production secret was dead, minus the real value.
FORGED_TOKEN=$(forge_token Admin 3600 "definitely-not-the-server-secret")
FORGED_BODY=$(curl -s "$BASE/auth/users" -H "Authorization: Bearer $FORGED_TOKEN")
assert_eq "token signed with another secret is 401" \
  "$(curl -s -o /dev/null -w "%{http_code}" "$BASE/auth/users" -H "Authorization: Bearer $FORGED_TOKEN")" "401"
assert_json "wrong-secret token reports invalid_token" "$FORGED_BODY" '.code' "invalid_token"
assert_json "wrong-secret token lists no users" "$FORGED_BODY" '.data' "null"
assert_eq "garbage token is 401" \
  "$(curl -s -o /dev/null -w "%{http_code}" "$BASE/auth/users" -H "Authorization: Bearer not-a-jwt")" "401"
# Header names are case-insensitive and Go's canonical form is "Www-Authenticate",
# so match the name loosely and the value exactly.
assert_contains "401 response carries an RFC 6750 challenge" \
  "$(curl -s -D - -o /dev/null "$BASE/auth/users" -H "Authorization: Bearer $EXPIRED_TOKEN")" \
  "[Ww][Ww][Ww]-Authenticate: Bearer error=\"token_expired\""

# 15. Password change + re-login.
PWCHG=$(curl -s -X PUT "$BASE/auth/password" \
  -H "Authorization: Bearer $EDITOR_TOKEN" -H 'Content-Type: application/json' \
  -d '{"currentPassword":"sup3rsecret!","newPassword":"r0tated-secret!"}')
assert_json "password change works"        "$PWCHG" '.success' "true"
# The change revokes every session issued before it, including the token
# that made the change; the response carries a fresh one for this device.
OLDME=$(curl -s "$BASE/auth/me" -H "Authorization: Bearer $EDITOR_TOKEN")
assert_json "old token revoked after password change" "$OLDME" '.code' "session_revoked"
FRESH_TOKEN=$(echo "$PWCHG" | jq -r '.data.token // empty')
assert_ne "password change returns fresh token" "$FRESH_TOKEN" ""
FRESHME=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/auth/me" -H "Authorization: Bearer $FRESH_TOKEN")
assert_eq "fresh token works" "$FRESHME" "200"
RELOGIN2=$(curl -s -X POST "$BASE/auth/login" \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"$NEW_EMAIL\",\"password\":\"r0tated-secret!\"}")
assert_json "login with rotated password"  "$RELOGIN2" '.success' "true"

# 16. Admin deletes the test user; deleted user's token stops working.
DELUSER=$(curl -s -X DELETE "$BASE/auth/users/$NEW_ID" -H "Authorization: Bearer $ADMIN_TOKEN")
assert_json "admin deletes test user"      "$DELUSER" '.success' "true"
DEADTOKEN=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/auth/me" -H "Authorization: Bearer $EDITOR_TOKEN")
assert_ne "deleted user's token is stale"  "$DEADTOKEN" "200"


# 17. Invite joins the inviter's workspace with the invited role.
INV_EMAIL="invited-$(uid)@example.org"
INV=$(curl -s -X POST "$BASE/auth/invites" -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'Content-Type: application/json' -d "{\"email\":\"$INV_EMAIL\",\"role\":\"Editor\"}")
assert_json "invite created" "$INV" '.success' "true"
ITOKEN=$(echo "$INV" | jq -r '.data.inviteLink' | sed 's/.*invite=//')
JOIN=$(curl -s -X POST "$BASE/auth/register" -H 'Content-Type: application/json' \
  -d "{\"name\":\"Invited\",\"email\":\"$INV_EMAIL\",\"password\":\"invited-secret!\",\"inviteToken\":\"$ITOKEN\"}")
assert_json "invite register joins" "$JOIN" '.success' "true"
assert_json "invited role applied" "$JOIN" '.data.user.role' "Editor"
REUSE=$(curl -s -X POST "$BASE/auth/register" -H 'Content-Type: application/json' \
  -d "{\"name\":\"Reuse\",\"email\":\"reuse-$(uid)@example.org\",\"password\":\"reuse-secret!\",\"inviteToken\":\"$ITOKEN\"}")
assert_json "invite cannot be reused" "$REUSE" '.success' "false"

# 18. MFA: setup, enable, login requires the code, disable.
JOIN_TOKEN=$(echo "$JOIN" | jq -r '.data.token')
SETUP=$(curl -s -X POST "$BASE/auth/mfa/setup" -H "Authorization: Bearer $JOIN_TOKEN")
MSECRET=$(echo "$SETUP" | jq -r '.data.secret // empty')
assert_ne "mfa setup returns secret" "$MSECRET" ""
totp() { python3 -c "
import base64,hmac,hashlib,struct,time,sys
key=base64.b32decode(sys.argv[1]); counter=int(time.time())//30
digest=hmac.new(key,struct.pack('>Q',counter),hashlib.sha1).digest()
offset=digest[-1]&0x0f
print('%06d'%((struct.unpack('>I',digest[offset:offset+4])[0]&0x7fffffff)%1000000))" "$1"; }
EN=$(curl -s -X POST "$BASE/auth/mfa/enable" -H "Authorization: Bearer $JOIN_TOKEN" \
  -H 'Content-Type: application/json' -d "{\"code\":\"$(totp "$MSECRET")\"}")
assert_json "mfa enable" "$EN" '.success' "true"
JOIN_TOKEN=$(echo "$EN" | jq -r '.data.token')
NOCODE=$(curl -s -X POST "$BASE/auth/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$INV_EMAIL\",\"password\":\"invited-secret!\"}")
assert_json "login asks for mfa" "$NOCODE" '.code' "mfa_required"
WITHCODE=$(curl -s -X POST "$BASE/auth/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$INV_EMAIL\",\"password\":\"invited-secret!\",\"totpCode\":\"$(totp "$MSECRET")\"}")
assert_json "login with mfa code" "$WITHCODE" '.success' "true"
DIS=$(curl -s -X POST "$BASE/auth/mfa/disable" -H "Authorization: Bearer $JOIN_TOKEN" \
  -H 'Content-Type: application/json' -d "{\"password\":\"invited-secret!\",\"code\":\"$(totp "$MSECRET")\"}")
assert_json "mfa disable" "$DIS" '.success' "true"

summary
