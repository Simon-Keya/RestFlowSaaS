export interface MpesaCallbackVerificationInput {
  providerSuccess: boolean;
  expectedAmount: number;
  actualAmount?: number;
  expectedPhone?: string;
  actualPhone?: string;
}

export function verifyMpesaCallback(input: MpesaCallbackVerificationInput) {
  const amountMismatch = input.providerSuccess && (
    input.actualAmount === undefined || !Number.isFinite(input.expectedAmount) ||
    Math.abs(input.expectedAmount - input.actualAmount) > 0.05
  );
  const phoneMismatch = input.providerSuccess && Boolean(
    input.expectedPhone && (!input.actualPhone || input.expectedPhone !== input.actualPhone),
  );
  return { amountMismatch, phoneMismatch, succeeded: input.providerSuccess && !amountMismatch && !phoneMismatch };
}

export interface StripeIntentVerificationInput {
  providerSuccess: boolean;
  expectedAmount: number;
  actualAmount: number;
  expectedCurrency: string;
  actualCurrency: string;
  expectedOrderId: string;
  actualOrderId: string;
}

export function verifyStripePaymentIntent(input: StripeIntentVerificationInput) {
  const amountMismatch = input.providerSuccess && (
    !Number.isFinite(input.expectedAmount) || Math.abs(input.expectedAmount - input.actualAmount) > 0.005
  );
  const currencyMismatch = input.providerSuccess && (
    !input.expectedCurrency || input.expectedCurrency.toLowerCase() !== input.actualCurrency.toLowerCase()
  );
  const orderMismatch = Boolean(input.expectedOrderId && input.expectedOrderId !== input.actualOrderId);
  return {
    amountMismatch,
    currencyMismatch,
    orderMismatch,
    succeeded: input.providerSuccess && !amountMismatch && !currencyMismatch && !orderMismatch,
  };
}
