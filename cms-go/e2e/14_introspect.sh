#!/usr/bin/env bash
# E2E: schema import — scan a deployed frontend URL and apply the proposal.
#
# Starts a fake deployed frontend (e2e/fakefrontend) plus one extra server
# instance that is allowed to scan loopback, then verifies:
#   • the default server refuses private targets (the SSRF guard),
#   • scanning is Admin-only,
#   • the proposal matches what the frontend exposes (collections, field types,
#     evidence, seed items) and is read-only,
#   • applying the proposal through POST /api/collections produces a working
#     collection with a seeded draft item.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/helpers.sh"

section "14 — Schema Import from a Frontend URL"

FRONT_PORT="${FAKE_FRONT_PORT:-9200}"
BARE_PORT="${FAKE_BARE_PORT:-9201}"
APP_PORT="${IMPORT_APP_PORT:-3200}"
FRONT_BIN="/tmp/e2e-fakefrontend"

PIDS=()
cleanup() {
  for pid in "${PIDS[@]:-}"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  done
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

# assert_jq <description> <json> <jq-filter-must-evaluate-to-true>
assert_jq() {
  local got
  got=$(echo "$2" | jq -r "$3" 2>/dev/null)
  if [ "$got" = "true" ]; then pass "$1"; else fail "$1" "jq '$3' returned '$got'"; fi
}

# ---- 0. Bring up the fake frontend and an instance that may scan loopback ----
( cd "$SCRIPT_DIR/.." && go build -o "$FRONT_BIN" ./e2e/fakefrontend ) || {
  echo "FATAL: cannot build the fake frontend"
  exit 1
}
PORT="$FRONT_PORT" "$FRONT_BIN" > /tmp/e2e-fakefrontend.log 2>&1 &
PIDS+=($!)
wait_for "http://localhost:$FRONT_PORT/" "fake frontend is up" || exit 1

# A second instance with nothing to infer: one static page, no sitemap, no bundle.
PORT="$BARE_PORT" BARE=1 "$FRONT_BIN" > /tmp/e2e-fakefrontend-bare.log 2>&1 &
PIDS+=($!)
wait_for "http://localhost:$BARE_PORT/" "bare frontend is up" || exit 1

FRONT_URL="http://localhost:$FRONT_PORT/"
BARE_URL="http://localhost:$BARE_PORT/"

# INTROSPECT_ALLOW_PRIVATE=1 is a dev-only flag; production keeps the guard on.
# GEMINI_API_KEY is cleared so the AI refinement path is deterministic here.
# SEED_DEMO_USERS=0 mirrors a production deployment: the existing demo accounts
# still authenticate (only seeding is skipped), but the UI is told not to
# advertise them.
# exec: without it $! is the subshell's pid, so killing the subshell orphans the
# server — which keeps the port and confuses the next suite that wants it.
( cd "$SCRIPT_DIR/.." && exec env PORT="$APP_PORT" INTROSPECT_ALLOW_PRIVATE=1 GEMINI_API_KEY="" SEED_DEMO_USERS=0 \
    ./e2e/cms-server ) > "/tmp/e2e-introspect-app-$APP_PORT.log" 2>&1 &
PIDS+=($!)
wait_for "http://localhost:$APP_PORT/api/health" "scan-capable app is up" || exit 1

SCAN_BASE="http://localhost:$APP_PORT/api"
ADMIN_TOKEN="$(role_token Admin)"

scan() { # scan <url> [base]
  local url="$1" base="${2:-$SCAN_BASE}"
  curl -s -X POST "$base/introspect/scan" -H 'Content-Type: application/json' \
    -H "Authorization: Bearer $ADMIN_TOKEN" -d "{\"url\":\"$url\"}"
}
scan_status() { # scan_status <role> <url> [base]
  local role="$1" url="$2" base="${3:-$SCAN_BASE}"
  curl -s -o /dev/null -w '%{http_code}' -X POST "$base/introspect/scan" \
    -H 'Content-Type: application/json' \
    -H "Authorization: Bearer $(role_token "$role")" -d "{\"url\":\"$url\"}"
}

# ---- 1. Capability is advertised on both instances ----
assert_json "health advertises schema import" "$(curl -s "$BASE/health")" '.capabilities.schemaImport' 'true'
# A non-seeding deployment must never advertise demo personas or demo logins.
assert_json "a seeding deployment advertises demo users" \
  "$(curl -s "$BASE/health")" '.capabilities.demoUsers' 'true'
assert_json "a non-seeding deployment does not" \
  "$(curl -s "$SCAN_BASE/health")" '.capabilities.demoUsers' 'false'
assert_json "the scan-capable instance advertises it too" "$(curl -s "$SCAN_BASE/health")" '.capabilities.schemaImport' 'true'

# ---- 2. The SSRF guard is on by default ----
assert_eq "a loopback target is refused on the default server" \
  "$(scan_status Admin "$FRONT_URL" "$BASE")" "400"
BLOCKED=$(scan "$FRONT_URL" "$BASE")
assert_json "the refusal is a failure response" "$BLOCKED" '.success' 'false'
assert_contains "the refusal explains itself" "$BLOCKED" 'private address'
assert_eq "the metadata address is refused" \
  "$(scan_status Admin 'http://169.254.169.254/latest/meta-data/' "$BASE")" "400"
assert_eq "a non-http scheme is refused" \
  "$(scan_status Admin 'file:///etc/passwd' "$BASE")" "400"
assert_eq "a missing URL is refused" \
  "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$SCAN_BASE/introspect/scan" \
      -H 'Content-Type: application/json' -H "Authorization: Bearer $ADMIN_TOKEN" -d '{}')" "400"

