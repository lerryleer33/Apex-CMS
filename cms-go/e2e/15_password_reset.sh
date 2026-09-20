#!/usr/bin/env bash
# E2E: password recovery — single-use, short-lived links delivered through the
# server log, with no way to enumerate accounts and no way to burn a link with a
# password the server would reject anyway.
set -euo pipefail
cd "$(dirname "$0")"
source ./helpers.sh

section "Password reset"

PGPORT_USED="${PGPORT:-5432}"
SERVER_LOG="${SERVER_LOG:-/tmp/e2e-server.log}"

# psql -Atc prints bare values: easier to assert on than the aligned table.
sql() { psql -h localhost -p "$PGPORT_USED" -U "${PGUSER:-cms}" -d cms -Atc "$1" | tr -d '[:space:]'; }
sha256_of() { printf '%s' "$1" | sha256sum | awk '{print $1}'; }

UNIQ="$(uid)"
EMAIL="reset-$UNIQ@cms-studio.io"
ORIGIN_EMAIL="origin-$UNIQ@cms-studio.io"
START_PASSWORD="start-pass-$UNIQ"
NEW_PASSWORD="fresh-pass-$UNIQ"

cleanup() {
  # Cascades to password_resets; keeps the shared test database tidy.
  "${PSQL:-psql}" -h localhost -p "$PGPORT_USED" -U "${PGUSER:-cms}" -d cms -Atc \
    "DELETE FROM users WHERE email IN ('$EMAIL', '$ORIGIN_EMAIL')" > /dev/null 2>&1 || true
}
trap cleanup EXIT

# 1. A disposable account. Resetting a demo persona would break the suites that
#    log in as those personas later in the run.
REG=$(curl -s -X POST "$BASE/auth/register" -H 'Content-Type: application/json' \
  -d "{\"name\":\"Reset Probe\",\"email\":\"$EMAIL\",\"password\":\"$START_PASSWORD\"}")
assert_json "throwaway account created"        "$REG" '.success' "true"
USER_ID=$(echo "$REG" | jq -r '.data.user.id // empty')
assert_ne "the account has an id"              "$USER_ID" ""

# 2. An unknown email must be indistinguishable from a real one.
BEFORE=$(sql "SELECT count(*) FROM password_resets")
UNKNOWN=$(curl -s -X POST "$BASE/auth/forgot-password" -H 'Content-Type: application/json' \
  -d "{\"email\":\"ghost-$UNIQ@cms-studio.io\"}")
KNOWN=$(curl -s -X POST "$BASE/auth/forgot-password" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\"}")
assert_json "an unknown email still answers success" "$UNKNOWN" '.success' "true"
assert_eq "the two answers are byte-identical (no enumeration)" "$UNKNOWN" "$KNOWN"
assert_eq "no token minted for the unknown email" "$(sql "SELECT count(*) FROM password_resets")" "$((BEFORE+1))"
assert_eq "the response never carries the token" "$(printf '%s' "$KNOWN" | grep -c 'token=' || true)" "0"

# 3. Delivery: this deployment has no mail server, so the link goes to the log.
TOKEN=$(grep -o 'token=[A-Za-z0-9_-]*' "$SERVER_LOG" 2>/dev/null | tail -1 | cut -d= -f2 || true)
assert_ne "a reset link was written to the server log" "$TOKEN" ""
assert_eq "the log line names the account"     "$(grep -c "link for $EMAIL" "$SERVER_LOG" || true)" "1"
assert_eq "the raw token is not stored"        "$(sql "SELECT count(*) FROM password_resets WHERE token_hash = '$TOKEN'")" "0"
assert_eq "only its sha256 digest is stored"   "$(sql "SELECT count(*) FROM password_resets WHERE token_hash = '$(sha256_of "$TOKEN")'")" "1"

# 4. Cooldown: hammering the endpoint must not mint a usable link per request.
curl -s -o /dev/null -X POST "$BASE/auth/forgot-password" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\"}"
assert_eq "a request inside the cooldown mints nothing" \
  "$(sql "SELECT count(*) FROM password_resets WHERE user_id = '$USER_ID'")" "1"

# 5. A rejected password must not spend the link.
WEAK=$(curl -s -X POST "$BASE/auth/reset-password" -H 'Content-Type: application/json' \
  -d "{\"token\":\"$TOKEN\",\"newPassword\":\"short\"}")
assert_json "a too-short password is refused"  "$WEAK" '.success' "false"
assert_contains "the reason is stated"         "$WEAK" "at least 8 characters"
assert_eq "the token is still unused after that" \
  "$(sql "SELECT count(*) FROM password_resets WHERE token_hash = '$(sha256_of "$TOKEN")' AND used_at IS NULL")" "1"

# 6. An invented token is refused, and the password is untouched.
BAD=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/auth/reset-password" \
  -H 'Content-Type: application/json' -d "{\"token\":\"not-a-reset-token\",\"newPassword\":\"$NEW_PASSWORD\"}")
assert_eq "an invented token is 401"           "$BAD" "401"
STILL_OLD=$(curl -s -X POST "$BASE/auth/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$START_PASSWORD\"}")
assert_json "the account still has its old password" "$STILL_OLD" '.success' "true"

