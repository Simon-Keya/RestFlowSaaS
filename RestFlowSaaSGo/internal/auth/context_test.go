package auth

import (
	"context"
	"testing"
)

func TestShopIDFromContextDoesNotInventLegacyShop(t *testing.T) {
	if got := ShopIDFromContext(context.Background()); got != "" {
		t.Fatalf("expected missing shop context to be empty, got %q", got)
	}
}

func TestShopIDFromContextReturnsExplicitShop(t *testing.T) {
	ctx := context.WithValue(context.Background(), CtxShopID, "shop-123")
	if got := ShopIDFromContext(ctx); got != "shop-123" {
		t.Fatalf("expected explicit shop ID, got %q", got)
	}
}

func TestRequireShopIDRejectsMissingShop(t *testing.T) {
	if _, err := RequireShopID(context.Background()); err == nil {
		t.Fatal("expected missing shop identity to be rejected")
	}
}
