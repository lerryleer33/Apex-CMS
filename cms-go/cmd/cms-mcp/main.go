// Command cms-mcp serves a CMS as an MCP server over stdio, so a local MCP
// client — Claude Desktop, Cursor, Claude Code — can read and write content in
// a deployment it reaches over HTTP.
//
// It is a thin client: every tool call becomes an API request carrying
// CMS_API_KEY, which means the key's role and collection scope decide what the
// agent can do, exactly as they do for any other API caller. Nothing is
// privileged by virtue of running on the operator's laptop.
//
//	export CMS_URL="https://cms.example.com"
//	export CMS_API_KEY="cms_live_…"
//	cms-mcp
//
// For a client that launches it (Claude Desktop, Cursor), configure:
//
//	{
//	  "mcpServers": {
//	    "apex-cms": {
//	      "command": "cms-mcp",
//	      "env": { "CMS_URL": "https://cms.example.com", "CMS_API_KEY": "cms_live_…" }
//	    }
//	  }
//	}
package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"

	"moderncms/internal/mcp"
)

// version is reported to the MCP client during initialization. It tracks the
// CMS release the tools were written against.
const version = "1.2.0"

func main() {
	// stdout carries the protocol, so every diagnostic must go to stderr.
	// A stray line on stdout corrupts the JSON-RPC stream.
	log.SetOutput(os.Stderr)
	log.SetFlags(0)

	baseURL := strings.TrimSpace(os.Getenv("CMS_URL"))
	if baseURL == "" {
		baseURL = "http://localhost:3000"
	}
	key := strings.TrimSpace(os.Getenv("CMS_API_KEY"))
	if key == "" {
		log.Fatal("CMS_API_KEY is required. Create one in the studio (API tab), " +
			"give it the editor role if content must change, and export it here.")
	}

	backend := &mcp.HTTPBackend{BaseURL: baseURL, Key: key, Client: &http.Client{Timeout: 60 * time.Second}}

	// Learn who this key is before speaking the protocol: the client only
	// reports "server exited" when a handshake never happens, which tells the
	// operator nothing about the actual problem.
	identity, err := whoAmI(backend)
	if err != nil {
		log.Fatalf("CMS_API_KEY was rejected by %s: %v", baseURL, err)
	}
	log.Printf("apex-cms: connected to %s as %q (%s)", baseURL, identity.Name, identity.Role)
	if !identity.CanWrite() {
		log.Printf("apex-cms: this key is read-only, so write tools will refuse")
	}

	server := mcp.NewServer(backend, identity, version)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := server.Run(ctx, &sdkmcp.StdioTransport{}); err != nil && ctx.Err() == nil {
		log.Fatalf("apex-cms: server stopped: %v", err)
	}
}

// whoAmI asks the deployment which key this is.
func whoAmI(backend *mcp.HTTPBackend) (mcp.Identity, error) {
	env, err := backend.Call(context.Background(), http.MethodGet, "/api/keys/whoami", nil)
	if err != nil {
		return mcp.Identity{}, err
	}
	var who struct {
		KeyID string `json:"keyId"`
		Name  string `json:"name"`
		Role  string `json:"role"`
	}
	if err := json.Unmarshal(env.Data, &who); err != nil {
		return mcp.Identity{}, err
	}
	return mcp.Identity{KeyID: who.KeyID, Name: who.Name, Role: who.Role}, nil
}
