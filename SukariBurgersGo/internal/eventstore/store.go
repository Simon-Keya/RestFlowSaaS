package eventstore

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/restflow/api-go/internal/locking"
	"github.com/restflow/api-go/internal/tenant"
	"github.com/restflow/api-go/internal/tenantdb"
	apperrors "github.com/restflow/api-go/pkg/errors"
	"github.com/restflow/api-go/pkg/money"
)

var (
	ErrIdempotencyConflict = errors.New("idempotency key already used with different payload")
	ErrEventNotFound       = errors.New("event not found")
)

// Store is the Go event store. It preserves atomic append + projection semantics.
type Store struct {
	pool *pgxpool.Pool
	log  *slog.Logger
	// ProjectionRunner is called inside the same transaction after the event is written.
	// It must be idempotent and transactional.
	ProjectionRunner ProjectionRunner
}

type ProjectionRunner interface {
	UpdateProjections(ctx context.Context, tx pgx.Tx, event *Event) error
}

func NewStore(pool *pgxpool.Pool, log *slog.Logger) *Store {
	return &Store{pool: pool, log: log}
}

func (s *Store) SetProjectionRunner(r ProjectionRunner) {
	s.ProjectionRunner = r
}

// Append writes an event with full idempotency and optional projection update
// inside a single transaction (mirrors NestJS EventStoreService.appendEvent).
func (s *Store) Append(ctx context.Context, in AppendInput) (*Event, error) {
	if in.IdempotencyKey == "" {
		return nil, apperrors.BadRequest("idempotency_key is required")
	}
	if in.EventType == "" {
		return nil, apperrors.BadRequest("event_type is required")
	}
	payload := make(map[string]interface{}, len(in.Payload)+1)
	for key, value := range in.Payload {
		payload[key] = value
	}
	shopID := ""
	if v, ok := payload["shop_id"].(string); ok && v != "" {
		shopID = v
	} else if v, ok := payload["shopId"].(string); ok && v != "" {
		shopID = v
	}
	shopID = strings.TrimSpace(shopID)
	if shopID == "" {
		return nil, apperrors.BadRequest("shop_id required on event payload")
	}
	payload["shop_id"] = shopID
	var businessItemID *string
	if in.ItemID != nil && *in.ItemID != "" {
		id := normalizeSKU(*in.ItemID)
		businessItemID = &id
		payload["item_id"] = id
	} else if v, ok := payload["item_id"].(string); ok && v != "" {
		id := normalizeSKU(v)
		businessItemID = &id
		payload["item_id"] = id
	}
	if v, ok := payload["itemId"].(string); ok && businessItemID != nil {
		payload["itemId"] = *businessItemID
	}
	payloadBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("marshal payload: %w", err)
	}
	scopedIdempotencyKey := shopID + ":" + in.IdempotencyKey

	// Event writes are tenant operations. The scope must come from the
	// authenticated middleware, never from the event payload.
	tc, err := validateAppendTenantScope(ctx, shopID)
	if err != nil {
		return nil, err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx)
	// Transaction-local scope is safe with connection pooling and ensures
	// every event/idempotency/projection query in this transaction sees the
	// same validated tenant identity.
	if _, err := tx.Exec(ctx, `SELECT
		set_config('app.user_id', $1, true),
		set_config('app.tenant_id', $2, true),
		set_config('app.shop_id', $3, true),
		set_config('app.internal_shop_id', $4, true),
		set_config('app.membership_id', $5, true),
		set_config('app.role', $6, true)`,
		tc.UserID, tc.TenantID, tc.LegacyShopID, tc.ShopID, tc.MembershipID, tc.Role); err != nil {
		return nil, fmt.Errorf("set event tenant transaction context: %w", err)
	}

	// Shop-scoped advisory lock for inventory-affecting events (prevents concurrent oversell races)
	if in.EventType == EventPosSale || in.EventType == EventReceived ||
		in.EventType == EventWasteRecorded || in.EventType == EventProductionFinished ||
		in.EventType == EventFinishedGoodAdded || in.EventType == EventFinishedGoodAdjusted {
		if err := locking.AcquireShopLock(ctx, tx, shopID); err != nil {
			return nil, err
		}
	}

	// Re-check inside transaction
	existing, err := s.findByIdempotencyKeyTx(ctx, tx, scopedIdempotencyKey)
	if err != nil && !errors.Is(err, ErrEventNotFound) {
		return nil, err
	}
	if existing != nil {
		if payloadsEqual(existing.Payload, payload) {
			return existing, nil
		}
		return nil, apperrors.Conflict("Idempotency key already used with different payload")
	}

	var finishedGoodBatchID string
	var existingFinishedGoodQty float64
	if in.EventType == EventFinishedGoodAdded {
		if businessItemID == nil || in.BatchNumber == nil || strings.TrimSpace(*in.BatchNumber) == "" || in.Quantity == nil || *in.Quantity <= 0 {
			return nil, apperrors.BadRequest("finished-good receipt requires item, batch_number, and positive quantity")
		}
	}
	if in.EventType == EventFinishedGoodAdjusted {
		if businessItemID == nil || in.BatchNumber == nil || strings.TrimSpace(*in.BatchNumber) == "" || in.Quantity == nil || *in.Quantity == 0 {
			return nil, apperrors.BadRequest("finished-good adjustment requires item, batch_number, and non-zero quantity")
		}
		err := tx.QueryRow(ctx, `SELECT id, qty_remaining FROM "FinishedGoodBatch" WHERE shop_id = $1 AND item_id = $2 AND batch_number = $3 FOR UPDATE`, shopID, *businessItemID, *in.BatchNumber).Scan(&finishedGoodBatchID, &existingFinishedGoodQty)
		if err != nil {
			return nil, apperrors.Conflict("finished-good batch does not exist in this shop")
		}
		if *in.Quantity < 0 && existingFinishedGoodQty+1e-9 < -(*in.Quantity) {
			return nil, apperrors.Conflict("insufficient finished-good batch quantity")
		}
	}

	id := uuid.New().String()
	now := time.Now().UTC()

	var unitCost, totalCost *string
	if in.UnitCost != nil {
		s := in.UnitCost.String()
		unitCost = &s
	}
	if in.TotalCost != nil {
		s := in.TotalCost.String()
		totalCost = &s
	}

	const q = `
		INSERT INTO "Event" (
			id, event_type, shop_id, actor_user_id, idempotency_key,
			item_id, batch_number, expiry_date, quantity,
			unit_cost, total_cost, supplier_id, approved_by_id,
			waste_reason, waste_photo_url, payload, created_at, updated_at
		) VALUES (
			$1, $2, $3, $4, $5,
			$6, $7, $8, $9,
			$10, $11, $12, $13,
			$14, $15, $16, $17, $18
		)
		RETURNING id, event_type, shop_id, actor_user_id, idempotency_key,
			item_id, batch_number, expiry_date, quantity,
			unit_cost::text, total_cost::text, supplier_id, approved_by_id,
			waste_reason, waste_photo_url, payload, created_at, updated_at
	`

	// insertEvent runs INSERT under a SAVEPOINT so FK failures can be retried
	// without aborting the outer transaction (avoids SQLSTATE 25P02).
	insertEvent := func(actor *string, supplier *string, approved *string) (*Event, error) {
		if _, err := tx.Exec(ctx, `SAVEPOINT event_insert`); err != nil {
			return nil, err
		}
		row := tx.QueryRow(ctx, q,
			id, in.EventType, shopID, actor, scopedIdempotencyKey,
			businessItemID, in.BatchNumber, in.ExpiryDate, in.Quantity,
			unitCost, totalCost, supplier, approved,
			in.WasteReason, in.WastePhotoURL, string(payloadBytes), now, now,
		)
		ev, err := scanEvent(row)
		if err != nil {
			_, _ = tx.Exec(ctx, `ROLLBACK TO SAVEPOINT event_insert`)
			return nil, err
		}
		_, _ = tx.Exec(ctx, `RELEASE SAVEPOINT event_insert`)
		return ev, nil
	}

	event, err := insertEvent(in.ActorUserID, in.SupplierID, in.ApprovedByID)
	if err != nil {
		if isUniqueViolation(err) {
			again, e2 := s.findByIdempotencyKeyTx(ctx, tx, scopedIdempotencyKey)
			if e2 == nil && again != nil && payloadsEqual(again.Payload, payload) {
				return again, nil
			}
			return nil, apperrors.Conflict("Idempotency key already used with different payload")
		}
		errStr := err.Error()
		// Retry without invalid actor FK
		if in.ActorUserID != nil && (contains(errStr, "actor_user_id") || contains(errStr, "ActorEvents") || contains(errStr, "foreign key")) {
			event, err = insertEvent(nil, in.SupplierID, in.ApprovedByID)
			errStr = ""
			if err != nil {
				errStr = err.Error()
			}
		}
		// Retry without invalid supplier / approver FK
		if err != nil && (contains(errStr, "supplier") || contains(errStr, "approved_by") || contains(errStr, "foreign key")) {
			event, err = insertEvent(nil, nil, nil)
			if err != nil {
				errStr = err.Error()
			}
		}
		if err != nil {
			if contains(err.Error(), "item_id") || contains(err.Error(), "Item_item_id") {
				return nil, apperrors.BadRequest(fmt.Sprintf(
					"item_id is not registered in Item table — receive/create the SKU first (%v)", err))
			}
			return nil, fmt.Errorf("insert event: %w", err)
		}
	}

	if in.EventType == EventFinishedGoodAdded {
		qty := *in.Quantity
		unitCostValue := "0"
		if unitCost != nil {
			unitCostValue = *unitCost
		}
		err := tx.QueryRow(ctx, `INSERT INTO "FinishedGoodBatch" (id, shop_id, item_id, batch_number, qty_received, qty_remaining, unit_cost, expiry_date, source_event_id, created_at, updated_at)
			VALUES ($1,$2,$3,$4,$5,$5,$6,$7,$8,NOW(),NOW())
			ON CONFLICT (shop_id,item_id,batch_number) DO UPDATE SET
			qty_received = "FinishedGoodBatch".qty_received + EXCLUDED.qty_received,
			qty_remaining = "FinishedGoodBatch".qty_remaining + EXCLUDED.qty_remaining,
			unit_cost = EXCLUDED.unit_cost,
			expiry_date = COALESCE(EXCLUDED.expiry_date, "FinishedGoodBatch".expiry_date),
			updated_at = NOW()
			RETURNING id`, uuid.New().String(), shopID, *businessItemID, *in.BatchNumber, qty, unitCostValue, in.ExpiryDate, event.ID).Scan(&finishedGoodBatchID)
		if err != nil {
			return nil, fmt.Errorf("update finished-good physical batch: %w", err)
		}
		_, err = tx.Exec(ctx, `INSERT INTO "FinishedGoodMovement" (id,shop_id,batch_id,item_id,movement_type,quantity,unit_cost,reference_type,reference_id,user_id,idempotency_key,created_at)
			VALUES ($1,$2,$3,$4,'RECEIPT',$5,$6,'finished_good_added',$7,$8,$9,NOW())`, uuid.New().String(), shopID, finishedGoodBatchID, *businessItemID, qty, unitCostValue, event.ID, in.ActorUserID, "fg-movement:"+scopedIdempotencyKey)
		if err != nil {
			return nil, fmt.Errorf("record finished-good receipt movement: %w", err)
		}
	}
	if in.EventType == EventFinishedGoodAdjusted {
		delta := *in.Quantity
		tag, err := tx.Exec(ctx, `UPDATE "FinishedGoodBatch" SET qty_remaining = qty_remaining + $1, updated_at = NOW() WHERE id = $2 AND shop_id = $3 AND item_id = $4 AND ($1 >= 0 OR qty_remaining >= -$1)`, delta, finishedGoodBatchID, shopID, *businessItemID)
		if err != nil {
			return nil, err
		}
		if tag.RowsAffected() != 1 {
			return nil, apperrors.Conflict("finished-good batch quantity changed; refresh and retry")
		}
		unitCostValue := "0"
		if unitCost != nil {
			unitCostValue = *unitCost
		}
		reason, _ := payload["reason"].(string)
		movementType := "ADJUSTMENT"
		if delta < 0 {
			switch strings.ToLower(reason) {
			case "damage", "spoilage", "expired", "theft", "shrinkage", "quality_reject":
				movementType = "WASTE"
			}
		}
		_, err = tx.Exec(ctx, `INSERT INTO "FinishedGoodMovement" (id,shop_id,batch_id,item_id,movement_type,quantity,unit_cost,reference_type,reference_id,user_id,idempotency_key,created_at)
			VALUES ($1,$2,$3,$4,$5,$6,$7,'finished_good_adjusted',$8,$9,$10,NOW())`, uuid.New().String(), shopID, finishedGoodBatchID, *businessItemID, movementType, delta, unitCostValue, event.ID, in.ActorUserID, "fg-movement:"+scopedIdempotencyKey)
		if err != nil {
			return nil, fmt.Errorf("record finished-good adjustment movement: %w", err)
		}
	}

	if in.EventType == EventPosSale {
		deductions := parseFinishedGoodDeductions(payload)
		itemIDs := make([]string, 0, len(deductions))
		for itemID := range deductions {
			itemIDs = append(itemIDs, itemID)
		}
		sort.Strings(itemIDs)
		for _, itemID := range itemIDs {
			requiredQty := deductions[itemID]
			rows, queryErr := tx.Query(ctx, `SELECT id, batch_number, qty_remaining, unit_cost::text FROM "FinishedGoodBatch" WHERE shop_id = $1 AND item_id = $2 ORDER BY expiry_date ASC NULLS LAST, created_at ASC, id ASC FOR UPDATE`, shopID, itemID)
			if queryErr != nil {
				return nil, queryErr
			}
			type lot struct {
				id, batchNumber string
				qty             float64
				unitCost        string
			}
			var lots []lot
			for rows.Next() {
				var l lot
				if scanErr := rows.Scan(&l.id, &l.batchNumber, &l.qty, &l.unitCost); scanErr != nil {
					rows.Close()
					return nil, scanErr
				}
				lots = append(lots, l)
			}
			rowsErr := rows.Err()
			rows.Close()
			if rowsErr != nil {
				return nil, rowsErr
			}
			if len(lots) == 0 {
				continue
			}
			available := 0.0
			for _, l := range lots {
				if l.qty > 0 {
					available += l.qty
				}
			}
			if available+1e-9 < requiredQty {
				return nil, apperrors.Conflict(fmt.Sprintf("insufficient finished-good batch stock for %s; available %g", itemID, available))
			}
			remaining := requiredQty
			for _, l := range lots {
				if remaining <= 1e-9 {
					break
				}
				if l.qty <= 0 {
					continue
				}
				consumed := l.qty
				if consumed > remaining {
					consumed = remaining
				}
				tag, updateErr := tx.Exec(ctx, `UPDATE "FinishedGoodBatch" SET qty_remaining = qty_remaining - $1, updated_at = NOW() WHERE id = $2 AND shop_id = $3 AND item_id = $4 AND qty_remaining >= $1`, consumed, l.id, shopID, itemID)
				if updateErr != nil {
					return nil, updateErr
				}
				if tag.RowsAffected() != 1 {
					return nil, apperrors.Conflict("finished-good batch changed during POS sale; retry")
				}
				_, updateErr = tx.Exec(ctx, `INSERT INTO "FinishedGoodMovement" (id,shop_id,batch_id,item_id,movement_type,quantity,unit_cost,reference_type,reference_id,user_id,idempotency_key,created_at) VALUES ($1,$2,$3,$4,'SALE',$5,$6,'pos_sale',$7,$8,$9,NOW())`, uuid.New().String(), shopID, l.id, itemID, -consumed, l.unitCost, event.ID, in.ActorUserID, fmt.Sprintf("fg-sale:%s:%s", scopedIdempotencyKey, l.id))
				if updateErr != nil {
					return nil, updateErr
				}
				remaining -= consumed
			}
			if remaining > 1e-9 {
				return nil, apperrors.Conflict("finished-good batch allocation was incomplete")
			}
		}
	}

	// Persist related domain events in the same transaction. This is used for
	// provider callbacks whose receipt and order-payment state must never split.
	for index, related := range in.RelatedEvents {
		if strings.TrimSpace(related.EventType) == "" || strings.TrimSpace(related.IdempotencyKey) == "" {
			return nil, apperrors.BadRequest("related event type and idempotency key are required")
		}
		relatedPayload, relatedBytes, normalizeErr := normalizeRelatedEventPayload(shopID, related.Payload)
		if normalizeErr != nil {
			return nil, normalizeErr
		}
		relatedKey := shopID + ":" + related.IdempotencyKey
		existingRelated, lookupErr := s.findByIdempotencyKeyTx(ctx, tx, relatedKey)
		if lookupErr == nil {
			if !payloadsEqual(existingRelated.Payload, relatedPayload) {
				return nil, apperrors.Conflict("related event idempotency key already used with different payload")
			}
			continue
		}
		if !errors.Is(lookupErr, ErrEventNotFound) {
			return nil, lookupErr
		}
		relatedID := uuid.New().String()
		relatedNow := time.Now().UTC()
		const relatedInsert = `INSERT INTO "Event" (
			id,event_type,shop_id,actor_user_id,idempotency_key,payload,created_at,updated_at
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
		RETURNING id,event_type,shop_id,actor_user_id,idempotency_key,
			item_id,batch_number,expiry_date,quantity,unit_cost::text,total_cost::text,
			supplier_id,approved_by_id,waste_reason,waste_photo_url,payload,created_at,updated_at`
		relatedEvent, insertErr := scanEvent(tx.QueryRow(ctx, relatedInsert,
			relatedID, related.EventType, shopID, in.ActorUserID, relatedKey,
			string(relatedBytes), relatedNow, relatedNow))
		if insertErr != nil {
			return nil, fmt.Errorf("insert related event %d: %w", index, insertErr)
		}
		if s.ProjectionRunner != nil {
			if projectionErr := s.ProjectionRunner.UpdateProjections(ctx, tx, relatedEvent); projectionErr != nil {
				return nil, fmt.Errorf("related event projection update: %w", projectionErr)
			}
		}
	}

	if s.ProjectionRunner != nil {
		if err := s.ProjectionRunner.UpdateProjections(ctx, tx, event); err != nil {
			if s.log != nil {
				s.log.Error("projection update failed", "event_id", event.ID, "type", event.EventType, "error", err)
			}
			// Fail the transaction so POS cannot "succeed" without stock/revenue updates
			return nil, fmt.Errorf("projection update: %w", err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit: %w", err)
	}

	return event, nil
}

func (s *Store) FindByIdempotencyKey(ctx context.Context, shopID, key string) (*Event, error) {
	shopID = strings.TrimSpace(shopID)
	if shopID == "" || strings.TrimSpace(key) == "" {
		return nil, apperrors.BadRequest("shop_id and idempotency_key are required")
	}
	tc, err := tenant.Require(ctx)
	if err != nil {
		return nil, fmt.Errorf("find event requires trusted tenant scope: %w", err)
	}
	if tc.LegacyShopID != shopID {
		return nil, apperrors.Forbidden("event shop does not match authenticated tenant scope")
	}
	var event *Event
	err = tenantdb.WithTenantTx(ctx, s.pool, pgx.TxOptions{}, func(txctx context.Context, tx pgx.Tx) error {
		var queryErr error
		event, queryErr = s.findByIdempotencyKeyTx(txctx, tx, shopID+":"+key)
		return queryErr
	})
	return event, err
}

func (s *Store) findByIdempotencyKeyTx(ctx context.Context, tx pgx.Tx, key string) (*Event, error) {
	const q = `
		SELECT id, event_type, shop_id, actor_user_id, idempotency_key,
			item_id, batch_number, expiry_date, quantity,
			unit_cost::text, total_cost::text, supplier_id, approved_by_id,
			waste_reason, waste_photo_url, payload, created_at, updated_at
		FROM "Event"
		WHERE idempotency_key = $1
	`
	row := tx.QueryRow(ctx, q, key)
	return scanEvent(row)
}

func (s *Store) GetByID(ctx context.Context, id string) (*Event, error) {
	var event *Event
	err := tenantdb.WithTenantTx(ctx, s.pool, pgx.TxOptions{}, func(txctx context.Context, tx pgx.Tx) error {
		const q = `SELECT id, event_type, shop_id, actor_user_id, idempotency_key,
			item_id, batch_number, expiry_date, quantity,
			unit_cost::text, total_cost::text, supplier_id, approved_by_id,
			waste_reason, waste_photo_url, payload, created_at, updated_at
			FROM "Event" WHERE id = $1 AND shop_id = current_setting('app.shop_id', true)`
		var queryErr error
		event, queryErr = scanEvent(tx.QueryRow(txctx, q, id))
		return queryErr
	})
	return event, err
}

// QueryByShopAndType returns events for a shop filtered by event type, ordered by created_at.
func (s *Store) QueryByShopAndType(ctx context.Context, shopID, eventType string, limit, offset int) ([]*Event, error) {
	shopID = strings.TrimSpace(shopID)
	if shopID == "" {
		return nil, apperrors.BadRequest("shop_id is required")
	}
	tc, err := tenant.Require(ctx)
	if err != nil {
		return nil, fmt.Errorf("query events requires trusted tenant scope: %w", err)
	}
	if tc.LegacyShopID != shopID {
		return nil, apperrors.Forbidden("event shop does not match authenticated tenant scope")
	}
	if limit <= 0 || limit > 2000 {
		limit = 500
	}
	if offset < 0 {
		offset = 0
	}
	var out []*Event
	err = tenantdb.WithTenantTx(ctx, s.pool, pgx.TxOptions{}, func(txctx context.Context, tx pgx.Tx) error {
		const q = `SELECT id, event_type, shop_id, actor_user_id, idempotency_key,
			item_id, batch_number, expiry_date, quantity,
			unit_cost::text, total_cost::text, supplier_id, approved_by_id,
			waste_reason, waste_photo_url, payload, created_at, updated_at
			FROM "Event" WHERE shop_id = $1 AND event_type = $2
			ORDER BY created_at DESC LIMIT $3 OFFSET $4`
		rows, queryErr := tx.Query(txctx, q, shopID, eventType, limit, offset)
		if queryErr != nil {
			return queryErr
		}
		defer rows.Close()
		for rows.Next() {
			e, scanErr := scanEvent(rows)
			if scanErr != nil {
				return scanErr
			}
			out = append(out, e)
		}
		return rows.Err()
	})
	return out, err
}

type scannable interface {
	Scan(dest ...any) error
}

func scanEvent(row scannable) (*Event, error) {
	var e Event
	var unitCostStr, totalCostStr *string
	var payloadBytes []byte

	err := row.Scan(
		&e.ID, &e.EventType, &e.ShopID, &e.ActorUserID, &e.IdempotencyKey,
		&e.ItemID, &e.BatchNumber, &e.ExpiryDate, &e.Quantity,
		&unitCostStr, &totalCostStr, &e.SupplierID, &e.ApprovedByID,
		&e.WasteReason, &e.WastePhotoURL, &payloadBytes, &e.CreatedAt, &e.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrEventNotFound
		}
		return nil, err
	}

	e.Payload = payloadBytes
	if unitCostStr != nil {
		m, err := money.New(*unitCostStr)
		if err == nil {
			e.UnitCost = &m
		}
	}
	if totalCostStr != nil {
		m, err := money.New(*totalCostStr)
		if err == nil {
			e.TotalCost = &m
		}
	}
	return &e, nil
}

