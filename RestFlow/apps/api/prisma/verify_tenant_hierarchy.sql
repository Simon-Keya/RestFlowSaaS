-- Phase 1A verification — CORRECTED 2026-11-06
-- Discovery set MUST match backfill_tenant_hierarchy.sql (Nest Prisma shop-scoped tables).

-- 1. Every discovered legacy shop_id maps to exactly one Shop
WITH discovered AS (
  SELECT DISTINCT shop_id AS legacy_shop_id FROM "Event" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION SELECT DISTINCT shop_id FROM "users" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION SELECT DISTINCT shop_id FROM "InventoryProjection" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION SELECT DISTINCT shop_id FROM "InventoryBatch" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION SELECT DISTINCT shop_id FROM "InventoryMovement" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION SELECT DISTINCT shop_id FROM "ProductionInput" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION SELECT DISTINCT shop_id FROM "VarianceBatch" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION SELECT DISTINCT shop_id FROM "WasteProjection" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION SELECT DISTINCT shop_id FROM "SalesProjection" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION SELECT DISTINCT shop_id FROM "CatalogMenuItem" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION SELECT DISTINCT shop_id FROM "MenuCategory" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION SELECT DISTINCT shop_id FROM "Combo" WHERE shop_id IS NOT NULL AND shop_id <> ''
  UNION SELECT DISTINCT shop_id FROM "MenuCatalogProjection" WHERE shop_id IS NOT NULL AND shop_id <> ''
)
SELECT d.legacy_shop_id AS unmapped_or_ambiguous, COUNT(s.id) AS shop_rows
FROM discovered d
LEFT JOIN "shops" s ON s.legacy_shop_id = d.legacy_shop_id
GROUP BY d.legacy_shop_id
HAVING COUNT(s.id) <> 1;

-- 2. Shop → Tenant FK integrity
SELECT s.id, s.legacy_shop_id
FROM "shops" s
LEFT JOIN "tenants" t ON t.id = s.tenant_id
WHERE t.id IS NULL;

-- 3. Membership → User + Tenant
SELECT m.id FROM "memberships" m
LEFT JOIN "users" u ON u.id = m.user_id
LEFT JOIN "tenants" t ON t.id = m.tenant_id
WHERE u.id IS NULL OR t.id IS NULL;

-- 4. Cross-tenant MembershipShop (MUST be 0)
SELECT ms.id, m.tenant_id AS membership_tenant, s.tenant_id AS shop_tenant
FROM "membership_shops" ms
JOIN "memberships" m ON m.id = ms.membership_id
JOIN "shops" s ON s.id = ms.shop_id
WHERE m.tenant_id <> s.tenant_id;

-- 5. Users missing default-tenant membership
SELECT u.id, u.email, u.role::text, u.shop_id
FROM "users" u
WHERE NOT EXISTS (
  SELECT 1 FROM "memberships" m
  JOIN "tenants" t ON t.id = m.tenant_id AND t.slug = 'default'
  WHERE m.user_id = u.id
);

-- 6. Users with null/empty shop_id (informational)
SELECT u.id, u.email, u.role::text, u.shop_id
FROM "users" u
WHERE u.shop_id IS NULL OR btrim(u.shop_id) = '';

-- 7. Users whose shop_id does not resolve to a Shop
SELECT u.id, u.email, u.shop_id
FROM "users" u
WHERE u.shop_id IS NOT NULL AND btrim(u.shop_id) <> ''
  AND NOT EXISTS (SELECT 1 FROM "shops" s WHERE s.legacy_shop_id = u.shop_id);

-- 8. Active memberships with zero shop grants
SELECT m.id, m.user_id, m.role::text
FROM "memberships" m
WHERE m.is_active = true
  AND NOT EXISTS (SELECT 1 FROM "membership_shops" ms WHERE ms.membership_id = m.id);

-- 9. Duplicate legacy_shop_id
SELECT legacy_shop_id, COUNT(*) FROM "shops" GROUP BY legacy_shop_id HAVING COUNT(*) > 1;


-- 9. Users whose declared legacy shop is not granted by any active membership.
SELECT u.id, u.email, u.shop_id
FROM "users" u
WHERE u.shop_id IS NOT NULL AND btrim(u.shop_id) <> ''
  AND NOT EXISTS (
    SELECT 1
    FROM "memberships" m
    JOIN "membership_shops" ms ON ms.membership_id = m.id
    JOIN "shops" s ON s.id = ms.shop_id
    WHERE m.user_id = u.id AND m.is_active = true
      AND s.legacy_shop_id = u.shop_id AND s.is_active = true
  );

-- 10. Grants to inactive shops (informational)
SELECT ms.id, s.legacy_shop_id, s.is_active
FROM "membership_shops" ms
JOIN "shops" s ON s.id = ms.shop_id
WHERE s.is_active = false;

-- 11. Counts — compare to pre-migration baseline externally
SELECT 'Event' AS tbl, COUNT(*)::bigint AS n FROM "Event"
UNION ALL SELECT 'users', COUNT(*) FROM "users"
UNION ALL SELECT 'InventoryProjection', COUNT(*) FROM "InventoryProjection"
UNION ALL SELECT 'InventoryBatch', COUNT(*) FROM "InventoryBatch"
UNION ALL SELECT 'InventoryMovement', COUNT(*) FROM "InventoryMovement"
UNION ALL SELECT 'ProductionInput', COUNT(*) FROM "ProductionInput"
UNION ALL SELECT 'VarianceBatch', COUNT(*) FROM "VarianceBatch"
UNION ALL SELECT 'WasteProjection', COUNT(*) FROM "WasteProjection"
UNION ALL SELECT 'SalesProjection', COUNT(*) FROM "SalesProjection"
UNION ALL SELECT 'CatalogMenuItem', COUNT(*) FROM "CatalogMenuItem"
UNION ALL SELECT 'MenuCategory', COUNT(*) FROM "MenuCategory"
UNION ALL SELECT 'Combo', COUNT(*) FROM "Combo"
UNION ALL SELECT 'MenuCatalogProjection', COUNT(*) FROM "MenuCatalogProjection"
UNION ALL SELECT 'tenants', COUNT(*) FROM "tenants"
UNION ALL SELECT 'shops', COUNT(*) FROM "shops"
UNION ALL SELECT 'memberships', COUNT(*) FROM "memberships"
UNION ALL SELECT 'membership_shops', COUNT(*) FROM "membership_shops";

-- 12. Historical shop_id values still present on Event (preservation check)
SELECT shop_id, COUNT(*) FROM "Event" GROUP BY shop_id ORDER BY COUNT(*) DESC LIMIT 20;
