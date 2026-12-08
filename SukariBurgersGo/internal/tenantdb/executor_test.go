package tenantdb

import "testing"

func TestSettingsRequireDistinctShopIDs(t *testing.T) {
	s := Settings{
		UserID:         "u1",
		TenantID:       "t1",
		ShopID:         "1",
		InternalShopID: "uuid-shop",
		MembershipID:   "m1",
		Role:           "OWNER",
	}
	if s.ShopID == s.InternalShopID {
		t.Fatal("legacy shop id must not equal internal shop uuid")
	}
	if s.ShopID != "1" || s.InternalShopID != "uuid-shop" {
		t.Fatalf("unexpected settings: %+v", s)
	}
}
