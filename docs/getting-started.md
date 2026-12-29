# Getting started

## Run it

```bash
git clone https://github.com/lerryleer33/Modern-headless-CMS.git
cd Modern-headless-CMS
cp .env.deploy.example .env   # set JWT_SECRET and DATABASE_URL at minimum
docker compose -f docker-compose.dokploy.yml up -d
```

Or build from source: `cd cms-go && go build -o cms-server .` plus
`pnpm install && pnpm build` for the studio. The binary serves the API
and the studio from one port (default 3000).

## First steps

1. Open the studio, register the first account — it becomes Admin of
   the default workspace. Email verification applies when Resend is
   configured (`RESEND_API_KEY` + `APP_URL`).
2. **Schema** → create a collection (e.g. `posts`) and add fields.
   Field types: text, textarea, markdown, number, boolean, date,
   select, image, slug, json, relation.
3. **Content** → create an item, publish it.
4. Read it back anonymously:

```bash
curl https://your-cms.example/api/content/posts
```

5. Create an API key in **API & Keys** (Viewer for frontends, Editor
   for integrations) and use the [SDK](../sdk/README.md) or REST.

Demo users are **off** by default; set `SEED_DEMO_USERS=1` only for
local evaluation. `JWT_SECRET` is required — the server refuses to
boot with a placeholder.
