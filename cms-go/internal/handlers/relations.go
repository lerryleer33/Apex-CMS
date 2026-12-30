package handlers

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/gin-gonic/gin"

	"moderncms/internal/middleware"
	"moderncms/internal/store"
)

// relationSlugs reads a relation value: one slug or a list.
func relationSlugs(raw json.RawMessage, many bool) []string {
	if many {
		var list []string
		_ = json.Unmarshal(raw, &list)
		return list
	}
	var s string
	_ = json.Unmarshal(raw, &s)
	if s == "" {
		return nil
	}
	return []string{s}
}

// checkRelations verifies every relation value points at an existing
// item in its target collection (one query per relation field).
func (d *Deps) checkRelations(c *gin.Context, col *store.CollectionSchema, data map[string]json.RawMessage) error {
	for _, f := range col.Fields {
		if f.Type != store.FieldRelation || f.Relation == nil {
			continue
		}
		slugs := relationSlugs(data[f.Key], f.Relation.Many)
		if len(slugs) == 0 {
			continue
		}
		found, err := d.Queries.GetContentBySlugs(c.Request.Context(), f.Relation.Collection, slugs)
		if err != nil {
			return err
		}
		for _, slug := range slugs {
			if found[slug] == nil {
				return fmt.Errorf("%s: no %s item with slug %q", f.Key, f.Relation.Collection, slug)
			}
		}
	}
	return nil
}

// populateRelations replaces relation slugs with the target items when
// ?populate=field1,field2 (or *) is present. One bulk query per
// relation field, never per item. Public readers only ever receive
// published targets; a missing/unpublished target becomes null.
func (d *Deps) populateRelations(c *gin.Context, col *store.CollectionSchema, items []store.ContentItem) {
	param := strings.TrimSpace(c.Query("populate"))
	if param == "" || col == nil || len(items) == 0 {
		return
	}
	wanted := map[string]bool{}
	for _, name := range strings.Split(param, ",") {
		wanted[strings.TrimSpace(name)] = true
	}
	publicOnly := !middleware.CanReadUnpublished(c)
	for _, f := range col.Fields {
		if f.Type != store.FieldRelation || f.Relation == nil {
			continue
		}
		if !wanted["*"] && !wanted[f.Key] {
			continue
		}
		slugSet := map[string]bool{}
		var slugs []string
		for _, item := range items {
			for _, slug := range relationSlugs(item.Data[f.Key], f.Relation.Many) {
				if !slugSet[slug] {
					slugSet[slug] = true
					slugs = append(slugs, slug)
				}
			}
		}
		if len(slugs) == 0 {
			continue
		}
		found, err := d.Queries.GetContentBySlugs(c.Request.Context(), f.Relation.Collection, slugs)
		if err != nil {
			continue
		}
		targetPerm := d.permissionFor(c, f.Relation.Collection)
		embed := func(slug string) json.RawMessage {
			target := found[slug]
			if target == nil || (publicOnly && target.Status != store.StatusPublished) {
				return json.RawMessage("null")
			}
			if targetPerm != nil && !targetPerm.CanRead {
				return json.RawMessage("null")
			}
			clone := *target
			clone.Data = map[string]json.RawMessage{}
			for k, v := range target.Data {
				clone.Data[k] = v
			}
			one := []store.ContentItem{clone}
			d.filterFields(c, f.Relation.Collection, one)
			data := one[0].Data
			raw, _ := json.Marshal(map[string]interface{}{
				"id": target.ID, "slug": target.Slug, "status": target.Status,
				"collectionSlug": target.CollectionSlug, "data": data,
			})
			return raw
		}
		for i := range items {
			if items[i].Data == nil {
				continue
			}
			values := relationSlugs(items[i].Data[f.Key], f.Relation.Many)
			if f.Relation.Many {
				parts := make([]json.RawMessage, 0, len(values))
				for _, slug := range values {
					parts = append(parts, embed(slug))
				}
				raw, _ := json.Marshal(parts)
				items[i].Data[f.Key] = raw
			} else if len(values) == 1 {
				items[i].Data[f.Key] = embed(values[0])
			}
		}
	}
}
