package middleware

import (
	"testing"

	"github.com/restflow/api-go/internal/auth"
)

func TestMembershipRoleToAuthRole(t *testing.T) {
	cases := []struct {
		membership string
		want       string
	}{
		{"OWNER", string(auth.RoleAdmin)},
		{"ADMIN", string(auth.RoleAdmin)},
		{"MANAGER", string(auth.RoleManager)},
		{"KITCHEN", string(auth.RoleKitchen)},
		{"POS", string(auth.RolePOS)},
		{"VIEWER", "VIEWER"},
		{"unknown", ""},
	}
	for _, tc := range cases {
		if got := membershipRoleToAuthRole(tc.membership); got != tc.want {
			t.Errorf("membershipRoleToAuthRole(%q) = %q, want %q", tc.membership, got, tc.want)
		}
	}
}
