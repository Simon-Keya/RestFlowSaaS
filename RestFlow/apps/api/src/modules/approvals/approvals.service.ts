// apps/api/src/modules/approvals/approvals.service.ts
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { EventStoreService } from '../../core/event-store.service';
import { TenantScopeContext } from '../../common/database/tenant-scope-context';
import { withTenantDatabaseScope } from '../../common/database/tenant-transaction';

export type ApprovalType =
  | 'receiving'
  | 'waste_writeoff'
  | 'stock_adjustment'
  | 'variance_writeoff'
  | 'refund';

export interface PendingApproval {
  id: string;
  type: ApprovalType;
  summary: string;
  amount: number;
  requestedBy: string;
  requestedAt: string;
  itemId?: string | null;
}

export interface ApprovalDetail extends PendingApproval {
  status: 'pending' | 'approved' | 'rejected';
  eventType: string;
  quantity: number | null;
  note?: string | null;
  reason?: string | null;
  decidedBy?: string | null;
  decidedAt?: string | null;
}


/** True only when payload explicitly marks rejection. */
function isRejectedPayload(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const p = payload as Record<string, unknown>;
  if (p.rejected === true) return true;
  if (p.rejected === 'true') return true;
  if (p.approval_status === 'rejected') return true;
  return false;
}

const PENDING_EVENT_TYPES: string[] = [
  'WASTE_RECORDED',
  'waste_recorded',
  'waste',
  'STOCK_ADJUSTMENT',
  'finished_good_adjusted',
  'RECEIVING',
  'received',
  'VARIANCE_WRITEOFF',
  'REFUND',
  'refill_requested',
];

@Injectable()
export class ApprovalsService {
  private readonly logger = new Logger(ApprovalsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventStore: EventStoreService,
  ) {}

  /** All approval event access is executed inside the authenticated request's tenant transaction. */
  private withShopScope<T>(shopId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    const scope = TenantScopeContext.get();
    if (!scope || scope.shopId !== shopId) {
      throw new ForbiddenException('A matching authorized tenant database scope is required');
    }
    return withTenantDatabaseScope(this.prisma, scope, work);
  }

  async getPending(
    shopId: string,
    typeFilter?: string,
  ): Promise<PendingApproval[]> {
    if (!shopId?.trim()) throw new BadRequestException('Active shop context required');
    // Avoid Prisma JSON path NOT { rejected: true } — drops rows missing the key.
    const events = await this.withShopScope(shopId, (tx) => tx.event.findMany({
      where: {
        shop_id: shopId,
        approved_by_id: null,
        event_type: { in: PENDING_EVENT_TYPES },
      },
      select: {
        id: true,
        event_type: true,
        item_id: true,
        quantity: true,
        total_cost: true,
        created_at: true,
        payload: true,
        actor: { select: { id: true, name: true, email: true } },
      },
      orderBy: { created_at: 'desc' },
      take: 100,
    }));

    let items = events
      .filter((e) => !isRejectedPayload(e.payload))
      .map((e) => this.toPendingApproval(e));

    if (typeFilter) {
      const t = typeFilter.toLowerCase();
      items = items.filter((i) => i.type === t);
    }

    return items;
  }

  async getHistory(shopId: string, limit = 50) {
    if (!shopId?.trim()) throw new BadRequestException('Active shop context required');
    const events = await this.withShopScope(shopId, (tx) => tx.event.findMany({
      where: {
        shop_id: shopId,
        event_type: { in: PENDING_EVENT_TYPES },
        OR: [
          { approved_by_id: { not: null } },
          { payload: { path: ['rejected'], equals: true } },
        ],
      },
      select: {
        id: true,
        event_type: true,
        item_id: true,
        quantity: true,
        total_cost: true,
        created_at: true,
        updated_at: true,
        approved_by_id: true,
        payload: true,
        actor: { select: { name: true, email: true } },
        approvedBy: { select: { name: true, email: true } },
      },
      orderBy: { updated_at: 'desc' },
      take: Math.min(Math.max(limit, 1), 100),
    }));

    return events.map((e) => this.toApprovalDetail(e));
  }

  async getById(approvalId: string, shopId: string): Promise<ApprovalDetail> {
    if (!shopId?.trim()) throw new BadRequestException('Active shop context required');
    const event = await this.withShopScope(shopId, (tx) => tx.event.findFirst({
      where: { id: approvalId, shop_id: shopId },
      include: {
        actor: { select: { name: true, email: true } },
        approvedBy: { select: { name: true, email: true } },
      },
    }));

    if (!event) {
      throw new NotFoundException(`Approval ${approvalId} not found`);
    }

    return this.toApprovalDetail(event);
  }

