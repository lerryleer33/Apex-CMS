package e2e

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
)

// This test guards the deployment contract between two files that are easy to
// drift apart:
//
//	.env.deploy.example      — the variables an operator is told they may set
//	docker-compose.dokploy.yml — the compose stack Dokploy runs
//
// A compose service only receives the variables its `environment:` block names,
// so a variable that is documented but not listed there is silently ignored:
// setting it in Dokploy looks like it did nothing. That is exactly how a
// RESEND_API_KEY reached production without ever entering the container, and
// /api/health kept reporting mail:"none". This test makes that mistake fail
// before it ships.

const (
	envDocPath     = ".env.deploy.example"
	composePath    = "docker-compose.dokploy.yml"
	appServiceName = "app"
)

// notForwarded are documented variables the compose stack deliberately does not
// pass through. Every entry needs a reason, because the whole point of this test
// is that omissions are decisions rather than accidents.
var notForwarded = map[string]string{
	"PGHOST":          "compose builds DATABASE_URL from the db service; the PG* parts are for running the binary outside a container",
	"PGPORT":          "compose builds DATABASE_URL from the db service",
	"PGUSER":          "compose builds DATABASE_URL from the db service",
	"PGPASSWORD":      "compose builds DATABASE_URL from the db service",
	"PGDATABASE":      "compose builds DATABASE_URL from the db service",
	"PORT":            "the stack pins the container port at 3000 (expose, healthcheck), so a different PORT would break it",
	"DEMO_PASSWORD":   "development only: this stack runs with SEED_DEMO_USERS=0",
	"DEV_HEADER_AUTH": "development only, and dangerous on a public server",
}

// fixedByStack are forwarded variables whose value is intentionally a literal
// rather than ${VAR}: the stack itself decides them.
var fixedByStack = map[string]string{
	"UPLOAD_DIR": "the uploads volume is mounted at /app/uploads",
}

func TestDeployEnvContract_EveryDocumentedVariableReachesTheContainer(t *testing.T) {
	root := repoRoot(t)
	docPath := filepath.Join(root, envDocPath)
	composeFile := filepath.Join(root, composePath)

	documented := documentedKeys(t, docPath)
	if len(documented) < 20 {
		t.Fatalf("%s yielded only %d variables — the parser is probably wrong, not the file", envDocPath, len(documented))
	}

	forwarded := composeEnvironment(t, composeFile, appServiceName)
	documentedSet := map[string]bool{}
	for _, key := range documented {
		documentedSet[key] = true
	}

	// Sanity: known-present keys prove the compose parser read the right block.
	for _, key := range []string{"DATABASE_URL", "JWT_SECRET"} {
		if _, ok := forwarded[key]; !ok {
			t.Fatalf("compose parser did not find %s in services.%s.environment — fix the parser before trusting this test", key, appServiceName)
		}
	}

	var missing, hardcoded []string
	for _, key := range documented {
		value, ok := forwarded[key]
		if !ok {
			if _, exempt := notForwarded[key]; !exempt {
				missing = append(missing, key)
			}
			continue
		}
		if _, fixed := fixedByStack[key]; fixed {
			continue
		}
		if !strings.Contains(value, "${"+key) {
			hardcoded = append(hardcoded, fmt.Sprintf("%s (%s)", key, value))
		}
	}

	for key, reason := range notForwarded {
		if _, ok := forwarded[key]; ok {
			t.Errorf("%s is listed as not forwarded but the compose stack does forward it — drop the exemption (%s)", key, reason)
		}
		if !documentedSet[key] {
			t.Errorf("%s is exempted from forwarding but %s does not mention it — drop the exemption, or the map becomes a place to hide real omissions (%s)",
				key, envDocPath, reason)
		}
	}

	for key, reason := range fixedByStack {
		if !documentedSet[key] {
			t.Errorf("%s is listed as stack-owned but %s does not mention it — drop the exemption (%s)", key, envDocPath, reason)
		}
	}

	if len(missing) > 0 {
		t.Errorf("documented in %s but absent from services.%s.environment in %s: %s\n"+
			"    A compose service only receives variables its environment block names, so these would be ignored on deploy.\n"+
			"    Forward them there (as ${KEY:-}), or add them to notForwarded with a reason.",
			envDocPath, appServiceName, composePath, strings.Join(missing, ", "))
	}
	if len(hardcoded) > 0 {
		t.Errorf("forwarded with a literal value instead of ${VAR}, so the platform value cannot reach the container: %s\n"+
			"    Use ${KEY:-} (or add the key to fixedByStack with a reason).",
			strings.Join(hardcoded, ", "))
	}
}

