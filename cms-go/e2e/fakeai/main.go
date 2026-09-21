// Command fakeai is a test-only stand-in for the AI providers.
//
// It answers both shapes this codebase speaks, so the suite can prove which one
// the server actually used without a provider account or network access:
//
//	POST /chat/completions                     – OpenRouter (OpenAI-compatible)
//	POST /models/{model}:generateContent       – Gemini
//	GET  /models                               – OpenRouter's public catalogue
//	GET  /_debug/requests                      – what arrived, for assertions
//	POST /_debug/reset                         – forget recorded requests
//
// FAKE_AI_FAIL_WITH=<status> makes every generation request fail, so the
// error paths (a rejected key, a bad model) can be exercised too.
//
// FAKE_AI_DELAY_MS=<ms> makes a successful generation take that long, which is
// what a real provider does when it writes six hundred words. The suite uses it
// to prove the server keeps the connection alive while it waits.
//
//	PORT=9500 go run ./e2e/fakeai
//
// Never run this in production.
package main

import (
	"encoding/json"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

// answer is one canned reply. It carries a key for every AI feature in the
// project (SEO metadata, a draft, alt text, schema refinement) so a single
// stand-in serves them all, and each handler picks what it needs.
const answer = `{"metaTitle":"Drafted by the stand-in provider",` +
	`"metaDescription":"A description produced by the test provider, long enough to look real.",` +
	`"focusKeyword":"stand-in","schemaType":"Article","schemaJsonLd":{"@type":"Article"},` +
	`"recommendations":["Keep the title under 60 characters"],` +
	`"altText":"A described image from the stand-in provider","caption":"Stand-in caption",` +
	`"suggestedTags":["stand-in"],"seoAdvice":"Use descriptive alt text",` +
	`"content":"## Draft from the stand-in provider\n\nBody text.","excerpt":"An excerpt.",` +
	`"estimatedReadTime":3,"keyTakeaways":["One","Two"],` +
	`"collections":[{"slug":"from-provider","name":"From provider","fields":[]}],"ok":true}`

type request struct {
	Path   string `json:"path"`
	Auth   string `json:"authorization"`
	Model  string `json:"model"`
	Query  string `json:"query"`
	Prompt string `json:"prompt"`
	Shape  string `json:"shape"`  // "openrouter" or "gemini"
	Format string `json:"format"` // response_format.type, when the request asked for one
}

type server struct {
	mu          sync.Mutex
	requests    []request
	failWith    int
	failMessage string
	delay       time.Duration
}

func main() {
	srv := &server{}
	port := os.Getenv("PORT")
	if port == "" {
		port = "9500"
	}
	if code := os.Getenv("FAKE_AI_FAIL_WITH"); code != "" {
		n, err := strconv.Atoi(code)
		if err != nil {
			log.Fatalf("FAKE_AI_FAIL_WITH must be a status code, got %q", code)
		}
		srv.failWith = n
	}
	// Providers word their refusals differently, and some of those wordings are
	// themselves the bug (Alibaba's region-bound "Incorrect API key provided"
	// reads as a bad key). A suite can reproduce the exact body it needs.
	srv.failMessage = strings.TrimSpace(os.Getenv("FAKE_AI_FAIL_MESSAGE"))
	if srv.failMessage == "" {
		srv.failMessage = "rejected on purpose by the stand-in provider"
	}
	if raw := strings.TrimSpace(os.Getenv("FAKE_AI_DELAY_MS")); raw != "" {
		ms, err := strconv.Atoi(raw)
		if err != nil || ms < 0 {
			log.Fatalf("FAKE_AI_DELAY_MS must be milliseconds, got %q", raw)
		}
		srv.delay = time.Duration(ms) * time.Millisecond
		log.Printf("a generation takes %s", srv.delay)
	}
	addr := "127.0.0.1:" + port
	log.Printf("fake ai provider listening on http://%s", addr)
	if err := http.ListenAndServe(addr, srv); err != nil {
		log.Fatal(err)
	}
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	log.Printf("%s %s", r.Method, r.URL.Path)

	switch {
	case strings.HasSuffix(r.URL.Path, "/_debug/requests"):
		s.mu.Lock()
		out := make([]request, len(s.requests))
		copy(out, s.requests)
		s.mu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{"count": len(out), "requests": out})

	case strings.HasSuffix(r.URL.Path, "/_debug/reset"):
		s.mu.Lock()
		s.requests = nil
		s.mu.Unlock()
		w.WriteHeader(http.StatusOK)

	case r.Method == http.MethodGet && strings.HasSuffix(r.URL.Path, "/models"):
		// OpenRouter's catalogue is public and long; two entries are enough to
		// prove the picker follows the provider rather than a hardcoded list.
		writeJSON(w, http.StatusOK, map[string]any{"data": []map[string]any{
			{"id": "standin/alpha", "name": "Stand-in Alpha", "context_length": 128000},
			{"id": "standin/beta", "name": "Stand-in Beta", "context_length": 32000},
		}})

	case r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/chat/completions"):
		s.record(r, "openrouter")
		if s.failWith != 0 {
			writeJSON(w, s.failWith, map[string]any{"error": map[string]any{"message": s.failMessage}})
			return
		}
		s.pause()
		writeJSON(w, http.StatusOK, map[string]any{
			"model": "standin/alpha",
			"choices": []map[string]any{
				{"message": map[string]any{"role": "assistant", "content": answer}},
			},
		})

	case r.Method == http.MethodPost && strings.Contains(r.URL.Path, ":generateContent"):
		s.record(r, "gemini")
		if s.failWith != 0 {
			writeJSON(w, s.failWith, map[string]any{"error": map[string]any{"message": s.failMessage}})
			return
		}
		s.pause()
		writeJSON(w, http.StatusOK, map[string]any{
			"candidates": []map[string]any{
				{"content": map[string]any{"parts": []map[string]any{{"text": answer}}}},
			},
		})

	default:
		http.Error(w, `{"error":"not found"}`, http.StatusNotFound)
	}
}

