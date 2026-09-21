package handlers

import (
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

// The detector decides what language the local fallback writes in, and it used
// to get this wrong in a way that was indistinguishable from a bad model: the
// marker list matched space-padded phrases, so a brief made of two words the
// list did not know produced an English article. These cases are the ones that
// matter — titles as operators actually type them, not sentences.
func TestIsIndonesianDecidesRealTitles(t *testing.T) {
	cases := []struct {
		name string
		text string
		want bool
	}{
		// The regression that started this: no marker matched, so the language
		// was guessed from nothing and came out English.
		{"the brief that produced an English draft", "tutorial golang pemula", true},
		{"question-shaped title", "cara membuat website portfolio", true},
		{"affixes carry the only signal", "pengembangan aplikasi internal", true},
		{"possessive suffix", "harga paketnya naik", true},
		{"nominaliser English spells -ity", "produktivitas tim", true},
		{"function words", "panduan lengkap untuk pemula", true},
		{"english gerund", "Getting started with Go", false},
		{"english question", "Why Go Powers Modern Backends", false},
		{"english guide suffix", "Complete Guide to Headless CMS", false},
		{"english about-title", "Everything you need to know about caching", false},
		// Shared vocabulary is not evidence either way, so a title made only of
		// it keeps the default rather than inventing a language.
		{"shared vocabulary only", "Data Program", false},
		{"empty title", "", false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := isIndonesian(tc.text); got != tc.want {
				t.Errorf("isIndonesian(%q) = %v, want %v", tc.text, got, tc.want)
			}
		})
	}
}

// The whole point of the detector: an Indonesian brief must produce an Indonesian
// draft. This is the assertion the reported bug would fail.
func TestContentFallbackFollowsTheBriefLanguage(t *testing.T) {
	id := contentFallback("tutorial golang pemula", "article")
	draft := dataField(t, id, "content")
	if strings.Contains(draft, "Introduction to") || strings.Contains(draft, "fast-evolving digital landscape") {
		t.Errorf("Indonesian brief produced an English draft:\n%s", draft)
	}
	if !strings.Contains(draft, "Mengenal tutorial golang pemula") {
		t.Errorf("draft does not name the topic in Indonesian:\n%s", draft)
	}
	if got := dataSeoField(t, id, "metaTitle"); !strings.Contains(got, "Panduan Lengkap") {
		t.Errorf("metaTitle = %q, want an Indonesian suffix", got)
	}

	en := contentFallback("Why Go Powers Modern Backends", "article")
	if draft := dataField(t, en, "content"); !strings.Contains(draft, "Understanding Why Go Powers Modern Backends") {
		t.Errorf("English brief did not stay English:\n%s", draft)
	}
	if got := dataSeoField(t, en, "metaTitle"); !strings.Contains(got, "Complete Guide") {
		t.Errorf("metaTitle = %q, want an English suffix", got)
	}
}

// A fallback the studio cannot explain is what made a missing provider look like
// a bad answer, so the notice is part of the contract, not decoration.
func TestWithNoticeReportsWhyTheAnswerIsLocal(t *testing.T) {
	notice := withNotice(gin.H{}, "smart_fallback", reasonProviderError, "qwen", "ai: qwen rejected the request (401)")

	if notice["source"] != "smart_fallback" {
		t.Errorf("source = %v, want the fallback label", notice["source"])
	}
	if notice["reason"] != reasonProviderError {
		t.Errorf("reason = %v, want %q", notice["reason"], reasonProviderError)
	}
	if notice["provider"] != "qwen" {
		t.Errorf("provider = %v, want qwen", notice["provider"])
	}
	if notice["detail"] == "" {
		t.Error("detail is empty, so the provider's own words are lost")
	}

	// No detail means no field at all, rather than an empty string a client has
	// to know how to interpret.
	quiet := withNotice(gin.H{}, "smart_fallback", reasonNotConfigured, "none", "")
	if _, present := quiet["detail"]; present {
		t.Error("an empty detail should not be reported as a detail")
	}
}

// A provider that answers with prose instead of JSON is a distinct problem from
// one that refuses, and the detail has to carry what the model actually said —
// that is the difference between diagnosing it and guessing.
func TestInvalidJSONDetailQuotesTheModel(t *testing.T) {
	detail := invalidJSONDetail("Sure! Here is your article in prose.", errProbe{})
	for _, want := range []string{"did not answer with JSON", "Sure! Here is your article"} {
		if !strings.Contains(detail, want) {
			t.Errorf("detail = %q, want it to contain %q", detail, want)
		}
	}
	if empty := invalidJSONDetail("   ", errProbe{}); !strings.Contains(empty, "empty body") {
		t.Errorf("detail = %q, want it to name the empty answer", empty)
	}
}

func dataField(t *testing.T, payload gin.H, key string) string {
	t.Helper()
	data, okField := payload["data"].(gin.H)
	if !okField {
		t.Fatalf("payload has no data block: %#v", payload)
	}
	s, _ := data[key].(string)
	return s
}

func dataSeoField(t *testing.T, payload gin.H, key string) string {
	t.Helper()
	data, okField := payload["data"].(gin.H)
	if !okField {
		t.Fatalf("payload has no data block: %#v", payload)
	}
	seo, okSeo := data["seo"].(gin.H)
	if !okSeo {
		t.Fatalf("payload has no seo block: %#v", data)
	}
	s, _ := seo[key].(string)
	return s
}

// errProbe is a stand-in for the json.Unmarshal error, which the detail quotes.
type errProbe struct{}

func (errProbe) Error() string { return "invalid character 'S' looking for beginning of value" }
