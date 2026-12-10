package router

import (
	"os"
	"path/filepath"
	"strings"
	"time"

	"catat-keuangan-backend/internal/config"
	"catat-keuangan-backend/internal/handler"
	"catat-keuangan-backend/internal/middleware"
	"catat-keuangan-backend/internal/service"
	"catat-keuangan-backend/internal/util"

	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func Setup(db *gorm.DB) *gin.Engine {
	if config.AppConfig.AppEnv == "production" {
		gin.SetMode(gin.ReleaseMode)
	}

	r := gin.New()
	r.Use(gin.Logger())
	r.Use(gin.Recovery())
	r.Use(middleware.SecurityHeaders())

	// CORS from .env
	r.Use(cors.New(cors.Config{
		AllowOrigins:     config.AppConfig.CORSOrigins,
		AllowMethods:     []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowHeaders:     []string{"Origin", "Content-Type", "Authorization"},
		AllowCredentials: true,
	}))

	// Rate limiting per security-standards Rule 1
	generalLimiter := middleware.NewRateLimiter(config.AppConfig.RateLimitMax, time.Duration(config.AppConfig.RateLimitWindowMinutes)*time.Minute)
	authLimiter := middleware.NewRateLimiter(config.AppConfig.AuthRateLimitMax, time.Duration(config.AppConfig.RateLimitWindowMinutes)*time.Minute)

	// Apply general rate limit to all API routes
	r.Use(generalLimiter.Middleware())

	// Services
	authService := service.NewAuthService(db)
	turnstileService := service.NewTurnstileService(config.AppConfig.TurnstileSecretKey)

	// Handlers
	healthHandler := handler.NewHealthHandler()
	authHandler := handler.NewAuthHandler(authService, turnstileService)
	googleAuthHandler := handler.NewGoogleAuthHandler(db, authService, turnstileService)
	transactionHandler := handler.NewTransactionHandler(db)
	categoryHandler := handler.NewCategoryHandler(db)
	walletHandler := handler.NewWalletHandler(db)
	debtHandler := handler.NewDebtHandler(db)
	obligationHandler := handler.NewObligationHandler(db)
	budgetHandler := handler.NewBudgetHandler(db)
	aiHandler := handler.NewAIHandler(db)
	passwordResetService := service.NewPasswordResetService(db)
	passwordResetHandler := handler.NewPasswordResetHandler(passwordResetService)

	// Health check (no auth)
	r.GET("/health", healthHandler.Health)

	// API v1 routes
	v1 := r.Group("/api/v1")
	v1.Use(middleware.Gzip())
	{
		// Auth (no auth required, stricter rate limit)
		auth := v1.Group("/auth")
		auth.Use(authLimiter.Middleware())
		{
			auth.POST("/register", authHandler.Register)
			auth.POST("/login", authHandler.Login)
			auth.POST("/refresh", authHandler.Refresh)
			auth.POST("/google", googleAuthHandler.GoogleLogin)
			auth.POST("/forgot-password", passwordResetHandler.ForgotPassword)
			auth.POST("/verify-otp", passwordResetHandler.VerifyOTP)
			auth.POST("/reset-password", passwordResetHandler.ResetPassword)
		}

		// Protected routes
		protected := v1.Group("")
		protected.Use(middleware.AuthMiddleware())
		{
			// Auth (requires auth)
			protected.POST("/auth/logout", authHandler.Logout)
			protected.GET("/auth/me", authHandler.Me)

			// Transactions
			protected.GET("/transactions", transactionHandler.List)
			protected.POST("/transactions", transactionHandler.Create)
			protected.POST("/transactions/import", transactionHandler.ImportTransactions)
			protected.PUT("/transactions/:id", transactionHandler.Update)
			protected.DELETE("/transactions/:id", transactionHandler.Delete)

			// Categories
			protected.GET("/categories", categoryHandler.List)
			protected.POST("/categories", categoryHandler.Create)
			protected.PUT("/categories/:id", categoryHandler.Update)
			protected.DELETE("/categories/:id", categoryHandler.Delete)

			// Wallets
			protected.GET("/wallets", walletHandler.List)
			protected.POST("/wallets", walletHandler.Create)
			protected.POST("/wallets/transfer", walletHandler.Transfer)
			protected.POST("/wallets/:id/adjust", walletHandler.Adjust)
			protected.GET("/wallets/:id/mutations", walletHandler.Mutations)
			protected.PUT("/wallets/:id", walletHandler.Update)
			protected.DELETE("/wallets/:id", walletHandler.Delete)

			// Debts
			protected.GET("/debts", debtHandler.List)
			protected.POST("/debts", debtHandler.Create)
			protected.PUT("/debts/:id", debtHandler.Update)
			protected.DELETE("/debts/:id", debtHandler.Delete)

			// Obligations
			protected.GET("/obligations", obligationHandler.List)
			protected.POST("/obligations", obligationHandler.Create)
			protected.PUT("/obligations/:id", obligationHandler.Update)
			protected.DELETE("/obligations/:id", obligationHandler.Delete)
			protected.GET("/obligations/:id/checklist", obligationHandler.ListChecklist)
			protected.POST("/obligations/:id/checklist", obligationHandler.TogglePeriod)

			// Budgets
			protected.GET("/budgets", budgetHandler.List)
			protected.POST("/budgets", budgetHandler.Set)
			protected.DELETE("/budgets/:id", budgetHandler.Delete)

			// AI
			ai := protected.Group("/ai", func(c *gin.Context) {
				c.Header("Cache-Control", "private, no-store")
				c.Writer.Header().Add("Vary", "Authorization")
				c.Next()
			})
			ai.GET("/sessions", aiHandler.ListSessions)
			ai.POST("/sessions", aiHandler.CreateSession)
			ai.DELETE("/sessions/:id", aiHandler.DeleteSession)
			ai.GET("/sessions/:id/messages", aiHandler.GetMessages)
			ai.POST("/chat", aiHandler.Chat)
			ai.POST("/parse-transaction", aiHandler.ParseTransaction)
			ai.GET("/config", aiHandler.GetAIConfig)
			ai.PUT("/config", aiHandler.UpdateAIConfig)
			ai.GET("/insight", aiHandler.GetInsight)
			ai.POST("/insight/refresh", aiHandler.RefreshInsight)
		}
	}

	// Serve frontend hashed assets with long cache (Vite adds content hash to filenames)
	r.Static("/assets", "./dist/assets")
	r.Use(func(c *gin.Context) {
		if strings.HasPrefix(c.Request.URL.Path, "/assets/") {
			c.Header("Cache-Control", "public, max-age=31536000, immutable")
		}
		c.Next()
	})

	// SPA fallback: serve static files from dist/ or index.html for client routes
	r.NoRoute(func(c *gin.Context) {
		path := c.Request.URL.Path

		// Don't serve index.html for API routes
		if len(path) >= 4 && path[:4] == "/api" {
			util.Error(c, 404, "Route not found")
			return
		}

		// Try to serve the file from dist/ (handles sw.js, manifest.webmanifest, logo.png, etc.)
		// Security: clean path to prevent path traversal (e.g. /../../../etc/passwd)
		cleanPath := filepath.Clean("./dist" + path)
		if strings.HasPrefix(cleanPath, "dist") || strings.HasPrefix(cleanPath, "dist"+string(filepath.Separator)) {
			if info, err := os.Stat(cleanPath); err == nil && !info.IsDir() {
				// Root static files (sw.js, manifest, etc.) — short cache
				c.Header("Cache-Control", "no-cache")
				c.File(cleanPath)
				return
			}
		}

		// Fallback to index.html for SPA client-side routing (no cache)
		c.Header("Cache-Control", "no-cache, no-store, must-revalidate")
		c.Header("Pragma", "no-cache")
		c.Header("Expires", "0")
		c.File("./dist/index.html")
	})

	return r
}
