package eventstore

import (
	"context"
	"testing"

	"github.com/restflow/api-go/internal/tenant"
)

func TestValidateAppendTenantScopeRequiresTrustedContext(t *testing.T) {
	if _, err := validateAppendTenantScope(context.Background(), "shop-a"); err == nil {
		t.Fatal("expected missing tenant context to fail closed")
	}
}

func TestValidateAppendTenantScopeRejectsCrossShopPayload(t *testing.T) {
	tc := &tenant.Context{TenantID: "tenant-a", ShopID: "shop-uuid-a", LegacyShopID: "shop-a", UserID: "user-a", MembershipID: "membership-a", Role: "MANAGER", TenantStatus: "ACTIVE", IsActive: true}
	ctx := tenant.WithContext(context.Background(), tc)
	if _, err := validateAppendTenantScope(ctx, "shop-b"); err == nil {
		t.Fatal("expected event shop mismatch to fail closed")
	}
}

func TestValidateAppendTenantScopeAcceptsMatchingTrustedContext(t *testing.T) {
	tc := &tenant.Context{TenantID: "tenant-a", ShopID: "shop-uuid-a", LegacyShopID: "shop-a", UserID: "user-a", MembershipID: "membership-a", Role: "MANAGER", TenantStatus: "ACTIVE", IsActive: true}
	ctx := tenant.WithContext(context.Background(), tc)
	got, err := validateAppendTenantScope(ctx, "shop-a")
	if err != nil {
		t.Fatalf("unexpected scope error: %v", err)
	}
	if got.TenantID != "tenant-a" {
		t.Fatalf("unexpected tenant: %s", got.TenantID)
	}
}
