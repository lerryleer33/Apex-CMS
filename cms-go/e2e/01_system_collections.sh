#!/usr/bin/env bash
# E2E: health, auth/me, collections CRUD (incl. duplicate slug, cascade delete).
set -euo pipefail
cd "$(dirname "$0")"
source ./helpers.sh

section "System & Health"

body=$(http GET /health)
assert_json "health status ok"                "$body" '.status'                "ok"
assert_json "engine name"                     "$body" '.engine'                "Modern Headless CMS"
assert_json "version"                         "$body" '.version'               "1.2.0"
assert_json "capability: dynamicSchema"       "$body" '.capabilities.dynamicSchema'  "true"
# The UI hides persona switching and pre-filled demo credentials unless this is
# true, so a production deployment never advertises accounts it does not seed.
assert_json "capability: demoUsers (dev default)" "$body" '.capabilities.demoUsers' "true"
assert_json "capability: sitemapGeneration"   "$body" '.capabilities.sitemapGeneration' "true"

section "Auth / Role Resolution"

# Anonymous requests are least-privilege Viewer (never implicit Admin).
body=$(curl -s "$BASE/auth/me")
assert_json "anonymous role is Viewer"         "$body" '.data.user.role' "Viewer"
assert_json "anonymous is read-only"          "$body" '.data.permissions.isReadOnly' "true"

# Signed-in sessions resolve per-user roles from the JWT.
LOGIN=$(curl -s -X POST "$BASE/auth/login" -H 'Content-Type: application/json' \
  -d '{"email":"alex.rivera@cms-studio.io","password":"demo1234"}')
ADMIN_TOKEN=$(echo "$LOGIN" | jq -r '.data.token')
assert_ne "admin login for role tests"        "$ADMIN_TOKEN" ""
body=$(curl -s "$BASE/auth/me" -H "Authorization: Bearer $ADMIN_TOKEN")
assert_json "jwt role resolved (Admin)"       "$body" '.data.user.role' "Admin"
assert_json "admin can write content"         "$body" '.data.permissions.canWriteContent' "true"

ELENA=$(curl -s -X POST "$BASE/auth/login" -H 'Content-Type: application/json' \
  -d '{"email":"elena.rostova@cms-studio.io","password":"demo1234"}')
EDITOR_TOKEN=$(echo "$ELENA" | jq -r '.data.token')
body=$(curl -s "$BASE/auth/me" -H "Authorization: Bearer $EDITOR_TOKEN")
assert_json "jwt role resolved (Editor)"      "$body" '.data.user.role' "Editor"
assert_json "editor cannot manage webhooks"   "$body" '.data.permissions.canManageWebhooks' "false"

MARCUS=$(curl -s -X POST "$BASE/auth/login" -H 'Content-Type: application/json' \
  -d '{"email":"marcus.chen@cms-studio.io","password":"demo1234"}')
VIEWER_TOKEN=$(echo "$MARCUS" | jq -r '.data.token')
body=$(curl -s "$BASE/auth/me" -H "Authorization: Bearer $VIEWER_TOKEN")
assert_json "jwt role resolved (Viewer)"      "$body" '.data.user.role' "Viewer"
assert_json "viewer is read-only"             "$body" '.data.permissions.isReadOnly' "true"

# Header spoofing is ignored without DEV_HEADER_AUTH on the server.
SPOOF_CODE=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/collections" \
  -H 'x-user-role: Admin' -H 'Content-Type: application/json' -d '{"name":"X","slug":"spoof-x"}')
assert_ne "x-user-role spoof rejected"        "$SPOOF_CODE" "201"

section "Collections CRUD"

SLUG="e2e-col-$(uid)"
body=$(curl -s -X POST "$BASE/collections" -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'Content-Type: application/json' \
  -d "{\"name\":\"E2E Collection\",\"slug\":\"$SLUG\",\"description\":\"created by e2e\"}")
assert_json "create collection success"       "$body" '.success' "true"
assert_json "create returns slug"             "$body" '.data.slug' "$SLUG"
COL_ID=$(echo "$body" | jq -r '.data.id')

body=$(curl -s -X POST "$BASE/collections" -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'Content-Type: application/json' -d "{\"name\":\"E2E Collection\",\"slug\":\"$SLUG\"}")
assert_json "duplicate slug rejected"         "$body" '.success' "false"
assert_status "duplicate slug returns 409"    "/collections" 409 POST "{\"name\":\"X\",\"slug\":\"$SLUG\"}" Admin

body=$(http GET /collections)
assert_contains "collection appears in list"  "$body" "$SLUG"

# default fields were generated (server has no GET /collections/:slug route)
body=$(http GET /collections)
ITEM=$(echo "$body" | jq -c --arg s "$SLUG" '[.data[] | select(.slug==$s)][0]')
assert_ne "collection in list by slug"        "$ITEM" "null"
assert_json "default title field generated"   "$ITEM" '.fields[0].key' "title"
assert_json "default slug field generated"    "$ITEM" '.fields[1].key' "slug"

body=$(curl -s -X PUT "$BASE/collections/$SLUG" -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'Content-Type: application/json' -d '{"description":"updated by e2e"}')
assert_json "update collection"               "$body" '.data.description' "updated by e2e"
assert_json "update preserves id"             "$body" '.data.id' "$COL_ID"

section "Collections: cascade delete"

# create a child item, then delete the collection
body=$(curl -s -X POST "$BASE/content/$SLUG" -H "Authorization: Bearer $EDITOR_TOKEN" \
  -H 'Content-Type: application/json' -d '{"data":{"title":"Orphan Candidate"}}')
assert_json "seed content into collection"    "$body" '.success' "true"

body=$(curl -s -X DELETE "$BASE/collections/$SLUG" -H "Authorization: Bearer $ADMIN_TOKEN")
assert_contains "delete collection message"   "$body" "deleted"

assert_status "collection is gone (404)"      "/collections/$SLUG" 404 DELETE "" Admin
body=$(curl -s "$BASE/content/$SLUG")
assert_json "collection content cascaded away" "$body" '.meta.total' "0"

section "Collections: validation"

body=$(curl -s -X POST "$BASE/collections" -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'Content-Type: application/json' -d '{"name":"NoSlug"}')
assert_json "missing slug rejected"           "$body" '.success' "false"

body=$(curl -s -X POST "$BASE/collections" -H "Authorization: Bearer $EDITOR_TOKEN" \
  -H 'Content-Type: application/json' -d '{"name":"X","slug":"editor-cannot"}')
assert_json "editor cannot create collection" "$body" '.success' "false"

summary
