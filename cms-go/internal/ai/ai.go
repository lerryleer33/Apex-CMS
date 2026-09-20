// Package ai talks to a text-generation provider. Two are wired today:
//
//	gemini      – Google's generateContent API
//	openrouter  – an OpenAI-compatible /chat/completions endpoint that fronts
//	              many models behind one key
//
// Both are asked for a JSON object, because every feature built on this package
// (SEO metadata, draft generation, alt text, schema refinement) expects one.
//
// The provider, the model and the key are chosen by the deployment: an operator
// can set them in the studio, where they are stored sealed (see internal/secret),
// or in the environment as a deploy-time default. Nothing here reads the
// database; callers resolve a Config and pass it in.
package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"slices"
	"strings"
	"time"

	"moderncms/internal/placeholder"
)

// Provider identifiers. ProviderNone is what an unconfigured deployment is;
// callers use it to fall through to their local, deterministic fallbacks.
const (
	ProviderGemini     = "gemini"
	ProviderOpenRouter = "openrouter"
	ProviderNone       = "none"
)

// Default API hosts. The *_API_BASE variables override them, which is how the
// end-to-end suite points this package at local stand-ins.
const (
	DefaultGeminiBase     = "https://generativelanguage.googleapis.com/v1beta"
	DefaultOpenRouterBase = "https://openrouter.ai/api/v1"
)

// Defaults used when an operator picks a provider without naming a model.
const (
	DefaultGeminiModel     = "gemini-2.0-flash"
	DefaultOpenRouterModel = "openai/gpt-4o-mini"
)

// maxErrorBody caps how much of a provider's error body is repeated back. It is
// enough to name the problem (a bad model, a spent key) and small enough that a
// proxy's HTML error page never becomes a log entry.
const maxErrorBody = 320

// ErrNotConfigured means no provider is usable: either none was chosen, or the
// chosen one has no key. Callers treat this as "use the fallback", not as a
// failure to report to the user.
var ErrNotConfigured = errors.New("ai: no provider is configured")

// Config is one resolved provider choice.
type Config struct {
	Provider string
	Model    string
	APIKey   string
}

// Provider describes a choice the studio can offer.
type Provider struct {
	ID            string   `json:"id"`
	Label         string   `json:"label"`
	DefaultModel  string   `json:"defaultModel"`
	KeyPrefix     string   `json:"keyPrefix"`
	KeyURL        string   `json:"keyUrl"`
	CuratedModels []string `json:"curatedModels"`
}

// Providers lists the selectable providers, in the order the studio shows them.
// CuratedModels are the suggestions used before (or instead of) a live list, so
// the model field is never an empty box with no hint.
func Providers() []Provider {
	return []Provider{
		{
			ID:           ProviderGemini,
			Label:        "Google Gemini",
			DefaultModel: DefaultGeminiModel,
			KeyPrefix:    "AIza",
			KeyURL:       "https://aistudio.google.com/apikey",
			CuratedModels: []string{
				DefaultGeminiModel,
				"gemini-2.5-flash",
				"gemini-2.5-pro",
				"gemini-1.5-flash",
			},
		},
		{
			ID:           ProviderOpenRouter,
			Label:        "OpenRouter",
			DefaultModel: DefaultOpenRouterModel,
			KeyPrefix:    "sk-or-",
			KeyURL:       "https://openrouter.ai/keys",
			CuratedModels: []string{
				DefaultOpenRouterModel,
				"anthropic/claude-3.5-sonnet",
				"google/gemini-2.0-flash-001",
				"meta-llama/llama-3.3-70b-instruct",
				"deepseek/deepseek-chat",
				"qwen/qwen-2.5-72b-instruct",
			},
		},
	}
}

// Lookup finds a provider by id.
func Lookup(id string) (Provider, bool) {
	id = strings.ToLower(strings.TrimSpace(id))
	for _, p := range Providers() {
		if p.ID == id {
			return p, true
		}
	}
	return Provider{}, false
}

