package worker

import "testing"

func TestRequireJobShopIDRejectsMissingScope(t *testing.T) {
	_, err := requireJobShopID(&Job{Type: TypeReportExport})
	if err == nil {
		t.Fatal("expected tenant-scoped job without shop ID to be rejected")
	}
}

func TestRequireJobShopIDUsesExplicitColumnScope(t *testing.T) {
	shopID := "shop-123"
	got, err := requireJobShopID(&Job{Type: TypeReportExport, ShopID: &shopID})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got != shopID {
		t.Fatalf("expected %q, got %q", shopID, got)
	}
}

func TestRequireJobShopIDRejectsConflictingPayloadScope(t *testing.T) {
	shopID := "shop-123"
	_, err := requireJobShopID(&Job{
		Type:   TypeReportExport,
		ShopID: &shopID,
		Payload: map[string]interface{}{
			"shop_id": "shop-456",
		},
	})
	if err == nil {
		t.Fatal("expected conflicting durable and payload shop scopes to be rejected")
	}
}

func TestRequireJobShopIDRejectsPayloadOnlyScope(t *testing.T) {
	_, err := requireJobShopID(&Job{Type: TypeReportExport, Payload: map[string]interface{}{"shop_id": "shop-789"}})
	if err == nil {
		t.Fatal("expected payload-only tenant scope to be rejected")
	}
}

func TestRequireJobShopIDRejectsWildcardScope(t *testing.T) {
	shopID := "*"
	_, err := requireJobShopID(&Job{Type: TypeFullProjectionRebuild, ShopID: &shopID})
	if err == nil {
		t.Fatal("expected wildcard tenant scope to be rejected")
	}
}
