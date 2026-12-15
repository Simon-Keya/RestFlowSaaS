package payments

import "testing"

func TestMpesaCallbackDetailsExtractsSuccessMetadata(t *testing.T) {
	body := map[string]interface{}{"Body": map[string]interface{}{"stkCallback": map[string]interface{}{
		"CallbackMetadata": map[string]interface{}{"Item": []interface{}{
			map[string]interface{}{"Name": "Amount", "Value": float64(1250)},
			map[string]interface{}{"Name": "MpesaReceiptNumber", "Value": "QWE123"},
			map[string]interface{}{"Name": "PhoneNumber", "Value": float64(254712345678)},
		}},
	}}}
	receipt, amount, phone := mpesaCallbackDetails(body)
	if receipt != "QWE123" {
		t.Fatalf("receipt = %q", receipt)
	}
	if amount != 1250 {
		t.Fatalf("amount = %v", amount)
	}
	if phone != "254712345678" {
		t.Fatalf("phone = %q", phone)
	}
}

func TestMpesaCallbackDetailsAllowsMissingFailureMetadata(t *testing.T) {
	receipt, amount, phone := mpesaCallbackDetails(map[string]interface{}{"Body": map[string]interface{}{"stkCallback": map[string]interface{}{}}})
	if receipt != "" || amount != 0 || phone != "" {
		t.Fatalf("unexpected metadata: %q %v %q", receipt, amount, phone)
	}
}
