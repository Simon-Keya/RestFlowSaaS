package tenantdb

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Querier is the subset of pgx used by services so they can run against either
// a transaction-scoped operation. PoolQuerier is reserved for explicit bootstrap/control-plane code.
type Querier interface {
	Exec(ctx context.Context, sql string, arguments ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// PoolQuerier adapts *pgxpool.Pool to Querier.
type PoolQuerier struct{ Pool *pgxpool.Pool }

func (p PoolQuerier) Exec(ctx context.Context, sql string, arguments ...any) (pgconn.CommandTag, error) {
	return p.Pool.Exec(ctx, sql, arguments...)
}
func (p PoolQuerier) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	return p.Pool.Query(ctx, sql, args...)
}
func (p PoolQuerier) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	return p.Pool.QueryRow(ctx, sql, args...)
}

// Ensure *pgxpool.Pool and pgx.Tx satisfy Querier at compile time.
var (
	_ Querier = (*pgxpool.Pool)(nil)
	_ Querier = (pgx.Tx)(nil)
)

// Exec executes one tenant-scoped statement in its own transaction. It is
// intended for single-statement service operations; multi-statement business
// workflows must use WithTenantTx so their mutations remain atomic.
func Exec(ctx context.Context, pool *pgxpool.Pool, sql string, args ...any) (pgconn.CommandTag, error) {
	tx, err := beginScoped(ctx, pool, pgx.TxOptions{})
	if err != nil {
		return pgconn.CommandTag{}, err
	}
	defer func() { _ = tx.Rollback(context.Background()) }()
	tag, err := tx.Exec(ctx, sql, args...)
	if err != nil {
		return tag, err
	}
	if err := tx.Commit(ctx); err != nil {
		return tag, err
	}
	return tag, nil
}

// Query executes a tenant-scoped query. The returned Rows owns its transaction
// and commits after the result set is fully consumed or closed successfully.
func Query(ctx context.Context, pool *pgxpool.Pool, sql string, args ...any) (pgx.Rows, error) {
	tx, err := beginScoped(ctx, pool, pgx.TxOptions{})
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, sql, args...)
	if err != nil {
		_ = tx.Rollback(context.Background())
		return nil, err
	}
	return &scopedRows{Rows: rows, tx: tx, ctx: ctx}, nil
}

// QueryRow executes a tenant-scoped single-row query. The returned Row owns
// the transaction and commits after a successful Scan.
func QueryRow(ctx context.Context, pool *pgxpool.Pool, sql string, args ...any) pgx.Row {
	tx, err := beginScoped(ctx, pool, pgx.TxOptions{})
	if err != nil {
		return errorRow{err: err}
	}
	return &scopedRow{row: tx.QueryRow(ctx, sql, args...), tx: tx, ctx: ctx}
}

// Begin opens a tenant-scoped transaction for callers that need multiple
// statements. Callers remain responsible for Commit/Rollback.
func Begin(ctx context.Context, pool *pgxpool.Pool) (pgx.Tx, error) {
	return beginScoped(ctx, pool, pgx.TxOptions{})
}

func beginScoped(ctx context.Context, pool *pgxpool.Pool, options pgx.TxOptions) (pgx.Tx, error) {
	settings, err := SettingsFromContext(ctx)
	if err != nil {
		return nil, err
	}
	if pool == nil {
		return nil, fmt.Errorf("tenant database pool is required")
	}
	tx, err := pool.BeginTx(ctx, options)
	if err != nil {
		return nil, fmt.Errorf("begin scoped statement: %w", err)
	}
	_, err = tx.Exec(ctx, `SELECT
		set_config('app.user_id', $1, true),
		set_config('app.tenant_id', $2, true),
		set_config('app.shop_id', $3, true),
		set_config('app.internal_shop_id', $4, true),
		set_config('app.membership_id', $5, true),
		set_config('app.role', $6, true)`,
		settings.UserID, settings.TenantID, settings.ShopID, settings.InternalShopID, settings.MembershipID, settings.Role)
	if err != nil {
		_ = tx.Rollback(context.Background())
		return nil, fmt.Errorf("set scoped statement context: %w", err)
	}
	return tx, nil
}

type scopedRows struct {
	pgx.Rows
	tx        pgx.Tx
	ctx       context.Context
	done      bool
	finishErr error
}

func (r *scopedRows) finish() error {
	if r.done {
		return nil
	}
	r.done = true
	if err := r.Rows.Err(); err != nil {
		_ = r.tx.Rollback(context.Background())
		r.finishErr = err
		return err
	}
	r.finishErr = r.tx.Commit(r.ctx)
	return r.finishErr
}

func (r *scopedRows) Next() bool {
	if r.done {
		return false
	}
	if r.Rows.Next() {
		return true
	}
	_ = r.finish()
	return false
}

func (r *scopedRows) Close() {
	if r.done {
		r.Rows.Close()
		return
	}
	// An early close is treated as an abandoned operation and rolled back.
	// Fully consumed result sets commit from Next() when it returns false.
	r.Rows.Close()
	r.done = true
	r.finishErr = r.tx.Rollback(context.Background())
}

func (r *scopedRows) Err() error {
	if err := r.Rows.Err(); err != nil {
		_ = r.finish()
		return err
	}
	if r.done {
		return r.finishErr
	}
	return nil
}

type scopedRow struct {
	row  pgx.Row
	tx   pgx.Tx
	ctx  context.Context
	done bool
}

func (r *scopedRow) Scan(dest ...any) error {
	if r.done {
		return fmt.Errorf("tenant query row already scanned")
	}
	r.done = true
	if err := r.row.Scan(dest...); err != nil {
		_ = r.tx.Rollback(context.Background())
		return err
	}
	return r.tx.Commit(r.ctx)
}

type errorRow struct{ err error }

func (r errorRow) Scan(...any) error { return r.err }
