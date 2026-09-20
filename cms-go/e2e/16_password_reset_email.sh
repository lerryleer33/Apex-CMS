#!/usr/bin/env bash
# E2E: password recovery delivered by email (Resend).
#
# Starts a stand-in Resend endpoint (e2e/fakeresend) plus app instances holding
# RESEND_API_KEY, and proves the reset link really travels by email: the message
# reaches the provider with the right sender and recipient, the link in it
# resets the password, the token never appears in the server log, and a provider
# outage still leaves the owner a way back in.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/helpers.sh"

section "16 — Password Reset over Email (Resend)"

# A port block of its own: 9200/9201/3200 belong to the introspection suite.
FAKE_PORT="${FAKE_RESEND_PORT:-9400}"
FAIL_PORT="${FAKE_RESEND_FAIL_PORT:-9401}"
APP_PORT="${MAIL_APP_PORT:-3300}"
APP_FAIL_PORT="${MAIL_FAIL_APP_PORT:-3301}"
FAKE_BIN="/tmp/e2e-fakeresend"
APP_LOG="/tmp/e2e-mail-app.log"
FAIL_LOG="/tmp/e2e-mail-fail-app.log"
API_KEY="re_e2e_key"
MAIL_FROM="Studio <cms@example.com>"

UNIQ="$(uid)"
EMAIL="mailprobe-$UNIQ@cms-studio.io"
UNKNOWN_EMAIL="mailghost-$UNIQ@cms-studio.io"
OUTAGE_EMAIL="mailoutage-$UNIQ@cms-studio.io"
START_PASSWORD="start-pass-$UNIQ"
NEW_PASSWORD="mailed-pass-$UNIQ"
OUTAGE_START="outage-start-$UNIQ"
OUTAGE_NEW="outage-new-$UNIQ"

APP_PIDS=()
cleanup() {
  for pid in "${APP_PIDS[@]:-}"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  done
  [ -n "${FAKE_PID:-}" ] && kill "$FAKE_PID" 2>/dev/null || true
  [ -n "${FAIL_PID:-}" ] && kill "$FAIL_PID" 2>/dev/null || true
}
trap cleanup EXIT

wait_for() { # wait_for <url> <label>
  for _ in $(seq 1 60); do
    curl -s -o /dev/null "$1" && return 0
    sleep 0.3
  done
  fail "$2" "timed out waiting for $1"
  return 1
}

# This suite starts its own servers, so a leftover process on one of its ports
# would otherwise serve the assertions — and every result would be a lie.
require_free() { # require_free <port>
  if curl -s -o /dev/null --max-time 2 "http://localhost:$1"; then
    # Say what is squatting, not just that something is: a stale CMS from an
    # earlier run is the usual cause, and it makes every assertion below a lie.
    local squatter
    squatter=$(curl -s --max-time 2 "http://localhost:$1/api/health" | head -c 160)
    fail "port $1 is free before the suite starts" \
      "something already listens on $1: ${squatter:-<no /api/health>} — stop it and rerun"
    exit 1
  fi
}
for port in "$FAKE_PORT" "$FAIL_PORT" "$APP_PORT" "$APP_FAIL_PORT"; do
  require_free "$port"
done

# ---- 0. Bring up the provider stand-in and the mail-configured instances ----
echo "Building the fake Resend endpoint..."
( cd "$SCRIPT_DIR/.." && go build -o "$FAKE_BIN" ./e2e/fakeresend ) || {
  echo "FATAL: cannot build the fake Resend endpoint"
  exit 1
}
PORT="$FAKE_PORT" "$FAKE_BIN" > /tmp/e2e-fakeresend.log 2>&1 &
FAKE_PID=$!
wait_for "http://localhost:$FAKE_PORT/_debug/messages" "fake resend endpoint is up" || exit 1

# The second provider always answers 403, so the fallback can be exercised.
PORT="$FAIL_PORT" FAKE_RESEND_FAIL_WITH=403 "$FAKE_BIN" > /tmp/e2e-fakeresend-fail.log 2>&1 &
FAIL_PID=$!
wait_for "http://localhost:$FAIL_PORT/_debug/messages" "failing resend endpoint is up" || exit 1

