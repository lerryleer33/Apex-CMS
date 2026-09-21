#!/usr/bin/env bash
# E2E: SPA serving + persistence across restart. This suite is driven by run.sh,
# which exports SERVE_DIST and RESTART_CMD before sourcing it.
set -euo pipefail
cd "$(dirname "$0")"
source ./helpers.sh

section "SPA & static serving (production binary)"

if [ "${SERVE_DIST:-0}" != "1" ]; then
  echo "  (skipped — runner did not enable SERVE_DIST)"
else
  # API 404s stay JSON
  body=$(curl -s "$BASE/no/such/api/route")
  assert_json "unknown /api path returns JSON 404" "$body" '.success' "false"

  # index.html is served at /
  INDEX=$(curl -s "$BASE_URL/")
  assert_contains "index.html served at /"       "$INDEX" "<div id=\"root\">"

  # SPA assets load
  ASSET=$(echo "$INDEX" | grep -o 'assets/[^"]*\.js' | head -1)
  if [ -n "$ASSET" ]; then
    CODE=$(curl -s -o /dev/null -w '%{http_code}' "$BASE_URL/$ASSET")
    assert_eq "JS bundle loads (200)"            "$CODE" "200"
  else
    fail "JS bundle loads (200)" "no assets/*.js reference found in index.html"
  fi

  # Real files at the site root. Only /assets is served statically and the
  # fallback answers any dotted path with a JSON 404, so a file dropped into
  # public/ must be registered explicitly — that is how the favicon silently
  # stopped loading in production once.
  check_static() { # <path> <content-type fragment>
    local code type
    code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE_URL/$1")
    type=$(curl -s -o /dev/null -w '%{content_type}' "$BASE_URL/$1")
    assert_eq "$1 is served (200)" "$code" "200"
    assert_contains "$1 content-type" "$type" "$2"
  }
  assert_contains "index.html links the icon" "$INDEX" 'rel="icon"'
  check_static favicon.svg image/svg+xml
  check_static favicon.ico image/vnd.microsoft.icon
  check_static favicon-32.png image/png
  check_static apple-touch-icon.png image/png
  assert_contains "favicon.svg carries the dark-chrome variant" \
    "$(curl -s "$BASE_URL/favicon.svg")" "prefers-color-scheme"
  # A root file we do not ship must not be answered with the SPA shell.
  body=$(curl -s "$BASE_URL/not-a-real-file.png")
  assert_json "unknown root file stays a JSON 404" "$body" '.success' "false"
fi

section "Persistence across restart (PostgreSQL)"

if [ "${RESTART_CMD:-none}" = "none" ]; then
  echo "  (skipped — runner did not provide RESTART_CMD)"
else
  SLUG="e2e-persist-$(uid)"
  body=$(ROLE=Editor http POST "/content/articles" "{\"data\":{\"title\":\"Persistence Probe $SLUG\"},\"collection\":\"$SLUG\"}")
  PROBE_ID=$(echo "$body" | jq -r '.data.id')
  assert_json "probe item created"               "$body" '.success' "true"

  # Also verify a rate-limit breach survives restart
  body=$(ROLE=Admin http POST /rate-limits/keys '{"name":"Persist Probe Key","environment":"test","requestsPerMinute":2}')
  PROBE_KEY=$(echo "$body" | jq -r '.data.fullKey')
  PROBE_KEY_ID=$(echo "$body" | jq -r '.data.id')
  http POST /rate-limits/simulate "{\"keyId\":\"$PROBE_KEY_ID\",\"count\":2}" > /dev/null

  echo "  → restarting server..."
  eval "$RESTART_CMD"
  wait_for_server

  body=$(http GET "/content/articles/$PROBE_ID")
  assert_json "item survives restart"            "$body" '.data.id' "$PROBE_ID"
  assert_contains "item title survives restart"  "$body" "Persistence Probe"

  body=$(curl -s "$BASE/content/articles?limit=1" -H "x-api-key: $PROBE_KEY")
  assert_contains "rate-limit breach survives restart" "$body" "Rate limit threshold exceeded"

  # cleanup
  ROLE=Admin http DELETE "/content/articles/$PROBE_ID" > /dev/null
  ROLE=Admin http DELETE "/rate-limits/keys/$PROBE_KEY_ID" > /dev/null
fi

summary
