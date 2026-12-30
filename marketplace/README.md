# Apex CMS plugin

Connect your agent to [Apex CMS](https://apexcms.id), a self-hosted
headless CMS in a single Go binary.

12 MCP tools: cms_status, list_collections, list_content, get_content,
list_media, upload_media, create_content, update_content,
publish_content, delete_content, optimize_seo, translate_content.

Setup: create an Editor API key in Studio (API & Keys), scoped to the
collections the agent may touch, and put it in the `x-api-key` header.
Self-hosted instances: replace the server URL with your own domain.

Docs: https://apexcms.id/docs · Privacy: https://apexcms.id/privacy
