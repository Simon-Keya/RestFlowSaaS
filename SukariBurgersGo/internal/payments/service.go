package payments

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"github.com/restflow/api-go/internal/tenant"
	"github.com/restflow/api-go/internal/tenantdb"
	"github.com/restflow/api-go/pkg/money"
	"io"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/restflow/api-go/internal/config"
	"github.com/restflow/api-go/internal/eventstore"
	apperrors "github.com/restflow/api-go/pkg/errors"
	"log/slog"
)

type Service struct {
	pool       *pgxpool.Pool
	eventStore *eventstore.Store
	cfg        *config.Config
	log        *slog.Logger
	httpClient *http.Client
}

func NewService(pool *pgxpool.Pool, es *eventstore.Store, cfg *config.Config, log *slog.Logger) *Service {
	return &Service{
		pool: pool, eventStore: es, cfg: cfg, log: log,
		httpClient: &http.Client{Timeout: 30 * time.Second},
	}
}

func normalizePhone(phone string) string {
	p := strings.TrimSpace(phone)
	p = strings.ReplaceAll(p, " ", "")
	p = strings.ReplaceAll(p, "+", "")
	if strings.HasPrefix(p, "0") && len(p) == 10 {
		return "254" + p[1:]
	}
	if strings.HasPrefix(p, "254") {
		return p
	}
	return p
}

type MpesaSTKInput struct {
	ShopID, OrderID, Phone, ActorUserID, IdempotencyKey string
	Amount                                              float64
}

func (s *Service) InitiateMpesaSTK(ctx context.Context, in MpesaSTKInput) (map[string]interface{}, error) {
	if s.cfg.MPesa.ConsumerKey == "" || s.cfg.MPesa.ConsumerSecret == "" {
		return nil, apperrors.Internal("M-Pesa is not configured")
	}
	if in.Amount <= 0 || in.Phone == "" {
		return nil, apperrors.BadRequest("amount and phone required")
	}
	in.Amount = money.FromFloat(in.Amount).AsTotal().Float64()
	phone := normalizePhone(in.Phone)
	if in.IdempotencyKey == "" {
		in.IdempotencyKey = "mpesa-stk-" + uuid.New().String()
	}
	if in.ShopID == "" {
		return nil, apperrors.Forbidden("shop identity required for M-Pesa initiation")
	}
	tc, err := tenant.Require(ctx)
	if err != nil || tc.LegacyShopID != in.ShopID {
		return nil, apperrors.Forbidden("payment shop does not match authenticated tenant scope")
	}
	orderTotal, err := s.requireOrderInShop(ctx, in.ShopID, in.OrderID)
	if err != nil {
		return nil, err
	}
	if math.Abs(in.Amount-orderTotal) > 0.01 || math.Abs(orderTotal-math.Round(orderTotal)) > 0.01 {
		return nil, apperrors.BadRequest("M-Pesa amount must match the server order total in whole KES")
	}

	token, err := s.mpesaToken(ctx)
	if err != nil {
		return nil, apperrors.Internal("M-Pesa auth failed: " + err.Error())
	}

	timestamp := time.Now().Format("20060102150405")
	password := base64.StdEncoding.EncodeToString([]byte(s.cfg.MPesa.Shortcode + s.cfg.MPesa.Passkey + timestamp))

	baseURL := "https://sandbox.safaricom.co.ke"
	if s.cfg.MPesa.Env == "production" {
		baseURL = "https://api.safaricom.co.ke"
	}
	callback := s.cfg.MPesa.CallbackURL
	if callback == "" {
		callback = s.cfg.BaseURL + "/payment/mpesa/callback"
	}

	body := map[string]interface{}{
		"BusinessShortCode": s.cfg.MPesa.Shortcode,
		"Password":          password,
		"Timestamp":         timestamp,
		"TransactionType":   "CustomerPayBillOnline",
		"Amount":            int(in.Amount),
		"PartyA":            phone,
		"PartyB":            s.cfg.MPesa.Shortcode,
		"PhoneNumber":       phone,
		"CallBackURL":       callback,
		"AccountReference":  in.OrderID,
		"TransactionDesc":   "RestFlow Order " + in.OrderID,
	}
	raw, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, baseURL+"/mpesa/stkpush/v1/processrequest", bytes.NewReader(raw))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, apperrors.Internal("M-Pesa request failed")
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(resp.Body)
	var result map[string]interface{}
	_ = json.Unmarshal(respBody, &result)

	checkoutID, _ := result["CheckoutRequestID"].(string)
	var actorPtr *string
	if in.ActorUserID != "" {
		actorPtr = &in.ActorUserID
	}
	payload := map[string]interface{}{
		"order_id": in.OrderID, "phone": phone, "amount": in.Amount,
		"checkout_request_id": checkoutID, "shop_id": in.ShopID,
		"mpesa_response": result,
	}
	event, err := s.eventStore.Append(ctx, eventstore.AppendInput{
		EventType: eventstore.EventMpesaStkInitiated, ActorUserID: actorPtr,
		IdempotencyKey: in.IdempotencyKey, Payload: payload,
	})
	if err != nil {
		return nil, err
	}
	return map[string]interface{}{
		"success": true, "eventId": event.ID, "checkoutRequestId": checkoutID,
		"message": "STK push initiated",
	}, nil
}

