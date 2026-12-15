import { PrismaService } from '../../../prisma/prisma.service';
import { ControlPrismaService } from '../../../prisma/control-prisma.service';
// apps/api/src/modules/payment/payment.service.ts
import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import Stripe from 'stripe';
import { EventStoreService } from '../../core/event-store.service';
import { TenantScopeContext } from '../../common/database/tenant-scope-context';
import { IdempotencyService } from '../../core/idempotency.service';
import type { MpesaPaymentDto } from './dto/mpesa-payment.dto';
import {
  assertMpesaCallbackSecret,
  parseStkCallback,
  verifyOptionalHmac,
} from './mpesa-callback.security';
import { toMoneyNumber } from '../../common/utils/money.util';
import type { StripePaymentDto } from './dto/stripe-payment.dto';
import { PaymentGateway } from './payment.gateway';

@Injectable()
export class PaymentService implements OnModuleInit {
  private readonly logger = new Logger(PaymentService.name);
  private stripe: Stripe | null = null;

  constructor(
    private readonly eventStore: EventStoreService,
    private readonly idempotencyService: IdempotencyService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly controlPrisma: ControlPrismaService,
    private readonly paymentGateway: PaymentGateway,
  ) {}

  onModuleInit() {
    const key = this.config.get<string>('STRIPE_SECRET_KEY');
    if (key) {
      this.stripe = new Stripe(key, {
        // Must match installed stripe package types
        apiVersion: '2025-02-24.acacia',
      });
      this.logger.log('Stripe client initialized');
    } else {
      this.logger.warn(
        'STRIPE_SECRET_KEY not set — Stripe payments disabled (app still boots)',
      );
    }
  }

  private async requireOrderInShop(orderId: string, shopId: string) {
    const selectedShop = shopId?.trim();
    if (!selectedShop) throw new BadRequestException('Active shop context required');
    const order = await this.prisma.event.findFirst({
      where: {
        event_type: 'pos_sale',
        shop_id: selectedShop,
        payload: { path: ['order_id'], equals: orderId },
      },
      select: { id: true, shop_id: true },
    });
    if (!order) throw new BadRequestException('Order not found in the selected shop');
    return selectedShop;
  }

  private getStripe(): Stripe {
    if (!this.stripe) {
      throw new BadRequestException('Stripe is not configured on this server');
    }
    return this.stripe;
  }

  private mpesaBaseUrl(): string {
    const env = this.config.get<string>('MPESA_ENV') || 'sandbox';
    return env === 'production'
      ? 'https://api.safaricom.co.ke'
      : 'https://sandbox.safaricom.co.ke';
  }

  private async getMpesaAccessToken(): Promise<string> {
    const key = this.config.get<string>('MPESA_CONSUMER_KEY');
    const secret = this.config.get<string>('MPESA_CONSUMER_SECRET');
    if (!key || !secret) {
      throw new BadRequestException('M-Pesa credentials not configured');
    }

    const auth = Buffer.from(`${key}:${secret}`).toString('base64');
    const res = await axios.get(
      `${this.mpesaBaseUrl()}/oauth/v1/generate?grant_type=client_credentials`,
      { headers: { Authorization: `Basic ${auth}` } },
    );
    return res.data.access_token as string;
  }

  private mpesaPassword(timestamp: string): string {
    const shortcode = this.config.get<string>('MPESA_SHORTCODE') || '';
    const passkey = this.config.get<string>('MPESA_PASSKEY') || '';
    return Buffer.from(`${shortcode}${passkey}${timestamp}`).toString('base64');
  }