func payloadsEqual(existing json.RawMessage, current map[string]interface{}) bool {
	if current == nil {
		current = map[string]interface{}{}
	}
	curBytes, err := json.Marshal(current)
	if err != nil {
		return false
	}
	// Normalize both via map for stable comparison
	var a, b map[string]interface{}
	if err := json.Unmarshal(existing, &a); err != nil {
		return false
	}
	if err := json.Unmarshal(curBytes, &b); err != nil {
		return false
	}
	ab, _ := json.Marshal(a)
	bb, _ := json.Marshal(b)
	return string(ab) == string(bb)
}

func normalizeSKU(s string) string {
	// Keep simple trim for now; TS uses normalizeSku helper
	for len(s) > 0 && (s[0] == ' ' || s[0] == '\t') {
		s = s[1:]
	}
	for len(s) > 0 && (s[len(s)-1] == ' ' || s[len(s)-1] == '\t') {
		s = s[:len(s)-1]
	}
	return s
}

func isUniqueViolation(err error) bool {
	// pgx wraps pgconn.PgError
	return err != nil && (contains(err.Error(), "23505") || contains(err.Error(), "unique constraint") || contains(err.Error(), "duplicate key"))
}

func contains(s, sub string) bool {
	return len(s) >= len(sub) && (s == sub || len(sub) == 0 ||
		func() bool {
			for i := 0; i+len(sub) <= len(s); i++ {
				if s[i:i+len(sub)] == sub {
					return true
				}
			}
			return false
		}())
}

