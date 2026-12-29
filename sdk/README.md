# @apex-cms/sdk

Official TypeScript client for **Apex CMS**. Zero dependencies — global
`fetch` only (Node 18+, browsers, Bun, Deno, edge runtimes).

## Install

```bash
npm install @apex-cms/sdk
```

Until published to npm, use it straight from the repository:

```bash
npm install github:lerryleer33/Modern-headless-CMS#main
# or copy the sdk/ folder into your project
```

## Quick start

```ts
import { createClient } from '@apex-cms/sdk';

const cms = createClient({
  baseUrl: 'https://apexcms.id',
  apiKey: process.env.APEX_API_KEY, // Viewer key for reads, Editor for writes
});

// List published posts with the author relation embedded
const { items, total } = await cms.content('posts').list({
  limit: 10,
  sort: 'createdAt:desc',
  populate: ['author'],
});

// One item by slug
const post = await cms.content('posts').get('hello-world', { populate: ['*'] });

// Create + publish (Editor key)
const draft = await cms.content('posts').create({ title: 'Halo', body: '…' });
await cms.content('posts').publish(draft.id);

// Resized image URL (on-the-fly transform, CDN-cacheable)
const url = cms.media.transformUrl(assetId, { w: 800, h: 450, fit: 'cover' });

// GraphQL
const data = await cms.graphql(`{ content(collection: "posts", limit: 5) { slug data { title } } }`);

// Public form + comments + analytics beacon
await cms.submitForm('kontak', { name: 'Rani', message: 'Halo!' });
await cms.comments.post('posts', 'hello-world', { authorName: 'Rani', body: 'Bagus!' });
await cms.trackView('/blog/hello-world', { collectionSlug: 'posts', itemSlug: 'hello-world' });
```

## API

| Method | Description |
|---|---|
| `collections()` | All collection schemas |
| `content(slug).list(opts)` | Paginated list: `status, search, sort, limit, page, populate, fields` |
| `content(slug).get(idOrSlug, {populate})` | One item |
| `content(slug).create(data, {status, slug, publishAt})` | Create (draft by default) |
| `content(slug).update(id, patch)` / `.publish(id)` / `.remove(id)` | Update, publish, trash |
| `media.list()` / `media.import({url \| dataBase64, …})` | Media library, import with AI alt text |
| `media.transformUrl(id, {w, h, fit, q, format})` | Resized image URL |
| `graphql(query, variables)` | GraphQL read query |
| `submitForm(name, data)` | Public form → studio Inbox |
| `comments.list/post` | Blog comments (moderated) |
| `trackView(path, opts)` | Pageview beacon |
| `translate(texts, 'en' \| 'id')` | AI translation |

Errors throw `ApexError` with `status` and the server message.
Anonymous clients (no `apiKey`) can read published content only.

Full documentation lives in [`../docs/`](../docs/README.md).
