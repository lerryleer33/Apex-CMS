"""Official Python client for Apex CMS (Modern Headless CMS).

Zero dependencies (standard library only).

    from apex_cms import create_client

    cms = create_client("https://apexcms.id", api_key="cms_...")
    posts = cms.content("posts").list(limit=10)
    post = cms.content("posts").get("hello-world")
"""
from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Optional

__all__ = ["create_client", "ApexClient", "ApexError"]
__version__ = "1.0.0"


class ApexError(Exception):
    def __init__(self, message: str, status: int = 0):
        super().__init__(message)
        self.status = status


class _Content:
    def __init__(self, client: "ApexClient", slug: str):
        self._c = client
        self._slug = slug

    def list(self, *, status=None, search=None, sort=None, limit=None,
             page=None, populate=None, fields=None, locale=None) -> dict:
        q = {}
        if status: q["status"] = status
        if search: q["search"] = search
        if sort: q["sort"] = sort
        if limit: q["limit"] = limit
        if page: q["page"] = page
        if populate: q["populate"] = ",".join(populate) if isinstance(populate, (list, tuple)) else populate
        if locale: q["locale"] = locale
        if fields: q["fields"] = ",".join(fields) if isinstance(fields, (list, tuple)) else fields
        body = self._c._request("GET", f"/api/content/{self._slug}", query=q)
        meta = body.get("meta") or {}
        return {"items": body.get("data") or [], "total": meta.get("total", 0),
                "page": meta.get("page", 1), "limit": meta.get("limit", limit or 50),
                "page_count": meta.get("pageCount", 1)}

    def get(self, id_or_slug: str, *, populate=None, locale=None) -> dict:
        q = {}
        if populate: q["populate"] = ",".join(populate) if isinstance(populate, (list, tuple)) else populate
        if locale: q["locale"] = locale
        return self._c._request("GET", f"/api/content/{self._slug}/{id_or_slug}", query=q)["data"]

    def create(self, data: dict, *, status=None, slug=None, publish_at=None) -> dict:
        payload: dict[str, Any] = {"data": data}
        if status: payload["status"] = status
        if slug: payload["slug"] = slug
        if publish_at: payload["publishAt"] = publish_at
        return self._c._request("POST", f"/api/content/{self._slug}", payload=payload)["data"]

    def update(self, item_id: str, patch: dict) -> dict:
        return self._c._request("PUT", f"/api/content/{self._slug}/{item_id}", payload=patch)["data"]

    def publish(self, item_id: str) -> dict:
        return self.update(item_id, {"status": "published"})

    def remove(self, item_id: str) -> dict:
        return self._c._request("DELETE", f"/api/content/{self._slug}/{item_id}")["data"]


class _Media:
    def __init__(self, client: "ApexClient"):
        self._c = client

    def list(self) -> list:
        return self._c._request("GET", "/api/media")["data"]

    def import_media(self, *, url=None, data_base64=None, filename=None, title=None,
                     alt_text=None, folder=None, tags=None, ai_alt_text=None) -> dict:
        payload: dict[str, Any] = {}
        if url: payload["url"] = url
        if data_base64: payload["dataBase64"] = data_base64
        if filename: payload["filename"] = filename
        if title: payload["title"] = title
        if alt_text: payload["altText"] = alt_text
        if folder: payload["folder"] = folder
        if tags: payload["tags"] = tags
        if ai_alt_text is not None: payload["aiAltText"] = ai_alt_text
        return self._c._request("POST", "/api/media/import", payload=payload)["data"]

    def transform_url(self, media_id: str, *, w=None, h=None, fit=None, q=None, format=None) -> str:
        params = {"id": media_id}
        if w: params["w"] = w
        if h: params["h"] = h
        if fit: params["fit"] = fit
        if q: params["q"] = q
        if format: params["format"] = format
        return f"{self._c.base_url}/api/media/transform?" + urllib.parse.urlencode(params)


class ApexClient:
    def __init__(self, base_url: str, api_key: Optional[str] = None, timeout: float = 30.0):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.timeout = timeout
        self.media = _Media(self)

    def content(self, slug: str) -> _Content:
        return _Content(self, slug)

    def collections(self) -> list:
        return self._request("GET", "/api/collections")["data"]

    def graphql(self, query: str, variables: Optional[dict] = None) -> dict:
        body = self._request("POST", "/api/graphql", payload={"query": query, "variables": variables or {}}, raw=True)
        if body.get("errors"):
            raise ApexError(body["errors"][0].get("message", "GraphQL error"))
        return body.get("data") or {}

    def submit_form(self, form: str, data: dict) -> dict:
        return self._request("POST", f"/api/forms/{form}", payload=data)["data"]

    def comments(self, collection: str, slug: str) -> list:
        return self._request("GET", f"/api/comments/{collection}/{slug}")["data"]

    def post_comment(self, collection: str, slug: str, name: str, body: str, email: Optional[str] = None) -> dict:
        payload = {"authorName": name, "body": body}
        if email: payload["authorEmail"] = email
        return self._request("POST", f"/api/comments/{collection}/{slug}", payload=payload)["data"]

    def track_view(self, path: str, *, collection_slug=None, item_slug=None) -> dict:
        payload: dict[str, Any] = {"path": path}
        if collection_slug: payload["collectionSlug"] = collection_slug
        if item_slug: payload["itemSlug"] = item_slug
        return self._request("POST", "/api/analytics/view", payload=payload)["data"]

    def translate(self, texts: dict, target_lang: str) -> dict:
        return self._request("POST", "/api/ai/translate",
                             payload={"texts": texts, "targetLang": target_lang})["data"]["texts"]

    def _request(self, method: str, path: str, *, query=None, payload=None, raw=False) -> dict:
        url = self.base_url + path
        if query:
            url += "?" + urllib.parse.urlencode(query)
        headers = {"Accept": "application/json", "User-Agent": "apex-cms-python/1.0.0"}
        if self.api_key:
            headers["x-api-key"] = self.api_key
        data = None
        if payload is not None:
            data = json.dumps(payload).encode()
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                body = json.loads(resp.read().decode() or "{}")
                status = resp.status
        except urllib.error.HTTPError as e:
            try:
                body = json.loads(e.read().decode() or "{}")
            except Exception:
                body = {}
            raise ApexError(body.get("error") or f"HTTP {e.code}", e.code) from None
        if raw:
            return body
        if body.get("success") is False:
            raise ApexError(body.get("error") or f"HTTP {status}", status)
        return body


def create_client(base_url: str, api_key: Optional[str] = None, **kwargs) -> ApexClient:
    return ApexClient(base_url, api_key=api_key, **kwargs)
