package originpolicy

import (
	"net/http/httptest"
	"testing"
)

func TestPolicyRequiresAllowlistedBrowserOrigin(t *testing.T) {
	policy := Policy{Origins: []string{"https://app.example.com"}}
	allowed := httptest.NewRequest("GET", "/socket", nil)
	allowed.Header.Set("Origin", "https://app.example.com")
	if !policy.IsAllowed(allowed) {
		t.Fatal("expected configured origin to be allowed")
	}
	denied := httptest.NewRequest("GET", "/socket", nil)
	denied.Header.Set("Origin", "https://evil.example")
	if policy.IsAllowed(denied) {
		t.Fatal("expected unlisted origin to be denied")
	}
}

func TestPolicyAllowsNativeClientWithoutOrigin(t *testing.T) {
	policy := Policy{}
	if !policy.IsAllowed(httptest.NewRequest("GET", "/socket", nil)) {
		t.Fatal("expected origin-less native client to be allowed")
	}
}
