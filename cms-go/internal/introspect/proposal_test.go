package introspect

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"testing"
	"time"

	"moderncms/internal/store"
)

func TestLexiconTypesAreTypesTheCMSAccepts(t *testing.T) {
	cmsTypes := map[string]bool{
		string(store.FieldText):     true,
		string(store.FieldTextarea): true,
		string(store.FieldMarkdown): true,
		string(store.FieldNumber):   true,
		string(store.FieldBoolean):  true,
		string(store.FieldDate):     true,
		string(store.FieldSelect):   true,
		string(store.FieldImage):    true,
		string(store.FieldSlug):     true,
		string(store.FieldJSON):     true,
		string(store.FieldRelation): true,
	}

	if len(cmsTypes) != len(AllowedFieldTypes) {
		t.Errorf("the CMS accepts %d field types, the scanner allows %d — keep them in step", len(cmsTypes), len(AllowedFieldTypes))
	}
	for _, spec := range fieldLexicon {
		if !cmsTypes[spec.Type] {
			t.Errorf("lexicon entry %q uses the unsupported type %q", spec.Key, spec.Type)
		}
	}
	for _, typing := range AllowedFieldTypes {
		if !cmsTypes[typing] {
			t.Errorf("AllowedFieldTypes contains %q, which the CMS does not accept", typing)
		}
	}
}

func TestLexiconMappingsPointAtRealFields(t *testing.T) {
	for alias, key := range jsonLDToField {
		if specByKey[key] == nil {
			t.Errorf("jsonLDToField maps %q to the unknown field %q", alias, key)
		}
	}
	for _, alias := range []string{"cover_image", "coverImage", "COVER-IMAGE", "priceCurrency", "articleBody"} {
		if _, _, ok := FieldNamesFor(alias); !ok {
			t.Errorf("alias %q does not resolve to a field", alias)
		}
	}
	for _, unknown := range []string{"", "zzz", "populate"} {
		if _, _, ok := FieldNamesFor(unknown); ok {
			t.Errorf("%q should not resolve to a field", unknown)
		}
	}
}

func TestRelatedGroupsMatchesPageFamilies(t *testing.T) {
	h := newHarvest(DefaultConfig())
	h.groups = map[string]int{"blog": 2, "products": 1, "about": 1}

	cases := map[string][]string{
		"blog-posts":   {"blog"},
		"blog":         {"blog"},
		"products":     {"products"},
		"case-studies": {},
	}
	for slug, want := range cases {
		related := relatedGroups(h, slug)
		if !related["*"] {
			t.Errorf("%s: the site-wide entry page should always be related", slug)
		}
		for _, group := range want {
			if !related[group] {
				t.Errorf("%s: expected page family %q to be related", slug, group)
			}
		}
	}
	if relatedGroups(h, "case-studies")["products"] {
		t.Error("an unrelated page family must not be borrowed for evidence")
	}
}

func TestCoerceSeedValue(t *testing.T) {
	type tc struct {
		name      string
		raw       any
		fieldType string
		wantOK    bool
		want      any
	}
	cases := []tc{
		{"trimmed text", "  Hello  world ", TypeText, true, "Hello world"},
		{"empty text", "   ", TypeText, false, nil},
		{"number from json", float64(9.99), TypeNumber, true, float64(9.99)},
		{"number from string", "9.99", TypeNumber, true, float64(9.99)},
		{"nested price", map[string]any{"price": "4.5"}, TypeNumber, true, float64(4.5)},
		{"bool", true, TypeBoolean, true, true},
		{"rfc3339 date", "2026-03-04T10:00:00Z", TypeDate, true, "2026-03-04T10:00:00Z"},
		{"iso date", "2026-03-04", TypeDate, true, "2026-03-04T00:00:00Z"},
		{"not a date", "sometime", TypeDate, false, nil},
		{"image url", "https://cdn.example/a.png", TypeImage, true, "https://cdn.example/a.png"},
		{"relative image", "/uploads/a.png", TypeImage, true, "/uploads/a.png"},
		{"image object", map[string]any{"url": "https://cdn.example/b.png"}, TypeImage, true, "https://cdn.example/b.png"},
		{"image array", []any{"https://cdn.example/c.png"}, TypeImage, true, "https://cdn.example/c.png"},
		{"keywords list", "alpha, beta", TypeJSON, true, []string{"alpha", "beta"}},
		{"json array", []any{"a", "b"}, TypeJSON, true, []any{"a", "b"}},
		{"lone keyword", "alpha", TypeJSON, false, nil},
		{"author object", map[string]any{"name": "Jane"}, TypeText, true, "Jane"},
		{"unsupported type", "x", "relation", false, nil},
	}
	for _, c := range cases {
		got, ok := coerceSeedValue(c.raw, c.fieldType)
		if ok != c.wantOK {
			t.Errorf("%s: ok = %v, want %v", c.name, ok, c.wantOK)
			continue
		}
		if !c.wantOK {
			continue
		}
		if !valuesEqual(got, c.want) {
			t.Errorf("%s: got %#v, want %#v", c.name, got, c.want)
		}
	}
}

