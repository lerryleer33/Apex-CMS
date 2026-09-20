package ai

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func openRouterConfig(model string) Config {
	return Config{Provider: ProviderOpenRouter, Model: model, APIKey: "sk-or-v1-test-key"}
}

func geminiConfig() Config {
	return Config{Provider: ProviderGemini, Model: "gemini-2.0-flash", APIKey: "AIza-test-key"}
}

func TestNormalize_FillsTheModelAndRefusesToGuessTheUnknown(t *testing.T) {
	got := Normalize(Config{Provider: " OpenRouter "})
	if got.Provider != ProviderOpenRouter || got.Model != DefaultOpenRouterModel {
		t.Errorf("Normalize(openrouter) = %+v, want the OpenRouter default model", got)
	}
	if got := Normalize(Config{Provider: "gemini", Model: "gemini-2.5-pro"}); got.Model != "gemini-2.5-pro" {
		t.Errorf("an explicit model was overwritten: %+v", got)
	}
	// An unknown provider means "not configured": sending a prompt to a provider
	// nobody selected would spend that account's money.
	if got := Normalize(Config{Provider: "someone-elses-api", APIKey: "x"}); got.Provider != ProviderNone {
		t.Errorf("Normalize(unknown) = %+v, want ProviderNone", got)
	}
	if got := Normalize(Config{}); got.Provider != ProviderNone {
		t.Errorf("Normalize(empty) = %+v, want ProviderNone", got)
	}
	if (Config{Provider: ProviderOpenRouter}).Ready() {
		t.Error("a provider without a key reports Ready")
	}
}

// The OpenRouter request is the whole point of the feature: a wrong shape (no
// bearer token, no model, prose instead of JSON) would silently break every AI
// feature while looking like a provider problem.
func TestGenerateOpenRouter_SendsTheExpectedRequest(t *testing.T) {
	var seen struct {
		Auth     string
		Path     string
		Model    string
		Messages []map[string]any
		Format   map[string]any
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen.Auth = r.Header.Get("Authorization")
		seen.Path = r.URL.Path
		body, _ := io.ReadAll(r.Body)
		var payload struct {
			Model         string           `json:"model"`
			Messages      []map[string]any `json:"messages"`
			ResponseFmt   map[string]any   `json:"response_format"`
			StreamRequest bool             `json:"stream"`
		}
		_ = json.Unmarshal(body, &payload)
		seen.Model, seen.Messages, seen.Format = payload.Model, payload.Messages, payload.ResponseFmt
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"{\"metaTitle\":\"From OpenRouter\"}"}}]}`))
	}))
	defer srv.Close()
	t.Setenv("OPENROUTER_API_BASE", srv.URL)

	out, err := Generate(context.Background(), openRouterConfig("meta-llama/llama-3.3-70b-instruct"), "write me metadata")
	if err != nil {
		t.Fatalf("Generate: %v", err)
	}
	if !strings.Contains(out, "From OpenRouter") {
		t.Errorf("Generate returned %q, want the provider's content", out)
	}
	if seen.Auth != "Bearer sk-or-v1-test-key" {
		t.Errorf("Authorization = %q, want a bearer token", seen.Auth)
	}
	if seen.Path != "/chat/completions" {
		t.Errorf("path = %q, want /chat/completions", seen.Path)
	}
	if seen.Model != "meta-llama/llama-3.3-70b-instruct" {
		t.Errorf("model = %q — the configured model did not reach the provider", seen.Model)
	}
	if len(seen.Messages) != 1 || seen.Messages[0]["content"] != "write me metadata" {
		t.Errorf("messages = %+v, want the prompt as a single user message", seen.Messages)
	}
	if seen.Format["type"] != "json_object" {
		t.Errorf("response_format = %+v, want a JSON object request", seen.Format)
	}
}

func TestGenerateGemini_PutsTheKeyAndModelInTheURL(t *testing.T) {
	var seenPath, seenQuery, seenPrompt string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenPath, seenQuery = r.URL.Path, r.URL.RawQuery
		body, _ := io.ReadAll(r.Body)
		var payload struct {
			Contents []struct {
				Parts []struct {
					Text string `json:"text"`
				} `json:"parts"`
			} `json:"contents"`
		}
		_ = json.Unmarshal(body, &payload)
		if len(payload.Contents) > 0 && len(payload.Contents[0].Parts) > 0 {
			seenPrompt = payload.Contents[0].Parts[0].Text
		}
		_, _ = w.Write([]byte(`{"candidates":[{"content":{"parts":[{"text":"{\"ok\":true}"}]}}]}`))
	}))
	defer srv.Close()
	t.Setenv("GEMINI_API_BASE", srv.URL)

	out, err := Generate(context.Background(), geminiConfig(), "give me json")
	if err != nil {
		t.Fatalf("Generate: %v", err)
	}
	if !strings.Contains(out, `"ok"`) {
		t.Errorf("Generate returned %q", out)
	}
	if seenPath != "/models/gemini-2.0-flash:generateContent" {
		t.Errorf("path = %q — the configured model is not in the path", seenPath)
	}
	if !strings.Contains(seenQuery, "key=AIza-test-key") {
		t.Errorf("query = %q, want the API key", seenQuery)
	}
	if seenPrompt != "give me json" {
		t.Errorf("prompt = %q", seenPrompt)
	}
}

func TestGenerate_ReportsWhatTheProviderSaid(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"error":{"message":"No auth credentials found"}}`))
	}))
	defer srv.Close()
	t.Setenv("OPENROUTER_API_BASE", srv.URL)

	_, err := Generate(context.Background(), openRouterConfig(DefaultOpenRouterModel), "hi")
	if err == nil {
		t.Fatal("a 401 did not produce an error")
	}
	msg := err.Error()
	if !strings.Contains(msg, "openrouter") || !strings.Contains(msg, "401") || !strings.Contains(msg, "No auth credentials found") {
		t.Errorf("error = %q, want the provider, the status and its message", msg)
	}
	// Logs are where these land, and they are read by more people than a key.
	if strings.Contains(msg, "sk-or-v1-test-key") {
		t.Errorf("the error repeats the API key: %q", msg)
	}
}

