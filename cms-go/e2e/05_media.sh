#!/usr/bin/env bash
# E2E: media CRUD, filters, WebP conversion, AI alt-text fallback.
set -euo pipefail
cd "$(dirname "$0")"
source ./helpers.sh

section "Media: create & read"

FNAME="e2e-asset-$(uid).png"
IMG_URL="$BASE_URL/img/$FNAME"
body=$(ROLE=Editor http POST /media "{\"filename\":\"$FNAME\",\"url\":\"$IMG_URL\",\"altText\":\"an e2e test asset\",\"size\":240000,\"width\":1600,\"height\":900,\"format\":\"png\",\"folder\":\"e2e\",\"tags\":[\"e2e\",\"test\"]}")
assert_json "create media asset"               "$body" '.success' "true"
assert_json "create returns payload"           "$body" '.data.filename' "$FNAME"
assert_json "aspect ratio computed"            "$body" '.data.aspectRatio' "16:9"
assert_json "asset credits the Editor who registered it" "$body" '.data.uploadedBy' "Elena Rostova"

body=$(ROLE=Editor http POST /media '{"filename":"def-folder.png","url":"http://x/def-folder.png"}')
assert_json "folder defaulted to general"      "$body" '.data.folder' "general"
assert_json "format derived from extension"    "$body" '.data.format' "png"
DEFAULT_ID=$(echo "$body" | jq -r '.data.id')
MEDIA_ID=$(http GET /media | jq -r --arg f "$FNAME" '[.data[] | select(.filename==$f)][0].id')

assert_status "anon cannot list media" "/media" 401
body=$(http GET /media)
assert_json "media list success"               "$body" '.success' "true"
assert_contains "list includes new asset"      "$body" "$FNAME"
assert_json "list meta has totalBytes"         "$body" '.meta.totalBytes > 0' "true"
assert_json "list meta has webpCount"          "$body" '.meta.webpCount != null' "true"

body=$(http GET "/media?folder=e2e")
assert_json "filter by folder"                 "$body" '[.data[] | select(.id=="'$MEDIA_ID'")] | length' "1"

body=$(http GET "/media?format=png&folder=e2e")
assert_json "filter by format"                 "$body" '[.data[] | select(.id=="'$MEDIA_ID'")] | length' "1"

body=$(http GET "/media?seoAudit=missing_alt")
assert_json "seoAudit missing_alt excludes ours" "$body" '[.data[] | select(.id=="'$MEDIA_ID'")] | length' "0"

body=$(http GET "/media?search=e2e")
assert_contains "search finds asset"           "$body" "$FNAME"

body=$(http GET "/media?sortBy=size_desc")
assert_json "sort size_desc works"             "$body" '.success' "true"

section "Media: update"

body=$(ROLE=Editor http PUT "/media/$MEDIA_ID" '{"title":"Renamed Asset","altText":"updated alt text"}')
assert_json "update title"                     "$body" '.data.title' "Renamed Asset"
assert_json "update altText"                   "$body" '.data.altText' "updated alt text"

ROLE=Viewer assert_status "viewer cannot update media" "/media/$MEDIA_ID" 403 PUT '{"title":"X"}' Viewer

section "Media: WebP conversion"

# Conversion without a converted file is refused, not simulated.
body=$(ROLE=Editor http POST "/media/$MEDIA_ID/convert-webp" '{"webpSize":60000}')
assert_json "webp without file refused"        "$body" '.success' "false"
body=$(ROLE=Editor http POST "/media/$MEDIA_ID/convert-webp" '{"webpUrl":"/uploads/2026/01/converted.webp","webpSize":60000}')
assert_json "webp conversion success"          "$body" '.success' "true"
assert_contains "webp savings reported"        "$body" "Saved"
assert_json "asset marked converted"           "$body" '.data.isWebpConverted' "true"

# Registering an external asset cannot claim a local file (deleting the
# row would delete the file, possibly another tenant's).
body=$(ROLE=Editor http POST /media '{"filename":"claim.png","url":"/uploads/2026/01/someone-elses.png"}')
assert_json "claiming local file refused"      "$body" '.success' "false"

# converting again reports already-webp
body=$(ROLE=Editor http POST "/media/$MEDIA_ID/convert-webp" '{}')
assert_contains "re-conversion is a no-op"     "$body" "already in WebP"

assert_status "webp unknown asset 404"         "/media/media_does_not_exist/convert-webp" 404 POST '{}' Editor

section "Media: AI alt-text (fallback, no GEMINI_API_KEY)"

# The fallback below only happens on a deployment with no provider, and a stored
# provider outranks the environment — so a row left behind by an earlier run has
# to go first, or this section would call a stand-in that is no longer running.
clear_ai_settings

body=$(ROLE=Editor http POST /media/ai-alt-text '{"filename":"team-photo.jpg","title":"Our Team at Summit"}')
assert_json "alt-text fallback success"        "$body" '.success' "true"
assert_json "alt-text fallback source"         "$body" '.source' "smart_fallback"
# An unconfigured deployment says which problem it hit, so a locally produced
# alt text is never mistaken for what a model would have written.
assert_json "and says it fell back for want of a provider" "$body" '.reason' "not_configured"
assert_ne "alt text is non-empty"              "$(echo "$body" | jq -r '.data.altText // "null"')" "null"

section "Media: delete & cleanup"

assert_status "delete unknown asset 404"       "/media/media_does_not_exist" 404 DELETE "" Editor

body=$(ROLE=Editor http DELETE "/media/$MEDIA_ID")
assert_json "delete asset success"             "$body" '.success' "true"
assert_status "deleted asset is 404"           "/media/$MEDIA_ID" 404 PUT '{"title":"X"}' Editor

ROLE=Editor http DELETE "/media/$DEFAULT_ID" > /dev/null
summary
