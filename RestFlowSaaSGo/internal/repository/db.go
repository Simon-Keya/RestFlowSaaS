package repository

import (
	"context"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/restflow/api-go/internal/config"
)

// NewPool creates a production-ready pgx connection pool.
//
// Supabase (and most managed Postgres) expose a PgBouncer pooler. PgBouncer in
// transaction mode does NOT support prepared statements. pgx defaults to
// prepared statements, which causes intermittent query failures (often 500s).
// We force simple protocol so every query is self-contained.
func NewPool(ctx context.Context, cfg *config.Config) (*pgxpool.Pool, error) {
	dbURL := cfg.DatabaseURL
	if cfg.IsProduction() && !strings.Contains(dbURL, "sslmode=") {
		if strings.Contains(dbURL, "?") {
			dbURL += "&sslmode=require"
		} else {
			dbURL += "?sslmode=require"
		}
	}

	poolCfg, err := pgxpool.ParseConfig(dbURL)
	if err != nil {
		return nil, fmt.Errorf("parse database url: %w", err)
	}

	// Critical for Supabase / PgBouncer transaction pooler
	poolCfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol

	// Stay small: Nest + Go share the same Supabase connection budget
	poolCfg.MaxConns = 8
	poolCfg.MinConns = 1
	poolCfg.MaxConnLifetime = 30 * time.Minute
	poolCfg.MaxConnIdleTime = 5 * time.Minute
	poolCfg.HealthCheckPeriod = 30 * time.Second

	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		return nil, fmt.Errorf("create pool: %w", err)
	}

	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping database: %w", err)
	}

	return pool, nil
}

// NewWorkerPool is a smaller pool for background jobs so POS/API keep headroom.
func NewWorkerPool(ctx context.Context, cfg *config.Config) (*pgxpool.Pool, error) {
	dbURL := cfg.DatabaseURL
	if cfg.IsProduction() && !strings.Contains(dbURL, "sslmode=") {
		if strings.Contains(dbURL, "?") {
			dbURL += "&sslmode=require"
		} else {
			dbURL += "?sslmode=require"
		}
	}
	poolCfg, err := pgxpool.ParseConfig(dbURL)
	if err != nil {
		return nil, fmt.Errorf("parse database url: %w", err)
	}
	poolCfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol
	maxConns := int32(3)
	if v := strings.TrimSpace(os.Getenv("WORKER_MAX_CONNS")); v != "" {
		if n, e := strconv.Atoi(v); e == nil && n > 0 && n <= 10 {
			maxConns = int32(n)
		}
	}
	poolCfg.MaxConns = maxConns
	poolCfg.MinConns = 0
	poolCfg.MaxConnLifetime = 30 * time.Minute
	poolCfg.MaxConnIdleTime = 5 * time.Minute
	poolCfg.HealthCheckPeriod = 30 * time.Second
	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		return nil, fmt.Errorf("create worker pool: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping database: %w", err)
	}
	return pool, nil
}

// NewControlPlanePool creates a separately credentialed pool for trusted
// control-plane lookups and durable job-control operations. Production must
// provide CONTROL_DATABASE_URL backed by a narrowly scoped control-plane role;
// it must not reuse the tenant application credential.
func NewControlPlanePool(ctx context.Context, cfg *config.Config) (*pgxpool.Pool, error) {
	dbURL := strings.TrimSpace(cfg.ControlDatabaseURL)
	if cfg.IsProduction() && dbURL != "" && strings.TrimSpace(cfg.DatabaseURL) == dbURL {
		return nil, fmt.Errorf("CONTROL_DATABASE_URL must use a distinct least-privilege credential from DATABASE_URL")
	}
	if dbURL == "" {
		if cfg.IsProduction() {
			return nil, fmt.Errorf("CONTROL_DATABASE_URL is required in production for privileged worker control-plane access")
		}
		dbURL = cfg.DatabaseURL
	}
	if cfg.IsProduction() && !strings.Contains(dbURL, "sslmode=") {
		if strings.Contains(dbURL, "?") {
			dbURL += "&sslmode=require"
		} else {
			dbURL += "?sslmode=require"
		}
	}
	poolCfg, err := pgxpool.ParseConfig(dbURL)
	if err != nil {
		return nil, fmt.Errorf("parse control-plane database url: %w", err)
	}
	poolCfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol
	poolCfg.MaxConns = 2
	poolCfg.MinConns = 0
	poolCfg.MaxConnLifetime = 30 * time.Minute
	poolCfg.MaxConnIdleTime = 5 * time.Minute
	poolCfg.HealthCheckPeriod = 30 * time.Second
	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		return nil, fmt.Errorf("create control-plane pool: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping control-plane database: %w", err)
	}
	return pool, nil
}


// NewWorkerControlPlanePool is the dedicated job-lifecycle credential. It is
// deliberately separate from the API/payment control-plane role.
func NewWorkerControlPlanePool(ctx context.Context, cfg *config.Config) (*pgxpool.Pool, error) {
	dbURL := strings.TrimSpace(cfg.WorkerControlDatabaseURL)
	if cfg.IsProduction() && dbURL == "" {
		return nil, fmt.Errorf("WORKER_CONTROL_DATABASE_URL is required in production")
	}
	if dbURL == "" { dbURL = cfg.DatabaseURL }
	if cfg.IsProduction() && (dbURL == strings.TrimSpace(cfg.DatabaseURL) || dbURL == strings.TrimSpace(cfg.ControlDatabaseURL)) {
		return nil, fmt.Errorf("WORKER_CONTROL_DATABASE_URL must use a distinct worker-only credential")
	}
	if cfg.IsProduction() && !strings.Contains(dbURL, "sslmode=") {
		if strings.Contains(dbURL, "?") { dbURL += "&sslmode=require" } else { dbURL += "?sslmode=require" }
	}
	poolCfg, err := pgxpool.ParseConfig(dbURL)
	if err != nil { return nil, fmt.Errorf("parse worker control-plane url: %w", err) }
	poolCfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol
	poolCfg.MaxConns = 2
	poolCfg.MinConns = 0
	poolCfg.MaxConnLifetime = 30 * time.Minute
	poolCfg.MaxConnIdleTime = 5 * time.Minute
	poolCfg.HealthCheckPeriod = 30 * time.Second
	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil { return nil, fmt.Errorf("create worker control-plane pool: %w", err) }
	if err := pool.Ping(ctx); err != nil { pool.Close(); return nil, fmt.Errorf("ping worker control-plane database: %w", err) }
	return pool, nil
}
