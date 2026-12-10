import { toMoneyNumber } from '../../common/utils/money.util';
import { AsyncLocalStorage } from 'node:async_hooks';
import { ForbiddenException } from '@nestjs/common';
import { TenantScopeContext } from '../../common/database/tenant-scope-context';
import { withTenantDatabaseScope } from '../../common/database/tenant-transaction';
// apps/api/src/modules/inventory/inventory.service.ts
import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  InventoryGateway,
  type StockUpdatePayload,
  type LowStockAlertPayload,
} from './inventory.gateway';

/** Fallback only when the selected shop projection has no reorder threshold. */
const DEFAULT_REORDER_POINT = 0;
const DEFAULT_PAGE_SIZE = 20;

/** SKUs produced by kitchen — not shown on main Inventory page */
const FINISHED_CATEGORY_RE = /finished|production|fg\b/i;

export interface StockListOptions {
  shopId: string;
  page?: number;
  limit?: number;
  search?: string;
  category?: string;
  status?: string;
  lowStockOnly?: boolean;
  includeWrittenOff?: boolean;
  /** Include finished-goods SKUs (default false on main inventory) */
  includeFinished?: boolean;
}

export interface StockRow {
  id: string;
  item_id: string;
  name: string;
  unit: string;
  category: string;
  reorder_point: number;
  min_stock: number;
  available_stock: number;
  expired_stock: number;
  damaged_stock: number;
  total_value: number;
  /** Weighted average unit cost (WAC) from GRN stream */
  avg_unit_cost: number;
  last_receipt_unit_cost: number | null;
  days_to_expiry_min: number | null;
  last_received_at: Date | null;
  next_expiry_date: Date | null;
  shop_id: string;
  updated_at?: Date | string | null;
}

