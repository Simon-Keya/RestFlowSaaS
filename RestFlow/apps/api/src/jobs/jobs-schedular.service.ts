import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class JobsSchedulerService implements OnModuleInit {
  private readonly logger = new Logger(JobsSchedulerService.name);

  constructor(
    @InjectQueue('expiry-sweep') private readonly expiryQueue: Queue,
    @InjectQueue('projection-rebuild') private readonly rebuildQueue: Queue,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit() {
    this.logger.log(
      'Jobs scheduler ready (per-active-branch expiry monitoring at 00:10 Africa/Nairobi)',
    );
  }

  @Cron('0 10 0 * * *', { timeZone: 'Africa/Nairobi' })
  async enqueueExpirySweep() {
    const shops = await this.prisma.shop.findMany({
      where: {
        is_active: true,
        tenant: { is: { status: 'ACTIVE' } },
      },
      select: { id: true, legacy_shop_id: true, tenant_id: true },
      orderBy: { legacy_shop_id: 'asc' },
    });

    const triggeredAt = new Date();
    const dayKey = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Nairobi',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(triggeredAt);

    for (const shop of shops) {
      await this.expiryQueue.add(
        'sweep',
        { shopId: shop.legacy_shop_id, tenantId: shop.tenant_id, internalShopId: shop.id, triggeredAt: triggeredAt.toISOString() },
        {
          jobId: `expiry-sweep:${shop.legacy_shop_id}:${dayKey}`,
          removeOnComplete: true,
          removeOnFail: false,
          attempts: 3,
          backoff: { type: 'exponential', delay: 60_000 },
        },
      );
    }
    this.logger.log(`Enqueued expiry sweep for ${shops.length} active branches`);
  }

  async enqueueFullRebuild(shopId: string) {
    const selectedShop = shopId.trim();
    if (!selectedShop) throw new Error('shopId is required for a projection rebuild');

    const shop = await this.prisma.shop.findUnique({
      where: { legacy_shop_id: selectedShop },
      select: { is_active: true, tenant: { select: { status: true } } },
    });
    if (!shop?.is_active || shop.tenant.status !== 'ACTIVE') {
      throw new Error('Cannot enqueue a rebuild for an inactive or unknown branch');
    }

    await this.rebuildQueue.add(
      'rebuild-all',
      { shopId: selectedShop },
      { jobId: `projection-rebuild:${selectedShop}`, removeOnComplete: true, attempts: 1 },
    );
  }
}
