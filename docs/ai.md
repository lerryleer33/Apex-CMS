# AI features

Configure one provider in **Settings → AI & Models** (keys are stored
sealed with AES-256-GCM): Gemini, OpenRouter, Qwen, or Cloudflare
Workers AI (Account ID field included; free tier ≈10k Neurons/day).
Tenant workspaces use their own keys; env keys serve only the
operator workspace.

- **AI All** in the editor generates title, slug, body, excerpt, SEO
  and every text field of the collection from a brief — review before
  applying, nothing saves until you do
- **SEO assistant** writes meta title/description/keyword
- **Translate** buttons convert all text fields ID↔EN in one call
  (markdown, URLs and brand names preserved), also
  `POST /api/ai/translate` and the MCP `translate_content` tool
- **Alt text** for media, including on import

Without a provider, AI endpoints answer an honest 503 with the remedy
— never fake output.
