package worker

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/restflow/api-go/internal/eventstore"
	"github.com/restflow/api-go/internal/tenantdb"
)

type ReconcileHandler struct {
	pool  *pgxpool.Pool
	store *eventstore.Store
	log   *slog.Logger
}

func NewReconcileHandler(pool *pgxpool.Pool, es *eventstore.Store, log *slog.Logger) *ReconcileHandler {
	return &ReconcileHandler{pool: pool, store: es, log: log}
}

func (h *ReconcileHandler) Run(ctx context.Context, job *Job, jobs *Store) error {
	shopID, err := requireJobShopID(job)
	if err != nil {
		return fmt.Errorf("resolve worker tenant scope: %w", err)
	}
	if !tenantdb.HasTenantTx(ctx) {
		return fmt.Errorf("tenant-scoped worker execution requires an active tenant transaction")
	}
	mode := job.PayloadString("mode", "both")
	if mode != "reconcile" && mode != "backfill" && mode != "both" {
		return fmt.Errorf("unsupported reconcile mode %q", mode)
	}
	dateStr := job.PayloadString("date", time.Now().UTC().AddDate(0, 0, -1).Format("2006-01-02"))
	if _, err := time.Parse("2006-01-02", dateStr); err != nil {
		return fmt.Errorf("invalid reconcile date: %w", err)
	}

	db := tenantdb.ExecutorFor(ctx, h.pool)
	mismatchCount, backfilled := 0, 0
	if mode == "reconcile" || mode == "both" {
		var projected float64
		err := db.QueryRow(ctx, `
			SELECT COALESCE(total_sales, 0) FROM "SalesProjection"
			WHERE shop_id = $1 AND period = $2
		`, shopID, dateStr).Scan(&projected)
		if err != nil && err != pgx.ErrNoRows {
			return fmt.Errorf("read sales projection for reconciliation: %w", err)
		}
		var eventSum float64
		if err := db.QueryRow(ctx, `
			SELECT COALESCE(SUM((payload->>'total_amount')::numeric), 0)::float8
			FROM "Event"
			WHERE shop_id = $1 AND event_type = $2
			  AND created_at::date = $3::date
		`, shopID, eventstore.EventPosSale, dateStr).Scan(&eventSum); err != nil {
			return fmt.Errorf("aggregate POS events for reconciliation: %w", err)
		}
		diff := eventSum - projected
		if diff < 0 {
			diff = -diff
		}
		if diff > 0.5 {
			if _, err := db.Exec(ctx, `
				INSERT INTO "ReconcileMismatch" (id, shop_id, kind, ref_key, expected, actual, severity, detail, job_id, created_at)
				VALUES ($1, $2, 'sales_day', $3, $4, $5, 'warning', $6::jsonb, $7, NOW())
			`, uuid.NewString(), shopID, dateStr, eventSum, projected,
				fmt.Sprintf(`{"source":"pos_sale_sum","projected":%g}`, projected), job.ID); err != nil {
				return fmt.Errorf("persist sales reconciliation mismatch: %w", err)
			}
			mismatchCount++
		}
	}

	if mode == "backfill" || mode == "both" {
		var eventSum float64
		var orderCount int
		if err := db.QueryRow(ctx, `
			SELECT COALESCE(SUM((payload->>'total_amount')::numeric), 0)::float8, COUNT(*)
			FROM "Event"
			WHERE shop_id = $1 AND event_type = $2
			  AND created_at::date = $3::date
		`, shopID, eventstore.EventPosSale, dateStr).Scan(&eventSum, &orderCount); err != nil {
			return fmt.Errorf("aggregate POS events for sales backfill: %w", err)
		}
		if orderCount > 0 {
			aov := eventSum / float64(orderCount)
			if _, err := db.Exec(ctx, `
				INSERT INTO "SalesProjection" (id, shop_id, period, total_sales, total_orders, avg_order_value, updated_at)
				VALUES ($1, $2, $3, $4, $5, $6, NOW())
				ON CONFLICT (shop_id, period) DO UPDATE SET
					total_sales = EXCLUDED.total_sales,
					total_orders = EXCLUDED.total_orders,
					avg_order_value = EXCLUDED.avg_order_value,
					updated_at = NOW()
			`, uuid.NewString(), shopID, dateStr, eventSum, orderCount, aov); err != nil {
				return fmt.Errorf("upsert sales projection backfill: %w", err)
			}
			backfilled++
		}
	}

	result := map[string]interface{}{
		"shop_id": shopID, "date": dateStr, "mode": mode,
		"mismatches": mismatchCount, "backfilled": backfilled,
	}
	if err := jobs.UpdateProgress(ctx, job.ID, result); err != nil {
		return fmt.Errorf("update reconcile job progress: %w", err)
	}
	if err := jobs.MarkSucceeded(ctx, job.ID, result); err != nil {
		return fmt.Errorf("mark reconcile job succeeded: %w", err)
	}
	h.log.Info("reconcile job completed", "shop_id", shopID, "date", dateStr, "mismatches", mismatchCount, "backfilled", backfilled)
	return nil
}
