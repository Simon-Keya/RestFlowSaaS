import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  BadRequestException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import { PrismaService } from '../../../prisma/prisma.service';
import { ControlPrismaService } from '../../../prisma/control-prisma.service';
import { TenantScopeContext } from '../../common/database/tenant-scope-context';
import { withTenantDatabaseScope } from '../../common/database/tenant-transaction';

/** Tenant billing reads/writes are tenant-scoped; membership and global plan
 * lookups use the separately credentialed, read-only control-plane connection. */
@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly controlPrisma: ControlPrismaService,
    private readonly config: ConfigService,
  ) {}

  private async requireAdmin(userId: string, tenantId: string) {
    if (!tenantId?.trim()) throw new ForbiddenException('Active tenant context required');
    const rows = await this.controlPrisma.$queryRaw<Array<{
      tenant_id: string; membership_role: string; tenant_status: string; tenant_name: string;
    }>>`SELECT * FROM public.resolve_tenant_billing_admin(${userId}, ${tenantId})`;
    const membership = rows[0];
    if (!membership) throw new ForbiddenException('No active membership in this tenant');
    if (!['OWNER', 'ADMIN'].includes(membership.membership_role)) {
      throw new ForbiddenException('OWNER or ADMIN required');
    }
    return {
      tenant_id: membership.tenant_id,
      role: membership.membership_role,
      tenant_status: membership.tenant_status,
      tenant_name: membership.tenant_name,
    };
  }

  private tenantScope(tenantId: string) {
    const scope = TenantScopeContext.get();
    if (!scope || scope.tenantId !== tenantId) {
      throw new ForbiddenException('A matching authorized tenant database scope is required');
    }
    return scope;
  }

  private stripeClient(): Stripe {
    const key = this.config.get<string>('stripe.secretKey') || process.env.STRIPE_SECRET_KEY;
    if (!key) throw new ServiceUnavailableException('Stripe is not configured');
    return new Stripe(key, { apiVersion: '2025-02-24.acacia' });
  }

  async getSubscription(userId: string, tenantId: string) {
    const m = await this.requireAdmin(userId, tenantId);
    const scope = this.tenantScope(m.tenant_id);
    const sub = await withTenantDatabaseScope(this.prisma, scope, async (tx) => {
      let current = await tx.tenantSubscription.findUnique({
        where: { tenant_id: m.tenant_id },
        include: { plan: true, invoices: { orderBy: { created_at: 'desc' }, take: 12 } },
      });
      if (!current) {
        const plan = await this.controlPrisma.plan.findFirst({ where: { code: 'restflow_standard', is_active: true } });
        if (plan) {
          current = await tx.tenantSubscription.create({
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
      return current;
    });

    return {
      tenantId: m.tenant_id,
      tenantName: m.tenant_name,
      tenantStatus: m.tenant_status,
      subscription: sub ? {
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
      } : null,
      invoices: (sub?.invoices || []).map((inv) => ({
        id: inv.id, amountCents: inv.amount_cents, currency: inv.currency,
        status: inv.status, paidAt: inv.paid_at, createdAt: inv.created_at,
      })),
      stripeConfigured: Boolean(this.config.get<string>('stripe.secretKey') || process.env.STRIPE_SECRET_KEY),
      opsPolicy: m.tenant_status === 'ACTIVE' ? 'full_access' : 'read_only_or_blocked',
    };
  }

  async listPlans() {
    return this.controlPrisma.plan.findMany({
      where: { is_active: true },
      select: { id: true, code: true, name: true, description: true, amount_cents: true, currency: true, interval: true, entitlements: true },
    });
  }

  async createPortalSession(userId: string, tenantId: string, returnUrl: string) {
    const m = await this.requireAdmin(userId, tenantId);
    const scope = this.tenantScope(m.tenant_id);
    const sub = await withTenantDatabaseScope(this.prisma, scope, (tx) =>
      tx.tenantSubscription.findUnique({ where: { tenant_id: m.tenant_id } }),
    );
    if (!sub?.stripe_customer_id) {
      throw new NotFoundException('No Stripe customer is linked to this tenant subscription');
    }

    const baseUrl = this.config.get<string>('baseUrl') || process.env.BASE_URL;
    if (!baseUrl) throw new ServiceUnavailableException('BASE_URL is required for the billing portal');
    let safeReturnUrl: string;
    try {
      const base = new URL(baseUrl);
      const requested = new URL(returnUrl || '/org/billing', base);
      if (requested.origin !== base.origin || !['http:', 'https:'].includes(requested.protocol)) {
        throw new Error('origin mismatch');
      }
      safeReturnUrl = requested.toString();
    } catch {
      throw new BadRequestException('Billing return URL must be a same-origin application URL');
    }

    const session = await this.stripeClient().billingPortal.sessions.create({
      customer: sub.stripe_customer_id,
      return_url: safeReturnUrl,
    });
    return { url: session.url, requiresProvider: false, customerId: sub.stripe_customer_id };
  }

  /** Entitlement checks are only valid inside the matching trusted tenant scope. */
  async getEntitlements(tenantId: string): Promise<Record<string, unknown>> {
    const scope = this.tenantScope(tenantId);
    const sub = await withTenantDatabaseScope(this.prisma, scope, (tx) =>
      tx.tenantSubscription.findUnique({ where: { tenant_id: tenantId }, include: { plan: true } }),
    );
    if (!sub || !['ACTIVE', 'TRIALING'].includes(sub.status)) return { active: false };
    return { active: true, ...(sub.plan.entitlements as object) };
  }
}
