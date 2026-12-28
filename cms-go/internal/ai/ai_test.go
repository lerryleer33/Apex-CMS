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

// The /chat/completions request is the whole point of the feature: a wrong shape
// (no bearer token, no model, prose instead of JSON) would silently break every
// AI feature while looking like a provider problem.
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
	// The prompt travels as a single user message, with the JSON-object
	// requirement appended to it because this prompt never says "json" — both
	// providers reject that combination outright.
	if len(seen.Messages) != 1 {
		t.Fatalf("messages = %+v, want the prompt as a single user message", seen.Messages)
	}
	if sent, _ := seen.Messages[0]["content"].(string); !strings.HasPrefix(sent, "write me metadata") {
		t.Errorf("message = %q, want the prompt first", sent)
	} else if !strings.Contains(strings.ToLower(sent), "json") {
		t.Errorf("message = %q, want the JSON requirement added", sent)
	}
	if seen.Format["type"] != "json_object" {
		t.Errorf("response_format = %+v, want a JSON object request", seen.Format)
	}
}

func TestGenerateGemini_PutsTheModelInThePathAndKeyInAHeader(t *testing.T) {
	var seenPath, seenQuery, seenPrompt, seenKey string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenPath, seenQuery, seenKey = r.URL.Path, r.URL.RawQuery, r.Header.Get("x-goog-api-key")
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
	if seenKey != "AIza-test-key" {
		t.Errorf("x-goog-api-key = %q, want the API key in the header", seenKey)
	}
	// The key must never ride in the URL: transport errors wrap the whole
	// URL and those errors are logged and shown to editors.
	if strings.Contains(seenQuery, "AIza-test-key") {
		t.Errorf("query = %q, the API key leaked into the URL", seenQuery)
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
		if r.Header.Get("x-goog-api-key") != "AIza-test-key" {
			t.Error("the catalogue was requested without the key header")
		}
		if strings.Contains(r.URL.RawQuery, "AIza-test-key") {
			t.Error("the API key leaked into the catalogue URL")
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
			// Hermetic: an ambient Alibaba key would otherwise decide a case that
			// says "nothing set".
			t.Setenv("QWEN_API_KEY", "")
			t.Setenv("DASHSCOPE_API_KEY", "")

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
			t.Setenv("QWEN_API_KEY", "")
			t.Setenv("DASHSCOPE_API_KEY", "")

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
	t.Setenv("QWEN_API_KEY", "")
	t.Setenv("DASHSCOPE_API_KEY", "")

	if got := EnvKey(ProviderGemini); got != "" {
		t.Errorf("EnvKey(gemini) = %q, want empty for a documented placeholder", got)
	}
	if got := EnvKey(ProviderOpenRouter); got != "sk-or-real" {
		t.Errorf("EnvKey(openrouter) = %q, want the real key", got)
	}
	if got := EnvKey(ProviderNone); got != "" {
		t.Errorf("EnvKey(none) = %q, want empty", got)
	}
	t.Setenv("QWEN_API_KEY", "sk-qwen-real")
	t.Setenv("DASHSCOPE_API_KEY", "sk-dashscope-other")
	if got := EnvKey(ProviderQwen); got != "sk-qwen-real" {
		t.Errorf("EnvKey(qwen) = %q, want QWEN_API_KEY to win", got)
	}
}

func qwenConfig() Config {
	return Config{Provider: ProviderQwen, Model: "qwen-plus", APIKey: "sk-dashscope-test"}
}

// Alibaba's endpoint is deliberately the same shape as OpenRouter's, so what
// reaches it is asserted the same way. The JSON-object mode matters most: Model
// Studio rejects the request outright when the messages never say "json", so a
// prompt that forgot the word would fail on this provider and work on others.
func TestGenerateQwen_SpeaksTheOpenAICompatibleShape(t *testing.T) {
	var seen struct {
		Path, Auth, Model, Prompt string
		Format                    map[string]any
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen.Path = r.URL.Path
		seen.Auth = r.Header.Get("Authorization")
		body, _ := io.ReadAll(r.Body)
		var payload struct {
			Model       string           `json:"model"`
			Messages    []map[string]any `json:"messages"`
			ResponseFmt map[string]any   `json:"response_format"`
		}
		_ = json.Unmarshal(body, &payload)
		seen.Model, seen.Format = payload.Model, payload.ResponseFmt
		if len(payload.Messages) > 0 {
			seen.Prompt, _ = payload.Messages[0]["content"].(string)
		}
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"{\"metaTitle\":\"From Qwen\"}"}}]}`))
	}))
	defer srv.Close()
	t.Setenv("QWEN_API_BASE", srv.URL)

	out, err := Generate(context.Background(), qwenConfig(), "Summarise this page for me")
	if err != nil {
		t.Fatalf("Generate: %v", err)
	}
	if !strings.Contains(out, "From Qwen") {
		t.Errorf("Generate returned %q, want the provider's content", out)
	}
	if seen.Path != "/chat/completions" {
		t.Errorf("path = %q, want /chat/completions", seen.Path)
	}
	if seen.Auth != "Bearer sk-dashscope-test" {
		t.Errorf("Authorization = %q, want a bearer token", seen.Auth)
	}
	if seen.Model != "qwen-plus" {
		t.Errorf("model = %q — the configured model did not reach the provider", seen.Model)
	}
	if seen.Format["type"] != "json_object" {
		t.Errorf("response_format = %+v, want a JSON object request", seen.Format)
	}
	if !strings.Contains(strings.ToLower(seen.Prompt), "json") {
		t.Errorf("prompt = %q — Model Studio rejects JSON-object mode without that word", seen.Prompt)
	}
}

// A valid key paired with the wrong region's endpoint answers 401 "Incorrect API
// key provided", which reads as a bad key. It is not, and the fix is a different
// endpoint — so the message has to say so.
func TestGenerateQwen_ExplainsTheRegionBoundKey(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"error":{"message":"Incorrect API key provided","code":"invalid_api_key"}}`))
	}))
	defer srv.Close()
	t.Setenv("QWEN_API_BASE", srv.URL)

	_, err := Generate(context.Background(), qwenConfig(), "give me json")
	if err == nil {
		t.Fatal("a 401 was reported as success")
	}
	if !strings.Contains(err.Error(), "region") {
		t.Errorf("error = %q, want it to mention the region binding", err)
	}

	// The same 401 from a provider where that explanation does not apply must
	// not grow a misleading hint.
	srv2 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"error":{"message":"Incorrect API key provided"}}`))
	}))
	defer srv2.Close()
	t.Setenv("OPENROUTER_API_BASE", srv2.URL)
	_, orErr := Generate(context.Background(), openRouterConfig("standin/alpha"), "give me json")
	if orErr == nil {
		t.Fatal("a 401 from openrouter was reported as success")
	}
	if strings.Contains(orErr.Error(), "region") {
		t.Errorf("openrouter error = %q, want no Alibaba region hint on another provider", orErr)
	}
	if !strings.Contains(orErr.Error(), "openrouter") {
		t.Errorf("openrouter error = %q, want it to name the provider that failed", orErr)
	}
}

func TestResolvedBase_StudioThenEnvironmentThenProviderDefault(t *testing.T) {
	p, ok := Lookup(ProviderQwen)
	if !ok {
		t.Fatal("the qwen provider is not registered")
	}

	t.Setenv("QWEN_API_BASE", "")
	if got := ResolvedBase(Config{}, p); got != DefaultQwenBase {
		t.Errorf("ResolvedBase(nothing set) = %q, want the provider default %q", got, DefaultQwenBase)
	}

	t.Setenv("QWEN_API_BASE", "https://env.example/compatible-mode/v1")
	if got := ResolvedBase(Config{}, p); got != "https://env.example/compatible-mode/v1" {
		t.Errorf("ResolvedBase(env only) = %q, want the environment's endpoint", got)
	}

	// What the operator chose in the studio outranks the deployment default, the
	// same way their key does.
	studio := Config{Base: "https://studio.example/v1/"}
	if got := ResolvedBase(studio, p); got != "https://studio.example/v1/" {
		t.Errorf("ResolvedBase(studio) = %q, want the stored endpoint", got)
	}
	if got := endpoint(studio, ProviderQwen); got != "https://studio.example/v1" {
		t.Errorf("endpoint() = %q, want the trailing slash trimmed", got)
	}

	// A base saved for one provider is not reused for another, and an unknown id
	// resolves to nothing rather than to some other provider's host.
	if got := endpoint(studio, "not-a-provider"); got != "" {
		t.Errorf("endpoint(unknown) = %q, want empty", got)
	}
}

// Every provider the studio offers must come with the endpoint it will use, and
// one that needs a regional choice must say so.
func TestProviders_DescribeTheirEndpoint(t *testing.T) {
	for _, p := range Providers() {
		if p.DefaultBase == "" {
			t.Errorf("provider %q has no default endpoint, so the studio cannot prefill anything", p.ID)
		}
		if !strings.HasPrefix(p.DefaultBase, "https://") {
			t.Errorf("provider %q endpoint %q is not https", p.ID, p.DefaultBase)
		}
	}
	q, ok := Lookup(ProviderQwen)
	if !ok {
		t.Fatal("the qwen provider is not registered")
	}
	if q.DefaultBase != DefaultQwenBase {
		t.Errorf("qwen base = %q, want %q", q.DefaultBase, DefaultQwenBase)
	}
	if !strings.Contains(q.BaseNote, "region") {
		t.Errorf("qwen baseNote = %q, want the region binding explained", q.BaseNote)
	}
	if q.DefaultModel == "" || len(q.CuratedModels) == 0 {
		t.Error("qwen offers no model suggestions, so the field starts empty")
	}
}

func TestEnsureJSONKeyword(t *testing.T) {
	plain := ensureJSONKeyword("Write a draft about rice farming")
	if !strings.Contains(strings.ToLower(plain), "json") {
		t.Errorf("a prompt without the word was sent as-is: %q", plain)
	}
	if !strings.HasPrefix(plain, "Write a draft about rice farming") {
		t.Errorf("the original prompt was rewritten: %q", plain)
	}
	for _, already := range []string{"return JSON only", "Answer with a json object", "JSON-LD please"} {
		if got := ensureJSONKeyword(already); got != already {
			t.Errorf("ensureJSONKeyword(%q) = %q, want it untouched", already, got)
		}
	}
}

// The endpoint is called by this server, not a browser, so what may be stored is
// narrower than what a URL parser accepts.
func TestValidateBase(t *testing.T) {
	cases := []struct {
		name    string
		value   string
		wantErr bool
	}{
		{"empty means the provider default", "", false},
		{"whitespace is empty too", "   ", false},
		{"a real endpoint", "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", false},
		{"a local stand-in for tests", "http://127.0.0.1:9500", false},
		{"a scheme with no host", "https://", true},
		{"a bare path", "/v1/chat/completions", true},
		{"a filesystem path", "file:///etc/passwd", true},
		{"credentials in the URL", "https://user:pass@example.com/v1", true},
		{"not a URL at all", "dashscope-intl.aliyuncs.com", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateBase(tc.value)
			if tc.wantErr && err == nil {
				t.Errorf("ValidateBase(%q) accepted an endpoint it should refuse", tc.value)
			}
			if !tc.wantErr && err != nil {
				t.Errorf("ValidateBase(%q) = %v, want it accepted", tc.value, err)
			}
		})
	}
}

// Alibaba's own documentation names the variable DASHSCOPE_API_KEY while this
// project names it after the provider. Honouring only one would make the other
// look like a key that did nothing.
func TestFromEnv_QwenKeyUnderEitherName(t *testing.T) {
	base := func() {
		t.Setenv("AI_PROVIDER", ProviderQwen)
		t.Setenv("AI_MODEL", "")
		t.Setenv("AI_PROVIDER", ProviderQwen)
		t.Setenv("GEMINI_API_KEY", "")
		t.Setenv("OPENROUTER_API_KEY", "")
	}

	t.Run("the project's own name", func(t *testing.T) {
		base()
		t.Setenv("QWEN_API_KEY", "sk-qwen-real")
		t.Setenv("DASHSCOPE_API_KEY", "")
		if got := FromEnv(); got.Provider != ProviderQwen || got.APIKey != "sk-qwen-real" {
			t.Errorf("FromEnv() = %+v, want the qwen key", got)
		}
	})

	t.Run("Alibaba's name", func(t *testing.T) {
		base()
		t.Setenv("QWEN_API_KEY", "")
		t.Setenv("DASHSCOPE_API_KEY", "sk-dashscope-real")
		if got := FromEnv(); got.Provider != ProviderQwen || got.APIKey != "sk-dashscope-real" {
			t.Errorf("FromEnv() = %+v, want the dashscope key", got)
		}
	})

	t.Run("the deploy example's placeholder is not a key", func(t *testing.T) {
		base()
		t.Setenv("QWEN_API_KEY", "sk-your-dashscope-key")
		t.Setenv("DASHSCOPE_API_KEY", "")
		if got := FromEnv(); got.Provider != ProviderNone {
			t.Errorf("a documented placeholder configured %q", got.Provider)
		}
	})

	t.Run("a key alone picks the provider", func(t *testing.T) {
		base()
		t.Setenv("AI_PROVIDER", "")
		t.Setenv("QWEN_API_KEY", "sk-qwen-real")
		t.Setenv("DASHSCOPE_API_KEY", "")
		if got := FromEnv(); got.Provider != ProviderQwen {
			t.Errorf("FromEnv() = %+v, want qwen from its key alone", got)
		}
	})

	t.Run("the endpoint travels with the key", func(t *testing.T) {
		base()
		t.Setenv("QWEN_API_KEY", "sk-qwen-real")
		t.Setenv("QWEN_API_BASE", "https://dashscope.aliyuncs.com/compatible-mode/v1")
		if got := FromEnv(); got.Base != "https://dashscope.aliyuncs.com/compatible-mode/v1" {
			t.Errorf("FromEnv().Base = %q, want the QWEN_API_BASE value", got.Base)
		}
	})

	t.Run("the studio's endpoint survives Normalize", func(t *testing.T) {
		t.Setenv("QWEN_API_BASE", "")
		got := Normalize(Config{Provider: " qwen ", Base: " https://studio.example/v1 "})
		if got.Base != "https://studio.example/v1" {
			t.Errorf("Normalize() = %+v, want the trimmed base", got)
		}
		if got.Model != DefaultQwenModel {
			t.Errorf("model = %q, want the qwen default", got.Model)
		}
	})
}

func TestCleanJSON(t *testing.T) {
	cases := []struct {
		name     string
		input    string
		expected string
	}{
		{
			name:     "clean json unchanged",
			input:    `{"key": "value"}`,
			expected: `{"key": "value"}`,
		},
		{
			name:     "markdown code fence with json tag",
			input:    "```json\n{\"key\": \"value\"}\n```",
			expected: `{"key": "value"}`,
		},
		{
			name:     "markdown code fence without tag",
			input:    "```\n{\"key\": \"value\"}\n```",
			expected: `{"key": "value"}`,
		},
		{
			name:     "prefixed with conversational text and code fence",
			input:    "Here is the requested output:\n```json\n{\"key\": \"value\"}\n```\nHope that helps!",
			expected: `{"key": "value"}`,
		},
		{
			name:     "json array response",
			input:    "```json\n[\"one\", \"two\"]\n```",
			expected: `["one", "two"]`,
		},
		{
			name:     "nested markdown content inside json",
			input:    "```json\n{\"content\": \"## Heading\\n- Item 1\\n- Item 2\"}\n```",
			expected: `{"content": "## Heading\n- Item 1\n- Item 2"}`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := CleanJSON(tc.input)
			if got != tc.expected {
				t.Errorf("CleanJSON() = %q, want %q", got, tc.expected)
			}
		})
	}
}