func TestGenerate_EmptyAnswerIsAnErrorNotAnEmptyString(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":""}}]}`))
	}))
	defer srv.Close()
	t.Setenv("OPENROUTER_API_BASE", srv.URL)

	if _, err := Generate(context.Background(), openRouterConfig(DefaultOpenRouterModel), "hi"); err == nil {
		t.Error("an empty answer was treated as success; callers would store empty metadata")
	}
}

func TestGenerate_UnconfiguredIsItsOwnError(t *testing.T) {
	if _, err := Generate(context.Background(), Config{}, "hi"); !errors.Is(err, ErrNotConfigured) {
		t.Errorf("Generate with no config = %v, want ErrNotConfigured", err)
	}
	if _, err := Generate(context.Background(), Config{Provider: ProviderOpenRouter, APIKey: ""}, "hi"); !errors.Is(err, ErrNotConfigured) {
		t.Errorf("Generate with no key = %v, want ErrNotConfigured", err)
	}
}

func TestListModels_OpenRouterLiveCatalogue(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/models" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		if r.Header.Get("Authorization") == "" {
			t.Error("the live catalogue was requested without the key")
		}
		_, _ = w.Write([]byte(`{"data":[
			{"id":"z-ai/zeta","name":"Zeta","context_length":128000},
			{"id":"anthropic/claude-3.5-sonnet","name":"Claude 3.5 Sonnet","context_length":200000}
		]}`))
	}))
	defer srv.Close()
	t.Setenv("OPENROUTER_API_BASE", srv.URL)

	models, live := ListModels(context.Background(), openRouterConfig(DefaultOpenRouterModel))
	if !live {
		t.Fatal("a reachable catalogue reported itself as not live")
	}
	if len(models) != 2 {
		t.Fatalf("got %d models, want 2", len(models))
	}
	if models[0].ID != "anthropic/claude-3.5-sonnet" {
		t.Errorf("models are not sorted: first is %q", models[0].ID)
	}
	if models[1].ContextLength != 128000 {
		t.Errorf("context length was dropped: %+v", models[1])
	}
}

func TestListModels_FallsBackToCuratedWhenTheProviderIsDown(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer srv.Close()
	t.Setenv("OPENROUTER_API_BASE", srv.URL)

	models, live := ListModels(context.Background(), openRouterConfig(DefaultOpenRouterModel))
	if live {
		t.Error("an unreachable provider reported a live catalogue")
	}
	if len(models) == 0 {
		t.Fatal("no suggestions came back, so the studio's model field would be empty")
	}
	if models[0].ID != DefaultOpenRouterModel {
		t.Errorf("fallback list starts with %q, want the default model", models[0].ID)
	}
}

// Gemini's catalogue mixes generation models with embedding and token-counting
// ones, which cannot answer a prompt at all.
func TestListModels_GeminiKeepsOnlyGeneratingModels(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.Contains(r.URL.RawQuery, "key=AIza-test-key") {
			t.Error("the catalogue was requested without the key")
		}
		_, _ = w.Write([]byte(`{"models":[
			{"name":"models/gemini-2.0-flash","displayName":"Gemini 2.0 Flash","supportedGenerationMethods":["generateContent","countTokens"]},
			{"name":"models/text-embedding-004","displayName":"Embedding 004","supportedGenerationMethods":["embedContent"]},
			{"name":"models/gemini-2.0-flash-lite","displayName":"Gemini 2.0 Flash Lite","supportedGenerationMethods":["generateContent"]}
		]}`))
	}))
	defer srv.Close()
	t.Setenv("GEMINI_API_BASE", srv.URL)

	models, live := ListModels(context.Background(), geminiConfig())
	if !live {
		t.Fatal("a reachable catalogue reported itself as not live")
	}
	if len(models) != 2 {
		t.Fatalf("got %d models, want the 2 that can generate content: %+v", len(models), models)
	}
	for _, m := range models {
		if strings.Contains(m.ID, "embedding") {
			t.Errorf("an embedding model is offered as a choice: %q", m.ID)
		}
		if strings.HasPrefix(m.ID, "models/") {
			t.Errorf("model id keeps its prefix: %q", m.ID)
		}
	}
}

