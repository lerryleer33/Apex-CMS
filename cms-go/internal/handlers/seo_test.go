package handlers

import "testing"

func TestKeywordLine_EmptyKeywordIsAbsentNotAutoDetect(t *testing.T) {
	if got := keywordLine(""); got != "" {
		t.Errorf("keywordLine(empty) = %q, want no line at all", got)
	}
	if got := keywordLine("  "); got != "" {
		t.Errorf("keywordLine(blank) = %q, want no line at all", got)
	}
	if got := keywordLine("sewa organ tunggal"); got != "- Focus Keyword: sewa organ tunggal\n" {
		t.Errorf("keywordLine(keyword) = %q, want the brief line", got)
	}
}

func TestFieldsBriefAndParsedFields(t *testing.T) {
	var body generateContentBody
	body.Fields = append(body.Fields,
		struct {
			Key     string   `json:"key"`
			Name    string   `json:"name"`
			Type    string   `json:"type"`
			Help    string   `json:"helpText"`
			Options []string `json:"options"`
		}{Key: "challenge", Name: "The challenge", Type: "textarea"},
		struct {
			Key     string   `json:"key"`
			Name    string   `json:"name"`
			Type    string   `json:"type"`
			Help    string   `json:"helpText"`
			Options []string `json:"options"`
		}{Key: "result", Name: "The result", Type: "textarea"},
	)
	instruction, schema := fieldsBrief(body)
	if instruction == "" || schema == "" {
		t.Fatal("fieldsBrief returned empty for requested fields")
	}
	parsed := map[string]interface{}{"fields": map[string]interface{}{
		"challenge": "Sulit.", "result": "Berhasil.", "invented": "x",
	}}
	got := parsedFields(parsed, body)
	if got["challenge"] != "Sulit." || got["result"] != "Berhasil." {
		t.Errorf("parsedFields = %v, want both requested fields", got)
	}
	if _, ok := got["invented"]; ok {
		t.Error("parsedFields kept a key nobody requested")
	}
	if ins, sch := fieldsBrief(generateContentBody{}); ins != "" || sch != "" {
		t.Errorf("fieldsBrief(empty) = %q/%q, want empty", ins, sch)
	}
}
