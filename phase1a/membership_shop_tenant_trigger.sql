-- OPTIONAL (Decision D2) — enforce MembershipShop tenant match at DB level.
-- Apply only after approval. Does not rewrite data; rejects invalid inserts/updates.

CREATE OR REPLACE FUNCTION enforce_membership_shop_same_tenant()
RETURNS trigger AS $$
DECLARE
  mem_tenant TEXT;
  shop_tenant TEXT;
BEGIN
  SELECT tenant_id INTO mem_tenant FROM memberships WHERE id = NEW.membership_id;
  SELECT tenant_id INTO shop_tenant FROM shops WHERE id = NEW.shop_id;
  IF mem_tenant IS NULL OR shop_tenant IS NULL THEN
    RAISE EXCEPTION 'membership_shop references missing membership or shop';
  END IF;
  IF mem_tenant <> shop_tenant THEN
    RAISE EXCEPTION 'membership_shop cross-tenant grant rejected (membership tenant %, shop tenant %)',
      mem_tenant, shop_tenant;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_membership_shop_same_tenant ON membership_shops;
CREATE TRIGGER trg_membership_shop_same_tenant
  BEFORE INSERT OR UPDATE ON membership_shops
  FOR EACH ROW EXECUTE FUNCTION enforce_membership_shop_same_tenant();