  async approve(approvalId: string, actorUserId: string, shopId: string, note?: string) {
    if (!shopId?.trim()) throw new BadRequestException('Active shop context required');
    const event = await this.withShopScope(shopId, (tx) => tx.event.findFirst({
      where: { id: approvalId, shop_id: shopId },
    }));

    if (!event) {
      throw new NotFoundException(`Approval ${approvalId} not found`);
    }

    const payload = (event.payload ?? {}) as Record<string, unknown>;
    if (payload.rejected === true) {
      throw new BadRequestException('This request was already rejected');
    }
    if (event.approved_by_id) {
      return {
        success: true,
        message: 'Already approved',
        approvalId,
      };
    }

    const nextPayload: Prisma.InputJsonValue = {
      ...payload,
      approval_status: 'approved',
      approval_note: note ?? null,
      approved_at: new Date().toISOString(),
      approved_by: actorUserId,
    };

    const decision = await this.withShopScope(shopId, (tx) => tx.event.updateMany({
      where: { id: approvalId, shop_id: shopId, approved_by_id: null },
      data: {
        approved_by_id: actorUserId,
        payload: nextPayload,
      },
    }));
    if (decision.count !== 1) {
      throw new BadRequestException('This request was already decided; refresh and try again');
    }

    try {
      await this.eventStore.appendEvent({
        event_type: 'approval_granted',
        actor_user_id: actorUserId,
        idempotency_key: `approval-granted-${approvalId}`,
        item_id: event.item_id ?? undefined,
        payload: {
          source_event_id: approvalId,
          source_event_type: event.event_type,
          note: note ?? null,
          shop_id: event.shop_id,
        },
      });
    } catch {
      // non-fatal
    }

    this.logger.log(`Approval ${approvalId} approved by ${actorUserId}`);

    return {
      success: true,
      message: 'Approved',
      approvalId,
    };
  }

