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
import { PrismaService } from '../../prisma/prisma.service';
import { ProjectionEngineService } from './projection-engine.service';
import { normalizeSku } from '../common/utils/sku.util';
import { toMoneyNumber } from '../common/utils/money.util';
import { setTenantDatabaseScope, withTenantDatabaseScope, type TenantDatabaseScope } from '../common/database/tenant-transaction';
import { TenantScopeContext } from '../common/database/tenant-scope-context';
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
    /** Optional related waste event persisted atomically with the parent stock event. */
    related_waste_event?: { idempotencyKey: string; quantity: number; unitCost: number; totalValue: number; wasteReason: string; payload: Record<string, unknown> };
    /** Additional domain events that must commit atomically with the parent event. */
    related_events?: Array<{
      event_type: string;
      idempotency_key: string;
      payload: Record<string, unknown>;
      item_id?: string;
      quantity?: number;
      unit_cost?: number;
      total_cost?: number;
      batch_number?: string;
      waste_reason?: string;
    }>;
    /** Update an existing source event in the same transaction as the decision event. */
    source_event_update?: {
      eventId: string;
      shopId: string;
      approvedById: string;
      payload: Record<string, unknown>;
    };
    /** Trusted request/worker scope; never populate from the event payload. */
    tenant_scope?: TenantDatabaseScope;
  }) {
    const requestedShopId = asString(data.payload?.shop_id ?? data.payload?.shopId, '').trim();
    if (!requestedShopId) {
      throw new BadRequestException('shop_id is required for every tenant-scoped event');
    }
    if (!data.idempotency_key?.trim()) {
      throw new BadRequestException('idempotency_key is required for every event write');
    }
    const tenantScope = data.tenant_scope ?? TenantScopeContext.get();
    if (!tenantScope) throw new ForbiddenException('Trusted tenant scope is required for event writes');
    if (tenantScope.shopId !== requestedShopId) {
      throw new ForbiddenException('Event shop does not match the trusted request tenant scope');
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
    const scopedIdempotencyKey = `${shopId}:${data.idempotency_key}`;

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
    const relatedEvents: unknown[] = [];
    try {
      // Atomic: ensure master Item + insert Event (idempotency unique enforces races)
      event = await this.prisma.$transaction(async (tx: TxClient) => {
        if (tenantScope) await setTenantDatabaseScope(tx, tenantScope);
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

        // Finished goods are physical lots, not just aggregate projections. Lock the
        // selected lot before applying any adjustment so concurrent decrements cannot
        // oversell it. The event and lot mutation share this database transaction.
        const isFinishedGoodsReceipt = data.event_type === 'finished_good_added';
        const isFinishedGoodsAdjustment = data.event_type === 'finished_good_adjusted';
        const adjustmentQuantity = Number(payload.adjustment_quantity ?? quantity ?? 0);
        const finishedGoodBatchNumber = asString(data.batch_number ?? payload.batch_number, '').trim();
        let finishedGoodBatchId: string | null = null;
        if ((isFinishedGoodsReceipt || isFinishedGoodsAdjustment) && businessItemId) {
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${shopId}), hashtext(${businessItemId}))`;
        }
        if (isFinishedGoodsAdjustment) {
          if (!businessItemId || !finishedGoodBatchNumber || !Number.isFinite(adjustmentQuantity) || adjustmentQuantity === 0) {
            throw new BadRequestException('Finished-goods adjustment requires item, batch number, and non-zero quantity');
          }
          const lockedLots = await tx.$queryRaw<Array<{ id: string; qty_remaining: number }>>`
            SELECT id, qty_remaining FROM "FinishedGoodBatch"
            WHERE shop_id = ${shopId} AND item_id = ${businessItemId} AND batch_number = ${finishedGoodBatchNumber}
            FOR UPDATE`;
          if (lockedLots.length !== 1) {
            throw new ConflictException('Finished-goods batch does not exist in this shop');
          }
          finishedGoodBatchId = lockedLots[0].id;
          const available = Number(lockedLots[0].qty_remaining);
          if (adjustmentQuantity < 0 && available + 1e-9 < Math.abs(adjustmentQuantity)) {
            throw new ConflictException(`Insufficient finished-goods batch quantity; available ${available}`);
          }
          const changed = await tx.finishedGoodBatch.updateMany({
            where: { id: lockedLots[0].id, shop_id: shopId, item_id: businessItemId, qty_remaining: { gte: adjustmentQuantity < 0 ? Math.abs(adjustmentQuantity) : 0 } },
            data: { qty_remaining: { increment: adjustmentQuantity } },
          });
          if (changed.count !== 1) throw new ConflictException('Finished-goods batch quantity changed; retry the adjustment');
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

        if (data.event_type === 'finished_good_added') {
          if (!businessItemId || !finishedGoodBatchNumber || !Number.isFinite(Number(quantity)) || Number(quantity) <= 0) {
            throw new BadRequestException('Finished-goods receipt requires item, batch number, and positive quantity');
          }
          const receivedQty = Number(quantity);
          const cost = Number(unitCost ?? 0);
          const expiry = data.expiry_date ?? null;
          const existingLot = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM "FinishedGoodBatch"
            WHERE shop_id = ${shopId} AND item_id = ${businessItemId} AND batch_number = ${finishedGoodBatchNumber}
            FOR UPDATE`;
          if (existingLot.length > 0) {
            const updatedLot = await tx.finishedGoodBatch.update({
              where: { id: existingLot[0].id },
              data: { qty_received: { increment: receivedQty }, qty_remaining: { increment: receivedQty }, unit_cost: cost, expiry_date: expiry },
              select: { id: true },
            });
            finishedGoodBatchId = updatedLot.id;
          } else {
            const newLot = await tx.finishedGoodBatch.create({
              data: { shop_id: shopId, item_id: businessItemId, batch_number: finishedGoodBatchNumber, qty_received: receivedQty, qty_remaining: receivedQty, unit_cost: cost, expiry_date: expiry, source_event_id: created.id },
              select: { id: true },
            });
            finishedGoodBatchId = newLot.id;
          }
          await tx.finishedGoodMovement.create({
            data: {
              shop_id: shopId, batch_id: finishedGoodBatchId, item_id: businessItemId,
              movement_type: 'RECEIPT', quantity: receivedQty, unit_cost: cost,
              reference_type: 'finished_good_added', reference_id: created.id,
              user_id: actorUserId, idempotency_key: `fg-movement:${scopedIdempotencyKey}`,
            },
          });
        }

        if (isFinishedGoodsAdjustment) {
          if (!finishedGoodBatchId || !businessItemId) throw new ConflictException('Finished-goods batch resolution failed');
          const reason = asString(payload.reason, '').toLowerCase();
          const isWasteMovement = adjustmentQuantity < 0 && ['damage', 'spoilage', 'expired', 'theft', 'shrinkage', 'quality_reject'].includes(reason);
          await tx.finishedGoodMovement.create({
            data: {
              shop_id: shopId, batch_id: finishedGoodBatchId, item_id: businessItemId,
              movement_type: isWasteMovement ? 'WASTE' : 'ADJUSTMENT',
              quantity: adjustmentQuantity, unit_cost: unitCostMoney ?? 0,
              reference_type: 'finished_good_adjusted', reference_id: created.id,
              user_id: actorUserId, idempotency_key: `fg-movement:${scopedIdempotencyKey}`,
            },
          });
        }

        // If an SKU is represented by physical finished-goods lots, POS sales
        // must consume those lots atomically (FEFO) rather than only decrementing
        // the aggregate projection. Items without finished-good lots continue
        // through their existing inventory/recipe deduction path.
        if (data.event_type === 'pos_sale' && Array.isArray(payload.stock_deductions)) {
          const deductions = new Map<string, number>();
          for (const raw of payload.stock_deductions as unknown[]) {
            if (!raw || typeof raw !== 'object') continue;
            const row = raw as Record<string, unknown>;
            const itemId = asString(row.item_id, '').trim();
            const qty = Number(row.quantity ?? 0);
            if (!itemId || !Number.isFinite(qty) || qty <= 0) continue;
            deductions.set(itemId, (deductions.get(itemId) ?? 0) + qty);
          }
          for (const itemId of [...deductions.keys()].sort()) {
            const requiredQty = deductions.get(itemId)!;
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${shopId}), hashtext(${itemId}))`;
            const lots = await tx.$queryRaw<Array<{ id: string; batch_number: string; qty_remaining: number; unit_cost: Prisma.Decimal }>>`
              SELECT id, batch_number, qty_remaining, unit_cost
              FROM "FinishedGoodBatch"
              WHERE shop_id = ${shopId} AND item_id = ${itemId}
              ORDER BY expiry_date ASC NULLS LAST, created_at ASC, id ASC
              FOR UPDATE`;
            if (lots.length === 0) continue;
            const available = lots.reduce((sum, lot) => sum + Math.max(0, Number(lot.qty_remaining)), 0);
            if (available + 1e-9 < requiredQty) {
              throw new ConflictException(`Insufficient finished-goods batch stock for ${itemId}; available ${available}`);
            }
            let remaining = requiredQty;
            for (const lot of lots) {
              if (remaining <= 1e-9) break;
              const availableLot = Math.max(0, Number(lot.qty_remaining));
              if (availableLot <= 0) continue;
              const consumed = Math.min(availableLot, remaining);
              const changed = await tx.finishedGoodBatch.updateMany({
                where: { id: lot.id, shop_id: shopId, item_id: itemId, qty_remaining: { gte: consumed } },
                data: { qty_remaining: { decrement: consumed } },
              });
              if (changed.count !== 1) throw new ConflictException('Finished-goods batch changed during POS sale; retry');
              await tx.finishedGoodMovement.create({
                data: {
                  shop_id: shopId, batch_id: lot.id, item_id: itemId,
                  movement_type: 'SALE', quantity: -consumed, unit_cost: lot.unit_cost,
                  reference_type: 'pos_sale', reference_id: created.id,
                  user_id: actorUserId,
                  idempotency_key: `fg-sale:${scopedIdempotencyKey}:${lot.id}`,
                },
              });
              remaining -= consumed;
            }
            if (remaining > 1e-9) throw new ConflictException('Finished-goods batch allocation was incomplete');
          }
        }

        if (data.related_waste_event) {
          const related = data.related_waste_event;
          const relatedKey = `${shopId}:${related.idempotencyKey}`;
          const alreadyRelated = await tx.event.findUnique({ where: { idempotency_key: relatedKey } });
          if (alreadyRelated) {
            throw new ConflictException('Related waste event exists without a new parent event');
          }
          const createdWaste = await tx.event.create({
            data: {
              event_type: 'waste_recorded',
              shop_id: shopId,
              actor_user_id: actorUserId,
              idempotency_key: relatedKey,
              item_id: businessItemId,
              quantity: related.quantity,
              unit_cost: toMoneyNumber(related.unitCost),
              total_cost: toMoneyNumber(related.totalValue),
              waste_reason: related.wasteReason,
              payload: { ...related.payload, shop_id: shopId } as Prisma.InputJsonValue,
            },
          });
          relatedEvents.push(createdWaste);
        }

        for (const related of data.related_events ?? []) {
          if (!related.event_type?.trim() || !related.idempotency_key?.trim()) {
            throw new BadRequestException('Related events require event_type and idempotency_key');
          }
          const relatedShop = asString(related.payload?.shop_id ?? related.payload?.shopId, '').trim();
          if (relatedShop !== shopId) throw new BadRequestException('Related event shop must match the parent event shop');
          const relatedKey = `${shopId}:${related.idempotency_key}`;
          const alreadyRelated = await tx.event.findUnique({ where: { idempotency_key: relatedKey } });
          if (alreadyRelated) throw new ConflictException('Related event exists without a new parent event');
          const relatedItem = related.item_id ? normalizeSku(related.item_id) : businessItemId;
          if (relatedItem) await this.ensureItemExistsTx(tx, relatedItem, related.payload);
          const relatedCreated = await tx.event.create({
            data: {
              event_type: related.event_type,
              shop_id: shopId,
              actor_user_id: actorUserId,
              idempotency_key: relatedKey,
              item_id: relatedItem,
              quantity: related.quantity ?? null,
              unit_cost: related.unit_cost == null ? null : toMoneyNumber(related.unit_cost),
              total_cost: related.total_cost == null ? null : toMoneyNumber(related.total_cost),
              batch_number: related.batch_number,
              waste_reason: related.waste_reason,
              payload: { ...related.payload, shop_id: shopId } as Prisma.InputJsonValue,
            },
          });
          relatedEvents.push(relatedCreated);
        }

        if (data.source_event_update) {
          const update = data.source_event_update;
          if (update.shopId !== shopId || !update.eventId || !update.approvedById) {
            throw new BadRequestException('Source event update must match the trusted shop scope');
          }
          const approvedById = asUuid(update.approvedById);
          if (!approvedById) throw new BadRequestException('A valid approver identity is required');
          const changed = await tx.event.updateMany({
            where: { id: update.eventId, shop_id: shopId, approved_by_id: null },
            data: {
              approved_by_id: approvedById,
              payload: update.payload as Prisma.InputJsonValue,
            },
          });
          if (changed.count !== 1) {
            throw new ConflictException('Source event was already decided or is outside this shop');
          }
        }

        // Parent, related domain events, and source-event decision commit together.
        return created;
      },
      {
        maxWait: 20_000,
        timeout: 30_000,
      },
      );

      // After durable event: apply read models (can be slower; rebuild-safe)
      try {
        await withTenantDatabaseScope(this.prisma, tenantScope, async (tx) => {
          await this.projectionEngine.updateProjections(event as any, tx);
          for (const related of relatedEvents) await this.projectionEngine.updateProjections(related as any, tx);
        });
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
        const raced = await withTenantDatabaseScope(this.prisma, tenantScope, (tx) =>
          tx.event.findUnique({ where: { idempotency_key: scopedIdempotencyKey } }),
        );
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
    return this.prisma.event.findMany({
      where: {
        OR: [{ item_id: sku }, { payload: { path: ['item_id'], equals: sku } }],
      },
      orderBy: { created_at: 'asc' },
      take,
    });
  }

  async getLatestEventForItem(itemId: string) {
    const sku = normalizeSku(itemId);
    return this.prisma.event.findFirst({
      where: {
        OR: [{ item_id: sku }, { payload: { path: ['item_id'], equals: sku } }],
      },
      orderBy: { created_at: 'desc' },
    });
  }

  async getAllEvents(params?: {
    take?: number;
    skip?: number;
    shopId?: string;
    eventTypes?: string[];
  }) {
    const take = Math.min(Math.max(params?.take ?? 200, 1), 1000);
    return this.prisma.event.findMany({
      where: {
        ...(params?.shopId ? { shop_id: params.shopId } : {}),
        ...(params?.eventTypes?.length
          ? { event_type: { in: params.eventTypes } }
          : {}),
      },
      orderBy: { created_at: 'asc' },
      take,
      skip: params?.skip ?? 0,
    });
  }
}
