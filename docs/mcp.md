# MCP (Model Context Protocol)

Apex CMS is an MCP server, so AI agents can manage content directly.
Settings → AI & Models → **MCP Server** has copy-paste snippets with
your domain filled in.

- **HTTP**: `POST https://your-cms.example/api/mcp` with header
  `x-api-key: <Editor key>` (Streamable HTTP; Claude Code, Google
  Antigravity `serverUrl` + `headers`, etc.)
- **Stdio**: build `cms-go/cmd/cms-mcp`, set `CMS_URL` + `CMS_API_KEY`
  (Cursor, Claude Desktop)

Tools: `cms_status`, `list_collections`, `list_content`,
`get_content`, `list_media`, `create_content`, `update_content`,
`publish_content`, `delete_content`, `optimize_seo`, `upload_media`,
`translate_content`. Tools re-enter the same API, so role, collection
scope and rate limits of the key apply. Give agents their own Editor
key, scoped to the collections they need.