// TestDeployEnvContract_ComposeStaysReadable documents the shape this test
// depends on, so a switch to the list form of `environment:` fails loudly here
// instead of silently emptying the parse.
func TestDeployEnvContract_ComposeUsesMapForm(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join(repoRoot(t), composePath))
	if err != nil {
		t.Fatalf("read %s: %v", composePath, err)
	}
	if regexp.MustCompile(`(?m)^\s+-\s+[A-Z][A-Z0-9_]*=`).Match(raw) {
		t.Fatalf("%s uses the list form of environment (\"- KEY=value\"), which this test cannot parse; switch to KEY: value", composePath)
	}
}

// documentedKeys reads every KEY= line in an env example file, commented out or
// not — a commented entry is still a promise to the operator.
func documentedKeys(t *testing.T, path string) []string {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	key := regexp.MustCompile(`^\s*#?\s*([A-Z][A-Z0-9_]*)=`)
	seen := map[string]bool{}
	var keys []string
	for _, line := range strings.Split(string(raw), "\n") {
		m := key.FindStringSubmatch(line)
		if m == nil || seen[m[1]] {
			continue
		}
		seen[m[1]] = true
		keys = append(keys, m[1])
	}
	return keys
}

// composeEnvironment returns the `environment:` mapping of one service. It is a
// deliberately small reader for the subset compose files use here — a full YAML
// parser would be a dependency this repo does not need for one assertion.
func composeEnvironment(t *testing.T, path, service string) map[string]string {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	lines := strings.Split(string(raw), "\n")
	if len(lines) == 0 {
		t.Fatalf("%s is empty", path)
	}

	servicesIndent, serviceIndent, serviceLine := -1, -1, -1
	for i, line := range lines {
		indent, text, ok := indentAndText(line)
		if !ok {
			continue
		}
		switch {
		case servicesIndent < 0:
			if text == "services:" {
				servicesIndent = indent
			}
		case indent > servicesIndent:
			if text == service+":" {
				serviceIndent, serviceLine = indent, i
			}
		default:
			t.Fatalf("%s: no services.%s block", path, service)
		}
		if serviceLine >= 0 {
			break
		}
	}
	if serviceLine < 0 {
		t.Fatalf("%s: no services.%s block", path, service)
	}

	envIndent := -1
	for i := serviceLine + 1; i < len(lines); i++ {
		indent, text, ok := indentAndText(lines[i])
		if !ok {
			continue
		}
		if indent <= serviceIndent {
			break // left the service block
		}
		if text != "environment:" {
			continue
		}
		envIndent = indent
		out := map[string]string{}
		for j := i + 1; j < len(lines); j++ {
			keyIndent, keyText, ok := indentAndText(lines[j])
			if !ok {
				continue
			}
			if keyIndent <= envIndent {
				break // end of the mapping
			}
			name, value, found := strings.Cut(keyText, ":")
			name = strings.TrimSpace(name)
			if !found || !regexp.MustCompile(`^[A-Z][A-Z0-9_]*$`).MatchString(name) {
				continue
			}
			out[name] = strings.TrimSpace(value)
		}
		return out
	}
	t.Fatalf("%s: services.%s has no environment block", path, service)
	return nil
}

// indentAndText returns a line's indentation width and trimmed content. It skips
// blank lines, comments, and rejects tabs: compose files here are space-indented,
// and a tab would silently break the indentation arithmetic above.
func indentAndText(line string) (int, string, bool) {
	if strings.ContainsRune(line, '\t') && strings.TrimSpace(line) != "" {
		panic("compose/env files in this repo are space-indented; found a tab in: " + line)
	}
	trimmed := strings.TrimSpace(line)
	if trimmed == "" || strings.HasPrefix(trimmed, "#") {
		return 0, "", false
	}
	return len(line) - len(strings.TrimLeft(line, " ")), strings.TrimSpace(strings.TrimPrefix(trimmed, "- ")), true
}

