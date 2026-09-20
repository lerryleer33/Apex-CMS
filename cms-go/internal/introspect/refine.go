package introspect

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
)

// Refiner answers a prompt with a JSON string. In the server this is backed by
// the same Gemini client the SEO handlers use; tests pass a stub.
type Refiner func(ctx context.Context, prompt string) (string, error)

// aiPatch is the only shape accepted from the model.
type aiPatch struct {
	Collections []struct {
		Slug        string `json:"slug"`
		Name        string `json:"name"`
		Description string `json:"description"`
		Fields      []struct {
			Key      string `json:"key"`
			Name     string `json:"name"`
			Type     string `json:"type"`
			HelpText string `json:"helpText"`
		} `json:"fields"`
	} `json:"collections"`
}

// Refine lets a model tidy the proposal: nicer collection names, short
// descriptions, clearer field labels and better-fitting field types.
//
// It is strictly additive. The model cannot invent a collection or a field that
// the scan did not find, cannot drop anything, and cannot emit a type the CMS
// does not support. Anything that fails validation is ignored with a warning,
// and any error leaves the deterministic proposal untouched — so a scan without
// an API key, or with a misbehaving model, is still a complete scan.
func Refine(ctx context.Context, p *Proposal, refine Refiner) []string {
	if refine == nil || p == nil || len(p.Collections) == 0 {
		return nil
	}
	raw, err := refine(ctx, refinePrompt(p))
	if err != nil {
		return []string{fmt.Sprintf("AI refinement was skipped: %v", err)}
	}

	raw = strings.TrimSpace(raw)
	raw = strings.TrimPrefix(raw, "```json")
	raw = strings.TrimPrefix(raw, "```")
	raw = strings.TrimSuffix(raw, "```")

	var patch aiPatch
	if err := json.Unmarshal([]byte(strings.TrimSpace(raw)), &patch); err != nil {
		return []string{"AI refinement returned malformed JSON, so the scanned proposal was kept as-is."}
	}

	bySlug := map[string]*Collection{}
	for i := range p.Collections {
		bySlug[p.Collections[i].Slug] = &p.Collections[i]
	}

	var warnings []string
	applied := 0
	ignoredCollections := 0

	for _, patched := range patch.Collections {
		col, ok := bySlug[strings.TrimSpace(patched.Slug)]
		if !ok {
			ignoredCollections++
			continue
		}
		if name := cleanLabel(patched.Name, 60); name != "" && name != col.Name {
			col.Name = name
			applied++
		}
		if desc := cleanLabel(patched.Description, 240); desc != "" {
			col.Description = desc
			applied++
		}

		fieldsByKey := map[string]*Field{}
		for i := range col.Fields {
			fieldsByKey[col.Fields[i].Key] = &col.Fields[i]
		}
		for _, pf := range patched.Fields {
			field, ok := fieldsByKey[strings.TrimSpace(pf.Key)]
			if !ok {
				continue // the model invented a field: never add it
			}
			if name := cleanLabel(pf.Name, 60); name != "" && name != field.Name {
				field.Name = name
				applied++
			}
			if t := strings.TrimSpace(strings.ToLower(pf.Type)); t != "" && t != field.Type {
				if IsAllowedFieldType(t) {
					field.Type = t
					applied++
				} else {
					warnings = append(warnings, fmt.Sprintf("AI refinement suggested the unsupported field type %q; it was ignored.", pf.Type))
				}
			}
			if help := cleanLabel(pf.HelpText, 160); help != "" && help != field.HelpText {
				field.HelpText = help
				applied++
			}
		}
	}

	if ignoredCollections > 0 {
		warnings = append(warnings, fmt.Sprintf("AI refinement proposed %d collection(s) that the scan never found; they were ignored.", ignoredCollections))
	}
	if applied > 0 {
		p.AIRefined = true
	}
	return warnings
}

// cleanLabel trims, collapses whitespace and rejects empty or oversized values.
func cleanLabel(s string, max int) string {
	s = strings.Join(strings.Fields(strings.TrimSpace(s)), " ")
	if s == "" || len(s) > max {
		return ""
	}
	if strings.ContainsAny(s, "{}\n") {
		return ""
	}
	return s
}

// refinePrompt describes exactly what was found and what may be changed. It is
// deliberately explicit that the model is completing a review form, not
// designing a schema.
func refinePrompt(p *Proposal) string {
	var b strings.Builder
	b.WriteString("You are reviewing a schema that was automatically inferred from a deployed frontend.\n")
	b.WriteString("Return JSON only, in exactly this shape:\n")
	b.WriteString(`{"collections":[{"slug":"<unchanged slug>","name":"<display name>","description":"<one short sentence>","fields":[{"key":"<unchanged key>","name":"<label>","type":"<one of the allowed types>","helpText":"<optional short hint>"}]}]}` + "\n\n")
	b.WriteString("Rules you must follow:\n")
	b.WriteString("1. Only use slugs and field keys that appear in the input. Never add or remove one.\n")
	b.WriteString("2. Allowed field types: " + strings.Join(AllowedFieldTypes, ", ") + ".\n")
	b.WriteString("3. Keep every name and description in English, under 60 and 200 characters.\n")
	b.WriteString("4. Only improve labels, descriptions, help text and field types. Do not invent evidence.\n\n")

	fmt.Fprintf(&b, "Site: %s\nFramework: %s\nScan strategy: %s\n", p.SourceURL, firstNonEmpty(p.Framework, "unknown"), p.Strategy)
	if p.SiteTitle != "" {
		fmt.Fprintf(&b, "Site title: %s\n", p.SiteTitle)
	}
	if len(p.Warnings) > 0 {
		fmt.Fprintf(&b, "Scanner warnings: %s\n", strings.Join(p.Warnings, " | "))
	}

	for _, col := range p.Collections {
		fmt.Fprintf(&b, "\nCollection slug=%q current name=%q\nEvidence: %s\n", col.Slug, col.Name, strings.Join(head(col.Evidence, 4), " | "))
		keys := make([]string, 0, len(col.Fields))
		for _, f := range col.Fields {
			keys = append(keys, f.Key)
		}
		sort.Strings(keys)
		for _, key := range keys {
			for _, f := range col.Fields {
				if f.Key != key {
					continue
				}
				fmt.Fprintf(&b, "  field key=%q name=%q type=%q evidence=%s\n", f.Key, f.Name, f.Type, strings.Join(head(f.Evidence, 2), " | "))
				break
			}
		}
	}
	return b.String()
}

func head(in []string, n int) []string {
	if len(in) <= n {
		return in
	}
	return in[:n]
}
