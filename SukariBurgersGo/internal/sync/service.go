package sync

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/restflow/api-go/internal/eventstore"
	"github.com/restflow/api-go/internal/tenant"
	apperrors "github.com/restflow/api-go/pkg/errors"
)

type Service struct {
	pool       *pgxpool.Pool
	eventStore *eventstore.Store
}

func NewService(pool *pgxpool.Pool, es *eventstore.Store) *Service {
	return &Service{pool: pool, eventStore: es}
}

type BulkEvent struct {
	EventType      string                 `json:"event_type"`
	IdempotencyKey string                 `json:"idempotency_key"`
	Payload        map[string]interface{} `json:"payload"`
	ClientID       string                 `json:"client_id"`
}

type BulkResult struct {
	Accepted int                      `json:"accepted"`
	Replayed int                      `json:"replayed"`
	Failed   int                      `json:"failed"`
	Results  []map[string]interface{} `json:"results"`
}

func (s *Service) Bulk(ctx context.Context, shopID, actorUserID string, events []BulkEvent) (*BulkResult, error) {
	if len(events) == 0 {
		return nil, apperrors.BadRequest("events array required")
	}
	if len(events) > 100 {
		return nil, apperrors.BadRequest("max 100 events per bulk sync")
	}
	shopID, err := tenant.RequireShopIDValue(shopID)
	if err != nil {
		return nil, err
	}
	var actorPtr *string
	if actorUserID != "" {
		actorPtr = &actorUserID
	}
	result := &BulkResult{Results: []map[string]interface{}{}}
	seen := make(map[string]struct{}, len(events))
	for _, ev := range events {
		if ev.ClientID == "" {
			result.Failed++
			result.Results = append(result.Results, map[string]interface{}{"error": "stable client_id required", "status": "failed"})
			continue
		}
		if _, duplicate := seen[ev.ClientID]; duplicate {
			result.Failed++
			result.Results = append(result.Results, map[string]interface{}{"client_id": ev.ClientID, "error": "duplicate client_id in sync batch", "status": "failed"})
			continue
		}
		seen[ev.ClientID] = struct{}{}
		key := ev.IdempotencyKey
		if key == "" {
			key = "sync-client-" + ev.ClientID
		}
		payload := map[string]interface{}{
			"shop_id":              shopID,
			"client_id":            ev.ClientID,
			"requested_event_type": ev.EventType,
			"body":                 ev.Payload,
		}
		existing, findErr := s.eventStore.FindByIdempotencyKey(ctx, shopID, key)
		if findErr != nil && !errors.Is(findErr, eventstore.ErrEventNotFound) {
			result.Failed++
			result.Results = append(result.Results, map[string]interface{}{"client_id": ev.ClientID, "error": findErr.Error(), "status": "failed"})
			continue
		}
		event, appendErr := s.eventStore.Append(ctx, eventstore.AppendInput{
			// Offline bulk sync is an audit acknowledgement only. Business events
			// must be replayed through their normal domain endpoint and validation.
			EventType: eventstore.EventClientSyncAck, ActorUserID: actorPtr,
			IdempotencyKey: key, Payload: payload,
		})
		if appendErr != nil {
			result.Failed++
			result.Results = append(result.Results, map[string]interface{}{"client_id": ev.ClientID, "error": appendErr.Error(), "status": "failed"})
			continue
		}
		status := "accepted"
		if existing != nil {
			result.Replayed++
			status = "replayed"
		} else {
			result.Accepted++
		}
		result.Results = append(result.Results, map[string]interface{}{"client_id": ev.ClientID, "event_id": event.ID, "status": status})
	}
	return result, nil
}
