# GraphQL

`POST /api/graphql` with `{ "query": "...", "variables": {...} }`.
Read-only; writes go through REST or MCP. Anonymous/Viewer see
published only. Aliases, variables with defaults, and nested selection
are supported; mutations, fragments, directives and introspection are
not. Max 20 root fields, `limit` clamped 1–200.

```graphql
{
  collections { slug name fields { key type } }
  content(collection: "posts", limit: 5, search: "rust") {
    slug status data { title excerpt } seo { metaTitle }
  }
  item(collection: "posts", slug: "hello-world") { data { title body } }
}
```

API keys restricted to specific collections cannot use GraphQL; use an
unrestricted Viewer key or REST.

Relation fields expand when you select subfields, e.g.
`data { author { slug data { name } } }` embeds the target item
(published only for public readers; granular permissions apply to the
target too). Without subfields the relation stays a slug (or slug list).
