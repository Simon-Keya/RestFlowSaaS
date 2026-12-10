import { verifyMpesaCallback, verifyStripePaymentIntent } from './payment-verification';

describe('payment callback verification', () => {
  it('accepts an M-Pesa success only when amount and supplied phone match', () => {
    expect(verifyMpesaCallback({
      providerSuccess: true, expectedAmount: 125, actualAmount: 125,
      expectedPhone: '254712345678', actualPhone: '254712345678',
    })).toEqual({ amountMismatch: false, phoneMismatch: false, succeeded: true });
  });

  it('does not accept an M-Pesa success with a missing or mismatched amount', () => {
    expect(verifyMpesaCallback({ providerSuccess: true, expectedAmount: 125, actualAmount: 124 }))
      .toMatchObject({ amountMismatch: true, succeeded: false });
    expect(verifyMpesaCallback({ providerSuccess: true, expectedAmount: 125 }))
      .toMatchObject({ amountMismatch: true, succeeded: false });
  });

  it('does not accept an M-Pesa success when the expected phone is missing from the callback', () => {
    expect(verifyMpesaCallback({ providerSuccess: true, expectedAmount: 125, actualAmount: 125, expectedPhone: '254712345678' }))
      .toMatchObject({ phoneMismatch: true, succeeded: false });
  });

  it('does not accept a Stripe success with amount, currency or order mismatch', () => {
    const base = {
      providerSuccess: true, expectedAmount: 125, actualAmount: 125,
      expectedCurrency: 'kes', actualCurrency: 'kes',
      expectedOrderId: 'order-1', actualOrderId: 'order-1',
    };
    expect(verifyStripePaymentIntent(base).succeeded).toBe(true);
    expect(verifyStripePaymentIntent({ ...base, actualAmount: 126 }).succeeded).toBe(false);
    expect(verifyStripePaymentIntent({ ...base, actualCurrency: 'usd' }).succeeded).toBe(false);
    expect(verifyStripePaymentIntent({ ...base, actualOrderId: 'order-2' }).succeeded).toBe(false);
  });
});
