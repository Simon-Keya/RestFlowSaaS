package middleware

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/restflow/api-go/internal/auth"
	"github.com/restflow/api-go/internal/tenant"
	apperrors "github.com/restflow/api-go/pkg/errors"
)

// AttachTenant resolves tenant/shop membership after JWT authentication.
// The hierarchy is mandatory in every environment; the legacy compatibility
// mode has been removed because RestFlow has not been deployed.
func AttachTenant(resolver *tenant.Resolver) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if resolver == nil {
				apperrors.WriteJSON(w, r, apperrors.Internal("Tenant authorization is not configured"))
				return
			}
			userID := auth.UserIDFromContext(r.Context())
			if userID == "" {
				next.ServeHTTP(w, r)
				return
			}
			shopID := auth.ShopIDFromContext(r.Context())
			if requested := strings.TrimSpace(r.Header.Get("X-Shop-ID")); requested != "" {
				shopID = requested
			}
			if shopID == "" {
				apperrors.WriteJSON(w, r, apperrors.Forbidden("An active shop selection is required"))
				return
			}
			present, err := resolver.HierarchyTablesPresent(r.Context())
			if err != nil {
				apperrors.WriteJSON(w, r, apperrors.Internal("Tenant authorization is temporarily unavailable"))
				return
			}
			if !present {
				apperrors.WriteJSON(w, r, apperrors.Internal("Tenant hierarchy migration is required"))
				return
			}
			tc, err := resolver.Resolve(r.Context(), userID, shopID)
			if err != nil {
				if errors.Is(err, tenant.ErrNoMembershipGrant) {
					apperrors.WriteJSON(w, r, apperrors.Forbidden("Shop access denied for membership"))
				} else {
					apperrors.WriteJSON(w, r, apperrors.Internal("Tenant authorization is temporarily unavailable"))
				}
				return
			}
			ctx := tenant.WithContext(r.Context(), tc)
			ctx = context.WithValue(ctx, auth.CtxShopID, tc.LegacyShopID)
			ctx = context.WithValue(ctx, auth.CtxRole, membershipRoleToAuthRole(tc.Role))
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// membershipRoleToAuthRole maps tenant membership roles onto the operational
// role vocabulary used by existing Go route authorization. VIEWER remains a
// non-operational role and is therefore denied by the operational role lists.
func membershipRoleToAuthRole(role string) string {
	switch strings.ToUpper(strings.TrimSpace(role)) {
	case "OWNER", "ADMIN":
		return string(auth.RoleAdmin)
	case "MANAGER":
		return string(auth.RoleManager)
	case "KITCHEN":
		return string(auth.RoleKitchen)
	case "POS":
		return string(auth.RolePOS)
	case "VIEWER":
		return "VIEWER"
	default:
		return ""
	}
}