// QueryEventsASC streams events oldest-first for projection rebuild.
// Use afterCreatedAt + afterID as a stable cursor (exclusive).
func (s *Store) QueryEventsASC(ctx context.Context, shopID string, afterCreatedAt *time.Time, afterID string, limit int) ([]*Event, error) {
	shopID = strings.TrimSpace(shopID)
	if shopID == "" || shopID == "*" {
		return nil, apperrors.BadRequest("projection rebuild requires one explicit shop scope")
	}
	if limit <= 0 {
		limit = 200
	}
	if limit > 1000 {
		limit = 1000
	}
	tc, err := tenant.Require(ctx)
	if err != nil {
		return nil, fmt.Errorf("query rebuild events requires tenant scope: %w", err)
	}
	if tc.LegacyShopID != shopID {
		return nil, apperrors.Forbidden("rebuild shop does not match tenant scope")
	}
	var out []*Event
	err = tenantdb.WithTenantTx(ctx, s.pool, pgx.TxOptions{}, func(txctx context.Context, tx pgx.Tx) error {
		const q = `SELECT id, event_type, shop_id, actor_user_id, idempotency_key,
			item_id, batch_number, expiry_date, quantity, unit_cost::text, total_cost::text,
			supplier_id, approved_by_id, waste_reason, waste_photo_url, payload, created_at, updated_at
			FROM "Event" WHERE shop_id = $1 AND
			($2::timestamptz IS NULL OR (created_at > $2 OR (created_at = $2 AND id > $3)))
			ORDER BY created_at ASC, id ASC LIMIT $4`
		rows, queryErr := tx.Query(txctx, q, shopID, afterCreatedAt, afterID, limit)
		if queryErr != nil {
			return queryErr
		}
		defer rows.Close()
		for rows.Next() {
			e, scanErr := scanEvent(rows)
			if scanErr != nil {
				return scanErr
			}
			out = append(out, e)
		}
		return rows.Err()
	})
	return out, err
}