  async reject(approvalId: string, actorUserId: string, shopId: string, reason: string) {
    if (!shopId?.trim()) throw new BadRequestException('Active shop context required');
    const event = await this.withShopScope(shopId, (tx) => tx.event.findFirst({
      where: { id: approvalId, shop_id: shopId },
    }));

    if (!event) {
      throw new NotFoundException(`Approval ${approvalId} not found`);
    }

    if (event.approved_by_id) {
      const payload = (event.payload ?? {}) as Record<string, unknown>;
      if (payload.rejected !== true) {
        throw new BadRequestException('This request was already approved');
      }
      return {
        success: true,
        message: 'Already rejected',
        approvalId,
      };
    }

    const payload = (event.payload ?? {}) as Record<string, unknown>;
    const nextPayload: Prisma.InputJsonValue = {
      ...payload,
      rejected: true,
      approval_status: 'rejected',
      rejection_reason: reason,
      rejected_at: new Date().toISOString(),
      rejected_by: actorUserId,
    };

    const decision = await this.withShopScope(shopId, (tx) => tx.event.updateMany({
      where: { id: approvalId, shop_id: shopId, approved_by_id: null },
      data: {
        approved_by_id: actorUserId,
        payload: nextPayload,
      },
    }));
    if (decision.count !== 1) {
      throw new BadRequestException('This request was already decided; refresh and try again');
    }

    try {
      await this.eventStore.appendEvent({
        event_type: 'approval_rejected',
        actor_user_id: actorUserId,
        idempotency_key: `approval-rejected-${approvalId}`,
        item_id: event.item_id ?? undefined,
        payload: {
          source_event_id: approvalId,
          source_event_type: event.event_type,
          reason,
          shop_id: event.shop_id,
        },
      });
    } catch {
      // non-fatal audit
    }

    // Receiving stock is applied on event_type "received" before approval.
    // Reject must void that stock or inventory keeps the receipt (buns bug).
    const stockInTypes = new Set(['received', 'RECEIVING']);
    if (stockInTypes.has(event.event_type)) {
      const srcPayload = (event.payload ?? {}) as Record<string, unknown>;
      const qty = Number(
        event.quantity ??
          srcPayload.quantity_approved ??
          srcPayload.quantity ??
          0,
      );
      const unitCost = Number(
        srcPayload.unit_cost ?? srcPayload.unitCost ?? 0,
      );
      const voidShopId = String(event.shop_id || srcPayload.shop_id || '').trim();
      if (!voidShopId || voidShopId !== shopId) throw new BadRequestException('Source event is missing its shop scope');
      try {
        await this.eventStore.appendEvent({
          event_type: 'receive_voided',
          actor_user_id: actorUserId,
          idempotency_key: `receive-void-${approvalId}`,
          item_id: event.item_id ?? (srcPayload.item_id as string) ?? undefined,
          quantity: qty,
          unit_cost: unitCost,
          total_cost: qty > 0 && unitCost > 0 ? qty * unitCost : Number(event.total_cost ?? 0),
          batch_number: (event as { batch_number?: string }).batch_number
            ?? (srcPayload.batch_number as string)
            ?? undefined,
          payload: {
            shop_id: voidShopId,
            source_event_id: approvalId,
            source_event_type: event.event_type,
            item_id: event.item_id ?? srcPayload.item_id,
            item_name: srcPayload.item_name,
            quantity: qty,
            quantity_approved: srcPayload.quantity_approved ?? qty,
            void_quantity: qty,
            unit_cost: unitCost,
            batch_number: srcPayload.batch_number,
            reason,
            shop_id: shopId,
            approval_status: 'rejected',
          },
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        // Idempotent replay is OK; different payload would surface as conflict
        this.logger.error(
          `receive_voided failed for approval ${approvalId}: ${message}`,
        );
        throw err;
      }
    }

    this.logger.log(`Approval ${approvalId} rejected by ${actorUserId}`);

    return {
      success: true,
      message: 'Rejected',
      approvalId,
    };
  }

  private toPendingApproval(e: {
    id: string;
    event_type: string;
    item_id: string | null;
    quantity: number | null;
    total_cost: number | null | { toNumber(): number };
    created_at: Date;
    payload: Prisma.JsonValue;
    actor?: { name: string | null; email: string } | null;
  }): PendingApproval {
    const payload = (e.payload ?? {}) as Record<string, unknown>;
    const type = this.mapEventType(e.event_type);
    const amount = Number(
      e.total_cost ??
        payload.total_cost ??
        payload.total_waste_value ??
        payload.amount ??
        0,
    );
    const itemId = e.item_id ?? (payload.item_id as string | undefined) ?? null;
    const itemName =
      (payload.item_name as string | undefined) || itemId || 'item';

    return {
      id: e.id,
      type,
      summary: this.buildSummary(type, itemName, e.quantity, amount),
      amount,
      requestedBy: e.actor?.name || e.actor?.email || 'Unknown',
      requestedAt: e.created_at.toISOString(),
      itemId,
    };
  }

  private toApprovalDetail(e: {
    id: string;
    event_type: string;
    item_id: string | null;
    quantity: number | null;
    total_cost: number | null | { toNumber(): number };
    created_at: Date;
    updated_at?: Date;
    approved_by_id: string | null;
    payload: Prisma.JsonValue;
    actor?: { name: string | null; email: string } | null;
    approvedBy?: { name: string | null; email: true | string } | null;
  }): ApprovalDetail {
    const base = this.toPendingApproval({
      ...e,
      actor: e.actor
        ? {
            name: e.actor.name,
            email:
              typeof e.actor.email === 'string'
                ? e.actor.email
                : String(e.actor.email ?? ''),
          }
        : null,
    });
    const payload = (e.payload ?? {}) as Record<string, unknown>;
    const rejected = payload.rejected === true;

    let status: ApprovalDetail['status'] = 'pending';
    if (rejected) status = 'rejected';
    else if (e.approved_by_id) status = 'approved';

    return {
      ...base,
      status,
      eventType: e.event_type,
      quantity: e.quantity,
      note: (payload.approval_note as string) ?? null,
      reason: (payload.rejection_reason as string) ?? null,
      decidedBy:
        (e.approvedBy &&
          ((e.approvedBy as { name?: string | null }).name ||
            (e.approvedBy as { email?: string }).email)) ||
        (payload.approved_by as string) ||
        (payload.rejected_by as string) ||
        null,
      decidedAt:
        (payload.approved_at as string) ||
        (payload.rejected_at as string) ||
        (e.updated_at ? e.updated_at.toISOString() : null),
    };
  }

  private mapEventType(eventType: string): ApprovalType {
    const t = eventType.toLowerCase();
    if (t.includes('waste')) return 'waste_writeoff';
    if (t.includes('receiv')) return 'receiving';
    if (t.includes('variance')) return 'variance_writeoff';
    if (t.includes('refund')) return 'refund';
    if (t.includes('adjust') || t.includes('refill')) return 'stock_adjustment';
    return 'stock_adjustment';
  }

  private buildSummary(
    type: ApprovalType,
    itemName: string,
    quantity: number | null,
    amount: number,
  ): string {
    const qty = quantity != null ? ` × ${quantity}` : '';
    const amt = amount > 0 ? ` (${amount.toFixed(2)})` : '';
    switch (type) {
      case 'waste_writeoff':
        return `Waste write-off: ${itemName}${qty}${amt}`;
      case 'receiving':
        return `Receiving: ${itemName}${qty}${amt}`;
      case 'stock_adjustment':
        return `Stock adjustment: ${itemName}${qty}${amt}`;
      case 'variance_writeoff':
        return `Variance write-off: ${itemName}${qty}${amt}`;
      case 'refund':
        return `Refund: ${itemName}${amt}`;
      default:
        return `Pending: ${itemName}${qty}${amt}`;
    }
  }
}
