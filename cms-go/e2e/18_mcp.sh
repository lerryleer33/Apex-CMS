#!/usr/bin/env bash
# E2E: the MCP server. Proves that an API key is a scoped credential on both
# transports — stdio (a local client such as Claude Desktop) and streamable HTTP
# (a remote agent) — and that a tool call can only do what its key may do.
set -euo pipefail
cd "$(dirname "$0")"
source ./helpers.sh

UNIQ="$(uid)"
MCP_BIN="./cms-mcp"
TITLE="MCP item $UNIQ"

section "MCP: an API key carries a role"

viewer_key=$(http POST /rate-limits/keys "{\"name\":\"MCP viewer $UNIQ\",\"role\":\"viewer\"}" | jq -r '.data.fullKey // empty')
editor_key=$(http POST /rate-limits/keys "{\"name\":\"MCP editor $UNIQ\",\"role\":\"editor\"}" | jq -r '.data.fullKey // empty')
scoped_key=$(http POST /rate-limits/keys \
  "{\"name\":\"MCP scoped $UNIQ\",\"role\":\"editor\",\"allowedCollections\":[\"products\"]}" \
  | jq -r '.data.fullKey // empty')

assert_contains "a viewer key is issued"      "$viewer_key" "cms_live_"
assert_contains "an editor key is issued"     "$editor_key" "cms_live_"
assert_contains "a scoped key is issued"      "$scoped_key" "cms_live_"

who=$(curl -s "$BASE/keys/whoami" -H "x-api-key: $viewer_key")
assert_json "whoami reports the key's role"   "$who" '.data.role' "viewer"
assert_json "whoami reports the key's name"   "$who" '.data.name' "MCP viewer $UNIQ"
assert_json "whoami reports its scope"        "$who" '.data.allowedCollections[0]' "*"
assert_eq "whoami never echoes the key itself" \
  "$(printf '%s' "$who" | grep -c "$viewer_key" || true)" "0"

# A session token is not a machine credential: whoami is key-only, even for
# an Admin, because a machine identity is scoped, named and revocable.
assert_status "whoami refuses a session token" /keys/whoami 401 GET "" Admin

section "MCP: the same key is enforced on the REST API it wraps"

create_body="{\"data\":{\"title\":\"$TITLE\"}}"
assert_eq "a viewer key cannot create content over REST" \
  "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/content/articles" \
     -H 'Content-Type: application/json' -H "x-api-key: $viewer_key" -d "$create_body")" "403"
assert_eq "a viewer key can still read content over REST" \
  "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/content/articles" -H "x-api-key: $viewer_key")" "200"
assert_eq "a key scoped to products cannot write to articles" \
  "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/content/articles" \
     -H 'Content-Type: application/json' -H "x-api-key: $scoped_key" -d "$create_body")" "403"
assert_eq "an invalid key is rejected, not downgraded to anonymous" \
  "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/content/articles" -H "x-api-key: cms_live_nothing")" "401"

# --- stdio transport ---------------------------------------------------------

section "MCP over stdio"

stdio_run() { # stdio_run <key> <jsonrpc-lines>
  local key="$1" requests="$2"
  # Keep stdin open briefly so the server can answer before EOF ends the session.
  { printf '%s\n' "$requests"; sleep 2; } \
    | CMS_URL="$BASE_URL" CMS_API_KEY="$key" "$MCP_BIN" 2>/tmp/e2e-mcp-stderr.log
}

stdio_reply() { # stdio_reply <captured-output> <id>
  printf '%s\n' "$1" | jq -c "select(.id == $2)" 2>/dev/null | head -1
}

READ_REQUESTS=$(cat <<'JSON'
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"e2e","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_collections","arguments":{}}}
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"create_content","arguments":{"collection":"articles","data":{"title":"refused"}}}}
JSON
)

read_out=$(stdio_run "$viewer_key" "$READ_REQUESTS")

assert_json "stdio: initialize names the CMS" \
  "$(stdio_reply "$read_out" 1)" '.result.serverInfo.name' "apex-cms"
assert_contains "stdio: tools/list advertises the read tools" \
  "$(stdio_reply "$read_out" 2)" "list_content"
assert_contains "stdio: tools/list advertises the write tools" \
  "$(stdio_reply "$read_out" 2)" "create_content"
assert_contains "stdio: list_collections reaches the API" \
  "$(stdio_reply "$read_out" 3)" "articles"
assert_json "stdio: a viewer key is refused a write" \
  "$(stdio_reply "$read_out" 4)" '.result.isError' "true"
assert_contains "stdio: and the refusal names the role it needs" \
  "$(stdio_reply "$read_out" 4)" "editor"

WRITE_REQUESTS=$(cat <<JSON
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"e2e","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"create_content","arguments":{"collection":"articles","data":{"title":"$TITLE","body":"written by an MCP tool"},"status":"draft"}}}
JSON
)

write_out=$(stdio_run "$editor_key" "$WRITE_REQUESTS")
created=$(stdio_reply "$write_out" 2)
# A successful CallToolResult omits isError entirely, so "not an error" is
# what has to be asserted — `.result.isError` alone would be null.
assert_json "stdio: an editor key creates content" "$created" '.result.isError // false' "false"