// CountEvents returns approximate event count for progress.
func (s *Store) CountEvents(ctx context.Context, shopID string) (int64, error) {
	shopID = strings.TrimSpace(shopID)
	if shopID == "" || shopID == "*" {
		return 0, apperrors.BadRequest("event count requires one explicit shop scope")
	}
	tc, err := tenant.Require(ctx)
	if err != nil {
		return 0, fmt.Errorf("count events requires tenant scope: %w", err)
	}
	if tc.LegacyShopID != shopID {
		return 0, apperrors.Forbidden("event count shop does not match tenant scope")
	}
	var n int64
	err = tenantdb.WithTenantTx(ctx, s.pool, pgx.TxOptions{}, func(txctx context.Context, tx pgx.Tx) error {
		return tx.QueryRow(txctx, `SELECT COUNT(*) FROM "Event" WHERE shop_id = $1`, shopID).Scan(&n)
	})
	return n, err
}

type finishedGoodDeduction struct {
	ItemID   string  `json:"item_id"`
	Quantity float64 `json:"quantity"`
}

func parseFinishedGoodDeductions(payload map[string]interface{}) map[string]float64 {
	out := make(map[string]float64)
	raw, ok := payload["stock_deductions"]
	if !ok || raw == nil {
		return out
	}
	b, err := json.Marshal(raw)
	if err != nil {
		return out
	}
	var rows []finishedGoodDeduction
	if err := json.Unmarshal(b, &rows); err != nil {
		return out
	}
	for _, row := range rows {
		itemID := strings.TrimSpace(row.ItemID)
		if itemID != "" && row.Quantity > 0 {
			out[itemID] += row.Quantity
		}
	}
	return out
}