func TestFromEnv_ProviderComesFromWhicheverKeyIsSet(t *testing.T) {
	cases := []struct {
		name                     string
		provider, gem, or, model string
		wantProvider             string
		wantModel                string
	}{
		{"openrouter key alone", "", "", "sk-or-1", "", ProviderOpenRouter, DefaultOpenRouterModel},
		{"gemini key alone", "", "AIza-1", "", "", ProviderGemini, DefaultGeminiModel},
		{"explicit provider wins", ProviderOpenRouter, "AIza-1", "sk-or-1", "", ProviderOpenRouter, DefaultOpenRouterModel},
		{"model is honoured", ProviderGemini, "AIza-1", "", "gemini-2.5-pro", ProviderGemini, "gemini-2.5-pro"},
		{"nothing set", "", "", "", "", ProviderNone, ""},
		{"provider without its key", ProviderOpenRouter, "AIza-1", "", "", ProviderNone, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("AI_PROVIDER", tc.provider)
			t.Setenv("GEMINI_API_KEY", tc.gem)
			t.Setenv("OPENROUTER_API_KEY", tc.or)
			t.Setenv("AI_MODEL", tc.model)

			got := FromEnv()
			if got.Provider != tc.wantProvider {
				t.Errorf("provider = %q, want %q", got.Provider, tc.wantProvider)
			}
			if tc.wantModel != "" && got.Model != tc.wantModel {
				t.Errorf("model = %q, want %q", got.Model, tc.wantModel)
			}
			if tc.wantProvider != ProviderNone && got.APIKey == "" {
				t.Error("a configured provider has no key")
			}
		})
	}
}

// A documented placeholder is not a key. Left in the environment it produces a
// 401 from the provider, which the studio can only report as "invalid API key" —
// sending the operator to look for a key problem that does not exist. Reporting
// "not configured" points at the real state.
func TestFromEnv_TreatsDocumentedPlaceholderKeysAsAbsent(t *testing.T) {
	cases := []struct {
		name      string
		provider  string
		gem, or   string
		wantNone  bool
		wantModel string
	}{
		{"the deploy example's gemini key", ProviderGemini, "MY_GEMINI_API_KEY", "", true, ""},
		{"the deploy example's openrouter key", ProviderOpenRouter, "", "sk-or-v1-...", true, ""},
		// A key without AI_PROVIDER normally means gemini; a placeholder must not
		// be enough to select a provider on its own.
		{"placeholder alone does not pick a provider", "", "MY_GEMINI_API_KEY", "", true, ""},
		// ...but a real key next to a placeholder one still works.
		{"a real key beside a placeholder", "", "MY_GEMINI_API_KEY", "sk-or-real", false, ""},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("AI_PROVIDER", tc.provider)
			t.Setenv("GEMINI_API_KEY", tc.gem)
			t.Setenv("OPENROUTER_API_KEY", tc.or)
			t.Setenv("AI_MODEL", "")

			got := FromEnv()
			if tc.wantNone {
				if got.Provider != ProviderNone {
					t.Errorf("a placeholder key configured %q instead of nothing", got.Provider)
				}
				if got.APIKey != "" {
					t.Errorf("a placeholder key was carried through: %q", got.APIKey)
				}
				return
			}
			if got.Provider == ProviderNone || got.APIKey == "" {
				t.Fatalf("the real key was ignored: provider=%q key=%q", got.Provider, got.APIKey)
			}
		})
	}
}

// The settings screen asks for the environment key to offer a live model
// catalogue. A placeholder must not be offered as if it were a usable key — the
// catalogue request would fail with a confusing 401.
func TestEnvKey_RefusesPlaceholders(t *testing.T) {
	t.Setenv("GEMINI_API_KEY", "MY_GEMINI_API_KEY")
	t.Setenv("OPENROUTER_API_KEY", "sk-or-real")

	if got := EnvKey(ProviderGemini); got != "" {
		t.Errorf("EnvKey(gemini) = %q, want empty for a documented placeholder", got)
	}
	if got := EnvKey(ProviderOpenRouter); got != "sk-or-real" {
		t.Errorf("EnvKey(openrouter) = %q, want the real key", got)
	}
	if got := EnvKey(ProviderNone); got != "" {
		t.Errorf("EnvKey(none) = %q, want empty", got)
	}
}
