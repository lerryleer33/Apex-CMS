package handlers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"moderncms/internal/middleware"
	"moderncms/internal/store"
)

// A deliberately small GraphQL executor for the CMS schema, no new
// dependency. Supported: query operations, variables, aliases, nested
// selection sets, string/int/bool/variable arguments. Not supported:
// mutations (REST/MCP own writes), fragments, directives, introspection
// — each fails with a plain error instead of a wrong answer.
//
// Schema:
//   collections: [Collection]            { id name slug description fields { key name type required } }
//   content(collection, limit, offset, search, status): [Item]
//   item(collection, slug): Item
//   Item { id slug status collectionSlug createdAt updatedAt publishedAt
//          publishAt data { <field keys> } seo { metaTitle metaDescription } }

type gqlField struct {
	Alias    string
	Name     string
	Args     map[string]any
	Children []gqlField
}

type gqlParser struct {
	src   string
	pos   int
	depth int
}

func (p *gqlParser) skipSpace() {
	for p.pos < len(p.src) {
		c := p.src[p.pos]
		if c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == ',' {
			p.pos++
			continue
		}
		if c == '#' {
			for p.pos < len(p.src) && p.src[p.pos] != '\n' {
				p.pos++
			}
			continue
		}
		break
	}
}

func (p *gqlParser) peek() byte {
	p.skipSpace()
	if p.pos >= len(p.src) {
		return 0
	}
	return p.src[p.pos]
}

func (p *gqlParser) expect(c byte) error {
	if p.peek() != c {
		return fmt.Errorf("expected %q at position %d", string(c), p.pos)
	}
	p.pos++
	return nil
}

func (p *gqlParser) name() (string, error) {
	p.skipSpace()
	start := p.pos
	for p.pos < len(p.src) {
		c := p.src[p.pos]
		if c == '_' || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') {
			p.pos++
			continue
		}
		break
	}
	if start == p.pos {
		return "", fmt.Errorf("expected a name at position %d", p.pos)
	}
	return p.src[start:p.pos], nil
}

func (p *gqlParser) value(vars map[string]any) (any, error) {
	c := p.peek()
	switch {
	case c == '"':
		p.pos++
		var sb strings.Builder
		for p.pos < len(p.src) {
			ch := p.src[p.pos]
			p.pos++
			if ch == '"' {
				return sb.String(), nil
			}
			if ch == '\\' && p.pos < len(p.src) {
				esc := p.src[p.pos]
				p.pos++
				switch esc {
				case 'n':
					sb.WriteByte('\n')
				case 't':
					sb.WriteByte('\t')
				case 'r':
					sb.WriteByte('\r')
				case 'u':
					if p.pos+4 <= len(p.src) {
						if n, err := strconv.ParseInt(p.src[p.pos:p.pos+4], 16, 32); err == nil {
							sb.WriteRune(rune(n))
						}
						p.pos += 4
					}
				default:
					sb.WriteByte(esc)
				}
				continue
			}
			sb.WriteByte(ch)
		}
		return nil, fmt.Errorf("unterminated string")
	case c == '$':
		p.pos++
		varName, err := p.name()
		if err != nil {
			return nil, err
		}
		v, present := vars[varName]
		if !present {
			return nil, fmt.Errorf("variable $%s was not provided", varName)
		}
		return v, nil
	case c == '-' || (c >= '0' && c <= '9'):
		start := p.pos
		for p.pos < len(p.src) && strings.IndexByte("0123456789.-+eE", p.src[p.pos]) >= 0 {
			p.pos++
		}
		text := p.src[start:p.pos]
		if n, err := strconv.Atoi(text); err == nil {
			return n, nil
		}
		return strconv.ParseFloat(text, 64)
	default:
		word, err := p.name()
		if err != nil {
			return nil, err
		}
		switch word {
		case "true":
			return true, nil
		case "false":
			return false, nil
		case "null":
			return nil, nil
		default:
			return word, nil // enum-style bare word, treated as string
		}
	}
}

