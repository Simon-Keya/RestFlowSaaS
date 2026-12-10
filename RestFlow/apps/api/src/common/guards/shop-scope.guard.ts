// apps/api/src/common/guards/shop-scope.guard.ts
import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { pickClientShopId, type ShopScopedUser } from '../utils/shop.util';
import { PrismaService } from '../../../prisma/prisma.service';
import type { TenantDatabaseScope } from '../database/tenant-transaction';
import { TenantScopeContext } from '../database/tenant-scope-context';

const membershipRoleToUserRole: Record<string, string> = {
  OWNER: 'ADMIN',
  ADMIN: 'ADMIN',
  MANAGER: 'MANAGER',
  KITCHEN: 'KITCHEN',
  POS: 'POS',
  VIEWER: 'VIEWER',
};

/**
 * Resolves every authenticated request to an active membership and branch.
 * ADMIN/OWNER roles do not bypass membership: every requested branch must be
 * explicitly granted through membership_shops and belong to an active tenant.
 */
@Injectable()
export class ShopScopeGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<{
      user?: ShopScopedUser;
      shopId?: string;
      tenantId?: string;
      membershipId?: string;
      tenantDatabaseScope?: TenantDatabaseScope;
      query?: Record<string, unknown>;
      body?: Record<string, unknown>;
      params?: Record<string, unknown>;
      headers?: Record<string, string | string[] | undefined>;
    }>();

    const user = request.user;
    if (!user?.id) throw new ForbiddenException('User not authenticated');

    const clientShop = pickClientShopId({
      query: request.query,
      body: request.body,
      params: request.params,
    });
    const headerShop = request.headers?.['x-shop-id'];
    const requestedShop =
      clientShop ||
      (typeof headerShop === 'string' ? headerShop.trim() : '') ||
      user.shopId ||
      user.shop_id;
    if (typeof requestedShop !== 'string' || !requestedShop.trim()) {
      throw new ForbiddenException('An active shop selection is required');
    }

    let membership;
    try {
      membership = await this.prisma.membership.findFirst({
        where: {
          user_id: user.id,
          is_active: true,
          tenant: { is: { status: 'ACTIVE' } },
          shops: {
            some: {
              shop: {
                is: {
                  legacy_shop_id: requestedShop.trim(),
                  is_active: true,
                },
              },
            },
          },
        },
        include: {
          tenant: true,
          shops: {
            where: {
              shop: {
                is: {
                  legacy_shop_id: requestedShop.trim(),
                  is_active: true,
                },
              },
            },
            include: { shop: true },
          },
        },
      });
    } catch {
      throw new ServiceUnavailableException(
        'Tenant authorization is temporarily unavailable',
      );
    }

    const grantedShop = membership?.shops?.[0]?.shop;
    if (
      !membership ||
      !grantedShop ||
      membership.tenant.status !== 'ACTIVE' ||
      grantedShop.tenant_id !== membership.tenant_id
    ) {
      throw new ForbiddenException('Access denied for the selected shop');
    }

    const shopId = grantedShop.legacy_shop_id;
    const internalShopId = grantedShop.id;
    request.shopId = shopId;
    request.tenantId = membership.tenant_id;
    request.membershipId = membership.id;
    request.tenantDatabaseScope = {
      userId: user.id,
      tenantId: membership.tenant_id,
      shopId,
      internalShopId,
      membershipId: membership.id,
      role: membership.role,
    };
    TenantScopeContext.set(request.tenantDatabaseScope);
    // Normalize legacy controllers/DTOs to the already-validated server scope.
    // Explicit client hints were checked above; absent hints inherit this branch.
    if (request.query) {
      if (!request.query.shopId) request.query.shopId = shopId;
      if (!request.query.shop_id) request.query.shop_id = shopId;
    }
    if (request.body && typeof request.body === 'object' && !Array.isArray(request.body)) {
      if (!request.body.shopId) request.body.shopId = shopId;
      if (!request.body.shop_id) request.body.shop_id = shopId;
      if (request.body.payload && typeof request.body.payload === 'object' && !Array.isArray(request.body.payload)) {
        (request.body.payload as Record<string, unknown>).shop_id = shopId;
        (request.body.payload as Record<string, unknown>).shopId = shopId;
      }
    }
    request.user = {
      ...user,
      role: membershipRoleToUserRole[membership.role] ?? 'VIEWER',
      shopId,
      shop_id: shopId,
      tenant_id: membership.tenant_id,
      membership_id: membership.id,
    };
    return true;
  }
}