created_text=$(printf '%s' "$created" | jq -r '.result.content[0].text // empty')
created_id=$(printf '%s' "$created_text" | jq -r '.id // empty' 2>/dev/null || true)
created_title=$(printf '%s' "$created_text" | jq -r '.data.title // empty' 2>/dev/null || true)
assert_eq "stdio: the tool reports the item it created" "$created_title" "$TITLE"
assert_ne "stdio: the item has a real id" "$created_id" ""

# The write went through the API, so the plain API agrees: this is not a private
# side channel that bypasses the CMS's own storage.
found=$(http GET "/content/articles/$created_id")
assert_eq "stdio: the created item is readable over REST" \
  "$(printf '%s' "$found" | jq -r '.data.data.title')" "$TITLE"
assert_eq "stdio: the body travelled intact" \
  "$(printf '%s' "$found" | jq -r '.data.data.body')" "written by an MCP tool"
# Untouched by the tool: the fields it was not told about are the API's business.
assert_eq "stdio: the item starts as a draft, as the tool said" \
  "$(printf '%s' "$found" | jq -r '.data.status')" "draft"

# And it is findable like any other item, not buried by the tool layer.
listed=$(http GET "/content/articles?limit=100&search=$UNIQ")
assert_eq "stdio: the item appears in a listing" \
  "$(printf '%s' "$listed" | jq -r "[.data[] | select(.id == \"$created_id\")] | length")" "1"

# --- streamable HTTP transport ----------------------------------------------

section "MCP over streamable HTTP"

mcp_http() { # mcp_http <key> <jsonrpc-payload>
  curl -s -X POST "$BASE_URL/api/mcp" \
    -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
    -H "x-api-key: $1" -d "$2"
}

mcp_http_anonymous() {
  curl -s -X POST "$BASE_URL/api/mcp" -H 'Content-Type: application/json' \
    -H 'Accept: application/json, text/event-stream' -d "$1"
}

init=$(mcp_http "$editor_key" \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"e2e","version":"1"}}}')
assert_json "HTTP: initialize names the CMS" "$init" '.result.serverInfo.name' "apex-cms"

tools=$(mcp_http "$editor_key" '{"jsonrpc":"2.0","id":2,"method":"tools/list"}')
assert_contains "HTTP: tools/list advertises list_content" "$tools" "list_content"
assert_contains "HTTP: tools/list advertises delete_content" "$tools" "delete_content"

listing=$(mcp_http "$editor_key" \
  "{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/call\",\"params\":{\"name\":\"list_content\",\"arguments\":{\"collection\":\"articles\",\"search\":\"$TITLE\"}}}")
assert_contains "HTTP: the item created over stdio is visible" "$listing" "$TITLE"

refused=$(mcp_http "$viewer_key" \
  '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"create_content","arguments":{"collection":"articles","data":{"title":"refused over http"}}}}')
assert_json "HTTP: a viewer key is refused a write" "$refused" '.result.isError' "true"

out_of_scope=$(mcp_http "$scoped_key" \
  '{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"create_content","arguments":{"collection":"articles","data":{"title":"outside scope"}}}}')
assert_json "HTTP: a key scoped to products cannot write to articles" \
  "$out_of_scope" '.result.isError' "true"
assert_contains "HTTP: and the reason is the collection rule" \
  "$out_of_scope" "does not have permissions"

bad_tool=$(mcp_http "$editor_key" \
  '{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"no_such_tool","arguments":{}}}')
assert_contains "HTTP: an unknown tool is an error, not a silent success" "$bad_tool" "unknown tool"

assert_eq "HTTP: without a key the endpoint answers 401" \
  "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/mcp" \
     -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}')" "401"
assert_eq "HTTP: a wrong key is 401, never anonymous" \
  "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/mcp" \
     -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
     -H 'x-api-key: cms_live_not_a_key' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}')" "401"
assert_ne "HTTP: an anonymous listing is never served" "$(mcp_http_anonymous '{"jsonrpc":"2.0","id":1,"method":"tools/list"}')" ""

# --- a session token cannot pose as a machine -------------------------------

section "MCP: boundary between sessions and keys"

assert_eq "a JWT session is not accepted on the MCP endpoint" \
  "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/mcp" \
     -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
     -H "Authorization: Bearer $(role_token Admin)" \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}')" "401"

assert_eq "an Admin session still cannot create an API key role that does not exist" \
  "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/rate-limits/keys" \
     -H 'Content-Type: application/json' -H "Authorization: Bearer $(role_token Admin)" \
     -d '{"name":"bad role","role":"superuser"}')" "400"

# --- clean up ---------------------------------------------------------------

[ -n "$created_id" ] && http DELETE "/content/articles/$created_id" >/dev/null 2>&1 || true
for name in "$viewer_key" "$editor_key" "$scoped_key"; do
  id=$(http GET /rate-limits/keys | jq -r ".data[] | select(.fullKey == \"$name\") | .id" | head -1)
  [ -n "$id" ] && http DELETE "/rate-limits/keys/$id" >/dev/null 2>&1 || true
done

summary
