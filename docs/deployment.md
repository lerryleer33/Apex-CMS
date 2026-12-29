# Deployment

One binary + PostgreSQL. Docker/Dokploy files ship in the repo
(`Dockerfile`, `docker-compose.dokploy.yml`). Follow the [Dokploy deployment walkthrough](../DEPLOY-DOKPLOY.md) for platform setup, environment variables, and troubleshooting. See [Getting started](getting-started.md) for a local build.

Required environment: `DATABASE_URL`, `JWT_SECRET`. Recommended:
`APP_URL` (required when email is on), `TRUSTED_PROXIES` behind
Traefik/Dokploy/Cloudflare so client IPs are real, `RESEND_API_KEY`
for mail, S3 variables for object storage, AI provider keys, and
`GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` or
`GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET` for social sign-in as
desired. Schema migrations run automatically at boot.

Put Cloudflare (or any CDN) in front: anonymous content reads and
image transforms are cacheable; add a Cache Rule for `/api/content/*`
(eligible for cache, respect origin TTL) since Cloudflare does not
cache API JSON by default.

**Scaling**: a single instance comfortably serves typical CMS traffic
(paginated SQL, gzip, edge caching). Redis is intentionally not
required; it becomes relevant only when running multiple instances
(shared throttling/scheduler) or very high write-queue volume.
