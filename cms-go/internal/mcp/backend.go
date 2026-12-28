// Package mcp exposes the CMS to MCP clients (Claude Desktop, Cursor, Claude
// Code, any agent that speaks the Model Context Protocol) as tools: reading
// collections and content, writing content back, and using the CMS's own AI
// features.
//
// Tools are a layer over the public HTTP API rather than over the database.
// That matters: a tool call passes through the same authentication, role
// checks, collection scope and rate limiting as any other API call, so an agent
// can never do something the API would refuse. The one exception is the
// in-process backend used by the /api/mcp route, which calls this server's own
// router directly instead of opening a loopback socket.
package mcp

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"time"

	"moderncms/internal/middleware"
)

// Envelope mirrors the API's response shape: success, data, and either an
// error string or a message.
type Envelope struct {
	Success bool            `json:"success"`
	Data    json.RawMessage `json:"data"`
	Meta    map[string]any  `json:"meta,omitempty"`
	Error   string          `json:"error,omitempty"`
	Message string          `json:"message,omitempty"`
}

// Backend performs CMS API calls on behalf of tools.
type Backend interface {
	Call(ctx context.Context, method, path string, body any) (*Envelope, error)
}

// APIError is a non-2xx answer from the CMS. The message is the API's own
// wording, so an agent sees "Collection does not exist" rather than "HTTP 404".
type APIError struct {
	Status  int
	Message string
}

func (e *APIError) Error() string {
	if e.Message == "" {
		return fmt.Sprintf("the CMS answered HTTP %d", e.Status)
	}
	return e.Message
}

// HTTPBackend talks to a CMS over HTTP. This is what the stdio binary uses, and
// what any caller that does not run inside the CMS process uses.
type HTTPBackend struct {
	BaseURL string
	Key     string
	Client  *http.Client
}

// Call performs one request and decodes the envelope.
func (b *HTTPBackend) Call(ctx context.Context, method, path string, body any) (*Envelope, error) {
	payload, err := encodeBody(body)
	if err != nil {
		return nil, err
	}

	target := strings.TrimRight(b.BaseURL, "/") + path
	req, err := http.NewRequestWithContext(ctx, method, target, payload)
	if err != nil {
		return nil, err
	}
	applyHeaders(req, b.Key, body != nil)

	client := b.Client
	if client == nil {
		client = &http.Client{Timeout: 60 * time.Second}
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("cannot reach the CMS at %s: %w", b.BaseURL, err)
	}
	defer res.Body.Close()

	// Bounded read: a runaway response should fail loudly, not exhaust memory.
	raw, err := io.ReadAll(io.LimitReader(res.Body, 16<<20))
	if err != nil {
		return nil, fmt.Errorf("could not read the CMS response: %w", err)
	}
	return parseEnvelope(res.StatusCode, raw)
}

// LocalBackend calls this server's own router in-process: no loopback socket,
// no second port, and every middleware still runs.
type LocalBackend struct {
	Handler http.Handler
	Key     string
}

// Call performs one request through the router.
func (b *LocalBackend) Call(ctx context.Context, method, path string, body any) (*Envelope, error) {
	payload, err := encodeBody(body)
	if err != nil {
		return nil, err
	}

	// A tool call makes several API requests. The outer /api/mcp request was
	// already charged to the key's quota, so the nested ones are marked as
	// accounted for — otherwise the operator's configured rate limit would
	// depend on how many calls a tool happens to make.
	ctx = middleware.WithInternalCall(ctx)

	req, err := http.NewRequestWithContext(ctx, method, "http://cms.internal"+path, payload)
	if err != nil {
		return nil, err
	}
	applyHeaders(req, b.Key, body != nil)

	rec := httptest.NewRecorder()
	b.Handler.ServeHTTP(rec, req)
	return parseEnvelope(rec.Code, rec.Body.Bytes())
}

func encodeBody(body any) (io.Reader, error) {
	if body == nil {
		return nil, nil
	}
	encoded, err := json.Marshal(body)
	if err != nil {
		return nil, fmt.Errorf("could not encode the request: %w", err)
	}
	return bytes.NewReader(encoded), nil
}

func applyHeaders(req *http.Request, key string, hasBody bool) {
	if hasBody {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("Accept", "application/json")
	if key != "" {
		req.Header.Set("x-api-key", key)
	}
}

func parseEnvelope(status int, raw []byte) (*Envelope, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		if status >= 200 && status <= 299 {
			return &Envelope{Success: true}, nil
		}
		return nil, &APIError{Status: status}
	}

	// /api/health answers without the envelope (status/version/capabilities
	// at the top level), so a 2xx body with no success field is the data
	// itself. Treating it as a failed envelope made cms_status report
	// "the CMS answered HTTP 200" as an error on a healthy deployment.
	var probe map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &probe); err == nil {
		if _, enveloped := probe["success"]; !enveloped && status >= 200 && status <= 299 {
			return &Envelope{Success: true, Data: trimmed}, nil
		}
	}

	var env Envelope
	if err := json.Unmarshal(trimmed, &env); err != nil {
		// A non-JSON body is a proxy or platform error page, not an API answer.
		// Say so instead of leaking HTML at the agent.
		return nil, &APIError{
			Status:  status,
			Message: fmt.Sprintf("the CMS answered HTTP %d with a body that is not JSON", status),
		}
	}

	if status < 200 || status > 299 || !env.Success {
		msg := env.Error
		if msg == "" {
			msg = env.Message
		}
		return nil, &APIError{Status: status, Message: msg}
	}
	return &env, nil
}
