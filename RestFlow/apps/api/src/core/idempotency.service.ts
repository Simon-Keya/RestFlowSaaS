// apps/api/src/core/idempotency.service.ts
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { withTenantDatabaseScope, type TenantDatabaseScope } from '../common/database/tenant-transaction';
import { TenantScopeContext } from '../common/database/tenant-scope-context';

@Injectable()
export class IdempotencyService {
  private readonly logger = new Logger(IdempotencyService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Check if an idempotency key already exists.
   */
  private scopedKey(key: string, shopId: string): string {
    const selectedShop = shopId?.trim();
    if (!selectedShop) throw new BadRequestException('shopId is required for idempotency');
    if (!key?.trim()) throw new BadRequestException('idempotency key is required');
    return `${selectedShop}:${key.trim()}`;
  }

  async check(key: string, shopId: string, scope?: TenantDatabaseScope) {
    scope = scope ?? TenantScopeContext.get();
    if (!scope) throw new ForbiddenException('Trusted tenant scope is required for idempotency checks');
    if (scope.shopId !== shopId) throw new ConflictException('Idempotency shop does not match trusted tenant scope');
    const where = { idempotency_key: this.scopedKey(key, shopId) };
    return withTenantDatabaseScope(this.prisma, scope, (tx) => tx.event.findUnique({ where, select: { id: true, payload: true, event_type: true } }));
  }

  /**
   * Enforce idempotency.
   * - If key exists with same payload → safe to continue (caller should return existing result)
   * - If key exists with different payload → throw ConflictException
   * - If key does not exist → safe to proceed
   */
  async enforce(key: string, currentPayload: any, shopId: string, scope?: TenantDatabaseScope): Promise<{ isReplay: boolean; existing?: any }> {
    scope = scope ?? TenantScopeContext.get();
    if (!scope) throw new ForbiddenException('Trusted tenant scope is required for idempotency checks');
    if (scope.shopId !== shopId) throw new ConflictException('Idempotency shop does not match trusted tenant scope');
    const existing = await this.check(key, shopId, scope);

    if (!existing) {
      return { isReplay: false };
    }

    const existingStr = JSON.stringify(existing.payload);
    const currentStr = JSON.stringify(currentPayload);

    if (existingStr === currentStr) {
      this.logger.debug(`Idempotent replay detected: ${key}`);
      return { isReplay: true, existing };
    }

    throw new ConflictException(
      `Idempotency conflict: key "${key}" already used with a different payload`,
    );
  }
}