// pause stands in for the time a provider spends writing an answer.
func (s *server) pause() {
	if s.delay > 0 {
		time.Sleep(s.delay)
	}
}

// record keeps the parts of a request that say which provider was used, with
// which credential, for which model, and about what.
func (s *server) record(r *http.Request, shape string) {
	raw, _ := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	var payload map[string]any
	_ = json.Unmarshal(raw, &payload)

	req := request{
		Path:  r.URL.Path,
		Auth:  r.Header.Get("Authorization"),
		Query: r.URL.RawQuery,
		Shape: shape,
	}
	if model, ok := payload["model"].(string); ok {
		req.Model = model
	}
	if format, ok := payload["response_format"].(map[string]any); ok {
		req.Format, _ = format["type"].(string)
	}
	switch {
	case payload["messages"] != nil:
		if msgs, ok := payload["messages"].([]any); ok && len(msgs) > 0 {
			if first, ok := msgs[0].(map[string]any); ok {
				req.Prompt, _ = first["content"].(string)
			}
		}
	case payload["contents"] != nil:
		if contents, ok := payload["contents"].([]any); ok && len(contents) > 0 {
			if first, ok := contents[0].(map[string]any); ok {
				if parts, ok := first["parts"].([]any); ok && len(parts) > 0 {
					if part, ok := parts[0].(map[string]any); ok {
						req.Prompt, _ = part["text"].(string)
					}
				}
			}
		}
	}
	// The Gemini model rides in the path, not the body.
	if req.Model == "" {
		if i := strings.Index(r.URL.Path, "/models/"); i >= 0 {
			rest := strings.TrimPrefix(r.URL.Path[i+len("/models/"):], "/")
			req.Model = strings.TrimSuffix(rest, ":generateContent")
		}
	}

	s.mu.Lock()
	s.requests = append(s.requests, req)
	s.mu.Unlock()
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