func (p *gqlParser) selectionSet(vars map[string]any) ([]gqlField, error) {
	p.depth++
	if p.depth > 12 {
		return nil, fmt.Errorf("selection set nested too deeply")
	}
	defer func() { p.depth-- }()
	if err := p.expect('{'); err != nil {
		return nil, err
	}
	fields := []gqlField{}
	for {
		c := p.peek()
		if c == '}' {
			p.pos++
			return fields, nil
		}
		if c == 0 {
			return nil, fmt.Errorf("unterminated selection set")
		}
		if c == '.' {
			return nil, fmt.Errorf("fragments are not supported; inline the fields")
		}
		field, err := p.field(vars)
		if err != nil {
			return nil, err
		}
		fields = append(fields, field)
	}
}

func (p *gqlParser) field(vars map[string]any) (gqlField, error) {
	first, err := p.name()
	if err != nil {
		return gqlField{}, err
	}
	field := gqlField{Name: first, Alias: first, Args: map[string]any{}}
	if p.peek() == ':' {
		p.pos++
		real, err := p.name()
		if err != nil {
			return gqlField{}, err
		}
		field.Alias, field.Name = first, real
	}
	if p.peek() == '(' {
		p.pos++
		for p.peek() != ')' {
			argName, err := p.name()
			if err != nil {
				return gqlField{}, err
			}
			if err := p.expect(':'); err != nil {
				return gqlField{}, err
			}
			v, err := p.value(vars)
			if err != nil {
				return gqlField{}, err
			}
			field.Args[argName] = v
		}
		p.pos++
	}
	if p.peek() == '@' {
		return gqlField{}, fmt.Errorf("directives are not supported")
	}
	if p.peek() == '{' {
		children, err := p.selectionSet(vars)
		if err != nil {
			return gqlField{}, err
		}
		field.Children = children
	}
	return field, nil
}

// parseGraphQLQuery accepts "{ ... }" shorthand or
// "query Name($var: Type = default) { ... }".
func parseGraphQLQuery(src string, vars map[string]any) ([]gqlField, error) {
	p := &gqlParser{src: src}
	if p.peek() == '{' {
		return p.selectionSet(vars)
	}
	op, err := p.name()
	if err != nil {
		return nil, err
	}
	if op == "mutation" || op == "subscription" {
		return nil, fmt.Errorf("%ss are not supported; writes go through the REST API or MCP", op)
	}
	if op != "query" {
		return nil, fmt.Errorf("expected a query operation")
	}
	// Optional operation name.
	if c := p.peek(); c != '{' && c != '(' {
		if _, err := p.name(); err != nil {
			return nil, err
		}
	}
	// Variable definitions: ($name: Type = default, ...) — types are
	// skipped, defaults fill variables the caller did not send.
	if p.peek() == '(' {
		p.pos++
		for p.peek() != ')' {
			if err := p.expect('$'); err != nil {
				return nil, err
			}
			varName, err := p.name()
			if err != nil {
				return nil, err
			}
			if err := p.expect(':'); err != nil {
				return nil, err
			}
			// Skip the type: names, brackets and bangs.
			for {
				c := p.peek()
				if c == '[' || c == ']' || c == '!' {
					p.pos++
					continue
				}
				break
			}
			if _, err := p.name(); err != nil {
				return nil, err
			}
			for {
				c := p.peek()
				if c == ']' || c == '!' {
					p.pos++
					continue
				}
				break
			}
			if p.peek() == '=' {
				p.pos++
				def, err := p.value(vars)
				if err != nil {
					return nil, err
				}
				if _, present := vars[varName]; !present {
					vars[varName] = def
				}
			}
		}
		p.pos++
	}
	return p.selectionSet(vars)
}

// project picks the requested children out of a value. Maps project by
// key, structs arrive pre-flattened to maps, scalars pass through.
func project(value any, children []gqlField) any {
	if len(children) == 0 {
		return value
	}
	switch v := value.(type) {
	case []any:
		out := make([]any, len(v))
		for i, entry := range v {
			out[i] = project(entry, children)
		}
		return out
	case map[string]any:
		out := map[string]any{}
		for _, child := range children {
			raw, present := v[child.Name]
			if !present {
				out[child.Alias] = nil
				continue
			}
			out[child.Alias] = project(raw, child.Children)
		}
		return out
	default:
		return value
	}
}

