-- Sixth-pass tenant grant integrity.
-- A membership must never be granted a shop belonging to another tenant.
-- This is enforced in PostgreSQL as well as in the application resolver.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM membership_shops ms
    JOIN memberships m ON m.id = ms.membership_id
    JOIN shops s ON s.id = ms.shop_id
    WHERE s.tenant_id <> m.tenant_id
  ) THEN
    RAISE EXCEPTION 'Cross-tenant membership_shops rows exist; repair them before applying tenant grant integrity migration';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION enforce_membership_shop_tenant_match()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE membership_tenant TEXT;
DECLARE shop_tenant TEXT;
BEGIN
  SELECT tenant_id INTO membership_tenant
  FROM memberships WHERE id = NEW.membership_id FOR SHARE;
  SELECT tenant_id INTO shop_tenant
  FROM shops WHERE id = NEW.shop_id FOR SHARE;

  IF membership_tenant IS NULL OR shop_tenant IS NULL THEN
    RAISE EXCEPTION 'Membership and shop must both exist before granting branch access'
      USING ERRCODE = '23503';
  END IF;
  IF membership_tenant <> shop_tenant THEN
    RAISE EXCEPTION 'Membership cannot be granted a shop from another tenant'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS membership_shop_tenant_match ON membership_shops;
CREATE TRIGGER membership_shop_tenant_match
BEFORE INSERT OR UPDATE OF membership_id, shop_id
ON membership_shops
FOR EACH ROW EXECUTE FUNCTION enforce_membership_shop_tenant_match();

CREATE OR REPLACE FUNCTION prevent_tenant_change_with_cross_tenant_grants()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'memberships' AND NEW.tenant_id <> OLD.tenant_id THEN
    IF EXISTS (
      SELECT 1 FROM membership_shops ms
      JOIN shops s ON s.id = ms.shop_id
      WHERE ms.membership_id = OLD.id AND s.tenant_id <> NEW.tenant_id
    ) THEN
      RAISE EXCEPTION 'Cannot change membership tenant while branch grants belong to another tenant'
        USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'shops' AND NEW.tenant_id <> OLD.tenant_id THEN
    IF EXISTS (
      SELECT 1 FROM membership_shops ms
      JOIN memberships m ON m.id = ms.membership_id
      WHERE ms.shop_id = OLD.id AND m.tenant_id <> NEW.tenant_id
    ) THEN
      RAISE EXCEPTION 'Cannot move shop to another tenant while existing membership grants would cross tenant boundaries'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS membership_tenant_change_guard ON memberships;
CREATE TRIGGER membership_tenant_change_guard
BEFORE UPDATE OF tenant_id ON memberships
FOR EACH ROW EXECUTE FUNCTION prevent_tenant_change_with_cross_tenant_grants();

DROP TRIGGER IF EXISTS shop_tenant_change_guard ON shops;
CREATE TRIGGER shop_tenant_change_guard
BEFORE UPDATE OF tenant_id ON shops
FOR EACH ROW EXECUTE FUNCTION prevent_tenant_change_with_cross_tenant_grants();
