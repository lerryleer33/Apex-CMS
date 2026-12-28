#!/usr/bin/env bash
# E2E: real multipart media upload — validation, disk storage, public serving, delete cleanup.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/helpers.sh"

section "08 — Media Multipart Upload"

# Tiny valid PNG (1x1 transparent) as base64; no external fixtures needed.
PNG_B64="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
TMP_PNG="$(mktemp /tmp/cms-upload-XXXXXX.png)"
TMP_TXT="$(mktemp /tmp/cms-upload-XXXXXX.txt)"
trap 'rm -f "$TMP_PNG" "$TMP_TXT"' EXIT
base64 -d <<< "$PNG_B64" > "$TMP_PNG" 2>/dev/null || echo "$PNG_B64" | base64 -D > "$TMP_PNG" 2>/dev/null || echo "$PNG_B64" | base64 --decode > "$TMP_PNG"

AUTH="Authorization: Bearer $(role_token Admin)"
VIEWER_AUTH="Authorization: Bearer $(role_token Viewer)"

# 1. Happy path: PNG upload with metadata
UP_RESP=$(curl -s -X POST "$BASE/media/upload" \
  -H "$AUTH" \
  -F "file=@$TMP_PNG;type=image/png" \
  -F "title=E2E Upload Probe" \
  -F "folder=general" \
  -F "tags=e2e,upload")
assert_json "upload PNG success"           "$UP_RESP" '.success' "true"
UPLOAD_URL=$(echo "$UP_RESP" | jq -r '.data.url')
ASSET_ID=$(echo "$UP_RESP" | jq -r '.data.id')
UPLOAD_ID="$ASSET_ID"
assert_contains "upload stored under /uploads" "$UPLOAD_URL" "/uploads/"

# 2. Dimensions were detected server-side (1x1 PNG)
assert_json "PNG dimensions detected"      "$UP_RESP" '.data.width' "1"

# 3. The file is publicly served
HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" "$BASE_URL$UPLOAD_URL")
assert_eq "uploaded file is served" "$HTTP_CODE" "200"

CONTENT_TYPE=$(curl -s -o /dev/null -w "%{content_type}" "$BASE_URL$UPLOAD_URL")
assert_contains "served with PNG content-type" "$CONTENT_TYPE" "image/png"

# 4. Asset is listed in the library
LIST_BODY=$(http GET /media)
assert_json "uploaded asset appears in /media" "$LIST_BODY" ".data[] | select(.id==\"$ASSET_ID\") | .title" "E2E Upload Probe"

# 5. Rejects disallowed file types
BAD_RESP=$(curl -s -X POST "$BASE/media/upload" \
  -H "$AUTH" \
  -F "file=@$TMP_TXT;type=text/plain")
assert_json "rejects text/plain upload" "$BAD_RESP" '.success' "false"

# 6. Rejects when no file is attached
NOFILE_RESP=$(curl -s -X POST "$BASE/media/upload" -H "$AUTH")
assert_json "rejects missing file field" "$NOFILE_RESP" '.success' "false"

# 7. Viewer token is forbidden
VIEWER_RESP=$(curl -s -X POST "$BASE/media/upload" \
  -H "$VIEWER_AUTH" \
  -F "file=@$TMP_PNG;type=image/png")
assert_json "viewer forbidden from upload" "$VIEWER_RESP" '.success' "false"

# 8. Delete removes the asset AND the disk file
DEL_BODY=$(ROLE=Admin http DELETE "/media/$UPLOAD_ID")
assert_json "delete uploaded asset" "$DEL_BODY" '.success' "true"
GONE_CODE=$(curl -s -o /dev/null -w "%{http_code}" "$BASE_URL$UPLOAD_URL")
assert_eq "file removed from disk after delete" "$GONE_CODE" "404"

# 9. Scripted SVG is rejected; a plain SVG is served inert.
TMP_SVG="$(mktemp /tmp/cms-upload-XXXXXX.svg)"
printf '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="1" height="1"/></svg>' > "$TMP_SVG"
SVG_RESP=$(curl -s -X POST "$BASE/media/upload" -H "$AUTH" -F "file=@$TMP_SVG;type=image/svg+xml")
assert_json "scripted SVG rejected" "$SVG_RESP" '.success' "false"
printf '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>' > "$TMP_SVG"
SVG_RESP=$(curl -s -X POST "$BASE/media/upload" -H "$AUTH" -F "file=@$TMP_SVG;type=image/svg+xml")
assert_json "plain SVG accepted" "$SVG_RESP" '.success' "true"
SVG_URL=$(echo "$SVG_RESP" | jq -r '.data.url')
SVG_HEADERS=$(curl -s -D - -o /dev/null "$BASE_URL$SVG_URL")
assert_contains "uploads served with CSP sandbox" "$SVG_HEADERS" "[Cc]ontent-[Ss]ecurity-[Pp]olicy: sandbox"
assert_contains "uploads served nosniff" "$SVG_HEADERS" "[Xx]-[Cc]ontent-[Tt]ype-[Oo]ptions: nosniff"
# No directory listing of every tenant's files.
LIST_CODE=$(curl -s -o /dev/null -w "%{http_code}" "$BASE_URL/uploads/")
assert_eq "uploads directory is not listed" "$LIST_CODE" "404"
rm -f "$TMP_SVG"

summary
