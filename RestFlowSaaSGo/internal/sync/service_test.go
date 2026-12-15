package sync

import (
	"testing"

	"github.com/restflow/api-go/internal/eventstore"
)

func TestOfflineEventAllowlist(t *testing.T) {
	if !isOfflineEventAllowed(eventstore.EventClientSyncAck) {
		t.Fatal("client_sync_ack must be accepted")
	}
	blocked := []string{
		eventstore.EventPosSale,
		eventstore.EventReceived,
		eventstore.EventRefillRequested,
		eventstore.EventProductionFinished,
		eventstore.EventWasteRecorded,
		eventstore.EventStockCountCompleted,
		eventstore.EventMpesaCallbackProcessed,
		eventstore.EventStripePaymentSucceeded,
		eventstore.EventApprovalGranted,
		eventstore.EventUserRoleChanged,
		"tenant_suspended",
		"",
	}
	for _, eventType := range blocked {
		if isOfflineEventAllowed(eventType) {
			t.Errorf("expected %q to be rejected", eventType)
		}
	}
}
