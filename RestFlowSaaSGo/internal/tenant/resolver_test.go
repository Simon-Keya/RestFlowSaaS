package tenant

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestResolveRequiresAuthenticatedUser(t *testing.T) {
	resolver := NewResolver(nil)
	_, err := resolver.Resolve(context.Background(), "", "shop-1")
	if err == nil || !strings.Contains(err.Error(), "user id required") {
		t.Fatalf("expected user id validation error, got %v", err)
	}
}

func TestResolveRequiresExplicitShop(t *testing.T) {
	resolver := NewResolver(nil)
	_, err := resolver.Resolve(context.Background(), "user-1", "")
	if err == nil || !strings.Contains(err.Error(), "shop id required") {
		t.Fatalf("expected explicit shop validation error, got %v", err)
	}
}

func TestResolveRequiresDatabasePool(t *testing.T) {
	resolver := NewResolver(nil)
	_, err := resolver.Resolve(context.Background(), "user-1", "shop-1")
	if err == nil || !strings.Contains(err.Error(), "database pool required") {
		t.Fatalf("expected database pool validation error, got %v", err)
	}
}

func TestHierarchyTableCountRequiresAllOrNone(t *testing.T) {
	tests := []struct {
		name      string
		count     int
		wantReady bool
		wantError bool
	}{
		{name: "not installed", count: 0, wantReady: false},
		{name: "fully installed", count: 4, wantReady: true},
		{name: "partial migration one table", count: 1, wantError: true},
		{name: "partial migration three tables", count: 3, wantError: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ready, err := validateHierarchyTableCount(tt.count)
			if (err != nil) != tt.wantError {
				t.Fatalf("error = %v, wantError %v", err, tt.wantError)
			}
			if err == nil && ready != tt.wantReady {
				t.Fatalf("ready = %v, want %v", ready, tt.wantReady)
			}
		})
	}
}

func TestRequireHierarchyTablesFailsClosed(t *testing.T) {
	err := requireHierarchyTables(false)
	if !errors.Is(err, ErrTenantHierarchyRequired) {
		t.Fatalf("expected hierarchy-required error, got %v", err)
	}
}

func TestRequireHierarchyTablesAcceptsInstalledHierarchy(t *testing.T) {
	if err := requireHierarchyTables(true); err != nil {
		t.Fatalf("unexpected error for installed hierarchy: %v", err)
	}
}
