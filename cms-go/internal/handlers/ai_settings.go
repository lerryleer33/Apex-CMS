package handlers

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/ai"
	"moderncms/internal/auth"
	"moderncms/internal/introspect"
	"moderncms/internal/middleware"
	"moderncms/internal/secret"
	"moderncms/internal/store"
)

// Key states reported for the stored configuration. They are distinct on
// purpose: "no key yet" and "a key I can no longer read" need different words in
// the studio, and only the second one is caused by rotating JWT_SECRET.
const (
	keyStateNone       = "none"       // nothing stored
	keyStateOK         = "ok"         // stored and usable
	keyStateMissing    = "missing"    // a provider is stored without a key
	keyStateUnreadable = "unreadable" // sealed with a different server secret
)

// hintLength is how much of a stored key the studio may show.
const hintLength = 4

// aiState is the effective AI configuration plus where it came from, which is
// what both the AI endpoints and the settings screen need to know.
type aiState struct {
	Config ai.Config
	// Source is "database", "environment" or "none" — the answer to "why does
	// this deployment have a provider?".
	Source string
	// KeyState describes the stored key specifically (see the constants above).
	KeyState string
	// Hint is the display-only tail of the stored key.
	Hint string
	// Stored is the raw row, nil when the deployment was never configured here.
	Stored *store.AISettings
	// Problem explains, in an operator's words, why the stored row is not being
	// used. Empty when the stored row (if any) is fine.
	Problem string
}

// Ready reports whether an AI call can be made right now.
func (s aiState) Ready() bool { return s.Config.Ready() }

// Remedy is why no call can be made, in words an operator can act on, falling
// back to the one instruction that always applies when resolveAI had nothing
// more specific to report. It exists so a feature that falls back locally can
// say which problem it hit instead of leaving a draft to be read as a bad answer.
func (s aiState) Remedy() string {
	if s.Problem != "" {
		return s.Problem
	}
	return "no AI provider is configured for this deployment — choose one in Settings → AI & Models, " +
		"or set an API key in the environment"
}

// aiCipher builds the sealing cipher from the server secret. It is derived, not
// stored: rotating JWT_SECRET therefore makes old values unreadable, which is
// reported rather than hidden.
func (d *Deps) aiCipher() (*secret.Cipher, error) {
	return secret.New(auth.ServerSecret())
}

// resolveAI answers the only question the AI features ask: which provider, model
// and key should this request use?
//
// Precedence is deliberate. A key entered in the studio is the operator's most
// recent intent, so it wins — but only while it is actually usable. If it is
// missing or sealed with a secret this server no longer has, the environment is
// used instead (so AI keeps working) and the problem is reported alongside, so
// the studio can say what happened instead of showing a green light that lies.
// isOperatorWorkspace reports whether ctx is the deployment operator's own
// workspace. Environment AI credentials belong to the operator: every
// registered tenant is Admin of their own workspace, so handing them the
// env key meant any signup could spend it — and, through a custom base
// URL in the settings test, receive it. Tenants bring their own key.
func isOperatorWorkspace(ctx context.Context) bool {
	return auth.WorkspaceFromContext(ctx) == auth.DefaultWorkspaceID
}

// validateAIBase checks a studio-supplied endpoint for this workspace. The
// operator may point at a local model server; a tenant workspace may only
// use a public https endpoint, because this server makes the request and a
// private target would be SSRF with the tenant's key attached.
func validateAIBase(ctx context.Context, base string) error {
	if err := ai.ValidateBase(base); err != nil {
		return err
	}
	if strings.TrimSpace(base) == "" || isOperatorWorkspace(ctx) {
		return nil
	}
	if !strings.HasPrefix(strings.ToLower(strings.TrimSpace(base)), "https://") {
		return fmt.Errorf("must be an https:// public endpoint in this workspace")
	}
	return introspect.ValidatePublicURL(ctx, base)
}

