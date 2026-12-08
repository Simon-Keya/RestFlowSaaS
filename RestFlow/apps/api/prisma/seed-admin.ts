/**
 * One-off bootstrap: promote or create an ADMIN account and ensure that a newly
 * created account receives an isolated tenant, main branch and owner grant.
 * Usage (from apps/api):
 *   BOOTSTRAP_ADMIN_EMAIL=you@company.com BOOTSTRAP_ADMIN_PASSWORD='...' npx ts-node prisma/seed-admin.ts
 *
 * Refuses production unless ALLOW_ADMIN_SEED=true.
 */
import { Prisma, PrismaClient, Role } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';

const prisma = new PrismaClient();

async function createWorkspaceForUser(
  tx: Prisma.TransactionClient,
  userId: string,
  name: string,
  existingLegacyShopId?: string,
) {
  if (existingLegacyShopId) {
    const existingShop = await tx.shop.findUnique({
      where: { legacy_shop_id: existingLegacyShopId },
    });
    if (existingShop?.is_active) {
      const membership = await tx.membership.upsert({
        where: {
          tenant_id_user_id: {
            tenant_id: existingShop.tenant_id,
            user_id: userId,
          },
        },
        create: {
          tenant_id: existingShop.tenant_id,
          user_id: userId,
          role: 'OWNER',
          is_active: true,
        },
        update: { role: 'OWNER', is_active: true },
      });
      await tx.membershipShop.deleteMany({ where: { membership_id: membership.id } });
      await tx.membershipShop.create({
        data: { membership_id: membership.id, shop_id: existingShop.id },
      });
      return existingLegacyShopId;
    }
  }

  const tenantId = randomUUID();
  const shopId = randomUUID();
  const legacyShopId = randomUUID();
  const now = new Date();
  await tx.tenant.create({
    data: {
      id: tenantId,
      name: `${name}'s Workspace`,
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
  await tx.membership.create({
    data: {
      tenant_id: tenantId,
      user_id: userId,
      role: 'OWNER',
      is_active: true,
      shops: { create: { shop_id: shopId } },
    },
  });
  await tx.user.update({
    where: { id: userId },
    data: { shop_id: legacyShopId },
  });
  return legacyShopId;
}

async function main() {
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  const allowProd = process.env.ALLOW_ADMIN_SEED === 'true';

  if (process.env.NODE_ENV === 'production' && !allowProd) {
    console.error('Refusing to run in production without ALLOW_ADMIN_SEED=true');
    process.exit(1);
  }
  if (!email) {
    console.error('Set BOOTSTRAP_ADMIN_EMAIL');
    process.exit(1);
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: existing.id },
        data: { role: Role.ADMIN, is_active: true },
      });
      const membershipCount = await tx.membership.count({
        where: { user_id: existing.id, is_active: true },
      });
      const shopId = membershipCount > 0
        ? existing.shop_id
        : await createWorkspaceForUser(tx, existing.id, existing.name, existing.shop_id);
      return { updated, shopId };
    });
    console.log(`Updated ${email} → ADMIN; active membership scope ${result.shopId}`);
    return;
  }

  if (!password || password.length < 8) {
    console.error('User missing; set BOOTSTRAP_ADMIN_PASSWORD (min 8 chars)');
    process.exit(1);
  }

  const hash = await bcrypt.hash(password, 10);
  const userId = randomUUID();
  const legacyShopId = randomUUID();
  await prisma.$transaction(async (tx) => {
    await tx.user.create({
      data: {
        id: userId,
        email,
        password: hash,
        name: 'Admin',
        role: Role.ADMIN,
        shop_id: legacyShopId,
      },
    });
    await createWorkspaceForUser(tx, userId, 'Admin');
  });
  console.log(`Created ADMIN ${email} with an isolated owner workspace`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
