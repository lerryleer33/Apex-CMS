// Command cms-backend runs the Modern Headless CMS API server on Gin.
package main

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/gin-gonic/gin"

	"moderncms/internal/handlers"
	"moderncms/internal/middleware"
	"moderncms/internal/ratelimit"
	"moderncms/internal/store"
	"moderncms/internal/webhook"
)

const port = "3000"

func main() {
	// PostgreSQL persistence (auto-creates schema + seeds on first run).
	ctx := context.Background()
	pool, err := store.Connect(ctx, store.DefaultPGConfig())
	if err != nil {
		fmt.Fprintln(os.Stderr, "postgres:", err)
		os.Exit(1)
	}
	defer pool.Close()

	queries := store.NewQueries(pool)
	dispatcher := webhook.NewDispatcher(nil, queries)
	deps := &handlers.Deps{Queries: queries, Limiter: ratelimit.NewLimiter(pool), Dispatcher: dispatcher}

	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.Logger(), gin.Recovery())

	// CORS for headless consumer frontends.
	r.Use(func(c *gin.Context) {
		c.Header("Access-Control-Allow-Origin", "*")
		c.Header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		c.Header("Access-Control-Allow-Headers", "Content-Type, Authorization, x-user-role, x-user-name")
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	})

	// System & auth.
	api := r.Group("/api")
	{
		api.GET("/health", deps.Health)
		api.GET("/auth/me", deps.AuthMe)
	}

	// Collections (schema).
	col := api.Group("/collections")
	{
		col.GET("", deps.ListCollections)
		col.POST("", middleware.RequireRole(middleware.RoleAdmin), deps.CreateCollection)
		col.PUT("/:id", middleware.RequireRole(middleware.RoleAdmin), deps.UpdateCollection)
		col.DELETE("/:id", middleware.RequireRole(middleware.RoleAdmin), deps.DeleteCollection)
	}

	// Content items + batch.
	writeRole := middleware.RequireRole(middleware.RoleAdmin, middleware.RoleEditor)
	api.POST("/content/batch/status", writeRole, deps.BatchStatus)
	api.POST("/content/batch/delete", writeRole, deps.BatchDelete)
	api.POST("/content-batch/status", writeRole, deps.BatchStatus)
	api.POST("/content-batch/delete", writeRole, deps.BatchDelete)
	api.GET("/content/:collection", deps.ListContent)
	api.GET("/content/:collection/:idOrSlug", deps.GetContent)
	api.POST("/content/:collection", writeRole, deps.CreateContent)
	api.PUT("/content/:collection/:id", writeRole, deps.UpdateContent)
	api.DELETE("/content/:collection/:id", writeRole, deps.DeleteContent)

	// Webhooks.
	wh := api.Group("/webhooks")
	{
		wh.GET("", deps.ListWebhooks)
		wh.GET("/deliveries", deps.ListDeliveries)
		wh.DELETE("/deliveries", middleware.RequireRole(middleware.RoleAdmin), deps.ClearDeliveries)
		wh.POST("/mock-receiver", deps.MockReceiver)
		wh.POST("", middleware.RequireRole(middleware.RoleAdmin), deps.CreateWebhook)
		wh.PUT("/:id", middleware.RequireRole(middleware.RoleAdmin), deps.UpdateWebhook)
		wh.DELETE("/:id", middleware.RequireRole(middleware.RoleAdmin), deps.DeleteWebhook)
		wh.POST("/:id/test", middleware.RequireRole(middleware.RoleAdmin), deps.TestWebhook)
	}

	// Rate limits & API keys.
	rl := api.Group("/rate-limits")
	{
		rl.GET("/keys", deps.ListAPIKeys)
		rl.POST("/simulate", deps.SimulateRateLimit)
		rl.POST("/keys", middleware.RequireRole(middleware.RoleAdmin), deps.CreateAPIKey)
		rl.PUT("/keys/:id", middleware.RequireRole(middleware.RoleAdmin), deps.UpdateAPIKey)
		rl.DELETE("/keys/:id", middleware.RequireRole(middleware.RoleAdmin), deps.DeleteAPIKey)
		rl.POST("/keys/:id/reset", middleware.RequireRole(middleware.RoleAdmin), deps.ResetAPIKey)
	}

	// SEO.
	api.GET("/seo/sitemap.xml", deps.Sitemap)
	api.GET("/seo/robots.txt", deps.Robots)

	// AI.
	aiWrite := middleware.RequireRole(middleware.RoleAdmin, middleware.RoleEditor)
	api.POST("/ai/seo-optimize", aiWrite, deps.SEOOptimize)
	api.POST("/ai/generate-content", aiWrite, deps.GenerateContent)

	// Media.
	media := api.Group("/media")
	{
		media.GET("", deps.ListMedia)
		media.POST("/ai-alt-text", aiWrite, deps.AIAltText)
		media.POST("", aiWrite, deps.CreateMedia)
		media.PUT("/:id", aiWrite, deps.UpdateMedia)
		media.DELETE("/:id", aiWrite, deps.DeleteMedia)
		media.POST("/:id/convert-webp", aiWrite, deps.ConvertWebP)
	}

	// Static frontend: production dist/ if present.
	// The binary may run from cms-go/ or the repo root; check both.
	dist := filepath.Join("..", "dist")
	if _, err := os.Stat(filepath.Join(dist, "index.html")); err != nil {
		dist = filepath.Join(".", "dist")
	}
	if _, err := os.Stat(filepath.Join(dist, "index.html")); err == nil {
		r.Static("/assets", filepath.Join(dist, "assets"))
		r.NoRoute(func(c *gin.Context) {
			// API 404s stay JSON; everything else falls back to the SPA.
			if strings.HasPrefix(c.Request.URL.Path, "/api/") {
				c.JSON(http.StatusNotFound, gin.H{"success": false, "error": "Not found"})
				return
			}
			c.File(filepath.Join(dist, "index.html"))
		})
	} else {
		r.NoRoute(func(c *gin.Context) {
			c.JSON(http.StatusNotFound, gin.H{"success": false, "error": "Not found"})
		})
	}

	addr := fmt.Sprintf("0.0.0.0:%s", port)
	fmt.Printf("[Modern Headless CMS] Go server running on http://%s\n", addr)
	if err := r.Run(addr); err != nil {
		fmt.Fprintln(os.Stderr, "server error:", err)
		os.Exit(1)
	}
}