// Normalize fills in the model for a named provider and trims everything, so a
// half-filled Config behaves like a whole one. An unknown provider id becomes
// ProviderNone: guessing would send someone's prompt (and money) somewhere they
// did not choose.
func Normalize(cfg Config) Config {
	cfg.Provider = strings.ToLower(strings.TrimSpace(cfg.Provider))
	cfg.Model = strings.TrimSpace(cfg.Model)
	cfg.APIKey = strings.TrimSpace(cfg.APIKey)

	if cfg.Provider == "" {
		cfg.Provider = ProviderNone
	}
	p, known := Lookup(cfg.Provider)
	if !known {
		return Config{Provider: ProviderNone}
	}
	if cfg.Model == "" {
		cfg.Model = p.DefaultModel
	}
	return cfg
}

// Ready reports whether this Config can actually send anything.
func (c Config) Ready() bool { return c.Provider != ProviderNone && c.APIKey != "" }

// FromEnv builds a Config from the deployment environment: the deploy-time
// default that the studio's stored setting overrides.
//
//	AI_PROVIDER         – "gemini" or "openrouter"
//	AI_MODEL            – model id; defaults per provider
//	GEMINI_API_KEY      – key for gemini
//	OPENROUTER_API_KEY  – key for openrouter
//
// A key without AI_PROVIDER means gemini, so the variable this project has
// always used keeps working on its own.
func FromEnv() Config {
	provider := strings.TrimSpace(os.Getenv("AI_PROVIDER"))
	geminiKey := envKey("GEMINI_API_KEY")
	openRouterKey := envKey("OPENROUTER_API_KEY")

	if provider == "" {
		switch {
		case openRouterKey != "":
			provider = ProviderOpenRouter
		case geminiKey != "":
			provider = ProviderGemini
		}
	}

	cfg := Normalize(Config{
		Provider: provider,
		Model:    os.Getenv("AI_MODEL"),
		APIKey:   keyFor(provider, geminiKey, openRouterKey),
	})
	if !cfg.Ready() {
		return Config{Provider: ProviderNone}
	}
	return cfg
}

// EnvKey returns the environment key for one provider, or "" when it has none.
// The settings screen uses it to offer a live model catalogue for a provider the
// deployment only configures through the environment.
func EnvKey(provider string) string {
	switch strings.ToLower(strings.TrimSpace(provider)) {
	case ProviderOpenRouter:
		return envKey("OPENROUTER_API_KEY")
	case ProviderGemini:
		return envKey("GEMINI_API_KEY")
	default:
		return ""
	}
}

// envKey reads a provider credential from the environment, treating a documented
// placeholder as absent.
//
// The deploy example ships GEMINI_API_KEY="MY_GEMINI_API_KEY" so the variable's
// shape is obvious. Left in place, it is not a missing key but a wrong one: the
// provider answers 401 and the studio reports "invalid API key", which sends the
// operator looking for a key problem that does not exist. Reporting "not
// configured" instead points at the real state.
func envKey(name string) string {
	v := strings.TrimSpace(os.Getenv(name))
	if placeholder.Is(v) {
		return ""
	}
	return v
}

func keyFor(provider, geminiKey, openRouterKey string) string {
	switch strings.ToLower(strings.TrimSpace(provider)) {
	case ProviderOpenRouter:
		return openRouterKey
	case ProviderGemini:
		return geminiKey
	default:
		return ""
	}
}

// Generate sends one prompt and returns the model's answer. Both providers are
// asked for a JSON object.
func Generate(ctx context.Context, cfg Config, prompt string) (string, error) {
	cfg = Normalize(cfg)
	if !cfg.Ready() {
		return "", ErrNotConfigured
	}
	switch cfg.Provider {
	case ProviderGemini:
		return generateGemini(ctx, cfg, prompt)
	case ProviderOpenRouter:
		return generateOpenRouter(ctx, cfg, prompt)
	default:
		return "", fmt.Errorf("ai: unsupported provider %q", cfg.Provider)
	}
}

