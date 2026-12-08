package worker

import (
	"fmt"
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
		shopID = payloadShopID
	}
	if shopID == "" {
		return "", fmt.Errorf("explicit shop_id is required for tenant-scoped job %q", job.Type)
	}
	return shopID, nil
}
