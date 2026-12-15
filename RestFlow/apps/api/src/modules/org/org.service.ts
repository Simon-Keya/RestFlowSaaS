import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ControlPrismaService } from '../../../prisma/control-prisma.service';
import { randomUUID } from 'crypto';

const ADMIN_ROLES = new Set(['OWNER', 'ADMIN']);

@Injectable()
export class OrgService {
  constructor(
    private readonly controlPrisma: ControlPrismaService,
  ) {}

  private async requireMembership(userId: string, tenantId: string) {
    if (!tenantId?.trim()) throw new ForbiddenException('Active tenant selection required');
    const rows = await this.controlPrisma.$queryRaw<
      Array<{ membership_id: string; tenant_id: string; membership_role: string; tenant_name: string; tenant_status: string }>
    >`SELECT * FROM public.resolve_org_membership(${userId}, ${tenantId})`;
    if (!rows[0]) throw new ForbiddenException('No active tenant membership');
    return { ...rows[0], role: rows[0].membership_role };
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
    const rows = await this.controlPrisma.$queryRaw<
      Array<{ tenant_id: string; tenant_name: string; tenant_status: string; membership_role: string }>
    >`SELECT * FROM public.update_org_tenant_name(${userId}, ${m.tenant_id}, ${body.name.trim()})`;
    const updated = rows[0];
    if (!updated) throw new ForbiddenException('Tenant update was not authorized');
    return {
      id: updated.tenant_id,
      name: updated.tenant_name,
      status: updated.tenant_status,
      membershipRole: updated.membership_role,
    };
  }

  async listShops(userId: string, tenantId: string) {
    const m = await this.requireMembership(userId, tenantId);
    const shops = await this.controlPrisma.$queryRaw<
      Array<{ id: string; legacy_shop_id: string; name: string; is_active: boolean; code: string | null }>
    >`SELECT * FROM public.list_org_shops(${userId}, ${m.tenant_id})`;
    return { tenantId: m.tenant_id, shops };
  }


  async createShop(userId: string, tenantId: string, body: { name: string; code?: string }) {
    const m = await this.requireMembership(userId, tenantId);
    this.assertAdmin(m.role);
    if (!body.name?.trim()) throw new BadRequestException('name required');
    const rows = await this.controlPrisma.$queryRaw<
      Array<{ id: string; tenant_id: string; legacy_shop_id: string; name: string; is_active: boolean }>
    >`SELECT * FROM public.create_org_shop(
      ${userId}, ${m.tenant_id}, ${randomUUID()}, ${randomUUID()},
      ${body.name.trim()}, ${body.code ?? null}
    )`;
    const row = rows[0];
    if (!row) throw new Error('Shop creation returned no row');
    return { id: row.id, tenantId: row.tenant_id, legacyShopId: row.legacy_shop_id, name: row.name, isActive: row.is_active };
  }

  async updateShop(
    userId: string,
    tenantId: string,
    shopId: string,
    body: { name?: string; isActive?: boolean },
  ) {
    const m = await this.requireMembership(userId, tenantId);
    this.assertAdmin(m.role);
    const rows = await this.controlPrisma.$queryRaw<
      Array<{ id: string; legacy_shop_id: string; name: string; is_active: boolean }>
    >`SELECT * FROM public.update_org_shop(
      ${userId}, ${m.tenant_id}, ${shopId}, ${body.name?.trim() || null},
      ${typeof body.isActive === 'boolean' ? body.isActive : null}
    )`;
    const row = rows[0];
    if (!row) throw new NotFoundException('Shop not found');
    return row;
  }
}