func itemMap(item store.ContentItem) map[string]any {
	data := map[string]any{}
	for key, raw := range item.Data {
		var v any
		if err := json.Unmarshal(raw, &v); err == nil {
			data[key] = v
		}
	}
	out := map[string]any{
		"id":             item.ID,
		"slug":           item.Slug,
		"status":         string(item.Status),
		"collectionSlug": item.CollectionSlug,
		"createdAt":      item.CreatedAt,
		"updatedAt":      item.UpdatedAt,
		"data":           data,
		"seo": map[string]any{
			"metaTitle":       item.SEO.MetaTitle,
			"metaDescription": item.SEO.MetaDescription,
			"focusKeyword":    item.SEO.FocusKeyword,
			"ogImage":         item.SEO.OGImage,
			"canonicalUrl":    item.SEO.CanonicalURL,
			"robots":          item.SEO.Robots,
		},
	}
	if item.PublishedAt != nil {
		out["publishedAt"] = item.PublishedAt
	}
	if item.PublishAt != nil {
		out["publishAt"] = item.PublishAt
	}
	return out
}

func collectionMap(col store.CollectionSchema) map[string]any {
	fields := []any{}
	for _, f := range col.Fields {
		fields = append(fields, map[string]any{
			"key": f.Key, "name": f.Name, "type": string(f.Type), "required": f.Required,
		})
	}
	return map[string]any{
		"id": col.ID, "name": col.Name, "slug": col.Slug,
		"description": col.Description, "fields": fields,
	}
}

func argString(args map[string]any, key string) string {
	if v, ok := args[key].(string); ok {
		return v
	}
	return ""
}

func argInt(args map[string]any, key string, fallback int) int {
	switch v := args[key].(type) {
	case int:
		return v
	case float64:
		return int(v)
	case json.Number:
		if n, err := v.Int64(); err == nil {
			return int(n)
		}
	}
	return fallback
}

