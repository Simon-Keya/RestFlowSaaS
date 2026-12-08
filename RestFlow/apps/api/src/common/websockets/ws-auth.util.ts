import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Socket } from 'socket.io';
import type { PrismaService } from '../../../prisma/prisma.service';

export type WsUserPayload = {
  sub: string;
  email?: string;
  role?: string;
  shop_id?: string;
  [key: string]: unknown;
};

export type WsShopScope = {
  shopId: string;
  tenantId: string;
  membershipId: string;
  role: string;
};

/** Extract and verify a JWT from Socket.IO auth/header data. */
export function authenticateWsClient(
  client: Socket,
  jwtService: JwtService,
  configService?: ConfigService,
): WsUserPayload {
  const raw =
    client.handshake.auth?.token ||
    client.handshake.headers?.authorization;

  const token =
    typeof raw === 'string' && raw.startsWith('Bearer ')
      ? raw.slice(7)
      : typeof raw === 'string'
        ? raw
        : null;

  if (!token) throw new UnauthorizedException('No token provided');

  const secret =
    configService?.get<string>('jwt.secret') ||
    configService?.get<string>('JWT_SECRET');

  const payload = secret
    ? (jwtService.verify(token, { secret }) as WsUserPayload)
    : (jwtService.verify(token) as WsUserPayload);

  if (!payload?.sub) throw new UnauthorizedException('Invalid token payload');
  client.data.user = payload;
  return payload;
}

/** Resolve a Socket.IO room only after checking active tenant membership. */
export async function authorizeWsShop(
  prisma: PrismaService,
  userId: string,
  requestedShopId: string,
): Promise<WsShopScope> {
  const shopId = requestedShopId?.trim();
  if (!userId || !shopId) throw new ForbiddenException('Active shop selection required');

  const membership = await prisma.membership.findFirst({
    where: {
      user_id: userId,
      is_active: true,
      tenant: { is: { status: 'ACTIVE' } },
      shops: {
        some: {
          shop: { is: { legacy_shop_id: shopId, is_active: true } },
        },
      },
    },
    include: {
      tenant: true,
      shops: {
        where: { shop: { is: { legacy_shop_id: shopId, is_active: true } } },
        include: { shop: true },
      },
    },
  });

  const shop = membership?.shops?.[0]?.shop;
  if (
    !membership ||
    !shop ||
    membership.tenant.status !== 'ACTIVE' ||
    shop.tenant_id !== membership.tenant_id
  ) {
    throw new ForbiddenException('Socket shop access denied');
  }

  return {
    shopId: shop.legacy_shop_id,
    tenantId: membership.tenant_id,
    membershipId: membership.id,
    role: membership.role,
  };
}

export function wsRoleToUserRole(role: string): string {
  switch (role.toUpperCase()) {
    case 'OWNER':
    case 'ADMIN':
      return 'ADMIN';
    case 'MANAGER':
    case 'KITCHEN':
    case 'POS':
    case 'VIEWER':
      return role.toUpperCase();
    default:
      return '';
  }
}

function isProductionEnvironment(): boolean {
  return [process.env.NODE_ENV, process.env.APP_ENV]
    .some((value) => value?.trim().toLowerCase() === 'production');
}

export function wsCorsOrigin(): string[] | boolean {
  const raw = process.env.CORS_ORIGIN?.trim();
  if (!raw) return isProductionEnvironment() ? false : true;
  if (raw === '*') return isProductionEnvironment() ? false : true;
  return raw.split(',').map((origin) => origin.trim()).filter(Boolean);
}

/** Socket.IO's CORS option does not cover WebSocket upgrades; enforce Origin here too. */
export function isWsOriginAllowed(origin?: string): boolean {
  if (!origin) return true; // native/non-browser clients may omit Origin
  const raw = process.env.CORS_ORIGIN?.trim();
  if (!raw || raw === '*') return !isProductionEnvironment();
  return raw.split(',').map((value) => value.trim()).includes(origin);
}
