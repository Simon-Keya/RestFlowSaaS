-- Phase 1A: Multi-tenant hierarchy (ADDITIVE ONLY)
-- Reviewed SQL — do not apply to production/staging without explicit approval.
-- Safe characteristics:
--   * CREATE TYPE / CREATE TABLE IF NOT EXISTS style where practical
--   * No DROP, no TRUNCATE, no ALTER of existing operational columns
--   * No rewrite of Event or projection shop_id values

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE "TenantStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'CANCELLED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "MembershipRole" AS ENUM ('OWNER', 'ADMIN', 'MANAGER', 'KITCHEN', 'POS', 'VIEWER');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- ---------------------------------------------------------------------------
-- tenants
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "tenants" (
  "id"         TEXT NOT NULL,
  "name"       TEXT NOT NULL,
  "slug"       TEXT NOT NULL,
  "status"     "TenantStatus" NOT NULL DEFAULT 'ACTIVE',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tenants_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "tenants_slug_key" ON "tenants"("slug");
CREATE INDEX IF NOT EXISTS "tenants_status_idx" ON "tenants"("status");

-- ---------------------------------------------------------------------------
-- shops
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "shops" (
  "id"              TEXT NOT NULL,
  "tenant_id"       TEXT NOT NULL,
  "legacy_shop_id"  TEXT NOT NULL,
  "name"            TEXT NOT NULL,
  "code"            TEXT,
  "is_active"       BOOLEAN NOT NULL DEFAULT true,
  "created_at"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "shops_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "shops_legacy_shop_id_key" ON "shops"("legacy_shop_id");
CREATE UNIQUE INDEX IF NOT EXISTS "shops_tenant_id_code_key" ON "shops"("tenant_id", "code");
CREATE INDEX IF NOT EXISTS "shops_tenant_id_idx" ON "shops"("tenant_id");
CREATE INDEX IF NOT EXISTS "shops_tenant_id_is_active_idx" ON "shops"("tenant_id", "is_active");

-- FK: shop cannot outlive careful tenant deletion policy (RESTRICT)
DO $$ BEGIN
  ALTER TABLE "shops"
    ADD CONSTRAINT "shops_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- ---------------------------------------------------------------------------
-- memberships
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "memberships" (
  "id"         TEXT NOT NULL,
  "tenant_id"  TEXT NOT NULL,
  "user_id"    TEXT NOT NULL,
  "role"       "MembershipRole" NOT NULL,
  "is_active"  BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "memberships_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "memberships_tenant_id_user_id_key" ON "memberships"("tenant_id", "user_id");
CREATE INDEX IF NOT EXISTS "memberships_user_id_idx" ON "memberships"("user_id");
CREATE INDEX IF NOT EXISTS "memberships_tenant_id_is_active_idx" ON "memberships"("tenant_id", "is_active");

DO $$ BEGIN
  ALTER TABLE "memberships"
    ADD CONSTRAINT "memberships_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "memberships"
    ADD CONSTRAINT "memberships_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- ---------------------------------------------------------------------------
-- membership_shops
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "membership_shops" (
  "id"            TEXT NOT NULL,
  "membership_id" TEXT NOT NULL,
  "shop_id"       TEXT NOT NULL,
  "created_at"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "membership_shops_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "membership_shops_membership_id_shop_id_key"
  ON "membership_shops"("membership_id", "shop_id");
CREATE INDEX IF NOT EXISTS "membership_shops_shop_id_idx" ON "membership_shops"("shop_id");

DO $$ BEGIN
  ALTER TABLE "membership_shops"
    ADD CONSTRAINT "membership_shops_membership_id_fkey"
    FOREIGN KEY ("membership_id") REFERENCES "memberships"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "membership_shops"
    ADD CONSTRAINT "membership_shops_shop_id_fkey"
    FOREIGN KEY ("shop_id") REFERENCES "shops"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