func (s *Service) mpesaToken(ctx context.Context) (string, error) {
	baseURL := "https://sandbox.safaricom.co.ke"
	if s.cfg.MPesa.Env == "production" {
		baseURL = "https://api.safaricom.co.ke"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, baseURL+"/oauth/v1/generate?grant_type=client_credentials", nil)
	if err != nil {
		return "", err
	}
	cred := base64.StdEncoding.EncodeToString([]byte(s.cfg.MPesa.ConsumerKey + ":" + s.cfg.MPesa.ConsumerSecret))
	req.Header.Set("Authorization", "Basic "+cred)
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	var out struct {
		AccessToken string `json:"access_token"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return "", err
	}
	if out.AccessToken == "" {
		return "", fmt.Errorf("empty token")
	}
	return out.AccessToken, nil
}

// HandleMpesaCallback processes STK callback with secret + checkout→shop binding.
func (s *Service) HandleMpesaCallback(ctx context.Context, rawBody []byte, callbackSecretHeader string) (map[string]interface{}, error) {
	// Production fail-closed: require shared secret when configured
	if s.cfg.MPesa.CallbackSecret != "" {
		if callbackSecretHeader == "" || subtle.ConstantTimeCompare([]byte(callbackSecretHeader), []byte(s.cfg.MPesa.CallbackSecret)) != 1 {
			return nil, apperrors.Unauthorized("Invalid M-Pesa callback secret")
		}
	} else if s.cfg.IsProduction() {
		return nil, apperrors.Internal("MPESA_CALLBACK_SECRET must be set in production")
	}

	var body map[string]interface{}
	if err := json.Unmarshal(rawBody, &body); err != nil {
		return nil, apperrors.BadRequest("invalid callback body")
	}

	checkoutID := ""
	resultCode := float64(-1)
	if stk, ok := body["Body"].(map[string]interface{}); ok {
		if cb, ok := stk["stkCallback"].(map[string]interface{}); ok {
			checkoutID, _ = cb["CheckoutRequestID"].(string)
			switch v := cb["ResultCode"].(type) {
			case float64:
				resultCode = v
			case int:
				resultCode = float64(v)
			}
		}
	}
	if checkoutID == "" {
		return nil, apperrors.BadRequest("CheckoutRequestID required")
	}

	// Resolve shop/order from STK initiation event — never hardcode shop_id=1
	shopID, orderID, amount, expectedPhone, err := s.lookupCheckout(ctx, checkoutID)
	if err != nil {
		return nil, err
	}
	// Provider callbacks have no user membership. Resolve a narrowly scoped
	// system context from the persisted checkout's shop before appending.
	tc, err := tenant.NewResolver(s.pool).ResolveSystemShop(ctx, shopID)
	if err != nil {
		return nil, apperrors.NotFound("Checkout belongs to an inactive or unknown shop")
	}
	ctx = tenant.WithContext(ctx, tc)
	receipt, callbackAmount, phone := mpesaCallbackDetails(body)
	if resultCode == 0 {
		if callbackAmount <= 0 || amount <= 0 || money.FromFloat(callbackAmount).String() != money.FromFloat(amount).String() {
			return nil, apperrors.Conflict("M-Pesa callback amount does not match the initiated payment")
		}
		if receipt == "" {
			return nil, apperrors.BadRequest("Successful M-Pesa callback is missing receipt number")
		}
		if phone == "" || expectedPhone == "" || normalizePhone(phone) != normalizePhone(expectedPhone) {
			return nil, apperrors.Conflict("M-Pesa callback phone does not match the initiated payment")
		}
		phone = normalizePhone(phone)
		var reused bool
		if err := tenantdb.QueryRow(ctx, s.pool, `SELECT EXISTS (SELECT 1 FROM "Event" WHERE shop_id = $5 AND event_type IN ($1, $2) AND payload->>'mpesa_receipt_number' = $3 AND COALESCE(payload->>'checkout_request_id','') <> $4)`, eventstore.EventMpesaCallbackProcessed, eventstore.EventOrderPaymentUpdated, receipt, checkoutID, shopID).Scan(&reused); err != nil {
			return nil, apperrors.Internal("Unable to verify M-Pesa receipt uniqueness")
		}
		if reused {
			return nil, apperrors.Conflict("M-Pesa receipt has already been applied to another shop")
		}
	}

	idemKey := "mpesa-cb-" + checkoutID
	payload := map[string]interface{}{
		"callback": body, "checkout_request_id": checkoutID,
		"shop_id": shopID, "order_id": orderID, "amount": amount,
		"result_code": resultCode, "mpesa_receipt_number": receipt,
		"callback_amount": callbackAmount, "phone_number": phone,
	}
	appendInput := eventstore.AppendInput{
		EventType:      eventstore.EventMpesaCallbackProcessed,
		IdempotencyKey: idemKey,
		Payload:        payload,
	}
	// Receipt acknowledgement and order payment state are one atomic event-store
	// operation. A projection failure or duplicate-key conflict rolls both back.
	if resultCode == 0 && orderID != "" {
		appendInput.RelatedEvents = []eventstore.RelatedEventInput{{
			EventType:      eventstore.EventOrderPaymentUpdated,
			IdempotencyKey: "mpesa-paid-" + checkoutID,
			Payload: map[string]interface{}{
				"order_id": orderID, "shop_id": shopID, "payment_status": "paid",
				"payment_method": "mpesa", "checkout_request_id": checkoutID, "amount": amount,
				"mpesa_receipt_number": receipt, "phone_number": phone,
			},
		}}
	}
	event, err := s.eventStore.Append(ctx, appendInput)
	if err != nil {
		return nil, err
	}

	return map[string]interface{}{"ResultCode": 0, "ResultDesc": "Accepted", "eventId": event.ID}, nil
}

// mpesaCallbackDetails extracts the provider's structured result metadata.
// Missing values are tolerated for failed callbacks but are mandatory on success.
func mpesaCallbackDetails(body map[string]interface{}) (receipt string, amount float64, phone string) {
	stk, _ := body["Body"].(map[string]interface{})
	cb, _ := stk["stkCallback"].(map[string]interface{})
	metadata, _ := cb["CallbackMetadata"].(map[string]interface{})
	items, _ := metadata["Item"].([]interface{})
	for _, raw := range items {
		item, _ := raw.(map[string]interface{})
		if item == nil {
			continue
		}
		name, _ := item["Name"].(string)
		switch strings.ToLower(name) {
		case "amount":
			switch v := item["Value"].(type) {
			case float64:
				amount = v
			case int:
				amount = float64(v)
			}
		case "mpesareceiptnumber":
			receipt, _ = item["Value"].(string)
		case "phonenumber":
			switch v := item["Value"].(type) {
			case string:
				phone = v
			case float64:
				phone = fmt.Sprintf("%.0f", v)
			}
		}
	}
	return
}

func (s *Service) requireOrderInShop(ctx context.Context, shopID, orderID string) (float64, error) {
	var total float64
	err := tenantdb.QueryRow(ctx, s.pool, `SELECT NULLIF(payload->>'total_amount','')::float8 FROM "Event" WHERE shop_id = $1 AND event_type = $2 AND payload->>'order_id' = $3 ORDER BY created_at DESC LIMIT 1`, shopID, eventstore.EventPosSale, orderID).Scan(&total)
	if err != nil {
		return 0, apperrors.NotFound("Order not found in the selected shop")
	}
	if total <= 0 || math.IsNaN(total) || math.IsInf(total, 0) {
		return 0, apperrors.BadRequest("Order has no verifiable server total")
	}
	return total, nil
}

// lookupCheckout finds STK initiation event by checkout_request_id.
func (s *Service) lookupCheckout(ctx context.Context, checkoutID string) (shopID, orderID string, amount float64, phone string, err error) {
	const q = `
		SELECT payload FROM "Event"
		WHERE event_type = $1
		  AND (payload->>'checkout_request_id' = $2 OR payload->>'CheckoutRequestID' = $2)
		ORDER BY created_at DESC LIMIT 1`
	var raw []byte
	e := s.pool.QueryRow(ctx, q, eventstore.EventMpesaStkInitiated, checkoutID).Scan(&raw)
	if e != nil {
		return "", "", 0, "", apperrors.NotFound("Unknown CheckoutRequestID")
	}
	var p map[string]interface{}
	if err := json.Unmarshal(raw, &p); err != nil {
		return "", "", 0, "", apperrors.Internal("Stored M-Pesa initiation record is invalid")
	}
	shopID, _ = p["shop_id"].(string)
	if shopID == "" {
		shopID, _ = p["shopId"].(string)
	}
	orderID, _ = p["order_id"].(string)
	if orderID == "" {
		orderID, _ = p["orderId"].(string)
	}
	phone, _ = p["phone"].(string)
	switch v := p["amount"].(type) {
	case float64:
		amount = v
	}
	if shopID == "" || orderID == "" || amount <= 0 || phone == "" {
		return "", "", 0, "", apperrors.BadRequest("STK record is missing required payment metadata")
	}
	return shopID, orderID, amount, phone, nil
}

// HandleStripeWebhook verifies signature and binds shop from payment metadata / prior intent.
func (s *Service) HandleStripeWebhook(ctx context.Context, rawBody []byte, sigHeader string) error {
	if err := VerifyStripeSignature(rawBody, sigHeader, s.cfg.Stripe.WebhookSecret, 5*time.Minute); err != nil {
		return err
	}
	var evt map[string]interface{}
	if err := json.Unmarshal(rawBody, &evt); err != nil {
		return apperrors.BadRequest("invalid webhook body")
	}
	evtType, _ := evt["type"].(string)
	id, _ := evt["id"].(string)
	if id == "" {
		return apperrors.BadRequest("stripe event id required")
	}
	if evtType != "payment_intent.succeeded" && evtType != "payment_intent.payment_failed" {
		return nil
	}

	data, _ := evt["data"].(map[string]interface{})
	obj, _ := data["object"].(map[string]interface{})
	if obj == nil {
		return apperrors.BadRequest("Stripe PaymentIntent object required")
	}
	intentID, _ := obj["id"].(string)
	if intentID == "" {
		return apperrors.BadRequest("Stripe PaymentIntent id required")
	}
	metadataShop, metadataOrder := extractStripeShopOrder(evt)
	stored, err := s.lookupStripeIntent(ctx, intentID)
	if err != nil {
		return apperrors.NotFound("Stripe PaymentIntent has no matching internal initiation record")
	}
	shopID, orderID := stored.ShopID, stored.OrderID
	if metadataShop != "" && metadataShop != shopID {
		return apperrors.Conflict("Stripe metadata shop does not match the persisted payment intent")
	}
	if metadataOrder != "" && metadataOrder != orderID {
		return apperrors.Conflict("Stripe metadata order does not match the persisted payment intent")
	}
	tc, err := tenant.NewResolver(s.pool).ResolveSystemShop(ctx, shopID)
	if err != nil {
		return apperrors.NotFound("Stripe payment belongs to an inactive or unknown shop")
	}
	ctx = tenant.WithContext(ctx, tc)

	providerSucceeded := evtType == "payment_intent.succeeded"
	actualMinor := numericValue(obj["amount"])
	if providerSucceeded {
		actualMinor = numericValue(obj["amount_received"])
	}
	actualCurrency, _ := obj["currency"].(string)
	expectedMinor := stored.Amount
	if !strings.EqualFold(stored.Currency, "jpy") {
		expectedMinor *= 100
	}
	verificationError := ""
	if providerSucceeded && math.Abs(actualMinor-expectedMinor) > 0.5 {
		verificationError = "amount_mismatch"
	}
	if providerSucceeded && (stored.Currency == "" || !strings.EqualFold(stored.Currency, actualCurrency)) {
		verificationError = "currency_mismatch"
	}
	if metadataOrder != orderID {
		verificationError = "order_mismatch"
	}
	if metadataShop != shopID {
		verificationError = "shop_mismatch"
	}
	succeeded := providerSucceeded && verificationError == ""
	eventType := eventstore.EventStripePaymentFailed
	if succeeded {
		eventType = eventstore.EventStripePaymentSucceeded
	} else if providerSucceeded {
		eventType = eventstore.EventStripePaymentVerificationFailed
	}
	_, err = s.eventStore.Append(ctx, eventstore.AppendInput{
		EventType: eventType, IdempotencyKey: "stripe-" + id,
		Payload: map[string]interface{}{
			"stripe_event": evt, "shop_id": shopID, "order_id": orderID,
			"stripe_event_id": id, "payment_intent_id": intentID, "type": evtType,
			"expected_amount": stored.Amount, "actual_amount_minor": actualMinor,
			"expected_currency": stored.Currency, "actual_currency": actualCurrency,
			"payment_status":     map[bool]string{true: "paid", false: "failed"}[succeeded],
			"verification_error": verificationError,
		},
	})
	return err
}

func extractStripeShopOrder(evt map[string]interface{}) (shopID, orderID string) {
	data, _ := evt["data"].(map[string]interface{})
	if data == nil {
		return "", ""
	}
	obj, _ := data["object"].(map[string]interface{})
	if obj == nil {
		return "", ""
	}
	meta, _ := obj["metadata"].(map[string]interface{})
	if meta != nil {
		shopID, _ = meta["shop_id"].(string)
		if shopID == "" {
			shopID, _ = meta["shopId"].(string)
		}
		orderID, _ = meta["order_id"].(string)
		if orderID == "" {
			orderID, _ = meta["orderId"].(string)
		}
	}
	return shopID, orderID
}

func stripeMinorUnits(amount float64, currency string) (int64, error) {
	if amount <= 0 || math.IsNaN(amount) || math.IsInf(amount, 0) {
		return 0, apperrors.BadRequest("positive finite payment amount required")
	}
	if strings.EqualFold(currency, "jpy") {
		return int64(math.Round(amount)), nil
	}
	return int64(math.Round(amount * 100)), nil
}

type stripeIntentRecord struct {
	ShopID, OrderID, Currency string
	Amount                    float64
}

func (s *Service) lookupStripeIntent(ctx context.Context, intentID string) (*stripeIntentRecord, error) {
	const q = `SELECT payload FROM "Event" WHERE event_type = $1 AND payload->>'payment_intent_id' = $2 ORDER BY created_at DESC LIMIT 1`
	var raw []byte
	if err := s.pool.QueryRow(ctx, q, eventstore.EventStripePaymentIntentCreated, intentID).Scan(&raw); err != nil {
		return nil, err
	}
	var payload map[string]interface{}
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil, err
	}
	record := &stripeIntentRecord{}
	record.ShopID, _ = payload["shop_id"].(string)
	record.OrderID, _ = payload["order_id"].(string)
	record.Currency, _ = payload["currency"].(string)
	record.Amount = numericValue(payload["amount"])
	if record.ShopID == "" || record.OrderID == "" || record.Amount <= 0 || record.Currency == "" {
		return nil, fmt.Errorf("persisted Stripe intent metadata is incomplete")
	}
	return record, nil
}

func numericValue(value interface{}) float64 {
	switch v := value.(type) {
	case float64:
		return v
	case int:
		return float64(v)
	case int64:
		return float64(v)
	default:
		return 0
	}
}

// CreateStripePaymentIntent mirrors Nest payment.service createStripePaymentIntent.
func (s *Service) CreateStripePaymentIntent(ctx context.Context, orderID string, amount float64, currency, shopID, actorUserID string) (map[string]interface{}, error) {
	shopID, err := tenant.RequireShopIDValue(shopID)
	if err != nil {
		return nil, err
	}
	if currency == "" {
		currency = "kes"
	}
	currency = strings.ToLower(currency)
	if amount <= 0 || math.IsNaN(amount) || math.IsInf(amount, 0) {
		return nil, apperrors.BadRequest("positive finite payment amount required")
	}
	tc, err := tenant.Require(ctx)
	if err != nil || tc.LegacyShopID != shopID {
		return nil, apperrors.Forbidden("payment shop does not match authenticated tenant scope")
	}
	if err := s.requireOrderInShop(ctx, shopID, orderID); err != nil {
		return nil, err
	}
	if currency == "jpy" {
		amount = math.Round(amount)
	} else {
		amount = money.FromFloat(amount).AsTotal().Float64()
	}
	orderTotal, err := s.requireOrderInShop(ctx, shopID, orderID)
	if err != nil {
		return nil, err
	}
	if math.Abs(amount-orderTotal) > 0.01 {
		return nil, apperrors.BadRequest("Stripe amount must match the server-calculated order total")
	}
	amountMinor, err := stripeMinorUnits(amount, currency)
	if err != nil {
		return nil, err
	}
	secret := s.cfg.Stripe.SecretKey
	idem := "stripe-pi-" + orderID

	var clientSecret, intentID string
	if secret != "" {
		values := url.Values{}
		values.Set("amount", strconv.FormatInt(amountMinor, 10))
		values.Set("currency", currency)
		values.Set("metadata[order_id]", orderID)
		values.Set("metadata[shop_id]", shopID)
		values.Set("automatic_payment_methods[enabled]", "true")
		form := strings.NewReader(values.Encode())
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.stripe.com/v1/payment_intents", form)
		if err != nil {
			return nil, err
		}
		req.SetBasicAuth(secret, "")
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("Idempotency-Key", idem)
		resp, err := s.httpClient.Do(req)
		if err != nil {
			return nil, apperrors.Internal("stripe request failed")
		}
		defer resp.Body.Close()
		body, _ := io.ReadAll(resp.Body)
		var parsed map[string]interface{}
		_ = json.Unmarshal(body, &parsed)
		if resp.StatusCode >= 300 {
			m := "stripe error"
			if errObj, ok := parsed["error"].(map[string]interface{}); ok {
				if s, ok := errObj["message"].(string); ok {
					m = s
				}
			}
			return nil, apperrors.BadRequest(m)
		}
		intentID, _ = parsed["id"].(string)
		clientSecret, _ = parsed["client_secret"].(string)
	} else {
		if s.cfg.IsProduction() {
			return nil, apperrors.Internal("Stripe secret key is required in production")
		}
		intentID = "pi_dev_" + uuid.New().String()
		clientSecret = intentID + "_secret_dev"
	}

	var actorPtr *string
	if actorUserID != "" {
		actorPtr = &actorUserID
	}
	_, err := s.eventStore.Append(ctx, eventstore.AppendInput{
		EventType:      eventstore.EventStripePaymentIntentCreated,
		IdempotencyKey: idem,
		ActorUserID:    actorPtr,
		Payload: map[string]interface{}{
			"order_id": orderID, "amount": amount, "currency": currency,
			"payment_intent_id": intentID, "shop_id": shopID,
		},
	})
	if err != nil {
		return nil, err
	}
	return map[string]interface{}{
		"success":           true,
		"clientSecret":      clientSecret,
		"client_secret":     clientSecret,
		"paymentIntentId":   intentID,
		"payment_intent_id": intentID,
		"order_id":          orderID,
		"amount":            amount,
		"currency":          currency,
	}, nil
}
