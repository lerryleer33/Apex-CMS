# Getting started

Run Apex locally, publish a post in Studio, and fetch it from the REST API. You need Git and Docker with Compose.

## Start Apex locally

Clone the repository and start the app and PostgreSQL using the local Compose override. Replace `you@example.com` and `replace-with-a-strong-password` with your own credentials before starting the app. Apex skips the Admin bootstrap when it detects a placeholder.

```bash
git clone https://github.com/lerryleer33/Modern-headless-CMS.git
cd Modern-headless-CMS

export JWT_SECRET="$(openssl rand -hex 32)"
export ADMIN_EMAIL="you@example.com"
export ADMIN_PASSWORD="replace-with-a-strong-password"

docker compose -f docker-compose.dokploy.yml -f docker-compose.local.yml up --build -d
curl --fail http://localhost:3000/api/health
```

Keep the same JWT secret across restarts. For a hosted install, follow the [deployment guide](deployment.md).

## Publish your first post

1. Open [Studio](http://localhost:3000/studio) and sign in with the Admin credentials you set.
2. In **Schema**, create a collection with slug `posts`. Add a text field with key `title` and a Markdown field with key `body`.
3. In **Content**, select the collection and create an item titled `Hello Apex` with slug `hello-apex`. Fill in the body and publish the item.

## Read it over REST

```bash
curl --fail http://localhost:3000/api/content/posts/hello-apex
```

The response includes `success: true` and your item in `data`. If you receive a 404, check the collection slug, item slug, and published status.

For public delivery, published items can be read anonymously. For an integration that needs a credential, create a scoped key in **API & Keys**. Continue with the [SDK quick starts](sdks.md), [MCP setup](mcp.md), or [REST guide](content-api.md).
