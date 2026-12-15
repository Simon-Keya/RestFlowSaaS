package worker

import (
	"context"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/restflow/api-go/internal/tenant"
)

func requireJobShopID(job *Job) (string,error) {
	if job==nil { return "",fmt.Errorf("job is required") }
	columnShopID:=""
	if job.ShopID!=nil { columnShopID=strings.TrimSpace(*job.ShopID) }
	payloadShopID:=strings.TrimSpace(job.PayloadString("shop_id",""))
	if columnShopID!="" && payloadShopID!="" && columnShopID!=payloadShopID {
		return "",fmt.Errorf("job shop scope mismatch between shop_id column and payload")
	}
	if columnShopID=="" || columnShopID=="*" { return "",fmt.Errorf("durable explicit shop_id is required") }
	return columnShopID,nil
}

// Tenant identity is resolved from the durable job shop identifier through a
// fixed SECURITY DEFINER RPC. No tenant ID from a job payload is trusted.
func resolveJobTenantContext(ctx context.Context,pool *pgxpool.Pool,job *Job)(*tenant.Context,error) {
	legacyShopID,err:=requireJobShopID(job); if err!=nil{return nil,err}
	if pool==nil{return nil,fmt.Errorf("worker control-plane pool is required")}
	var tc tenant.Context
	err=pool.QueryRow(ctx,`SELECT shop_id,legacy_shop_id,tenant_id,tenant_status
		FROM public.worker_resolve_job_tenant($1)`,legacyShopID).Scan(
		&tc.ShopID,&tc.LegacyShopID,&tc.TenantID,&tc.TenantStatus)
	if err!=nil{return nil,fmt.Errorf("resolve active tenant for job %s: %w",job.ID,err)}
	tc.UserID="system:background-worker"; tc.MembershipID="system:background-worker"
	tc.Role="SYSTEM_WORKER"; tc.IsActive=true
	if tc.TenantStatus!="ACTIVE"{return nil,fmt.Errorf("tenant %s is not active",tc.TenantID)}
	return &tc,nil
}