# ---- 3. Scanning requires Admin ----
assert_eq "an Editor may not scan" "$(scan_status Editor "$FRONT_URL")" "403"
assert_eq "a Viewer may not scan" "$(scan_status Viewer "$FRONT_URL")" "403"

# ---- 4. Nothing is created by scanning ----
BEFORE=$(curl -s "$BASE/collections" | jq '.data | length')
PROPOSAL=$(scan "$FRONT_URL")
AFTER=$(curl -s "$BASE/collections" | jq '.data | length')
assert_eq "scanning creates nothing" "$AFTER" "$BEFORE"

# ---- 5. The proposal reflects the frontend ----
assert_json "the scan succeeded" "$PROPOSAL" '.success' 'true'
assert_json "the shell is recognised as a SPA" "$PROPOSAL" '.data.framework' 'Vite SPA (React)'
assert_json "the site title was read" "$PROPOSAL" '.data.siteTitle' 'Acme Studio'
assert_jq "the bundle's collection calls were found" "$PROPOSAL" \
  '[.data.collections[].slug] | index("blog-posts") != null'
assert_jq "a second collection was found" "$PROPOSAL" \
  '[.data.collections[].slug] | index("products") != null'
assert_jq "the sitemap's page family was found" "$PROPOSAL" \
  '[.data.collections[].slug] | index("blog") != null'
assert_json "the scanner explains its strategy" "$PROPOSAL" \
  '.data.strategy | contains("app bundle API calls")' 'true'

BLOG='.data.collections[] | select(.slug=="blog-posts")'
for pair in "coverImage:image" "excerpt:textarea" "publishedAt:date" "author:text" "tags:json" "body:markdown"; do
  key="${pair%%:*}"; want="${pair##*:}"
  assert_json "blog-posts.$key is a $want field" "$PROPOSAL" \
    "[$BLOG | .fields[] | select(.key==\"$key\")][0].type" "$want"
done
assert_json "the title field is required and marks the title" "$PROPOSAL" \
  "[$BLOG | .fields[] | select(.key==\"title\")][0] | .required and .isTitleField" 'true'
assert_json "the slug field exists" "$PROPOSAL" \
  "[$BLOG | .fields[] | select(.key==\"slug\")][0].type" "slug"
assert_jq "every proposed field carries evidence" "$PROPOSAL" \
  "[$BLOG | .fields[] | .evidence | length > 0] | all"
assert_jq "every proposed field carries a confidence score" "$PROPOSAL" \
  "[$BLOG | .fields[] | .confidence > 0] | all"
assert_jq "the collection itself carries evidence" "$PROPOSAL" \
  "[$BLOG | .evidence | length > 0] | all"

PRODUCTS='.data.collections[] | select(.slug=="products")'
for pair in "price:number" "currency:text" "sku:text" "company:text" "coverImage:image"; do
  key="${pair%%:*}"; want="${pair##*:}"
  assert_json "products.$key is a $want field" "$PROPOSAL" \
    "[$PRODUCTS | .fields[] | select(.key==\"$key\")][0].type" "$want"
done
assert_jq "product-only fields do not leak into the blog" "$PROPOSAL" \
  "[$BLOG | .fields[] | select(.key==\"price\")] | length == 0"
assert_jq "a name seen once in the bundle stays out of the schema" "$PROPOSAL" \
  "[$BLOG | .fields[] | select(.key==\"copyrightYear\")] | length == 0"

# ---- 6. Seed items lifted from the real pages ----
assert_json "the blog collection is seeded from its sample page" "$PROPOSAL" \
  "[$BLOG | .seedItems | length] | .[0] > 0" 'true'
assert_json "the seeded title comes from the page" "$PROPOSAL" \
  "[$BLOG | .seedItems[0].data.title][0]" "Hello from Vercel"
assert_json "the seeded slug comes from the URL" "$PROPOSAL" \
  "[$BLOG | .seedItems[0].data.slug][0]" "hello-from-vercel"
assert_json "the seeded author was unwrapped from JSON-LD" "$PROPOSAL" \
  "[$BLOG | .seedItems[0].data.author][0]" "Ada Lovelace"
assert_json "the seeded tags became a JSON array" "$PROPOSAL" \
  "[$BLOG | .seedItems[0].data.tags | type][0]" "array"
assert_json "a sitemap-only collection is not seeded" "$PROPOSAL" \
  '(.data.collections[] | select(.slug=="blog") | .seedItems // []) | length' '0'

