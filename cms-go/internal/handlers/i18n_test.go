package handlers

import (
	"encoding/json"
	"testing"

	"moderncms/internal/store"
)

func TestApplyLocaleFallsBack(t *testing.T) {
	items := []store.ContentItem{{
		Data: map[string]json.RawMessage{"title": json.RawMessage(`"Halo"`), "body": json.RawMessage(`"Isi"`)},
		Translations: map[string]map[string]json.RawMessage{
			"en": {"title": json.RawMessage(`"Hello"`)},
		},
	}}
	applyLocale(items, "en")
	if string(items[0].Data["title"]) != `"Hello"` || string(items[0].Data["body"]) != `"Isi"` {
		t.Fatalf("merge wrong: %s", items[0].Data)
	}
	if items[0].Locale != "en" {
		t.Fatal("locale not marked")
	}
	applyLocale(items, "fr")
	if items[0].Locale != "en" {
		t.Fatal("missing locale must not change item")
	}
}
