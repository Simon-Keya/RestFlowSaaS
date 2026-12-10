import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { TenantScopeContext } from '../../common/database/tenant-scope-context';
import { TenantDatabaseScope, withTenantDatabaseScope } from '../../common/database/tenant-transaction';
import Stripe from 'stripe';

/** Tenant-scoped subscription control plane plus a durable Stripe webhook inbox. */
@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private stripeConfigured(): boolean {
    return Boolean(this.config.get<string>('stripe.secretKey') || process.env.STRIPE_SECRET_KEY);
  }

  private stripe(): Stripe {
    const key = this.config.get<string>('stripe.secretKey') || process.env.STRIPE_SECRET_KEY;
    if (!key) throw new ServiceUnavailableException('Stripe is not configured');
    return new Stripe(key, { apiVersion: '2025-02-24.acacia' });
  }

  private trustedScope(tenantId: string, userId?: string): TenantDatabaseScope {
    const scope = TenantScopeContext.get();
    if (!scope || scope.tenantId !== tenantId || (userId && scope.userId !== userId)) {
      throw new ForbiddenException('A trusted selected-tenant database scope is required');
    }
    return scope;
  }

  private async requireAdmin(
    tx: Prisma.TransactionClient,
    userId: string,
    tenantId: string,
  ) {
    if (!userId?.trim() || !tenantId?.trim()) {
      throw new ForbiddenException('An authenticated user and selected tenant are required');
    }
    const rows = await tx.$queryRaw<Array<{
      tenant_id: string; role: string; tenant_status: string; tenant_name: string;
    }>>(Prisma.sql`
      SELECT m.tenant_id, m.role::text AS role, t.status::text AS tenant_status, t.name AS tenant_name
      FROM memberships m JOIN tenants t ON t.id = m.tenant_id
      WHERE m.user_id = ${userId} AND m.tenant_id = ${tenantId} AND m.is_active = true
      LIMIT 1
    `);
    if (!rows[0]) throw new ForbiddenException('No active membership in the selected tenant');
    if (!['OWNER', 'ADMIN'].includes(rows[0].role)) {
      throw new ForbiddenException('OWNER or ADMIN required');
    }
    return rows[0];
  }

  async getSubscription(userId: string, tenantId: string) {
    const scope = this.trustedScope(tenantId, userId);
    return withTenantDatabaseScope(this.prisma, scope, async (tx) => {
      const membership = await this.requireAdmin(tx, userId, tenantId);
      let subscription = await tx.tenantSubscription.findUnique({
        where: { tenant_id: membership.tenant_id },
        include: { plan: true, invoices: { orderBy: { created_at: 'desc' }, take: 24 } },
      });

      if (!subscription) {
        const plan = await tx.plan.findFirst({ where: { code: 'restflow_standard', is_active: true } });
        if (plan) {
          const now = new Date();
          subscription = await tx.tenantSubscription.create({
            data: {
              tenant_id: membership.tenant_id,
              plan_id: plan.id,
              status: 'TRIALING',
              trial_ends_at: new Date(now.getTime() + 14 * 86400_000),
              next_invoice_at: new Date(now.getTime() + 14 * 86400_000),
            },
            include: { plan: true, invoices: true },
          });
        }
      }

      return {
        tenantId: membership.tenant_id,
        tenantName: membership.tenant_name,
        tenantStatus: membership.tenant_status,
        subscription: subscription ? {
          id: subscription.id,
          status: subscription.status,
          plan: {
            code: subscription.plan.code,
            name: subscription.plan.name,
            amountCents: subscription.plan.amount_cents,
            currency: subscription.plan.currency,
            interval: subscription.plan.interval,
            entitlements: subscription.plan.entitlements,
          },
          stripeCustomerId: subscription.stripe_customer_id,
          currentPeriodStart: subscription.current_period_start,
          currentPeriodEnd: subscription.current_period_end,
          trialEndsAt: subscription.trial_ends_at,
          graceEndsAt: subscription.grace_ends_at,
          nextInvoiceAt: subscription.next_invoice_at,
          cancelAtPeriodEnd: subscription.cancel_at_period_end,
        } : null,
        invoices: (subscription?.invoices || []).map((invoice) => ({
          id: invoice.id,
          invoiceNumber: invoice.invoice_number,
          amountCents: invoice.amount_cents,
          currency: invoice.currency,
          status: invoice.status,
          dueAt: invoice.due_at,
          periodStart: invoice.period_start,
          periodEnd: invoice.period_end,
          paidAt: invoice.paid_at,
          createdAt: invoice.created_at,
        })),
        stripeConfigured: this.stripeConfigured(),
        opsPolicy: membership.tenant_status === 'ACTIVE' ? 'full_access' : 'read_only_or_blocked',
        message: this.stripeConfigured()
          ? subscription?.stripe_customer_id ? 'Stripe customer linked' : 'Stripe configured — customer ID not yet linked'
          : 'Provider not configured: set STRIPE_SECRET_KEY to enable Stripe collection',
      };
    });
  }

  async listPlans() {
    // Plans are global catalogue data; no tenant-owned rows are read here.
    return this.prisma.plan.findMany({
      where: { is_active: true },
      select: {
        id: true, code: true, name: true, description: true,
        amount_cents: true, currency: true, interval: true, entitlements: true,
      },
    });
  }

  async createPortalSession(userId: string, tenantId: string, returnUrl: string) {
    const scope = this.trustedScope(tenantId, userId);
    const customerId = await withTenantDatabaseScope(this.prisma, scope, async (tx) => {
      const membership = await this.requireAdmin(tx, userId, tenantId);
      const subscription = await tx.tenantSubscription.findUnique({ where: { tenant_id: membership.tenant_id } });
      if (!subscription?.stripe_customer_id) {
        throw new NotFoundException('No Stripe customer is linked to this tenant subscription');
      }
      return subscription.stripe_customer_id;
    });

    const configuredReturnUrl = this.config.get<string>('BILLING_RETURN_URL') || process.env.BILLING_RETURN_URL;
    if (!configuredReturnUrl) throw new ServiceUnavailableException('BILLING_RETURN_URL must be configured');
    let canonical: URL;
    let requested: URL;
    try {
      canonical = new URL(configuredReturnUrl);
      requested = new URL(returnUrl || configuredReturnUrl, canonical);
    } catch {
      throw new ForbiddenException('Billing portal return URL is invalid');
    }
    if (requested.origin !== canonical.origin || (process.env.NODE_ENV === 'production' && requested.protocol !== 'https:')) {
      throw new ForbiddenException('Billing portal return URL must use the configured application origin');
    }
    const session = await this.stripe().billingPortal.sessions.create({
      customer: customerId,
      return_url: requested.toString(),
    });
    return { url: session.url, customerId, expiresAt: session.expires_at };
  }

  async setStatus(userId: string, tenantId: string, status: 'ACTIVE' | 'SUSPENDED' | 'CANCELLED') {
    const scope = this.trustedScope(tenantId, userId);
    await withTenantDatabaseScope(this.prisma, scope, async (tx) => {
      const membership = await this.requireAdmin(tx, userId, tenantId);
      await tx.$executeRaw(Prisma.sql`
        UPDATE tenants SET status = ${status}::"TenantStatus", updated_at = NOW()
        WHERE id = ${membership.tenant_id}
      `);
      if (status === 'CANCELLED') {
        await tx.tenantSubscription.updateMany({
          where: { tenant_id: tenantId, status: { not: 'CANCELLED' } },
          data: { status: 'CANCELLED', cancelled_at: new Date(), cancel_at_period_end: false },
        });
      }
    });
    return this.getSubscription(userId, tenantId);
  }

  async getEntitlements(tenantId: string): Promise<Record<string, unknown>> {
    const scope = this.trustedScope(tenantId);
    return withTenantDatabaseScope(this.prisma, scope, async (tx) => {
      const subscription = await tx.tenantSubscription.findUnique({
        where: { tenant_id: tenantId }, include: { plan: true },
      });
      if (!subscription) return { active: false };
      const now = new Date();
      if (subscription.status === 'TRIALING' && subscription.trial_ends_at && subscription.trial_ends_at < now) {
        return { active: false, reason: 'trial_expired' };
      }
      if (subscription.status === 'PAST_DUE') {
        if (!subscription.grace_ends_at || subscription.grace_ends_at <= now) return { active: false, reason: 'billing_grace_expired' };
        return { active: true, billingPastDue: true, graceEndsAt: subscription.grace_ends_at, ...(subscription.plan.entitlements as object) };
      }
      if (!['ACTIVE', 'TRIALING'].includes(subscription.status)) return { active: false };
      return { active: true, ...(subscription.plan.entitlements as object) };
    });
  }

  /**
   * Create an internal recurring invoice for one billing period. The caller must
   * provide a server-resolved system tenant scope (never a job payload scope).
   * Stripe collection is attached after the durable invoice has committed.
   */
  async createRecurringInvoice(tenantId: string, workerScope: TenantDatabaseScope, now = new Date()) {
    if (workerScope.tenantId !== tenantId || workerScope.role !== 'SYSTEM') {
      throw new ForbiddenException('A system tenant scope is required for recurring invoicing');
    }
    const invoice = await withTenantDatabaseScope(this.prisma, workerScope, async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM tenant_subscriptions WHERE tenant_id = ${tenantId} FOR UPDATE
      `);
      if (!locked.length) return null;
      const subscription = await tx.tenantSubscription.findUnique({ where: { tenant_id: tenantId }, include: { plan: true } });
      if (!subscription || subscription.status === 'CANCELLED' || subscription.status === 'INCOMPLETE') return null;
      if (subscription.next_invoice_at && subscription.next_invoice_at > now) return null;
      if (subscription.status === 'TRIALING' && subscription.trial_ends_at && subscription.trial_ends_at > now) return null;
      const periodStart = subscription.current_period_end || subscription.trial_ends_at || now;
      const periodEnd = new Date(periodStart);
      if (subscription.plan.interval === 'year') periodEnd.setUTCFullYear(periodEnd.getUTCFullYear() + 1);
      else periodEnd.setUTCMonth(periodEnd.getUTCMonth() + 1);
      const existing = await tx.billingInvoice.findFirst({
        where: { subscription_id: subscription.id, period_start: periodStart },
      });
      if (existing) return existing;
      const dueAt = new Date(now.getTime() + 7 * 86400_000);
      const graceEndsAt = new Date(dueAt.getTime() + 7 * 86400_000);
      const created = await tx.billingInvoice.create({
        data: {
          subscription_id: subscription.id,
          tenant_id: tenantId,
          amount_cents: subscription.plan.amount_cents,
          currency: subscription.plan.currency.toUpperCase(),
          status: 'open',
          invoice_number: `RF-${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`,
          period_start: periodStart,
          period_end: periodEnd,
          due_at: dueAt,
        },
      });
      await tx.tenantSubscription.update({
        where: { id: subscription.id },
        data: {
          status: 'PAST_DUE',
          current_period_start: periodStart,
          current_period_end: periodEnd,
          grace_ends_at: graceEndsAt,
          next_invoice_at: periodEnd,
        },
      });
      return created;
    });
    if (!invoice) return { created: false, reason: 'not_due_or_not_billable' };

    // Stripe is an external side effect. The stable internal invoice ID is used
    // as the provider idempotency key so retries cannot create duplicate invoices.
    const linked = await withTenantDatabaseScope(this.prisma, workerScope, async (tx) =>
      tx.tenantSubscription.findUnique({ where: { tenant_id: tenantId } }),
    );
    if (!linked?.stripe_customer_id || !this.stripeConfigured()) {
      return { created: true, invoiceId: invoice.id, provider: 'not_configured_or_unlinked' };
    }
    try {
      const stripe = this.stripe();
      await stripe.invoiceItems.create({
        customer: linked.stripe_customer_id,
        amount: invoice.amount_cents,
        currency: invoice.currency.toLowerCase(),
        description: `RestFlow ${invoice.invoice_number}`,
        metadata: { restflow_invoice_id: invoice.id, tenant_id: tenantId },
      }, { idempotencyKey: `restflow-invoice-item:${invoice.id}` });
      const remote = await stripe.invoices.create({
        customer: linked.stripe_customer_id,
        collection_method: 'charge_automatically',
        auto_advance: true,
        metadata: { restflow_invoice_id: invoice.id, tenant_id: tenantId },
      }, { idempotencyKey: `restflow-invoice:${invoice.id}` });
      await stripe.invoices.finalizeInvoice(remote.id);
      await withTenantDatabaseScope(this.prisma, workerScope, async (tx) => {
        await tx.billingInvoice.update({
          where: { id: invoice.id },
          data: { stripe_invoice_id: remote.id, provider_ref: remote.id },
        });
      });
      return { created: true, invoiceId: invoice.id, stripeInvoiceId: remote.id };
    } catch (error: any) {
      this.logger.error(`Stripe invoice creation failed for ${invoice.id}: ${error?.message || error}`);
      await withTenantDatabaseScope(this.prisma, workerScope, async (tx) => {
        await tx.billingInvoice.update({
          where: { id: invoice.id },
          data: { attempt_count: { increment: 1 }, last_attempt_at: now },
        });
      });
      return { created: true, invoiceId: invoice.id, providerError: 'stripe_invoice_creation_failed' };
    }
  }

  /**
   * Retry due provider invoices and enforce the subscription grace period.
   * Must be invoked by a worker after it resolves the tenant from durable
   * subscription/shop records and constructs a SYSTEM scope.
   */
  async runDunningForTenant(tenantId: string, workerScope: TenantDatabaseScope, now = new Date()) {
    if (workerScope.tenantId !== tenantId || workerScope.role !== 'SYSTEM') {
      throw new ForbiddenException('A system tenant scope is required for billing dunning');
    }
    const dueInvoices = await withTenantDatabaseScope(this.prisma, workerScope, async (tx) =>
      tx.billingInvoice.findMany({
        where: { tenant_id: tenantId, status: { in: ['open', 'partially_paid'] }, due_at: { lte: now } },
        orderBy: { due_at: 'asc' }, take: 20,
      }),
    );
    let retryCount = 0;
    for (const invoice of dueInvoices) {
      if (!invoice.stripe_invoice_id || !this.stripeConfigured() || invoice.attempt_count >= 3) continue;
      const attempt = invoice.attempt_count + 1;
      try {
        await this.stripe().invoices.pay(invoice.stripe_invoice_id, {}, {
          idempotencyKey: `restflow-dunning:${invoice.id}:${attempt}`,
        });
      } catch (error: any) {
        this.logger.warn(`Billing retry ${attempt} failed for invoice ${invoice.invoice_number}: ${error?.message || error}`);
      } finally {
        await withTenantDatabaseScope(this.prisma, workerScope, async (tx) => {
          await tx.billingInvoice.updateMany({
            where: { id: invoice.id, tenant_id: tenantId, status: { in: ['open', 'partially_paid'] }, attempt_count: invoice.attempt_count },
            data: { attempt_count: { increment: 1 }, last_attempt_at: now },
          });
        });
        retryCount += 1;
      }
    }

    const suspended = await withTenantDatabaseScope(this.prisma, workerScope, async (tx) => {
      const expired = await tx.tenantSubscription.findFirst({
        where: { tenant_id: tenantId, status: 'PAST_DUE', grace_ends_at: { lte: now } },
        select: { id: true },
      });
      if (!expired) return false;
      await tx.$executeRaw(Prisma.sql`
        UPDATE tenants SET status = 'SUSPENDED'::"TenantStatus", updated_at = NOW()
        WHERE id = ${tenantId} AND status = 'ACTIVE'
      `);
      return true;
    });
    return { retried: retryCount, suspended };
  }

  /** Verify Stripe signature, persist the event inbox, then reconcile under its resolved tenant scope. */
  async handleStripeWebhook(rawBody: Buffer | string, signature: string) {
    const secret = this.config.get<string>('stripe.webhookSecret') || process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) throw new ServiceUnavailableException('STRIPE_WEBHOOK_SECRET is not configured');
    if (!signature) throw new BadRequestException('Stripe signature is required');
    let event: Stripe.Event;
    try {
      event = this.stripe().webhooks.constructEvent(rawBody, signature, secret);
    } catch {
      throw new ForbiddenException('Invalid Stripe webhook signature');
    }

    const payload = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody);
    const inbox = await this.prisma.billingWebhookEvent.upsert({
      where: { provider_provider_event_id: { provider: 'stripe', provider_event_id: event.id } },
      create: {
        provider: 'stripe', provider_event_id: event.id, event_type: event.type,
        status: 'received', payload,
      },
      update: {},
    });
    if (inbox.status === 'processed' || inbox.status === 'ignored') {
      return { received: true, duplicate: true };
    }
    // Claim delivery so concurrent Stripe retries cannot apply the same event twice.
    const claim = await this.prisma.billingWebhookEvent.updateMany({
      where: {
        id: inbox.id,
        OR: [
          { status: { in: ['received', 'failed'] } },
          { status: 'processing', received_at: { lt: new Date(Date.now() - 5 * 60_000) } },
        ],
      },
      data: { status: 'processing', failure_reason: null },
    });
    if (claim.count !== 1) return { received: true, processing: true };

    const object = event.data.object as any;
    const stripeInvoiceId = typeof object?.id === 'string' && event.type.startsWith('invoice.') ? object.id : undefined;
    const internalInvoiceId = object?.metadata?.restflow_invoice_id;
    const invoice = stripeInvoiceId
      ? await this.prisma.billingInvoice.findFirst({ where: { stripe_invoice_id: stripeInvoiceId } })
      : internalInvoiceId
        ? await this.prisma.billingInvoice.findUnique({ where: { id: String(internalInvoiceId) } })
        : null;
    const stripeCustomerId = typeof object?.customer === 'string' ? object.customer : undefined;
    const stripeSubscriptionId = typeof object?.id === 'string' && event.type.startsWith('customer.subscription.') ? object.id : undefined;
    const subscriptionRecord = !invoice && (stripeCustomerId || stripeSubscriptionId)
      ? await this.prisma.tenantSubscription.findFirst({
          where: { OR: [
            ...(stripeCustomerId ? [{ stripe_customer_id: stripeCustomerId }] : []),
            ...(stripeSubscriptionId ? [{ stripe_subscription_id: stripeSubscriptionId }] : []),
          ] },
        })
      : null;
    const resolvedTenantId = invoice?.tenant_id || subscriptionRecord?.tenant_id;

    if (!resolvedTenantId) {
      await this.prisma.billingWebhookEvent.update({ where: { id: inbox.id }, data: { status: 'failed', failure_reason: 'Verified provider event could not yet be mapped to a persisted tenant billing record' } });
      return { received: true, processed: false, retryable: true };
    }

    // Resolver bootstrap: resolve a live shop for the persisted invoice/subscription tenant;
    // never use metadata/request-supplied tenant identifiers as authorization.
    const shop = await this.prisma.shop.findFirst({
      where: { tenant_id: resolvedTenantId, is_active: true, tenant: { status: 'ACTIVE' } },
      orderBy: { created_at: 'asc' },
      select: { id: true, legacy_shop_id: true, tenant_id: true },
    });
    if (!shop) {
      await this.prisma.billingWebhookEvent.update({ where: { id: inbox.id }, data: { status: 'failed', failure_reason: 'No active tenant shop for verified invoice', processed_at: new Date() } });
      return { received: true, processed: false };
    }
    const workerScope: TenantDatabaseScope = {
      userId: 'system:stripe-billing-webhook', tenantId: shop.tenant_id,
      shopId: shop.legacy_shop_id, internalShopId: shop.id,
      membershipId: `system:${shop.id}`, role: 'SYSTEM',
    };

    let outcome: 'processed' | 'failed' = 'processed';
    await withTenantDatabaseScope(this.prisma, workerScope, async (tx) => {
      const current = invoice
        ? await tx.billingInvoice.findUnique({ where: { id: invoice.id } })
        : null;
      if (invoice && !current) throw new NotFoundException('Billing invoice disappeared during webhook processing');
      if (event.type === 'invoice.paid' && current) {
        const paidAmount = Number(object.amount_paid ?? object.amount_paid_excluding_tax ?? 0);
        const paidCurrency = String(object.currency || '').toUpperCase();
        if (paidAmount !== current.amount_cents || paidCurrency !== current.currency.toUpperCase()) {
          outcome = 'failed';
          await tx.billingWebhookEvent.update({ where: { id: inbox.id }, data: { tenant_id: invoice.tenant_id, status: 'failed', failure_reason: 'Stripe paid amount or currency does not match internal invoice', processed_at: new Date() } });
          return;
        }
        const paymentRef = String(object.payment_intent || object.id);
        const allocation = await tx.billingPaymentAllocation.upsert({
          where: { provider_provider_ref: { provider: 'stripe', provider_ref: paymentRef } },
          create: {
            tenant_id: invoice.tenant_id, invoice_id: current.id, provider: 'stripe',
            provider_ref: paymentRef, amount_cents: paidAmount, currency: paidCurrency, status: 'confirmed',
          },
          update: {},
        });
        if (allocation.invoice_id !== current.id || allocation.tenant_id !== invoice.tenant_id ||
            allocation.amount_cents !== paidAmount || allocation.currency.toUpperCase() !== paidCurrency) {
          outcome = 'failed';
          await tx.billingWebhookEvent.update({ where: { id: inbox.id }, data: { tenant_id: invoice.tenant_id, status: 'failed', failure_reason: 'Stripe payment reference was already allocated to a different or conflicting invoice', processed_at: new Date() } });
          return;
        }
        const allocationTotal = await tx.billingPaymentAllocation.aggregate({
          where: { invoice_id: current.id, tenant_id: invoice.tenant_id, status: 'confirmed' },
          _sum: { amount_cents: true },
        });
        const allocated = allocationTotal._sum.amount_cents || 0;
        if (allocated > current.amount_cents) {
          outcome = 'failed';
          await tx.billingWebhookEvent.update({ where: { id: inbox.id }, data: { tenant_id: invoice.tenant_id, status: 'failed', failure_reason: 'Confirmed allocations exceed invoice amount', processed_at: new Date() } });
          return;
        }
        const fullyPaid = allocated === current.amount_cents;
        await tx.billingInvoice.update({
          where: { id: current.id },
          data: { status: fullyPaid ? 'paid' : 'partially_paid', paid_at: fullyPaid ? new Date() : null, provider_ref: paymentRef },
        });
        if (fullyPaid) {
          await tx.tenantSubscription.update({
            where: { tenant_id: invoice.tenant_id },
            data: { status: 'ACTIVE', grace_ends_at: null },
          });
          await tx.$executeRaw(Prisma.sql`
            UPDATE tenants SET status = 'ACTIVE'::"TenantStatus", updated_at = NOW()
            WHERE id = ${invoice.tenant_id} AND status = 'SUSPENDED'::"TenantStatus"
          `);
        }
      } else if (event.type === 'invoice.payment_failed' && current) {
        await tx.billingInvoice.update({ where: { id: current.id }, data: { status: 'open', attempt_count: { increment: 1 }, last_attempt_at: new Date() } });
        await tx.tenantSubscription.update({
          where: { tenant_id: resolvedTenantId },
          data: { status: 'PAST_DUE', grace_ends_at: new Date(Date.now() + 7 * 86400_000) },
        });
      } else if (event.type === 'customer.subscription.deleted') {
        await tx.tenantSubscription.updateMany({
          where: { tenant_id: resolvedTenantId },
          data: { status: 'CANCELLED', cancelled_at: new Date(), cancel_at_period_end: false },
        });
      } else if (event.type === 'customer.subscription.updated') {
        const statusMap: Record<string, 'ACTIVE' | 'TRIALING' | 'PAST_DUE' | 'CANCELLED' | 'INCOMPLETE'> = {
          active: 'ACTIVE', trialing: 'TRIALING', past_due: 'PAST_DUE', canceled: 'CANCELLED', incomplete: 'INCOMPLETE',
        };
        const mapped = statusMap[String(object.status || '').toLowerCase()];
        if (mapped) {
          await tx.tenantSubscription.updateMany({
            where: { tenant_id: resolvedTenantId },
            data: {
              status: mapped,
              stripe_subscription_id: String(object.id || '') || undefined,
              current_period_start: Number.isFinite(Number(object.current_period_start)) ? new Date(Number(object.current_period_start) * 1000) : undefined,
              current_period_end: Number.isFinite(Number(object.current_period_end)) ? new Date(Number(object.current_period_end) * 1000) : undefined,
              cancel_at_period_end: Boolean(object.cancel_at_period_end),
            },
          });
        }
      }
      await tx.billingWebhookEvent.update({
        where: { id: inbox.id },
        data: { tenant_id: resolvedTenantId, status: 'processed', processed_at: new Date() },
      });
    });
    return { received: true, processed: outcome === 'processed', failed: outcome === 'failed', eventId: event.id };
  }
}
