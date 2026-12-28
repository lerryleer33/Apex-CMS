// Package ai talks to a text-generation provider. Four are wired today:
//
//	gemini      – Google's generateContent API
//	openrouter  – an OpenAI-compatible /chat/completions endpoint that fronts
//	              many models behind one key
//	qwen        – Alibaba Model Studio, whose OpenAI-compatible endpoint serves
//	              the Qwen family
//	cloudflare  – Cloudflare Workers AI, OpenAI-compatible, account-scoped
//
// The two that speak /chat/completions also share its JSON-object requirement:
// the request is rejected unless the messages mention JSON, so prompts are
// checked for that word before they are sent (see ensureJSONKeyword).
//
// All of them are asked for a JSON object, because every feature built on this package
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
	"net"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"moderncms/internal/placeholder"
)

// Provider identifiers. ProviderNone is what an unconfigured deployment is;
// callers use it to fall through to their local, deterministic fallbacks.
const (
	ProviderGemini     = "gemini"
	ProviderOpenRouter = "openrouter"
	ProviderQwen       = "qwen"
	ProviderCloudflare = "cloudflare"
	ProviderNone       = "none"
)

// Default API hosts. The *_API_BASE variables override them, which is how the
// end-to-end suite points this package at local stand-ins.
const (
	DefaultGeminiBase     = "https://generativelanguage.googleapis.com/v1beta"
	DefaultOpenRouterBase = "https://openrouter.ai/api/v1"
	// DefaultQwenBase is Model Studio's Singapore endpoint. Alibaba also runs
	// Beijing (dashscope.aliyuncs.com), Virginia, Tokyo and Hong Kong, and has
	// begun issuing per-workspace hostnames — which is why the studio offers a
	// base URL field: an API key only works against the region it was created
	// in, so the endpoint is part of the credential, not a preference.
	DefaultQwenBase = "https://dashscope-intl.aliyuncs.com/compatible-mode/v1"
	// DefaultQwenBaseChina is named in the studio's note so an operator whose key
	// came from the Beijing console has the alternative to hand.
	DefaultQwenBaseChina = "https://dashscope.aliyuncs.com/compatible-mode/v1"
	// DefaultCloudflareBase is Workers AI's OpenAI-compatible endpoint. It is
	// account-scoped, so {account_id} must be replaced with the operator's
	// Cloudflare account id — in the studio's base URL field, or through
	// CLOUDFLARE_ACCOUNT_ID in the environment.
	DefaultCloudflareBase = "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1"
)

// Defaults used when an operator picks a provider without naming a model.
const (
	DefaultGeminiModel     = "gemini-2.0-flash"
	DefaultOpenRouterModel = "openai/gpt-4o-mini"
	DefaultQwenModel       = "qwen-plus"
	DefaultCloudflareModel = "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
)

// maxErrorBody caps how much of a provider's error body is repeated back. It is
// enough to name the problem (a bad model, a spent key) and small enough that a
// proxy's HTML error page never becomes a log entry.
const maxErrorBody = 320

// Request budgets. A probe and a generation are not the same request, and giving
// them one shared number was a real defect: nothing is streamed here, so a
// provider sends no headers at all until the whole answer is ready, and a
// 500-800 word brief costs a real model about half a minute.
//
// With a single 30-second budget, a healthy provider was declared broken at the
// exact moment it finished — on the deployment that reported this, the model
// answered in 30.0s, the HTTP client gave up at 30s, and the editor was shown
// local fallback text labelled as an AI answer. probeTimeout stays short so a
// dead endpoint is still reported quickly; generateTimeout is five times that
// observed cost and still inside the idle timeout a reverse proxy in front of
// this server normally applies.
//
// Variables rather than constants so tests can shrink them and prove the two
// budgets are kept apart.
var (
	probeTimeout    = 30 * time.Second
	generateTimeout = 150 * time.Second
)

// generateBudget is the budget for one generation request: the packaged default,
// raised by AI_TIMEOUT_SECONDS for a provider that is slower than that.
//
// Raising is the only direction that counts. A value below the default is
// ignored, because this timeout is a safety bound rather than a preference, and
// an unset or malformed variable has to leave it in place rather than remove it.
func generateBudget() time.Duration {
	secs, err := strconv.Atoi(strings.TrimSpace(os.Getenv("AI_TIMEOUT_SECONDS")))
	if err != nil || secs <= 0 {
		return generateTimeout
	}
	if requested := time.Duration(secs) * time.Second; requested > generateTimeout {
		return requested
	}
	return generateTimeout
}

