package worker

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/restflow/api-go/internal/tenant"
	"github.com/restflow/api-go/internal/tenantdb"
)

// Store persists BackgroundJob rows.
type Store struct {
	pool *pgxpool.Pool
}

func NewStore(pool *pgxpool.Pool) *Store {
	return &Store{pool: pool}
}

// EnsureSchema verifies the migration-managed worker tables exist. Runtime
// worker credentials must not perform DDL; apply db/migrations before startup.
func (s *Store) EnsureSchema(ctx context.Context) error {
	var backgroundJobs, mismatches bool
	err := s.pool.QueryRow(ctx, `
		SELECT to_regclass('"BackgroundJob"') IS NOT NULL,
		       to_regclass('"ReconcileMismatch"') IS NOT NULL
	`).Scan(&backgroundJobs, &mismatches)
	if err != nil {
		return fmt.Errorf("verify worker schema: %w", err)
	}
	if !backgroundJobs || !mismatches {
		return fmt.Errorf("worker schema is not migrated: BackgroundJob=%t ReconcileMismatch=%t", backgroundJobs, mismatches)
	}
	return nil
}

// Enqueue inserts a queued job.
func (s *Store) Enqueue(ctx context.Context, jobType string, shopID *string, payload map[string]interface{}, createdBy *string) (*Job, error) {
	if payload == nil {
		payload = map[string]interface{}{}
	}
	b, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	if shopID == nil || strings.TrimSpace(*shopID) == "" {
		return nil, fmt.Errorf("tenant-scoped background jobs require an explicit shop_id")
	}
	tc, err := tenant.Require(ctx)
	if err != nil || tc.LegacyShopID != strings.TrimSpace(*shopID) {
		return nil, fmt.Errorf("enqueue requires trusted tenant scope matching the requested shop")
	}
	id := uuid.New().String()
	now := time.Now().UTC()
	err = tenantdb.WithTenantTx(ctx, s.pool, pgx.TxOptions{}, func(txctx context.Context, tx pgx.Tx) error {
		_, execErr := tx.Exec(txctx, `
			INSERT INTO "BackgroundJob" (id, type, shop_id, payload, status, created_at, created_by)
			VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)
		`, id, jobType, *shopID, string(b), StatusQueued, now, createdBy)
		return execErr
	})
	if err != nil {
		return nil, fmt.Errorf("enqueue: %w", err)
	}
	return &Job{
		ID: id, Type: jobType, ShopID: shopID, Payload: payload,
		Status: StatusQueued, CreatedAt: now, CreatedBy: createdBy,
	}, nil
}

// ClaimNext takes the oldest queued job (SKIP LOCKED).
func (s *Store) ClaimNext(ctx context.Context) (*Job, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	row := tx.QueryRow(ctx, `
		SELECT id, type, shop_id, payload::text, status, progress::text, result::text,
		       error_message, created_at, started_at, finished_at, created_by, attempts
		FROM "BackgroundJob"
		WHERE status = $1 AND shop_id IS NOT NULL
		ORDER BY created_at ASC
		FOR UPDATE SKIP LOCKED
		LIMIT 1
	`, StatusQueued)

	j, err := scanJob(row)
	if err == pgx.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	now := time.Now().UTC()
	_, err = tx.Exec(ctx, `
		UPDATE "BackgroundJob"
		SET status = $1, started_at = $2, attempts = attempts + 1
		WHERE id = $3
	`, StatusRunning, now, j.ID)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	j.Status = StatusRunning
	j.StartedAt = &now
	j.Attempts++
	return j, nil
}

func (s *Store) Get(ctx context.Context, id string) (*Job, error) {
	row := s.pool.QueryRow(ctx, `
		SELECT id, type, shop_id, payload::text, status, progress::text, result::text,
		       error_message, created_at, started_at, finished_at, created_by, attempts
		FROM "BackgroundJob" WHERE id = $1
	`, id)
	return scanJob(row)
}

func (s *Store) MarkRunning(ctx context.Context, id string) error {
	tc, err := tenant.Require(ctx)
	if err != nil {
		return fmt.Errorf("mark job running requires tenant scope: %w", err)
	}
	return tenantdb.WithTenantTx(ctx, s.pool, pgx.TxOptions{}, func(txctx context.Context, tx pgx.Tx) error {
		tag, updateErr := tx.Exec(txctx, `
			UPDATE "BackgroundJob"
			SET status = $1, started_at = NOW(), attempts = attempts + 1
			WHERE id = $2 AND shop_id = $3 AND status IN ($4, $5)
		`, StatusRunning, id, tc.LegacyShopID, StatusQueued, StatusFailed)
		if updateErr != nil {
			return updateErr
		}
		if tag.RowsAffected() != 1 {
			return fmt.Errorf("tenant-scoped queued job not found or not runnable")
		}
		return nil
	})
}

func (s *Store) UpdateProgress(ctx context.Context, id string, progress map[string]interface{}) error {
	tc, err := tenant.Require(ctx)
	if err != nil {
		return fmt.Errorf("update job progress requires tenant scope: %w", err)
	}
	b, _ := json.Marshal(progress)
	return tenantdb.WithTenantTx(ctx, s.pool, pgx.TxOptions{}, func(txctx context.Context, tx pgx.Tx) error {
		tag, updateErr := tx.Exec(txctx, `UPDATE "BackgroundJob" SET progress = $1::jsonb WHERE id = $2 AND shop_id = $3`, string(b), id, tc.LegacyShopID)
		if updateErr != nil {
			return updateErr
		}
		if tag.RowsAffected() != 1 {
			return fmt.Errorf("tenant-scoped job not found")
		}
		return nil
	})
}

