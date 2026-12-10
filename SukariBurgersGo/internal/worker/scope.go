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
	shopID := columnShopID
	if shopID == "" {
		return "", fmt.Errorf("durable BackgroundJob.shop_id is required for tenant-scoped job %q", job.Type)
	}
	return shopID, nil
}

// withJobTenantScope resolves the durable job shop against active tenant
// hierarchy records and attaches a system-only trusted scope. The payload is
// never allowed to supply tenant or internal shop identity.
func withJobTenantScope(ctx context.Context, pool *pgxpool.Pool, job *Job) (context.Context, string, error) {
	shopID, err := requireJobShopID(job)
	if err != nil {
		return nil, "", err
	}
	resolver := tenant.NewResolver(pool)
	tc, err := resolver.ResolveSystemShop(ctx, shopID)
	if err != nil {
		return nil, "", err
	}
	return tenant.WithContext(ctx, tc), shopID, nil
}