// expandRelations replaces relation slugs inside data with embedded
// target items when the selection asks for subfields, e.g.
// data { author { slug data { name } } }. One bulk query per field.
func (d *Deps) expandRelations(c *gin.Context, collection string, items []store.ContentItem, children []gqlField) []map[string]any {
	maps := make([]map[string]any, len(items))
	for i, item := range items {
		maps[i] = itemMap(item)
	}
	var dataChildren []gqlField
	for _, child := range children {
		if child.Name == "data" {
			dataChildren = child.Children
		}
	}
	if len(dataChildren) == 0 || len(items) == 0 {
		return maps
	}
	col, err := d.Queries.GetCollectionBySlugOrID(c.Request.Context(), collection)
	if err != nil || col == nil {
		return maps
	}
	publicOnly := !middleware.CanReadUnpublished(c)
	for _, f := range col.Fields {
		if f.Type != store.FieldRelation || f.Relation == nil {
			continue
		}
		wanted := false
		for _, child := range dataChildren {
			if child.Name == f.Key && len(child.Children) > 0 {
				wanted = true
			}
		}
		if !wanted {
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
		embed := func(slug string) any {
			target := found[slug]
			if target == nil || (publicOnly && target.Status != store.StatusPublished) {
				return nil
			}
			if targetPerm != nil && !targetPerm.CanRead {
				return nil
			}
			clone := *target
			clone.Data = map[string]json.RawMessage{}
			for k, v := range target.Data {
				clone.Data[k] = v
			}
			one := []store.ContentItem{clone}
			d.filterFields(c, f.Relation.Collection, one)
			return itemMap(one[0])
		}
		for i, item := range items {
			values := relationSlugs(item.Data[f.Key], f.Relation.Many)
			dataMap, _ := maps[i]["data"].(map[string]any)
			if dataMap == nil {
				continue
			}
			if f.Relation.Many {
				parts := make([]any, 0, len(values))
				for _, slug := range values {
					parts = append(parts, embed(slug))
				}
				dataMap[f.Key] = parts
			} else if len(values) == 1 {
				dataMap[f.Key] = embed(values[0])
			}
		}
	}
	return maps
}

// GraphQL mirrors POST /api/graphql {query, variables}. Visibility
// follows the REST rules: anonymous and Viewer identities only ever see
// published content, whatever status argument they pass.
func (d *Deps) GraphQL(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
	var body struct {
		Query     string         `json:"query"`
		Variables map[string]any `json:"variables"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || strings.TrimSpace(body.Query) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"errors": []gin.H{{"message": "a GraphQL query is required"}}})
		return
	}
	vars := body.Variables
	if vars == nil {
		vars = map[string]any{}
	}
	fields, err := parseGraphQLQuery(body.Query, vars)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"errors": []gin.H{{"message": err.Error()}}})
		return
	}

	if len(fields) > 20 {
		c.JSON(http.StatusBadRequest, gin.H{"errors": []gin.H{{"message": "too many root fields (max 20)"}}})
		return
	}
	ctx := c.Request.Context()
	publicReader := !middleware.CanReadUnpublished(c)
	data := map[string]any{}
	errs := []gin.H{}

	for _, field := range fields {
		switch field.Name {
		case "__typename":
			data[field.Alias] = "Query"
		case "collections":
			cols, err := d.Queries.ListCollections(ctx)
			if err != nil {
				errs = append(errs, gin.H{"message": err.Error(), "path": []string{field.Alias}})
				data[field.Alias] = nil
				continue
			}
			list := []any{}
			for _, col := range cols {
				list = append(list, collectionMap(col))
			}
			data[field.Alias] = project(list, field.Children)

		case "content":
			collection := slugify(argString(field.Args, "collection"))
			if collection == "" {
				errs = append(errs, gin.H{"message": "content requires a collection argument", "path": []string{field.Alias}})
				data[field.Alias] = nil
				continue
			}
			status := argString(field.Args, "status")
			if publicReader {
				status = string(store.StatusPublished)
			}
			if status != "" && status != string(store.StatusDraft) && status != string(store.StatusPublished) && status != string(store.StatusArchived) {
				errs = append(errs, gin.H{"message": "status must be draft, published or archived", "path": []string{field.Alias}})
				data[field.Alias] = nil
				continue
			}
			limit := argInt(field.Args, "limit", 50)
			if limit < 1 {
				limit = 1
			}
			if limit > 200 {
				limit = 200
			}
			offset := argInt(field.Args, "offset", 0)
			if offset < 0 {
				offset = 0
			}
			if perm := d.permissionFor(c, collection); perm != nil && !perm.CanRead {
				errs = append(errs, gin.H{"message": "Your role may not read content in " + collection + ".", "path": []string{field.Alias}})
				data[field.Alias] = nil
				continue
			}
			items, _, err := d.Queries.ListContentPage(ctx, collection, status, argString(field.Args, "search"), "", true, limit, offset)
			if err != nil {
				errs = append(errs, gin.H{"message": err.Error(), "path": []string{field.Alias}})
				data[field.Alias] = nil
				continue
			}
			d.filterFields(c, collection, items)
			applyLocale(items, argString(field.Args, "locale"))
			list := []any{}
			for _, m := range d.expandRelations(c, collection, items, field.Children) {
				list = append(list, m)
			}
			data[field.Alias] = project(list, field.Children)

		case "item":
			collection := slugify(argString(field.Args, "collection"))
			slug := slugify(argString(field.Args, "slug"))
			if collection == "" || slug == "" {
				errs = append(errs, gin.H{"message": "item requires collection and slug arguments", "path": []string{field.Alias}})
				data[field.Alias] = nil
				continue
			}
			if perm := d.permissionFor(c, collection); perm != nil && !perm.CanRead {
				errs = append(errs, gin.H{"message": "Your role may not read content in " + collection + ".", "path": []string{field.Alias}})
				data[field.Alias] = nil
				continue
			}
			item, err := d.Queries.GetContent(ctx, collection, slug)
			if err != nil || item == nil || (publicReader && item.Status != store.StatusPublished) {
				data[field.Alias] = nil
				continue
			}
			one := []store.ContentItem{*item}
			d.filterFields(c, collection, one)
			applyLocale(one, argString(field.Args, "locale"))
			data[field.Alias] = project(d.expandRelations(c, collection, one, field.Children)[0], field.Children)

		default:
			errs = append(errs, gin.H{
				"message": fmt.Sprintf("unknown field %q; available: collections, content, item", field.Name),
				"path":    []string{field.Alias},
			})
			data[field.Alias] = nil
		}
	}

	response := gin.H{"data": data}
	if len(errs) > 0 {
		response["errors"] = errs
	}
	c.JSON(http.StatusOK, response)
}
