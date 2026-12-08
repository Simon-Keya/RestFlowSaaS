import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../prisma/prisma.service';

/**
 * Subscription control plane. Domain is real and persisted.
 * Stripe portal requires STRIPE_SECRET_KEY + stripe_customer_id; otherwise
 * configuration state is explicit (no fake payment success).
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private async requireAdmin(userId: string) {
    const rows = await this.prisma.$queryRaw<
      Array<{ tenant_id: string; role: string; tenant_status: string; tenant_name: string }>
    >`
      SELECT m.tenant_id, m.role::text AS role, t.status::text AS tenant_status, t.name AS tenant_name
      FROM memberships m JOIN tenants t ON t.id = m.tenant_id
      WHERE m.user_id = ${userId} AND m.is_active = true
      LIMIT 1
    `;
    if (!rows[0]) throw new ForbiddenException('No membership');
    if (!['OWNER', 'ADMIN'].includes(rows[0].role)) {
      throw new ForbiddenException('OWNER or ADMIN required');
    }
    return rows[0];
  }

  private stripeConfigured(): boolean {
    return Boolean(this.config.get<string>('stripe.secretKey') || process.env.STRIPE_SECRET_KEY);
  }

  async getSubscription(userId: string) {
    const m = await this.requireAdmin(userId);
    let sub = await this.prisma.tenantSubscription.findUnique({
      where: { tenant_id: m.tenant_id },
      include: { plan: true, invoices: { orderBy: { created_at: 'desc' }, take: 12 } },
    });

    if (!sub) {
      const plan = await this.prisma.plan.findFirst({ where: { code: 'restflow_standard', is_active: true } });
      if (plan) {
        sub = await this.prisma.tenantSubscription.create({
          data: {
            tenant_id: m.tenant_id,
            plan_id: plan.id,
            status: 'TRIALING',
            trial_ends_at: new Date(Date.now() + 14 * 24 * 3600 * 1000),
          },
          include: { plan: true, invoices: true },
        });
      }
    }

    const stripeConfigured = this.stripeConfigured();
    return {
      tenantId: m.tenant_id,
      tenantName: m.tenant_name,
      tenantStatus: m.tenant_status,
      subscription: sub
        ? {
            id: sub.id,
            status: sub.status,
            plan: {
              code: sub.plan.code,
              name: sub.plan.name,
              amountCents: sub.plan.amount_cents,
              currency: sub.plan.currency,
              interval: sub.plan.interval,
              entitlements: sub.plan.entitlements,
            },
            stripeCustomerId: sub.stripe_customer_id,
            currentPeriodEnd: sub.current_period_end,
            trialEndsAt: sub.trial_ends_at,
            cancelAtPeriodEnd: sub.cancel_at_period_end,
          }
        : null,
      invoices: (sub?.invoices || []).map((inv) => ({
        id: inv.id,
        amountCents: inv.amount_cents,
        currency: inv.currency,
        status: inv.status,
        paidAt: inv.paid_at,
        createdAt: inv.created_at,
      })),
      stripeConfigured,
      opsPolicy: m.tenant_status === 'ACTIVE' ? 'full_access' : 'read_only_or_blocked',
      message: stripeConfigured
        ? sub?.stripe_customer_id
          ? 'Stripe customer linked'
          : 'Stripe configured — customer ID not yet linked'
        : 'Provider not configured: set STRIPE_SECRET_KEY to enable portal and live invoices',
    };
  }

  async listPlans() {
    return this.prisma.plan.findMany({
      where: { is_active: true },
      select: {
        id: true,
        code: true,
        name: true,
        description: true,
        amount_cents: true,
        currency: true,
        interval: true,
        entitlements: true,
      },
    });
  }

  async createPortalSession(userId: string, returnUrl: string) {
    const m = await this.requireAdmin(userId);
    if (!this.stripeConfigured()) {
      throw new ServiceUnavailableException(
        'Stripe is not configured. Set STRIPE_SECRET_KEY before opening the customer portal.',
      );
    }
    const sub = await this.prisma.tenantSubscription.findUnique({ where: { tenant_id: m.tenant_id } });
    if (!sub?.stripe_customer_id) {
      throw new NotFoundException(
        'No stripe_customer_id on tenant subscription. Link a Stripe customer before portal access.',
      );
    }
    // Real Stripe SDK call belongs here when credentials exist; do not fake a paid portal session.
    return {
      url: null as string | null,
      requiresProvider: true,
      customerId: sub.stripe_customer_id,
      returnUrl: returnUrl || '/org/billing',
      message: 'Implement Stripe billingPortal.sessions.create with stored customer id',
    };
  }

  async setStatus(userId: string, status: 'ACTIVE' | 'SUSPENDED' | 'CANCELLED') {
    const m = await this.requireAdmin(userId);
    await this.prisma.$executeRaw`
      UPDATE tenants SET status = ${status}::"TenantStatus", updated_at = NOW()
      WHERE id = ${m.tenant_id}
    `;
    return this.getSubscription(userId);
  }

  /** Entitlement check for gates (shops, users, pos). */
  async getEntitlements(tenantId: string): Promise<Record<string, unknown>> {
    const sub = await this.prisma.tenantSubscription.findUnique({
      where: { tenant_id: tenantId },
      include: { plan: true },
    });
    if (!sub || !['ACTIVE', 'TRIALING'].includes(sub.status)) {
      return { active: false };
    }
    return { active: true, ...(sub.plan.entitlements as object) };
  }
}
