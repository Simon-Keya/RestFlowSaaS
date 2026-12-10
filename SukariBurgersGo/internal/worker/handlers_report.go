package worker

import (
	"context"
	"encoding/csv"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/restflow/api-go/internal/tenantdb"
)

type ReportHandler struct {
	pool *pgxpool.Pool
	log  *slog.Logger
	dir  string
}

func NewReportHandler(pool *pgxpool.Pool, log *slog.Logger) *ReportHandler {
	dir := os.Getenv("WORKER_REPORT_DIR")
	if dir == "" {
		dir = os.TempDir()
	}
	return &ReportHandler{pool: pool, log: log, dir: dir}
}

func (h *ReportHandler) Run(ctx context.Context, job *Job, jobs *Store) error {
	ctx, shopID, err := withJobTenantScope(ctx, h.pool, job)
	if err != nil {
		return fmt.Errorf("resolve worker tenant scope: %w", err)
	}
	reportType := job.PayloadString("report_type", "sales_summary")
	switch reportType {
	case "waste_summary", "variance_batches", "food_cost", "sales_summary":
	default:
		return fmt.Errorf("unsupported report type %q", reportType)
	}
	from := job.PayloadString("from", time.Now().UTC().AddDate(0, 0, -30).Format("2006-01-02"))
	to := job.PayloadString("to", time.Now().UTC().Format("2006-01-02"))
	fromDate, parseFromErr := time.Parse("2006-01-02", from)
	toDate, parseToErr := time.Parse("2006-01-02", to)
	if parseFromErr != nil || parseToErr != nil || toDate.Before(fromDate) || toDate.Sub(fromDate) > 366*24*time.Hour {
		return fmt.Errorf("report date range must be valid, ordered, and no longer than 366 days")
	}

	_ = jobs.UpdateProgress(ctx, job.ID, map[string]interface{}{
		"phase": "aggregating", "report_type": reportType, "shop_id": shopID,
	})

	jobToken := job.ID
	if len(jobToken) > 8 {
		jobToken = jobToken[:8]
	}
	path := filepath.Join(h.dir, fmt.Sprintf("restflow-%s-%s-%s.csv", safeFileToken(reportType), safeFileToken(shopID), safeFileToken(jobToken)))
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	defer f.Close()
	w := csv.NewWriter(f)

	var rowCount int
	switch reportType {
	case "waste_summary":
		_ = w.Write([]string{"item_id", "total_wasted", "total_value"})
		err = tenantdb.WithTenantTx(ctx, h.pool, pgx.TxOptions{}, func(txctx context.Context, tx pgx.Tx) error {
			rows, queryErr := tx.Query(txctx, `SELECT item_id, COALESCE(total_wasted,0), COALESCE(total_value,0) FROM "WasteProjection" WHERE shop_id = $1 ORDER BY total_value DESC NULLS LAST LIMIT 100000`, shopID)
			if queryErr != nil {
				return queryErr
			}
			defer rows.Close()
			for rows.Next() {
				var id string
				var qty, val float64
				if scanErr := rows.Scan(&id, &qty, &val); scanErr != nil {
					return scanErr
				}
				_ = w.Write([]string{id, fmt.Sprintf("%g", qty), fmt.Sprintf("%g", val)})
				rowCount++
			}
			return rows.Err()
		})
		if err != nil {
			return err
		}
	case "variance_batches":
		_ = w.Write([]string{"batch_id", "product", "expected", "actual", "variance_qty", "variance_pct", "value", "flagged"})
		err = tenantdb.WithTenantTx(ctx, h.pool, pgx.TxOptions{}, func(txctx context.Context, tx pgx.Tx) error {
			rows, queryErr := tx.Query(txctx, `SELECT batch_id, COALESCE(product_name,''), expected_qty, actual_qty, variance_qty, variance_pct, value_affected, flagged FROM "VarianceBatch" WHERE shop_id = $1 AND created_at::date >= $2::date AND created_at::date <= $3::date ORDER BY created_at DESC LIMIT 100000`, shopID, from, to)
			if queryErr != nil {
				return queryErr
			}
			defer rows.Close()
			for rows.Next() {
				var bid, name string
				var exp, act, vq, vp, val float64
				var flagged bool
				if scanErr := rows.Scan(&bid, &name, &exp, &act, &vq, &vp, &val, &flagged); scanErr != nil {
					return scanErr
				}
				_ = w.Write([]string{bid, name, fmt.Sprintf("%g", exp), fmt.Sprintf("%g", act), fmt.Sprintf("%g", vq), fmt.Sprintf("%g", vp), fmt.Sprintf("%g", val), fmt.Sprintf("%v", flagged)})
				rowCount++
			}
			return rows.Err()
		})
		if err != nil {
			return err
		}
	case "food_cost", "sales_summary":
		fallthrough
	default:
		_ = w.Write([]string{"period", "total_sales", "total_orders", "avg_order_value"})
		err = tenantdb.WithTenantTx(ctx, h.pool, pgx.TxOptions{}, func(txctx context.Context, tx pgx.Tx) error {
			rows, queryErr := tx.Query(txctx, `SELECT period, COALESCE(total_sales,0), COALESCE(total_orders,0), COALESCE(avg_order_value,0) FROM "SalesProjection" WHERE shop_id = $1 AND period >= $2 AND period <= $3 ORDER BY period ASC LIMIT 100000`, shopID, from, to)
			if queryErr != nil {
				return queryErr
			}
			defer rows.Close()
			for rows.Next() {
				var period string
				var sales, aov float64
				var orders int
				if scanErr := rows.Scan(&period, &sales, &orders, &aov); scanErr != nil {
					return scanErr
				}
				_ = w.Write([]string{period, fmt.Sprintf("%g", sales), fmt.Sprintf("%d", orders), fmt.Sprintf("%g", aov)})
				rowCount++
			}
			return rows.Err()
		})
		if err != nil {
			return err
		}
	}
	w.Flush()
	if err := w.Error(); err != nil {
		return err
	}

	result := map[string]interface{}{
		"path":        path,
		"format":      "csv",
		"report_type": reportType,
		"shop_id":     shopID,
		"from":        from,
		"to":          to,
		"row_count":   rowCount,
	}
	return jobs.MarkSucceeded(ctx, job.ID, result)
}

func safeFileToken(value string) string {
	value = strings.TrimSpace(value)
	return strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			return r
		}
		return '-'
	}, value)
}
