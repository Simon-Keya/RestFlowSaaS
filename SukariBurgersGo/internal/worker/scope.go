package worker

import (
	"context"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/restflow/api-go/internal/tenant"
	"strings"
)

// requireJobShopID ensures every tenant-scoped worker has an explicit, stable
// shop scope. If both durable job columns and payload carry a shop ID, they
// must agree; a payload must never override the durable job scope.
func requireJobShopID(job *Job) (string, error) {
	if job == nil {
		return "", fmt.Errorf("job is required")
	}

	columnShopID := ""
	if job.ShopID != nil {
		columnShopID = strings.TrimSpace(*job.ShopID)
	}
	payloadShopID := strings.TrimSpace(job.PayloadString("shop_id", ""))

	if columnShopID != "" && payloadShopID != "" && columnShopID != payloadShopID {
		return "", fmt.Errorf("job shop scope mismatch between shop_id column and payload")
	}
	if columnShopID == "" {
		return "", fmt.Errorf("durable BackgroundJob.shop_id is required for tenant-scoped job %q", job.Type)
	}
	if columnShopID == "*" {
		return "", fmt.Errorf("wildcard shop scope is forbidden for tenant-scoped job %q", job.Type)
	}
	return columnShopID, nil
}

// resolveJobTenantContext resolves the durable legacy shop identifier through
// the tenant hierarchy. Tenant/internal IDs are never accepted from job payload.
// This lookup is a control-plane operation and must run using the worker's
// restricted control-plane connection before opening the tenant transaction.
func resolveJobTenantContext(ctx context.Context, pool *pgxpool.Pool, job *Job) (*tenant.Context, error) {
	legacyShopID, err := requireJobShopID(job)
	if err != nil {
		return nil, err
	}
	if pool == nil {
		return nil, fmt.Errorf("worker database pool is required")
	}
	var tc tenant.Context
	err = pool.QueryRow(ctx, `
        SELECT s.id, s.legacy_shop_id, s.tenant_id, t.status::text
        FROM shops s JOIN tenants t ON t.id = s.tenant_id
        WHERE s.legacy_shop_id = $1 AND s.is_active = TRUE
        LIMIT 1`, legacyShopID).Scan(&tc.ShopID, &tc.LegacyShopID, &tc.TenantID, &tc.TenantStatus)
	if err != nil {
		return nil, fmt.Errorf("resolve active tenant for job %s: %w", job.ID, err)
	}
	tc.UserID = "system:background-worker"
	tc.MembershipID = "system:background-worker"
	tc.Role = "SYSTEM_WORKER"
	tc.IsActive = true
	if tc.TenantStatus != "ACTIVE" {
		return nil, fmt.Errorf("tenant %s is not active", tc.TenantID)
	}
	return &tc, nil
}
