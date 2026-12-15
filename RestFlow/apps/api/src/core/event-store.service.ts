// apps/api/src/core/event-store.service.ts
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantScopeContext } from '../common/database/tenant-scope-context';
import { withTenantDatabaseScope } from '../common/database/tenant-transaction';
import { PrismaService } from '../../prisma/prisma.service';
import { ProjectionEngineService } from './projection-engine.service';
import { normalizeSku } from '../common/utils/sku.util';
import { toMoneyNumber } from '../common/utils/money.util';
import {
  payloadsEqual,
  resolveShopIdFromPayload,
} from './event-store.logic';


const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function asUuid(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  return UUID_RE.test(v) ? v : null;
}

function asString(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  if (typeof value === 'number' && !Number.isNaN(value)) {
    return String(value);
  }
  return fallback;
}

type TxClient = Prisma.TransactionClient;

@Injectable()
export class EventStoreService {
  private readonly logger = new Logger(EventStoreService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => ProjectionEngineService))
    private readonly projectionEngine: ProjectionEngineService,
  ) {}

  async appendEvent(data: {
    event_type: string;
    actor_user_id?: string;
    idempotency_key: string;
    batch_number?: string;
    expiry_date?: Date;
    waste_reason?: string;
    waste_photo_url?: string;
    item_id?: string;
    quantity?: number;
    unit_cost?: number;
    total_cost?: number;
    supplier_id?: string;
    approved_by_id?: string;
    payload: Record<string, unknown>;
    /** Internal atomic stock-batch write-off; not a public API field. */
    batch_writeoff?: { batchId: string; shopId: string; itemId: string; expectedQty: number };
    batch_waste?: { batchId?: string; shopId: string; itemId: string; quantity: number; unitCost: number; userId?: string };
  }) {
    const requestedShopId = asString(data.payload?.shop_id ?? data.payload?.shopId, '').trim();
    if (!requestedShopId) {
      throw new BadRequestException('shop_id is required for every tenant-scoped event');
    }
    if (!data.idempotency_key?.trim()) {
      throw new BadRequestException('idempotency_key is required for every event write');
    }
    if (data.batch_writeoff && data.batch_writeoff.shopId !== requestedShopId) {
      throw new BadRequestException('Batch write-off shop scope does not match event shop scope');
    }
    if (data.batch_waste && data.batch_waste.shopId !== requestedShopId) {
      throw new BadRequestException('Batch waste shop scope does not match event shop scope');
    }
    const payload: Record<string, unknown> = { ...data.payload, shop_id: requestedShopId };
    const rawBusinessId =
      data.item_id ??
      (typeof payload.item_id === 'string' ? payload.item_id : null);
    const businessItemId = rawBusinessId ? normalizeSku(rawBusinessId) : null;
    if (businessItemId) {
      payload.item_id = businessItemId;
      if (typeof payload.itemId === 'string') payload.itemId = businessItemId;
    }
    const shopId = requestedShopId;
    const tenantScope = TenantScopeContext.get();
    if (!tenantScope || tenantScope.shopId !== shopId) {
      throw new BadRequestException('Trusted tenant scope is required and must match event shop');
    }
    const scopedIdempotencyKey = `${shopId}:${data.idempotency_key}`;

    // Fast path: identical replay outside the write lock
    const existing = await withTenantDatabaseScope(this.prisma, tenantScope, (tx) => tx.event.findUnique({
      where: { idempotency_key: scopedIdempotencyKey },
    }));

    if (existing) {
      if (payloadsEqual(existing.payload, payload)) {
        this.logger.debug(`Idempotent replay: ${scopedIdempotencyKey}`);
        return existing;
      }
      throw new ConflictException(
        'Idempotency key already used with different payload',
      );
    }

    const quantity = this.resolveQuantity(data);
    const unitCost =
      data.unit_cost ??
      (typeof data.payload?.unit_cost === 'number'
        ? data.payload.unit_cost
        : null);
    const totalCost =
      data.total_cost ??
      (typeof data.payload?.total_cost === 'number'
        ? data.payload.total_cost
        : typeof data.payload?.total_waste_value === 'number'
          ? data.payload.total_waste_value
          : null);

    const unitCostMoney =
      unitCost === null || unitCost === undefined
        ? null
        : toMoneyNumber(unitCost);
    const totalCostMoney =
      totalCost === null || totalCost === undefined
        ? null
        : toMoneyNumber(totalCost);

    const actorUserId = asUuid(data.actor_user_id);
    const supplierId = asUuid(data.supplier_id);
    const approvedById = asUuid(data.approved_by_id);

    let event;
    try {
      // Atomic: ensure master Item + insert Event (idempotency unique enforces races)
      event = await this.prisma.$transaction(async (tx: TxClient) => {
        await tx.$queryRaw(Prisma.sql`
          SELECT
            set_config('app.user_id', ${tenantScope.userId}, true),
            set_config('app.tenant_id', ${tenantScope.tenantId}, true),
            set_config('app.shop_id', ${tenantScope.shopId}, true),
            set_config('app.internal_shop_id', ${tenantScope.internalShopId}, true),
            set_config('app.membership_id', ${tenantScope.membershipId}, true),
            set_config('app.role', ${tenantScope.role}, true)
        `);
        let transactionalTotalCostMoney = totalCostMoney;
        let transactionalUnitCostMoney = unitCostMoney;
        let transactionalBatchNumber = data.batch_number;
        let transactionalPayload: Record<string, unknown> = { ...payload };
        const again = await tx.event.findUnique({
          where: { idempotency_key: scopedIdempotencyKey },
        });
        if (again) {
          if (payloadsEqual(again.payload, payload)) {
            return again;
          }
          throw new ConflictException(
            'Idempotency key already used with different payload',
          );
        }

        if (businessItemId) {
          await this.ensureItemExistsTx(tx, businessItemId, payload);
        }

        // Keep the physical batch deduction and durable waste event in one
        // transaction. If either fails, neither the event nor the stock change commits.
        if (data.batch_writeoff) {
          const batchUpdate = await tx.inventoryBatch.updateMany({
            where: {
              id: data.batch_writeoff.batchId,
              shop_id: data.batch_writeoff.shopId,
              item_id: data.batch_writeoff.itemId,
              qty_remaining: data.batch_writeoff.expectedQty,
            },
            data: { qty_remaining: 0 },
          });
          if (batchUpdate.count !== 1) {
            throw new ConflictException(
              'Expired batch quantity changed; refresh the preview and try again',
            );
          }
          await tx.inventoryMovement.create({
            data: {
              shop_id: data.batch_writeoff.shopId,
              batch_id: data.batch_writeoff.batchId,
              item_id: data.batch_writeoff.itemId,
              movement_type: 'EXPIRY_WRITEOFF',
              quantity: -data.batch_writeoff.expectedQty,
              unit_cost: new Prisma.Decimal(unitCost ?? 0),
              reference_type: 'waste_recorded',
              reference_id: scopedIdempotencyKey,
              user_id: actorUserId,
              idempotency_key: `expiry-writeoff:${shopId}:${data.batch_writeoff.batchId}`,
            },
          });
        }

        if (data.batch_waste) {
          const allocationRows = data.batch_waste.batchId
            ? await tx.$queryRaw<Array<{ id: string; batch_number: string; qty_remaining: number; unit_cost: Prisma.Decimal }>>`SELECT id, batch_number, qty_remaining, unit_cost FROM "InventoryBatch" WHERE id = ${data.batch_waste.batchId} AND shop_id = ${data.batch_waste.shopId} AND item_id = ${data.batch_waste.itemId} AND qty_remaining > 0 FOR UPDATE`
            : await tx.$queryRaw<Array<{ id: string; batch_number: string; qty_remaining: number; unit_cost: Prisma.Decimal }>>`SELECT id, batch_number, qty_remaining, unit_cost FROM "InventoryBatch" WHERE shop_id = ${data.batch_waste.shopId} AND item_id = ${data.batch_waste.itemId} AND qty_remaining > 0 ORDER BY expiry_date ASC NULLS LAST, received_at ASC, id ASC FOR UPDATE`;
          const available = allocationRows.reduce((sum, row) => sum + Number(row.qty_remaining), 0);
          if (available + 1e-9 < data.batch_waste.quantity) {
            throw new ConflictException('Selected/available batch stock is insufficient; refresh inventory and try again');
          }
          let remaining = data.batch_waste.quantity;
          let sliceIndex = 0;
          let batchWasteValue = 0;
          const batchAllocations: Array<{ batch_id: string; batch_number: string; quantity: number; unit_cost: number; value: number }> = [];
          for (const batch of allocationRows) {
            if (remaining <= 1e-9) break;
            const take = Math.min(Number(batch.qty_remaining), remaining);
            if (take <= 0) continue;
            const changed = await tx.inventoryBatch.updateMany({
              where: { id: batch.id, shop_id: data.batch_waste.shopId, item_id: data.batch_waste.itemId, qty_remaining: { gte: take } },
              data: { qty_remaining: { decrement: take } },
            });
            if (changed.count !== 1) throw new ConflictException('Batch quantity changed; refresh inventory and try again');
            const batchUnitCost = Number(batch.unit_cost ?? 0);
            batchWasteValue += take * batchUnitCost;
            batchAllocations.push({ batch_id: batch.id, batch_number: batch.batch_number, quantity: take, unit_cost: batchUnitCost, value: take * batchUnitCost });
            await tx.inventoryMovement.create({
              data: {
                shop_id: data.batch_waste.shopId,
                batch_id: batch.id,
                item_id: data.batch_waste.itemId,
                movement_type: 'WASTE',
                quantity: -take,
                unit_cost: batch.unit_cost,
                reference_type: 'waste_recorded',
                reference_id: scopedIdempotencyKey,
                user_id: data.batch_waste.userId ?? actorUserId,
                idempotency_key: `manual-waste:${scopedIdempotencyKey}:${batch.id}:${sliceIndex++}`,
              },
            });
            remaining = Math.max(0, remaining - take);
          }
          // Batch-specific waste value is the sum of the actual locked slices,
          // not the item WAC. Keep the waste event and its projection payload aligned.
          transactionalTotalCostMoney = toMoneyNumber(batchWasteValue);
          transactionalUnitCostMoney = data.batch_waste.quantity > 0 ? toMoneyNumber(batchWasteValue / data.batch_waste.quantity) : 0;
          if (batchAllocations.length === 1) transactionalBatchNumber = batchAllocations[0].batch_number;
          transactionalPayload = {
            ...payload,
            batch_id: batchAllocations.length === 1 ? batchAllocations[0].batch_id : undefined,
            batch_number: batchAllocations.length === 1 ? batchAllocations[0].batch_number : undefined,
            batch_allocations: batchAllocations,
            total_waste_value: batchWasteValue,
            unit_cost: data.batch_waste.quantity > 0 ? batchWasteValue / data.batch_waste.quantity : 0,
          };
        }

        const created = await tx.event.create({
          data: {
            event_type: data.event_type,
            shop_id: shopId,
            actor_user_id: actorUserId,
            idempotency_key: scopedIdempotencyKey,
            batch_number: transactionalBatchNumber,
            expiry_date: data.expiry_date,
            waste_reason: data.waste_reason,
            waste_photo_url: data.waste_photo_url,
            item_id: businessItemId,
            quantity,
            unit_cost: transactionalUnitCostMoney,
            total_cost: transactionalTotalCostMoney,
            supplier_id: supplierId,
            approved_by_id: approvedById,
            payload: transactionalPayload as Prisma.InputJsonValue,
          },
        });

        // Event only inside TX — projections run after commit.
        // Holding FEFO / multi-row projection work in an interactive TX
        // exceeds Prisma's timeout on remote Postgres (Render + Supabase).
        return created;
      },
      {
        maxWait: 20_000,
        timeout: 30_000,
      },
      );

      // After durable event: apply read models (can be slower; rebuild-safe)
      try {
        await this.projectionEngine.updateProjections(event as any);
      } catch (projErr: unknown) {
        const message =
          projErr instanceof Error ? projErr.message : String(projErr);
        this.logger.error(
          `Projection failed after event ${event.id} (${data.event_type}): ${message}`,
          projErr instanceof Error ? projErr.stack : undefined,
        );
        // Event is committed — do not fail the write; projections can rebuild
      }
    } catch (err: unknown) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const raced = await withTenantDatabaseScope(this.prisma, tenantScope, (tx) => tx.event.findUnique({
          where: { idempotency_key: scopedIdempotencyKey },
        }));
        if (
          raced &&
          payloadsEqual(raced.payload, payload)
        ) {
          return raced;
        }
        throw new ConflictException(
          'Idempotency key already used with different payload',
        );
      }
      throw err;
    }

    this.logger.log(`Event stored: ${data.event_type} (${event.id})`);
    return event;
  }

  private async ensureItemExistsTx(
    tx: TxClient,
    businessItemId: string,
    payload: Record<string, unknown>,
  ) {
    const sku = normalizeSku(businessItemId);
    if (!sku) return null;

    const existing = await tx.item.findUnique({
      where: { item_id: sku },
      select: { id: true },
    });
    if (existing) return existing;

    const name = asString(payload.item_name, sku);
    const unitSource =
      typeof payload.units === 'string'
        ? payload.units
        : typeof payload.unit === 'string'
          ? payload.unit
          : undefined;
    const unit = asString(unitSource, 'pcs');
    const category =
      typeof payload.category === 'string' ? payload.category : null;

    const created = await tx.item.create({
      data: {
        item_id: sku,
        name,
        unit,
        category,
      },
    });

    this.logger.debug(`Auto-created Item: ${sku}`);
    return created;
  }

  private resolveQuantity(data: {
    quantity?: number;
    payload: Record<string, unknown>;
  }): number | null {
    if (typeof data.quantity === 'number') return data.quantity;

    const p = data.payload;
    const candidates = [
      p.quantity,
      p.quantity_approved,
      p.actual_quantity_produced,
      p.quantity_wasted,
      p.issued_qty,
      p.approved_qty,
      p.adjustment_quantity,
    ];

    for (const c of candidates) {
      if (typeof c === 'number' && !Number.isNaN(c)) return c;
    }
    return null;
  }

  async getEventsForItem(itemId: string, opts?: { take?: number }) {
    const sku = normalizeSku(itemId);
    const take = Math.min(Math.max(opts?.take ?? 200, 1), 1000);
    const scope = TenantScopeContext.get();
    if (!scope) throw new BadRequestException('Trusted tenant scope is required to read events');
    return withTenantDatabaseScope(this.prisma, scope, (tx) => tx.event.findMany({
      where: { shop_id: scope.shopId, OR: [{ item_id: sku }, { payload: { path: ['item_id'], equals: sku } }] },
      orderBy: { created_at: 'asc' }, take,
    }));
  }

  async getLatestEventForItem(itemId: string) {
    const sku = normalizeSku(itemId);
    const scope = TenantScopeContext.get();
    if (!scope) throw new BadRequestException('Trusted tenant scope is required to read events');
    return withTenantDatabaseScope(this.prisma, scope, (tx) => tx.event.findFirst({
      where: { shop_id: scope.shopId, OR: [{ item_id: sku }, { payload: { path: ['item_id'], equals: sku } }] },
      orderBy: { created_at: 'desc' },
    }));
  }

  async getAllEvents(params?: {
    take?: number;
    skip?: number;
    shopId?: string;
    eventTypes?: string[];
  }) {
    const take = Math.min(Math.max(params?.take ?? 200, 1), 1000);
    const scope = TenantScopeContext.get();
    if (!scope) throw new BadRequestException('Trusted tenant scope is required to read events');
    if (params?.shopId && params.shopId !== scope.shopId) throw new BadRequestException('Event query shop does not match trusted tenant scope');
    return withTenantDatabaseScope(this.prisma, scope, (tx) => tx.event.findMany({
      where: { shop_id: scope.shopId, ...(params?.eventTypes?.length ? { event_type: { in: params.eventTypes } } : {}) },
      orderBy: { created_at: 'asc' }, take, skip: params?.skip ?? 0,
    }));
  }
}
