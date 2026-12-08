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
export class TeamService {
  constructor(private readonly prisma: PrismaService) {}

  private async requireAdmin(userId: string, tenantId: string) {
    if (!tenantId?.trim()) throw new ForbiddenException('Active tenant selection required');
    const rows = await this.prisma.$queryRaw<
      Array<{ membership_id: string; tenant_id: string; role: string }>
    >`
      SELECT m.id AS membership_id, m.tenant_id, m.role::text AS role
      FROM memberships m
      JOIN tenants t ON t.id = m.tenant_id
      WHERE m.user_id = ${userId} AND m.tenant_id = ${tenantId}
        AND m.is_active = true AND t.status = 'ACTIVE'
      LIMIT 1
    `;
    if (!rows[0]) throw new ForbiddenException('No membership');
    if (!ADMIN_ROLES.has(rows[0].role)) throw new ForbiddenException('OWNER or ADMIN required');
    return rows[0];
  }

  async listMembers(userId: string, tenantId: string) {
    const m = await this.requireAdmin(userId, tenantId);
    const members = await this.prisma.$queryRaw<
      Array<{
        membership_id: string;
        user_id: string;
        email: string;
        name: string | null;
        role: string;
        is_active: boolean;
        shop_ids: string | null;
        legacy_shop_ids: string | null;
      }>
    >`
      SELECT m.id AS membership_id, m.user_id, u.email, u.name,
             m.role::text AS role, m.is_active,
             string_agg(s.id, ',') AS shop_ids,
             string_agg(s.legacy_shop_id, ',') AS legacy_shop_ids
      FROM memberships m
      JOIN users u ON u.id = m.user_id
      LEFT JOIN membership_shops ms ON ms.membership_id = m.id
      LEFT JOIN shops s ON s.id = ms.shop_id
      WHERE m.tenant_id = ${m.tenant_id}
      GROUP BY m.id, m.user_id, u.email, u.name, m.role, m.is_active
      ORDER BY m.created_at
    `;
    return {
      tenantId: m.tenant_id,
      members: members.map((row) => ({
        membershipId: row.membership_id,
        userId: row.user_id,
        email: row.email,
        name: row.name,
        role: row.role,
        isActive: row.is_active,
        shopIds: row.shop_ids ? row.shop_ids.split(',') : [],
        legacyShopIds: row.legacy_shop_ids ? row.legacy_shop_ids.split(',') : [],
      })),
    };
  }

  async invite(
    userId: string,
    tenantId: string,
    body: { email: string; role: string; shopIds?: string[]; legacyShopIds?: string[] },
  ) {
    const m = await this.requireAdmin(userId, tenantId);
    const email = body.email?.trim().toLowerCase();
    if (!email) throw new BadRequestException('email required');
    const role = (body.role || 'MANAGER').toUpperCase();
    const allowed = ['OWNER', 'ADMIN', 'MANAGER', 'KITCHEN', 'POS', 'VIEWER'];
    if (!allowed.includes(role)) throw new BadRequestException('invalid role');
    if (role === 'OWNER' && m.role !== 'OWNER') {
      throw new ForbiddenException('Only an OWNER may grant OWNER membership');
    }

    const users = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM users WHERE lower(email) = ${email} LIMIT 1
    `;
    if (!users[0]) {
      throw new BadRequestException(
        'User must register first (invite-by-email for new users is a separate onboarding workflow)',
      );
    }
    const targetUserId = users[0].id;
    const existingMembership = await this.prisma.$queryRaw<Array<{ id: string; role: string }>>`
      SELECT id, role::text AS role FROM memberships
      WHERE tenant_id = ${m.tenant_id} AND user_id = ${targetUserId}
      LIMIT 1
    `;
    if (existingMembership[0]?.role === 'OWNER' && m.role !== 'OWNER') {
      throw new ForbiddenException('Only an OWNER may change another OWNER membership');
    }

    let shopUuids: string[] = [];
    if (body.shopIds?.length) {
      const requested = [...new Set(body.shopIds)];
      const found = await this.prisma.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM shops
        WHERE tenant_id = ${m.tenant_id} AND is_active = true AND id = ANY(${requested})
      `;
      if (found.length !== requested.length) {
        throw new BadRequestException('One or more selected shops are outside this tenant or inactive');
      }
      shopUuids = found.map((row) => row.id);
    } else if (body.legacyShopIds?.length) {
      const requested = [...new Set(body.legacyShopIds)];
      const found = await this.prisma.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM shops
        WHERE tenant_id = ${m.tenant_id} AND is_active = true
          AND legacy_shop_id = ANY(${requested})
      `;
      if (found.length !== requested.length) {
        throw new BadRequestException('One or more selected branches are outside this tenant or inactive');
      }
      shopUuids = found.map((row) => row.id);
    } else {
      const all = await this.prisma.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM shops WHERE tenant_id = ${m.tenant_id} AND is_active = true
      `;
      shopUuids = all.map((row) => row.id);
    }
    if (shopUuids.length === 0) {
      throw new BadRequestException('At least one active branch is required for membership');
    }

