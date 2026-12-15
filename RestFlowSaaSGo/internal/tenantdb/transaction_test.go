package tenantdb

import (
	"context"
	"testing"

	"github.com/restflow/api-go/internal/tenant"
)

func TestSettingsFromContextRequiresValidatedTenant(t *testing.T) {
	if _, err := SettingsFromContext(context.Background()); err == nil {
		t.Fatal("expected missing tenant context to fail closed")
	}
}

func TestSettingsFromContextCopiesServerResolvedScope(t *testing.T) {
	tc := &tenant.Context{
		UserID: "user-1", TenantID: "tenant-1", ShopID: "shop-1",
		LegacyShopID: "legacy-shop-1", MembershipID: "membership-1",
		Role: "OWNER", TenantStatus: "ACTIVE", IsActive: true,
	}
	got, err := SettingsFromContext(tenant.WithContext(context.Background(), tc))
	if err != nil {
		t.Fatalf("SettingsFromContext returned error: %v", err)
	}
	if got.UserID != tc.UserID || got.TenantID != tc.TenantID ||
		got.ShopID != tc.LegacyShopID || got.InternalShopID != tc.ShopID ||
		got.MembershipID != tc.MembershipID || got.Role != tc.Role {
		t.Fatalf("unexpected settings: %#v", got)
	}
}

func TestSettingsFromContextRejectsSuspendedTenant(t *testing.T) {
	tc := &tenant.Context{
		UserID: "user-1", TenantID: "tenant-1", ShopID: "shop-1",
		LegacyShopID: "legacy-shop-1", MembershipID: "membership-1",
		Role: "OWNER", TenantStatus: "SUSPENDED", IsActive: true,
	}
	if _, err := SettingsFromContext(tenant.WithContext(context.Background(), tc)); err == nil {
		t.Fatal("expected suspended tenant to fail closed")
	}
}