func validateAppendTenantScope(ctx context.Context, shopID string) (*tenant.Context, error) {
	tc, err := tenant.Require(ctx)
	if err != nil {
		return nil, fmt.Errorf("append event requires trusted tenant scope: %w", err)
	}
	if tc.LegacyShopID != shopID {
		return nil, apperrors.Forbidden("event shop does not match authenticated tenant scope")
	}
	return tc, nil
}

// normalizeRelatedEventPayload binds related events to the parent event's
// already-validated shop. A conflicting payload shop is rejected rather than
// silently overwritten.
func normalizeRelatedEventPayload(shopID string, input map[string]interface{}) (map[string]interface{}, []byte, error) {
	if strings.TrimSpace(shopID) == "" {
		return nil, nil, apperrors.BadRequest("related event shop scope is required")
	}
	payload := make(map[string]interface{}, len(input)+1)
	for key, value := range input {
		payload[key] = value
	}
	if suppliedShop, ok := payload["shop_id"].(string); ok && strings.TrimSpace(suppliedShop) != "" && suppliedShop != shopID {
		return nil, nil, apperrors.Forbidden("related event shop does not match authenticated tenant scope")
	}
	if suppliedShop, ok := payload["shopId"].(string); ok && strings.TrimSpace(suppliedShop) != "" && suppliedShop != shopID {
		return nil, nil, apperrors.Forbidden("related event shop does not match authenticated tenant scope")
	}
	payload["shop_id"] = shopID
	encoded, err := json.Marshal(payload)
	if err != nil {
		return nil, nil, fmt.Errorf("marshal related event payload: %w", err)
	}
	return payload, encoded, nil
}
