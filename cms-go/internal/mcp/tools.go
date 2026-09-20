package mcp

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"
)

// Identity is who the tools act as. It comes from the API key the caller
// authenticated with, never from the agent.
type Identity struct {
	KeyID string
	Name  string
	Role  string // Admin / Editor / Viewer
}

// CanWrite reports whether this identity may change content. The API enforces
// the same thing; checking here only exists so the agent gets a sentence it can
// act on instead of a bare 403.
//
// The comparison is case-insensitive on purpose: an API key stores its role in
// lower case ("editor") while a session identity spells it "Editor", and the
// stdio binary learns its role from the deployment rather than from the
// middleware. A key that can write must not be reported as read-only because of
// capitalisation.
func (i Identity) CanWrite() bool {
	switch strings.ToLower(strings.TrimSpace(i.Role)) {
	case "admin", "editor":
		return true
	default:
		return false
	}
}

// Describe renders the identity the way an agent should report it.
func (i Identity) Describe() string {
	role := i.Role
	if role == "" {
		role = "Viewer"
	}
	if i.Name == "" {
		return role
	}
	return fmt.Sprintf("%s (%s)", i.Name, role)
}

// NewServer builds an MCP server bound to one backend and one identity. A
// server instance is per identity on purpose: tools must not be able to act as
// anyone other than the caller who authenticated.
func NewServer(backend Backend, id Identity, version string) *sdkmcp.Server {
	server := sdkmcp.NewServer(&sdkmcp.Implementation{
		Name:        "apex-cms",
		Title:       "Apex CMS",
		Description: "Read and write content in this Apex headless CMS.",
		Version:     version,
	}, &sdkmcp.ServerOptions{Instructions: instructions(id)})

	addReadTools(server, backend)
	addWriteTools(server, backend, id)
	return server
}

func instructions(id Identity) string {
	var b strings.Builder
	b.WriteString("This server is a headless CMS. Content lives in named collections; ")
	b.WriteString("every item has a slug, a status (draft, published, archived) and a data object ")
	b.WriteString("whose fields are defined by its collection.\n\n")
	b.WriteString("Start with list_collections to learn the field names of a collection, then ")
	b.WriteString("list_content or get_content to read, and create_content or update_content to write. ")
	b.WriteString("Never guess a field name: the CMS stores what the collection defines.\n\n")
	b.WriteString("You are acting as " + id.Describe() + ".")
	if !id.CanWrite() {
		b.WriteString(" This key is read-only: write tools will refuse, so ask a human for a key with the editor role if content must change.")
	}
	return b.String()
}

// ---------- result helpers ----------

// failure turns any error into a tool error result. That is deliberate: a
// protocol error ends the model's turn, while an isError result lets it correct
// itself — a mistyped collection name, or a read-only key that tried to write.
func failure(err error) *sdkmcp.CallToolResult {
	return &sdkmcp.CallToolResult{
		IsError: true,
		Content: []sdkmcp.Content{&sdkmcp.TextContent{Text: err.Error()}},
	}
}

func rawResult(env *Envelope) *sdkmcp.CallToolResult {
	text := strings.TrimSpace(string(env.Data))
	if text == "" || text == "null" {
		text = strings.TrimSpace(env.Message)
	}
	if text == "" {
		text = "OK"
	}
	return &sdkmcp.CallToolResult{Content: []sdkmcp.Content{&sdkmcp.TextContent{Text: text}}}
}

func jsonResult(v any) *sdkmcp.CallToolResult {
	encoded, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return failure(err)
	}
	return &sdkmcp.CallToolResult{Content: []sdkmcp.Content{&sdkmcp.TextContent{Text: string(encoded)}}}
}

func do(ctx context.Context, b Backend, method, path string, body any) (*Envelope, *sdkmcp.CallToolResult) {
	env, err := b.Call(ctx, method, path, body)
	if err != nil {
		return nil, failure(err)
	}
	return env, nil
}

func readOnly(title string) *sdkmcp.ToolAnnotations {
	idempotent := true
	return &sdkmcp.ToolAnnotations{
		Title:           title,
		ReadOnlyHint:    true,
		IdempotentHint:  idempotent,
		DestructiveHint: nil,
	}
}

// ---------- reading ----------

type listCollectionsArgs struct{}

