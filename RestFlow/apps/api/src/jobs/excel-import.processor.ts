// apps/api/src/jobs/excel-import.processor.ts
import { Process, Processor } from '@nestjs/bull';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type { Job } from 'bull';
import * as ExcelJS from 'exceljs';
import { EventStoreService } from '../core/event-store.service';
import { PrismaService } from '../../prisma/prisma.service';

@Processor('excel-import')
@Injectable()
export class ExcelImportProcessor {
  private readonly logger = new Logger(ExcelImportProcessor.name);

  constructor(private readonly eventStore: EventStoreService, private readonly prisma: PrismaService) {}

  @Process('import-raos-excel')
  async handleExcelImport(job: Job<{ filePath: string; shopId: string }>) {
    const { filePath } = job.data;
    const shopId = job.data.shopId?.trim();
    if (!shopId) throw new BadRequestException('Excel import job requires an explicit shopId');
    // Resolve the durable shop reference server-side. Queue payloads never
    // provide tenant UUID, internal shop UUID, or a membership grant.
    const shop = await this.prisma.shop.findFirst({
      where: { legacy_shop_id: shopId, is_active: true, tenant: { is: { status: 'ACTIVE' } } },
      select: { id: true, tenant_id: true, legacy_shop_id: true },
    });
    if (!shop) throw new BadRequestException('Excel import requires an active shop in an active tenant');
    const tenantScope = {
      userId: 'system:excel-import', tenantId: shop.tenant_id, shopId: shop.legacy_shop_id,
      internalShopId: shop.id, membershipId: `system:excel-import:${shop.id}`, role: 'SYSTEM',
    };
    this.logger.log(`Excel import: ${filePath}`);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);

    const worksheet = workbook.getWorksheet('Received');
    if (!worksheet) {
      throw new Error('Worksheet "Received" not found');
    }

    let imported = 0;

    for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber++) {
      const row = worksheet.getRow(rowNumber);
      const itemId = row.getCell(1).value?.toString()?.trim();
      const quantity = Number(row.getCell(4).value || 0);
      const unitCost = Number(row.getCell(9).value || 0);
      const expiryDateRaw = row.getCell(8).value;

      if (!itemId || quantity <= 0) continue;

      let expiryDate: Date | undefined;
      if (typeof expiryDateRaw === 'number') {
        // Excel serial date → JS Date
        expiryDate = new Date((expiryDateRaw - 25569) * 86400 * 1000);
      } else if (typeof expiryDateRaw === 'string') {
        expiryDate = new Date(expiryDateRaw);
      }

      // Stable key — re-import of same file is safe
      const idempotencyKey = `excel-import-${shopId}-${itemId}-row-${rowNumber}`;

      await this.eventStore.appendEvent({
        event_type: 'received',
        tenant_scope: tenantScope,
        actor_user_id: 'system-import',
        idempotency_key: idempotencyKey,
        batch_number: `IMPORT-ROW-${rowNumber}`,
        expiry_date: expiryDate,
        payload: {
          shop_id: shopId,
          item_id: itemId,
          quantity,
          quantity_approved: quantity,
          unit_cost: unitCost,
          total_cost: quantity * unitCost,
          source: 'excel-import',
          row: rowNumber,
        },
      });

      imported += 1;
    }

    this.logger.log(`Excel import done — ${imported} rows`);
    return { imported };
  }
}