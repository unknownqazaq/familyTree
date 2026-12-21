package main

import (
	"log"

	"family-tree/internal/config"
	"family-tree/internal/handlers"
	"family-tree/internal/middleware"
	"family-tree/internal/migrate"
	"family-tree/internal/repository"
	"family-tree/internal/services"

	"github.com/gin-gonic/gin"
	"github.com/jmoiron/sqlx"
	_ "github.com/lib/pq"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("Failed to load config: %v", err)
	}

	db, err := sqlx.Connect("postgres", cfg.DBDSN)
	if err != nil {
		log.Fatalf("Failed to connect to database: %v", err)
	}
	defer db.Close()

	const migrations = "migrations"
	if err := migrate.Run(db, migrations); err != nil {
		log.Fatalf("Failed to run migrations: %v", err)
	}

	// Repositories
	userRepo := repository.NewUserRepository(db)
	personRepo := repository.NewPersonRepository(db)

	// Services
	authService := services.NewAuthService(userRepo, cfg)
	personService := services.NewPersonService(personRepo)
	familyService := services.NewFamilyService(personRepo)
	treeService := services.NewTreeService(personRepo)
	backupService := services.NewBackupService(cfg, migrations)

	// Handlers
	authHandler := handlers.NewAuthHandler(authService)
	personHandler := handlers.NewPersonHandler(personService)
	familyHandler := handlers.NewFamilyHandler(familyService)
	treeHandler := handlers.NewTreeHandler(treeService)
	adminHandler := handlers.NewAdminHandler(personService, backupService)

	r := gin.Default()
	r.Use(middleware.CORSMiddleware())

	api := r.Group("/api")
	api.Use(adminHandler.HoldDuringRestore)
	{
		// Auth routes (public)
		auth := api.Group("/auth")
		{
			auth.POST("/register", authHandler.Register)
			auth.POST("/login", authHandler.Login)
			auth.POST("/refresh", authHandler.Refresh)
		}

		// Auth routes (protected)
		authProtected := api.Group("/auth")
		authProtected.Use(middleware.AuthMiddleware(cfg.JWTSecret))
		{
			authProtected.POST("/logout", authHandler.Logout)
			authProtected.GET("/me", authHandler.Me)
			authProtected.PUT("/settings", authHandler.UpdateSettings)
			authProtected.DELETE("/account", authHandler.DeleteAccount)
		}

		// Person routes
		persons := api.Group("/persons")
		persons.Use(middleware.OptionalAuth(cfg.JWTSecret))
		{
			persons.GET("/search", personHandler.SearchPersons)
			persons.GET("/:id", personHandler.GetPerson)
			persons.GET("/:id/children", personHandler.GetChildren)
			persons.GET("/:id/ancestors", personHandler.GetAncestors)
		}

		personsAuth := api.Group("/persons")
		personsAuth.Use(middleware.AuthMiddleware(cfg.JWTSecret))
		{
			personsAuth.POST("", personHandler.CreatePerson)
			personsAuth.PUT("/:id", personHandler.UpdatePerson)
			personsAuth.PUT("/:id/children/order", personHandler.ReorderChildren)
			personsAuth.DELETE("/:id", personHandler.DeletePerson)
			personsAuth.DELETE("/:id/deletion", personHandler.CancelDelete)
		}

		families := api.Group("/families")
		families.Use(middleware.AuthMiddleware(cfg.JWTSecret))
		{
			families.GET("/:id", familyHandler.GetFamily)
			families.PUT("/:id", familyHandler.SaveFamily)
		}

		requests := api.Group("/requests")
		requests.Use(middleware.AuthMiddleware(cfg.JWTSecret))
		{
			requests.GET("", familyHandler.MyRequests)
			requests.GET("/unseen", familyHandler.UnseenRequests)
			requests.PUT("/seen", familyHandler.MarkRequestsSeen)
			requests.GET("/:id", familyHandler.MyRequest)
			requests.DELETE("/:id", familyHandler.WithdrawRequest)
		}

		api.GET("/stats", treeHandler.GetStats)

		// Tree routes
		tree := api.Group("/tree")
		tree.Use(middleware.OptionalAuth(cfg.JWTSecret))
		{
			tree.GET("", treeHandler.GetFullTree)
			tree.GET("/roots", treeHandler.GetRoots)
			tree.GET("/path/:from/:to", treeHandler.FindPath)
			tree.GET("/:id", treeHandler.GetTree)
		}

		// Admin routes
		admin := api.Group("/admin")
		admin.Use(middleware.AuthMiddleware(cfg.JWTSecret))
		admin.Use(middleware.RoleMiddleware("admin", "staff"))
		{
			admin.GET("/pending", adminHandler.GetPending)
			admin.PUT("/publish/:id", adminHandler.Publish)
			admin.PUT("/reject/:id", adminHandler.Reject)
			admin.GET("/moderation/counts", adminHandler.GetModerationCounts)
			admin.GET("/edits", adminHandler.GetEdits)
			admin.PUT("/edits/:id/accept", adminHandler.AcceptEdit)
			admin.PUT("/edits/:id/revert", adminHandler.RevertEdit)
			admin.GET("/deletions", adminHandler.GetDeletions)
			admin.PUT("/deletions/:id/approve", adminHandler.ApproveDelete)
			admin.PUT("/deletions/:id/refuse", adminHandler.RefuseDelete)
			admin.GET("/requests", familyHandler.OpenRequests)
			admin.PUT("/requests/:id", familyHandler.DecideRequest)
			admin.GET("/recent-persons", adminHandler.GetRecentPersons)
			admin.POST("/backup", adminHandler.CreateBackup)
			admin.GET("/backups", adminHandler.ListBackups)
			// Replaces the whole database: not for staff.
			admin.POST("/restore/:name", middleware.RoleMiddleware("admin"), adminHandler.Restore)
		}
	}

	port := cfg.ServerPort
	log.Printf("Server starting on port %s", port)
	if err := r.Run(":" + port); err != nil {
		log.Fatalf("Failed to start server: %v", err)
	}
}
