import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ControlPrismaService } from '../../../prisma/control-prisma.service';

const ADMIN_ROLES = new Set(['OWNER', 'ADMIN']);

@Injectable()
export class TeamService {
  constructor(private readonly controlPrisma: ControlPrismaService) {}

  private async requireAdmin(userId: string, tenantId: string) {
    if (!tenantId?.trim()) throw new ForbiddenException('Active tenant selection required');
    const rows = await this.controlPrisma.$queryRaw<
      Array<{ membership_id: string; tenant_id: string; membership_role: string }>
    >`SELECT membership_id, tenant_id, membership_role
       FROM public.resolve_org_membership(${userId}, ${tenantId})`;
    if (!rows[0]) throw new ForbiddenException('No membership');
    if (!ADMIN_ROLES.has(rows[0].membership_role)) throw new ForbiddenException('OWNER or ADMIN required');
    return { ...rows[0], role: rows[0].membership_role };
  }

  async listMembers(userId: string, tenantId: string) {
    const m = await this.requireAdmin(userId, tenantId);
    const members = await this.controlPrisma.$queryRaw<
      Array<{ membership_id: string; user_id: string; email: string; name: string | null; role: string; is_active: boolean; shop_ids: string | null; legacy_shop_ids: string | null }>
    >`SELECT * FROM public.list_org_team_members(${userId}, ${m.tenant_id})`;
    return { tenantId: m.tenant_id, members: members.map((row) => ({
      membershipId: row.membership_id, userId: row.user_id, email: row.email, name: row.name,
      role: row.role, isActive: row.is_active,
      shopIds: row.shop_ids ? row.shop_ids.split(',') : [],
      legacyShopIds: row.legacy_shop_ids ? row.legacy_shop_ids.split(',') : [],
    })) };
  }

  async invite(userId: string, tenantId: string, body: { email: string; role: string; shopIds?: string[]; legacyShopIds?: string[] }) {
    const m = await this.requireAdmin(userId, tenantId);
    const email = body.email?.trim().toLowerCase();
    if (!email) throw new BadRequestException('email required');
    const role = (body.role || 'MANAGER').toUpperCase();
    const allowed = ['OWNER', 'ADMIN', 'MANAGER', 'KITCHEN', 'POS', 'VIEWER'];
    if (!allowed.includes(role)) throw new BadRequestException('invalid role');
    const rows = await this.controlPrisma.$queryRaw<
      Array<{ membership_id: string; user_id: string; role: string; shop_ids: string[] }>
    >`SELECT * FROM public.invite_org_member(
      ${userId}, ${m.tenant_id}, ${email}, ${role},
      ${body.shopIds?.length ? body.shopIds : null}::text[],
      ${body.legacyShopIds?.length ? body.legacyShopIds : null}::text[]
    )`;
    const row = rows[0];
    if (!row) throw new Error('Membership invitation returned no row');
    return { membershipId: row.membership_id, userId: row.user_id, role: row.role, shopIds: row.shop_ids };
  }

  async patchMembership(userId: string, tenantId: string, membershipId: string, body: { role?: string; isActive?: boolean }) {
    const m = await this.requireAdmin(userId, tenantId);
    const role = body.role?.toUpperCase() ?? null;
    const allowed = ['OWNER', 'ADMIN', 'MANAGER', 'KITCHEN', 'POS', 'VIEWER'];
    if (role && !allowed.includes(role)) throw new BadRequestException('invalid role');
    if (role === 'OWNER' && m.role !== 'OWNER') throw new ForbiddenException('Only an OWNER may grant OWNER membership');
    const rows = await this.controlPrisma.$queryRaw<Array<{ patch_org_membership: boolean }>>`
      SELECT public.patch_org_membership(
        ${userId}, ${m.tenant_id}, ${membershipId}, ${role},
        ${typeof body.isActive === 'boolean' ? body.isActive : null}
      )`;
    if (!rows[0]?.patch_org_membership) throw new NotFoundException('Membership not found');
    return { ok: true, membershipId };
  }

  async putShops(userId: string, tenantId: string, membershipId: string, body: { shopIds: string[] }) {
    const m = await this.requireAdmin(userId, tenantId);
    const requested = [...new Set(body.shopIds || [])];
    if (requested.length === 0) throw new BadRequestException('At least one active branch grant is required');
    const rows = await this.controlPrisma.$queryRaw<Array<{ replace_org_membership_shops: string[] }>>`
      SELECT public.replace_org_membership_shops(${userId}, ${m.tenant_id}, ${membershipId}, ${requested}::text[])`;
    const shopIds = rows[0]?.replace_org_membership_shops;
    if (!shopIds) throw new NotFoundException('Membership not found');
    return { ok: true, membershipId, shopIds };
  }
}
