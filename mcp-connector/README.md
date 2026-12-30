# @apex-cms/mcp

Connect any MCP agent to [Apex CMS](https://apexcms.id): Claude Code,
Cursor, Antigravity, VS Code, Claude Desktop, or your own agent.

Create an API key in Studio (API & Keys, role Editor, scoped to the
collections the agent may touch), then:

## Claude Code
```bash
claude mcp add apex-cms -e APEX_BASE_URL=https://apexcms.id -e APEX_API_KEY=cms_... -- npx -y @apex-cms/mcp
```

## Cursor / Claude Desktop / Antigravity (mcpServers JSON)
```json
{
  "mcpServers": {
    "apex-cms": {
      "command": "npx",
      "args": ["-y", "@apex-cms/mcp"],
      "env": { "APEX_BASE_URL": "https://apexcms.id", "APEX_API_KEY": "cms_..." }
    }
  }
}
```

## Remote MCP (ChatGPT, Claude.ai, Antigravity serverUrl)
Point the client at `https://apexcms.id/api/mcp` with header
`x-api-key: cms_...` — no local process needed.

12 tools: cms_status, list_collections, list_content, get_content,
list_media, upload_media, create_content, update_content,
publish_content, delete_content, optimize_seo, translate_content.
