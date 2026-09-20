package mcp_test

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"

	"moderncms/internal/mcp"
)

// stubBackend records what tools asked of the API and answers with canned
// envelopes, so the tool layer can be tested without a CMS or a database.
type stubBackend struct {
	calls   []stubCall
	respond func(method, path string) (*mcp.Envelope, error)
}

type stubCall struct {
	method string
	path   string
	body   any
}

func (s *stubBackend) Call(_ context.Context, method, path string, body any) (*mcp.Envelope, error) {
	s.calls = append(s.calls, stubCall{method: method, path: path, body: body})
	if s.respond != nil {
		return s.respond(method, path)
	}
	return &mcp.Envelope{Success: true, Data: json.RawMessage(`{}`)}, nil
}

// connect runs a real MCP session over an in-memory transport: the handshake,
// tool discovery and argument validation under test are the same code paths a
// client such as Claude Desktop drives.
func connect(t *testing.T, backend mcp.Backend, id mcp.Identity) *sdkmcp.ClientSession {
	t.Helper()
	// A deadline, not context.Background(): a protocol mistake should fail the
	// test in seconds instead of hanging the suite.
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	t.Cleanup(cancel)

	server := mcp.NewServer(backend, id, "test")
	clientTransport, serverTransport := sdkmcp.NewInMemoryTransports()

	// Connect the server side first: the in-memory transport has no queue, so
	// the peer has to be listening before the client greets it.
	if _, err := server.Connect(ctx, serverTransport, nil); err != nil {
		t.Fatalf("server connect: %v", err)
	}

	client := sdkmcp.NewClient(&sdkmcp.Implementation{Name: "test-client", Version: "0"}, nil)
	session, err := client.Connect(ctx, clientTransport, nil)
	if err != nil {
		t.Fatalf("client connect: %v", err)
	}
	t.Cleanup(func() { _ = session.Close() })
	return session
}

func toolNames(t *testing.T, session *sdkmcp.ClientSession) map[string]*sdkmcp.Tool {
	t.Helper()
	res, err := session.ListTools(context.Background(), nil)
	if err != nil {
		t.Fatalf("tools/list: %v", err)
	}
	out := make(map[string]*sdkmcp.Tool, len(res.Tools))
	for _, tool := range res.Tools {
		out[tool.Name] = tool
	}
	return out
}

func callTool(t *testing.T, session *sdkmcp.ClientSession, name string, args map[string]any) *sdkmcp.CallToolResult {
	t.Helper()
	res, err := session.CallTool(context.Background(), &sdkmcp.CallToolParams{Name: name, Arguments: args})
	if err != nil {
		t.Fatalf("tools/call %s: %v", name, err)
	}
	return res
}

func textOf(t *testing.T, res *sdkmcp.CallToolResult) string {
	t.Helper()
	if len(res.Content) == 0 {
		t.Fatal("tool result carried no content")
	}
	text, ok := res.Content[0].(*sdkmcp.TextContent)
	if !ok {
		t.Fatalf("expected text content, got %T", res.Content[0])
	}
	return text.Text
}

func TestToolsAreDiscoverableAndReadsAreFlaggedReadOnly(t *testing.T) {
	session := connect(t, &stubBackend{}, mcp.Identity{Name: "Claude", Role: "Editor"})

	tools := toolNames(t, session)
	for _, want := range []string{
		"cms_status", "list_collections", "list_content", "get_content", "list_media",
		"create_content", "update_content", "publish_content", "delete_content", "optimize_seo",
	} {
		if _, ok := tools[want]; !ok {
			t.Errorf("tool %q is missing", want)
		}
	}

	for _, name := range []string{"list_content", "get_content", "list_collections"} {
		ann := tools[name].Annotations
		if ann == nil || !ann.ReadOnlyHint {
			t.Errorf("%s should be advertised as read-only so clients can auto-approve it", name)
		}
	}
	if ann := tools["create_content"].Annotations; ann != nil && ann.ReadOnlyHint {
		t.Error("create_content must never be advertised as read-only")
	}
	if ann := tools["delete_content"].Annotations; ann == nil || ann.DestructiveHint == nil || !*ann.DestructiveHint {
		t.Error("delete_content should warn clients that it removes an item")
	}
}

func TestListContentAsksForAClampedPageAndReturnsATable(t *testing.T) {
	backend := &stubBackend{respond: func(string, string) (*mcp.Envelope, error) {
		return &mcp.Envelope{
			Success: true,
			Meta:    map[string]any{"total": float64(2)},
			Data: json.RawMessage(`[
				{"id":"c1","slug":"alpha","status":"published","updatedAt":"2026-09-01T10:00:00Z","data":{"title":"Alpha"}},
				{"id":"c2","slug":"beta","status":"draft","updatedAt":"2026-09-02T10:00:00Z","data":{"name":"Beta"}}
			]`),
		}, nil
	}}
	session := connect(t, backend, mcp.Identity{Name: "Claude", Role: "Editor"})

	res := callTool(t, session, "list_content", map[string]any{"collection": "work", "limit": 500})
	if res.IsError {
		t.Fatalf("list_content failed: %s", textOf(t, res))
	}

	if len(backend.calls) != 1 {
		t.Fatalf("expected one API call, got %d", len(backend.calls))
	}
	path := backend.calls[0].path
	if !strings.HasPrefix(path, "/api/content/work?") {
		t.Errorf("unexpected path %q", path)
	}
	if !strings.Contains(path, "limit=100") {
		t.Errorf("limit should be clamped to 100, got %q", path)
	}

	var out struct {
		Count int `json:"count"`
		Items []struct {
			ID    string `json:"id"`
			Title string `json:"title"`
		} `json:"items"`
	}
	if err := json.Unmarshal([]byte(textOf(t, res)), &out); err != nil {
		t.Fatalf("result is not the expected table: %v", err)
	}
	if out.Count != 2 || out.Items[0].Title != "Alpha" || out.Items[1].Title != "Beta" {
		t.Errorf("titles should come from data.title and data.name, got %+v", out.Items)
	}
}

