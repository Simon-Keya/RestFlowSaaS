import { ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

export type MeContextShop = {
  id: string;
  tenantId: string;
  legacyShopId: string;
  name: string;
  isActive: boolean;
};

export type MeContextMembership = {
  id: string;
  tenantId: string;
  role: string;
  isActive: boolean;
  tenantName: string;
  tenantStatus: string;
  shops: MeContextShop[];
};

export type MeContextResponse = {
  user: {
    id: string;
    email: string;
    name: string | null;
    role: string;
  };
  memberships: MeContextMembership[];
  /** Flattened granted shops (active membership + active shop) */
  shops: MeContextShop[];
  /** Convenience: legacy shop ids the user may access */
  grantedLegacyShopIds: string[];
  source: 'memberships';
};

/**
 * Tenant context is derived only from the active membership graph. There is
 * no legacy single-shop fallback; the Phase 1A hierarchy is mandatory.
 */
@Injectable()
export class MeService {
  private readonly log = new Logger(MeService.name);

  constructor(private readonly prisma: PrismaService) {}

  async getContext(userId: string): Promise<MeContextResponse> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, name: true, role: true },
    });
    if (!user) throw new NotFoundException('User not found');

    try {
      const rows = await this.prisma.$queryRaw<
        Array<{
          membership_id: string;
          tenant_id: string;
          role: string;
          is_active: boolean;
          tenant_name: string;
          tenant_status: string;
          shop_uuid: string;
          legacy_shop_id: string;
          shop_name: string;
          shop_active: boolean;
        }>
      >`
        SELECT m.id AS membership_id,
               m.tenant_id,
               m.role::text AS role,
               m.is_active,
               t.name AS tenant_name,
               t.status::text AS tenant_status,
               s.id AS shop_uuid,
               s.legacy_shop_id,
               s.name AS shop_name,
               s.is_active AS shop_active
        FROM memberships m
        JOIN tenants t ON t.id = m.tenant_id
        JOIN membership_shops ms ON ms.membership_id = m.id
        JOIN shops s ON s.id = ms.shop_id AND s.is_active = true
        WHERE m.user_id = ${userId}
          AND m.is_active = true
          AND t.status = 'ACTIVE'
        ORDER BY t.name, s.name
      `;

      if (rows.length > 0) {
        const byMembership = new Map<string, MeContextMembership>();
        const shopMap = new Map<string, MeContextShop>();

        for (const r of rows) {
          if (!byMembership.has(r.membership_id)) {
            byMembership.set(r.membership_id, {
              id: r.membership_id,
              tenantId: r.tenant_id,
              role: r.role,
              isActive: r.is_active,
              tenantName: r.tenant_name,
              tenantStatus: r.tenant_status,
              shops: [],
            });
          }
          if (r.shop_active) {
            const shop: MeContextShop = {
              id: r.shop_uuid,
              tenantId: r.tenant_id,
              legacyShopId: r.legacy_shop_id,
              name: r.shop_name,
              isActive: r.shop_active,
            };
            byMembership.get(r.membership_id)!.shops.push(shop);
            shopMap.set(r.legacy_shop_id, shop);
          }
        }

        const shops = [...shopMap.values()];
        return {
          user: {
            id: user.id,
            email: user.email,
            name: user.name,
            role: user.role,
          },
          memberships: [...byMembership.values()],
          shops,
          grantedLegacyShopIds: shops.map((s) => s.legacyShopId),
          source: 'memberships',
        };
      }
    } catch (error) {
      this.log.error(`membership context unavailable: ${(error as Error).message}`);
      throw new ServiceUnavailableException('Tenant membership context is unavailable');
    }

    throw new ForbiddenException('No active tenant membership or branch grant');
  }
}
