# Apex CMS Python SDK

Official Python client for [Apex CMS](../../docs/README.md) (Modern Headless CMS).
Zero dependencies, Python 3.9+.

```bash
pip install apex-cms
```

```python
from apex_cms import create_client

cms = create_client("https://apexcms.id", api_key="cms_...")  # key optional for public reads

posts = cms.content("posts").list(limit=10, populate=["author"])
post = cms.content("posts").get("hello-world")
draft = cms.content("posts").create({"title": "Halo", "body": "..."})
cms.content("posts").publish(draft["id"])

cover = cms.media.transform_url(post["data"]["cover_id"], w=800)
cms.submit_form("kontak", {"nama": "Budi", "pesan": "Halo"})
cms.track_view("/blog/hello-world", collection_slug="posts", item_slug="hello-world")
```

Full API mirrors the TypeScript SDK: collections, content CRUD + publish,
media list/import/transform, GraphQL, forms, comments, analytics, AI translate.
Errors raise `ApexError` with `.status`.
