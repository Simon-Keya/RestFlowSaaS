// Package tenantdb provides the transaction boundary required by PostgreSQL
// row-level security. It deliberately does not enable RLS by itself: callers
// must migrate protected queries to this boundary before policies are enabled.
package tenantdb

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/restflow/api-go/internal/tenant"
)

type txContextKey struct{}

// WithTxContext attaches the active transaction to a derived context.
func WithTxContext(ctx context.Context, tx pgx.Tx) context.Context {
	return context.WithValue(ctx, txContextKey{}, tx)
}

// ExecutorFor returns the active tenant transaction when present, otherwise pool.
// Tenant-sensitive worker handlers must use this instead of bypassing the tx.
func ExecutorFor(ctx context.Context, pool *pgxpool.Pool) Querier {
	if tx, ok := ctx.Value(txContextKey{}).(pgx.Tx); ok && tx != nil {
		return tx
	}
	return pool
}

// HasTenantTx reports whether the context is bound to the active tenant tx.
// Tenant worker handlers must reject execution when this is false.
func HasTenantTx(ctx context.Context) bool {
	tx, ok := ctx.Value(txContextKey{}).(pgx.Tx)
	return ok && tx != nil
}

// Settings are derived only from the validated server-side tenant context.
// Never populate these values directly from request headers or request bodies.
type Settings struct {
	UserID         string
	TenantID       string
	ShopID         string // Legacy operational shop identifier used by shop_id policies
	InternalShopID string // UUID primary key for relational shop policies
	MembershipID   string
	Role           string
}

// SettingsFromContext validates and extracts the tenant scope used by RLS.
func SettingsFromContext(ctx context.Context) (Settings, error) {
	tc, err := tenant.Require(ctx)
	if err != nil {
		return Settings{}, fmt.Errorf("tenant database scope: %w", err)
	}
	return Settings{
		UserID:         tc.UserID,
		TenantID:       tc.TenantID,
		ShopID:         tc.LegacyShopID,
		InternalShopID: tc.ShopID,
		MembershipID:   tc.MembershipID,
		Role:           tc.Role,
	}, nil
}

// WithTenantTx opens a transaction, sets transaction-local RLS context, runs
// fn, and commits only when fn succeeds. set_config(..., true) is equivalent
// to SET LOCAL and is safe with transaction-pooling connection proxies.
func WithTenantTx(
	ctx context.Context,
	pool *pgxpool.Pool,
	options pgx.TxOptions,
	fn func(context.Context, pgx.Tx) error,
) error {
	if pool == nil {
		return fmt.Errorf("tenant database pool is required")
	}
	if fn == nil {
		return fmt.Errorf("tenant transaction callback is required")
	}
	settings, err := SettingsFromContext(ctx)
	if err != nil {
		return err
	}

	tx, err := pool.BeginTx(ctx, options)
	if err != nil {
		return fmt.Errorf("begin tenant transaction: %w", err)
	}
	defer func() { _ = tx.Rollback(context.Background()) }()

	_, err = tx.Exec(ctx, `
		SELECT
			set_config('app.user_id', $1, true),
			set_config('app.tenant_id', $2, true),
			set_config('app.shop_id', $3, true),
			set_config('app.internal_shop_id', $4, true),
			set_config('app.membership_id', $5, true),
			set_config('app.role', $6, true)
	`, settings.UserID, settings.TenantID, settings.ShopID, settings.InternalShopID, settings.MembershipID, settings.Role)
	if err != nil {
		return fmt.Errorf("set tenant transaction context: %w", err)
	}

	ctx = WithTxContext(ctx, tx)
	if err := fn(ctx, tx); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit tenant transaction: %w", err)
	}
	return nil
}
