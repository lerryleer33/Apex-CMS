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
assert_json "capability: sitemapGeneration"   "$body" '.capabilities.sitemapGeneration' "true"

section "Auth / Role Resolution"

body=$(http GET /auth/me)
assert_json "default role is Admin"           "$body" '.data.role' "Admin"
assert_json "admin can write content"         "$body" '.data.permissions.canWriteContent' "true"

body=$(ROLE=Viewer http GET /auth/me)
assert_json "viewer role resolved"            "$body" '.data.role' "Viewer"
assert_json "viewer is read-only"             "$body" '.data.permissions.isReadOnly' "true"

body=$(ROLE=Editor http GET /auth/me)
assert_json "editor role resolved"            "$body" '.data.role' "Editor"
assert_json "editor cannot manage webhooks"   "$body" '.data.permissions.canManageWebhooks' "false"

section "Collections CRUD"

SLUG="e2e-col-$(uid)"
body=$(ROLE=Admin http POST /collections "{\"name\":\"E2E Collection\",\"slug\":\"$SLUG\",\"description\":\"created by e2e\"}")
assert_json "create collection success"       "$body" '.success' "true"
assert_json "create returns slug"             "$body" '.data.slug' "$SLUG"
COL_ID=$(echo "$body" | jq -r '.data.id')

body=$(ROLE=Admin http POST /collections "{\"name\":\"E2E Collection\",\"slug\":\"$SLUG\"}")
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

body=$(ROLE=Admin http PUT "/collections/$SLUG" '{"description":"updated by e2e"}')
assert_json "update collection"               "$body" '.data.description' "updated by e2e"
assert_json "update preserves id"             "$body" '.data.id' "$COL_ID"

section "Collections: cascade delete"

# create a child item, then delete the collection
body=$(ROLE=Editor http POST "/content/$SLUG" '{"data":{"title":"Orphan Candidate"}}')
assert_json "seed content into collection"    "$body" '.success' "true"

body=$(ROLE=Admin http DELETE "/collections/$SLUG")
assert_contains "delete collection message"   "$body" "deleted"

assert_status "collection is gone (404)"      "/collections/$SLUG" 404 DELETE "" Admin
body=$(http GET "/content/$SLUG")
assert_json "collection content cascaded away" "$body" '.meta.total' "0"

section "Collections: validation"

body=$(ROLE=Admin http POST /collections '{"name":"NoSlug"}')
assert_json "missing slug rejected"           "$body" '.success' "false"

body=$(ROLE=Editor http POST /collections '{"name":"X","slug":"editor-cannot"}')
assert_json "editor cannot create collection" "$body" '.success' "false"

summary