# 7. The real thing: reset, then sign in with the new password.
RESET=$(curl -s -X POST "$BASE/auth/reset-password" -H 'Content-Type: application/json' \
  -d "{\"token\":\"$TOKEN\",\"newPassword\":\"$NEW_PASSWORD\"}")
assert_json "reset succeeds"                   "$RESET" '.success' "true"
SIGNIN_NEW=$(curl -s -X POST "$BASE/auth/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$NEW_PASSWORD\"}")
assert_json "the new password signs in" "$SIGNIN_NEW" '.success' "true"
assert_eq "the old password is refused" \
  "$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/auth/login" -H 'Content-Type: application/json' \
     -d "{\"email\":\"$EMAIL\",\"password\":\"$START_PASSWORD\"}")" "401"

# 8. Single use: the same link cannot be replayed for a second password.
REPLAY=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/auth/reset-password" \
  -H 'Content-Type: application/json' -d "{\"token\":\"$TOKEN\",\"newPassword\":\"second-attempt-1\"}")
assert_eq "the token cannot be replayed"       "$REPLAY" "401"
SIGNIN_AFTER_REPLAY=$(curl -s -X POST "$BASE/auth/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$NEW_PASSWORD\"}")
assert_json "the replay changed nothing" "$SIGNIN_AFTER_REPLAY" '.success' "true"

# 9. A successful reset kills the other pending links for that account. Two
#    synthetic rows rather than two requests, so the cooldown is not in the way.
SPEND="spend-me-$UNIQ"
SIBLING="sibling-$UNIQ"
sql "INSERT INTO password_resets (id, user_id, token_hash, expires_at) VALUES
     ('pr_e2e_spend_$UNIQ',   '$USER_ID', '$(sha256_of "$SPEND")',   now() + interval '30 minutes'),
     ('pr_e2e_sibling_$UNIQ', '$USER_ID', '$(sha256_of "$SIBLING")', now() + interval '30 minutes')" > /dev/null
assert_eq "two pending links exist"            "$(sql "SELECT count(*) FROM password_resets WHERE user_id='$USER_ID' AND used_at IS NULL")" "2"
SPEND_RESULT=$(curl -s -X POST "$BASE/auth/reset-password" -H 'Content-Type: application/json' \
  -d "{\"token\":\"$SPEND\",\"newPassword\":\"third-password-$UNIQ\"}")
assert_json "the first one resets the password" "$SPEND_RESULT" '.success' "true"
assert_eq "the sibling link is now dead" \
  "$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/auth/reset-password" \
     -H 'Content-Type: application/json' -d "{\"token\":\"$SIBLING\",\"newPassword\":\"fourth-password-$UNIQ\"}")" "401"

# 10. Expiry is enforced by the database, not by the clock in the handler.
EXPIRED="expired-$UNIQ"
sql "INSERT INTO password_resets (id, user_id, token_hash, expires_at) VALUES
     ('pr_e2e_expired_$UNIQ', '$USER_ID', '$(sha256_of "$EXPIRED")', now() - interval '1 minute')" > /dev/null
EXPIRED_BODY=$(curl -s -X POST "$BASE/auth/reset-password" -H 'Content-Type: application/json' \
  -d "{\"token\":\"$EXPIRED\",\"newPassword\":\"fifth-password-$UNIQ\"}")
assert_eq "an expired token is 401" \
  "$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/auth/reset-password" \
     -H 'Content-Type: application/json' -d "{\"token\":\"$EXPIRED\",\"newPassword\":\"fifth-password-$UNIQ\"}")" "401"
assert_json "and it says so without leaking why" "$EXPIRED_BODY" '.code' "invalid_reset_token"

# 11. The email is matched case-insensitively, like everywhere else in auth.
UPPER_EMAIL=$(printf '%s' "$EMAIL" | tr '[:lower:]' '[:upper:]')
UPPER_BODY=$(curl -s -X POST "$BASE/auth/forgot-password" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$UPPER_EMAIL\"}")
assert_json "an uppercase email is accepted" "$UPPER_BODY" '.success' "true"

# 12. The link has to be openable by the person who asked for it. With APP_URL
#     unset it is built from the request — including the scheme terminated by the
#     proxy in front — because a hardcoded localhost would have to be edited by
#     hand out of the log line every single time.
curl -s -o /dev/null -X POST "$BASE/auth/register" -H 'Content-Type: application/json' \
  -d "{\"name\":\"Origin Probe\",\"email\":\"$ORIGIN_EMAIL\",\"password\":\"origin-pass-$UNIQ\"}"
curl -s -o /dev/null -X POST "$BASE/auth/forgot-password" \
  -H 'Content-Type: application/json' -H 'X-Forwarded-Proto: https' \
  -H 'Host: studio.example.test' -d "{\"email\":\"$ORIGIN_EMAIL\"}"
ORIGIN_LINE=$(grep "link for $ORIGIN_EMAIL" "$SERVER_LOG" | tail -1)
assert_contains "the link is built from the request origin" "$ORIGIN_LINE" \
  "https://studio.example.test/reset-password?token="
assert_eq "and it carries a token" \
  "$(printf '%s' "$ORIGIN_LINE" | grep -c 'token=[A-Za-z0-9_-]\{20,\}' || true)" "1"

summary
