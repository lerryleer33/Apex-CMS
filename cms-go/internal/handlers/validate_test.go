package handlers

import (
	"encoding/json"
	"testing"

	"moderncms/internal/store"
)

func TestValidateContentData(t *testing.T) {
	col := &store.CollectionSchema{
		Slug: "articles",
		Fields: []store.FieldDefinition{
			{Key: "title", Type: store.FieldText, Required: true},
			{Key: "price", Type: store.FieldNumber},
			{Key: "inStock", Type: store.FieldBoolean},
			{Key: "category", Type: store.FieldSelect, Options: []string{"News", "Guides"}},
			{Key: "eventDate", Type: store.FieldDate},
		},
	}
	data := func(s string) map[string]json.RawMessage {
		var m map[string]json.RawMessage
		if err := json.Unmarshal([]byte(s), &m); err != nil {
			t.Fatal(err)
		}
		return m
	}

	if err := validateContentData(col, data(`{"title":"Hi","price":10,"inStock":true,"category":"News","eventDate":"2026-12-28","featured":true}`), true); err != nil {
		t.Errorf("valid data rejected: %v", err)
	}
	if err := validateContentData(col, data(`{"title":"Hi","price":"ten"}`), false); err == nil {
		t.Error("string in number field accepted")
	}
	if err := validateContentData(col, data(`{"title":"Hi","category":"Opinion"}`), false); err == nil {
		t.Error("select value outside options accepted")
	}
	if err := validateContentData(col, data(`{"title":"Hi","eventDate":"next week"}`), false); err == nil {
		t.Error("unparseable date accepted")
	}
	if err := validateContentData(col, data(`{"price":10}`), true); err == nil {
		t.Error("publishing without required title accepted")
	}
	if err := validateContentData(col, data(`{"price":10}`), false); err != nil {
		t.Errorf("incomplete draft rejected: %v", err)
	}
	if err := validateContentData(col, data(`{"title":"  "}`), true); err == nil {
		t.Error("publishing with blank required title accepted")
	}
}

func TestValidateRelationField(t *testing.T) {
	col := &store.CollectionSchema{Slug: "posts", Fields: []store.FieldDefinition{
		{Key: "author", Type: store.FieldRelation, Relation: &store.RelationDef{Collection: "authors"}},
		{Key: "tags", Type: store.FieldRelation, Relation: &store.RelationDef{Collection: "tags", Many: true}},
	}}
	good := map[string]json.RawMessage{"author": json.RawMessage(`"rani"`), "tags": json.RawMessage(`["go","cms"]`)}
	if err := validateContentData(col, good, true); err != nil {
		t.Fatalf("valid relations rejected: %v", err)
	}
	bad := map[string]json.RawMessage{"author": json.RawMessage(`["rani"]`), "tags": json.RawMessage(`"go"`)}
	if err := validateContentData(col, bad, true); err == nil {
		t.Fatal("wrong relation shapes accepted")
	}
}