func (d *Deps) resolveAI(ctx context.Context) aiState {
	state := aiState{Source: "none", KeyState: keyStateNone}

	stored, err := d.Queries.GetAISettings(ctx)
	if err == nil && stored != nil {
		state.Stored = stored
		state.Hint = stored.KeyHint

		switch {
		case strings.TrimSpace(stored.Provider) == "":
			state.KeyState = keyStateMissing
			state.Problem = "the stored configuration names no provider"
		case strings.TrimSpace(stored.SealedKey) == "":
			state.KeyState = keyStateMissing
			state.Problem = "no API key is stored for " + stored.Provider
		default:
			cipher, cerr := d.aiCipher()
			if cerr != nil {
				state.KeyState = keyStateUnreadable
				state.Problem = "this server cannot derive a sealing key: " + cerr.Error()
				break
			}
			key, oerr := cipher.Open(stored.SealedKey)
			if oerr != nil {
				state.KeyState = keyStateUnreadable
				state.Problem = "the stored key cannot be decrypted with this server secret — if JWT_SECRET was rotated, enter the key again"
				break
			}
			cfg := ai.Normalize(ai.Config{Provider: stored.Provider, Model: stored.Model, APIKey: key, Base: stored.Base})
			if cfg.Provider != ai.ProviderNone && !isOperatorWorkspace(ctx) {
				if err := validateAIBase(ctx, cfg.Base); err != nil {
					state.KeyState = keyStateMissing
					state.Problem = "the stored base URL is not a public https endpoint: " + err.Error()
					break
				}
				if cfg.Base == "" {
					// Pin the provider default so ResolvedBase cannot fall
					// through to the operator's env endpoint override.
					if p, known := ai.Lookup(cfg.Provider); known {
						cfg.Base = p.DefaultBase
					}
				}
			}
			if cfg.Provider == ai.ProviderNone {
				state.KeyState = keyStateMissing
				state.Problem = fmt.Sprintf("the stored provider %q is not one this server knows", stored.Provider)
				break
			}
			state.Config = cfg
			state.Source = "database"
			state.KeyState = keyStateOK
			return state
		}
	}

	if isOperatorWorkspace(ctx) {
		if env := ai.FromEnv(); env.Ready() {
			state.Config = env
			state.Source = "environment"
			return state
		}
	}

	// Nothing is usable. Say so with the sentinel rather than leaving the zero
	// value: a client reading .provider must get "none", not an empty string it
	// has to know how to interpret.
	state.Config = ai.Config{Provider: ai.ProviderNone}
	return state
}

// aiConfig is the shorthand the AI features use.
func (d *Deps) aiConfig(ctx context.Context) ai.Config { return d.resolveAI(ctx).Config }

// AISettingsGet mirrors GET /api/settings/ai (Admin only).
//
// The response describes the deployment, never the credential: a stored key is
// reported as set/not set plus a short hint. The sealed value itself has no
// route out of the server.
func (d *Deps) AISettingsGet(c *gin.Context) {
	state := d.resolveAI(c.Request.Context())

	active := gin.H{
		"provider": state.Config.Provider,
		"model":    state.Config.Model,
		"source":   state.Source,
		"ready":    state.Ready(),
		// The endpoint actually in use, resolved through studio, environment and
		// provider default. An operator debugging a 401 needs to see this value
		// rather than infer it from three places.
		"base": d.aiBase(c.Request.Context()),
	}

	var stored any
	if state.Stored != nil {
		stored = gin.H{
			"provider":  state.Stored.Provider,
			"model":     state.Stored.Model,
			"base":      state.Stored.Base,
			"keySet":    strings.TrimSpace(state.Stored.SealedKey) != "",
			"keyHint":   state.Stored.KeyHint,
			"keyState":  state.KeyState,
			"updatedAt": state.Stored.UpdatedAt.UTC().Format(time.RFC3339),
			"updatedBy": state.Stored.UpdatedBy,
		}
	}

	env := ai.Config{Provider: ai.ProviderNone}
	if isOperatorWorkspace(c.Request.Context()) {
		env = ai.FromEnv()
	}
	ok(c, gin.H{
		"active": active,
		"stored": stored,
		"environment": gin.H{
			"provider": env.Provider,
			"model":    env.Model,
			"base":     env.Base,
			"keySet":   env.APIKey != "",
		},
		"providers": ai.Providers(),
		"secrets": gin.H{
			// The studio states this in plain words so nobody is surprised when
			// rotating JWT_SECRET invalidates the stored key.
			"sealedBy":    "JWT_SECRET",
			"hintLength":  hintLength,
			"canDecrypt":  state.KeyState != keyStateUnreadable,
			"environment": env.Provider != ai.ProviderNone,
		},
		"problem": state.Problem,
	}, nil)
}