func valuesEqual(a, b any) bool {
	switch av := a.(type) {
	case []string:
		bv, ok := b.([]string)
		if !ok || len(av) != len(bv) {
			return false
		}
		for i := range av {
			if av[i] != bv[i] {
				return false
			}
		}
		return true
	case []any:
		bv, ok := b.([]any)
		if !ok || len(av) != len(bv) {
			return false
		}
		for i := range av {
			if av[i] != bv[i] {
				return false
			}
		}
		return true
	default:
		return a == b
	}
}

func TestFieldConfidenceRules(t *testing.T) {
	related := map[string]bool{"*": true, "blog": true}

	t.Run("detail page JSON-LD is strong evidence", func(t *testing.T) {
		c := &fieldCand{Key: "price", Sources: map[string]int{sourceJSONLD: 1}, Groups: map[string]int{"blog": 1}}
		if got := fieldConfidenceFor(c, related); got < 0.8 {
			t.Errorf("confidence = %.2f, want a strong score", got)
		}
	})

	t.Run("entry page metadata alone is discounted", func(t *testing.T) {
		detail := &fieldCand{Key: "coverImage", Sources: map[string]int{sourceMeta: 1}, Groups: map[string]int{"blog": 1}}
		entry := &fieldCand{Key: "coverImage", Sources: map[string]int{sourceMeta: 1}, Groups: map[string]int{"*": 1}}
		if got := fieldConfidenceFor(entry, related); got >= fieldConfidenceFor(detail, related) {
			t.Errorf("entry-page evidence (%.2f) must be weaker than detail-page evidence (%.2f)", got, fieldConfidenceFor(detail, related))
		}
	})

	t.Run("bundle-only needs corroboration", func(t *testing.T) {
		once := &fieldCand{Key: "tags", Sources: map[string]int{sourceBundle: 1}, Weight: 1, Groups: map[string]int{}}
		if got := fieldConfidenceFor(once, related); got != 0 {
			t.Errorf("a single bundle mention scored %.2f, want dropped", got)
		}
		twice := &fieldCand{Key: "tags", Sources: map[string]int{sourceBundle: 1}, Weight: 2, Groups: map[string]int{}}
		got := fieldConfidenceFor(twice, related)
		if got <= 0 || got > 0.6 {
			t.Errorf("bundle-only confidence = %.2f, want a low but non-zero score", got)
		}
	})

	t.Run("evidence from another page family is ignored", func(t *testing.T) {
		c := &fieldCand{Key: "price", Sources: map[string]int{sourceJSONLD: 1}, Groups: map[string]int{"products": 1}}
		if got := fieldConfidenceFor(c, related); got != 0 {
			t.Errorf("confidence = %.2f, want 0: the product page says nothing about the blog", got)
		}
	})

	t.Run("generic names stay capped without page evidence", func(t *testing.T) {
		c := &fieldCand{Key: "content", Sources: map[string]int{sourceBundle: 1}, Weight: 4, WeakOnly: true, Groups: map[string]int{}}
		if got := fieldConfidenceFor(c, related); got > 0.56 {
			t.Errorf("weak-only confidence = %.2f, want the cap applied", got)
		}
	})
}

