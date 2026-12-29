package apexcms

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestListAndTransform(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("x-api-key") != "cms_test" {
			t.Errorf("missing api key")
		}
		if !strings.Contains(r.URL.RawQuery, "limit=5") {
			t.Errorf("query = %s", r.URL.RawQuery)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"success":true,"data":[{"slug":"a"}],"meta":{"total":1,"page":1,"limit":5,"pageCount":1}}`))
	}))
	defer srv.Close()
	cms := New(srv.URL, "cms_test")
	res, err := cms.Content("posts").List(context.Background(), ListOptions{Limit: 5})
	if err != nil || res.Total != 1 || res.Items[0].Slug != "a" {
		t.Fatalf("list: %+v err=%v", res, err)
	}
	if got := cms.Media.TransformURL("m1", 800, 0, ""); !strings.HasSuffix(got, "/api/media/transform?id=m1&w=800") {
		t.Fatalf("transform = %s", got)
	}
}
