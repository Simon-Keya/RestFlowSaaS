package tenantdb

import (
	"context"
	"strings"
	"testing"
)

func TestScopedExecutorsRejectMissingTenantContextBeforeDatabaseAccess(t *testing.T) {
	ctx := context.Background()
	if _, err := Exec(ctx, nil, "SELECT 1"); err == nil || !strings.Contains(err.Error(), "tenant context required") {
		t.Fatalf("Exec should reject missing scope, got %v", err)
	}
	if _, err := Query(ctx, nil, "SELECT 1"); err == nil || !strings.Contains(err.Error(), "tenant context required") {
		t.Fatalf("Query should reject missing scope, got %v", err)
	}
	if err := QueryRow(ctx, nil, "SELECT 1").Scan(new(int)); err == nil || !strings.Contains(err.Error(), "tenant context required") {
		t.Fatalf("QueryRow should reject missing scope, got %v", err)
	}
	if _, err := Begin(ctx, nil); err == nil || !strings.Contains(err.Error(), "tenant context required") {
		t.Fatalf("Begin should reject missing scope, got %v", err)
	}
}