start_mail_app() { # start_mail_app <port> <provider base> <log>
  local port="$1" base="$2" logfile="$3"
  # exec: otherwise $! is the subshell's pid and killing it orphans the server,
  # which then keeps the port and serves the next run's assertions.
  ( cd "$SCRIPT_DIR/.." && exec env PORT="$port" \
      RESEND_API_KEY="$API_KEY" MAIL_FROM="$MAIL_FROM" RESEND_API_BASE="$base" \
      ./e2e/cms-server ) > "$logfile" 2>&1 &
  APP_PIDS+=($!)
  wait_for "http://localhost:$port/api/health" "mail app on port $port is up"
}

start_mail_app "$APP_PORT" "http://localhost:$FAKE_PORT" "$APP_LOG" || exit 1
start_mail_app "$APP_FAIL_PORT" "http://localhost:$FAIL_PORT" "$FAIL_LOG" || exit 1

MAIL_BASE="http://localhost:$APP_PORT/api"
FAIL_BASE="http://localhost:$APP_FAIL_PORT/api"

messages() { curl -s "http://localhost:$FAKE_PORT/_debug/messages"; }
reset_stub() { curl -s -o /dev/null "http://localhost:$FAKE_PORT/_debug/reset"; }

# ---- 1. The transport is reported, and only where it is configured ----------
assert_json "health names the email transport" "$(curl -s "$MAIL_BASE/health")" '.capabilities.mail' "resend"
assert_json "a deployment without a key still uses the log" "$(curl -s "$BASE/health")" '.capabilities.mail' "none"

# ---- 2. A throwaway account, so no later suite loses its persona ------------
REG=$(curl -s -X POST "$MAIL_BASE/auth/register" -H 'Content-Type: application/json' \
  -d "{\"name\":\"Mail Probe\",\"email\":\"$EMAIL\",\"password\":\"$START_PASSWORD\"}")
assert_json "throwaway account created" "$REG" '.success' "true"

# ---- 3. Asking for a reset sends an email ----------------------------------
reset_stub
ISSUED=$(curl -s -X POST "$MAIL_BASE/auth/forgot-password" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\"}")
assert_json "the request is accepted"             "$ISSUED" '.success' "true"
assert_json "delivery is reported as email"       "$ISSUED" '.data.delivery' "email"
assert_contains "the message tells the user to check their inbox" "$ISSUED" "on its way"
assert_eq "the response never carries the token"  "$(printf '%s' "$ISSUED" | grep -c 'token=' || true)" "0"

SENT=$(messages)
assert_json "exactly one email was handed to the provider" "$SENT" '.count' "1"
assert_json "it carries the API key"          "$SENT" '.messages[0].authorization' "Bearer $API_KEY"
assert_json "it uses the configured sender"   "$SENT" '.messages[0].from' "$MAIL_FROM"
assert_json "it goes to the account's address" "$SENT" '.messages[0].to[0]' "$EMAIL"
assert_contains "the subject says what it is" "$SENT" "Reset your CMS password"
assert_contains "the text carries the reset link" "$SENT" "/reset-password?token="
assert_contains "the HTML carries the same link" "$SENT" "Choose a new password"

# The HTML is a designed document, not a styled <p>. Asserted on the decoded body:
# Go's JSON encoder escapes < and > as \u003c/\u003e, so the raw payload would
# never contain a literal tag and these checks would be false negatives.
HTML_BODY=$(printf '%s' "$SENT" | jq -r '.messages[0].html')

assert_contains "the HTML is a complete document"        "$HTML_BODY" "<!DOCTYPE html>"
assert_contains "and closes as one"                      "$HTML_BODY" "</html>"
assert_contains "and carries its own dark palette"       "$HTML_BODY" "prefers-color-scheme: dark"
assert_contains "the button is an ink fill, not a link"  "$HTML_BODY" "background-color:#161616"
assert_contains "the card is capped, not fixed width"    "$HTML_BODY" "width:100%;max-width:600px"
assert_eq "no fixed width attribute can overflow a phone" \
  "$(printf '%s' "$HTML_BODY" | grep -c 'width="600"' || true)" "0"
