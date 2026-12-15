package worker

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Store accesses jobs only through narrowly scoped control-plane RPCs.
type Store struct { pool *pgxpool.Pool }

func NewStore(pool *pgxpool.Pool) *Store { return &Store{pool: pool} }

// EnsureSchema is intentionally disabled. Production and development schemas
// are provisioned exclusively by versioned migrations.
func (s *Store) EnsureSchema(ctx context.Context) error {
	return fmt.Errorf("runtime schema creation is disabled; apply database migrations")
}

func (s *Store) Enqueue(ctx context.Context, jobType string, shopID *string, payload map[string]interface{}, createdBy *string) (*Job, error) {
	if shopID == nil || strings.TrimSpace(*shopID) == "" || strings.TrimSpace(*shopID) == "*" {
		return nil, fmt.Errorf("enqueue requires a durable, explicit shop_id")
	}
	if payload == nil { payload = map[string]interface{}{} }
	if v, ok := payload["shop_id"]; ok && fmt.Sprint(v) != *shopID {
		return nil, fmt.Errorf("payload shop_id does not match durable shop_id")
	}
	b, err := json.Marshal(payload)
	if err != nil { return nil, err }
	id := uuid.NewString()
	var creator interface{}
	if createdBy != nil { creator = *createdBy }
	row := s.pool.QueryRow(ctx, `SELECT * FROM public.worker_enqueue_job($1,$2,$3,$4::jsonb,$5)`,
		id, jobType, *shopID, string(b), creator)
	j, err := scanJob(row)
	if err != nil { return nil, fmt.Errorf("enqueue via control-plane RPC: %w", err) }
	return j, nil
}

func (s *Store) ClaimNext(ctx context.Context) (*Job, error) {
	row := s.pool.QueryRow(ctx, `SELECT * FROM public.worker_claim_next_job()`)
	j, err := scanJob(row)
	if err == pgx.ErrNoRows { return nil, nil }
	if err != nil { return nil, fmt.Errorf("claim job via control-plane RPC: %w", err) }
	return j, nil
}

func (s *Store) Get(ctx context.Context, id string) (*Job, error) {
	return scanJob(s.pool.QueryRow(ctx, `SELECT * FROM public.worker_get_job($1)`, id))
}

func (s *Store) boolRPC(ctx context.Context, query, id string, args ...interface{}) error {
	all := append([]interface{}{id}, args...)
	var changed bool
	if err := s.pool.QueryRow(ctx, query, all...).Scan(&changed); err != nil { return err }
	if !changed { return fmt.Errorf("job %s transition rejected by database", id) }
	return nil
}

func (s *Store) MarkRunning(ctx context.Context, id string) error {
	return s.boolRPC(ctx, `SELECT public.worker_mark_running($1)`, id)
}
func (s *Store) UpdateProgress(ctx context.Context, id string, progress map[string]interface{}) error {
	b, err := json.Marshal(progress); if err != nil { return err }
	return s.boolRPC(ctx, `SELECT public.worker_update_progress($1,$2::jsonb)`, id, string(b))
}
func (s *Store) MarkSucceeded(ctx context.Context, id string, result map[string]interface{}) error {
	b, err := json.Marshal(result); if err != nil { return err }
	return s.boolRPC(ctx, `SELECT public.worker_mark_succeeded($1,$2::jsonb)`, id, string(b))
}
func (s *Store) MarkFailed(ctx context.Context, id string, errMsg string) error {
	return s.boolRPC(ctx, `SELECT public.worker_mark_failed($1,$2)`, id, errMsg)
}
func (s *Store) Requeue(ctx context.Context, id string) error {
	return s.boolRPC(ctx, `SELECT public.worker_requeue_job($1)`, id)
}

type scannable interface { Scan(dest ...any) error }

func scanJob(row scannable) (*Job, error) {
	var j Job
	var shopID, errMsg, createdBy *string
	var payloadStr, progressStr, resultStr *string
	var started, finished *time.Time
	err := row.Scan(&j.ID,&j.Type,&shopID,&payloadStr,&j.Status,&progressStr,&resultStr,
		&errMsg,&j.CreatedAt,&started,&finished,&createdBy,&j.Attempts)
	if err != nil { return nil, err }
	j.ShopID=shopID; j.ErrorMessage=errMsg; j.CreatedBy=createdBy
	j.StartedAt=started; j.FinishedAt=finished
	j.Payload=map[string]interface{}{}
	if payloadStr!=nil && *payloadStr!="" { _=json.Unmarshal([]byte(*payloadStr),&j.Payload) }
	if progressStr!=nil && *progressStr!="" { _=json.Unmarshal([]byte(*progressStr),&j.Progress) }
	if resultStr!=nil && *resultStr!="" { _=json.Unmarshal([]byte(*resultStr),&j.Result) }
	return &j,nil
}
