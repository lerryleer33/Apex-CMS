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
