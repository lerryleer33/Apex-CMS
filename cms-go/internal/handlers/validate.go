package handlers

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"moderncms/internal/store"
)

// validateContentData checks item data against the collection's field
// definitions. Before this, the schema was decoration: a number field
// happily stored a string, a select stored values outside its options,
// and required fields could publish empty — every consumer of the API
// then had to defend against shapes the CMS itself promised.
//
// Rules, deliberately narrow:
//   - Known fields must carry the JSON type their field type promises.
//   - Select values must be one of the defined options (when defined).
//   - Date values must parse as RFC3339 or YYYY-MM-DD.
//   - Required fields must be present and non-empty when publishing.
//     Drafts may be incomplete; that is what drafts are for.
//   - Unknown keys are allowed: templates and integrations attach extra
//     data (e.g. "featured") that is not a form field.
func validateContentData(col *store.CollectionSchema, data map[string]json.RawMessage, publishing bool) error {
	var problems []string
	for _, f := range col.Fields {
		// The item slug is a top-level field, always computed by the
		// handler; a "slug" form field duplicating it in data must not
		// make every API publish fail for a value the server owns.
		if f.Key == "slug" {
			continue
		}
		raw, present := data[f.Key]
		if !present || string(raw) == "null" {
			if publishing && f.Required {
				problems = append(problems, fmt.Sprintf("%s is required", f.Key))
			}
			continue
		}
		if err := validateFieldValue(f, raw); err != nil {
			problems = append(problems, err.Error())
			continue
		}
		if publishing && f.Required && isEmptyValue(raw) {
			problems = append(problems, fmt.Sprintf("%s is required", f.Key))
		}
	}
	if len(problems) > 0 {
		return fmt.Errorf("content does not match the %s schema: %s", col.Slug, strings.Join(problems, "; "))
	}
	return nil
}

func isEmptyValue(raw json.RawMessage) bool {
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return strings.TrimSpace(s) == ""
	}
	return false
}

func validateFieldValue(f store.FieldDefinition, raw json.RawMessage) error {
	switch f.Type {
	case store.FieldNumber:
		var n float64
		if json.Unmarshal(raw, &n) != nil {
			return fmt.Errorf("%s must be a number", f.Key)
		}
	case store.FieldBoolean:
		var b bool
		if json.Unmarshal(raw, &b) != nil {
			return fmt.Errorf("%s must be true or false", f.Key)
		}
	case store.FieldJSON:
		if !json.Valid(raw) {
			return fmt.Errorf("%s must be valid JSON", f.Key)
		}
	case store.FieldSelect:
		var s string
		if json.Unmarshal(raw, &s) != nil {
			return fmt.Errorf("%s must be a string", f.Key)
		}
		if s != "" && len(f.Options) > 0 {
			for _, opt := range f.Options {
				if s == opt {
					return nil
				}
			}
			return fmt.Errorf("%s must be one of: %s", f.Key, strings.Join(f.Options, ", "))
		}
	case store.FieldDate:
		var s string
		if json.Unmarshal(raw, &s) != nil {
			return fmt.Errorf("%s must be a date string", f.Key)
		}
		if s == "" {
			return nil
		}
		if _, err := time.Parse(time.RFC3339, s); err != nil {
			if _, err := time.Parse("2006-01-02", s); err != nil {
				return fmt.Errorf("%s must be an RFC3339 or YYYY-MM-DD date", f.Key)
			}
		}
	case store.FieldRelation:
		if f.Relation != nil && f.Relation.Many {
			var list []string
			if json.Unmarshal(raw, &list) != nil {
				return fmt.Errorf("%s must be a list of %s slugs", f.Key, f.Relation.Collection)
			}
			return nil
		}
		var s string
		if json.Unmarshal(raw, &s) != nil {
			return fmt.Errorf("%s must be a slug string", f.Key)
		}
	default: // text, textarea, markdown, slug, image
		var s string
		if json.Unmarshal(raw, &s) != nil {
			return fmt.Errorf("%s must be a string", f.Key)
		}
	}
	return nil
}

// validStatus reports whether a status string is a lifecycle state.
func validStatus(s store.ContentStatus) bool {
	switch s {
	case store.StatusDraft, store.StatusPublished, store.StatusArchived:
		return true
	}
	return false
}
