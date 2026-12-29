import json, unittest
from unittest.mock import patch, MagicMock
from apex_cms import create_client, ApexError

def fake_response(payload, status=200):
    m = MagicMock()
    m.status = status
    m.read.return_value = json.dumps(payload).encode()
    m.__enter__.return_value = m
    m.__exit__.return_value = False
    return m

class TestClient(unittest.TestCase):
    def test_list_builds_query_and_key(self):
        cms = create_client("https://apexcms.id/", api_key="cms_test")
        with patch("urllib.request.urlopen", return_value=fake_response(
                {"success": True, "data": [{"slug": "a"}], "meta": {"total": 1, "page": 1, "limit": 5, "pageCount": 1}})) as u:
            r = cms.content("posts").list(limit=5, populate=["author"])
        req = u.call_args[0][0]
        self.assertIn("limit=5", req.full_url)
        self.assertIn("populate=author", req.full_url)
        self.assertEqual(req.headers.get("X-api-key"), "cms_test")
        self.assertEqual(r["total"], 1)

    def test_transform_url(self):
        cms = create_client("https://apexcms.id")
        self.assertEqual(cms.media.transform_url("m1", w=800, fit="cover"),
                         "https://apexcms.id/api/media/transform?id=m1&w=800&fit=cover")

    def test_error_envelope(self):
        cms = create_client("https://apexcms.id")
        with patch("urllib.request.urlopen", return_value=fake_response(
                {"success": False, "error": "nope"}, status=200)):
            with self.assertRaises(ApexError):
                cms.collections()

if __name__ == "__main__":
    unittest.main()
