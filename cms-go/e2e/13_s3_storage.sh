#!/usr/bin/env bash
# E2E: S3-compatible storage driver (MinIO-style).
#
# Starts a throwaway S3 endpoint (e2e/fakes3) plus two extra server instances
# running STORAGE_DRIVER=s3 — one with proxied /uploads URLs, one with a public
# base URL — and verifies media really lives in the bucket, never on disk.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/helpers.sh"

section "13 — S3 / MinIO Storage Driver"

FAKE_PORT="${FAKE_S3_PORT:-9100}"
APP_PORT="${S3_APP_PORT:-3100}"
APP2_PORT="${S3_APP2_PORT:-3101}"
FAKE_BIN="/tmp/e2e-fakes3"
UPLOAD_SANDBOX="$(mktemp -d /tmp/e2e-s3-uploads-XXXXXX)"
TMP_PNG="$(mktemp /tmp/cms-s3-XXXXXX.png)"
ROUNDTRIP="/tmp/e2e-s3-roundtrip.png"

FIXTURE_PNG_B64="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
base64 -d <<< "$FIXTURE_PNG_B64" > "$TMP_PNG" 2>/dev/null || echo "$FIXTURE_PNG_B64" | base64 -D > "$TMP_PNG" 2>/dev/null || echo "$FIXTURE_PNG_B64" | base64 --decode > "$TMP_PNG"