export interface PaginatedStock {
  items: StockRow[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface StockAlert {
  item_id: string;
  item_name: string;
  current_stock: number;
  threshold: number;
  shop_id: string;
  severity: 'low' | 'critical';
  total_value: number;
}

export interface InventorySummaryStats {
  shopId: string;
  totalItems: number;
  totalValue: number;
  lowStockCount: number;
  outOfStockCount: number;
  lowOrOutCount: number;
  expiredCount: number;
  nearExpiryCount: number;
  expiredValueAtRisk: number;
  expiringIn7DaysCount: number;
}

@Injectable()
export class InventoryService {
  private readonly logger = new Logger(InventoryService.name);
  private readonly tenantTx = new AsyncLocalStorage<Prisma.TransactionClient>();

  /** All shop-facing reads/writes in this service share one trusted transaction. */
  private get db(): Prisma.TransactionClient | PrismaService {
    return this.tenantTx.getStore() ?? this.prisma;
  }

  private withShopScope<T>(shopId: string, work: () => Promise<T>): Promise<T> {
    const scope = TenantScopeContext.get();
    if (!scope || scope.shopId !== shopId) {
      throw new ForbiddenException('Trusted tenant scope is required for inventory access');
    }
    return withTenantDatabaseScope(this.prisma, scope, (tx) => this.tenantTx.run(tx, work));
  }

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly inventoryGateway?: InventoryGateway,
  ) {}

  private requireShopId(value: string | undefined): string {
    const shopId = value?.trim();
    if (!shopId) throw new BadRequestException('Active shop context required');
    return shopId;
  }

  private isFinishedCategory(category: string | null | undefined): boolean {
    return FINISHED_CATEGORY_RE.test(String(category ?? ''));
  }

  async getSummary(shopId: string): Promise<InventorySummaryStats> {
    const selected = this.requireShopId(shopId);
    return this.withShopScope(selected, () => this.getSummaryInternal(selected));
  }

  private async getSummaryInternal(shopId: string): Promise<InventorySummaryStats> {
    shopId = this.requireShopId(shopId);
    const rows = await this.db.inventoryProjection.findMany({
      where: { shop_id: shopId },
      include: {
        item: {
          select: {
            name: true,
            unit: true,
            category: true,
          },
        },
      },
    });

    let totalValue = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;
    let expiredCount = 0;
    let nearExpiryCount = 0;
    let activeItems = 0;

    for (const row of rows) {
      const mapped = this.mapStockRow(row);
      if (this.isFinishedCategory(mapped.category)) continue;

      const writtenOffExpired = this.isWrittenOffExpired(mapped);
      if (!writtenOffExpired) {
        totalValue += mapped.total_value;
        activeItems += 1;
      }

      const available = mapped.available_stock;
      const reorder = mapped.reorder_point || DEFAULT_REORDER_POINT;
      const days = mapped.days_to_expiry_min;

      if (!writtenOffExpired) {
        if (available <= 0) outOfStockCount += 1;
        else if (available <= reorder) lowStockCount += 1;
      }

      if (this.isPastExpiry(mapped) && available > 0) expiredCount += 1;
      else if (days != null && days >= 0 && days <= 3 && available > 0) {
        nearExpiryCount += 1;
      }
    }

    const todayStart = this.shopLocalDayStart(new Date());
    const inSevenDays = new Date(todayStart.getTime() + 8 * 86400000);
    const expiredBatches = await this.db.inventoryBatch.findMany({
      where: { shop_id: shopId, qty_remaining: { gt: 0 }, expiry_date: { not: null, lt: todayStart } },
      select: { qty_remaining: true, unit_cost: true },
    });
    const expiringBatches = await this.db.inventoryBatch.findMany({
      where: { shop_id: shopId, qty_remaining: { gt: 0 }, expiry_date: { gte: todayStart, lt: inSevenDays } },
      select: { id: true },
    });
    expiredCount = expiredBatches.length;
    const expiredValueAtRisk = expiredBatches.reduce((sum, batch) => sum + Number(batch.qty_remaining) * Number(batch.unit_cost), 0);

    return {
      shopId,
      totalItems: activeItems,
      totalValue: Math.round(totalValue * 100) / 100,
      lowStockCount,
      outOfStockCount,
      lowOrOutCount: lowStockCount + outOfStockCount,
      expiredCount,
      nearExpiryCount,
      expiredValueAtRisk: Math.round(expiredValueAtRisk * 100) / 100,
      expiringIn7DaysCount: expiringBatches.length,
    };
  }

  async getAllStock(options: StockListOptions): Promise<PaginatedStock> {
    const selected = this.requireShopId(options.shopId);
    return this.withShopScope(selected, () => this.getAllStockInternal({ ...options, shopId: selected }));
  }

  private async getAllStockInternal(options: StockListOptions): Promise<PaginatedStock> {
    const {
      shopId,
      page = 1,
      limit = DEFAULT_PAGE_SIZE,
      search,
      category,
      status,
      lowStockOnly = false,
      includeWrittenOff = false,
      includeFinished = false,
    } = options;
    const selectedShopId = this.requireShopId(shopId);

    const take = Math.min(Math.max(limit || DEFAULT_PAGE_SIZE, 1), 200);
    const skip = (Math.max(page, 1) - 1) * take;

    const where: Prisma.InventoryProjectionWhereInput = {
      shop_id: selectedShopId,
    };

    if (search?.trim()) {
      where.OR = [
        { item_id: { contains: search.trim(), mode: 'insensitive' } },
        { item: { name: { contains: search.trim(), mode: 'insensitive' } } },
      ];
    }

    const categoryNorm = category?.trim().toLowerCase() ?? '';
    const askingFinished =
      includeFinished ||
      FINISHED_CATEGORY_RE.test(categoryNorm) ||
      categoryNorm === 'finished goods';

    if (categoryNorm && categoryNorm !== 'all') {
      if (categoryNorm === 'general') {
        where.item = {
          OR: [
            { category: { equals: 'General', mode: 'insensitive' } },
            { category: null },
            { category: '' },
          ],
        };
      } else {
        where.item = {
          category: { equals: category!.trim(), mode: 'insensitive' },
        };
      }
    }

    const statusNorm = (status ?? '')
      .trim()
      .toLowerCase()
      .replace(/_/g, '-')
      .replace(/\s+/g, '-');

    // low-stock is filtered in memory against per-item reorder_point (not a global 10)
    if (statusNorm === 'out-of-stock') {
      where.available_stock = { lte: 0 };
    }

    const isDefaultStatus = !statusNorm || statusNorm === 'all';
    const hideWrittenOffExpired =
      isDefaultStatus && !includeWrittenOff && !search?.trim();

    const needsInMemory =
      hideWrittenOffExpired ||
      !askingFinished ||
      (!!statusNorm &&
        statusNorm !== 'all' &&
        [
          'in-stock',
          'low-stock',
          'out-of-stock',
          'near-expiry',
          'expired',
        ].includes(statusNorm));

    const [rows, totalRaw] = await Promise.all([
      this.db.inventoryProjection.findMany({
        where,
        include: {
          item: {
            select: {
              name: true,
              unit: true,
              category: true,
            },
          },
        },
        orderBy: { updated_at: 'desc' },
        take: needsInMemory ? 500 : take,
        skip: needsInMemory ? 0 : skip,
      }),
      this.db.inventoryProjection.count({ where }),
    ]);

    let items = rows.map((s) => this.mapStockRow(s));

    // Brief R1/R2: Available + Value from usable batches (not stale projection after write-off).
    items = await this.enrichStockFromUsableBatches(selectedShopId, items);

    if (!askingFinished) {
      items = items.filter((row) => !this.isFinishedCategory(row.category));
    }

    if (hideWrittenOffExpired) {
      items = items.filter((row) => !this.isWrittenOffExpired(row));
    }

    if (needsInMemory && statusNorm && statusNorm !== 'all') {
      items = items.filter((row) => {
        const available = row.available_stock;
        const reorder = row.reorder_point || DEFAULT_REORDER_POINT;
        const days = row.days_to_expiry_min;
        switch (statusNorm) {
          case 'in-stock':
            return available > reorder && (days == null || days > 3);
          case 'low-stock':
            return available > 0 && available <= reorder;
          case 'out-of-stock':
            return available <= 0 && !this.isPastExpiry(row);
          case 'near-expiry':
            return available > 0 && days != null && days >= 0 && days <= 3;
          case 'expired':
            return this.isPastExpiry(row) && available > 0;
          default:
            return true;
        }
      });
    }

    const total = needsInMemory ? items.length : totalRaw;
    if (needsInMemory) {
      items = items.slice(skip, skip + take);
    }

    return {
      items,
      total,
      page: Math.max(page, 1),
      limit: take,
      totalPages: Math.ceil(total / take) || 1,
    };
  }


  /**
   * Available + Value from usable batches (remaining > 0, not past expiry).
   * Heals drifted InventoryProjection rows (post write-off negatives / zeros).
   */
  private async enrichStockFromUsableBatches(
    shopId: string,
    items: StockRow[],
  ): Promise<StockRow[]> {
    if (!items.length) return items;
    const todayStart = this.shopLocalDayStart(new Date());
    const itemIds = items.map((i) => i.item_id);
    const batches = await this.db.inventoryBatch.findMany({
      where: {
        shop_id: shopId,
        item_id: { in: itemIds },
        qty_remaining: { gt: 0 },
        OR: [{ expiry_date: null }, { expiry_date: { gte: todayStart } }],
      },
      select: {
        item_id: true,
        qty_remaining: true,
        unit_cost: true,
        expiry_date: true,
      },
    });

    type Sum = { qty: number; value: number; nextExpiry: Date | null };
    const sums = new Map<string, Sum>();
    for (const b of batches) {
      const q = Math.max(0, Number(b.qty_remaining));
      const c = Number(b.unit_cost ?? 0);
      const cur = sums.get(b.item_id) ?? { qty: 0, value: 0, nextExpiry: null };
      cur.qty += q;
      cur.value += q * c;
      if (b.expiry_date && (!cur.nextExpiry || b.expiry_date < cur.nextExpiry)) {
        cur.nextExpiry = b.expiry_date;
      }
      sums.set(b.item_id, cur);
    }

    const healed: Array<{ item_id: string; qty: number; value: number }> = [];

    const out = items.map((row) => {
      const sum = sums.get(row.item_id) ?? { qty: 0, value: 0, nextExpiry: null };
      const qty = sum.qty;
      const value = Math.max(0, sum.value);
      const storedQty = Number(row.available_stock ?? 0);
      const storedVal = Number(row.total_value ?? 0);
      if (
        Math.abs(storedQty - qty) > 1e-6 ||
        storedVal < -0.005 ||
        Math.abs(storedVal - value) > 0.05
      ) {
        healed.push({ item_id: row.item_id, qty, value });
      }
      const avg =
        qty > 0 && value > 0
          ? Math.round((value / qty) * 1e6) / 1e6
          : Number(row.avg_unit_cost ?? 0);
      const days =
        sum.nextExpiry != null
          ? this.computeDaysToExpiry(sum.nextExpiry)
          : qty > 0
            ? row.days_to_expiry_min
            : null;
      return {
        ...row,
        available_stock: qty,
        total_value: value,
        avg_unit_cost: avg,
        days_to_expiry_min: days,
        next_expiry_date: sum.nextExpiry ?? row.next_expiry_date,
      };
    });

    if (healed.length) {
      await Promise.all(
        healed.map((h) =>
          this.db.inventoryProjection
            .update({
              where: {
                shop_id_item_id: { shop_id: shopId, item_id: h.item_id },
              },
              data: {
                available_stock: h.qty,
                total_value: h.value,
              },
            }),
        ),
      );
    }

    return out;
  }

  private shopLocalDayStart(now: Date): Date {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const get = (type: string) => parts.find((part) => part.type === type)?.value;
    return new Date(Date.UTC(Number(get('year')), Number(get('month')) - 1, Number(get('day'))) - 3 * 60 * 60 * 1000);
  }

  async getBatches(itemId: string, shopId: string) {
    const selected = this.requireShopId(shopId);
    return this.withShopScope(selected, () => this.getBatchesInternal(itemId, selected));
  }

  private async getBatchesInternal(itemId: string, shopId: string) {
    shopId = this.requireShopId(shopId);
    const item = await this.db.item.findUnique({ where: { item_id: itemId }, select: { item_id: true, unit: true, name: true } });
    if (!item) return { success: true, item_id: itemId, unit: 'pcs', batches: [] };
    const todayStart = this.shopLocalDayStart(new Date());
    const batches = await this.db.inventoryBatch.findMany({
      where: {
        shop_id: shopId,
        item_id: itemId,
        qty_remaining: { gt: 0 },
        OR: [{ expiry_date: null }, { expiry_date: { gte: todayStart } }],
      },
      orderBy: [{ expiry_date: 'asc' }, { received_at: 'asc' }, { id: 'asc' }],
      select: { id: true, batch_number: true, item_id: true, qty_received: true, qty_remaining: true, unit_cost: true, expiry_date: true, received_at: true, supplier_id: true },
    });
    return { success: true, item_id: itemId, item_name: item.name, unit: item.unit, batches };
  }

  async getExpiryAlerts(shopId: string) {
    const selected = this.requireShopId(shopId);
    return this.withShopScope(selected, () => this.getExpiryAlertsInternal(selected));
  }

  private async getExpiryAlertsInternal(shopId: string) {
    shopId = this.requireShopId(shopId);
    const todayStart = this.shopLocalDayStart(new Date());
    const inSevenDays = new Date(todayStart.getTime() + 8 * 86400000);
    const rows = await this.db.inventoryBatch.findMany({
      where: { shop_id: shopId, qty_remaining: { gt: 0 }, expiry_date: { not: null, lt: inSevenDays } },
      include: { item: { select: { name: true, unit: true } } },
      orderBy: [{ expiry_date: 'asc' }, { received_at: 'asc' }, { id: 'asc' }],
      take: 1000,
    });
    return { success: true, shop_id: shopId, items: rows.map((batch) => {
      const expiry = batch.expiry_date!;
      const expiryDay = this.shopLocalDayStart(expiry);
      const days = Math.floor((expiryDay.getTime() - todayStart.getTime()) / 86400000);
      const quantity = Number(batch.qty_remaining);
      const unitCost = Number(batch.unit_cost);
      return { batch_id: batch.id, batch_number: batch.batch_number, item_id: batch.item_id, item_name: batch.item.name, unit: batch.item.unit, quantity, unit_cost: unitCost, value_at_risk: quantity * unitCost, expiry_date: expiry, days_to_expiry: days, status: days < 0 ? 'expired_pending_writeoff' : days <= 1 ? 'expires_within_1_day' : days <= 3 ? 'expires_within_3_days' : 'expires_within_7_days' };
    }) };
  }

  async getMovements(itemId: string, shopId: string, limit = 100) {
    const selected = this.requireShopId(shopId);
    return this.withShopScope(selected, () => this.getMovementsInternal(itemId, selected, limit));
  }

  private async getMovementsInternal(itemId: string, shopId: string, limit = 100) {
    shopId = this.requireShopId(shopId);
    const movements = await this.db.inventoryMovement.findMany({
      where: { shop_id: shopId, item_id: itemId },
      orderBy: { created_at: 'desc' },
      take: Math.min(500, Math.max(1, limit)),
    });
    return { success: true, shop_id: shopId, item_id: itemId, items: movements, count: movements.length };
  }

  async getStockByItem(itemId: string, shopId: string): Promise<StockRow | null> {
    const selected = this.requireShopId(shopId);
    return this.withShopScope(selected, () => this.getStockByItemInternal(itemId, selected));
  }

  private async getStockByItemInternal(itemId: string, shopId: string): Promise<StockRow | null> {
    shopId = this.requireShopId(shopId);
    const row = await this.db.inventoryProjection.findUnique({
      where: {
        shop_id_item_id: { shop_id: shopId, item_id: itemId },
      },
      include: {
        item: {
          select: {
            name: true,
            unit: true,
            category: true,
          },
        },
      },
    });
    if (!row) return null;
    const mapped = this.mapStockRow(row);
    const [enriched] = await this.enrichStockFromUsableBatches(shopId, [mapped]);
    return enriched;
  }

  async getAlerts(shopId: string): Promise<StockAlert[]> {
    const selected = this.requireShopId(shopId);
    return this.withShopScope(selected, () => this.getAlertsInternal(selected));
  }

  private async getAlertsInternal(shopId: string): Promise<StockAlert[]> {
    shopId = this.requireShopId(shopId);
    const rows = await this.db.inventoryProjection.findMany({
      where: { shop_id: shopId },
      include: {
        item: {
          select: {
            name: true,
            unit: true,
            category: true,
          },
        },
      },
      orderBy: { available_stock: 'asc' },
      take: 500,
    });

    return rows
      .map((s) => {
        const mapped = this.mapStockRow(s);
        const stock = mapped.available_stock;
        const threshold = mapped.reorder_point || DEFAULT_REORDER_POINT;
        return { mapped, stock, threshold };
      })
      .filter(
        ({ mapped, stock, threshold }) =>
          !this.isFinishedCategory(mapped.category) &&
          stock <= threshold &&
          !this.isWrittenOffExpired(mapped),
      )
      .map(({ mapped, stock, threshold }) => ({
        item_id: mapped.item_id,
        item_name: mapped.name,
        current_stock: stock,
        threshold,
        shop_id: mapped.shop_id,
        severity:
          stock <= Math.max(1, threshold * 0.3)
            ? ('critical' as const)
            : ('low' as const),
        total_value: mapped.total_value,
      }));
  }

  async getLowStockCandidates(shopId: string) {
    const selected = this.requireShopId(shopId);
    return this.withShopScope(selected, () => this.getLowStockCandidatesInternal(selected));
  }

  private async getLowStockCandidatesInternal(shopId: string) {
    shopId = this.requireShopId(shopId);
    const rows = await this.db.inventoryProjection.findMany({
      where: { shop_id: shopId },
      include: {
        item: {
          select: {
            name: true,
            unit: true,
            category: true,
          },
        },
      },
      orderBy: { available_stock: 'asc' },
      take: 200,
    });

    return rows
      .map((s) => this.mapStockRow(s))
      .filter((m) => {
        if (this.isFinishedCategory(m.category)) return false;
        if (this.isWrittenOffExpired(m)) return false;
        const reorder = m.reorder_point || DEFAULT_REORDER_POINT;
        return m.available_stock <= reorder;
      })
      .map((m) => ({
        item_id: m.item_id,
        item_name: m.name,
        unit: m.unit,
        available_stock: m.available_stock,
        reorder_point: m.reorder_point || DEFAULT_REORDER_POINT,
        suggested_qty: Math.max(
          0,
          (m.reorder_point || DEFAULT_REORDER_POINT) * 2 - m.available_stock,
        ),
        total_value: m.total_value,
        shop_id: m.shop_id,
      }));
  }

  async updateStock(itemId: string, change: number, shopId: string, itemName?: string): Promise<StockRow> {
    const selected = this.requireShopId(shopId);
    const mapped = await this.withShopScope(selected, () => this.updateStockInternal(itemId, change, selected));
    this.emitStock(mapped, itemName);
    return mapped;
  }

  private async updateStockInternal(itemId: string, change: number, shopId: string): Promise<StockRow> {
    shopId = this.requireShopId(shopId);
    const updated = await this.db.inventoryProjection.upsert({
      where: {
        shop_id_item_id: { shop_id: shopId, item_id: itemId },
      },
      update: {
        available_stock: { increment: change },
      },
      create: {
        shop_id: shopId,
        item_id: itemId,
        available_stock: Math.max(0, change),
        total_value: 0,
        expired_stock: 0,
        damaged_stock: 0,
      },
      include: {
        item: {
          select: {
            name: true,
            unit: true,
            category: true,
          },
        },
      },
    });

    const mapped = this.mapStockRow(updated);
    return mapped;
  }

  notifyStockChanged(payload: {
    shop_id: string;
    item_id: string;
    available_stock: number;
    total_value?: number;
    item_name?: string;
    expired_stock?: number;
    damaged_stock?: number;
    days_to_expiry_min?: number | null;
    next_expiry_date?: Date | null;
  }): void {
    this.emitStock(
      {
        id: payload.item_id,
        item_id: payload.item_id,
        name: payload.item_name ?? payload.item_id,
        unit: 'units',
        category: 'General',
        reorder_point: DEFAULT_REORDER_POINT,
        min_stock: 0,
        available_stock: payload.available_stock,
        expired_stock: payload.expired_stock ?? 0,
        damaged_stock: payload.damaged_stock ?? 0,
        total_value: payload.total_value ?? 0,
        avg_unit_cost: 0,
        last_receipt_unit_cost: null,
        days_to_expiry_min: this.computeDaysToExpiry(
          payload.next_expiry_date ?? null,
        ),
        last_received_at: null,
        next_expiry_date: payload.next_expiry_date ?? null,
        shop_id: payload.shop_id,
      },
      payload.item_name,
    );
  }

  private isPastExpiry(row: StockRow): boolean {
    return row.days_to_expiry_min != null && row.days_to_expiry_min < 0;
  }

  private isWrittenOffExpired(row: StockRow): boolean {
    return row.available_stock <= 0 && this.isPastExpiry(row);
  }

  private computeDaysToExpiry(
    nextExpiryDate: Date | string | null | undefined,
  ): number | null {
    if (!nextExpiryDate) return null;
    const end = new Date(nextExpiryDate);
    if (Number.isNaN(end.getTime())) return null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    end.setHours(0, 0, 0, 0);
    return Math.round(
      (end.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
    );
  }

  private mapStockRow(s: {
    item_id: string;
    shop_id: string;
    available_stock: number | null;
    expired_stock?: number | null;
    damaged_stock?: number | null;
    total_value?: number | null | { toNumber(): number };
    avg_unit_cost?: number | null | { toNumber(): number };
    last_receipt_unit_cost?: number | null | { toNumber(): number };
    days_to_expiry_min?: number | null;
    last_received_at?: Date | null;
    next_expiry_date?: Date | null;
    updated_at?: Date | null;
    reorder_point?: number | null;
    min_stock?: number | null;
    item?: {
      name?: string | null;
      unit?: string | null;
      category?: string | null;
    } | null;
  }): StockRow {
    // Per-item fixed ROP (seeded ~20% of approved receive). 0 = unset, not a global 10.
    const reorder =
      s.reorder_point != null && Number.isFinite(Number(s.reorder_point))
        ? Number(s.reorder_point)
        : DEFAULT_REORDER_POINT;
    const days = this.computeDaysToExpiry(s.next_expiry_date);

    return {
      id: s.item_id,
      item_id: s.item_id,
      name: s.item?.name ?? s.item_id,
      unit: s.item?.unit ?? 'units',
      category: s.item?.category?.trim() || 'General',
      reorder_point: reorder,
      min_stock: Number(s.min_stock ?? 0),
      available_stock: Number(s.available_stock ?? 0),
      expired_stock: Number(s.expired_stock ?? 0),
      damaged_stock: Number(s.damaged_stock ?? 0),
      total_value: Number(s.total_value ?? 0),
      avg_unit_cost: (() => {
        const raw = s.avg_unit_cost;
        const direct = Number(
          raw != null && typeof raw === 'object' && 'toNumber' in raw
            ? (raw as { toNumber(): number }).toNumber()
            : raw ?? 0,
        );
        if (Number.isFinite(direct) && direct > 0) {
          return Math.round(direct * 1e6) / 1e6;
        }
        const qty = Number(s.available_stock ?? 0);
        const tv = Number(s.total_value ?? 0);
        if (qty > 0 && tv > 0) return Math.round((tv / qty) * 1e6) / 1e6;
        return 0;
      })(),
      last_receipt_unit_cost: (() => {
        const v = s.last_receipt_unit_cost;
        if (v == null) return null;
        const n = Number(
          typeof v === 'object' && v && 'toNumber' in v
            ? (v as { toNumber(): number }).toNumber()
            : v,
        );
        return Number.isFinite(n) ? n : null;
      })(),
      days_to_expiry_min: days,
      last_received_at: s.last_received_at ?? null,
      next_expiry_date: s.next_expiry_date ?? null,
      shop_id: s.shop_id,
      updated_at: s.updated_at ?? s.last_received_at ?? null,
    };
  }

  private emitStock(row: StockRow, itemName?: string): void {
    if (!this.inventoryGateway) return;

    try {
      const name = itemName ?? row.name;
      const threshold = row.reorder_point || DEFAULT_REORDER_POINT;
      const days = this.computeDaysToExpiry(row.next_expiry_date);

      const updatePayload: StockUpdatePayload = {
        shop_id: row.shop_id,
        item_id: row.item_id,
        item_name: name,
        available_stock: row.available_stock,
        total_value: row.total_value,
        expired_stock: row.expired_stock,
        damaged_stock: row.damaged_stock,
        days_to_expiry_min: days,
        next_expiry_date: row.next_expiry_date,
      };
      this.inventoryGateway.broadcastStockUpdate(updatePayload);

      if (
        row.available_stock <= threshold &&
        !this.isWrittenOffExpired(row) &&
        !this.isFinishedCategory(row.category)
      ) {
        const alertPayload: LowStockAlertPayload = {
          shop_id: row.shop_id,
          item_id: row.item_id,
          item_name: name,
          current_stock: row.available_stock,
          total_value: row.total_value,
          threshold,
        };
        this.inventoryGateway.broadcastLowStockAlert(alertPayload);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Failed to broadcast stock update: ${message}`);
    }
  }
  /**
   * Shop-scoped SKU suggestions for receiving / recipe pickers.
   * Prefers items that already have inventory projection (received or stocked).
   */
  async suggest(opts: {
    shopId: string;
    q?: string;
    limit?: number;
  }): Promise<{
    success: boolean;
    items: Array<{
      itemId: string;
      name: string;
      category: string;
      unit: string;
      availableStock: number;
      lastReceivedAt: string | null;
      avgUnitCost: number;
    }>;
    count: number;
  }> {
    const selected = this.requireShopId(opts.shopId);
    return this.withShopScope(selected, () => this.suggestInternal({ ...opts, shopId: selected }));
  }

  private async suggestInternal(opts: { shopId: string; q?: string; limit?: number }): Promise<{
    success: boolean;
    items: Array<{ itemId: string; name: string; category: string; unit: string; availableStock: number; lastReceivedAt: string | null; avgUnitCost: number }>;
    count: number;
  }> {
    const shopId = this.requireShopId(opts.shopId);
    const q = String(opts.q ?? '').trim();
    const take = Math.min(Math.max(opts.limit ?? 10, 1), 20);

    const rows = await this.db.inventoryProjection.findMany({
      where: {
        shop_id: shopId,
        ...(q
          ? {
              OR: [
                { item_id: { contains: q, mode: 'insensitive' } },
                { item: { name: { contains: q, mode: 'insensitive' } } },
              ],
            }
          : {}),
      },
      include: {
        item: {
          select: {
            item_id: true,
            name: true,
            category: true,
            unit: true,
          },
        },
      },
      orderBy: [{ last_received_at: 'desc' }, { item_id: 'asc' }],
      take: take * 3,
    });

    const items: Array<{
      itemId: string;
      name: string;
      category: string;
      unit: string;
      availableStock: number;
      lastReceivedAt: string | null;
      avgUnitCost: number;
    }> = [];

    const ql = q.toLowerCase();
    for (const row of rows) {
      if (this.isFinishedCategory(row.item?.category ?? (row as { category?: string }).category)) {
        continue;
      }
      const itemId = row.item_id;
      const name = row.item?.name ?? itemId;
      const category = row.item?.category ?? '';
      const unit = row.item?.unit ?? 'pcs';
      if (ql) {
        const idL = itemId.toLowerCase();
        const nameL = name.toLowerCase();
        const hay = `${idL} ${nameL}`;
        // Match name OR SKU (item_id): contains, prefix, or name-token prefix
        const skuHit =
          idL === ql || idL.startsWith(ql) || idL.includes(ql);
        const nameHit =
          nameL.startsWith(ql) ||
          nameL.includes(ql) ||
          nameL.split(/\s+/).some((tok) => tok.startsWith(ql));
        if (!skuHit && !nameHit && !hay.includes(ql)) continue;
      }
      items.push({
        itemId,
        name,
        category: String(category ?? ''),
        unit: String(unit ?? 'pcs'),
        availableStock: Number(row.available_stock ?? 0),
        lastReceivedAt: row.last_received_at
          ? row.last_received_at.toISOString()
          : null,
        avgUnitCost: Number(row.avg_unit_cost ?? 0),
      });
      if (items.length >= take) break;
    }

    // Rank: exact SKU → SKU prefix → name prefix → name contains
    if (ql) {
      const rank = (row: { itemId: string; name: string }) => {
        const idL = row.itemId.toLowerCase();
        const nameL = row.name.toLowerCase();
        if (idL === ql) return 0;
        if (idL.startsWith(ql)) return 1;
        if (nameL === ql) return 2;
        if (nameL.startsWith(ql)) return 3;
        if (idL.includes(ql)) return 4;
        if (nameL.includes(ql)) return 5;
        return 6;
      };
      items.sort((a, b) => {
        const d = rank(a) - rank(b);
        if (d !== 0) return d;
        return a.name.localeCompare(b.name);
      });
    }

    return { success: true, items, count: items.length };
  }

}