# ---- 6b. A site with nothing to infer answers with empty lists, not nulls ----
# This is the shape that broke the studio: `"collections": null` made the review
# screen throw on `.collections.length`, so the user saw a blank panel instead of
# "nothing found". Go marshals a nil slice as null, so the API owes the client an
# array here — every list, at every depth.
BARE_PROPOSAL=$(scan "$BARE_URL")
assert_json "a contentless site still scans successfully" "$BARE_PROPOSAL" '.success' 'true'
assert_jq "collections is an array, not null" "$BARE_PROPOSAL" '.data.collections | type == "array"'
assert_jq "and it is empty rather than absent" "$BARE_PROPOSAL" '.data.collections == []'
assert_jq "signals is an array" "$BARE_PROPOSAL" '.data.signals | type == "array"'
assert_jq "warnings is an array" "$BARE_PROPOSAL" '.data.warnings | type == "array"'
assert_jq "no field anywhere in the payload is null" "$BARE_PROPOSAL" \
  '[.data | .. | select(. == null)] | length == 0'
assert_contains "the empty result explains itself" "$BARE_PROPOSAL" 'No collection could be inferred'
assert_jq "a proposal with collections has no nulls either" "$PROPOSAL" \
  '[.data | .. | select(. == null)] | length == 0'

# ---- 7. AI refinement is off without a key, and says so ----
# "Without a key" has to be true of the deployment, and a stored provider lives in
# the shared database rather than in this shell, so the premise is established
# here instead of assumed (see clear_ai_settings).
clear_ai_settings
NOREFINE=$(scan "$FRONT_URL")
assert_json "the AI refinement status is reported" "$NOREFINE" '.meta.aiAvailable' 'false'
assert_json "and the scanner still answers in full" "$NOREFINE" '.success' 'true'
assert_json "no refinement was applied" "$PROPOSAL" '.meta.aiUsed' 'false'
assert_jq "warnings are always an array" "$PROPOSAL" '.meta.warnings | type == "array"'

# ---- 8. The scanner really fetched the bundle, sitemap and sample pages ----
HITS=$(curl -s "http://localhost:$FRONT_PORT/_debug/hits")
assert_jq "the app bundle was fetched" "$HITS" '.hits["/assets/index-ab12cd.js"] > 0'
assert_jq "the sitemap index was followed" "$HITS" '.hits["/sitemap-content.xml"] > 0'
assert_jq "a sample page was fetched" "$HITS" '.hits["/blog/hello-from-vercel"] > 0'

# ---- 9. Applying the proposal uses the ordinary collection endpoint ----
EXISTING=$(curl -s "$BASE/collections" | jq -r '.data[] | select(.slug=="blog-posts") | .id')
if [ -n "$EXISTING" ]; then
  curl -s -o /dev/null -X DELETE "$BASE/collections/$EXISTING" -H "Authorization: Bearer $ADMIN_TOKEN"
fi

APPLY_BODY=$(echo "$PROPOSAL" | jq -c "$BLOG | {name, slug, description, icon, fields, seedItems}")
CREATE=$(curl -s -X POST "$SCAN_BASE/collections" -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $ADMIN_TOKEN" -d "$APPLY_BODY")
assert_json "the proposal was accepted as a collection" "$CREATE" '.success' 'true'
assert_json "the collection kept its slug" "$CREATE" '.data.slug' 'blog-posts'
assert_json "field types survived the round trip" "$CREATE" \
  '[.data.fields[] | select(.key=="coverImage")][0].type' 'image'
assert_json "the seeded item was created" "$CREATE" '.seededCount' '1'

assert_jq "the collection is listed" "$(curl -s "$BASE/collections")" \
  '[.data[].slug] | index("blog-posts") != null'

ITEMS=$(curl -s "$BASE/content/blog-posts")
assert_json "the seeded draft is readable through the content API" "$ITEMS" \
  '[.data[] | select(.slug=="hello-from-vercel")] | length' '1'
assert_json "the seeded item carries the scanned title" "$ITEMS" \
  '[.data[] | select(.slug=="hello-from-vercel")][0].data.title' 'Hello from Vercel'
assert_json "the seeded item is a draft" "$ITEMS" \
  '[.data[] | select(.slug=="hello-from-vercel")][0].status' 'draft'

# Applying the same proposal twice is rejected: the UI relies on this to skip.
assert_eq "re-applying the same proposal is a conflict" \
  "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$SCAN_BASE/collections" \
      -H 'Content-Type: application/json' -H "Authorization: Bearer $ADMIN_TOKEN" -d "$APPLY_BODY")" "409"

# ---- 10. Clean up so the suite can run again ----
CREATED_ID=$(echo "$CREATE" | jq -r '.data.id')
curl -s -o /dev/null -X DELETE "$BASE/collections/$CREATED_ID" -H "Authorization: Bearer $ADMIN_TOKEN"
assert_jq "cleanup removed the scanned collection" "$(curl -s "$BASE/collections")" \
  '[.data[].slug] | index("blog-posts") == null'

summary
