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
	shopID, err := requireJobShopID(job)
	if err != nil {
		return fmt.Errorf("resolve worker tenant scope: %w", err)
	}
	if !tenantdb.HasTenantTx(ctx) {
		return fmt.Errorf("tenant-scoped worker execution requires an active tenant transaction")
	}
	reportType := job.PayloadString("report_type", "sales_summary")
	if reportType != "sales_summary" && reportType != "food_cost" && reportType != "waste_summary" && reportType != "variance_batches" {
		return fmt.Errorf("unsupported report type %q", reportType)
	}
	from := job.PayloadString("from", time.Now().UTC().AddDate(0, 0, -30).Format("2006-01-02"))
	to := job.PayloadString("to", time.Now().UTC().Format("2006-01-02"))
	if _, err := time.Parse("2006-01-02", from); err != nil {
		return fmt.Errorf("invalid report start date: %w", err)
	}
	if _, err := time.Parse("2006-01-02", to); err != nil {
		return fmt.Errorf("invalid report end date: %w", err)
	}
	if from > to {
		return fmt.Errorf("report start date must not be after end date")
	}
	if err := jobs.UpdateProgress(ctx, job.ID, map[string]interface{}{
		"phase": "aggregating", "report_type": reportType, "shop_id": shopID,
	}); err != nil {
		return fmt.Errorf("update report job progress: %w", err)
	}

	fileShopID := strings.NewReplacer("/", "_", "\\", "_", "..", "_").Replace(shopID)
	fileJobID := strings.ReplaceAll(job.ID, "-", "")
	if len(fileJobID) > 8 {
		fileJobID = fileJobID[:8]
	}
	path := filepath.Join(h.dir, fmt.Sprintf("restflow-%s-%s-%s.csv", reportType, fileShopID, fileJobID))
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	defer f.Close()
	w := csv.NewWriter(f)

	var rowCount int
	switch reportType {
	case "waste_summary":
		rows, err := tenantdb.ExecutorFor(ctx, h.pool).Query(ctx, `
			SELECT item_id, COALESCE(total_wasted,0), COALESCE(total_value,0)
			FROM "WasteProjection" WHERE shop_id = $1 ORDER BY total_value DESC NULLS LAST
		`, shopID)
		if err != nil {
			return err
		}
		defer rows.Close()
		_ = w.Write([]string{"item_id", "total_wasted", "total_value"})
		for rows.Next() {
			var id string
			var qty, val float64
			if err := rows.Scan(&id, &qty, &val); err != nil {
				return fmt.Errorf("scan waste report row: %w", err)
			}
			if err := w.Write([]string{id, fmt.Sprintf("%g", qty), fmt.Sprintf("%g", val)}); err != nil {
				return fmt.Errorf("write waste report row: %w", err)
			}
			rowCount++
		}
		if err := rows.Err(); err != nil {
			return fmt.Errorf("iterate waste report rows: %w", err)
		}
	case "variance_batches":
		rows, err := tenantdb.ExecutorFor(ctx, h.pool).Query(ctx, `
			SELECT batch_id, COALESCE(product_name,''), expected_qty, actual_qty, variance_qty, variance_pct, value_affected, flagged
			FROM "VarianceBatch"
			WHERE shop_id = $1 AND created_at::date >= $2::date AND created_at::date <= $3::date
			ORDER BY created_at DESC
		`, shopID, from, to)
		if err != nil {
			return err
		}
		defer rows.Close()
		_ = w.Write([]string{"batch_id", "product", "expected", "actual", "variance_qty", "variance_pct", "value", "flagged"})
		for rows.Next() {
			var bid, name string
			var exp, act, vq, vp, val float64
			var flagged bool
			if err := rows.Scan(&bid, &name, &exp, &act, &vq, &vp, &val, &flagged); err != nil {
				return fmt.Errorf("scan variance report row: %w", err)
			}
			if err := w.Write([]string{bid, name, fmt.Sprintf("%g", exp), fmt.Sprintf("%g", act),
				fmt.Sprintf("%g", vq), fmt.Sprintf("%g", vp), fmt.Sprintf("%g", val), fmt.Sprintf("%v", flagged)}); err != nil {
				return fmt.Errorf("write variance report row: %w", err)
			}
			rowCount++
		}
		if err := rows.Err(); err != nil {
			return fmt.Errorf("iterate variance report rows: %w", err)
		}
	case "food_cost", "sales_summary":
		fallthrough
	default:
		rows, err := tenantdb.ExecutorFor(ctx, h.pool).Query(ctx, `
			SELECT period, COALESCE(total_sales,0), COALESCE(total_orders,0), COALESCE(avg_order_value,0)
			FROM "SalesProjection"
			WHERE shop_id = $1 AND period >= $2 AND period <= $3
			ORDER BY period ASC
		`, shopID, from, to)
		if err != nil {
			return err
		}
		defer rows.Close()
		_ = w.Write([]string{"period", "total_sales", "total_orders", "avg_order_value"})
		for rows.Next() {
			var period string
			var sales, aov float64
			var orders int
			if err := rows.Scan(&period, &sales, &orders, &aov); err != nil {
				return fmt.Errorf("scan sales report row: %w", err)
			}
			if err := w.Write([]string{period, fmt.Sprintf("%g", sales), fmt.Sprintf("%d", orders), fmt.Sprintf("%g", aov)}); err != nil {
				return fmt.Errorf("write sales report row: %w", err)
			}
			rowCount++
		}
		if err := rows.Err(); err != nil {
			return fmt.Errorf("iterate sales report rows: %w", err)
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