// Workers AI speaks the same chat-completions shape, with two differences that
// matter: the endpoint is account-scoped, and JSON mode is not sent because
// model support for it varies.
func TestGenerateCloudflare_AccountScopedWithoutJSONMode(t *testing.T) {
	var seen struct {
		Auth      string
		Path      string
		Model     string
		Format    map[string]any
		MaxTokens int
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen.Auth = r.Header.Get("Authorization")
		seen.Path = r.URL.Path
		body, _ := io.ReadAll(r.Body)
		var payload struct {
			Model       string         `json:"model"`
			ResponseFmt map[string]any `json:"response_format"`
			MaxTokens   int            `json:"max_tokens"`
		}
		_ = json.Unmarshal(body, &payload)
		seen.Model, seen.Format, seen.MaxTokens = payload.Model, payload.ResponseFmt, payload.MaxTokens
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"{\"metaTitle\":\"From Cloudflare\"}"}}]}`))
	}))
	defer srv.Close()

	cfg := Config{Provider: ProviderCloudflare, APIKey: "cf-token", Base: srv.URL + "/client/v4/accounts/abc123/ai/v1"}
	out, err := Generate(context.Background(), cfg, "write me metadata as JSON")
	if err != nil {
		t.Fatalf("Generate: %v", err)
	}
	if !strings.Contains(out, "From Cloudflare") {
		t.Errorf("Generate returned %q, want the provider's content", out)
	}
	if seen.Auth != "Bearer cf-token" {
		t.Errorf("Authorization = %q, want a bearer token", seen.Auth)
	}
	if seen.Path != "/client/v4/accounts/abc123/ai/v1/chat/completions" {
		t.Errorf("path = %q, want the account-scoped chat completions path", seen.Path)
	}
	if seen.Model != DefaultCloudflareModel {
		t.Errorf("model = %q, want the Cloudflare default", seen.Model)
	}
	if seen.Format != nil {
		t.Errorf("response_format = %v, want none for Workers AI", seen.Format)
	}
	// Reasoning models spend Workers AI's small default cap thinking and
	// return empty content for real drafts; the request must ask for room.
	if seen.MaxTokens < 2048 {
		t.Errorf("max_tokens = %d, want room for a full JSON draft", seen.MaxTokens)
	}

	// The untouched template base must fail with instructions, not a request
	// to a literal {account_id} URL.
	_, err = Generate(context.Background(), Config{Provider: ProviderCloudflare, APIKey: "cf-token"}, "JSON please")
	if err == nil || !strings.Contains(err.Error(), "{account_id}") {
		t.Errorf("template base error = %v, want an account id instruction", err)
	}
}

func TestFromEnv_CloudflareTokenAndAccountBuildTheBase(t *testing.T) {
	t.Setenv("AI_PROVIDER", "")
	t.Setenv("OPENROUTER_API_KEY", "")
	t.Setenv("GEMINI_API_KEY", "")
	t.Setenv("QWEN_API_KEY", "")
	t.Setenv("DASHSCOPE_API_KEY", "")
	t.Setenv("CLOUDFLARE_API_TOKEN", "cf-token")
	t.Setenv("CLOUDFLARE_ACCOUNT_ID", "abc123")
	t.Setenv("CLOUDFLARE_API_BASE", "")

	cfg := FromEnv()
	if cfg.Provider != ProviderCloudflare || !cfg.Ready() {
		t.Fatalf("FromEnv = %+v, want a ready Cloudflare config", cfg)
	}
	if !strings.Contains(cfg.Base, "/accounts/abc123/ai/v1") {
		t.Errorf("base = %q, want the account-scoped Workers AI endpoint", cfg.Base)
	}
}