type listContentArgs struct {
	Collection string `json:"collection" jsonschema:"collection slug, as reported by list_collections"`
	Status     string `json:"status,omitempty" jsonschema:"filter by status: draft, published or archived"`
	Search     string `json:"search,omitempty" jsonschema:"case-insensitive text filter"`
	Limit      int    `json:"limit,omitempty" jsonschema:"how many items to return (default 20, maximum 100)"`
	Page       int    `json:"page,omitempty" jsonschema:"page number, starting at 1"`
}

type getContentArgs struct {
	Collection string `json:"collection" jsonschema:"collection slug"`
	ID         string `json:"id" jsonschema:"item id or slug"`
}

type listMediaArgs struct {
	Limit int `json:"limit,omitempty" jsonschema:"how many assets to return (default 20, maximum 100)"`
}

type statusArgs struct{}

func addReadTools(s *sdkmcp.Server, b Backend) {
	sdkmcp.AddTool(s, &sdkmcp.Tool{
		Name:        "cms_status",
		Title:       "CMS status",
		Description: "What this deployment is: version, active capabilities (AI provider, mail, storage), and how many of each collection's items exist. Call it first when you need to know what is available.",
		Annotations: readOnly("CMS status"),
	}, func(ctx context.Context, _ *sdkmcp.CallToolRequest, _ statusArgs) (*sdkmcp.CallToolResult, any, error) {
		env, bad := do(ctx, b, http.MethodGet, "/api/health", nil)
		if bad != nil {
			return bad, nil, nil
		}
		return rawResult(env), nil, nil
	})

	sdkmcp.AddTool(s, &sdkmcp.Tool{
		Name:        "list_collections",
		Title:       "List collections",
		Description: "List the CMS collections (content types) with the fields each one defines. Read this before creating or updating content so the field names are real.",
		Annotations: readOnly("List collections"),
	}, func(ctx context.Context, _ *sdkmcp.CallToolRequest, _ listCollectionsArgs) (*sdkmcp.CallToolResult, any, error) {
		env, bad := do(ctx, b, http.MethodGet, "/api/collections", nil)
		if bad != nil {
			return bad, nil, nil
		}
		return rawResult(env), nil, nil
	})

	sdkmcp.AddTool(s, &sdkmcp.Tool{
		Name:        "list_content",
		Title:       "List content",
		Description: "List items in a collection as a compact table: id, title, slug, status and last update. Use get_content for one item in full.",
		Annotations: readOnly("List content"),
	}, func(ctx context.Context, _ *sdkmcp.CallToolRequest, in listContentArgs) (*sdkmcp.CallToolResult, any, error) {
		if strings.TrimSpace(in.Collection) == "" {
			return failure(fmt.Errorf("collection is required")), nil, nil
		}
		query := url.Values{}
		query.Set("limit", strconv.Itoa(clampLimit(in.Limit)))
		if in.Status != "" {
			query.Set("status", in.Status)
		}
		if in.Search != "" {
			query.Set("search", in.Search)
		}
		if in.Page > 0 {
			query.Set("page", strconv.Itoa(in.Page))
		}
		path := "/api/content/" + url.PathEscape(in.Collection) + "?" + query.Encode()
		env, bad := do(ctx, b, http.MethodGet, path, nil)
		if bad != nil {
			return bad, nil, nil
		}
		return summarizeContent(env)
	})

	sdkmcp.AddTool(s, &sdkmcp.Tool{
		Name:        "get_content",
		Title:       "Get one content item",
		Description: "Read one item in full — every data field, its SEO metadata, status and publish dates.",
		Annotations: readOnly("Get one content item"),
	}, func(ctx context.Context, _ *sdkmcp.CallToolRequest, in getContentArgs) (*sdkmcp.CallToolResult, any, error) {
		if strings.TrimSpace(in.Collection) == "" || strings.TrimSpace(in.ID) == "" {
			return failure(fmt.Errorf("collection and id are required")), nil, nil
		}
		path := "/api/content/" + url.PathEscape(in.Collection) + "/" + url.PathEscape(in.ID)
		env, bad := do(ctx, b, http.MethodGet, path, nil)
		if bad != nil {
			return bad, nil, nil
		}
		return rawResult(env), nil, nil
	})

	sdkmcp.AddTool(s, &sdkmcp.Tool{
		Name:        "list_media",
		Title:       "List media",
		Description: "List uploaded media assets (id, filename, URL, alt text, size) so an item can reference a real asset.",
		Annotations: readOnly("List media"),
	}, func(ctx context.Context, _ *sdkmcp.CallToolRequest, in listMediaArgs) (*sdkmcp.CallToolResult, any, error) {
		env, bad := do(ctx, b, http.MethodGet, "/api/media", nil)
		if bad != nil {
			return bad, nil, nil
		}
		return summarizeMedia(env, clampLimit(in.Limit))
	})
}