// repoRoot walks up from the test's working directory (the package directory)
// until it finds the files under test.
func repoRoot(t *testing.T) string {
	t.Helper()
	dir, err := os.Getwd()
	if err != nil {
		t.Fatalf("getwd: %v", err)
	}
	for {
		if _, err := os.Stat(filepath.Join(dir, envDocPath)); err == nil {
			if _, err := os.Stat(filepath.Join(dir, composePath)); err == nil {
				return dir
			}
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			t.Fatalf("no directory above %s holds both %s and %s", dir, envDocPath, composePath)
		}
		dir = parent
	}
}

// TestDeployEnvContract_ParserMatchesDocker re-establishes the fidelity of the
// hand-rolled reader above against the real thing: the keys it thinks are
// forwarded must be exactly the keys `docker compose config` renders for the
// service. It runs wherever the docker CLI has the compose subcommand (put its
// path in DOCKER_BIN for a non-PATH install) and skips otherwise, so a machine
// without Docker still gets the contract check. Running it manually is the way
// to re-prove the parser after a compose rewrite:
//
//	DOCKER_BIN=$(command -v docker) go test ./e2e/ -run ParserMatchesDocker -v
func TestDeployEnvContract_ParserMatchesDocker(t *testing.T) {
	docker, err := exec.LookPath(envOr("DOCKER_BIN", "docker"))
	if err != nil {
		t.Skipf("docker CLI not found, skipping parser cross-check: %v", err)
	}
	if err := exec.Command(docker, "compose", "version").Run(); err != nil {
		t.Skipf("docker CLI has no working compose subcommand, skipping cross-check: %v", err)
	}

	root := repoRoot(t)
	// JWT_SECRET is deliberately required by the stack, so the render needs one.
	cmd := exec.Command(docker, "compose", "-f", composePath, "config")
	cmd.Dir = root
	cmd.Env = append(os.Environ(), "JWT_SECRET=parser-cross-check")
	rendered, err := cmd.Output()
	if err != nil {
		var stderr string
		if exitErr, ok := err.(*exec.ExitError); ok {
			stderr = string(exitErr.Stderr)
		}
		t.Fatalf("docker compose config failed: %v\n%s", err, stderr)
	}

	dockerKeys := environmentKeys(t, string(rendered), appServiceName)
	if len(dockerKeys) == 0 {
		t.Fatal("docker rendered no environment keys — the cross-check itself is broken, not the compose file")
	}
	mine := composeEnvironment(t, filepath.Join(root, composePath), appServiceName)

	var onlyMine, onlyDocker []string
	for key := range mine {
		if !dockerKeys[key] {
			onlyMine = append(onlyMine, key)
		}
	}
	for key := range dockerKeys {
		if _, ok := mine[key]; !ok {
			onlyDocker = append(onlyDocker, key)
		}
	}
	sort.Strings(onlyMine)
	sort.Strings(onlyDocker)
	if len(onlyMine) > 0 {
		t.Errorf("this test's reader claims these reach the container, docker disagrees: %v", onlyMine)
	}
	if len(onlyDocker) > 0 {
		t.Errorf("docker forwards these, this test's reader missed them — fix the reader, it is the basis of the contract check: %v", onlyDocker)
	}
	t.Logf("cross-checked %d forwarded keys against docker compose config", len(dockerKeys))
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

// environmentKeys reads the KEY lines of an environment block from rendered
// YAML, which compose emits with two-space indentation.
func environmentKeys(t *testing.T, rendered, service string) map[string]bool {
	t.Helper()
	out := map[string]bool{}
	inService, inEnvironment := false, false
	for _, line := range strings.Split(rendered, "\n") {
		indent := len(line) - len(strings.TrimLeft(line, " "))
		trimmed := strings.TrimSpace(line)
		switch {
		case indent == 0:
			inService, inEnvironment = false, false
		case indent == 2:
			inService = strings.TrimSpace(strings.TrimPrefix(trimmed, "- ")) == service+":"
			inEnvironment = false
		case !inService:
			// another key of the service (image, volumes, ...)
		case indent == 4:
			inEnvironment = trimmed == "environment:"
		case inEnvironment:
			if name, _, ok := strings.Cut(trimmed, ":"); ok {
				out[strings.TrimSpace(name)] = true
			}
		}
	}
	return out
}
