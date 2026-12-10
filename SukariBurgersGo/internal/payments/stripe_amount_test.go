package payments

import "testing"

func TestStripeMinorUnits(t *testing.T) {
	tests := []struct {
		currency string
		amount   float64
		want     int64
	}{
		{"kes", 12.34, 1234},
		{"usd", 1.25, 125},
		{"jpy", 123, 123},
	}
	for _, tt := range tests {
		got, err := stripeMinorUnits(tt.amount, tt.currency)
		if err != nil {
			t.Fatalf("%s: %v", tt.currency, err)
		}
		if got != tt.want {
			t.Fatalf("%s: got %d want %d", tt.currency, got, tt.want)
		}
	}
}

func TestStripeMinorUnitsRejectsInvalidAmount(t *testing.T) {
	if _, err := stripeMinorUnits(0, "kes"); err == nil {
		t.Fatal("expected zero amount rejection")
	}
}
