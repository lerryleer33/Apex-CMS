package mcp

import "testing"

func TestParseEnvelope_HealthBodyWithoutEnvelopeIsData(t *testing.T) {
	env, err := parseEnvelope(200, []byte(`{"status":"ok","version":"1.2.0"}`))
	if err != nil {
		t.Fatalf("parseEnvelope(health) error = %v, want the body as data", err)
	}
	if !env.Success || string(env.Data) != `{"status":"ok","version":"1.2.0"}` {
		t.Errorf("parseEnvelope(health) = %+v, want success with the raw body", env)
	}
	if _, err := parseEnvelope(200, []byte(`{"success":false,"error":"nope"}`)); err == nil {
		t.Error("parseEnvelope(success:false) = nil error, want the API error")
	}
}