func (s *Store) MarkSucceeded(ctx context.Context, id string, result map[string]interface{}) error {
	tc, err := tenant.Require(ctx)
	if err != nil {
		return fmt.Errorf("complete job requires tenant scope: %w", err)
	}
	b, _ := json.Marshal(result)
	now := time.Now().UTC()
	return tenantdb.WithTenantTx(ctx, s.pool, pgx.TxOptions{}, func(txctx context.Context, tx pgx.Tx) error {
		tag, updateErr := tx.Exec(txctx, `UPDATE "BackgroundJob" SET status = $1, result = $2::jsonb, finished_at = $3, error_message = NULL WHERE id = $4 AND shop_id = $5`, StatusSucceeded, string(b), now, id, tc.LegacyShopID)
		if updateErr != nil {
			return updateErr
		}
		if tag.RowsAffected() != 1 {
			return fmt.Errorf("tenant-scoped job not found")
		}
		return nil
	})
}

func (s *Store) MarkFailed(ctx context.Context, id string, errMsg string) error {
	tc, err := tenant.Require(ctx)
	if err != nil {
		return fmt.Errorf("fail job requires tenant scope: %w", err)
	}
	now := time.Now().UTC()
	return tenantdb.WithTenantTx(ctx, s.pool, pgx.TxOptions{}, func(txctx context.Context, tx pgx.Tx) error {
		tag, updateErr := tx.Exec(txctx, `UPDATE "BackgroundJob" SET status = $1, error_message = $2, finished_at = $3 WHERE id = $4 AND shop_id = $5`, StatusFailed, errMsg, now, id, tc.LegacyShopID)
		if updateErr != nil {
			return updateErr
		}
		if tag.RowsAffected() != 1 {
			return fmt.Errorf("tenant-scoped job not found")
		}
		return nil
	})
}

// MarkFailedSystem is a control-plane fallback used only when a durable job's
// tenant becomes inactive or its scope cannot be resolved. It is constrained
// by both the immutable job primary key and shop_id stored in BackgroundJob;
// no tenant or shop value is accepted from the job payload.
func (s *Store) MarkFailedSystem(ctx context.Context, id, durableShopID, errMsg string) error {
	if id == "" || durableShopID == "" {
		return fmt.Errorf("job id and durable shop scope are required")
	}
	tag, err := s.pool.Exec(ctx, `UPDATE "BackgroundJob" SET status = $1, error_message = $2, finished_at = NOW() WHERE id = $3 AND shop_id = $4 AND status = $5`, StatusFailed, errMsg, id, durableShopID, StatusRunning)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return fmt.Errorf("durable tenant job not found or not running")
	}
	return nil
}

func (s *Store) Requeue(ctx context.Context, id string) error {
	job, err := s.Get(ctx, id) // Narrow control-plane lookup by immutable job ID.
	if err != nil {
		return err
	}
	scopedCtx, shopID, err := withJobTenantScope(ctx, s.pool, job)
	if err != nil {
		return fmt.Errorf("cannot requeue job without resolving its durable tenant: %w", err)
	}
	return tenantdb.WithTenantTx(scopedCtx, s.pool, pgx.TxOptions{}, func(txctx context.Context, tx pgx.Tx) error {
		tag, updateErr := tx.Exec(txctx, `
			UPDATE "BackgroundJob"
			SET status = $1, started_at = NULL, finished_at = NULL, error_message = NULL
			WHERE id = $2 AND shop_id = $3 AND status IN ($4, $5)
		`, StatusQueued, id, shopID, StatusFailed, StatusSucceeded)
		if updateErr != nil {
			return updateErr
		}
		if tag.RowsAffected() != 1 {
			return fmt.Errorf("tenant-scoped job not found or not requeueable")
		}
		return nil
	})
}

type scannable interface {
	Scan(dest ...any) error
}

func scanJob(row scannable) (*Job, error) {
	var j Job
	var shopID, errMsg, createdBy *string
	var payloadStr, progressStr, resultStr *string
	var started, finished *time.Time
	err := row.Scan(
		&j.ID, &j.Type, &shopID, &payloadStr, &j.Status, &progressStr, &resultStr,
		&errMsg, &j.CreatedAt, &started, &finished, &createdBy, &j.Attempts,
	)
	if err != nil {
		return nil, err
	}
	j.ShopID = shopID
	j.ErrorMessage = errMsg
	j.CreatedBy = createdBy
	j.StartedAt = started
	j.FinishedAt = finished
	j.Payload = map[string]interface{}{}
	if payloadStr != nil && *payloadStr != "" {
		_ = json.Unmarshal([]byte(*payloadStr), &j.Payload)
	}
	if progressStr != nil && *progressStr != "" {
		_ = json.Unmarshal([]byte(*progressStr), &j.Progress)
	}
	if resultStr != nil && *resultStr != "" {
		_ = json.Unmarshal([]byte(*resultStr), &j.Result)
	}
	return &j, nil
}
