import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { randomUUID } from 'crypto';

const ADMIN_ROLES = new Set(['OWNER', 'ADMIN']);

@Injectable()
export class OrgService {
  constructor(private readonly prisma: PrismaService) {}

  private async requireMembership(userId: string, tenantId: string) {
    if (!tenantId?.trim()) throw new ForbiddenException('Active tenant selection required');
    const rows = await this.prisma.$queryRaw<
      Array<{ membership_id: string; tenant_id: string; role: string; tenant_name: string; tenant_status: string }>
    >`
      SELECT m.id AS membership_id, m.tenant_id, m.role::text AS role,
             t.name AS tenant_name, t.status::text AS tenant_status
      FROM memberships m
      JOIN tenants t ON t.id = m.tenant_id
      WHERE m.user_id = ${userId} AND m.tenant_id = ${tenantId}
        AND m.is_active = true AND t.status = 'ACTIVE'
      LIMIT 1
    `;
    if (!rows[0]) throw new ForbiddenException('No active tenant membership');
    return rows[0];
  }

  private assertAdmin(role: string) {
    if (!ADMIN_ROLES.has(role)) throw new ForbiddenException('OWNER or ADMIN required');
  }

  async getCurrentTenant(userId: string, tenantId: string) {
    const m = await this.requireMembership(userId, tenantId);
    return {
      id: m.tenant_id,
      name: m.tenant_name,
      status: m.tenant_status,
      membershipRole: m.role,
    };
  }

  async updateCurrentTenant(userId: string, tenantId: string, body: { name?: string }) {
    const m = await this.requireMembership(userId, tenantId);
    this.assertAdmin(m.role);
    if (!body.name?.trim()) throw new BadRequestException('name required');
    await this.prisma.$executeRaw`
      UPDATE tenants SET name = ${body.name.trim()}, updated_at = NOW()
      WHERE id = ${m.tenant_id}
    `;
    return this.getCurrentTenant(userId, tenantId);
  }

  async listShops(userId: string, tenantId: string) {
    const m = await this.requireMembership(userId, tenantId);
    const shops = await this.prisma.$queryRaw<
      Array<{ id: string; legacy_shop_id: string; name: string; is_active: boolean; code: string | null }>
    >`
      SELECT id, legacy_shop_id, name, is_active, code
      FROM shops WHERE tenant_id = ${m.tenant_id}
      ORDER BY legacy_shop_id
    `;
    return { tenantId: m.tenant_id, shops };
  }


  async createShop(userId: string, tenantId: string, body: { name: string; code?: string }) {
    const m = await this.requireMembership(userId, tenantId);
    this.assertAdmin(m.role);
    if (!body.name?.trim()) throw new BadRequestException('name required');
    const legacy = randomUUID();
    const id = randomUUID();
    await this.prisma.$executeRaw`
      INSERT INTO shops (id, tenant_id, legacy_shop_id, name, code, is_active, created_at, updated_at)
      VALUES (${id}, ${m.tenant_id}, ${legacy}, ${body.name.trim()}, ${body.code ?? null}, true, NOW(), NOW())
    `;
    // Grant all OWNER/ADMIN memberships on this tenant access to the new shop
    await this.prisma.$executeRaw`
      INSERT INTO membership_shops (id, membership_id, shop_id, created_at)
      SELECT gen_random_uuid()::text, m.id, ${id}, NOW()
      FROM memberships m
      WHERE m.tenant_id = ${m.tenant_id}
        AND m.is_active = true
        AND m.role::text IN ('OWNER', 'ADMIN')
      ON CONFLICT DO NOTHING
    `;
    return { id, tenantId: m.tenant_id, legacyShopId: legacy, name: body.name.trim(), isActive: true };
  }

  async updateShop(
    userId: string,
    tenantId: string,
    shopId: string,
    body: { name?: string; isActive?: boolean },
  ) {
    const m = await this.requireMembership(userId, tenantId);
    this.assertAdmin(m.role);
    const existing = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM shops WHERE id = ${shopId} AND tenant_id = ${m.tenant_id} LIMIT 1
    `;
    if (!existing[0]) throw new NotFoundException('Shop not found');
    if (body.name?.trim()) {
      await this.prisma.$executeRaw`
        UPDATE shops SET name = ${body.name.trim()}, updated_at = NOW() WHERE id = ${shopId}
      `;
    }
    if (typeof body.isActive === 'boolean') {
      await this.prisma.$executeRaw`
        UPDATE shops SET is_active = ${body.isActive}, updated_at = NOW() WHERE id = ${shopId}
      `;
    }
    const [row] = await this.prisma.$queryRaw<
      Array<{ id: string; legacy_shop_id: string; name: string; is_active: boolean }>
    >`SELECT id, legacy_shop_id, name, is_active FROM shops WHERE id = ${shopId}`;
    return row;
  }
}
