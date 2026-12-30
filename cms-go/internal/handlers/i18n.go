package handlers

import (
	"encoding/json"
	"strings"

	"moderncms/internal/store"
)

// validLocale accepts short language tags like "en", "id", "en-US".
func validLocale(locale string) bool {
	if len(locale) < 2 || len(locale) > 8 {
		return false
	}
	for _, r := range locale {
		if (r < 'a' || r > 'z') && (r < 'A' || r > 'Z') && r != '-' {
			return false
		}
	}
	return true
}

// applyLocale merges a locale variant over the default data. Fields the
// translation does not cover fall back to the default language, so a
// partial translation never blanks the page.
func applyLocale(items []store.ContentItem, locale string) {
	locale = strings.TrimSpace(locale)
	if locale == "" || !validLocale(locale) {
		return
	}
	for i := range items {
		variant, ok := items[i].Translations[locale]
		if !ok || len(variant) == 0 {
			continue
		}
		if items[i].Data == nil {
			items[i].Data = map[string]json.RawMessage{}
		}
		for key, raw := range variant {
			items[i].Data[key] = raw
		}
		items[i].Locale = locale
	}
}

// cleanTranslations drops invalid locales and empty variants.
func cleanTranslations(in map[string]map[string]json.RawMessage) map[string]map[string]json.RawMessage {
	if len(in) == 0 {
		return nil
	}
	out := map[string]map[string]json.RawMessage{}
	for locale, variant := range in {
		if !validLocale(locale) || len(variant) == 0 {
			continue
		}
		out[locale] = variant
	}
	if len(out) == 0 {
		return nil
	}
	return out
}
