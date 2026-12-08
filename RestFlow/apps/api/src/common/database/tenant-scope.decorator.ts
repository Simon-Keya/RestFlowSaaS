import { createParamDecorator, ExecutionContext, ForbiddenException } from '@nestjs/common';
import type { TenantDatabaseScope } from './tenant-transaction';

/**
 * Reads trusted tenantDatabaseScope attached by ShopScopeGuard.
 * Never accepts client body fields as scope.
 */
export const TenantDbScope = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): TenantDatabaseScope => {
    const req = ctx.switchToHttp().getRequest();
    const scope = req.tenantDatabaseScope as TenantDatabaseScope | undefined;
    if (!scope?.tenantId || !scope?.shopId || !scope?.userId) {
      throw new ForbiddenException('Authorized tenant database scope is required');
    }
    return scope;
  },
);
