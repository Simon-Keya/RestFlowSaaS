package eventstore

import (
	"encoding/json"
	"testing"
)

func TestNormalizeRelatedEventPayloadBindsParentShop(t *testing.T) {
	payload, encoded, err := normalizeRelatedEventPayload("shop-a", map[string]interface{}{"order_id": "order-1"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if payload["shop_id"] != "shop-a" {
		t.Fatalf("shop_id = %v, want shop-a", payload["shop_id"])
	}
	var decoded map[string]interface{}
	if err := json.Unmarshal(encoded, &decoded); err != nil {
		t.Fatalf("invalid JSON: %v", err)
	}
	if decoded["shop_id"] != "shop-a" {
		t.Fatalf("encoded shop_id = %v", decoded["shop_id"])
	}
}

func TestNormalizeRelatedEventPayloadRejectsCrossShopOverride(t *testing.T) {
	if _, _, err := normalizeRelatedEventPayload("shop-a", map[string]interface{}{"shop_id": "shop-b"}); err == nil {
		t.Fatal("expected cross-shop related event to be rejected")
	}
	if _, _, err := normalizeRelatedEventPayload("shop-a", map[string]interface{}{"shopId": "shop-b"}); err == nil {
		t.Fatal("expected camel-case cross-shop related event to be rejected")
	}
}
