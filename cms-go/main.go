// Command cms-backend runs the Modern Headless CMS API server on Gin.
package main

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/configcheck"
	"moderncms/internal/handlers"
	"moderncms/internal/introspect"
	"moderncms/internal/mail"
	"moderncms/internal/middleware"
	"moderncms/internal/oauth"
	"moderncms/internal/ratelimit"
	"moderncms/internal/scheduler"
	"moderncms/internal/storage"
	"moderncms/internal/store"
	"moderncms/internal/webhook"
)

// defaultPort is used when PORT is not set. Hosting platforms (Dokploy and
// friends) inject PORT, so it must stay overridable.
const defaultPort = "3000"

func listenPort() string {
	if p := strings.TrimSpace(os.Getenv("PORT")); p != "" {
		return p
	}
	return defaultPort
}

func main() {
	ctx := context.Background()

	// Say which database is being contacted, and which source chose it. A
	// DATABASE_URL in the platform silently outranks the Compose default, so
	// this line is the difference between "the app ignored the bundled db" and
	// an afternoon of guessing. Only the host is printed — a DSN carries the
	// password.
	if dsn := strings.TrimSpace(os.Getenv("DATABASE_URL")); dsn != "" {
		fmt.Printf("[Modern Headless CMS] db: DATABASE_URL is set — connecting to host %q (the bundled db service is not used)\n", store.DSNHost(dsn))
	} else {
		fmt.Println("[Modern Headless CMS] db: using the PG* variables (default: the bundled db service)")
	}

	// Configuration is judged as a whole, before anything is opened. Boot used to
	// stop at the first broken setting, which cost one rebuild per problem: an
	// operator removed a placeholder DATABASE_URL, redeployed, hit a missing
	// S3_BUCKET, redeployed again. This reports the whole set so a single deploy
	// can fix all of it.
	if problems := configcheck.Env(); len(problems) > 0 {
		configcheck.Report(os.Stderr, problems, "configuration check")
		if configcheck.HasFatal(problems) {
			os.Exit(1)
		}
	}

	// The subsystems below are opened independently and their failures are
	// collected rather than acted on one at a time: a database that is down says
	// nothing about whether the media bucket exists or whether the mail sender is
	// configured, and an operator should learn all of it from one boot.
	var failures []configcheck.Problem

	// PostgreSQL persistence (auto-creates schema + seeds on first run).
	pool, err := store.Connect(ctx, store.DefaultPGConfig())
	if err != nil {
		failures = append(failures, configcheck.Fatal("postgres", err.Error(), ""))
	} else {
		defer pool.Close()
	}

	// Media backend: local disk by default, any S3-compatible bucket with
	// STORAGE_DRIVER=s3. Misconfiguration fails here, at boot, rather than on the
	// first upload.
	mediaStore, err := storage.NewFromEnv()
	if err != nil {
		failures = append(failures, configcheck.Fatal("storage", err.Error(), ""))
	}

	// Transactional email. Resend when RESEND_API_KEY is set; otherwise
	// password-reset links are written to this log, which the boot line states
	// plainly so a misconfigured deployment is obvious.
	mailSender, err := mail.FromEnv()
	if err != nil {
		failures = append(failures, configcheck.Fatal("mail", err.Error(), ""))
	}

	if len(failures) > 0 {
		configcheck.Report(os.Stderr, failures, "startup")
		os.Exit(1)
	}

	fmt.Printf("[Modern Headless CMS] media storage driver: %s\n", mediaStore.Kind())
	if mailSender == nil {
		fmt.Println("[Modern Headless CMS] mail: RESEND_API_KEY is not set — password-reset links are written to this log")
	} else {
		fmt.Printf("[Modern Headless CMS] mail: password-reset links are emailed through %s\n", mailSender.Kind())
	}

	queries := store.NewQueries(pool)
	dispatcher := webhook.NewDispatcher(queries)

	// Frontend schema scanner: fetches a URL the Admin supplies and proposes a
	// schema. The private-address guard is on unless INTROSPECT_ALLOW_PRIVATE=1
	// is set, which is meant for local fixtures only.
	scanner := introspect.NewScanner(introspect.ConfigFromEnv())
	if scanner.Fetcher().AllowPrivateHosts() {
		fmt.Println("[Modern Headless CMS] INTROSPECT_ALLOW_PRIVATE=1 — the scanner will fetch private addresses (dev only)")
	}

	deps := &handlers.Deps{
		Queries:    queries,
		Limiter:    ratelimit.NewLimiter(pool),
		Dispatcher: dispatcher,
		Storage:    mediaStore,
		Introspect: scanner,
		Mail:       mailSender,
		OAuth:      oauth.FromEnv(),
	}

	// Background scheduler: publishes drafts whose publish_at has passed.
	schedCtx, schedCancel := context.WithCancel(context.Background())
	defer schedCancel()
	go scheduler.New(queries, dispatcher, 15*time.Second).Run(schedCtx)

	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	// Forwarded headers are only believable from a proxy the operator
	// names. Gin trusts every proxy by default, which makes ClientIP (and
	// therefore auth throttling) spoofable with one header. Behind
	// Dokploy/Traefik set TRUSTED_PROXIES to the proxy address or CIDR.
	if v := strings.TrimSpace(os.Getenv("TRUSTED_PROXIES")); v != "" {
		proxies := strings.Split(v, ",")
		for i := range proxies {
			proxies[i] = strings.TrimSpace(proxies[i])
		}
		if err := r.SetTrustedProxies(proxies); err != nil {
			fmt.Fprintf(os.Stderr, "[Modern Headless CMS] TRUSTED_PROXIES %q is not usable (%v); forwarded headers stay untrusted\n", v, err)
			_ = r.SetTrustedProxies(nil)
		}
	} else {
		_ = r.SetTrustedProxies(nil)
	}
	r.Use(gin.Logger(), gin.Recovery())
	r.Use(middleware.PublicCache(), middleware.Gzip())

	// CORS for headless consumer frontends + header identifikasi CMS.
	r.Use(func(c *gin.Context) {
		c.Header("X-CMS", "Apex CMS 1.2.0")
		c.Header("Access-Control-Allow-Origin", "*")
		c.Header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		c.Header("Access-Control-Allow-Headers", "Content-Type, Authorization, x-user-role, x-user-name")
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	})

	// Uploaded media is served under /uploads/.
	//   local driver → straight from disk (UPLOAD_DIR, default ./uploads)
	//   s3 driver    → streamed from the bucket, so a private bucket works and
	//                  URLs written while on the local driver keep resolving
	if _, isObjectStore := mediaStore.(storage.Opener); isObjectStore {
		proxy := handlers.UploadProxy(mediaStore)
		r.GET("/uploads/*key", proxy)
		r.HEAD("/uploads/*key", proxy)
	} else if local, isLocal := mediaStore.(*storage.LocalStore); isLocal {
		// Serve exactly the directory uploads are written to: honouring
		// UPLOAD_DIR in one place and hardcoding it in the other would make
		// media 404 whenever the two disagreed. File-by-file, never a
		// directory listing.
		serve := handlers.ServeUploads(local.Dir)
		r.GET("/uploads/*key", serve)
		r.HEAD("/uploads/*key", serve)
	} else {
		serve := handlers.ServeUploads("uploads")
		r.GET("/uploads/*key", serve)
		r.HEAD("/uploads/*key", serve)
	}

	// Authenticate every request: an API key authenticates as a named,
	// scoped principal (its role bounds what it may do and its
	// allowed_collections bounds which content it may touch), and a Bearer JWT
	// attaches the per-user role. Order matters — a key is not a JWT, so key
	// auth runs first. Dev-only header trust can be re-enabled for e2e suites
	// with DEV_HEADER_AUTH=1 (ignored as soon as JWT_SECRET is set).
	r.Use(middleware.APIKeyAuth(deps.Limiter))
	r.Use(middleware.AuthRequired(func(ctx context.Context, userID string) (*middleware.SessionUser, error) {
		u, err := queries.GetUserByID(ctx, userID)
		if err != nil {
			// pgx no-rows and friends all mean the same thing here: the
			// account behind this token is not there anymore. A database
			// outage also lands here, but then every other query fails too.
			return nil, middleware.ErrSessionUserGone
		}
		return &middleware.SessionUser{
			ID: u.ID, Name: u.Name, Email: u.Email, Role: u.Role,
			WorkspaceID: u.WorkspaceID, SessionVersion: u.SessionVersion,
		}, nil
	}))

	// OAuth 2.1 authorization server for MCP marketplace clients.
	r.GET("/.well-known/oauth-authorization-server", deps.OAuthDiscovery)
	r.GET("/.well-known/oauth-protected-resource", deps.OAuthProtectedResource)
	r.GET("/.well-known/oauth-protected-resource/api/mcp", deps.OAuthProtectedResource)
	r.POST("/oauth/register", middleware.AuthAttemptThrottle(20), deps.OAuthRegister)
	r.POST("/oauth/token", middleware.AuthAttemptThrottle(30), deps.OAuthToken)

	// System & auth.
	api := r.Group("/api")
	{
		api.GET("/health", deps.Health)
		api.GET("/oauth/authorize-info", deps.OAuthAuthorizeInfo)
		api.POST("/oauth/authorize", deps.OAuthAuthorizeApprove)
		authGroup := api.Group("/auth")
		{
			authGroup.POST("/register", middleware.AuthAttemptThrottle(20), deps.Register)
			authGroup.POST("/verify-email", middleware.AuthAttemptThrottle(30), deps.VerifyEmail)
			authGroup.POST("/resend-verification", middleware.AuthAttemptThrottle(10), deps.ResendVerification)
			authGroup.POST("/login", middleware.LoginThrottle(), deps.Login)
			// Password recovery (public by necessity): forgot mints a single-use
			// link, reset spends it. Both answer without revealing accounts.
			authGroup.POST("/forgot-password", middleware.AuthAttemptThrottle(10), deps.ForgotPassword)
			authGroup.POST("/reset-password", middleware.AuthAttemptThrottle(30), deps.ResetPassword)
			// Social sign-in (Google / GitHub). Start sends the browser to
			// the provider, callback resolves the identity and hands the SPA
			// a single-use code, exchange spends that code for a session JWT.
			authGroup.GET("/oauth/:provider/start", middleware.AuthAttemptThrottle(30), deps.OAuthStart)
			authGroup.GET("/oauth/:provider/callback", middleware.AuthAttemptThrottle(30), deps.OAuthCallback)
			authGroup.POST("/oauth/exchange", middleware.AuthAttemptThrottle(30), deps.OAuthExchange)
			authGroup.GET("/me", deps.Me)
			authGroup.PUT("/password", deps.ChangePassword)
			authGroup.POST("/mfa/setup", deps.MFASetup)
			authGroup.POST("/mfa/enable", deps.MFAEnable)
			authGroup.POST("/mfa/disable", deps.MFADisable)
			authGroup.POST("/invites", middleware.RequireRole(middleware.RoleAdmin), deps.CreateInvite)
			authGroup.GET("/invites", middleware.RequireRole(middleware.RoleAdmin), deps.ListInvites)
			authGroup.DELETE("/invites/:id", middleware.RequireRole(middleware.RoleAdmin), deps.DeleteInvite)
			authGroup.GET("/users", middleware.RequireRole(middleware.RoleAdmin), deps.ListUsers)
			authGroup.PUT("/users/:id/role", middleware.RequireRole(middleware.RoleAdmin), deps.UpdateUserRole)
			authGroup.DELETE("/users/:id", middleware.RequireRole(middleware.RoleAdmin), deps.DeleteUser)
		}
	}

	// Settings: what an operator chose in the studio, as opposed to what the
	// deployment's environment was built with. Admin-only throughout — these
	// routes read or write a billable provider credential, even though the
	// credential itself never travels back out.
	settings := api.Group("/settings")
	{
		settings.GET("/ai", middleware.RequireRole(middleware.RoleAdmin), deps.AISettingsGet)
		settings.PUT("/ai", middleware.RequireRole(middleware.RoleAdmin), deps.AISettingsUpdate)
		settings.DELETE("/ai", middleware.RequireRole(middleware.RoleAdmin), deps.AISettingsDelete)
		settings.POST("/ai/test", middleware.RequireRole(middleware.RoleAdmin), deps.AISettingsTest)
		settings.GET("/ai/models", middleware.RequireRole(middleware.RoleAdmin), deps.AISettingsModels)
	}

	// Schema import: scans a deployed frontend and proposes a schema. Admin
	// only, and read-only — applying a proposal goes through POST /collections
	// so schema mutation has a single code path.
	intro := api.Group("/introspect")
	{
		intro.POST("/scan", middleware.RequireRole(middleware.RoleAdmin), deps.IntrospectScan)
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
	api.GET("/content", deps.ListAllContentItems)
	api.GET("/content/:collection", deps.ListContent)
	api.GET("/content/:collection/:idOrSlug", deps.GetContent)
	api.POST("/content/:collection", writeRole, deps.CreateContent)
	api.PUT("/content/:collection/:id", writeRole, deps.UpdateContent)
	api.DELETE("/content/:collection/:id", writeRole, deps.DeleteContent)
	api.POST("/content/:collection/:id/review", middleware.RequireRole(middleware.RoleAdmin), deps.ReviewContent)
	api.GET("/audit-log", middleware.RequireRole(middleware.RoleAdmin), deps.ListAudit)
	// Revision history (registered as separate subtrees so the :idOrSlug
	// route above cannot swallow the literal "revisions" segment).
	api.GET("/revisions/:collection/:id", writeRole, deps.ListRevisions)
	api.POST("/revisions/:collection/:id/:revisionId/restore", writeRole, deps.RestoreRevision)

	// Trash: soft-deleted content stays recoverable until purged.
	api.GET("/trash", writeRole, deps.ListTrash)
	api.POST("/trash/empty", middleware.RequireRole(middleware.RoleAdmin), deps.EmptyTrash)
	api.POST("/trash/purge-expired", writeRole, deps.PurgeExpiredTrash)
	api.POST("/trash/:id/restore", writeRole, deps.RestoreFromTrash)
	api.DELETE("/trash/:id", writeRole, deps.PurgeTrashItem)

	// Webhooks.
	wh := api.Group("/webhooks")
	{
		wh.GET("", middleware.RequireRole(middleware.RoleAdmin), deps.ListWebhooks)
		wh.GET("/deliveries", middleware.RequireRole(middleware.RoleAdmin), deps.ListDeliveries)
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
		rl.GET("/keys", middleware.RequireRole(middleware.RoleAdmin), deps.ListAPIKeys)
		rl.POST("/simulate", middleware.RequireRole(middleware.RoleAdmin), deps.SimulateRateLimit)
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
	api.POST("/ai/translate", aiWrite, deps.TranslateContent)

	// Model Context Protocol. The same content, exposed to agents as tools.
	// Key-only on purpose: a machine caller is identified by its key, and the
	// tools it is offered are built from that key's role — a viewer key gets
	// read tools that refuse to write.
	api.GET("/keys/whoami", middleware.APIKeyRequired(), deps.APIKeyWhoAmI)
	api.Any("/mcp", middleware.APIKeyRequired(), handlers.MCPHandler(r, handlers.Version()))

	// Media.
	media := api.Group("/media")
	{
		media.GET("", middleware.RequireAuthenticated(), deps.ListMedia)
		media.GET("/transform", deps.TransformMedia)
		media.POST("/ai-alt-text", aiWrite, deps.AIAltText)
		media.POST("/upload", aiWrite, deps.UploadMedia)
		media.POST("/import", aiWrite, deps.ImportMedia)
		media.POST("", aiWrite, deps.CreateMedia)
		media.PUT("/:id", aiWrite, deps.UpdateMedia)
		media.DELETE("/:id", aiWrite, deps.DeleteMedia)
		media.POST("/:id/convert-webp", aiWrite, deps.ConvertWebP)
	}

	// Backup: whole-workspace export/import is an operator action.
	perms := api.Group("/permissions", middleware.RequireRole(middleware.RoleAdmin))
	{
		perms.GET("", deps.ListPermissions)
		perms.PUT("", deps.SavePermission)
	}

	hooks := api.Group("/hooks", middleware.RequireRole(middleware.RoleAdmin))
	{
		hooks.GET("", deps.ListHooks)
		hooks.POST("", deps.CreateHook)
		hooks.PUT("/:id", deps.UpdateHook)
		hooks.DELETE("/:id", deps.DeleteHook)
	}

	backup := api.Group("/backup", middleware.RequireRole(middleware.RoleAdmin))
	{
		backup.GET("/export", deps.ExportBackup)
		backup.POST("/import", deps.ImportBackup)
	}

	// Forms: public submit endpoint plus the studio inbox. The submit
	// route is throttled per IP like the other public write surfaces.
	api.POST("/forms/:form", middleware.AuthAttemptThrottle(20), deps.SubmitForm)
	inbox := api.Group("/form-submissions", aiWrite)
	{
		inbox.GET("", deps.ListFormSubmissions)
		inbox.PUT("/:id", deps.UpdateFormSubmission)
		inbox.DELETE("/:id", deps.DeleteFormSubmission)
	}

	// Comments: public submit/list per item, moderation queue for editors.
	api.POST("/comments/:collection/:slug", middleware.AuthAttemptThrottle(20), deps.SubmitComment)
	api.GET("/comments/:collection/:slug", deps.ListPublicComments)
	api.POST("/graphql", deps.GraphQL)
	api.POST("/analytics/view", middleware.AuthAttemptThrottle(120), deps.RecordView)
	api.GET("/analytics/summary", aiWrite, deps.AnalyticsSummary)

	comments := api.Group("/comments", aiWrite)
	{
		comments.GET("", deps.ListComments)
		comments.PUT("/:id", deps.UpdateComment)
		comments.DELETE("/:id", deps.DeleteComment)
	}

	// Static frontend: production dist/ if present.
	// The binary may run from cms-go/ or the repo root; check both.
	dist := filepath.Join("..", "dist")
	if _, err := os.Stat(filepath.Join(dist, "index.html")); err != nil {
		dist = filepath.Join(".", "dist")
	}
	if _, err := os.Stat(filepath.Join(dist, "index.html")); err == nil {
		r.Static("/assets", filepath.Join(dist, "assets"))
		// Everything else in dist/ is reachable at the site root, the way Vite
		// serves public/ in dev. Without this a file dropped into public/ (the
		// favicon, robots.txt, a web manifest) 404s in production, because the
		// fallback below treats any path containing a dot as a missing asset.
		// index.html stays out: the fallback owns the shell.
		if entries, err := os.ReadDir(dist); err == nil {
			for _, e := range entries {
				if e.IsDir() || e.Name() == "index.html" {
					continue
				}
				r.StaticFile("/"+e.Name(), filepath.Join(dist, e.Name()))
			}
		}
		r.NoRoute(func(c *gin.Context) {
			// API 404s stay JSON; everything else falls back to the SPA.
			if strings.HasPrefix(c.Request.URL.Path, "/api/") {
				c.JSON(http.StatusNotFound, gin.H{"success": false, "error": "Not found"})
				return
			}
			// Paths that look like files (media, JS, images...) that no longer
			// exist must 404 — serving the SPA shell for them breaks caching and
			// makes deleted uploads indistinguishable from live ones.
			p := c.Request.URL.Path
			if strings.Contains(filepath.Base(p), ".") && !strings.HasSuffix(p, "/") {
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

	// Bind explicitly so the log shows the address actually served. A bare
	// r.Run(addr) would print the requested address even when the OS picked a
	// different port (PORT=0), which makes hosting problems hard to diagnose.
	ln, err := net.Listen("tcp", fmt.Sprintf("0.0.0.0:%s", listenPort()))
	if err != nil {
		fmt.Fprintln(os.Stderr, "listen:", err)
		os.Exit(1)
	}
	fmt.Printf("[Modern Headless CMS] Go server listening on http://%s\n", ln.Addr().String())
	if err := http.Serve(ln, r); err != nil {
		fmt.Fprintln(os.Stderr, "server error:", err)
		os.Exit(1)
	}
}
