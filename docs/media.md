# Media

Upload in the studio **Media** tab (local disk or S3/MinIO), or import
programmatically — exactly one of `url` (server fetches, SSRF-guarded)
or `dataBase64` (+ `filename`):

```bash
curl -X POST https://your-cms.example/api/media/import \
  -H "x-api-key: $EDITOR_KEY" -H 'Content-Type: application/json' \
  -d '{"url":"https://example.com/photo.jpg","folder":"blog"}'
```

Blank alt text/caption/tags are filled by AI when a provider is
configured (`aiAltText: false` to skip); the response reports
`altTextSource: provided|ai|fallback`. SVG uploads are sanitized
(scripts and event handlers rejected).

## Image transforms

Resize/crop on the fly by asset id — no pre-generated variants:

```
GET /api/media/transform?id=<mediaId>&w=800&h=450&fit=cover&q=82&format=auto
```

- `w` / `h` 1–4000; one dimension scales proportionally
- `fit=contain` (default) preserves aspect inside the box and never
  upscales; `fit=cover` fills the box with a center crop
- `q` JPEG quality 1–100 (default 82)
- `format=auto|jpeg|png` — auto picks PNG only when the source has
  alpha. Sources may be JPEG/PNG/GIF/WebP
- Responses carry an ETag and `Cache-Control: public, s-maxage=86400`
  so a CDN serves repeats from the edge

The Media Library card has a **w=800** button that copies a transform
URL. In the SDK: `cms.media.transformUrl(id, { w: 800, fit: 'cover' })`.
