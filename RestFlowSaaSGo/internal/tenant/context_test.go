package tenant

import (
	"context"
	"strings"
	"testing"
)

func TestRequireRejectsMissingContext(t *testing.T) {
	if _, err := Require(context.Background()); err == nil || !strings.Contains(err.Error(), "tenant context required") {
		t.Fatalf("expected missing tenant context error, got %v", err)
	}
}

func TestRequireRejectsIncompleteContext(t *testing.T) {
	tc := &Context{IsActive: true, TenantStatus: "ACTIVE", UserID: "user-1"}
	if _, err := Require(WithContext(context.Background(), tc)); err == nil || !strings.Contains(err.Error(), "incomplete") {
		t.Fatalf("expected incomplete context error, got %v", err)
	}
}

func TestRequireRejectsNonActiveTenant(t *testing.T) {
	tc := &Context{UserID: "u", TenantID: "t", ShopID: "s", LegacyShopID: "legacy-s", MembershipID: "m", Role: "OWNER", IsActive: true, TenantStatus: "SUSPENDED"}
	if _, err := Require(WithContext(context.Background(), tc)); err == nil || !strings.Contains(err.Error(), "tenant not active") {
		t.Fatalf("expected suspended tenant error, got %v", err)
	}
}

func TestRequireAcceptsCompleteActiveContext(t *testing.T) {
	tc := &Context{UserID: "u", TenantID: "t", ShopID: "s", LegacyShopID: "legacy-s", MembershipID: "m", Role: "OWNER", IsActive: true, TenantStatus: "ACTIVE"}
	got, err := Require(WithContext(context.Background(), tc))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got != tc {
		t.Fatal("expected original validated context")
	}
}
