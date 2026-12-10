package finishedgoods

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/restflow/api-go/internal/tenant"
	"github.com/restflow/api-go/internal/tenantdb"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/restflow/api-go/internal/eventstore"
	apperrors "github.com/restflow/api-go/pkg/errors"
	"github.com/restflow/api-go/pkg/money"
)

type Service struct {
	pool *pgxpool.Pool
	es   *eventstore.Store
}

func NewService(pool *pgxpool.Pool, es *eventstore.Store) *Service {
	return &Service{pool: pool, es: es}
}

func (s *Service) List(ctx context.Context, shopID string) ([]map[string]interface{}, error) {
	shopID, err := tenant.RequireShopIDValue(shopID)
	if err != nil {
		return nil, err
	}
	rows, err := tenantdb.Query(ctx, s.pool, `
		SELECT p.item_id, COALESCE(i.name, p.item_id), p.available_stock, p.total_value::text
		FROM "InventoryProjection" p
		LEFT JOIN "Item" i ON i.item_id = p.item_id
		WHERE p.shop_id = $1
		ORDER BY i.name NULLS LAST`, shopID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []map[string]interface{}
	for rows.Next() {
		var id, name, val string
		var stock float64
		_ = rows.Scan(&id, &name, &stock, &val)
		v := 0.0
		if m, e := money.New(val); e == nil {
			v = m.Float64()
		}
		out = append(out, map[string]interface{}{
			"item_id": id, "name": name, "available_stock": stock, "total_value": v,
		})
	}
	if out == nil {
		out = []map[string]interface{}{}
	}
	return out, nil
}

type AddInput struct {
	ShopID         string  `json:"shop_id"`
	ItemID         string  `json:"item_id"`
	ItemName       string  `json:"item_name"`
	Units          string  `json:"units"`
	BatchNumber    string  `json:"batch_number"`
	ExpiryDate     string  `json:"expiry_date"`
	ActorUserID    string  `json:"actor_user_id"`
	IdempotencyKey string  `json:"idempotency_key"`
	Quantity       float64 `json:"quantity"`
	UnitCost       float64 `json:"unit_cost"`
}

func (s *Service) Add(ctx context.Context, in AddInput) (map[string]interface{}, error) {
	if in.ItemID == "" || in.Quantity <= 0 || strings.TrimSpace(in.BatchNumber) == "" {
		return nil, apperrors.BadRequest("item_id, batch_number and positive quantity required")
	}
	shopID, err := tenant.RequireShopIDValue(in.ShopID)
	if err != nil {
		return nil, err
	}
	in.ShopID = shopID
	if in.IdempotencyKey == "" {
		in.IdempotencyKey = fmt.Sprintf("fg-add-%s-%s", in.ItemID, in.BatchNumber)
	}
	var actor *string
	if in.ActorUserID != "" {
		actor = &in.ActorUserID
	}
	var expiryDate *time.Time
	if strings.TrimSpace(in.ExpiryDate) != "" {
		parsed, parseErr := time.Parse(time.RFC3339, in.ExpiryDate)
		if parseErr != nil {
			parsed, parseErr = time.Parse("2006-01-02", in.ExpiryDate)
		}
		if parseErr != nil {
			return nil, apperrors.BadRequest("expiry_date must be an ISO date or timestamp")
		}
		expiryDate = &parsed
	}
	uc := money.FromFloatUnitCost(in.UnitCost)
	tc := uc.MulQty(in.Quantity).AsTotal()
	payload := map[string]interface{}{
		"shop_id": in.ShopID, "item_id": in.ItemID, "item_name": in.ItemName,
		"quantity": in.Quantity, "unit_cost": uc.Float64(), "total_cost": tc.Float64(),
		"units": in.Units, "batch_number": in.BatchNumber,
	}
	itemID := in.ItemID
	qty := in.Quantity
	event, err := s.es.Append(ctx, eventstore.AppendInput{
		EventType: eventstore.EventFinishedGoodAdded, ActorUserID: actor,
		ItemID: &itemID, BatchNumber: &in.BatchNumber, ExpiryDate: expiryDate,
		Quantity: &qty, UnitCost: &uc, TotalCost: &tc,
		IdempotencyKey: in.IdempotencyKey, Payload: payload,
	})
	if err != nil {
		return nil, err
	}
	return map[string]interface{}{"success": true, "eventId": event.ID}, nil
}

type AdjustInput struct {
	ShopID              string  `json:"shop_id"`
	ItemID              string  `json:"item_id"`
	BatchNumber         string  `json:"batch_number"`
	Reason              string  `json:"reason"`
	ActorUserID         string  `json:"actor_user_id"`
	IdempotencyKey      string  `json:"idempotency_key"`
	QuantityDelta       float64 `json:"adjustment_quantity"`
	LegacyQuantityDelta float64 `json:"quantity_delta"`
	UnitCost            float64 `json:"unit_cost"`
}

func (s *Service) Adjust(ctx context.Context, in AdjustInput) (map[string]interface{}, error) {
	if in.QuantityDelta == 0 {
		in.QuantityDelta = in.LegacyQuantityDelta
	}
	if in.ItemID == "" || in.QuantityDelta == 0 || strings.TrimSpace(in.BatchNumber) == "" {
		return nil, apperrors.BadRequest("item_id, batch_number and non-zero adjustment_quantity required")
	}
	shopID, err := tenant.RequireShopIDValue(in.ShopID)
	if err != nil {
		return nil, err
	}
	in.ShopID = shopID
	if in.IdempotencyKey == "" {
		in.IdempotencyKey = fmt.Sprintf("fg-adjust-%s-%s-%s-%g", in.ItemID, in.BatchNumber, in.Reason, in.QuantityDelta)
	}
	var actor *string
	if in.ActorUserID != "" {
		actor = &in.ActorUserID
	}
	itemID := in.ItemID
	qty := in.QuantityDelta
	uc := money.FromFloatUnitCost(in.UnitCost)
	payload := map[string]interface{}{
		"shop_id": in.ShopID, "item_id": in.ItemID, "batch_number": in.BatchNumber,
		"quantity_delta": in.QuantityDelta, "adjustment_quantity": in.QuantityDelta,
		"quantity": in.QuantityDelta, "reason": in.Reason, "unit_cost": uc.Float64(),
	}
	event, err := s.es.Append(ctx, eventstore.AppendInput{
		EventType: eventstore.EventFinishedGoodAdjusted, ActorUserID: actor,
		ItemID: &itemID, BatchNumber: &in.BatchNumber, Quantity: &qty, UnitCost: &uc,
		IdempotencyKey: in.IdempotencyKey, Payload: payload,
	})
	if err != nil {
		return nil, err
	}
	return map[string]interface{}{"success": true, "eventId": event.ID}, nil
}
