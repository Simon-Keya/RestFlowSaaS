import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MembershipRole, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { EventStoreService } from '../../core/event-store.service';
import type { AssignableRole } from './dto/change-role.dto';

const safeUserSelect = {
  id: true,
  email: true,
  name: true,
  role: true,
  shop_id: true,
  is_active: true,
  created_at: true,
  updated_at: true,
} satisfies Prisma.UserSelect;

export type SafeUser = Prisma.UserGetPayload<{ select: typeof safeUserSelect }>;

type Actor = {
  id: string;
  email?: string;
  role: string;
  shop_id: string;
  tenant_id: string;
};

const ALL_ROLES: AssignableRole[] = ['ADMIN', 'MANAGER', 'KITCHEN', 'POS'];

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventStore: EventStoreService,
  ) {}

  async findByEmail(email: string) {
    return this.prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() },
    });
  }

  async findByEmailSafe(email: string): Promise<SafeUser | null> {
    return this.prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() },
      select: safeUserSelect,
    });
  }

  async findById(id: string): Promise<SafeUser | null> {
    return this.prisma.user.findUnique({
      where: { id },
      select: safeUserSelect,
    });
  }


  async findByIdInTenant(id: string, tenantId: string): Promise<SafeUser | null> {
    return this.prisma.user.findFirst({
      where: { id, memberships: { some: { tenant_id: tenantId, is_active: true } } },
      select: safeUserSelect,
    });
  }

  async create(data: {
    email: string;
    name: string;
    password: string;
    shop_id: string;
    tenant_id: string;
    shop_uuid: string;
    membership_role?: MembershipRole;
  }): Promise<SafeUser> {
    const shopId = data.shop_id?.trim();
    const tenantId = data.tenant_id?.trim();
    const shopUuid = data.shop_uuid?.trim();
    if (!shopId || !tenantId || !shopUuid) {
      throw new BadRequestException('Tenant, branch and shop identifiers are required to create a member');
    }
    const shop = await this.prisma.shop.findFirst({
      where: {
        id: shopUuid,
        legacy_shop_id: shopId,
        tenant_id: tenantId,
        is_active: true,
      },
      select: { id: true },
    });
    if (!shop) throw new BadRequestException('Selected branch does not belong to the specified tenant');

    const role = data.membership_role ?? 'MANAGER';
    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: data.email.trim().toLowerCase(),
          name: data.name.trim(),
          password: data.password,
          shop_id: shopId,
          role: Role.KITCHEN,
        },
        select: safeUserSelect,
      });
      await tx.membership.create({
        data: {
          tenant_id: tenantId,
          user_id: created.id,
          role,
          is_active: true,
          shops: { create: { shop_id: shop.id } },
        },
      });
      return created;
    });
    return user;
  }

  async findAll(params?: {
    skip?: number;
    take?: number;
    shopId?: string;
    tenantId?: string;
    role?: string;
    search?: string;
  }): Promise<{ items: SafeUser[] }> {
    const where: Prisma.UserWhereInput = {};
    if (!params?.tenantId || !params?.shopId) {
      throw new BadRequestException('tenant and shop scope are required to list users');
    }
    where.memberships = {
      some: {
        tenant_id: params.tenantId,
        is_active: true,
        shops: {
          some: {
            shop: { is: { legacy_shop_id: params.shopId, is_active: true } },
          },
        },
      },
    };
    if (params?.role && ALL_ROLES.includes(params.role as AssignableRole)) {
      where.role = params.role as Role;
    }
    if (params?.search?.trim()) {
      const q = params.search.trim();
      where.OR = [
        { email: { contains: q, mode: 'insensitive' } },
        { name: { contains: q, mode: 'insensitive' } },
      ];
    }

    const items = await this.prisma.user.findMany({
      where,
      skip: params?.skip,
      take: params?.take ?? 100,
      orderBy: { created_at: 'desc' },
      select: safeUserSelect,
    });
    return { items };
  }

  /**
   * Michael product rule: only ADMIN may change user roles.
   * Route guard is also @Roles('ADMIN'); this is defense in depth.
   */
  canAssignRole(
    actorRole: string,
    _targetCurrentRole: string,
    _newRole: AssignableRole,
  ): boolean {
    return actorRole === 'ADMIN';
  }

  async changeRole(
    targetUserId: string,
    newRole: AssignableRole,
    actor: Actor,
  ): Promise<{
    success: true;
    userId: string;
    email: string;
    oldRole: string;
    newRole: string;
    message: string;
  }> {
    if (!ALL_ROLES.includes(newRole)) {
      throw new BadRequestException(`Invalid role: ${newRole}`);
    }

    if (!actor.tenant_id || !actor.shop_id) {
      throw new ForbiddenException('Active tenant and shop context required');
    }
    if (!this.canAssignRole(actor.role, '', newRole)) {
      throw new ForbiddenException('You cannot change user roles');
    }

    const membership = await this.prisma.membership.findFirst({
      where: {
        user_id: targetUserId,
        tenant_id: actor.tenant_id,
        is_active: true,
      },
      include: { user: true },
    });
    if (!membership) throw new NotFoundException('User is not an active member of this tenant');

    const oldRole = membership.role;
    if (actor.id === targetUserId && newRole === 'ADMIN' && oldRole !== 'ADMIN') {
      throw new ForbiddenException('You cannot promote yourself to ADMIN');
    }

    if (oldRole === newRole) {
      return {
        success: true,
        userId: membership.user.id,
        email: membership.user.email,
        oldRole,
        newRole,
        message: 'Membership role unchanged.',
      };
    }

    // Membership role is tenant-scoped authority. Do not mutate users.role,
    // which is a legacy global field and could affect another tenant.
    await this.prisma.membership.update({
      where: { id: membership.id },
      data: { role: newRole as MembershipRole },
    });

    try {
      await this.eventStore.appendEvent({
        event_type: 'user_role_changed',
        actor_user_id: actor.id,
        idempotency_key: `membership-role-${membership.id}-${newRole}-${Date.now()}`,
        payload: {
          shop_id: actor.shop_id,
          tenant_id: actor.tenant_id,
          target_user_id: membership.user.id,
          target_email: membership.user.email,
          old_role: oldRole,
          new_role: newRole,
          actor_user_id: actor.id,
          actor_email: actor.email ?? null,
        },
      });
    } catch {
      // Audit best-effort — membership role already updated
    }

    return {
      success: true,
      userId: membership.user.id,
      email: membership.user.email,
      oldRole,
      newRole,
      message: 'Role updated. User must log out and log in again.',
    };
  }
}
