// apps/api/src/core/fefo-stock.service.ts
import {
  BadRequestException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Prisma } from '@prisma/client';
import { TenantScopeContext } from '../common/database/tenant-scope-context';
import { withTenantDatabaseScope, type TenantDatabaseScope } from '../common/database/tenant-transaction';
import { PrismaService } from '../../prisma/prisma.service';

export type ConsumedBatchSlice = {
  batchId: string;
  batchNumber: string;
  quantity: number;
  unitCost: number;
  expiryDate: Date | null;
};

export type ConsumeStockResult = {
  itemId: string;
  shopId: string;
  quantity: number;
  /** Always WAC-based unit cost for valuation */
  unitCostWac: number;
  value: number;
  slices: ConsumedBatchSlice[];
};

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value && typeof value === 'object' && 'toNumber' in value) {
    try {
      const n = (value as { toNumber: () => number }).toNumber();
      return Number.isFinite(n) ? n : fallback;
    } catch {
      return fallback;
    }
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

function roundMoney(n: number, decimals = 6): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

/**
 * FEFO moves quantity; WAC prices quantity.
 * Never cost a consumption at the picked lot's unit_cost.
 */
@Injectable()
export class FefoStockService {
  private readonly logger = new Logger(FefoStockService.name);
  private readonly txContext = new AsyncLocalStorage<{ tx: Prisma.TransactionClient; scope: TenantDatabaseScope }>();
  private get db(): Prisma.TransactionClient | PrismaService { return this.txContext.getStore()?.tx ?? this.prisma; }

  constructor(private readonly prisma: PrismaService) {}

  async runInTenantTransaction<T>(scope: TenantDatabaseScope, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    if (!scope?.shopId || !scope.tenantId || !scope.userId) throw new BadRequestException('Complete trusted tenant scope is required for stock projection');
    const current = this.txContext.getStore();
    if (current) {
      if (current.scope.tenantId !== scope.tenantId || current.scope.shopId !== scope.shopId || current.scope.userId !== scope.userId) throw new BadRequestException('Nested FEFO transaction scope mismatch');
      return work(current.tx);
    }
    return withTenantDatabaseScope(this.prisma, scope, (tx) => this.txContext.run({ tx, scope }, () => work(tx)));
  }

  private async withScope<T>(shopId: string, work: () => Promise<T>): Promise<T> {
    const scope = TenantScopeContext.get();
    if (!scope || scope.shopId !== shopId) throw new BadRequestException('Trusted tenant scope is required and must match FEFO shop');
    const current = this.txContext.getStore();
    if (current) {
      if (current.scope.tenantId !== scope.tenantId || current.scope.shopId !== scope.shopId || current.scope.userId !== scope.userId) throw new BadRequestException('Nested FEFO tenant scope mismatch');
      return work();
    }
    return withTenantDatabaseScope(this.prisma, scope, (tx) => this.txContext.run({ tx, scope }, work));
  }

  private requireShopId(value: string | undefined): string {
    const shopId = value?.trim();
    if (!shopId) throw new BadRequestException('shopId is required for FEFO stock operations');
    return shopId;
  }

  /**
   * WAC after receiving qty at unitCost onto existing on-hand.
   * new_WAC = (qty_on_hand × old_WAC + qty_received × batch_unit_cost)
   *         / (qty_on_hand + qty_received)
   */
  computeNewWac(
    qtyOnHand: number,
    oldWac: number,
    qtyReceived: number,
    batchUnitCost: number,
  ): number {
    const onHand = Math.max(0, qtyOnHand);
    const received = Math.max(0, qtyReceived);
    if (onHand + received <= 0) return 0;
    const old = Math.max(0, oldWac);
    const batch = Math.max(0, batchUnitCost);
    return roundMoney((onHand * old + received * batch) / (onHand + received));
  }

  async getWac(shopId: string, itemId: string): Promise<number> {
    const selectedShop = this.requireShopId(shopId);
    return this.withScope(selectedShop, async () => {
      const row = await this.db.inventoryProjection.findUnique({ where: { shop_id_item_id: { shop_id: selectedShop, item_id: itemId } } });
      if (!row) return 0;
      let wac = asNumber(row.avg_unit_cost, 0);
      const stock = asNumber(row.available_stock, 0);
      const value = asNumber(row.total_value, 0);
      if (wac <= 0 && stock > 0 && value > 0) wac = roundMoney(value / stock);
      return wac;
    });
  }

  /**
   * Create a physical lot from GRN / stock increase and update projection WAC + roll-ups.
   * Caller still owns inventoryProjection qty/value upsert; this owns the batch row + WAC fields.
   */
  async recordReceiveBatch(opts: {
    shopId: string;
    itemId: string;
    batchNumber: string;
    quantity: number;
    unitCost: number;
    expiryDate?: Date | null;
    supplierId?: string | null;
    eventId?: string | null;
    /** Stock qty BEFORE this receive (for WAC formula) */
    qtyOnHandBefore: number;
    /** WAC BEFORE this receive */
    oldWac: number;
    movementType?: string;
  }): Promise<{ newWac: number; batchId: string }> {
    const shopId = this.requireShopId(opts.shopId);
    return this.withScope(shopId, async () => {
    const qty = Math.max(0, opts.quantity);
    const unitCost = Math.max(0, opts.unitCost);
    if (qty <= 0) {
      return { newWac: opts.oldWac, batchId: '' };
    }

    const newWac = this.computeNewWac(
      opts.qtyOnHandBefore,
      opts.oldWac,
      qty,
      unitCost,
    );

    const batch = await (async (tx: Prisma.TransactionClient | PrismaService) => {
      const created = await tx.inventoryBatch.create({
        data: {
          shop_id: shopId,
          item_id: opts.itemId,
          batch_number: opts.batchNumber || `AUTO-${Date.now()}`,
          qty_received: qty,
          qty_remaining: qty,
          unit_cost: new Prisma.Decimal(unitCost),
          expiry_date: opts.expiryDate ?? null,
          supplier_id: opts.supplierId ?? null,
          event_id: opts.eventId ?? null,
          received_at: new Date(),
        },
      });
      await tx.inventoryMovement.create({
        data: {
          shop_id: shopId,
          batch_id: created.id,
          item_id: opts.itemId,
          movement_type: opts.movementType ?? 'RECEIPT',
          quantity: qty,
          unit_cost: new Prisma.Decimal(unitCost),
          reference_type: 'receipt',
          reference_id: opts.eventId ?? created.id,
          idempotency_key: opts.eventId ? `receipt:${opts.eventId}:${opts.itemId}` : `receipt:${created.id}`,
        },
      });
      return created;
    })(this.db);

    await this.db.inventoryProjection.updateMany({
      where: {
        shop_id: shopId,
        item_id: opts.itemId,
      },
      data: {
        avg_unit_cost: new Prisma.Decimal(newWac),
        last_receipt_unit_cost: new Prisma.Decimal(unitCost),
        ...(opts.expiryDate
          ? { next_expiry_date: opts.expiryDate }
          : {}),
      },
    });

    // Refresh nearest expiry across open lots
    await this.refreshNearestExpiry(shopId, opts.itemId);

    this.logger.debug(
      `Receive batch ${batch.batch_number} item=${opts.itemId} qty=${qty} unitCost=${unitCost} newWac=${newWac}`,
    );

    return { newWac, batchId: batch.id };
    });
  }

  /**
   * Transfer a physical lot between two branches in the same tenant.
   * Both signed ledger rows and both stock projections commit atomically.
   * A stable transferId makes retries return the already-created destination lot.
   */
  async transferBatch(opts: {
    sourceShopId: string;
    destinationShopId: string;
    batchId: string;
    quantity: number;
    transferId: string;
    userId?: string | null;
  }): Promise<{ destinationBatchId: string; quantity: number; replayed: boolean }> {
    const sourceShop = this.requireShopId(opts.sourceShopId);
    const destinationShop = this.requireShopId(opts.destinationShopId);
    const transferId = opts.transferId?.trim();
    const quantity = Number(opts.quantity);
    if (!transferId || transferId.length > 100) throw new BadRequestException('A stable transferId is required');
    if (sourceShop === destinationShop) throw new BadRequestException('Source and destination shops must differ');
    if (!Number.isFinite(quantity) || quantity <= 0) throw new BadRequestException('Transfer quantity must be positive');

    return this.withScope(sourceShop, async () => {
      const scope = TenantScopeContext.get();
      if (!scope) throw new BadRequestException('Trusted tenant scope is required for stock transfer');
      const destination = await this.db.shop.findFirst({
        where: {
          legacy_shop_id: destinationShop,
          tenant_id: scope.tenantId,
          is_active: true,
          membershipShops: { some: { membership_id: scope.membershipId } },
        },
        select: { id: true, legacy_shop_id: true },
      });
      if (!destination) throw new BadRequestException('Destination shop is not active or is not assigned to this membership');

      const transferRef = `${sourceShop}:${transferId}`;
      const sourceKey = `transfer-out:${transferRef}`;
      const prior = await this.db.inventoryMovement.findUnique({ where: { idempotency_key: sourceKey } });
      if (prior) {
        await this.db.$queryRaw(Prisma.sql`
          SELECT set_config('app.shop_id', ${destination.legacy_shop_id}, true),
                 set_config('app.internal_shop_id', ${destination.id}, true)
        `);
        const destinationMovement = await this.db.inventoryMovement.findFirst({
          where: { reference_type: 'transfer_in', reference_id: transferRef },
          select: { batch_id: true },
        });
        if (!destinationMovement) throw new BadRequestException('Transfer ledger is incomplete; manual reconciliation is required');
        return { destinationBatchId: destinationMovement.batch_id, quantity: Math.abs(prior.quantity), replayed: true };
      }

      const batches = await this.db.$queryRaw<Array<{
        id: string; item_id: string; batch_number: string; qty_received: number;
        qty_remaining: number; unit_cost: Prisma.Decimal; expiry_date: Date | null;
      }>>`SELECT id, item_id, batch_number, qty_received, qty_remaining, unit_cost, expiry_date
          FROM "InventoryBatch" WHERE id = ${opts.batchId} AND shop_id = ${sourceShop}
          FOR UPDATE`;
      const source = batches[0];
      if (!source) throw new BadRequestException('Source batch not found in the selected shop');
      if (Number(source.qty_remaining) + 1e-9 < quantity) throw new BadRequestException('Transfer exceeds available batch quantity');
      const unitCost = asNumber(source.unit_cost, 0);
      const sourceProjectionBefore = await this.db.inventoryProjection.findUnique({
        where: { shop_id_item_id: { shop_id: sourceShop, item_id: source.item_id } },
      });
      const sourceStockBefore = asNumber(sourceProjectionBefore?.available_stock, 0);
      let sourceWac = asNumber(sourceProjectionBefore?.avg_unit_cost, 0);
      if (sourceWac <= 0 && sourceStockBefore > 0) {
        sourceWac = asNumber(sourceProjectionBefore?.total_value, 0) / sourceStockBefore;
      }
      if (sourceWac <= 0) sourceWac = unitCost;
      // Physical lot cost follows the batch; financial projection value follows WAC.
      const value = roundMoney(quantity * sourceWac, 4);

      await this.db.inventoryBatch.update({ where: { id: source.id }, data: { qty_remaining: { decrement: quantity } } });
      await this.db.inventoryMovement.create({ data: {
        shop_id: sourceShop, batch_id: source.id, item_id: source.item_id,
        movement_type: 'TRANSFER_OUT', quantity: -quantity, unit_cost: new Prisma.Decimal(unitCost),
        reference_type: 'transfer_out', reference_id: transferRef, user_id: opts.userId ?? null,
        idempotency_key: sourceKey,
      } });
      const sourceProjection = await this.db.inventoryProjection.updateMany({
        where: { shop_id: sourceShop, item_id: source.item_id, available_stock: { gte: quantity }, total_value: { gte: new Prisma.Decimal(value) } },
        data: { available_stock: { decrement: quantity }, total_value: { decrement: value } },
      });
      if (sourceProjection.count !== 1) throw new BadRequestException('Source stock projection is inconsistent with the physical batch ledger');
      const sourceNearest = await this.db.inventoryBatch.findFirst({
        where: { shop_id: sourceShop, item_id: source.item_id, qty_remaining: { gt: 0 }, expiry_date: { not: null } },
        orderBy: { expiry_date: 'asc' }, select: { expiry_date: true },
      });
      await this.db.inventoryProjection.updateMany({
        where: { shop_id: sourceShop, item_id: source.item_id },
        data: { next_expiry_date: sourceNearest?.expiry_date ?? null },
      });

      // Switch the transaction-local shop claim only after validating the target
      // against the same tenant and membership. Both sides remain one transaction.
      await this.db.$queryRaw(Prisma.sql`
        SELECT set_config('app.shop_id', ${destination.legacy_shop_id}, true),
               set_config('app.internal_shop_id', ${destination.id}, true)
      `);
      await this.db.$queryRaw(Prisma.sql`
        SELECT pg_advisory_xact_lock(hashtextextended(${`inventory:${destinationShop}:${source.item_id}`}, 0))
      `);
      const destinationProjection = await this.db.inventoryProjection.findUnique({
        where: { shop_id_item_id: { shop_id: destinationShop, item_id: source.item_id } },
      });
      const destinationQty = asNumber(destinationProjection?.available_stock, 0);
      let destinationWac = asNumber(destinationProjection?.avg_unit_cost, 0);
      if (destinationWac <= 0 && destinationQty > 0) {
        destinationWac = asNumber(destinationProjection?.total_value, 0) / destinationQty;
      }
      const nextWac = this.computeNewWac(destinationQty, destinationWac, quantity, sourceWac);
      const destinationBatch = await this.db.inventoryBatch.create({ data: {
        shop_id: destinationShop, item_id: source.item_id,
        batch_number: `${source.batch_number}-TR-${transferId.slice(0, 10)}`,
        qty_received: quantity, qty_remaining: quantity, unit_cost: new Prisma.Decimal(unitCost),
        expiry_date: source.expiry_date, event_id: `transfer:${transferRef}`,
      } });
      await this.db.inventoryMovement.create({ data: {
        shop_id: destinationShop, batch_id: destinationBatch.id, item_id: source.item_id,
        movement_type: 'TRANSFER_IN', quantity, unit_cost: new Prisma.Decimal(unitCost),
        reference_type: 'transfer_in', reference_id: transferRef, user_id: opts.userId ?? null,
        idempotency_key: `transfer-in:${transferRef}`,
      } });
      await this.db.inventoryProjection.upsert({
        where: { shop_id_item_id: { shop_id: destinationShop, item_id: source.item_id } },
        create: {
          shop_id: destinationShop, item_id: source.item_id, available_stock: quantity,
          total_value: new Prisma.Decimal(value), avg_unit_cost: new Prisma.Decimal(sourceWac),
          next_expiry_date: source.expiry_date,
        },
        update: {
          available_stock: { increment: quantity }, total_value: { increment: value },
          avg_unit_cost: new Prisma.Decimal(nextWac),
          ...(source.expiry_date ? { next_expiry_date: source.expiry_date } : {}),
        },
      });
      const destinationNearest = await this.db.inventoryBatch.findFirst({
        where: { shop_id: destinationShop, item_id: source.item_id, qty_remaining: { gt: 0 }, expiry_date: { not: null } },
        orderBy: { expiry_date: 'asc' }, select: { expiry_date: true },
      });
      await this.db.inventoryProjection.updateMany({
        where: { shop_id: destinationShop, item_id: source.item_id },
        data: { next_expiry_date: destinationNearest?.expiry_date ?? null },
      });
      return { destinationBatchId: destinationBatch.id, quantity, replayed: false };
    });
  }

  /** Append a compensating movement; original ledger rows are never edited/deleted. */
  async reverseMovement(opts: {
    shopId: string;
    movementId: string;
    reversalId: string;
    userId?: string | null;
  }): Promise<{ reversalMovementId: string; replayed: boolean }> {
    const shopId = this.requireShopId(opts.shopId);
    const reversalId = opts.reversalId?.trim();
    if (!reversalId || reversalId.length > 100) throw new BadRequestException('A stable reversalId is required');
    return this.withScope(shopId, async () => {
      const reversalKey = `reversal:${shopId}:${reversalId}`;
      const prior = await this.db.inventoryMovement.findUnique({ where: { idempotency_key: reversalKey } });
      if (prior) {
        if (prior.reference_id !== opts.movementId) throw new BadRequestException('Reversal id was already used for a different movement');
        return { reversalMovementId: prior.id, replayed: true };
      }
      const originals = await this.db.$queryRaw<Array<{
        id: string; batch_id: string; item_id: string; quantity: number;
        unit_cost: Prisma.Decimal; movement_type: string;
      }>>`SELECT id, batch_id, item_id, quantity, unit_cost, movement_type
          FROM "InventoryMovement" WHERE id = ${opts.movementId} AND shop_id = ${shopId}
          FOR UPDATE`;
      const original = originals[0];
      if (!original) throw new BadRequestException('Original movement not found in the selected shop');
      if (original.movement_type === 'REVERSAL') throw new BadRequestException('A reversal cannot itself be reversed');
      if (Math.abs(Number(original.quantity)) <= 1e-9) throw new BadRequestException('A zero-quantity movement cannot be reversed');
      const priorReversal = await this.db.inventoryMovement.findFirst({
        where: { movement_type: 'REVERSAL', reference_type: 'reversal', reference_id: original.id },
        select: { id: true },
      });
      if (priorReversal) throw new BadRequestException('This movement already has a compensating reversal');
      if (original.movement_type === 'TRANSFER_OUT' || original.movement_type === 'TRANSFER_IN') {
        throw new BadRequestException('Transfer movements must be reversed as a paired transfer, not individually');
      }
      const batchRows = await this.db.$queryRaw<Array<{ id: string; qty_received: number; qty_remaining: number }>>`
        SELECT id, qty_received, qty_remaining FROM "InventoryBatch"
        WHERE id = ${original.batch_id} AND shop_id = ${shopId} FOR UPDATE`;
      const batch = batchRows[0];
      if (!batch) throw new BadRequestException('Original movement batch is unavailable');
      const reverseQuantity = -Number(original.quantity);
      const nextRemaining = Number(batch.qty_remaining) + reverseQuantity;
      if (nextRemaining < -1e-9 || nextRemaining > Number(batch.qty_received) + 1e-9) {
        throw new BadRequestException('Movement cannot be reversed because the physical batch has since been consumed or adjusted');
      }
      const unitCost = asNumber(original.unit_cost, 0);
      const projectionBefore = await this.db.inventoryProjection.findUnique({
        where: { shop_id_item_id: { shop_id: shopId, item_id: original.item_id } },
      });
      if (!projectionBefore) throw new BadRequestException('Stock projection is unavailable for movement reversal');
      const projectionQty = asNumber(projectionBefore.available_stock, 0);
      let valuationWac = asNumber(projectionBefore.avg_unit_cost, 0);
      if (valuationWac <= 0 && projectionQty > 0) valuationWac = asNumber(projectionBefore.total_value, 0) / projectionQty;
      if (valuationWac <= 0) valuationWac = unitCost;
      const value = roundMoney(reverseQuantity * valuationWac, 4);
      await this.db.inventoryBatch.update({ where: { id: batch.id }, data: { qty_remaining: Math.max(0, nextRemaining) } });
      const projection = await this.db.inventoryProjection.updateMany({
        where: {
          shop_id: shopId, item_id: original.item_id,
          ...(reverseQuantity < 0 ? { available_stock: { gte: Math.abs(reverseQuantity) }, total_value: { gte: new Prisma.Decimal(Math.abs(value)) } } : {}),
        },
        data: { available_stock: { increment: reverseQuantity }, total_value: { increment: value } },
      });
      if (projection.count !== 1) throw new BadRequestException('Stock projection cannot safely apply this reversal');
      const reversal = await this.db.inventoryMovement.create({ data: {
        shop_id: shopId, batch_id: batch.id, item_id: original.item_id,
        movement_type: 'REVERSAL', quantity: reverseQuantity,
        unit_cost: new Prisma.Decimal(unitCost), reference_type: 'reversal',
        reference_id: original.id, user_id: opts.userId ?? null,
        idempotency_key: reversalKey,
      } });
      await this.refreshNearestExpiry(shopId, original.item_id);
      return { reversalMovementId: reversal.id, replayed: false };
    });
  }

  async refreshNearestExpiry(shopId: string, itemId: string): Promise<void> {
    shopId = this.requireShopId(shopId);
    return this.withScope(shopId, async () => {
    const open = await this.db.inventoryBatch.findMany({
      where: {
        shop_id: shopId,
        item_id: itemId,
        qty_remaining: { gt: 0 },
        expiry_date: { not: null },
      },
      orderBy: { expiry_date: 'asc' },
      take: 1,
      select: { expiry_date: true },
    });
    const nearest = open[0]?.expiry_date ?? null;
    let days: number | null = null;
    if (nearest) {
      const ms = nearest.getTime() - Date.now();
      days = Math.ceil(ms / (24 * 60 * 60 * 1000));
    }
    await this.db.inventoryProjection.updateMany({
      where: { shop_id: shopId, item_id: itemId },
      data: { next_expiry_date: nearest, days_to_expiry_min: days },
    });
    });
  }

  /**
   * Drain open lots nearest-expiry-first. Does not update InventoryProjection
   * (caller / projection engine still owns aggregate qty); returns slices + WAC value.
   */
  async consumeStock(
    shopId: string,
    itemId: string,
    qtyNeeded: number,
    options?: { allowPartial?: boolean; referenceType?: string; referenceId?: string; userId?: string; movementType?: string },
  ): Promise<ConsumeStockResult> {
    const need = Math.max(0, qtyNeeded);
    const shop = this.requireShopId(shopId);
    if (!Number.isFinite(need) || need < 0) {
      throw new BadRequestException('Requested stock quantity must be valid');
    }
    return this.withScope(shop, async () => {
    if (need <= 0) {
      return {
        itemId,
        shopId: shop,
        quantity: 0,
        unitCostWac: await this.getWac(shop, itemId),
        value: 0,
        slices: [],
      };
    }

    // Preserve legacy opening-stock support, but do it before the locked allocation.
    await this.ensureOpenLots(shop, itemId);

    // Expiry dates are treated as shop-local calendar dates. A batch expiring today
    // remains usable until the next midnight in Africa/Nairobi.
    const todayStart = this.shopLocalDayStart(new Date());
    const allocation = await (async (tx: Prisma.TransactionClient | PrismaService) => {
      // Lock the eligible rows and read the post-lock quantities. PostgreSQL rechecks
      // the predicate after waiting for a concurrent updater, preventing stale drains.
      const batches = await tx.$queryRaw<Array<{
        id: string;
        batch_number: string;
        qty_remaining: number;
        unit_cost: Prisma.Decimal;
        expiry_date: Date | null;
        received_at: Date;
      }>>`SELECT id, batch_number, qty_remaining, unit_cost, expiry_date, received_at
          FROM "InventoryBatch"
          WHERE shop_id = ${shop} AND item_id = ${itemId}
            AND qty_remaining > 0
            AND (expiry_date IS NULL OR expiry_date >= ${todayStart})
          ORDER BY expiry_date ASC NULLS LAST, received_at ASC, id ASC
          FOR UPDATE`;

      const usable = batches.reduce(
        (sum, batch) => sum + Math.max(0, Number(batch.qty_remaining)),
        0,
      );
      if (usable + 1e-9 < need && !options?.allowPartial) {
        throw new BadRequestException(
          `Insufficient usable stock for ${itemId}: requested ${roundMoney(need, 4)}, available ${roundMoney(usable, 4)}`,
        );
      }

      let remaining = need;
      const slices: ConsumedBatchSlice[] = [];
      for (const batch of batches) {
        if (remaining <= 1e-9) break;
        const available = Math.max(0, Number(batch.qty_remaining));
        if (available <= 0) continue;
        const take = Math.min(available, remaining);
        const nextQty = Math.max(0, available - take);
        await tx.inventoryBatch.update({
          where: { id: batch.id },
          data: { qty_remaining: nextQty },
        });
        await tx.inventoryMovement.create({
          data: {
            shop_id: shop,
            batch_id: batch.id,
            item_id: itemId,
            movement_type: options?.movementType ?? (options?.referenceType === 'production_finished' ? 'PRODUCTION_INPUT' : 'CONSUMPTION'),
            quantity: -take,
            unit_cost: new Prisma.Decimal(asNumber(batch.unit_cost, 0)),
            reference_type: options?.referenceType ?? 'consumption',
            reference_id: options?.referenceId ?? null,
            user_id: options?.userId ?? null,
            idempotency_key: options?.referenceId ? `${options.referenceType ?? 'consumption'}:${options.referenceId}:${batch.id}:${slices.length}` : null,
          },
        });
        remaining = Math.max(0, remaining - take);
        slices.push({
          batchId: batch.id,
          batchNumber: batch.batch_number,
          quantity: take,
          unitCost: asNumber(batch.unit_cost, 0),
          expiryDate: batch.expiry_date,
        });
      }
      return { remaining, slices, consumed: need - remaining };
    })(this.db);

    const unitCostWac = await this.getWac(shop, itemId);
    const value = roundMoney(allocation.consumed * unitCostWac, 4);
    await this.refreshNearestExpiry(shop, itemId);

    this.logger.debug(
      `FEFO consume ${itemId} qty=${allocation.consumed} slices=${allocation.slices.length} wac=${unitCostWac}`,
    );

    return { itemId, shopId: shop, quantity: allocation.consumed, unitCostWac, value, slices: allocation.slices };
    });
  }

  /** Start of the current calendar day in the shop's Africa/Nairobi timezone. */
  private shopLocalDayStart(now: Date): Date {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Nairobi',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const part = (type: string) => parts.find((p) => p.type === type)?.value;
    const year = Number(part('year'));
    const month = Number(part('month'));
    const day = Number(part('day'));
    // Nairobi is UTC+03:00 and has no DST; midnight local is 21:00 UTC prior day.
    return new Date(Date.UTC(year, month - 1, day) - 3 * 60 * 60 * 1000);
  }

  /**
   * If projection has stock but no open lots, seed one synthetic lot so FEFO can run.
   */
  async ensureOpenLots(shopId: string, itemId: string): Promise<void> {
    shopId = this.requireShopId(shopId);
    return this.withScope(shopId, async () => {
    // Only seed truly legacy projection-only items. A depleted historical batch
    // means the item has already entered batch accounting and must never be reseeded.
    const batchCount = await this.db.inventoryBatch.count({
      where: { shop_id: shopId, item_id: itemId },
    });
    if (batchCount > 0) return;

    const proj = await this.db.inventoryProjection.findUnique({
      where: {
        shop_id_item_id: { shop_id: shopId, item_id: itemId },
      },
    });
    const stock = asNumber(proj?.available_stock, 0);
    if (stock <= 0) return;

    let unitCost = asNumber(proj?.avg_unit_cost, 0);
    if (unitCost <= 0 && stock > 0) {
      unitCost = asNumber(proj?.total_value, 0) / stock;
    }

    await (async (tx: Prisma.TransactionClient | PrismaService) => {
      const existing = await tx.inventoryBatch.count({ where: { shop_id: shopId, item_id: itemId } });
      if (existing > 0) return;
      const batch = await tx.inventoryBatch.create({
        data: {
          shop_id: shopId,
          item_id: itemId,
          batch_number: `SEED-${itemId.slice(0, 12)}`,
          qty_received: stock,
          qty_remaining: stock,
          unit_cost: new Prisma.Decimal(Math.max(0, unitCost)),
          expiry_date: proj?.next_expiry_date ?? null,
          received_at: proj?.last_received_at ?? new Date(),
        },
      });
      await tx.inventoryMovement.create({
        data: {
          shop_id: shopId,
          batch_id: batch.id,
          item_id: itemId,
          movement_type: 'OPENING_BALANCE',
          quantity: stock,
          unit_cost: new Prisma.Decimal(Math.max(0, unitCost)),
          reference_type: 'legacy_opening_stock',
          reference_id: `opening:${shopId}:${itemId}`,
          idempotency_key: `opening:${shopId}:${itemId}`,
        },
      });
    })(this.db);

    this.logger.log(
      `Seeded synthetic FEFO lot for ${itemId} qty=${stock} shop=${shopId}`,
    );
    });
  }

  /**
   * Shop-wide usable stock map: remaining > 0 and not past shop-local expiry.
   * Single source for Inventory list, menu maxPortions, POS-facing Nest paths.
   */
  async getUsableStockByItemMap(
    shopId: string,
  ): Promise<Map<string, { qty: number; value: number }>> {
    const shop = this.requireShopId(shopId);
    return this.withScope(shop, async () => {
    const todayStart = this.shopLocalDayStart(new Date());
    const batches = await this.db.inventoryBatch.findMany({
      where: {
        shop_id: shop,
        qty_remaining: { gt: 0 },
        OR: [{ expiry_date: null }, { expiry_date: { gte: todayStart } }],
      },
      select: { item_id: true, qty_remaining: true, unit_cost: true },
    });
    const map = new Map<string, { qty: number; value: number }>();
    for (const b of batches) {
      const q = Math.max(0, Number(b.qty_remaining));
      const c = Number(b.unit_cost ?? 0);
      const cur = map.get(b.item_id) ?? { qty: 0, value: 0 };
      cur.qty += q;
      cur.value += q * c;
      map.set(b.item_id, cur);
    }
    return map;
    });
  }
}