  private timestamp(): string {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    return (
      `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}` +
      `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
    );
  }

  private normalizePhone(raw: string): string {
    let phone = raw.replace(/\D/g, '');
    if (phone.startsWith('0')) phone = `254${phone.slice(1)}`;
    if (phone.startsWith('254')) return phone;
    return phone;
  }

  // ═══════════════════ M-PESA STK ═══════════════════
  async initiateMpesaPayment(dto: MpesaPaymentDto, actorUserId: string, selectedShopId: string) {
    const shopId = await this.requireOrderInShop(dto.order_id, selectedShopId);
    const idempotencyKey = `mpesa-stk-${dto.order_id}`;

    const { isReplay, existing } =
      await this.idempotencyService.enforce(idempotencyKey, dto, shopId);
    if (isReplay) {
      return {
        success: true,
        ...(existing?.payload as object),
        message: 'Already initiated (idempotent replay)',
      };
    }

    const token = await this.getMpesaAccessToken();
    const ts = this.timestamp();
    const shortcode = this.config.get<string>('MPESA_SHORTCODE')!;
    const baseUrl =
      this.config.get<string>('BASE_URL') ||
      this.config.get<string>('MPESA_CALLBACK_URL')?.replace(
        /\/payment\/mpesa\/callback\/?$/,
        '',
      );

    if (!baseUrl) {
      throw new BadRequestException(
        'BASE_URL or MPESA_CALLBACK_URL is required for M-Pesa callbacks',
      );
    }

    // DTO fields: phone_number, transaction_desc (not phone / description)
    const phone = this.normalizePhone(dto.phone_number);
    const callbackUrl =
      this.config.get<string>('MPESA_CALLBACK_URL') ||
      `${baseUrl}/payment/mpesa/callback`;

    const stkRes = await axios.post(
      `${this.mpesaBaseUrl()}/mpesa/stkpush/v1/processrequest`,
      {
        BusinessShortCode: shortcode,
        Password: this.mpesaPassword(ts),
        Timestamp: ts,
        TransactionType: 'CustomerPayBillOnline',
        Amount: Math.round(dto.amount),
        PartyA: phone,
        PartyB: shortcode,
        PhoneNumber: phone,
        CallBackURL: callbackUrl,
        AccountReference: dto.account_reference || dto.order_id,
        TransactionDesc:
          dto.transaction_desc || `Order ${dto.order_id}`,
      },
      {
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      },
    );

    const checkoutRequestId = stkRes.data?.CheckoutRequestID as string;

    await this.eventStore.appendEvent({
      event_type: 'mpesa_stk_initiated',
      actor_user_id: actorUserId,
      idempotency_key: idempotencyKey,
      total_cost: dto.amount,
      payload: {
        shop_id: shopId,
        order_id: dto.order_id,
        amount: dto.amount,
        phone,
        checkout_request_id: checkoutRequestId,
        merchant_request_id: stkRes.data?.MerchantRequestID,
        status: 'pending',
        raw: stkRes.data,
      },
    });

    this.logger.log(
      `M-Pesa STK initiated for order ${dto.order_id} → ${checkoutRequestId}`,
    );

    return {
      success: true,
      checkoutRequestId,
      merchantRequestId: stkRes.data?.MerchantRequestID,
      message: 'STK push sent to customer phone',
    };
  }

  /** Resolve a callback's shop through persisted hierarchy, never callback metadata.
   * The membership is used only to satisfy current tenant RLS scope; the actor is
   * explicitly a system webhook identity and no user action is attributed to it.
   */
  private async withWebhookTenantScope<T>(shopId: string, work: () => Promise<T>): Promise<T> {
    const rows = await this.controlPrisma.$queryRaw<Array<{
      internal_shop_id: string; legacy_shop_id: string; tenant_id: string;
      tenant_status: string; membership_id: string; user_id: string; membership_role: string;
    }>>`SELECT * FROM public.resolve_payment_callback_tenant(${shopId})`;
    const resolved = rows[0];
    if (!resolved || resolved.tenant_status !== 'ACTIVE') {
      throw new BadRequestException('Payment callback shop is inactive or unavailable');
    }
    return TenantScopeContext.run({
      userId: 'system:payment-webhook',
      tenantId: resolved.tenant_id,
      shopId: resolved.legacy_shop_id,
      internalShopId: resolved.internal_shop_id,
      membershipId: resolved.membership_id,
      role: String(resolved.membership_role),
    }, work);
  }

  async handleMpesaCallback(
    body: Record<string, unknown>,
    security?: {
      secret?: string;
      hmacSignature?: string;
      rawBody?: string | Buffer;
    },
  ) {
    assertMpesaCallbackSecret(security?.secret, process.env.MPESA_CALLBACK_SECRET);
    if (security?.rawBody) {
      verifyOptionalHmac(
        security.rawBody,
        security.hmacSignature,
        process.env.MPESA_CALLBACK_HMAC_SECRET,
      );
    }

    const parsed = parseStkCallback(body);
    if (!parsed) {
      this.logger.warn('Invalid M-Pesa callback body');
      return { ResultCode: 0, ResultDesc: 'Accepted' };
    }

    const checkoutRequestId = parsed.checkoutRequestId;
    const resultCode = parsed.resultCode;
    const resultDesc = parsed.resultDesc;
    const pendingRows = await this.controlPrisma.$queryRaw<Array<{
      event_id: string; shop_id: string; event_payload: Record<string, unknown>; created_at: Date;
    }>>`SELECT * FROM public.find_mpesa_stk_initiation(${checkoutRequestId})`;
    const pending = pendingRows[0];
    if (!pending?.shop_id) {
      this.logger.warn(`M-Pesa callback has no matching tenant-scoped initiation: ${checkoutRequestId}`);
      return { ResultCode: 0, ResultDesc: 'Accepted' };
    }
    const shopId = pending.shop_id;
    return this.withWebhookTenantScope(shopId, async () => {
    const amount = parsed.amount !== undefined ? toMoneyNumber(parsed.amount) : undefined;
    const mpesaReceipt = parsed.mpesaReceipt;
    const phone = parsed.phone;
    const success = resultCode === 0;
    const pendingPayload = (pending.event_payload ?? {}) as Record<string, unknown>;
    const orderId = String(pendingPayload.order_id ?? '');

    const expectedAmount = toMoneyNumber(pendingPayload.amount, NaN);
    if (success && (!Number.isFinite(amount) || !mpesaReceipt)) {
      throw new BadRequestException(
        'Successful M-Pesa callback must include the paid amount and receipt reference',
      );
    }
    if (amount !== undefined && Number.isFinite(expectedAmount) && Math.abs(expectedAmount - amount) > 0.05) {
      this.logger.error(
        `M-Pesa amount mismatch checkout=${checkoutRequestId} expected=${expectedAmount} got=${amount}`,
      );
      throw new BadRequestException('M-Pesa callback amount does not match the initiated payment');
    }
    if (success && !Number.isFinite(expectedAmount)) {
      throw new BadRequestException('Initiated M-Pesa payment has no verifiable expected amount');
    }

    const callbackPayload = {
      shop_id: shopId,
      checkout_request_id: checkoutRequestId,
      result_code: resultCode,
      result_desc: resultDesc,
      success,
      amount,
      mpesa_receipt: mpesaReceipt,
      phone,
      raw: body,
    };
    const idempotencyKey = `mpesa-callback-${checkoutRequestId}-${resultCode}`;
    const { isReplay } = await this.idempotencyService.enforce(
      idempotencyKey,
      callbackPayload,
      shopId,
    );
    if (isReplay) return { ResultCode: 0, ResultDesc: 'Already processed' };

    await this.eventStore.appendEvent({
      event_type: 'mpesa_callback_processed',
      idempotency_key: idempotencyKey,
      total_cost: amount,
      payload: callbackPayload,
    });

    this.paymentGateway.broadcastPaymentStatus({
      shop_id: shopId,
      order_id: orderId,
      status: success ? 'succeeded' : 'failed',
      provider: 'mpesa',
      amount,
      reference: mpesaReceipt,
    });

    if (success) {
      this.logger.log(`M-Pesa payment SUCCESS receipt=${mpesaReceipt} amount=${amount}`);
    } else {
      this.logger.warn(`M-Pesa payment FAILED ${checkoutRequestId}: ${resultDesc}`);
    }
    return { ResultCode: 0, ResultDesc: 'Accepted' };
    });
  }

  // ═══════════════════ STRIPE ═══════════════════
  async createStripePaymentIntent(dto: StripePaymentDto, actorUserId: string, selectedShopId: string) {
    const shopId = await this.requireOrderInShop(dto.order_id, selectedShopId);
    const stripe = this.getStripe();
    const idempotencyKey = `stripe-pi-${dto.order_id}`;

    const { isReplay, existing } =
      await this.idempotencyService.enforce(idempotencyKey, dto, shopId);
    if (isReplay) {
      return {
        success: true,
        ...(existing?.payload as object),
        message: 'Already created (idempotent replay)',
      };
    }

    const currency = (dto.currency || 'kes').toLowerCase();
    const amountMinor = Math.round(dto.amount * 100);

    const intent = await stripe.paymentIntents.create(
      {
        amount: amountMinor,
        currency,
        metadata: {
          order_id: dto.order_id,
          shop_id: shopId,
          actor_user_id: actorUserId,
        },
        automatic_payment_methods: { enabled: true },
      },
      { idempotencyKey },
    );

    try {
      await this.eventStore.appendEvent({
        event_type: 'stripe_payment_intent_created',
        actor_user_id: actorUserId,
        idempotency_key: idempotencyKey,
        total_cost: dto.amount,
        payload: {
          shop_id: shopId,
          order_id: dto.order_id,
          payment_intent_id: intent.id,
          client_secret: intent.client_secret,
          amount: dto.amount,
          currency,
          status: intent.status,
        },
      });
    } catch (error) {
      try {
        await stripe.paymentIntents.cancel(intent.id);
      } catch (cancelError) {
        this.logger.error(`Unable to cancel unrecorded Stripe intent ${intent.id}: ${String(cancelError)}`);
      }
      throw error;
    }

    return {
      success: true,
      paymentIntentId: intent.id,
      clientSecret: intent.client_secret,
      message: 'Payment intent created',
    };
  }

  async handleStripeWebhook(
    rawBody: string | Buffer | Record<string, unknown>,
    signature: string,
  ) {
    const stripe = this.getStripe();
    const secret = this.config.get<string>('STRIPE_WEBHOOK_SECRET');
    if (!secret) throw new BadRequestException('STRIPE_WEBHOOK_SECRET not configured');

    let event: Stripe.Event;
    try {
      const payload =
        typeof rawBody === 'string' || Buffer.isBuffer(rawBody)
          ? rawBody
          : JSON.stringify(rawBody);
      event = stripe.webhooks.constructEvent(payload, signature, secret);
    } catch (err: any) {
      this.logger.warn(`Stripe webhook signature failed: ${err.message}`);
      throw new BadRequestException(`Webhook Error: ${err.message}`);
    }

    if (event.type !== 'payment_intent.succeeded' && event.type !== 'payment_intent.payment_failed') {
      return { received: true };
    }

    const pi = event.data.object as Stripe.PaymentIntent;
    const pending = await this.prisma.event.findFirst({
      where: {
        event_type: 'stripe_payment_intent_created',
        payload: { path: ['payment_intent_id'], equals: pi.id },
      },
      orderBy: { created_at: 'desc' },
    });
    if (!pending?.shop_id || pending.shop_id !== pi.metadata?.shop_id) {
      this.logger.error(`Stripe webhook has no matching tenant-scoped intent: ${pi.id}`);
      throw new InternalServerErrorException('Payment intent tenant context could not be verified');
    }

    const shopId = pending.shop_id;
    return this.withWebhookTenantScope(shopId, async () => {
    const pendingPayload = (pending.event_payload ?? {}) as Record<string, unknown>;
    const expectedOrderId = String(pendingPayload.order_id ?? '');
    const metadataOrderId = String(pi.metadata?.order_id ?? '');
    const expectedAmount = toMoneyNumber(pendingPayload.amount, NaN);
    const expectedCurrency = String(pendingPayload.currency ?? '').toLowerCase();
    const actualAmount = (pi.amount || 0) / 100;
    if (
      !expectedOrderId || metadataOrderId !== expectedOrderId ||
      !Number.isFinite(expectedAmount) || Math.abs(expectedAmount - actualAmount) > 0.005 ||
      (expectedCurrency && expectedCurrency !== String(pi.currency ?? '').toLowerCase())
    ) {
      this.logger.error(`Stripe webhook payment details do not match stored intent: ${pi.id}`);
      throw new BadRequestException('Stripe payment details do not match the recorded intent');
    }
    const succeeded = event.type === 'payment_intent.succeeded';
    const amount = actualAmount;
    const callbackPayload = succeeded
      ? {
          shop_id: shopId,
          payment_intent_id: pi.id,
          order_id: pi.metadata?.order_id,
          amount,
          currency: pi.currency,
          status: pi.status,
        }
      : {
          shop_id: shopId,
          payment_intent_id: pi.id,
          order_id: pi.metadata?.order_id,
          status: pi.status,
        };
    const idempotencyKey = `stripe-wh-${event.id}`;
    const { isReplay } = await this.idempotencyService.enforce(
      idempotencyKey,
      callbackPayload,
      shopId,
    );
    if (isReplay) return { received: true };

    await this.eventStore.appendEvent({
      event_type: succeeded ? 'stripe_payment_succeeded' : 'stripe_payment_failed',
      idempotency_key: idempotencyKey,
      total_cost: succeeded ? amount : undefined,
      payload: callbackPayload,
    });
    this.paymentGateway.broadcastPaymentStatus({
      shop_id: shopId,
      order_id: String(pi.metadata?.order_id ?? ''),
      status: succeeded ? 'succeeded' : 'failed',
      provider: 'stripe',
      amount,
      reference: pi.id,
    });
    this.logger.log(`Stripe payment ${succeeded ? 'succeeded' : 'failed'}: ${pi.id}`);
    return { received: true };
    });
  }

}