// AISettingsUpdate mirrors PUT /api/settings/ai (Admin only).
//
// Body: {"provider": "openrouter", "model": "…", "apiKey": "sk-or-…", "baseUrl": ""}
//
// unknownProvider names the providers a caller may ask for. Clients can reach
// these endpoints with the "none" sentinel (nothing configured yet) or with a
// typo, and "unknown provider" alone leaves the caller guessing what to send;
// listing the valid ids turns the error into the fix.
func unknownProvider(id string) string {
	ids := make([]string, 0, 4)
	for _, p := range ai.Providers() {
		ids = append(ids, p.ID)
	}
	if id == "" {
		return fmt.Sprintf("no provider given (valid: %s)", strings.Join(ids, ", "))
	}
	return fmt.Sprintf("unknown provider %q (valid: %s)", id, strings.Join(ids, ", "))
}

// An omitted or empty apiKey keeps the key already stored — but only for the
// provider it was stored for. A Gemini key offered to OpenRouter is not a
// configuration, so switching provider requires a key rather than silently
// leaving a broken pair behind.
func (d *Deps) AISettingsUpdate(c *gin.Context) {
	var body struct {
		Provider string `json:"provider"`
		Model    string `json:"model"`
		APIKey   string `json:"apiKey"`
		BaseURL  string `json:"baseUrl"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}

	provider, known := ai.Lookup(body.Provider)
	if !known {
		fail(c, http.StatusBadRequest, unknownProvider(strings.TrimSpace(body.Provider)))
		return
	}
	model := strings.TrimSpace(body.Model)
	if model == "" {
		model = provider.DefaultModel
	}
	// The endpoint is a URL this server will call, so it is validated here rather
	// than trusted: an empty value simply means "the provider's own endpoint".
	base := strings.TrimSpace(body.BaseURL)
	ctx := c.Request.Context()
	if err := validateAIBase(ctx, base); err != nil {
		fail(c, http.StatusBadRequest, "base URL "+err.Error())
		return
	}

	existing, err := d.Queries.GetAISettings(ctx)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}

	sealed, hint := "", ""
	switch key := strings.TrimSpace(body.APIKey); {
	case key != "":
		cipher, err := d.aiCipher()
		if err != nil {
			fail(c, http.StatusInternalServerError, err.Error())
			return
		}
		if sealed, err = cipher.Seal(key); err != nil {
			fail(c, http.StatusInternalServerError, err.Error())
			return
		}
		hint = secret.Hint(key, hintLength)
	case existing != nil && existing.Provider == provider.ID && strings.TrimSpace(existing.SealedKey) != "":
		// Keep the stored key, but only if this server can still open it:
		// otherwise the save would quietly preserve a broken configuration.
		cipher, cerr := d.aiCipher()
		if cerr != nil {
			fail(c, http.StatusBadRequest, "cannot read the stored key on this server: "+cerr.Error())
			return
		}
		if _, oerr := cipher.Open(existing.SealedKey); oerr != nil {
			fail(c, http.StatusBadRequest, "the stored key cannot be decrypted with this server secret (was JWT_SECRET rotated?) — enter the key again")
			return
		}
		sealed, hint = existing.SealedKey, existing.KeyHint
	default:
		fail(c, http.StatusBadRequest, fmt.Sprintf("an API key is required for %s", provider.Label))
		return
	}

	if err := d.Queries.SaveAISettings(ctx, store.AISettings{
		Provider:  provider.ID,
		Model:     model,
		Base:      base,
		SealedKey: sealed,
		KeyHint:   hint,
		UpdatedBy: actorEmail(c),
	}); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}

	state := d.resolveAI(ctx)
	ok(c, gin.H{
		"provider": state.Config.Provider,
		"model":    state.Config.Model,
		"base":     d.aiBase(ctx),
		"source":   state.Source,
		"ready":    state.Ready(),
		"keyHint":  state.Hint,
		"keyState": state.KeyState,
	}, gin.H{"message": fmt.Sprintf("Saved. %s will handle AI requests with %s.", provider.Label, model)})
}

// AISettingsDelete mirrors DELETE /api/settings/ai (Admin only): forget the
// stored configuration so the deployment falls back to its environment. This is
// how an operator removes a key they no longer want on the server.
func (d *Deps) AISettingsDelete(c *gin.Context) {
	removed, err := d.Queries.DeleteAISettings(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	state := d.resolveAI(c.Request.Context())
	message := "No stored configuration to remove."
	if removed {
		message = "Stored configuration removed. This deployment now uses whatever its environment provides."
	}
	ok(c, gin.H{
		"removed":  removed,
		"provider": state.Config.Provider,
		"model":    state.Config.Model,
		"source":   state.Source,
		"ready":    state.Ready(),
	}, gin.H{"message": message})
}

// AISettingsModels mirrors GET /api/settings/ai/models?provider=… (Admin only).
//
// The catalogue is fetched on demand rather than on every settings load, so
// opening the screen never calls a provider. OpenRouter's list is public;
// Gemini's needs the key, which is why this takes the provider to look up.
func (d *Deps) AISettingsModels(c *gin.Context) {
	provider := strings.TrimSpace(c.Query("provider"))
	if provider == "" {
		provider = d.aiConfig(c.Request.Context()).Provider
	}
	p, known := ai.Lookup(provider)
	if !known {
		fail(c, http.StatusBadRequest, unknownProvider(provider))
		return
	}

	base := d.aiBaseFor(c.Request.Context(), p.ID)
	if base == "" && !isOperatorWorkspace(c.Request.Context()) {
		base = p.DefaultBase
	}
	cfg := ai.Normalize(ai.Config{
		Provider: p.ID,
		Model:    p.DefaultModel,
		APIKey:   d.aiKeyFor(c.Request.Context(), p.ID),
		Base:     base,
	})
	models, live := ai.ListModels(c.Request.Context(), cfg)
	ok(c, gin.H{
		"provider": p.ID,
		"live":     live,
		"models":   models,
		"default":  p.DefaultModel,
		// When the catalogue could not be fetched, these are the curated
		// suggestions rather than an empty list.
		"note": map[bool]string{true: "live catalogue", false: "built-in suggestions"}[live],
	}, nil)
}

// aiKeyFor finds the key to use for one provider: the stored one when it is for
// that provider (and readable), otherwise the environment's.
func (d *Deps) aiKeyFor(ctx context.Context, providerID string) string {
	state := d.resolveAI(ctx)
	if state.Ready() && state.Config.Provider == providerID {
		return state.Config.APIKey
	}
	if !isOperatorWorkspace(ctx) {
		return ""
	}
	return ai.EnvKey(providerID)
}

// aiBaseFor finds the endpoint to use for one provider. A base saved in the
// studio belongs to the provider it was saved with, so it is only reused for
// that provider — the same rule the key follows, and for the same reason: a
// Singapore endpoint paired with a Beijing key is a 401 nobody can explain.
func (d *Deps) aiBaseFor(ctx context.Context, providerID string) string {
	state := d.resolveAI(ctx)
	if state.Ready() && state.Config.Provider == providerID {
		return state.Config.Base
	}
	return ""
}

// aiBase reports the endpoint in effect, for the settings screen to show. When
// nothing is configured it answers with the empty string rather than a guess.
func (d *Deps) aiBase(ctx context.Context) string {
	state := d.resolveAI(ctx)
	if !state.Ready() {
		return ""
	}
	p, known := ai.Lookup(state.Config.Provider)
	if !known {
		return ""
	}
	return ai.ResolvedBase(state.Config, p)
}

// AISettingsTest mirrors POST /api/settings/ai/test (Admin only).
//
// Body (all optional): {"provider": "…", "model": "…", "apiKey": "…"}
//
// With a body it tests those values as a draft, so a key can be checked before
// it is stored. Without one it tests the configuration that is in effect. The
// prompt is deliberately tiny: it asks for the JSON object every AI feature
// depends on, which makes "connected" mean "and it can answer in the shape we
// need" rather than merely "the key was accepted".
func (d *Deps) AISettingsTest(c *gin.Context) {
	var body struct {
		Provider string `json:"provider"`
		Model    string `json:"model"`
		APIKey   string `json:"apiKey"`
		BaseURL  string `json:"baseUrl"`
	}
	_ = c.ShouldBindJSON(&body)

	ctx := c.Request.Context()
	cfg := ai.Config{}
	draft := strings.TrimSpace(body.Provider) != "" || strings.TrimSpace(body.APIKey) != "" ||
		strings.TrimSpace(body.Model) != "" || strings.TrimSpace(body.BaseURL) != ""
	if draft {
		providerID := strings.TrimSpace(body.Provider)
		if providerID == "" {
			providerID = d.aiConfig(ctx).Provider
		}
		key := strings.TrimSpace(body.APIKey)
		// A tested endpoint is validated the same way a saved one is, so the
		// test cannot succeed on a value the save would later reject.
		base := strings.TrimSpace(body.BaseURL)
		storedBase := d.aiBaseFor(ctx, providerID)
		if base == "" {
			base = storedBase
		}
		if err := validateAIBase(ctx, base); err != nil {
			fail(c, http.StatusBadRequest, "base URL "+err.Error())
			return
		}
		// A stored or environment key is only ever sent to the endpoint it
		// was configured with. Testing a different endpoint requires
		// supplying the key for it — otherwise this endpoint would mail the
		// configured credential to any URL an Admin typed.
		if key == "" {
			if base != storedBase {
				fail(c, http.StatusBadRequest, "enter the API key to test a different base URL — the configured key is only sent to its configured endpoint")
				return
			}
			key = d.aiKeyFor(ctx, providerID)
		}
		cfg = ai.Normalize(ai.Config{Provider: providerID, Model: body.Model, APIKey: key, Base: base})
	} else {
		cfg = d.aiConfig(ctx)
	}

	if !cfg.Ready() {
		fail(c, http.StatusBadRequest, "No provider is configured, so there is nothing to test.")
		return
	}

	const probe = `Reply with exactly this JSON object and nothing else: {"ok": true}`
	started := time.Now()
	answer, err := ai.Generate(ctx, cfg, probe)
	elapsed := time.Since(started)
	if err != nil {
		ok(c, gin.H{
			"ok":        false,
			"provider":  cfg.Provider,
			"model":     cfg.Model,
			"base":      cfg.Base,
			"latencyMs": elapsed.Milliseconds(),
			"error":     err.Error(),
		}, gin.H{"message": "The provider refused the request. The reason is above."})
		return
	}

	var probeAnswer map[string]any
	if err := json.Unmarshal([]byte(answer), &probeAnswer); err != nil {
		ok(c, gin.H{
			"ok":        false,
			"provider":  cfg.Provider,
			"model":     cfg.Model,
			"latencyMs": elapsed.Milliseconds(),
			"error":     "the model answered, but not with JSON: " + excerptForUser(answer),
		}, gin.H{"message": "Connected, but this model did not return JSON. Every AI feature here needs JSON output."})
		return
	}

	ok(c, gin.H{
		"ok":        true,
		"provider":  cfg.Provider,
		"model":     cfg.Model,
		"base":      cfg.Base,
		"latencyMs": elapsed.Milliseconds(),
		"answer":    probeAnswer,
	}, gin.H{"message": fmt.Sprintf("%s answered in %d ms.", cfg.Model, elapsed.Milliseconds())})
}

// excerptForUser shortens a model's answer for display, collapsing the newlines
// so a pasted JSON block does not explode the message.
func excerptForUser(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	if len(s) > 160 {
		return s[:160] + "…"
	}
	if s == "" {
		return "<empty answer>"
	}
	return s
}

// actorEmail names who made a settings change, for the audit trail the table
// keeps. Falls back to the user id, then to the user's name, so the row always
// says something about who touched a credential.
func actorEmail(c *gin.Context) string {
	if user, exists := c.Get("user"); exists {
		if u, ok := user.(middleware.UserContext); ok {
			if u.Email != "" {
				return u.Email
			}
			if u.ID != "" {
				return u.ID
			}
			if u.Name != "" {
				return u.Name
			}
		}
	}
	return "unknown"
}
