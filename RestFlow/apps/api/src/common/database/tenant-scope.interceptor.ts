import { CallHandler, ExecutionContext, Injectable, NestInterceptor, ForbiddenException } from '@nestjs/common';
import { Observable } from 'rxjs';
import { TenantScopeContext } from './tenant-scope-context';
import type { TenantDatabaseScope } from './tenant-transaction';

/** Establishes ALS scope only after ShopScopeGuard has authorized membership and branch access. */
@Injectable()
export class TenantScopeInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<{ tenantDatabaseScope?: TenantDatabaseScope }>();
    const scope = request?.tenantDatabaseScope;
    if (!scope) return next.handle(); // Public and deliberately unscoped endpoints remain outside tenant ALS.
    if (!scope.userId || !scope.tenantId || !scope.shopId || !scope.internalShopId || !scope.membershipId || !scope.role) {
      throw new ForbiddenException('Complete trusted tenant scope is required');
    }
    return new Observable((subscriber) => TenantScopeContext.run(scope, () => next.handle().subscribe(subscriber)));
  }
}