    const membershipId = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        INSERT INTO memberships (id, tenant_id, user_id, role, is_active, created_at, updated_at)
        VALUES (${randomUUID()}, ${m.tenant_id}, ${targetUserId}, ${role}::"MembershipRole", true, NOW(), NOW())
        ON CONFLICT (tenant_id, user_id) DO UPDATE
          SET role = EXCLUDED.role, is_active = true, updated_at = NOW()
        RETURNING id
      `;
      const id = rows[0]?.id;
      if (!id) throw new Error('Membership upsert returned no ID');
      await tx.$executeRaw`DELETE FROM membership_shops WHERE membership_id = ${id}`;
      for (const shopUuid of shopUuids) {
        await tx.$executeRaw`
          INSERT INTO membership_shops (id, membership_id, shop_id, created_at)
          VALUES (${randomUUID()}, ${id}, ${shopUuid}, NOW())
        `;
      }
      return id;
    });

    return { membershipId, userId: targetUserId, role, shopIds: shopUuids };
  }

  async patchMembership(
    userId: string,
    tenantId: string,
    membershipId: string,
    body: { role?: string; isActive?: boolean },
  ) {
    const m = await this.requireAdmin(userId, tenantId);
    const [row] = await this.prisma.$queryRaw<Array<{ id: string; role: string; is_active: boolean }>>`
      SELECT id, role::text AS role, is_active FROM memberships
      WHERE id = ${membershipId} AND tenant_id = ${m.tenant_id}
    `;
    if (!row) throw new NotFoundException('Membership not found');
    if (row.role === 'OWNER' && m.role !== 'OWNER') {
      throw new ForbiddenException('Only an OWNER may change another OWNER membership');
    }
    if (body.role) {
      const nextRole = body.role.toUpperCase();
      const allowed = ['OWNER', 'ADMIN', 'MANAGER', 'KITCHEN', 'POS', 'VIEWER'];
      if (!allowed.includes(nextRole)) throw new BadRequestException('invalid role');
      if (nextRole === 'OWNER' && m.role !== 'OWNER') {
        throw new ForbiddenException('Only an OWNER may grant OWNER membership');
      }
      if (row.role === 'OWNER' && nextRole !== 'OWNER') {
        const ownerCount = await this.prisma.membership.count({
          where: { tenant_id: m.tenant_id, role: 'OWNER', is_active: true },
        });
        if (ownerCount <= 1) throw new ForbiddenException('A tenant must retain at least one active OWNER');
      }
      await this.prisma.$executeRaw`
        UPDATE memberships SET role = ${nextRole}::"MembershipRole", updated_at = NOW()
        WHERE id = ${membershipId}
      `;
    }
    if (body.isActive === false && row.role === 'OWNER') {
      const ownerCount = await this.prisma.membership.count({
        where: { tenant_id: m.tenant_id, role: 'OWNER', is_active: true },
      });
      if (ownerCount <= 1) throw new ForbiddenException('A tenant must retain at least one active OWNER');
    }
    if (typeof body.isActive === 'boolean') {
      await this.prisma.$executeRaw`
        UPDATE memberships SET is_active = ${body.isActive}, updated_at = NOW()
        WHERE id = ${membershipId}
      `;
    }
    return { ok: true, membershipId };
  }

  async putShops(userId: string, tenantId: string, membershipId: string, body: { shopIds: string[] }) {
    const m = await this.requireAdmin(userId, tenantId);
    const [row] = await this.prisma.$queryRaw<Array<{ id: string; role: string }>>`
      SELECT id, role::text AS role FROM memberships
      WHERE id = ${membershipId} AND tenant_id = ${m.tenant_id}
    `;
    if (!row) throw new NotFoundException('Membership not found');
    if (row.role === 'OWNER' && m.role !== 'OWNER') {
      throw new ForbiddenException('Only an OWNER may change another OWNER branch grants');
    }
    const requested = [...new Set(body.shopIds || [])];
    if (requested.length === 0) throw new BadRequestException('At least one active branch grant is required');
    const found = requested.length
      ? await this.prisma.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM shops
          WHERE tenant_id = ${m.tenant_id} AND is_active = true
            AND id = ANY(${requested})
        `
      : [];
    if (found.length !== requested.length) {
      throw new BadRequestException('One or more selected shops are outside this tenant or inactive');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`DELETE FROM membership_shops WHERE membership_id = ${membershipId}`;
      for (const row of found) {
        await tx.$executeRaw`
          INSERT INTO membership_shops (id, membership_id, shop_id, created_at)
          VALUES (${randomUUID()}, ${membershipId}, ${row.id}, NOW())
        `;
      }
    });
    return { ok: true, membershipId, shopIds: found.map((row) => row.id) };
  }
}
