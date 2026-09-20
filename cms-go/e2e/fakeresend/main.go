// Command fakeresend is a test-only stand-in for the Resend API.
//
// It exists so the email path of password recovery can be exercised end to end
// (real HTTP, real request body) without a Resend account or network access. It
// accepts POST /emails the way Resend does, records what arrived, and exposes
// /_debug/messages for the shell suite to assert on — including a deliberately
// failing mode so the log fallback can be tested too.
//
//	PORT=9200 go run ./e2e/fakeresend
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
)

type message struct {
	Authorization string         `json:"authorization"`
	From          string         `json:"from"`
	To            []string       `json:"to"`
	Subject       string         `json:"subject"`
	Text          string         `json:"text"`
	HTML          string         `json:"html"`
	Raw           map[string]any `json:"raw"`
}

type server struct {
	mu       sync.Mutex
	messages []message
	failWith int // when non-zero, every send is rejected with this status
}

func main() {
	srv := &server{}
	port := os.Getenv("PORT")
	if port == "" {
		port = "9200"
	}
	if code := os.Getenv("FAKE_RESEND_FAIL_WITH"); code != "" {
		n, err := strconv.Atoi(code)
		if err != nil {
			log.Fatalf("FAKE_RESEND_FAIL_WITH must be a status code, got %q", code)
		}
		srv.failWith = n
	}
	addr := "127.0.0.1:" + port
	log.Printf("fake resend listening on http://%s", addr)
	if err := http.ListenAndServe(addr, srv); err != nil {
		log.Fatal(err)
	}
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	log.Printf("%s %s", r.Method, r.URL.Path)

	switch strings.TrimPrefix(r.URL.Path, "/") {
	case "_debug/messages":
		s.mu.Lock()
		out := make([]message, len(s.messages))
		copy(out, s.messages)
		s.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"count": len(out), "messages": out})

	case "_debug/reset":
		s.mu.Lock()
		s.messages = nil
		s.mu.Unlock()
		w.WriteHeader(http.StatusOK)

	case "emails":
		if r.Method != http.MethodPost {
			http.Error(w, `{"message":"method not allowed"}`, http.StatusMethodNotAllowed)
			return
		}
		raw, _ := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		var payload map[string]any
		_ = json.Unmarshal(raw, &payload)
		to := []string{}
		switch v := payload["to"].(type) {
		case string:
			to = []string{v}
		case []any:
			for _, item := range v {
				if str, ok := item.(string); ok {
					to = append(to, str)
				}
			}
		}
		msg := message{
			Authorization: r.Header.Get("Authorization"),
			From:          stringField(payload, "from"),
			To:            to,
			Subject:       stringField(payload, "subject"),
			Text:          stringField(payload, "text"),
			HTML:          stringField(payload, "html"),
			Raw:           payload,
		}

		s.mu.Lock()
		fail := s.failWith
		if fail == 0 {
			s.messages = append(s.messages, msg)
		}
		s.mu.Unlock()

		if fail != 0 {
			// Resend answers with a JSON body naming the problem.
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(fail)
			_, _ = w.Write([]byte(`{"message":"fake resend: rejected on purpose"}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"id":"fake-` + strconv.Itoa(len(to)) + `"}`))

	default:
		http.Error(w, `{"message":"not found"}`, http.StatusNotFound)
	}
}

func stringField(payload map[string]any, key string) string {
	if v, ok := payload[key].(string); ok {
		return v
	}
	return ""
}
