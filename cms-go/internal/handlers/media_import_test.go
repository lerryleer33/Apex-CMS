package handlers

import (
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func importContext() *gin.Context {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/api/media/import", nil)
	return c
}

func TestFetchImportBytes_ExactlyOneSource(t *testing.T) {
	if _, _, status, msg := fetchImportBytes(importContext(), importMediaBody{}); msg == "" || status != http.StatusBadRequest {
		t.Errorf("empty body = %d/%q, want 400", status, msg)
	}
	both := importMediaBody{URL: "https://example.com/a.jpg", DataBase64: "AAAA", Filename: "a.jpg"}
	if _, _, status, msg := fetchImportBytes(importContext(), both); msg == "" || status != http.StatusBadRequest {
		t.Errorf("both sources = %d/%q, want 400", status, msg)
	}
}

func TestFetchImportBytes_Base64NeedsFilenameAndValidData(t *testing.T) {
	raw := []byte{0x89, 'P', 'N', 'G'}
	encoded := base64.StdEncoding.EncodeToString(raw)
	got, filename, _, msg := fetchImportBytes(importContext(), importMediaBody{DataBase64: encoded, Filename: "cover.png"})
	if msg != "" || filename != "cover.png" || string(got) != string(raw) {
		t.Errorf("base64 import = %q/%q/%q, want the decoded bytes", got, filename, msg)
	}
	if _, _, _, msg := fetchImportBytes(importContext(), importMediaBody{DataBase64: encoded}); msg == "" {
		t.Error("base64 without filename was accepted")
	}
	if _, _, _, msg := fetchImportBytes(importContext(), importMediaBody{DataBase64: "!!!", Filename: "x.png"}); msg == "" {
		t.Error("invalid base64 was accepted")
	}
}

func TestFetchImportBytes_PrivateURLIsRejected(t *testing.T) {
	for _, raw := range []string{
		"http://127.0.0.1:8080/admin.png",
		"http://169.254.169.254/latest/meta-data/",
		"http://localhost/secret.png",
	} {
		if _, _, _, msg := fetchImportBytes(importContext(), importMediaBody{URL: raw}); msg == "" {
			t.Errorf("private url %s was accepted", raw)
		}
	}
}
