package eventstore

import "testing"

type testFinishedGoodDeduction struct {
	ItemID string  `json:"item_id"`
	Qty    float64 `json:"quantity"`
}

func TestParseFinishedGoodDeductionsAggregatesTypedAndMapSlices(t *testing.T) {
	payload := map[string]interface{}{"stock_deductions": []testFinishedGoodDeduction{
		{ItemID: "sku-1", Qty: 1.5},
		{ItemID: "sku-1", Qty: 2},
		{ItemID: "sku-2", Qty: 0},
	}}
	got := parseFinishedGoodDeductions(payload)
	if got["sku-1"] != 3.5 {
		t.Fatalf("sku-1 quantity = %v", got["sku-1"])
	}
	if _, ok := got["sku-2"]; ok {
		t.Fatalf("zero deduction should be ignored: %#v", got)
	}
}

func TestParseFinishedGoodDeductionsIgnoresMalformedRows(t *testing.T) {
	got := parseFinishedGoodDeductions(map[string]interface{}{"stock_deductions": []interface{}{"bad", map[string]interface{}{"item_id": "", "quantity": 4}}})
	if len(got) != 0 {
		t.Fatalf("expected no deductions, got %#v", got)
	}
}