// ---------- writing ----------

type createContentArgs struct {
	Collection string         `json:"collection" jsonschema:"collection slug, as reported by list_collections"`
	Data       map[string]any `json:"data" jsonschema:"the item's fields, using the collection's real field names"`
	Slug       string         `json:"slug,omitempty" jsonschema:"URL slug; derived from the title when omitted"`
	Status     string         `json:"status,omitempty" jsonschema:"draft (default), published or archived"`
	PublishAt  string         `json:"publishAt,omitempty" jsonschema:"RFC3339 timestamp for scheduled publishing"`
}

type updateContentArgs struct {
	Collection string         `json:"collection" jsonschema:"collection slug"`
	ID         string         `json:"id" jsonschema:"item id or slug"`
	Data       map[string]any `json:"data,omitempty" jsonschema:"fields to change; omitted fields keep their value"`
	Slug       string         `json:"slug,omitempty" jsonschema:"new URL slug"`
	Status     string         `json:"status,omitempty" jsonschema:"draft, published or archived"`
	PublishAt  string         `json:"publishAt,omitempty" jsonschema:"RFC3339 timestamp to schedule a draft"`
}

type publishContentArgs struct {
	Collection string `json:"collection" jsonschema:"collection slug"`
	ID         string `json:"id" jsonschema:"item id or slug"`
	Status     string `json:"status" jsonschema:"published, draft or archived"`
	PublishAt  string `json:"publishAt,omitempty" jsonschema:"RFC3339 timestamp; publishes the draft automatically when it comes due"`
}

type deleteContentArgs struct {
	Collection string `json:"collection" jsonschema:"collection slug"`
	ID         string `json:"id" jsonschema:"item id or slug"`
}

type optimizeSEOArgs struct {
	Title        string `json:"title" jsonschema:"the item's title"`
	Content      string `json:"content" jsonschema:"the item's body text"`
	Excerpt      string `json:"excerpt,omitempty" jsonschema:"current excerpt, if any"`
	Category     string `json:"category,omitempty" jsonschema:"content category"`
	FocusKeyword string `json:"focusKeyword,omitempty" jsonschema:"keyword to optimise for"`
}