func TestReadOnlyKeyIsRefusedBeforeTheApiIsTouched(t *testing.T) {
	backend := &stubBackend{}
	session := connect(t, backend, mcp.Identity{Name: "Dashboard key", Role: "Viewer"})

	res := callTool(t, session, "create_content", map[string]any{
		"collection": "work",
		"data":       map[string]any{"title": "Should not exist"},
	})
	if !res.IsError {
		t.Fatal("a viewer key must not be able to create content")
	}
	msg := strings.ToLower(textOf(t, res))
	if !strings.Contains(msg, "viewer") || !strings.Contains(msg, "editor") {
		t.Errorf("the refusal should name the role and what is needed, got %q", msg)
	}
	if len(backend.calls) != 0 {
		t.Errorf("the API should never be called, got %d calls", len(backend.calls))
	}
}

func TestEditorKeyCreatesContentWithTheFieldNamesItWasGiven(t *testing.T) {
	backend := &stubBackend{}
	session := connect(t, backend, mcp.Identity{Name: "Claude Desktop", Role: "Editor"})

	res := callTool(t, session, "create_content", map[string]any{
		"collection": "work",
		"data":       map[string]any{"title": "Nusa Commerce", "summary": "A store"},
		"status":     "draft",
	})
	if res.IsError {
		t.Fatalf("create_content failed: %s", textOf(t, res))
	}
	if len(backend.calls) != 1 {
		t.Fatalf("expected one API call, got %d", len(backend.calls))
	}
	sent := backend.calls[0]
	if sent.method != "POST" || sent.path != "/api/content/work" {
		t.Errorf("unexpected call %s %s", sent.method, sent.path)
	}
	body, ok := sent.body.(map[string]any)
	if !ok {
		t.Fatalf("body is %T", sent.body)
	}
	if body["status"] != "draft" {
		t.Errorf("status should be forwarded, got %v", body["status"])
	}
	// An empty slug must be omitted so the API derives one from the title,
	// rather than being sent as "" and overriding that.
	if _, present := body["slug"]; present {
		t.Error("an empty slug should not be sent")
	}
	data, _ := body["data"].(map[string]any)
	if data["title"] != "Nusa Commerce" {
		t.Errorf("data was altered: %+v", data)
	}
}

func TestApiFailuresReachTheAgentAsToolErrors(t *testing.T) {
	backend := &stubBackend{respond: func(string, string) (*mcp.Envelope, error) {
		return nil, &mcp.APIError{Status: 404, Message: "Collection does not exist"}
	}}
	session := connect(t, backend, mcp.Identity{Name: "Claude", Role: "Editor"})

	res := callTool(t, session, "get_content", map[string]any{"collection": "nope", "id": "x"})
	if !res.IsError {
		t.Fatal("a failing API call should surface as a tool error, not a success")
	}
	if got := textOf(t, res); got != "Collection does not exist" {
		t.Errorf("the API's own wording should be passed through, got %q", got)
	}
}

func TestPublishRejectsAnUnknownStatusWithoutCallingTheApi(t *testing.T) {
	backend := &stubBackend{}
	session := connect(t, backend, mcp.Identity{Name: "Claude", Role: "Editor"})

	res := callTool(t, session, "publish_content", map[string]any{
		"collection": "work", "id": "c1", "status": "live",
	})
	if !res.IsError {
		t.Fatal("an unknown status must be refused")
	}
	if !strings.Contains(textOf(t, res), "published") {
		t.Errorf("the refusal should list the accepted statuses, got %q", textOf(t, res))
	}
	if len(backend.calls) != 0 {
		t.Errorf("the API should never be called, got %d calls", len(backend.calls))
	}
}

func TestTransportErrorsAreExplainedRatherThanLeaked(t *testing.T) {
	backend := &stubBackend{respond: func(string, string) (*mcp.Envelope, error) {
		return nil, errors.New("cannot reach the CMS at https://cms.example.com: dial tcp: timeout")
	}}
	session := connect(t, backend, mcp.Identity{Name: "Claude", Role: "Viewer"})

	res := callTool(t, session, "list_collections", nil)
	if !res.IsError {
		t.Fatal("an unreachable CMS must be reported as a failure")
	}
	if !strings.Contains(textOf(t, res), "cannot reach the CMS") {
		t.Errorf("the transport failure should be explained, got %q", textOf(t, res))
	}
}
