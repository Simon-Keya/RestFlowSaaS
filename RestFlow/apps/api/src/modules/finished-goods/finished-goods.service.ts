// apps/api/src/modules/finished-goods/finished-goods.service.ts
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { EventStoreService } from '../../core/event-store.service';
import { IdempotencyService } from '../../core/idempotency.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { withTenantDatabaseScope, type TenantDatabaseScope } from '../../common/database/tenant-transaction';
import { FinishedGoodsGateway } from './finished-goods.gateway';
import type { CreateFinishedGoodDto } from './dto/create-finished-good.dto';
import type { AdjustFinishedGoodDto } from './dto/adjust-finished-good.dto';
import type { RecordWasteDto } from '../waste/dto/record-waste.dto';

@Injectable()
export class FinishedGoodsService {
  private readonly logger = new Logger(FinishedGoodsService.name);

  constructor(
    private readonly eventStore: EventStoreService,
    private readonly idempotencyService: IdempotencyService,
    private readonly finishedGoodsGateway: FinishedGoodsGateway,
    private readonly prisma: PrismaService,
  ) {}

  async addFinishedGoods(dto: CreateFinishedGoodDto, actorUserId: string, shopId: string, tenantScope: TenantDatabaseScope) {
    if (!shopId?.trim()) throw new BadRequestException('Active shop context required');
    await this.assertCatalogueItemAllowed(tenantScope, dto.item_id);
    const idempotencyKey = `fg-add-${dto.item_id}-${dto.batch_number}`;

    const { isReplay, existing } =
      await this.idempotencyService.enforce(idempotencyKey, dto, shopId, tenantScope);

    if (isReplay) {
      return {
        success: true,
        eventId: existing?.id,
        message: 'Already processed (idempotent replay)',
      };
    }

    const event = await this.eventStore.appendEvent({
      event_type: 'finished_good_added',
      tenant_scope: tenantScope,
      actor_user_id: actorUserId,
      idempotency_key: idempotencyKey,
      batch_number: dto.batch_number,
      expiry_date: dto.expiry_date ? new Date(dto.expiry_date) : undefined,
      item_id: dto.item_id,
      quantity: dto.quantity,
      unit_cost: dto.unit_cost,
      total_cost: dto.total_cost ?? dto.quantity * dto.unit_cost,
      payload: {
        ...dto,
        shop_id: shopId,
        status: 'available',
      },
    });

    this.finishedGoodsGateway.broadcastStockUpdate(
      dto.item_id,
      dto.quantity,
      dto.batch_number,
      shopId,
    );

    this.logger.log(
      `Finished goods added: ${dto.quantity} of ${dto.item_name} (Batch: ${dto.batch_number})`,
    );

    return {
      success: true,
      eventId: event.id,
      message: 'Finished goods recorded successfully',
    };
  }

  async adjustStock(dto: AdjustFinishedGoodDto, actorUserId: string, shopId: string, tenantScope: TenantDatabaseScope) {
    if (!shopId?.trim()) throw new BadRequestException('Active shop context required');
    await this.assertCatalogueItemAllowed(tenantScope, dto.item_id);
    const idempotencyKey = `fg-adjust-${dto.item_id}-${dto.batch_number}-${dto.reason}-${dto.adjustment_quantity}`;

    const { isReplay, existing } =
      await this.idempotencyService.enforce(idempotencyKey, dto, shopId, tenantScope);

    if (isReplay) {
      return {
        success: true,
        eventId: existing?.id,
        message: 'Already processed (idempotent replay)',
      };
    }

    const wasteReasons = ['damage', 'spoilage', 'expired', 'theft', 'shrinkage', 'quality_reject'];
    const isWaste = wasteReasons.includes(dto.reason.toLowerCase()) && dto.adjustment_quantity < 0;
    const wasteQuantity = Math.abs(dto.adjustment_quantity);
    const unitCost = Number((dto as AdjustFinishedGoodDto & { unit_cost?: number }).unit_cost ?? 0);
    const itemName = (dto as AdjustFinishedGoodDto & { item_name?: string }).item_name || dto.item_id;
    const event = await this.eventStore.appendEvent({
      event_type: 'finished_good_adjusted',
      tenant_scope: tenantScope,
      actor_user_id: actorUserId,
      idempotency_key: idempotencyKey,
      batch_number: dto.batch_number,
      item_id: dto.item_id,
      quantity: dto.adjustment_quantity,
      ...(isWaste ? {
        related_waste_event: {
          idempotencyKey: `${idempotencyKey}:waste`,
          quantity: wasteQuantity,
          unitCost,
          totalValue: wasteQuantity * unitCost,
          wasteReason: dto.notes || dto.reason,
          payload: {
            module_source: 'finished_goods', item_id: dto.item_id, item_name: itemName,
            batch_number: dto.batch_number, quantity_wasted: wasteQuantity,
            unit_of_measure: 'units', unit_cost: unitCost,
            total_waste_value: wasteQuantity * unitCost,
            waste_type: this.mapReasonToWasteType(dto.reason),
            waste_reason: dto.notes || dto.reason,
            root_cause: dto.reason.toLowerCase() === 'theft' ? 'external' : 'preventable',
            severity: wasteQuantity > 50 ? 'high' : 'medium', photos: [],
          },
        },
      } : {}),
      payload: { ...dto, shop_id: shopId },
    });

    this.finishedGoodsGateway.broadcastStockUpdate(
      dto.item_id,
      dto.adjustment_quantity,
      dto.batch_number,
      shopId,
    );

    return {
      success: true,
      eventId: event.id,
      message: 'Stock adjusted successfully',
    };
  }

  private async assertCatalogueItemAllowed(scope: TenantDatabaseScope, itemId: string): Promise<void> {
    await withTenantDatabaseScope(this.prisma, scope, async (tx) => {
      const shop = await tx.shop.findFirst({
        where: { id: scope.internalShopId, tenant_id: scope.tenantId, legacy_shop_id: scope.shopId, is_active: true },
        select: { id: true },
      });
      if (!shop) throw new BadRequestException('Selected shop is not part of the authorized tenant');
      const ownershipCount = await tx.tenantItem.count({ where: { tenant_id: scope.tenantId } });
      if (ownershipCount === 0) return;
      const ownership = await tx.tenantItem.findUnique({
        where: { tenant_id_item_id: { tenant_id: scope.tenantId, item_id: itemId } },
        select: { is_active: true },
      });
      if (!ownership?.is_active) throw new BadRequestException(`Finished-good SKU ${itemId} is not enabled in this tenant catalogue`);
      const config = await tx.shopItemConfig.findUnique({
        where: { shop_id_item_id: { shop_id: shop.id, item_id: itemId } },
        select: { is_available: true },
      });
      if (config && !config.is_available) throw new BadRequestException(`Finished-good SKU ${itemId} is unavailable in this shop`);
      const globalItem = await tx.item.findUnique({ where: { item_id: itemId }, select: { item_id: true } });
      if (!globalItem) throw new BadRequestException(`Finished-good SKU ${itemId} does not exist in the shared catalogue`);
    });
  }

  private mapReasonToWasteType(
    reason: string,
  ): RecordWasteDto['waste_type'] {
    const lower = reason.toLowerCase();
    if (lower.includes('spoil') || lower.includes('expire')) return 'spoilage';
    if (lower.includes('damage')) return 'damage';
    if (lower.includes('theft')) return 'theft';
    if (lower.includes('shrink')) return 'shrinkage';
    return 'quality_reject';
  }
}