// ErrNotConfigured means no provider is usable: either none was chosen, or the
// chosen one has no key. Callers treat this as "use the fallback", not as a
// failure to report to the user.
var ErrNotConfigured = errors.New("ai: no provider is configured")

// Config is one resolved provider choice.
type Config struct {
	Provider string
	Model    string
	APIKey   string
	// Base overrides the provider's endpoint. Empty means "use the environment,
	// then the provider default" — see resolveBase.
	Base string
}

// Provider describes a choice the studio can offer.
type Provider struct {
	ID            string   `json:"id"`
	Label         string   `json:"label"`
	DefaultModel  string   `json:"defaultModel"`
	KeyPrefix     string   `json:"keyPrefix"`
	KeyURL        string   `json:"keyUrl"`
	DefaultBase   string   `json:"defaultBase"`
	BaseNote      string   `json:"baseNote,omitempty"`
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
			DefaultBase:  DefaultGeminiBase,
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
			DefaultBase:  DefaultOpenRouterBase,
			CuratedModels: []string{
				DefaultOpenRouterModel,
				"anthropic/claude-3.5-sonnet",
				"google/gemini-2.0-flash-001",
				"meta-llama/llama-3.3-70b-instruct",
				"deepseek/deepseek-chat",
				"qwen/qwen-2.5-72b-instruct",
			},
		},
		{
			ID:           ProviderQwen,
			Label:        "Alibaba Qwen (Model Studio)",
			DefaultModel: DefaultQwenModel,
			KeyPrefix:    "sk-",
			KeyURL:       "https://modelstudio.console.alibabacloud.com/",
			DefaultBase:  DefaultQwenBase,
			BaseNote: "Keys are bound to the region that created them. Outside Singapore, " +
				"replace this with that region's endpoint (Beijing: " + DefaultQwenBaseChina + "), " +
				"or the per-workspace hostname Model Studio now issues.",
			CuratedModels: []string{
				DefaultQwenModel,
				"qwen3.8-flash",
				"qwen3.8-max-0902",
				"qwen3.8-27b",
				"qwen3.7-flash",
				"deepseek-v4.1-flash",
				"qwen-turbo",
				"qwen-max",
				"qwen-long",
			},
		},
		{
			ID:           ProviderCloudflare,
			Label:        "Cloudflare Workers AI",
			DefaultModel: DefaultCloudflareModel,
			KeyURL:       "https://dash.cloudflare.com/profile/api-tokens",
			DefaultBase:  DefaultCloudflareBase,
			BaseNote: "Workers AI is account-scoped: replace {account_id} in the base URL " +
				"with your Cloudflare account id (dashboard → Workers & Pages), and use an " +
				"API token with Workers AI permission as the key.",
			CuratedModels: []string{
				DefaultCloudflareModel,
				"@cf/meta/llama-3.1-8b-instruct",
				"@cf/openai/gpt-oss-120b",
				"@cf/openai/gpt-oss-20b",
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
	cfg.Base = strings.TrimSpace(cfg.Base)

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
//	AI_PROVIDER         – "gemini", "openrouter", "qwen" or "cloudflare"
//	AI_MODEL            – model id; defaults per provider
//	GEMINI_API_KEY      – key for gemini
//	OPENROUTER_API_KEY  – key for openrouter
//	QWEN_API_KEY        – key for qwen (DASHSCOPE_API_KEY is accepted too)
//	CLOUDFLARE_API_TOKEN – Workers AI token (CLOUDFLARE_API_KEY accepted too)
//	CLOUDFLARE_ACCOUNT_ID – builds the account-scoped Workers AI base URL
//	<PROVIDER>_API_BASE – endpoint override, e.g. QWEN_API_BASE for a region
//
// A key without AI_PROVIDER names the provider, so each variable keeps working
// on its own the way this project has always allowed.
func FromEnv() Config {
	provider := strings.TrimSpace(os.Getenv("AI_PROVIDER"))
	keys := providerKeys()

	if provider == "" {
		for _, candidate := range []string{ProviderOpenRouter, ProviderGemini, ProviderQwen, ProviderCloudflare} {
			if keys[candidate] != "" {
				provider = candidate
				break
			}
		}
	}

	base := envBase(provider)
	if base == "" && strings.EqualFold(strings.TrimSpace(provider), ProviderCloudflare) {
		if account := strings.TrimSpace(os.Getenv("CLOUDFLARE_ACCOUNT_ID")); account != "" {
			base = strings.Replace(DefaultCloudflareBase, "{account_id}", account, 1)
		}
	}
	cfg := Normalize(Config{
		Provider: provider,
		Model:    os.Getenv("AI_MODEL"),
		APIKey:   keys[strings.ToLower(strings.TrimSpace(provider))],
		Base:     base,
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
	return providerKeys()[strings.ToLower(strings.TrimSpace(provider))]
}

// providerKeys reads every provider credential the environment offers, keyed by
// provider id. One map keeps the three places that used to switch on the
// provider name — detection, selection and the settings screen — reading from
// the same list.
func providerKeys() map[string]string {
	return map[string]string{
		ProviderOpenRouter: envKey("OPENROUTER_API_KEY"),
		ProviderGemini:     envKey("GEMINI_API_KEY"),
		ProviderQwen:       qwenKey(),
		ProviderCloudflare: cloudflareKey(),
	}
}

// qwenKey reads Alibaba's credential under either name it travels under. Model
// Studio's own documentation says DASHSCOPE_API_KEY; this project's convention
// is <PROVIDER>_API_KEY. Honouring only one of them would make the other look
// like a key that did nothing.
func qwenKey() string {
	if k := envKey("QWEN_API_KEY"); k != "" {
		return k
	}
	return envKey("DASHSCOPE_API_KEY")
}

// cloudflareKey reads the Workers AI credential under either name Cloudflare
// uses for it: API tokens are CLOUDFLARE_API_TOKEN, older tooling says
// CLOUDFLARE_API_KEY.
func cloudflareKey() string {
	if k := envKey("CLOUDFLARE_API_TOKEN"); k != "" {
		return k
	}
	return envKey("CLOUDFLARE_API_KEY")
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

// envBase returns the deployment's endpoint override for one provider. It
// exists so a self-hosted setup can point at a regional or proxied endpoint,
// and so the end-to-end suite can point this package at a local stand-in.
func envBase(provider string) string {
	return strings.TrimSpace(os.Getenv(strings.ToUpper(strings.TrimSpace(provider)) + "_API_BASE"))
}

// ResolvedBase decides which endpoint a request goes to. Precedence mirrors the
// credential's: what an operator stored in the studio wins, then the
// deployment's environment, then the provider's own default. For Alibaba this
// is load-bearing rather than cosmetic — a key only authenticates against the
// region that issued it, and the wrong endpoint answers 401.
func ResolvedBase(cfg Config, p Provider) string {
	var base string
	if b := strings.TrimSpace(cfg.Base); b != "" {
		base = b
	} else if b := envBase(p.ID); b != "" {
		base = b
	} else {
		base = p.DefaultBase
	}
	if p.ID == ProviderQwen && strings.HasSuffix(strings.TrimRight(base, "/"), "/api/v1") {
		base = strings.TrimSuffix(strings.TrimRight(base, "/"), "/api/v1") + "/compatible-mode/v1"
	}
	return base
}

// ValidateBase checks an operator-supplied endpoint before it is stored. The
// request comes from this server, not from a browser, so the value has to be a
// plain http(s) address with a host and no embedded credentials.
func ValidateBase(raw string) error {
	v := strings.TrimSpace(raw)
	if v == "" {
		return nil // empty means "use the provider's own endpoint"
	}
	u, err := url.Parse(v)
	if err != nil {
		return fmt.Errorf("not a valid URL: %v", err)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return fmt.Errorf("must start with http:// or https:// (got %q)", u.Scheme)
	}
	if u.Host == "" {
		return errors.New("must include a host, e.g. " + DefaultQwenBase)
	}
	if u.User != nil {
		return errors.New("must not embed credentials — the API key is stored separately")
	}
	return nil
}

// CleanJSON extracts the raw JSON substring from a model response. Models often
// enclose JSON in markdown code fences (```json ... ```) or prefix/suffix it with
// conversational text. CleanJSON strips fences and isolates the outermost object
// or array. If no matching boundaries are found, it returns the trimmed string.
func CleanJSON(s string) string {
	s = strings.TrimSpace(s)
	// Strip markdown code fences if wrapped
	if strings.HasPrefix(s, "```") {
		idx := strings.Index(s, "\n")
		if idx != -1 {
			s = strings.TrimSpace(s[idx+1:])
		} else {
			s = strings.TrimPrefix(s, "```json")
			s = strings.TrimPrefix(s, "```")
		}
	}
	if strings.HasSuffix(s, "```") {
		s = strings.TrimSpace(strings.TrimSuffix(s, "```"))
	}

	// Find the outermost { ... } or [ ... ]
	startBrace := strings.Index(s, "{")
	endBrace := strings.LastIndex(s, "}")
	startBracket := strings.Index(s, "[")
	endBracket := strings.LastIndex(s, "]")

	if startBrace != -1 && endBrace > startBrace {
		if startBracket == -1 || startBrace < startBracket {
			return strings.TrimSpace(s[startBrace : endBrace+1])
		}
	}
	if startBracket != -1 && endBracket > startBracket {
		return strings.TrimSpace(s[startBracket : endBracket+1])
	}

	return s
}

// Generate sends one prompt and returns the model's answer. Both providers are
// asked for a JSON object, and CleanJSON normalizes the output.
func Generate(ctx context.Context, cfg Config, prompt string) (string, error) {
	cfg = Normalize(cfg)
	if !cfg.Ready() {
		return "", ErrNotConfigured
	}
	var res string
	var err error
	switch cfg.Provider {
	case ProviderGemini:
		res, err = generateGemini(ctx, cfg, prompt)
	case ProviderOpenRouter, ProviderQwen, ProviderCloudflare:
		res, err = generateChatCompletions(ctx, cfg, prompt)
	default:
		return "", fmt.Errorf("ai: unsupported provider %q", cfg.Provider)
	}
	if err != nil {
		return "", err
	}
	return CleanJSON(res), nil
}

func generateGemini(ctx context.Context, cfg Config, prompt string) (string, error) {
	body := map[string]any{
		"contents": []map[string]any{
			{"parts": []map[string]any{{"text": prompt}}},
		},
		"generationConfig": map[string]any{"responseMimeType": "application/json"},
	}
	// The key travels in a header, never the URL: a transport error wraps
	// the whole URL, and those errors are logged and shown to editors.
	url := endpoint(cfg, ProviderGemini) +
		"/models/" + url.PathEscape(cfg.Model) + ":generateContent"

	raw, err := postJSON(ctx, ProviderGemini, url,
		map[string]string{"x-goog-api-key": cfg.APIKey}, body, generateBudget())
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

// generateChatCompletions speaks the OpenAI-compatible shape shared by
// OpenRouter and Alibaba's Model Studio endpoint: same path, same body, same
// JSON-object mode. Two providers on one code path means a fix for one is a fix
// for both, and the request shape is proven once.
func generateChatCompletions(ctx context.Context, cfg Config, prompt string) (string, error) {
	if strings.Contains(endpoint(cfg, cfg.Provider), "{account_id}") {
		return "", fmt.Errorf("ai: %s base URL still contains {account_id} — replace it with your Cloudflare account id in Settings → AI", cfg.Provider)
	}
	body := map[string]any{
		"model": cfg.Model,
		"messages": []map[string]any{
			{"role": "user", "content": ensureJSONKeyword(prompt)},
		},
		"temperature": 0.2,
	}
	if cfg.Provider != ProviderCloudflare {
		// OpenRouter and Model Studio pass this through to the model, so models
		// that support structured output answer with a JSON object rather than
		// prose wrapped in a code fence. Workers AI models vary in JSON-mode
		// support and some reject the field, so Cloudflare relies on the prompt
		// plus CleanJSON instead.
		body["response_format"] = map[string]any{"type": "json_object"}
	} else {
		// Workers AI's default output cap is small, and reasoning models
		// (GPT-OSS) spend it thinking: the connection test's short prompt
		// answers fine, then a real draft comes back with empty content.
		// Ask for room a full JSON draft fits in; billing follows the
		// tokens actually produced, not the cap.
		body["max_tokens"] = 4096
	}
	url := endpoint(cfg, cfg.Provider) + "/chat/completions"
	headers := map[string]string{"Authorization": "Bearer " + cfg.APIKey}
	if cfg.Provider == ProviderOpenRouter {
		// OpenRouter attributes traffic with these; they are informational and
		// identify the app rather than the user.
		headers["HTTP-Referer"] = "https://github.com/apex-cms"
		headers["X-Title"] = "Apex CMS"
	}

	// Every message names cfg.Provider: an error that blames the wrong provider
	// sends the operator to the wrong console and the wrong key.
	raw, err := postJSON(ctx, cfg.Provider, url, headers, body, generateBudget())
	if err != nil {
		return "", err
	}
	var parsed struct {
		Choices []struct {
			Message struct {
				Content          string `json:"content"`
				ReasoningContent string `json:"reasoning_content"`
			} `json:"message"`
			FinishReason string `json:"finish_reason"`
		} `json:"choices"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return "", fmt.Errorf("ai: %s returned an unreadable body: %w", cfg.Provider, err)
	}
	if len(parsed.Choices) == 0 || strings.TrimSpace(parsed.Choices[0].Message.Content) == "" {
		if parsed.Error != nil {
			return "", fmt.Errorf("ai: %s answered with an error: %s", cfg.Provider, parsed.Error.Message)
		}
		// A reasoning model that ran out of output budget leaves its work in
		// reasoning_content and nothing in content; naming that beats a bare
		// "no text" that reads like a broken key.
		if len(parsed.Choices) > 0 && parsed.Choices[0].FinishReason == "length" {
			return "", fmt.Errorf("ai: %s ran out of output budget before answering (finish_reason=length) — try a smaller model or a shorter brief", cfg.Provider)
		}
		return "", fmt.Errorf("ai: %s returned no text", cfg.Provider)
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
	case ProviderOpenRouter, ProviderQwen, ProviderCloudflare:
		models, err = listCompatibleModels(ctx, cfg)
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

// listCompatibleModels asks an OpenAI-compatible endpoint for its catalogue.
// OpenRouter publishes one; Model Studio's compatible mode answers too when it
// supports the call, and a provider that does not leaves the curated list in
// place — the studio then shows suggestions rather than an error.
func listCompatibleModels(ctx context.Context, cfg Config) ([]Model, error) {
	url := endpoint(cfg, cfg.Provider) + "/models"
	raw, err := getJSON(ctx, cfg.Provider, url, map[string]string{"Authorization": "Bearer " + cfg.APIKey}, probeTimeout)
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
	url := endpoint(cfg, ProviderGemini) + "/models"
	raw, err := getJSON(ctx, ProviderGemini, url,
		map[string]string{"x-goog-api-key": cfg.APIKey}, probeTimeout)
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

// endpoint is the resolved base URL for a provider id, without a trailing
// slash, so callers can concatenate a path onto it.
func endpoint(cfg Config, providerID string) string {
	p, ok := Lookup(providerID)
	if !ok {
		return ""
	}
	return strings.TrimRight(ResolvedBase(cfg, p), "/")
}

// ensureJSONKeyword guarantees the outgoing messages mention JSON. Both
// OpenAI-compatible providers reject a request that uses JSON-object mode
// without the word:
//
//	'messages' must contain the word 'json' in some form
//
// Every prompt in this codebase already says it; this makes that a property of
// the request rather than a habit someone can break with the next prompt.
func ensureJSONKeyword(prompt string) string {
	if strings.Contains(strings.ToLower(prompt), "json") {
		return prompt
	}
	return prompt + "\n\nRespond with a single JSON object and nothing else."
}

// authHint explains the one authentication failure that looks like a bad key but
// is not. Alibaba keys are bound to the region that created them, so a perfectly
// valid key answered with 401 "Incorrect API key" usually means the endpoint
// belongs to a different region.
func authHint(provider string, status int, body string) string {
	if provider != ProviderQwen || status != http.StatusUnauthorized {
		return ""
	}
	if !strings.Contains(strings.ToLower(body), "incorrect api key") {
		return ""
	}
	return " — Alibaba API keys only work against the region that created them; check the base URL (Singapore vs Beijing)"
}

func postJSON(ctx context.Context, provider, url string, headers map[string]string, body any, timeout time.Duration) ([]byte, error) {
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
	return do(provider, req, timeout)
}

func getJSON(ctx context.Context, provider, url string, headers map[string]string, timeout time.Duration) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, fmt.Errorf("ai: build request: %w", err)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	return do(provider, req, timeout)
}

// do performs one request and normalizes failure into something an operator can
// act on: the provider's name, its status, and a short excerpt of its answer.
// The API key is never part of that message — the caller logs these.
//
// A timeout is reported as what it is — this server gave up — rather than as a
// provider failure, because the fix is different: one is a setting or a dead
// endpoint, the other is a generation that simply needed more time.
func do(provider string, req *http.Request, timeout time.Duration) ([]byte, error) {
	client := &http.Client{Timeout: timeout}
	res, err := client.Do(req)
	if err != nil {
		// Three shapes for one condition: the client's own timeout, a context that
		// expired, and a net error that reports itself as a timeout.
		var netErr net.Error
		if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, os.ErrDeadlineExceeded) ||
			(errors.As(err, &netErr) && netErr.Timeout()) {
			return nil, fmt.Errorf("ai: %s did not answer within %s — a long generation needs a longer budget than a probe", provider, timeout)
		}
		return nil, fmt.Errorf("ai: %s request failed: %w", provider, err)
	}
	defer res.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("ai: reading %s response: %w", provider, err)
	}
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return nil, fmt.Errorf("ai: %s rejected the request (%d): %s%s",
			provider, res.StatusCode, excerpt(string(raw)), authHint(provider, res.StatusCode, string(raw)))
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