APP_PIDS=()
cleanup() {
  for pid in "${APP_PIDS[@]:-}"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  done
  [ -n "${FAKE_PID:-}" ] && kill "$FAKE_PID" 2>/dev/null || true
  rm -rf "$UPLOAD_SANDBOX" "$TMP_PNG" "$ROUNDTRIP"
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

# ---- 0. Bring up the fake S3 endpoint and the s3-backed app instances ----
( cd "$SCRIPT_DIR/.." && go build -o "$FAKE_BIN" ./e2e/fakes3 ) || {
  echo "FATAL: cannot build the fake S3 server"
  exit 1
}
PORT="$FAKE_PORT" "$FAKE_BIN" > /tmp/e2e-fakes3.log 2>&1 &
FAKE_PID=$!
wait_for "http://localhost:$FAKE_PORT/_debug/objects" "fake s3 endpoint is up" || exit 1

start_s3_app() { # start_s3_app <port> [public base]
  local port="$1" base="${2:-}"
  # exec: otherwise $! is the subshell's pid and killing it orphans the server,
  # which then keeps the port and serves a later run's assertions.
  ( cd "$SCRIPT_DIR/.." && exec env PORT="$port" \
      STORAGE_DRIVER=s3 S3_ENDPOINT="127.0.0.1:$FAKE_PORT" S3_BUCKET=media \
      S3_ACCESS_KEY=testkey S3_SECRET_KEY=testsecret S3_USE_SSL=false \
      S3_PUBLIC_BASE_URL="$base" UPLOAD_DIR="$UPLOAD_SANDBOX" \
      ./e2e/cms-server ) > "/tmp/e2e-s3-app-$port.log" 2>&1 &
  APP_PIDS+=($!)
  wait_for "http://localhost:$port/api/health" "s3 app on port $port is up"
}

start_s3_app "$APP_PORT"          || exit 1
start_s3_app "$APP2_PORT" "http://localhost:$FAKE_PORT/media" || exit 1

S3_BASE="http://localhost:$APP_PORT/api"
S3_BASE2="http://localhost:$APP2_PORT/api"

# ---- 1. The default deployment is untouched ----
assert_json "default driver is still local disk" "$(curl -s "$BASE/health")" '.capabilities.storage' "local"

# ---- 2. The s3 instance reports its driver ----
assert_json "s3 instance reports the s3 driver" \
  "$(curl -s "http://localhost:$APP_PORT/api/health")" '.capabilities.storage' "s3"

TOKEN=$(curl -s -X POST "$S3_BASE/auth/login" -H 'Content-Type: application/json' \
  -d '{"email":"alex.rivera@cms-studio.io","password":"demo1234"}' | jq -r '.data.token // empty')
assert_ne "logged in against the s3 instance" "$TOKEN" ""

# ---- 3. Upload lands in the bucket, not on disk ----
UP=$(curl -s -X POST "$S3_BASE/media/upload" -H "Authorization: Bearer $TOKEN" \
  -F "file=@$TMP_PNG;type=image/png" -F "title=E2E S3 Probe")
assert_json "upload through the s3 driver succeeds" "$UP" '.success' "true"

S3_URL=$(echo "$UP" | jq -r '.data.url')
ASSET_ID=$(echo "$UP" | jq -r '.data.id')
S3_KEY="${S3_URL#/uploads/}"
assert_contains "proxied mode returns an /uploads URL" "$S3_URL" "/uploads/"

KEYS=$(curl -s "http://localhost:$FAKE_PORT/_debug/objects")
assert_json "object exists in the bucket" "$KEYS" \
  "[.keys[] | select(. == \"$S3_KEY\")] | length" "1"
assert_json "bucket key keeps the YYYY/MM layout" "$KEYS" \
  "[.keys[] | select(test(\"^[0-9]{4}/[0-9]{2}/media_[0-9]+_[a-z0-9]+\\\\.png$\"))] | length" "1"

assert_eq "s3 uploads write nothing to the local disk" \
  "$(find "$UPLOAD_SANDBOX" -type f 2>/dev/null | wc -l | tr -d ' ')" "0"

# ---- 4. Objects are served back through the app ----
CODE=$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$APP_PORT$S3_URL")
assert_eq "proxied object is served" "$CODE" "200"
CT=$(curl -s -o /dev/null -w '%{content_type}' "http://localhost:$APP_PORT$S3_URL")
assert_contains "proxied object keeps its content type" "$CT" "image/png"

curl -s "http://localhost:$APP_PORT$S3_URL" -o "$ROUNDTRIP"
if cmp -s "$TMP_PNG" "$ROUNDTRIP"; then
  pass "round-tripped bytes match the upload"
else
  fail "round-tripped bytes match the upload" "served content differs from the uploaded file"
fi

CODE=$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$APP_PORT/uploads/2026/09/does-not-exist.png")
assert_eq "missing bucket object answers 404" "$CODE" "404"
BODY=$(curl -s "http://localhost:$APP_PORT/uploads/2026/09/does-not-exist.png")
assert_contains "missing object does not leak the SPA shell" "$BODY" '"success":false'

# ---- 5. Deleting an asset removes the object from the bucket ----
DEL=$(curl -s -X DELETE "$S3_BASE/media/$ASSET_ID" -H "Authorization: Bearer $TOKEN")
assert_json "delete through the s3 driver succeeds" "$DEL" '.success' "true"
KEYS2=$(curl -s "http://localhost:$FAKE_PORT/_debug/objects")
assert_json "deleted asset is gone from the bucket" "$KEYS2" \
  "[.keys[] | select(. == \"$S3_KEY\")] | length" "0"

# ---- 6. Public base mode hands out absolute bucket/CDN URLs ----
TOKEN2=$(curl -s -X POST "$S3_BASE2/auth/login" -H 'Content-Type: application/json' \
  -d '{"email":"alex.rivera@cms-studio.io","password":"demo1234"}' | jq -r '.data.token // empty')
UP2=$(curl -s -X POST "$S3_BASE2/media/upload" -H "Authorization: Bearer $TOKEN2" \
  -F "file=@$TMP_PNG;type=image/png" -F "title=E2E S3 Public Base Probe")
assert_json "upload with a public base succeeds" "$UP2" '.success' "true"

PUB_URL=$(echo "$UP2" | jq -r '.data.url')
PUB_ID=$(echo "$UP2" | jq -r '.data.id')
assert_contains "public base mode returns an absolute URL" "$PUB_URL" "http://localhost:$FAKE_PORT/media/"
PUB_KEY="${PUB_URL#http://localhost:$FAKE_PORT/media/}"
KEYS3=$(curl -s "http://localhost:$FAKE_PORT/_debug/objects")
assert_json "public base upload landed in the bucket" "$KEYS3" \
  "[.keys[] | select(. == \"$PUB_KEY\")] | length" "1"

# Legacy /uploads/... URLs still resolve after switching to a public base, so
# media uploaded before the switch keeps working.
CODE=$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$APP2_PORT/uploads/$PUB_KEY")
assert_eq "legacy /uploads URL still resolves in public base mode" "$CODE" "200"

curl -s -X DELETE "$S3_BASE2/media/$PUB_ID" -H "Authorization: Bearer $TOKEN2" > /dev/null

summary
