package worker

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/restflow/api-go/internal/eventstore"
	"github.com/restflow/api-go/internal/projections"
	"github.com/restflow/api-go/internal/tenant"
	"github.com/restflow/api-go/internal/tenantdb"
)

// Runner claims and executes jobs.
type Runner struct {
	dataPool    *pgxpool.Pool
	controlPool *pgxpool.Pool
	jobs        *Store
	rebuild     *RebuildHandler
	report      *ReportHandler
	reconcile   *ReconcileHandler
	variance    *VarianceConsumptionHandler
	expiry      *ExpiryHandler
	log         *slog.Logger
	poll        time.Duration
	jobTimeout  time.Duration
}

func NewRunner(dataPool, controlPool *pgxpool.Pool, es *eventstore.Store, log *slog.Logger) *Runner {
	engine := projections.NewEngine(log)
	if es != nil {
		es.SetProjectionRunner(engine)
	}
	return &Runner{
		dataPool:    dataPool,
		controlPool: controlPool,
		jobs:        NewStore(controlPool),
		rebuild:     NewRebuildHandler(dataPool, es, engine, log, 200),
		report:      NewReportHandler(dataPool, log),
		reconcile:   NewReconcileHandler(dataPool, es, log),
		variance:    NewVarianceConsumptionHandler(dataPool, log),
		expiry:      NewExpiryHandler(dataPool, es, log),
		log:         log,
		poll:        3 * time.Second,
		jobTimeout:  6 * time.Hour,
	}
}

func (r *Runner) EnsureSchema(ctx context.Context) error {
	return fmt.Errorf("runtime schema creation is disabled; apply database migrations")
}

// CheckSchema verifies the migration-managed schema through a restricted RPC.
func (r *Runner) CheckSchema(ctx context.Context) error {
	var ready bool
	if err := r.controlPool.QueryRow(ctx, `SELECT public.worker_check_schema()`).Scan(&ready); err != nil {
		return fmt.Errorf("worker schema check RPC unavailable: %w", err)
	}
	if !ready {
		return fmt.Errorf("worker schema is unavailable; apply database migrations")
	}
	return nil
}

func (r *Runner) Jobs() *Store { return r.jobs }

// Loop polls forever until ctx cancelled.
func (r *Runner) Loop(ctx context.Context) {
	r.log.Info("worker loop started", "poll", r.poll.String())
	for {
		select {
		case <-ctx.Done():
			r.log.Info("worker loop stopped")
			return
		default:
		}
		job, err := r.jobs.ClaimNext(ctx)
		if err != nil {
			r.log.Error("claim", "error", err)
			time.Sleep(r.poll)
			continue
		}
		if job == nil {
			time.Sleep(r.poll)
			continue
		}
		r.log.Info("job claimed", "job_id", job.ID, "type", job.Type)
		jobCtx, cancel := context.WithTimeout(ctx, r.jobTimeout)
		err = r.execute(jobCtx, job)
		cancel()
		if err != nil {
			r.log.Error("job failed", "job_id", job.ID, "error", err)
		} else {
			r.log.Info("job finished", "job_id", job.ID, "type", job.Type)
		}
	}
}

func (r *Runner) RunOne(ctx context.Context, jobID string) error {
	job, err := r.jobs.Get(ctx, jobID)
	if err != nil {
		return err
	}
	if job.Status != StatusQueued && job.Status != StatusFailed {
		// allow re-run of failed; for queued claim is better
	}
	if job.Status == StatusQueued || job.Status == StatusFailed {
		if err := r.jobs.MarkRunning(ctx, job.ID); err != nil {
			return err
		}
		job.Status = StatusRunning
	}
	return r.execute(ctx, job)
}

func (r *Runner) execute(ctx context.Context, job *Job) error {
	tc, err := resolveJobTenantContext(ctx, r.controlPool, job)
	if err != nil {
		_ = r.jobs.MarkFailed(ctx, job.ID, err.Error())
		return fmt.Errorf("resolve trusted job scope: %w", err)
	}
	scopedCtx := tenant.WithContext(ctx, tc)
	err = tenantdb.WithTenantTx(scopedCtx, r.dataPool, pgx.TxOptions{}, func(txCtx context.Context, _ pgx.Tx) error {
		return r.executeScoped(txCtx, job)
	})
	if err != nil {
		// A failed tenant transaction must never leave the job marked successful.
		if markErr := r.jobs.MarkFailed(ctx, job.ID, err.Error()); markErr != nil {
			return fmt.Errorf("%w (also failed to persist failed job state: %v)", err, markErr)
		}
		job.Status = StatusFailed
		return err
	}

	// Persist success only after the tenant transaction has committed.
	result := job.Result
	if result == nil {
		result = job.Progress
	}
	if result == nil {
		result = map[string]interface{}{}
	}
	if err := r.jobs.MarkSucceeded(ctx, job.ID, result); err != nil {
		return fmt.Errorf("tenant work committed but success state could not be persisted: %w", err)
	}
	job.Status = StatusSucceeded
	job.Result = result
	return nil
}

func (r *Runner) executeScoped(ctx context.Context, job *Job) error {
	switch job.Type {
	case TypeFullProjectionRebuild:
		// Replaying the append-only event log through normal handlers mutates
		// physical lots and is not a safe projection-only rebuild. Keep this
		// job disabled until a snapshot/rebuild implementation is proven.
		return fmt.Errorf("full projection rebuild is disabled: replay would mutate physical inventory batches")
	case TypeReportExport:
		return r.report.Run(ctx, job, r.jobs)
	case TypeNightlyReconcileBackfill:
		return r.reconcile.Run(ctx, job, r.jobs)
	case TypeBulkRecomputeVarianceConsume:
		return r.variance.Run(ctx, job, r.jobs)
	case TypeExpirySweep:
		return r.expiry.Run(ctx, job, r.jobs)
	default:
		return fmt.Errorf("unknown job type: %s", job.Type)
	}
}
