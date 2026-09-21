package ai

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// A generation and a probe are different requests, and the defect this file
// guards against was giving them one budget: nothing here is streamed, so a
// provider sends no headers until the whole article is ready, and a 500-800 word
// brief costs a real model about half a minute. With a shared 30-second budget a
// healthy provider was declared broken at the moment it finished, and the editor
// was shown local fallback text as if it were the model's answer.
func TestGenerationOutlastsAProbe(t *testing.T) {
	if generateTimeout <= probeTimeout {
		t.Fatalf("generateTimeout = %s, probeTimeout = %s — a generation must not share a probe's budget",
			generateTimeout, probeTimeout)
	}
	// The observed cost of a ~600-word brief against a real provider was 30s, so
	// anything at or below that is the bug coming back.
	if generateTimeout < 60*time.Second {
		t.Fatalf("generateTimeout = %s, want at least a minute of headroom over the ~30s a long brief costs",
			generateTimeout)
	}
}

// The budgets have to be applied per call site, not merely defined: this checks
// that a slow provider survives a generation and still fails a catalogue listing,
// which is what catches a later change wiring the wrong budget into the wrong
// request.
func TestASlowProviderIsJudgedByItsOwnBudget(t *testing.T) {
	const slow = 400 * time.Millisecond
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(slow)
		w.Header().Set("Content-Type", "application/json")
		if strings.HasSuffix(r.URL.Path, "/models") {
			_, _ = w.Write([]byte(`{"data":[{"id":"standin/slow"}]}`))
			return
		}
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"{\"ok\":true}"}}]}`))
	}))
	t.Cleanup(srv.Close)

	slowProvider := Config{Provider: ProviderQwen, Model: "qwen-plus", APIKey: "sk-test", Base: srv.URL}

	t.Run("a generation that takes longer than a probe still succeeds", func(t *testing.T) {
		withBudgets(t, 100*time.Millisecond, 5*time.Second)
		if _, err := Generate(context.Background(), slowProvider, "write json"); err != nil {
			t.Fatalf("Generate returned %v, want the answer — a slow provider is not a broken one", err)
		}
	})

	t.Run("the same provider still fails a probe quickly", func(t *testing.T) {
		withBudgets(t, 100*time.Millisecond, 5*time.Second)
		if _, live := ListModels(context.Background(), slowProvider); live {
			t.Error("ListModels reported a live catalogue from a provider that never answered in time")
		}
	})

	t.Run("past its own budget a generation says so plainly", func(t *testing.T) {
		withBudgets(t, 50*time.Millisecond, 100*time.Millisecond)
		_, err := Generate(context.Background(), slowProvider, "write json")
		if err == nil {
			t.Fatal("Generate returned nil for a provider that never answered")
		}
		// The distinction matters to whoever has to fix it: this is our own budget
		// running out, not the provider refusing.
		for _, want := range []string{"did not answer within", "longer budget than a probe"} {
			if !strings.Contains(err.Error(), want) {
				t.Errorf("error %q does not mention %q", err, want)
			}
		}
	})
}

// withBudgets swaps both request budgets for the duration of a test. The
// environment is cleared too, so a developer's own AI_TIMEOUT_SECONDS cannot
// stretch — or shrink — what the test believes it is measuring.
func withBudgets(t *testing.T, probe, generate time.Duration) {
	t.Helper()
	t.Setenv("AI_TIMEOUT_SECONDS", "")
	prevProbe, prevGenerate := probeTimeout, generateTimeout
	probeTimeout, generateTimeout = probe, generate
	t.Cleanup(func() { probeTimeout, generateTimeout = prevProbe, prevGenerate })
}

// An operator whose provider is slower than the packaged default can raise the
// budget without a rebuild. It is a bound, not a preference, so it only rises.
func TestGenerateBudgetOnlyRises(t *testing.T) {
	t.Run("unset keeps the default", func(t *testing.T) {
		t.Setenv("AI_TIMEOUT_SECONDS", "")
		if got := generateBudget(); got != generateTimeout {
			t.Errorf("generateBudget() = %s, want the default %s", got, generateTimeout)
		}
	})

	t.Run("a larger value is honoured", func(t *testing.T) {
		t.Setenv("AI_TIMEOUT_SECONDS", "600")
		if got := generateBudget(); got != 10*time.Minute {
			t.Errorf("generateBudget() = %s, want 10m0s", got)
		}
	})

	t.Run("a smaller or malformed value cannot lower the bound", func(t *testing.T) {
		for _, value := range []string{"5", "0", "-1", "soon"} {
			t.Setenv("AI_TIMEOUT_SECONDS", value)
			if got := generateBudget(); got != generateTimeout {
				t.Errorf("AI_TIMEOUT_SECONDS=%q gave %s, want the default %s", value, got, generateTimeout)
			}
		}
	})
}
