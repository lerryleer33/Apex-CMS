package handlers

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"
	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"

	"moderncms/internal/mcp"
	"moderncms/internal/middleware"
)

// The MCP transport only receives an *http.Request, while the authenticated
// identity lives in the gin context. These keys carry one to the other.
type mcpIdentityKey struct{}

type mcpKeySecretKey struct{}

// MCPHandler serves the Model Context Protocol over streamable HTTP at
// /api/mcp.
//
// engine is this server's own router: tools call the API in-process instead of
// through a loopback socket, so there is no second port to expose, no TLS
// certificate to trust twice, and every middleware still applies.
func MCPHandler(engine http.Handler, version string) gin.HandlerFunc {
	sessions := sdkmcp.NewStreamableHTTPHandler(
		func(r *http.Request) *sdkmcp.Server {
			id, _ := r.Context().Value(mcpIdentityKey{}).(mcp.Identity)
			key, _ := r.Context().Value(mcpKeySecretKey{}).(string)
			backend := &mcp.LocalBackend{Handler: engine, Key: key}
			return mcp.NewServer(backend, id, version)
		},
		&sdkmcp.StreamableHTTPOptions{
			// Stateless: every request carries its own API key and builds the
			// server that key is allowed to use. A session identifier is then
			// not a bearer credential, so one key's session can never be
			// resumed by another key.
			Stateless: true,
			// Tools here answer in milliseconds; a JSON body is what curl,
			// the e2e suite and most clients can read directly.
			JSONResponse: true,
		})

	return func(c *gin.Context) {
		id, _ := c.Get("user")
		user, _ := id.(middleware.UserContext)
		ctx := context.WithValue(c.Request.Context(), mcpIdentityKey{}, mcp.Identity{
			KeyID: user.ID,
			Name:  user.Name,
			Role:  user.Role,
		})
		ctx = context.WithValue(ctx, mcpKeySecretKey{}, middleware.PresentedKey(c))
		sessions.ServeHTTP(c.Writer, c.Request.WithContext(ctx))
	}
}

// APIKeyWhoAmI mirrors GET /api/keys/whoami: the identity and quota of the key
// that made the request.
//
// It exists so a client that has only a key can learn what that key may do.
// The stdio MCP server calls it at startup: an MCP client shows nothing but
// "failed to connect" when a server exits, so the diagnosis — wrong key, wrong
// deployment, read-only key — has to happen before the protocol channel opens.
func (d *Deps) APIKeyWhoAmI(c *gin.Context) {
	raw, _ := c.Get("user")
	user, _ := raw.(middleware.UserContext)

	keys, err := d.Queries.ListAPIKeys(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	for _, k := range keys {
		if k.ID != user.ID {
			continue
		}
		ok(c, gin.H{
			"keyId":              k.ID,
			"name":               k.Name,
			"role":               k.Role,
			"environment":        k.Environment,
			"allowedCollections": k.AllowedCollections,
			"enabled":            k.Enabled,
			"rateLimit": gin.H{
				"perMinute": k.RequestsPerMinute,
				"perHour":   k.RequestsPerHour,
				"perDay":    k.RequestsPerDay,
			},
			"usage": k.CurrentUsage,
		}, nil)
		return
	}
	// Authenticated but no longer present: the key was deleted between the
	// middleware check and this read.
	fail(c, http.StatusUnauthorized, "This API key no longer exists.")
}
