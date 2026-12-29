// Package pluginhooks runs synchronous filter hooks before content is
// saved. It lives outside handlers so every write path — studio create
// and update, batch status, backup import, and the scheduler's timed
// publish — goes through the same gate.
package pluginhooks

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"moderncms/internal/auth"
	"moderncms/internal/introspect"
	"moderncms/internal/secret"
	"moderncms/internal/store"
)

// SealedPrefix marks a hook secret stored encrypted with the server
// secret, the same sealing AI keys and MFA secrets use. Rows written
// before sealing existed hold plaintext and keep working.
const SealedPrefix = "sealed:"

// SealSecret encrypts a hook secret for storage. Empty stays empty.
func SealSecret(plain string) (string, error) {
	if plain == "" {
		return "", nil
	}
	cipher, err := secret.New(auth.ServerSecret())
	if err != nil {
		return "", err
	}
	sealed, err := cipher.Seal(plain)
	if err != nil {
		return "", err
	}
	return SealedPrefix + sealed, nil
}

func openSecret(stored string) string {
	if !strings.HasPrefix(stored, SealedPrefix) {
		return stored // legacy plaintext row
	}
	cipher, err := secret.New(auth.ServerSecret())
	if err != nil {
		return ""
	}
	plain, err := cipher.Open(strings.TrimPrefix(stored, SealedPrefix))
	if err != nil {
		log.Printf("[hooks] a hook secret is unreadable (JWT_SECRET rotated?); signing disabled for that hook")
		return ""
	}
	return plain
}

// Run sends the pending data through every enabled hook for the event,
// in creation order, at most ten. Each hook sees the previous hook's
// output. It returns the (possibly transformed) data, or an error
// describing the rejection. A hook that times out or errors blocks the
// save only when marked fail-closed; otherwise the save proceeds.
func Run(ctx context.Context, q *store.Queries, event, collection, slug, status string, data map[string]json.RawMessage) (map[string]json.RawMessage, error) {
	hooks, err := q.HooksFor(ctx, event, collection)
	if err != nil {
		log.Printf("[hooks] lookup failed for %s/%s: %v", event, collection, err)
		return data, nil // a broken hook table must not brick saving
	}
	if len(hooks) > 10 {
		hooks = hooks[:10]
	}
	if data == nil {
		data = map[string]json.RawMessage{}
	}
	for _, hook := range hooks {
		next, err := call(ctx, hook, event, collection, slug, status, data)
		if err != nil {
			if hook.FailClosed {
				return nil, fmt.Errorf("hook %q rejected the save: %w", hook.Name, err)
			}
			log.Printf("[hooks] %q (%s) failed open: %v", hook.Name, event, err)
			continue
		}
		data = next
	}
	return data, nil
}

func call(ctx context.Context, hook store.PluginHook, event, collection, slug, status string, data map[string]json.RawMessage) (map[string]json.RawMessage, error) {
	payload, err := json.Marshal(map[string]any{
		"event":      event,
		"collection": collection,
		"item":       map[string]any{"slug": slug, "status": status, "data": data},
	})
	if err != nil {
		return nil, err
	}
	reqCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, hook.URL, bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-CMS-Hook", event)
	// A hook calling back into the CMS must not re-trigger hooks.
	req.Header.Set("X-CMS-Hook-Depth", "1")
	if plain := openSecret(hook.Secret); plain != "" {
		mac := hmac.New(sha256.New, []byte(plain))
		mac.Write(payload)
		req.Header.Set("X-CMS-Signature", "sha256="+hex.EncodeToString(mac.Sum(nil)))
	}
	resp, err := introspect.PublicHTTPClient(3 * time.Second).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 256<<10))
	var answer struct {
		Data   map[string]json.RawMessage `json:"data"`
		Reject string                     `json:"reject"`
	}
	_ = json.Unmarshal(raw, &answer)
	if answer.Reject != "" {
		return nil, fmt.Errorf("%s", answer.Reject)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("hook answered HTTP %d", resp.StatusCode)
	}
	if answer.Data == nil {
		return data, nil // 2xx without data = approve unchanged
	}
	merged := make(map[string]json.RawMessage, len(data))
	for k, v := range data {
		merged[k] = v
	}
	for k, v := range answer.Data {
		merged[k] = v
	}
	return merged, nil
}
