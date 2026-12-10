import { BadRequestException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

/**
 * Trusted tenant scope resolved by authentication and membership authorization.
 * Never populate these fields directly from X-Shop-ID or request payloads.
 */
export interface TenantDatabaseScope {
  userId: string;
  tenantId: string;
  shopId: string; // Legacy operational shop identifier
  internalShopId: string; // Shop UUID primary key
  membershipId: string;
  role: string;
}

/**
 * Establishes transaction-local PostgreSQL settings for a Prisma transaction.
 * Existing services are not automatically wrapped: every protected operation
 * must use the callback's tx client before corresponding RLS policies are enabled.
 */
export async function setTenantDatabaseScope(
  tx: Prisma.TransactionClient,
  scope: TenantDatabaseScope,
): Promise<void> {
  const values = [scope?.userId, scope?.tenantId, scope?.shopId, scope?.internalShopId, scope?.membershipId, scope?.role];
  if (values.some((value) => typeof value !== 'string' || value.trim() === '')) {
    throw new BadRequestException('A complete authorized tenant database scope is required');
  }
  await tx.$queryRaw(Prisma.sql`
    SELECT
      set_config('app.user_id', ${scope.userId}, true),
      set_config('app.tenant_id', ${scope.tenantId}, true),
      set_config('app.shop_id', ${scope.shopId}, true),
      set_config('app.internal_shop_id', ${scope.internalShopId}, true),
      set_config('app.membership_id', ${scope.membershipId}, true),
      set_config('app.role', ${scope.role}, true)
  `);
}

export async function withTenantDatabaseScope<T>(
  prisma: PrismaClient,
  scope: TenantDatabaseScope,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  if (typeof work !== 'function') throw new BadRequestException('A tenant transaction callback is required');
  return prisma.$transaction(async (tx) => {
    await setTenantDatabaseScope(tx, scope);
    return work(tx);
  });
}
