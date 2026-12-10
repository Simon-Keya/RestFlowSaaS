package tenant

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrNoMembershipGrant       = errors.New("no membership grant")
	ErrTenantHierarchyRequired = errors.New("tenant hierarchy migration is required")
)

// Resolver loads membership and shop grants from Phase 1A tables.
type Resolver struct {
	pool *pgxpool.Pool
}

func NewResolver(pool *pgxpool.Pool) *Resolver {
	return &Resolver{pool: pool}
}

// Resolve validates that userID may operate on an explicitly claimed legacy shop ID.
func (r *Resolver) Resolve(ctx context.Context, userID, claimedLegacyShopID string) (*Context, error) {
	if userID == "" {
		return nil, errors.New("user id required")
	}
	if claimedLegacyShopID == "" {
		return nil, errors.New("shop id required")
	}

	if r == nil || r.pool == nil {
		return nil, errors.New("tenant resolver database pool required")
	}

	tablesPresent, err := r.HierarchyTablesPresent(ctx)
	if err != nil {
		return nil, fmt.Errorf("inspect tenant hierarchy: %w", err)
	}

	if err := requireHierarchyTables(tablesPresent); err != nil {
		return nil, err
	}

	const q = `
SELECT m.id, m.tenant_id, m.role::text, m.is_active,
       t.status::text,
       s.id, s.legacy_shop_id
FROM memberships m
JOIN tenants t ON t.id = m.tenant_id
JOIN membership_shops ms ON ms.membership_id = m.id
JOIN shops s ON s.id = ms.shop_id
WHERE m.user_id = $1
  AND s.legacy_shop_id = $2
  AND s.tenant_id = m.tenant_id
  AND m.is_active = true
  AND s.is_active = true
LIMIT 1`

	var tc Context
	err := r.pool.QueryRow(ctx, q, userID, claimedLegacyShopID).Scan(
		&tc.MembershipID, &tc.TenantID, &tc.Role, &tc.IsActive,
		&tc.TenantStatus,
		&tc.ShopID, &tc.LegacyShopID,
	)
	if err == nil {
		tc.UserID = userID
		if tc.TenantStatus != "ACTIVE" {
			return nil, fmt.Errorf("tenant status %s", tc.TenantStatus)
		}
		return &tc, nil
	}

	if errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("%w for shop %s", ErrNoMembershipGrant, claimedLegacyShopID)
	}
	// Unexpected DB error — fail closed rather than granting legacy access.
	return nil, fmt.Errorf("membership resolve failed: %w", err)
}

// ResolveSystemShop creates a narrowly scoped system-worker context for a
// durable job whose shop_id was stored in the trusted BackgroundJob column.
// It verifies the shop and tenant are still active; it does not accept tenant
// identity from the job payload.
func (r *Resolver) ResolveSystemShop(ctx context.Context, legacyShopID string) (*Context, error) {
	if r == nil || r.pool == nil {
		return nil, errors.New("tenant resolver database pool required")
	}
	if legacyShopID == "" {
		return nil, errors.New("legacy shop id required")
	}
	const q = `SELECT t.id, t.status::text, s.id, s.legacy_shop_id
		FROM shops s JOIN tenants t ON t.id = s.tenant_id
		WHERE s.legacy_shop_id = $1 AND s.is_active = true
		AND t.status::text = 'ACTIVE' LIMIT 1`
	var tc Context
	err := r.pool.QueryRow(ctx, q, legacyShopID).Scan(&tc.TenantID, &tc.TenantStatus, &tc.ShopID, &tc.LegacyShopID)
	if err != nil {
		return nil, fmt.Errorf("resolve active worker shop: %w", err)
	}
	tc.UserID = "system:restflow-worker"
	tc.MembershipID = "system:restflow-worker:" + tc.ShopID
	tc.Role = "SYSTEM"
	tc.IsActive = true
	return &tc, nil
}

// HierarchyTablesPresent distinguishes an unapplied hierarchy migration from a
// database inspection failure. Treating an inspection error as "not installed"
// would silently enable legacy tenant resolution during an outage or permission
// regression, so callers must fail closed when err is non-nil.
func (r *Resolver) HierarchyTablesPresent(ctx context.Context) (bool, error) {
	if r == nil || r.pool == nil {
		return false, errors.New("tenant resolver database pool required")
	}
	var n int
	err := r.pool.QueryRow(ctx, `
SELECT COUNT(*) FROM information_schema.tables
WHERE table_schema = current_schema() AND table_name IN ('tenants','shops','memberships','membership_shops')
`).Scan(&n)
	if err != nil {
		return false, fmt.Errorf("query tenant hierarchy metadata: %w", err)
	}
	return validateHierarchyTableCount(n)
}

func requireHierarchyTables(present bool) error {
	if !present {
		return ErrTenantHierarchyRequired
	}
	return nil
}

func validateHierarchyTableCount(n int) (bool, error) {
	if n != 0 && n != 4 {
		return false, fmt.Errorf("tenant hierarchy is partially installed: found %d of 4 required tables", n)
	}
	return n == 4, nil
}
