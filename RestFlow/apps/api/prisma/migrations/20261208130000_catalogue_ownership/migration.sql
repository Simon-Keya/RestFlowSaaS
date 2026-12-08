-- Catalogue ownership: global Item reference + tenant commercial overlay + shop availability
BEGIN;

CREATE TABLE IF NOT EXISTS tenant_items (
  id           TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  tenant_id    TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  item_id      TEXT NOT NULL,
  is_active    BOOLEAN NOT NULL DEFAULT true,
  display_name TEXT,
  default_cost NUMERIC(18, 6),
  notes        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, item_id)
);
CREATE INDEX IF NOT EXISTS tenant_items_tenant_active_idx ON tenant_items (tenant_id, is_active);

CREATE TABLE IF NOT EXISTS shop_item_configs (
  id             TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  shop_id        TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  item_id        TEXT NOT NULL,
  is_available   BOOLEAN NOT NULL DEFAULT true,
  price_override NUMERIC(18, 2),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (shop_id, item_id)
);
CREATE INDEX IF NOT EXISTS shop_item_configs_shop_avail_idx ON shop_item_configs (shop_id, is_available);

-- RLS
ALTER TABLE tenant_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_items_isolation ON tenant_items;
CREATE POLICY tenant_items_isolation ON tenant_items
  FOR ALL USING (tenant_id::text = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id::text = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE shop_item_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE shop_item_configs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS shop_item_configs_isolation ON shop_item_configs;
CREATE POLICY shop_item_configs_isolation ON shop_item_configs
  FOR ALL USING (
    shop_id::text = NULLIF(current_setting('app.internal_shop_id', true), '')
    OR EXISTS (
      SELECT 1 FROM shops s
      WHERE s.id = shop_item_configs.shop_id
        AND s.tenant_id::text = NULLIF(current_setting('app.tenant_id', true), '')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM shops s
      WHERE s.id = shop_item_configs.shop_id
        AND s.tenant_id::text = NULLIF(current_setting('app.tenant_id', true), '')
    )
  );

COMMIT;