func TestTitleCaseSlugAndIcons(t *testing.T) {
	if got := titleCaseSlug("case-studies"); got != "Case Studies" {
		t.Errorf("titleCaseSlug = %q", got)
	}
	for slug, icon := range map[string]string{
		"blog-posts": "PenTool", "products": "ShoppingBag", "docs": "BookOpen",
		"events": "Calendar", "faq": "HelpCircle", "team": "Users",
	} {
		if got := collectionIcons(slug); got != icon {
			t.Errorf("collectionIcons(%q) = %q, want %q", slug, got, icon)
		}
	}
}

// ------------------------------------------------------------ AI refinement

func proposalFixture() *Proposal {
	return &Proposal{
		SourceURL: "https://example.com",
		Framework: "Vite SPA (React)",
		Strategy:  "app bundle API calls",
		Collections: []Collection{{
			Slug: "blog-posts", Name: "Blog Posts", Description: "Scanned.",
			Fields: []Field{
				{Key: "title", Name: "Title", Type: TypeText, Required: true, IsTitleField: true},
				{Key: "coverImage", Name: "Cover Image", Type: TypeImage},
			},
		}},
	}
}

func TestRefineAppliesValidChanges(t *testing.T) {
	p := proposalFixture()
	warnings := Refine(context.Background(), p, func(ctx context.Context, prompt string) (string, error) {
		if prompt == "" {
			t.Error("the prompt was empty")
		}
		return `{"collections":[{"slug":"blog-posts","name":"Articles","description":"Long-form writing.","fields":[{"key":"coverImage","type":"text","name":"Hero image","helpText":"A URL"}]}]}`, nil
	})

	if len(warnings) != 0 {
		t.Errorf("warnings = %v, want none", warnings)
	}
	if !p.AIRefined {
		t.Error("AIRefined = false, want true")
	}
	col := p.Collections[0]
	if col.Name != "Articles" || col.Description != "Long-form writing." {
		t.Errorf("collection not updated: %+v", col)
	}
	cover := col.Fields[1]
	if cover.Type != TypeText || cover.Name != "Hero image" || cover.HelpText != "A URL" {
		t.Errorf("field not updated: %+v", cover)
	}
	if len(col.Fields) != 2 {
		t.Errorf("field count = %d, want 2: refinement must not add or drop fields", len(col.Fields))
	}
}

func TestRefineCannotInventOrDropAnything(t *testing.T) {
	p := proposalFixture()
	warnings := Refine(context.Background(), p, func(ctx context.Context, prompt string) (string, error) {
		return `{"collections":[
			{"slug":"invented","name":"Ghost","fields":[]},
			{"slug":"blog-posts","name":"Blog Posts","fields":[
				{"key":"authorBio","name":"Author Bio","type":"markdown"},
				{"key":"coverImage","type":"sprite"}
			]}
		]}`, nil
	})

	if p.AIRefined {
		t.Error("AIRefined = true, but nothing valid was applied")
	}
	if len(p.Collections) != 1 || p.Collections[0].Slug != "blog-posts" {
		t.Fatalf("an invented collection leaked into the proposal: %+v", p.Collections)
	}
	if len(p.Collections[0].Fields) != 2 {
		t.Fatalf("fields changed: %+v", p.Collections[0].Fields)
	}
	for _, f := range p.Collections[0].Fields {
		if f.Key == "authorBio" {
			t.Error("an invented field leaked into the proposal")
		}
		if f.Key == "coverImage" && f.Type == "sprite" {
			t.Error("an unsupported field type was applied")
		}
	}
	if len(warnings) < 2 {
		t.Errorf("warnings = %v, want the invented collection and the bad type reported", warnings)
	}
}

