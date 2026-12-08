// apps/api/src/modules/auth/auth.service.ts
import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import type { RegisterDto } from './dto/register.dto';

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async validateUser(email: string, password: string) {
    const user = await this.usersService.findByEmail(email);
    if (!user) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const { password: _, ...result } = user;
    return result;
  }

  async login(email: string, password: string) {
    const user = await this.validateUser(email, password);
    const memberships = await this.prisma.$queryRaw<Array<{
      role: string;
      tenant_id: string;
      legacy_shop_id: string;
    }>>`
      SELECT m.role::text AS role, m.tenant_id, s.legacy_shop_id
      FROM memberships m
      JOIN tenants t ON t.id = m.tenant_id AND t.status = 'ACTIVE'
      JOIN membership_shops ms ON ms.membership_id = m.id
      JOIN shops s ON s.id = ms.shop_id AND s.is_active = true
      WHERE m.user_id = ${user.id} AND m.is_active = true
      ORDER BY CASE WHEN s.legacy_shop_id = ${user.shop_id ?? ''} THEN 0 ELSE 1 END,
               m.created_at ASC, s.created_at ASC
      LIMIT 1
    `;
    const membership = memberships[0];
    if (!membership?.legacy_shop_id) {
      throw new UnauthorizedException('Account has no active tenant membership');
    }
    const shopId = membership.legacy_shop_id;
    const role = membership.role === 'OWNER' ? 'ADMIN' : membership.role;
    const payload = {
      sub: user.id,
      email: user.email,
      role,
      shop_id: shopId,
      tenant_id: membership.tenant_id,
    };
    return {
      access_token: this.jwtService.sign(payload),
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role,
        shopId,
        shop_id: shopId,
        tenant_id: membership.tenant_id,
      },
    };
  }

  async register(data: RegisterDto) {
    const email = data.email.toLowerCase().trim();
    const existing = await this.usersService.findByEmail(email);
    if (existing) {
      throw new BadRequestException('Email already registered');
    }

    const hashedPassword = await bcrypt.hash(data.password, 10);
    const tenantId = randomUUID();
    const shopId = randomUUID();
    // Legacy operational shop IDs are globally unique during the migration.
    // Generate an explicit identifier per new branch; never reuse shop "1".
    const legacyShopId = randomUUID();
    const now = new Date();
    const workspaceName = `${data.name.trim()}'s Workspace`;

    try {
      const user = await this.prisma.$transaction(async (tx) => {
        const createdUser = await tx.user.create({
          data: {
            email,
            password: hashedPassword,
            name: data.name.trim(),
            role: 'ADMIN',
            shop_id: legacyShopId,
          },
        });

        await tx.tenant.create({
          data: {
            id: tenantId,
            name: workspaceName,
            slug: `workspace-${tenantId.replace(/-/g, '')}`,
            status: 'ACTIVE',
            created_at: now,
            updated_at: now,
          },
        });

        await tx.shop.create({
          data: {
            id: shopId,
            tenant_id: tenantId,
            legacy_shop_id: legacyShopId,
            name: 'Main Branch',
            code: 'MAIN',
            is_active: true,
            created_at: now,
            updated_at: now,
          },
        });

        const membership = await tx.membership.create({
          data: {
            tenant_id: tenantId,
            user_id: createdUser.id,
            role: 'OWNER',
            is_active: true,
            shops: { create: { shop_id: shopId } },
          },
        });

        if (!membership.id) {
          throw new Error('Owner membership creation failed');
        }
        return createdUser;
      });

      const payload = {
        sub: user.id,
        email: user.email,
        role: user.role,
        shop_id: legacyShopId,
      };
      return {
        access_token: this.jwtService.sign(payload),
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          shopId: legacyShopId,
          shop_id: legacyShopId,
        },
      };
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
        throw new BadRequestException('Email already registered');
      }
      throw error;
    }
  }
}