func addWriteTools(s *sdkmcp.Server, b Backend, id Identity) {
	sdkmcp.AddTool(s, &sdkmcp.Tool{
		Name:        "create_content",
		Title:       "Create a content item",
		Description: "Create a new item in a collection. The item starts as a draft unless a status is given, and every update is versioned so it can be restored.",
		Annotations: &sdkmcp.ToolAnnotations{Title: "Create a content item", IdempotentHint: false},
	}, func(ctx context.Context, _ *sdkmcp.CallToolRequest, in createContentArgs) (*sdkmcp.CallToolResult, any, error) {
		if blocked := requireWrite(id, "create content"); blocked != nil {
			return blocked, nil, nil
		}
		if strings.TrimSpace(in.Collection) == "" {
			return failure(fmt.Errorf("collection is required")), nil, nil
		}
		if len(in.Data) == 0 {
			return failure(fmt.Errorf("data is required — call list_collections for the field names of %q", in.Collection)), nil, nil
		}
		body := withOptional(map[string]any{"data": in.Data}, map[string]string{
			"slug": in.Slug, "status": in.Status, "publishAt": in.PublishAt,
		})
		path := "/api/content/" + url.PathEscape(in.Collection)
		env, bad := do(ctx, b, http.MethodPost, path, body)
		if bad != nil {
			return bad, nil, nil
		}
		return rawResult(env), nil, nil
	})

	sdkmcp.AddTool(s, &sdkmcp.Tool{
		Name:        "update_content",
		Title:       "Update a content item",
		Description: "Change fields of an existing item. Only the fields you pass are touched; the previous version stays in the item's history.",
		Annotations: &sdkmcp.ToolAnnotations{Title: "Update a content item", IdempotentHint: true},
	}, func(ctx context.Context, _ *sdkmcp.CallToolRequest, in updateContentArgs) (*sdkmcp.CallToolResult, any, error) {
		if blocked := requireWrite(id, "update content"); blocked != nil {
			return blocked, nil, nil
		}
		if strings.TrimSpace(in.Collection) == "" || strings.TrimSpace(in.ID) == "" {
			return failure(fmt.Errorf("collection and id are required")), nil, nil
		}
		body := map[string]any{}
		if in.Data != nil {
			body["data"] = in.Data
		}
		for k, v := range map[string]string{"slug": in.Slug, "status": in.Status, "publishAt": in.PublishAt} {
			if v != "" {
				body[k] = v
			}
		}
		if len(body) == 0 {
			return failure(fmt.Errorf("nothing to update: pass data, slug, status or publishAt")), nil, nil
		}
		path := "/api/content/" + url.PathEscape(in.Collection) + "/" + url.PathEscape(in.ID)
		env, bad := do(ctx, b, http.MethodPut, path, body)
		if bad != nil {
			return bad, nil, nil
		}
		return rawResult(env), nil, nil
	})

	sdkmcp.AddTool(s, &sdkmcp.Tool{
		Name:        "publish_content",
		Title:       "Publish or unpublish an item",
		Description: "Move an item between draft, published and archived. Passing publishAt schedules a draft instead of publishing it now.",
		Annotations: &sdkmcp.ToolAnnotations{Title: "Publish or unpublish an item", IdempotentHint: true},
	}, func(ctx context.Context, _ *sdkmcp.CallToolRequest, in publishContentArgs) (*sdkmcp.CallToolResult, any, error) {
		if blocked := requireWrite(id, "publish content"); blocked != nil {
			return blocked, nil, nil
		}
		status := strings.ToLower(strings.TrimSpace(in.Status))
		switch status {
		case "published", "draft", "archived":
		default:
			return failure(fmt.Errorf("status must be published, draft or archived (got %q)", in.Status)), nil, nil
		}
		if strings.TrimSpace(in.Collection) == "" || strings.TrimSpace(in.ID) == "" {
			return failure(fmt.Errorf("collection and id are required")), nil, nil
		}
		body := withOptional(map[string]any{"status": status}, map[string]string{"publishAt": in.PublishAt})
		path := "/api/content/" + url.PathEscape(in.Collection) + "/" + url.PathEscape(in.ID)
		env, bad := do(ctx, b, http.MethodPut, path, body)
		if bad != nil {
			return bad, nil, nil
		}
		return rawResult(env), nil, nil
	})

	sdkmcp.AddTool(s, &sdkmcp.Tool{
		Name:        "delete_content",
		Title:       "Delete a content item",
		Description: "Move an item to the trash. It is recoverable for the deployment's retention window — this is not an immediate permanent delete.",
		Annotations: &sdkmcp.ToolAnnotations{Title: "Delete a content item", DestructiveHint: boolPtr(true)},
	}, func(ctx context.Context, _ *sdkmcp.CallToolRequest, in deleteContentArgs) (*sdkmcp.CallToolResult, any, error) {
		if blocked := requireWrite(id, "delete content"); blocked != nil {
			return blocked, nil, nil
		}
		if strings.TrimSpace(in.Collection) == "" || strings.TrimSpace(in.ID) == "" {
			return failure(fmt.Errorf("collection and id are required")), nil, nil
		}
		path := "/api/content/" + url.PathEscape(in.Collection) + "/" + url.PathEscape(in.ID)
		env, bad := do(ctx, b, http.MethodDelete, path, nil)
		if bad != nil {
			return bad, nil, nil
		}
		return rawResult(env), nil, nil
	})

	sdkmcp.AddTool(s, &sdkmcp.Tool{
		Name:        "optimize_seo",
		Title:       "Optimise SEO metadata",
		Description: "Ask the CMS's configured AI provider for a meta title, meta description, focus keyword and JSON-LD for a piece of content. Falls back to a rule-based generator when no provider is configured.",
		Annotations: &sdkmcp.ToolAnnotations{Title: "Optimise SEO metadata", IdempotentHint: true},
	}, func(ctx context.Context, _ *sdkmcp.CallToolRequest, in optimizeSEOArgs) (*sdkmcp.CallToolResult, any, error) {
		if blocked := requireWrite(id, "use AI features"); blocked != nil {
			return blocked, nil, nil
		}
		if strings.TrimSpace(in.Title) == "" {
			return failure(fmt.Errorf("title is required")), nil, nil
		}
		body := withOptional(map[string]any{"title": in.Title}, map[string]string{
			"content": in.Content, "excerpt": in.Excerpt, "category": in.Category, "focusKeyword": in.FocusKeyword,
		})
		env, bad := do(ctx, b, http.MethodPost, "/api/ai/seo-optimize", body)
		if bad != nil {
			return bad, nil, nil
		}
		return rawResult(env), nil, nil
	})
}

