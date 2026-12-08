package projections

import (
	"encoding/json"
	"testing"

	"github.com/restflow/api-go/internal/eventstore"
)

func TestProjectionShopIDPrefersPersistedEventTenant(t *testing.T) {
	event := &eventstore.Event{EventType: eventstore.EventPosSale, ShopID: "tenant-event"}
	got, err := projectionShopID(event, map[string]interface{}{"shop_id": "tenant-payload"})
	if err != nil {
		t.Fatalf("projectionShopID() error = %v", err)
	}
	if got != "tenant-event" {
		t.Fatalf("projectionShopID() = %q, want event tenant", got)
	}
}

func TestProjectionShopIDUsesLegacyPayloadTenant(t *testing.T) {
	event := &eventstore.Event{EventType: eventstore.EventPosSale, Payload: json.RawMessage(`{"shop_id":"legacy-tenant"}`)}
	got, err := projectionShopID(event, map[string]interface{}{"shop_id": "legacy-tenant"})
	if err != nil {
		t.Fatalf("projectionShopID() error = %v", err)
	}
	if got != "legacy-tenant" {
		t.Fatalf("projectionShopID() = %q, want legacy-tenant", got)
	}
}

func TestProjectionShopIDRejectsUnscopedInventoryMutation(t *testing.T) {
	event := &eventstore.Event{EventType: eventstore.EventPosSale}
	if _, err := projectionShopID(event, map[string]interface{}{}); err == nil {
		t.Fatal("projectionShopID() accepted an unscoped POS sale")
	}
}

func TestProjectionShopIDDoesNotInventTenantForNonProjectionEvent(t *testing.T) {
	event := &eventstore.Event{EventType: eventstore.EventOrderStatusUpdated}
	got, err := projectionShopID(event, map[string]interface{}{})
	if err != nil {
		t.Fatalf("projectionShopID() error = %v", err)
	}
	if got != "" {
		t.Fatalf("projectionShopID() = %q, want empty", got)
	}
}