func TestRefineSurvivesFailures(t *testing.T) {
	t.Run("refiner error", func(t *testing.T) {
		p := proposalFixture()
		warnings := Refine(context.Background(), p, func(ctx context.Context, prompt string) (string, error) {
			return "", errors.New("gemini is down")
		})
		if len(warnings) != 1 || p.AIRefined {
			t.Errorf("warnings = %v, AIRefined = %v", warnings, p.AIRefined)
		}
		if p.Collections[0].Name != "Blog Posts" {
			t.Errorf("the proposal was modified on error: %+v", p.Collections[0])
		}
	})

	t.Run("malformed json", func(t *testing.T) {
		p := proposalFixture()
		warnings := Refine(context.Background(), p, func(ctx context.Context, prompt string) (string, error) {
			return "sure! here you go: {not json", nil
		})
		if len(warnings) != 1 {
			t.Errorf("warnings = %v, want one", warnings)
		}
		if p.Collections[0].Fields[1].Type != TypeImage {
			t.Errorf("the proposal was modified by malformed output: %+v", p.Collections[0].Fields[1])
		}
	})

	t.Run("fenced json is accepted", func(t *testing.T) {
		p := proposalFixture()
		Refine(context.Background(), p, func(ctx context.Context, prompt string) (string, error) {
			return "```json\n{\"collections\":[{\"slug\":\"blog-posts\",\"name\":\"Journal\"}]}\n```", nil
		})
		if p.Collections[0].Name != "Journal" {
			t.Errorf("name = %q, want the fenced payload to be parsed", p.Collections[0].Name)
		}
	})

	t.Run("no refiner is a no-op", func(t *testing.T) {
		p := proposalFixture()
		if warnings := Refine(context.Background(), p, nil); warnings != nil {
			t.Errorf("warnings = %v, want nil", warnings)
		}
		if p.AIRefined {
			t.Error("AIRefined = true without a refiner")
		}
	})
}

// ------------------------------------------------------- lists are never null

// assertNoNulls fails on a null anywhere in the marshaled proposal. A nil slice
// in Go becomes `null` in JSON, and a client that reads `.collections.length` on
// it takes the whole screen down — so a scan that inferred nothing used to crash
// the studio instead of reporting that it had nothing to offer.
func assertNoNulls(t *testing.T, path string, value any) {
	t.Helper()
	switch typed := value.(type) {
	case nil:
		t.Errorf("%s marshals to null — a client reading .length on it would crash", path)
	case map[string]any:
		for key, child := range typed {
			assertNoNulls(t, path+"."+key, child)
		}
	case []any:
		for i, child := range typed {
			assertNoNulls(t, fmt.Sprintf("%s[%d]", path, i), child)
		}
	}
}

func marshalProposal(t *testing.T, p *Proposal) map[string]any {
	t.Helper()
	raw, err := json.Marshal(p)
	if err != nil {
		t.Fatalf("marshaling the proposal: %v", err)
	}
	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("re-reading the marshaled proposal: %v", err)
	}
	return decoded
}

func TestAnEmptyScanStillAnswersWithArrays(t *testing.T) {
	p := BuildProposal(&harvest{}, time.Now())

	if p.Collections == nil {
		t.Error(`Collections is nil, so the JSON would carry "collections": null`)
	}
	if len(p.Collections) != 0 {
		t.Errorf("expected no collections from a bare harvest, got %d", len(p.Collections))
	}
	if len(p.Warnings) == 0 {
		t.Error("a scan that inferred nothing must explain itself in warnings")
	}
	assertNoNulls(t, "proposal", marshalProposal(t, p))
}

func TestAListIsAnArrayWhenCollectionsExist(t *testing.T) {
	h := &harvest{
		baseURL:   "https://site.example",
		title:     "Site",
		framework: "next.js",
		apiCollections: map[string]*collectionCand{
			"blog-posts": {Slug: "blog-posts", FromAPI: 2},
		},
	}
	p := BuildProposal(h, time.Now())
	if len(p.Collections) != 1 {
		t.Fatalf("expected the API call site to yield one collection, got %d", len(p.Collections))
	}
	assertNoNulls(t, "proposal", marshalProposal(t, p))
}
