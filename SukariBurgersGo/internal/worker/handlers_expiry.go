package worker

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/restflow/api-go/internal/eventstore"
	"github.com/restflow/api-go/internal/tenantdb"
	"github.com/restflow/api-go/pkg/money"
)

// ExpiryHandler expires only the physical quantity that remains in each lot.
// It intentionally reads InventoryBatch rather than the original receipt Event:
// a receipt's original quantity may already have been partially consumed.
type ExpiryHandler struct {
	pool *pgxpool.Pool
	es   *eventstore.Store
	log  *slog.Logger
}

func NewExpiryHandler(pool *pgxpool.Pool, es *eventstore.Store, log *slog.Logger) *ExpiryHandler {
	return &ExpiryHandler{pool: pool, es: es, log: log}
}

func (h *ExpiryHandler) Run(ctx context.Context, job *Job, jobs *Store) error {
	shopID, err := requireJobShopID(job)
	if err != nil {
		return fmt.Errorf("resolve worker tenant scope: %w", err)
	}
	if !tenantdb.HasTenantTx(ctx) {
		return fmt.Errorf("tenant-scoped worker execution requires an active tenant transaction")
	}

	today := time.Now().UTC()
	today = time.Date(today.Year(), today.Month(), today.Day(), 0, 0, 0, 0, time.UTC)
	nearThreshold := today.AddDate(0, 0, 7)

	rows, err := tenantdb.ExecutorFor(ctx, h.pool).Query(ctx, `
		SELECT id, event_id, item_id, batch_number, expiry_date,
		       qty_remaining, unit_cost::text
		FROM "InventoryBatch"
		WHERE shop_id = $1
		  AND expiry_date IS NOT NULL
		  AND expiry_date <= $2
		  AND qty_remaining > 0
		ORDER BY expiry_date ASC, received_at ASC, created_at ASC
		LIMIT 2000`, shopID, nearThreshold)
	if err != nil {
		return fmt.Errorf("expiry batch candidates: %w", err)
	}
	type candidate struct {
		batchID, itemID, batchNumber string
		sourceEventID                *string
		expiry                       time.Time
		quantity                     float64
		unitCost                     money.Money
	}
	candidates := make([]candidate, 0)
	for rows.Next() {
		var c candidate
		var batchNumber *string
		var unitCost *string
		if err := rows.Scan(&c.batchID, &c.sourceEventID, &c.itemID, &batchNumber, &c.expiry, &c.quantity, &unitCost); err != nil {
			rows.Close()
			return fmt.Errorf("scan expiry batch: %w", err)
		}
		if batchNumber != nil {
			c.batchNumber = *batchNumber
		}
		if unitCost != nil {
			if parsed, parseErr := money.New(*unitCost); parseErr == nil {
				c.unitCost = parsed.AsUnitCost()
			}
		}
		candidates = append(candidates, c)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()

	processed, expired, alerts := 0, 0, 0
	for _, c := range candidates {
		processed++
		if c.quantity <= 0 || c.itemID == "" {
			continue
		}
		daysLeft := int(c.expiry.Sub(today).Hours() / 24)
		if daysLeft <= 0 {
			idem := "expiry-batch-" + c.batchID
			sys := "system-expiry-sweep"
			qty := c.quantity
			itemID := c.itemID
			batchNumber := c.batchNumber
			var batchPtr *string
			if batchNumber != "" {
				batchPtr = &batchNumber
			}
			unitM := c.unitCost.AsUnitCost()
			totalM := unitM.MulQty(qty).AsTotal()
			payload := map[string]interface{}{
				"shop_id": shopID, "item_id": itemID, "quantity": qty,
				"batch_number": batchNumber, "source_batch_id": c.batchID,
				"expiry_date":  c.expiry.UTC().Format(time.RFC3339),
				"waste_reason": "expired",
			}
			if c.sourceEventID != nil && *c.sourceEventID != "" {
				payload["source_event_id"] = *c.sourceEventID
			}
			_, err := h.es.Append(ctx, eventstore.AppendInput{
				EventType: eventstore.EventBatchExpired, ActorUserID: &sys,
				IdempotencyKey: idem, ItemID: &itemID, BatchNumber: batchPtr,
				ExpiryDate: &c.expiry, Quantity: &qty,
				UnitCost: &unitM, TotalCost: &totalM, Payload: payload,
			})
			if err != nil {
				return fmt.Errorf("append expiry event for batch %s: %w", c.batchID, err)
			}
			expired++
			continue
		}

		if daysLeft <= 7 {
			alerts++
			_, err := tenantdb.ExecutorFor(ctx, h.pool).Exec(ctx, `
				UPDATE "InventoryProjection"
				SET days_to_expiry_min = CASE
				        WHEN days_to_expiry_min IS NULL THEN $1
				        ELSE LEAST(days_to_expiry_min, $1)
				    END,
				    next_expiry_date = CASE
				        WHEN next_expiry_date IS NULL THEN $2
				        ELSE LEAST(next_expiry_date, $2)
				    END,
				    updated_at = NOW()
				WHERE shop_id = $3 AND item_id = $4`, daysLeft, c.expiry, shopID, c.itemID)
			if err != nil {
				return fmt.Errorf("update expiry alert projection: %w", err)
			}
		}
	}

	result := map[string]interface{}{
		"processed": processed, "expired": expired, "alerts": alerts,
	}
	if err := jobs.UpdateProgress(ctx, job.ID, result); err != nil {
		return fmt.Errorf("update expiry job progress: %w", err)
	}
	if err := jobs.MarkSucceeded(ctx, job.ID, result); err != nil {
		return fmt.Errorf("mark expiry job succeeded: %w", err)
	}
	h.log.Info("expiry sweep done", "shop", shopID, "processed", processed, "expired", expired, "alerts", alerts)
	return nil
}
