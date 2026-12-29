package handlers

import "testing"

func TestParseGraphQLQuery(t *testing.T) {
	fields, err := parseGraphQLQuery(`query Posts($n: Int = 5) {
		posts: content(collection: "posts", limit: $n) { slug data { title } }
		collections { slug }
	}`, map[string]any{})
	if err != nil {
		t.Fatal(err)
	}
	if len(fields) != 2 || fields[0].Alias != "posts" || fields[0].Name != "content" {
		t.Fatalf("unexpected fields: %+v", fields)
	}
	if fields[0].Args["collection"] != "posts" || fields[0].Args["limit"] != 5 {
		t.Fatalf("args not resolved: %+v", fields[0].Args)
	}
	if len(fields[0].Children) != 2 || fields[0].Children[1].Children[0].Name != "title" {
		t.Fatalf("children wrong: %+v", fields[0].Children)
	}
}

func TestParseGraphQLQueryRejectsMutationsAndFragments(t *testing.T) {
	if _, err := parseGraphQLQuery(`mutation { content { slug } }`, map[string]any{}); err == nil {
		t.Fatal("mutation accepted")
	}
	if _, err := parseGraphQLQuery(`{ content(collection:"x") { ...F } }`, map[string]any{}); err == nil {
		t.Fatal("fragment accepted")
	}
	if _, err := parseGraphQLQuery(`{ content(collection: $missing) { slug } }`, map[string]any{}); err == nil {
		t.Fatal("missing variable accepted")
	}
}

func TestProject(t *testing.T) {
	value := []any{map[string]any{"slug": "a", "data": map[string]any{"title": "A", "body": "x"}}}
	children := []gqlField{{Alias: "slug", Name: "slug"}, {Alias: "data", Name: "data", Children: []gqlField{{Alias: "title", Name: "title"}}}}
	out := project(value, children).([]any)[0].(map[string]any)
	if out["slug"] != "a" || out["data"].(map[string]any)["title"] != "A" {
		t.Fatalf("projection wrong: %+v", out)
	}
	if _, leaked := out["data"].(map[string]any)["body"]; leaked {
		t.Fatal("unrequested field leaked")
	}
}
