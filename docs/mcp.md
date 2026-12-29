# Model Context Protocol (MCP)

Connect an MCP client to browse collections, read entries, and work with content in Apex CMS. Use a separate API key for each agent. Start with a collection-scoped Viewer key for read-only use. Give an agent an Editor key only when its workflow needs to create, update, publish, or delete content.

## Connect over Streamable HTTP

1. In Studio, open **API & Keys** as an Admin. Create an enabled key with the collections and request quotas the client needs.
2. In the client, add a **Streamable HTTP** server at `https://cms.example.com/api/mcp`. Replace the hostname with your Apex deployment.
3. Add an `x-api-key` header with the key value. **Settings → AI & Models → MCP Server** provides copyable configuration with your current domain.
4. Connect, list the tools, and call `list_collections`. Then call `list_content` with `{"collection":"posts","status":"published","limit":3}` using a collection within the key's scope.

Check the key directly when diagnosing connection or permission issues:

```bash
curl --fail "https://cms.example.com/api/keys/whoami" \
  -H "x-api-key: $CMS_API_KEY"
```

The response shows the key's role, allowed collections, and quota. The MCP client sends the key on every HTTP request.

## Connect over local stdio

Build the helper from the Apex checkout. The build uses the Go version listed in `cms-go/go.mod`.

```bash
cd cms-go
go build -o cms-mcp ./cmd/cms-mcp
```

Configure your client to launch the binary. Use the absolute path and the root CMS URL. The helper makes HTTP requests to that URL.

```json
{
  "mcpServers": {
    "apex-cms": {
      "command": "/absolute/path/to/cms-mcp",
      "env": {
        "CMS_URL": "https://cms.example.com",
        "CMS_API_KEY": "cms_live_replace_with_your_key"
      }
    }
  }
}
```

Store the key in your client's secret store where supported and keep real credentials out of version control. Restart or reload the client after changing its configuration.

## Tool reference

| Access | Tools |
|---|---|
| Viewer or Editor | `cms_status`, `list_collections`, `list_content`, `get_content`, `list_media` |
| Editor | `create_content`, `update_content`, `publish_content`, `delete_content`, `upload_media` |
| Editor with a configured AI provider | `optimize_seo`, `translate_content` |

The client discovers argument schemas through `tools/list`. Tool calls use the same API permissions, collection rules, and rate limits as an SDK or REST client. Viewer keys can read published entries. Content deletion moves entries to the trash.

## Troubleshoot a connection

- **401:** Verify the header and key value with `/api/keys/whoami`. Confirm the key belongs to the deployment the client connects to.
- **403 or tool error:** Check the role, collection scope, and [granular permissions](permissions.md). A tool can be discoverable even when the current key cannot execute it.
- **429:** Check key usage and quotas. Retry after the quota window resets.
- **Stdio exits:** Check the client's stderr log for the startup error. Confirm the binary runs locally and can reach `CMS_URL`.
- **AI tool unavailable:** Configure a provider as described in [AI features](ai.md).