func generateGemini(ctx context.Context, cfg Config, prompt string) (string, error) {
	body := map[string]any{
		"contents": []map[string]any{
			{"parts": []map[string]any{{"text": prompt}}},
		},
		"generationConfig": map[string]any{"responseMimeType": "application/json"},
	}
	url := strings.TrimRight(baseURL(ProviderGemini, "GEMINI_API_BASE", DefaultGeminiBase), "/") +
		"/models/" + cfg.Model + ":generateContent?key=" + cfg.APIKey

	raw, err := postJSON(ctx, ProviderGemini, url, nil, body)
	if err != nil {
		return "", err
	}
	var parsed struct {
		Candidates []struct {
			Content struct {
				Parts []struct {
					Text string `json:"text"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return "", fmt.Errorf("ai: %s returned an unreadable body: %w", ProviderGemini, err)
	}
	var out strings.Builder
	for _, candidate := range parsed.Candidates {
		for _, part := range candidate.Content.Parts {
			out.WriteString(part.Text)
		}
	}
	if strings.TrimSpace(out.String()) == "" {
		return "", fmt.Errorf("ai: %s returned no text (the model may have blocked the prompt)", ProviderGemini)
	}
	return out.String(), nil
}

func generateOpenRouter(ctx context.Context, cfg Config, prompt string) (string, error) {
	body := map[string]any{
		"model": cfg.Model,
		"messages": []map[string]any{
			{"role": "user", "content": prompt},
		},
		// OpenRouter passes this through to the model, so providers that support
		// structured output answer with a JSON object rather than prose wrapped
		// in a code fence.
		"response_format": map[string]any{"type": "json_object"},
		"temperature":     0.2,
	}
	url := strings.TrimRight(baseURL(ProviderOpenRouter, "OPENROUTER_API_BASE", DefaultOpenRouterBase), "/") + "/chat/completions"
	headers := map[string]string{
		"Authorization": "Bearer " + cfg.APIKey,
		// OpenRouter attributes traffic with these; they are informational and
		// identify the app rather than the user.
		"HTTP-Referer": "https://github.com/apex-cms",
		"X-Title":      "Apex CMS",
	}

	raw, err := postJSON(ctx, ProviderOpenRouter, url, headers, body)
	if err != nil {
		return "", err
	}
	var parsed struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return "", fmt.Errorf("ai: %s returned an unreadable body: %w", ProviderOpenRouter, err)
	}
	if len(parsed.Choices) == 0 || strings.TrimSpace(parsed.Choices[0].Message.Content) == "" {
		if parsed.Error != nil {
			return "", fmt.Errorf("ai: %s answered with an error: %s", ProviderOpenRouter, parsed.Error.Message)
		}
		return "", fmt.Errorf("ai: %s returned no text", ProviderOpenRouter)
	}
	return parsed.Choices[0].Message.Content, nil
}

// Model is one selectable model id, as reported by a provider or curated here.
type Model struct {
	ID            string `json:"id"`
	Name          string `json:"name,omitempty"`
	ContextLength int    `json:"contextLength,omitempty"`
}

// ListModels asks the provider what it offers. The second return value reports
// whether the answer is live; when the provider cannot be reached the curated
// suggestions come back instead, so the studio's model field still has options
// rather than an error. A live list needs the same key the generation calls use,
// except for OpenRouter, whose catalogue is public.
func ListModels(ctx context.Context, cfg Config) ([]Model, bool) {
	cfg = Normalize(cfg)
	if cfg.Provider == ProviderNone {
		return nil, false
	}

	var (
		models []Model
		err    error
	)
	switch cfg.Provider {
	case ProviderOpenRouter:
		models, err = listOpenRouterModels(ctx, cfg)
	case ProviderGemini:
		models, err = listGeminiModels(ctx, cfg)
	default:
		err = fmt.Errorf("ai: unsupported provider %q", cfg.Provider)
	}
	if err != nil || len(models) == 0 {
		return curatedModels(cfg.Provider), false
	}
	return models, true
}

func listOpenRouterModels(ctx context.Context, cfg Config) ([]Model, error) {
	url := strings.TrimRight(baseURL(ProviderOpenRouter, "OPENROUTER_API_BASE", DefaultOpenRouterBase), "/") + "/models"
	raw, err := getJSON(ctx, ProviderOpenRouter, url, map[string]string{"Authorization": "Bearer " + cfg.APIKey})
	if err != nil {
		return nil, err
	}
	var parsed struct {
		Data []struct {
			ID            string `json:"id"`
			Name          string `json:"name"`
			ContextLength int    `json:"context_length"`
		} `json:"data"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, err
	}
	out := make([]Model, 0, len(parsed.Data))
	for _, m := range parsed.Data {
		if m.ID != "" {
			out = append(out, Model{ID: m.ID, Name: m.Name, ContextLength: m.ContextLength})
		}
	}
	// The catalogue is long and unordered; a stable sort keeps the field usable.
	slices.SortFunc(out, func(a, b Model) int { return strings.Compare(a.ID, b.ID) })
	return out, nil
}

func listGeminiModels(ctx context.Context, cfg Config) ([]Model, error) {
	url := strings.TrimRight(baseURL(ProviderGemini, "GEMINI_API_BASE", DefaultGeminiBase), "/") + "/models?key=" + cfg.APIKey
	raw, err := getJSON(ctx, ProviderGemini, url, nil)
	if err != nil {
		return nil, err
	}
	var parsed struct {
		Models []struct {
			Name                       string   `json:"name"`
			DisplayName                string   `json:"displayName"`
			SupportedGenerationMethods []string `json:"supportedGenerationMethods"`
		} `json:"models"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, err
	}
	var out []Model
	for _, m := range parsed.Models {
		// The catalogue also lists embedding and token-counting models, which
		// cannot answer a prompt.
		if !slices.Contains(m.SupportedGenerationMethods, "generateContent") {
			continue
		}
		id := strings.TrimPrefix(m.Name, "models/")
		if id == "" {
			continue
		}
		out = append(out, Model{ID: id, Name: m.DisplayName})
	}
	return out, nil
}

func curatedModels(providerID string) []Model {
	p, ok := Lookup(providerID)
	if !ok {
		return nil
	}
	out := make([]Model, 0, len(p.CuratedModels))
	for _, id := range p.CuratedModels {
		out = append(out, Model{ID: id})
	}
	return out
}

func baseURL(provider, envKey, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(envKey)); v != "" {
		return v
	}
	return fallback
}

func postJSON(ctx context.Context, provider, url string, headers map[string]string, body any) ([]byte, error) {
	raw, err := json.Marshal(body)
	if err != nil {
		return nil, fmt.Errorf("ai: encode request: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("ai: build request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	return do(provider, req)
}

func getJSON(ctx context.Context, provider, url string, headers map[string]string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, fmt.Errorf("ai: build request: %w", err)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	return do(provider, req)
}

// do performs one request and normalizes failure into something an operator can
// act on: the provider's name, its status, and a short excerpt of its answer.
// The API key is never part of that message — the caller logs these.
func do(provider string, req *http.Request) ([]byte, error) {
	client := &http.Client{Timeout: 30 * time.Second}
	res, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("ai: %s request failed: %w", provider, err)
	}
	defer res.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("ai: reading %s response: %w", provider, err)
	}
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return nil, fmt.Errorf("ai: %s rejected the request (%d): %s",
			provider, res.StatusCode, excerpt(string(raw)))
	}
	return raw, nil
}

func excerpt(body string) string {
	body = strings.Join(strings.Fields(body), " ")
	if body == "" {
		return "<empty body>"
	}
	if len(body) > maxErrorBody {
		return body[:maxErrorBody] + "…"
	}
	return body
}