assert_contains "the footer names the deployment"        "$HTML_BODY" "Sent by Apex CMS at localhost"
assert_contains "the text part keeps the same headline"  "$SENT" "CHOOSE A NEW PASSWORD"

TOKEN=$(printf '%s' "$SENT" | jq -r '.messages[0].text' | grep -o 'token=[A-Za-z0-9_-]*' | head -1 | cut -d= -f2)
assert_ne "the emailed link carries a token" "$TOKEN" ""

# ---- 4. The link from the email is what resets the password ----------------
assert_eq "no reset link was written to the server log" \
  "$(grep -c "link for $EMAIL" "$APP_LOG" || true)" "0"
assert_eq "and the raw token is nowhere in the log" \
  "$(grep -c "$TOKEN" "$APP_LOG" || true)" "0"
assert_contains "the log records the transport that carried it" "$(cat "$APP_LOG" 2>/dev/null || true)" "emailed to $EMAIL via resend"

DONE=$(curl -s -X POST "$MAIL_BASE/auth/reset-password" -H 'Content-Type: application/json' \
  -d "{\"token\":\"$TOKEN\",\"newPassword\":\"$NEW_PASSWORD\"}")
assert_json "the emailed token sets a new password" "$DONE" '.success' "true"

LOGIN=$(curl -s -X POST "$MAIL_BASE/auth/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$NEW_PASSWORD\"}")
assert_json "and that password signs in" "$LOGIN" '.success' "true"

# ---- 5. No enumeration: an unknown address is answered, but not emailed ----
BEFORE=$(messages | jq '.count')
UNKNOWN=$(curl -s -X POST "$MAIL_BASE/auth/forgot-password" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$UNKNOWN_EMAIL\"}")
KNOWN=$(curl -s -X POST "$MAIL_BASE/auth/forgot-password" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\"}")
assert_json "an unknown address still answers success" "$UNKNOWN" '.success' "true"
assert_eq "an unknown address is byte-identical to a real one" "$UNKNOWN" "$KNOWN"
assert_eq "no email went out for the unknown address" "$(messages | jq '.count')" "$BEFORE"

# ---- 6. Provider outage: the log fallback keeps the account reachable ------
REG2=$(curl -s -X POST "$FAIL_BASE/auth/register" -H 'Content-Type: application/json' \
  -d "{\"name\":\"Outage Probe\",\"email\":\"$OUTAGE_EMAIL\",\"password\":\"$OUTAGE_START\"}")
assert_json "outage probe account created" "$REG2" '.success' "true"

BROKEN=$(curl -s -X POST "$FAIL_BASE/auth/forgot-password" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$OUTAGE_EMAIL\"}")
assert_json "a rejected email is still answered success" "$BROKEN" '.success' "true"
assert_json "and reports that the log carried the link"  "$BROKEN" '.data.delivery' "server-log"
assert_contains "the failure names the provider's answer" "$(cat "$FAIL_LOG" 2>/dev/null || true)" "rejected on purpose"
assert_eq "the provider stored no message" "$(curl -s "http://localhost:$FAIL_PORT/_debug/messages" | jq '.count')" "0"

FALLBACK_TOKEN=$(grep -o 'token=[A-Za-z0-9_-]*' "$FAIL_LOG" 2>/dev/null | tail -1 | cut -d= -f2 || true)
assert_ne "the fallback link landed in the log" "$FALLBACK_TOKEN" ""
DONE2=$(curl -s -X POST "$FAIL_BASE/auth/reset-password" -H 'Content-Type: application/json' \
  -d "{\"token\":\"$FALLBACK_TOKEN\",\"newPassword\":\"$OUTAGE_NEW\"}")
assert_json "and it still resets the password" "$DONE2" '.success' "true"
LOGIN2=$(curl -s -X POST "$FAIL_BASE/auth/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$OUTAGE_EMAIL\",\"password\":\"$OUTAGE_NEW\"}")
assert_json "so an outage never locks the owner out" "$LOGIN2" '.success' "true"

# The probe accounts are left behind on purpose: later suites share this
# database, and they are unique per run, so they cannot confuse any assertion.

summary
