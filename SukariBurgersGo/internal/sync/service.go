package sync

import (
	"context"
	"fmt"
	"strings"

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

// Bulk sync is an acknowledgement/audit endpoint, not a privileged event
// ingestion bypass. Domain mutations must replay through their authenticated,
// validated domain endpoints and carry their own idempotency keys.
func isOfflineEventAllowed(eventType string) bool {
	return strings.TrimSpace(eventType) == eventstore.EventClientSyncAck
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
	for _, ev := range events {
		if !isOfflineEventAllowed(ev.EventType) {
			result.Failed++
			result.Results = append(result.Results, map[string]interface{}{"error": "event_type is not permitted through offline sync; use the authenticated domain endpoint", "client_id": ev.ClientID, "status": "rejected"})
			continue
		}
		key := strings.TrimSpace(ev.IdempotencyKey)
		if key == "" && strings.TrimSpace(ev.ClientID) != "" {
			key = "offline-sync-" + strings.TrimSpace(ev.EventType) + "-" + strings.TrimSpace(ev.ClientID)
		}
		if key == "" || strings.TrimSpace(ev.ClientID) == "" {
			result.Failed++
			result.Results = append(result.Results, map[string]interface{}{"error": "client_id and a stable idempotency_key are required", "client_id": ev.ClientID, "status": "rejected"})
			continue
		}
		payload := ev.Payload
		if payload == nil {
			payload = map[string]interface{}{}
		}
		payload["shop_id"] = shopID
		if ev.ClientID != "" {
			payload["client_id"] = ev.ClientID
		}
		event, err := s.eventStore.Append(ctx, eventstore.AppendInput{
			EventType: ev.EventType, ActorUserID: actorPtr, IdempotencyKey: key, Payload: payload,
		})
		if err != nil {
			result.Failed++
			result.Results = append(result.Results, map[string]interface{}{
				"client_id": ev.ClientID, "error": err.Error(), "status": "failed",
			})
			continue
		}
		// Append performs an atomic idempotency check under the tenant transaction.
		// A retry returns the existing event; do not perform an unsafe preflight read.
		result.Accepted++
		result.Results = append(result.Results, map[string]interface{}{
			"client_id": ev.ClientID, "event_id": event.ID, "status": "accepted_or_replayed",
		})
		// Ack is also idempotent and must not be silently discarded on failure.
		_, ackErr := s.eventStore.Append(ctx, eventstore.AppendInput{
			EventType: eventstore.EventClientSyncAck, ActorUserID: actorPtr,
			IdempotencyKey: fmt.Sprintf("sync-ack-%s", event.ID),
			Payload:        map[string]interface{}{"event_id": event.ID, "client_id": ev.ClientID, "shop_id": shopID},
		})
		if ackErr != nil {
			result.Failed++
			result.Results = append(result.Results, map[string]interface{}{"client_id": ev.ClientID, "event_id": event.ID, "error": "event accepted but acknowledgement failed; retry with the same idempotency key", "status": "ack_pending"})
		}
	}
	return result, nil
}
