-- Phase 1A backfill — IDEMPOTENT, NON-DESTRUCTIVE
-- Prerequisites: migration.sql applied (tenants, shops, memberships, membership_shops exist)
-- Does NOT modify Event, projections, or any operational shop_id values.
-- Safe to re-run: uses ON CONFLICT / NOT EXISTS guards.

-- ---------------------------------------------------------------------------
-- 1. Default tenant
-- ---------------------------------------------------------------------------
INSERT INTO "tenants" ("id", "name", "slug", "status", "created_at", "updated_at")
VALUES (
  '00000000-0000-4000-8000-000000000001',
  'Default Tenant',
  'default',
  'ACTIVE',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("slug") DO NOTHING;

-- Resolve tenant id (in case slug already existed with different id)
-- Subsequent statements use slug lookup via subquery.

-- ---------------------------------------------------------------------------
-- 2. Discover distinct legacy shop IDs from operational tables
--    and ensure a Shop row exists for each under the default tenant.
-- ---------------------------------------------------------------------------
WITH discovered AS (
  SELECT DISTINCT shop_id AS legacy_shop_id FROM "Event" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION
  SELECT DISTINCT shop_id FROM "users" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION
  SELECT DISTINCT shop_id FROM "InventoryProjection" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION
  SELECT DISTINCT shop_id FROM "InventoryBatch" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION
  SELECT DISTINCT shop_id FROM "InventoryMovement" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION
  SELECT DISTINCT shop_id FROM "ProductionInput" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION
  SELECT DISTINCT shop_id FROM "VarianceBatch" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION
  SELECT DISTINCT shop_id FROM "WasteProjection" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION
  SELECT DISTINCT shop_id FROM "SalesProjection" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION
  SELECT DISTINCT shop_id FROM "CatalogMenuItem" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION
  SELECT DISTINCT shop_id FROM "MenuCategory" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION
  SELECT DISTINCT shop_id FROM "Combo" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION
  SELECT DISTINCT shop_id FROM "MenuCatalogProjection" WHERE shop_id IS NOT NULL AND shop_id <> ''
),
tenant AS (
  SELECT id FROM "tenants" WHERE slug = 'default' LIMIT 1
)
INSERT INTO "shops" ("id", "tenant_id", "legacy_shop_id", "name", "code", "is_active", "created_at", "updated_at")
SELECT
  gen_random_uuid()::text,
  (SELECT id FROM tenant),
  d.legacy_shop_id,
  CASE WHEN d.legacy_shop_id = '1' THEN 'Main Branch' ELSE 'Shop ' || d.legacy_shop_id END,
  d.legacy_shop_id,
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM discovered d
WHERE NOT EXISTS (
  SELECT 1 FROM "shops" s WHERE s.legacy_shop_id = d.legacy_shop_id
);

-- Ensure at least shop "1" exists even if tables are empty (fresh env)
INSERT INTO "shops" ("id", "tenant_id", "legacy_shop_id", "name", "code", "is_active", "created_at", "updated_at")
SELECT
  gen_random_uuid()::text,
  t.id,
  '1',
  'Main Branch',
  '1',
  true,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "tenants" t
WHERE t.slug = 'default'
  AND NOT EXISTS (SELECT 1 FROM "shops" s WHERE s.legacy_shop_id = '1');

-- ---------------------------------------------------------------------------
-- 3. Memberships from existing users
--    Role mapping: ADMIN→OWNER, MANAGER→MANAGER, KITCHEN→KITCHEN, POS→POS
--    Users without a clear role → flagged by verification queries (VIEWER fallback)
-- ---------------------------------------------------------------------------
INSERT INTO "memberships" ("id", "tenant_id", "user_id", "role", "is_active", "created_at", "updated_at")
SELECT
  gen_random_uuid()::text,
  t.id,
  u.id,
  CASE u.role::text
    WHEN 'ADMIN' THEN 'OWNER'::"MembershipRole"
    WHEN 'MANAGER' THEN 'MANAGER'::"MembershipRole"
    WHEN 'KITCHEN' THEN 'KITCHEN'::"MembershipRole"
    WHEN 'POS' THEN 'POS'::"MembershipRole"
    ELSE 'VIEWER'::"MembershipRole"
  END,
  COALESCE(u.is_active, true),
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "users" u
CROSS JOIN "tenants" t
WHERE t.slug = 'default'
  AND NOT EXISTS (
    SELECT 1 FROM "memberships" m
    WHERE m.tenant_id = t.id AND m.user_id = u.id
  );

-- ---------------------------------------------------------------------------
-- 4. MembershipShop grants: each membership gets access to the shop matching
--    the user's current users.shop_id (legacy preferred shop).
-- ---------------------------------------------------------------------------
INSERT INTO "membership_shops" ("id", "membership_id", "shop_id", "created_at")
SELECT
  gen_random_uuid()::text,
  m.id,
  s.id,
  CURRENT_TIMESTAMP
FROM "memberships" m
JOIN "users" u ON u.id = m.user_id
JOIN "shops" s ON s.legacy_shop_id = COALESCE(NULLIF(u.shop_id, ''), '1')
JOIN "tenants" t ON t.id = m.tenant_id AND t.slug = 'default'
WHERE NOT EXISTS (
  SELECT 1 FROM "membership_shops" ms
  WHERE ms.membership_id = m.id AND ms.shop_id = s.id
);

-- OWNER/ADMIN memberships: grant all shops under default tenant (single-tenant bootstrap)
INSERT INTO "membership_shops" ("id", "membership_id", "shop_id", "created_at")
SELECT
  gen_random_uuid()::text,
  m.id,
  s.id,
  CURRENT_TIMESTAMP
FROM "memberships" m
JOIN "shops" s ON s.tenant_id = m.tenant_id
WHERE m.role IN ('OWNER', 'ADMIN')
  AND m.is_active = true
  AND NOT EXISTS (
    SELECT 1 FROM "membership_shops" ms
    WHERE ms.membership_id = m.id AND ms.shop_id = s.id
  );