// ---------- small helpers ----------

func requireWrite(id Identity, action string) *sdkmcp.CallToolResult {
	if id.CanWrite() {
		return nil
	}
	return failure(fmt.Errorf(
		"the API key %q is a %s key, and %s needs the editor or admin role — ask an administrator for a key with more scope",
		id.Name, orViewer(id.Role), action))
}

func orViewer(role string) string {
	if strings.TrimSpace(role) == "" {
		return "Viewer"
	}
	return role
}

func clampLimit(limit int) int {
	if limit <= 0 {
		return 20
	}
	if limit > 100 {
		return 100
	}
	return limit
}

func withOptional(base map[string]any, optional map[string]string) map[string]any {
	for k, v := range optional {
		if strings.TrimSpace(v) != "" {
			base[k] = strings.TrimSpace(v)
		}
	}
	return base
}

func boolPtr(v bool) *bool { return &v }

// summarizeContent keeps a listing readable: an agent needs to identify an item
// and decide what to fetch in full, not to receive every field of every item.
func summarizeContent(env *Envelope) (*sdkmcp.CallToolResult, any, error) {
	var items []struct {
		ID        string                     `json:"id"`
		Slug      string                     `json:"slug"`
		Status    string                     `json:"status"`
		UpdatedAt string                     `json:"updatedAt"`
		Data      map[string]json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(env.Data, &items); err != nil {
		// Unexpected shape: hand back what the API said rather than nothing.
		return rawResult(env), nil, nil
	}

	type row struct {
		ID        string `json:"id"`
		Title     string `json:"title,omitempty"`
		Slug      string `json:"slug"`
		Status    string `json:"status"`
		UpdatedAt string `json:"updatedAt,omitempty"`
	}
	rows := make([]row, 0, len(items))
	for _, it := range items {
		rows = append(rows, row{
			ID:        it.ID,
			Title:     titleOf(it.Data),
			Slug:      it.Slug,
			Status:    it.Status,
			UpdatedAt: it.UpdatedAt,
		})
	}
	out := map[string]any{"count": len(rows), "items": rows}
	if total, ok := env.Meta["total"]; ok {
		out["total"] = total
	}
	return jsonResult(out), nil, nil
}

func summarizeMedia(env *Envelope, limit int) (*sdkmcp.CallToolResult, any, error) {
	var assets []struct {
		ID       string `json:"id"`
		Filename string `json:"filename"`
		URL      string `json:"url"`
		AltText  string `json:"altText"`
		Size     int64  `json:"size"`
		Folder   string `json:"folder"`
	}
	if err := json.Unmarshal(env.Data, &assets); err != nil {
		return rawResult(env), nil, nil
	}
	if len(assets) > limit {
		assets = assets[:limit]
	}
	return jsonResult(map[string]any{"count": len(assets), "assets": assets}), nil, nil
}

// titleOf pulls a display title out of an item's data without knowing the
// collection's schema: title and name are the two conventions this CMS uses.
func titleOf(data map[string]json.RawMessage) string {
	for _, key := range []string{"title", "name"} {
		raw, ok := data[key]
		if !ok {
			continue
		}
		var s string
		if err := json.Unmarshal(raw, &s); err == nil && strings.TrimSpace(s) != "" {
			return s
		}
	}
	return ""
}
