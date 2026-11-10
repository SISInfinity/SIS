-- SIS Infinity full database structure: tables (db/schema.sql) followed by typed page views (db/views.sql).
-- Run on an empty database:  psql "$DATABASE_URL" -f db/infinity-full-schema.sql

-- =====================================================================
-- SIS Infinity database schema (PostgreSQL 14 or later)
--
-- The ERP is metadata-driven: every list page (vendor invoices, products,
-- colors, units ...) is described in the app's registry, and its rows are
-- stored in one table, `record`, as JSONB. Companies, users, branding
-- images, preferences and the audit trail have their own tables.
--
-- Run once on an empty database:   psql "$DATABASE_URL" -f db/schema.sql
-- Then load sample data:           psql "$DATABASE_URL" -f db/seed.sql
-- Or both with:                    npm run db:setup
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- People and access
-- ---------------------------------------------------------------------
CREATE TABLE app_user (
  id               text PRIMARY KEY,                      -- e.g. u-admin
  username         text NOT NULL,
  name             text NOT NULL,
  first_name       text NOT NULL,
  initials         varchar(3) NOT NULL,
  role             text NOT NULL CHECK (role IN ('admin', 'superadmin')),
  role_label       text NOT NULL,                         -- shown in the app, e.g. "Super Administrator"
  legal_entity     text NOT NULL DEFAULT 'SIS Gulf Trading LLC (AE01)',
  password_hash    text NOT NULL,                         -- bcrypt
  is_active        boolean NOT NULL DEFAULT true,
  failed_attempts  integer NOT NULL DEFAULT 0,            -- consecutive wrong passwords
  locked_until     timestamptz,                           -- sign-in blocked until this time
  last_sign_in_at  timestamptz,
  password_changed_at timestamptz,                       -- sessions issued before this are ended
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX app_user_username_key ON app_user (lower(username));

-- Personal workbench: favorites, recent pages, selected workspaces, theme ...
CREATE TABLE user_preference (
  user_id     text NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  key         text NOT NULL CHECK (key ~ '^[a-zA-Z][a-zA-Z0-9._-]{0,63}$'),
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

-- ---------------------------------------------------------------------
-- Application structure (mirrors the registry; filled by the seed)
-- ---------------------------------------------------------------------
CREATE TABLE module (
  id          text PRIMARY KEY,                           -- e.g. product-management
  name        text NOT NULL,
  sort_order  integer NOT NULL
);

CREATE TABLE page (
  module_id   text NOT NULL REFERENCES module (id) ON DELETE CASCADE,
  id          text NOT NULL,                              -- e.g. products
  name        text NOT NULL,
  menu        text NOT NULL,                              -- e.g. Setup
  submenu     text,                                       -- e.g. Dimension (third level)
  noun        text NOT NULL,
  id_prefix   text,                                       -- e.g. P-
  id_pad      integer,                                    -- digits after the prefix
  is_major    boolean NOT NULL DEFAULT false,             -- only a Super Admin may change records
  PRIMARY KEY (module_id, id)
);

-- Next record number per page, e.g. P-010028 for products.
CREATE TABLE page_sequence (
  module_id   text NOT NULL,
  page_id     text NOT NULL,
  last_value  bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (module_id, page_id),
  FOREIGN KEY (module_id, page_id) REFERENCES page (module_id, id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------------
-- Records of every list page, stored as JSON
-- ---------------------------------------------------------------------
CREATE TABLE record (
  module_id   text NOT NULL,
  page_id     text NOT NULL,
  record_id   text NOT NULL,                              -- the page's number, e.g. P-010010
  data        jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  status      text GENERATED ALWAYS AS (data ->> 'status') STORED,
  version     integer NOT NULL DEFAULT 1,                 -- optimistic concurrency
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  text REFERENCES app_user (id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text REFERENCES app_user (id) ON DELETE SET NULL,
  PRIMARY KEY (module_id, page_id, record_id),
  FOREIGN KEY (module_id, page_id) REFERENCES page (module_id, id)
);
CREATE INDEX record_page_status_idx ON record (module_id, page_id, status);
CREATE INDEX record_page_updated_idx ON record (module_id, page_id, updated_at DESC);
CREATE INDEX record_data_idx ON record USING gin (data jsonb_path_ops);

-- ---------------------------------------------------------------------
-- Companies (legal entities)
-- ---------------------------------------------------------------------
CREATE TABLE company (
  id          varchar(5) PRIMARY KEY CHECK (id ~ '^[A-Z0-9]{1,5}$'),
  name        text NOT NULL,
  country     text NOT NULL,
  currency    varchar(3) NOT NULL,
  status      text NOT NULL CHECK (status IN ('Active', 'Inactive', 'Suspended')),
  parent_id   varchar(5) REFERENCES company (id) ON DELETE SET NULL,
  detail      jsonb NOT NULL,                             -- addresses, contacts, tax, bank accounts, sequences, branding
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  text REFERENCES app_user (id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text REFERENCES app_user (id) ON DELETE SET NULL
);

-- Logo and banner images, one of each per company.
CREATE TABLE company_asset (
  company_id  varchar(5) NOT NULL REFERENCES company (id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('logo', 'banner')),
  mime_type   text NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/svg+xml', 'image/webp')),
  bytes       bytea NOT NULL,
  size        integer GENERATED ALWAYS AS (octet_length(bytes)) STORED,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text REFERENCES app_user (id) ON DELETE SET NULL,
  PRIMARY KEY (company_id, kind),
  CHECK ((kind = 'logo' AND octet_length(bytes) <= 307200) OR (kind = 'banner' AND octet_length(bytes) <= 1048576))
);

-- ---------------------------------------------------------------------
-- Released Products
-- Product base details are global (`product`); price, tax, stock, sales,
-- purchasing, planning and costing are per company (`product_company`).
-- Column names and types follow the product data specification.
-- ---------------------------------------------------------------------

-- Master lists behind the product lookups (brands, parties, vendors, category trees, sites, warehouses ...).
CREATE TABLE lookup (
  id          bigint PRIMARY KEY,
  list_type   text NOT NULL,                              -- brand, party, vendor, category, site, warehouse, location ...
  code        varchar(40) NOT NULL,
  name        text NOT NULL,
  parent_id   bigint REFERENCES lookup (id),              -- hierarchy (categories)
  attrs       jsonb NOT NULL DEFAULT '{}',                -- facts used by rules: vendor country, warehouse site, BOM status ...
  UNIQUE (list_type, code)
);

CREATE TABLE uom (
  code        varchar(10) PRIMARY KEY,
  name        text NOT NULL,
  uom_class   text NOT NULL CHECK (uom_class IN ('count', 'weight', 'length', 'volume', 'time')),
  to_base     numeric(20,10) NOT NULL CHECK (to_base > 0)  -- size in the class base unit (KG, M, M3, EA, H)
);

CREATE TABLE item_category (
  code             varchar(10) PRIMARY KEY,
  name             text NOT NULL,
  number_prefix    varchar(10) NOT NULL,                  -- product numbers: FG-000013
  last_number      bigint NOT NULL DEFAULT 0,             -- number sequence per item category
  posting_group_id bigint REFERENCES lookup (id),
  is_sellable      boolean NOT NULL,
  is_service       boolean NOT NULL DEFAULT false
);

CREATE TABLE hs_code (code varchar(12) PRIMARY KEY CHECK (code ~ '^\d{6,12}$'), description text NOT NULL);
CREATE TABLE dg_code (code varchar(10) PRIMARY KEY, description text NOT NULL);

CREATE TABLE product (
  product_id            bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,  -- surrogate key, never shown or re-used
  -- 1. General
  product_code          varchar(40) NOT NULL UNIQUE CHECK (product_code ~ '^[A-Z0-9][A-Z0-9_./-]*$'),
  product_name          varchar(120) NOT NULL,
  search_name           varchar(40),
  long_description      varchar(4000),
  product_type          varchar(10) NOT NULL CHECK (product_type IN ('Item', 'Service')),
  item_category_code    varchar(10) NOT NULL REFERENCES item_category (code),
  brand_id              bigint REFERENCES lookup (id),
  manufacturer_id       bigint REFERENCES lookup (id),
  mfr_part_no           varchar(60),
  primary_gtin          varchar(14) CHECK (primary_gtin ~ '^(\d{8}|\d{12,14})$'),
  legacy_code           varchar(40),
  image_ref             varchar(500),
  owner_company_id      varchar(5) NOT NULL REFERENCES company (id),
  -- 2. Classification
  category_id           bigint REFERENCES lookup (id),
  proc_category_id      bigint REFERENCES lookup (id),
  sales_category_id     bigint REFERENCES lookup (id),
  attribute_set_id      bigint REFERENCES lookup (id),
  hs_code               varchar(12) REFERENCES hs_code (code),
  origin_country        char(2),
  is_hazardous          boolean NOT NULL DEFAULT false,
  un_number             varchar(10) REFERENCES dg_code (code),
  tags                  varchar(500),
  -- 3. Units & Physical
  base_uom              varchar(10) NOT NULL REFERENCES uom (code),
  is_catch_weight       boolean NOT NULL DEFAULT false,
  secondary_uom         varchar(10) REFERENCES uom (code),
  net_weight            numeric(18,4) CHECK (net_weight >= 0),
  gross_weight          numeric(18,4) CHECK (gross_weight >= 0),
  weight_uom            varchar(10) REFERENCES uom (code),
  length                numeric(18,4) CHECK (length >= 0),
  width                 numeric(18,4) CHECK (width >= 0),
  height                numeric(18,4) CHECK (height >= 0),
  dimension_uom         varchar(10) REFERENCES uom (code),
  volume                numeric(18,6) CHECK (volume >= 0),
  volume_override       boolean NOT NULL DEFAULT false,    -- true when Volume was typed instead of calculated
  volume_uom            varchar(10) REFERENCES uom (code),
  temp_min              numeric(5,2),
  temp_max              numeric(5,2),
  -- 4. Variants
  is_variant_master     boolean NOT NULL DEFAULT false,
  variant_tech          varchar(15) CHECK (variant_tech IN ('Predefined', 'Dimension-based', 'Rule-based')),
  variant_dim_group_id  bigint REFERENCES lookup (id),
  variant_name_rule     varchar(200),
  config_model_id       bigint REFERENCES lookup (id),
  -- 5. Inventory, 7. Sales, 8. Manufacturing (global values)
  shelf_life_days       integer CHECK (shelf_life_days > 0),
  min_rem_shelf_days    integer CHECK (min_rem_shelf_days >= 0),
  warranty_months       integer CHECK (warranty_months >= 0),
  sales_text            varchar(1000),
  revision              varchar(10),
  -- 10. Lifecycle & Workflow
  lifecycle_status      varchar(15) NOT NULL DEFAULT 'Draft' CHECK (lifecycle_status IN ('Draft', 'In Review', 'Active', 'Blocked', 'Phase-Out', 'Obsolete', 'Archived')),
  status_eff_date       date,
  change_reason         varchar(500),
  replaced_by_id        bigint REFERENCES product (product_id),
  eff_from              date,
  eff_to                date,
  version_no            integer NOT NULL DEFAULT 1,
  completeness_pct      numeric(5,2) NOT NULL DEFAULT 0 CHECK (completeness_pct BETWEEN 0 AND 100),
  scheduled_status      varchar(15),                       -- future-dated status change, applied on its date
  scheduled_on          date,
  submitted_by          text REFERENCES app_user (id) ON DELETE SET NULL,
  first_transaction_at  timestamptz,                        -- locks number, base UoM, tracking and valuation
  created_by            text REFERENCES app_user (id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  modified_by           text REFERENCES app_user (id) ON DELETE SET NULL,
  modified_at           timestamptz NOT NULL DEFAULT now(),
  row_version           integer NOT NULL DEFAULT 1,        -- concurrency token
  CHECK (gross_weight IS NULL OR net_weight IS NULL OR gross_weight >= net_weight),
  CHECK (temp_min IS NULL OR temp_max IS NULL OR temp_min <= temp_max),
  CHECK (eff_to IS NULL OR eff_from IS NULL OR eff_from <= eff_to),
  CHECK (NOT is_hazardous OR un_number IS NOT NULL),
  CHECK (replaced_by_id IS NULL OR replaced_by_id <> product_id)
);
CREATE UNIQUE INDEX product_mfr_part_key ON product (manufacturer_id, lower(mfr_part_no)) WHERE mfr_part_no IS NOT NULL;
CREATE UNIQUE INDEX product_gtin_key ON product (primary_gtin) WHERE primary_gtin IS NOT NULL;
CREATE INDEX product_legacy_idx ON product (legacy_code);
CREATE INDEX product_search_idx ON product USING gin (to_tsvector('simple', coalesce(product_name, '') || ' ' || coalesce(search_name, '') || ' ' || coalesce(tags, '')));

-- Values per company the product is released to: price, tax, stock, sales, purchasing, planning, production and costing.
CREATE TABLE product_company (
  product_id            bigint NOT NULL REFERENCES product (product_id) ON DELETE CASCADE,
  company_id            varchar(5) NOT NULL REFERENCES company (id),
  -- 5. Inventory
  is_stocked            boolean NOT NULL,
  storage_dim_group_id  bigint REFERENCES lookup (id),
  allow_negative        boolean NOT NULL DEFAULT false,
  is_batch_tracked      boolean NOT NULL DEFAULT false,
  serial_control        varchar(15) NOT NULL DEFAULT 'None' CHECK (serial_control IN ('None', 'On Receipt', 'On Issue')),
  batch_seq_id          bigint REFERENCES lookup (id),
  -- 6. Procurement
  is_purchasable        boolean NOT NULL DEFAULT true,
  purchase_uom          varchar(10) REFERENCES uom (code),
  primary_vendor_id     bigint REFERENCES lookup (id),
  buyer_group_id        bigint REFERENCES lookup (id),
  purch_moq             numeric(18,4) CHECK (purch_moq >= 0),
  purch_multiple        numeric(18,4) CHECK (purch_multiple > 0),
  std_purch_price       numeric(19,4) CHECK (std_purch_price >= 0),
  purch_currency        char(3),
  purch_tax_group_id    bigint REFERENCES lookup (id),
  tol_over              numeric(5,2) CHECK (tol_over BETWEEN 0 AND 100),
  tol_under             numeric(5,2) CHECK (tol_under BETWEEN 0 AND 100),
  match_policy          varchar(10) CHECK (match_policy IN ('2-way', '3-way', '4-way')),
  -- 7. Sales
  is_sellable           boolean NOT NULL DEFAULT false,
  sales_uom             varchar(10) REFERENCES uom (code),
  sales_channels        varchar(100),                      -- comma separated: B2B,B2C,POS,eCommerce,Export
  ship_site_id          bigint REFERENCES lookup (id),
  base_sales_price      numeric(19,4) CHECK (base_sales_price >= 0),
  sales_currency        char(3),
  sales_tax_group_id    bigint REFERENCES lookup (id),
  price_group_id        bigint REFERENCES lookup (id),
  discount_group_id     bigint REFERENCES lookup (id),
  sales_moq             numeric(18,4) CHECK (sales_moq >= 0),
  sales_multiple        numeric(18,4) CHECK (sales_multiple > 0),
  is_returnable         boolean NOT NULL DEFAULT true,
  return_days           integer CHECK (return_days >= 0),
  -- 9. Costing
  valuation_method      varchar(15) NOT NULL CHECK (valuation_method IN ('Standard', 'Moving Average', 'FIFO', 'Weighted Avg')),  -- no LIFO (IFRS)
  posting_group_id      bigint REFERENCES lookup (id),
  cost_group_id         bigint REFERENCES lookup (id),
  profit_center_id      bigint REFERENCES lookup (id),
  abc_class             char(1) CHECK (abc_class IN ('A', 'B', 'C')),
  -- 5. Inventory: warehousing
  picking_strategy      varchar(10) CHECK (picking_strategy IN ('FIFO', 'FEFO', 'LIFO', 'Manual')),
  default_wh_id         bigint REFERENCES lookup (id),
  default_loc_id        bigint REFERENCES lookup (id),
  cycle_count_class     varchar(15),
  qc_on_receipt         boolean NOT NULL DEFAULT false,
  -- 6. / 7. Procurement and sales
  purch_lead_days       integer CHECK (purch_lead_days >= 0),
  atp_rule_id           bigint REFERENCES lookup (id),
  -- 8. Manufacturing
  supply_type           varchar(12) CHECK (supply_type IN ('Buy', 'Make', 'Both', 'Subcontract', 'Transfer')),
  mfg_type              varchar(10) CHECK (mfg_type IN ('Discrete', 'Process', 'Lean', 'Assembly')),
  default_bom_id        bigint REFERENCES lookup (id),
  default_route_id      bigint REFERENCES lookup (id),
  prod_lead_days        integer CHECK (prod_lead_days >= 0),
  prod_scheduler_id     bigint REFERENCES lookup (id),
  flush_principle       varchar(12) CHECK (flush_principle IN ('Manual', 'Start', 'Finish', 'Available')),
  scrap_pct             numeric(5,2) CHECK (scrap_pct BETWEEN 0 AND 99.99),
  yield_pct             numeric(5,2) CHECK (yield_pct BETWEEN 0.01 AND 100),
  is_phantom            boolean NOT NULL DEFAULT false,
  coby_role             varchar(10) CHECK (coby_role IN ('None', 'Co-product', 'By-product')),
  -- 9. Costing & Planning
  standard_cost         numeric(19,6) CHECK (standard_cost >= 0),
  avg_cost              numeric(19,6),
  last_purch_cost       numeric(19,6),
  costing_lot_size      numeric(18,4) CHECK (costing_lot_size > 0),
  planning_method       varchar(15) CHECK (planning_method IN ('MRP', 'Reorder Point', 'Min-Max', 'Forecast', 'None')),
  planner_id            bigint REFERENCES lookup (id),
  safety_stock          numeric(18,4) CHECK (safety_stock >= 0),
  reorder_point         numeric(18,4) CHECK (reorder_point >= 0),
  max_qty               numeric(18,4) CHECK (max_qty >= 0),
  fixed_order_qty       numeric(18,4) CHECK (fixed_order_qty > 0),
  -- 10. Lifecycle (no less restrictive than the global status)
  company_status        varchar(25) NOT NULL DEFAULT 'Inherit' CHECK (company_status IN ('Inherit', 'Blocked for purchase', 'Blocked for sales', 'Blocked for production')),
  released_at           timestamptz NOT NULL DEFAULT now(),
  row_version           integer NOT NULL DEFAULT 1,
  PRIMARY KEY (product_id, company_id)
);
CREATE INDEX product_company_company_idx ON product_company (company_id);

-- Child tables
CREATE TABLE product_attribute (
  product_id  bigint NOT NULL REFERENCES product (product_id) ON DELETE CASCADE,
  attr_code   varchar(40) NOT NULL,
  value       varchar(200) NOT NULL,
  PRIMARY KEY (product_id, attr_code)
);

CREATE TABLE product_doc (
  product_id   bigint NOT NULL REFERENCES product (product_id) ON DELETE CASCADE,
  line_id      varchar(40) NOT NULL,
  doc_type     varchar(20) NOT NULL CHECK (doc_type IN ('Spec sheet', 'MSDS/SDS', 'Certificate', 'Image', 'Other')),
  file_name    varchar(200) NOT NULL,
  mime_type    varchar(120) NOT NULL,
  size         integer GENERATED ALWAYS AS (octet_length(bytes)) STORED,
  version      integer NOT NULL DEFAULT 1,                 -- a file with the same name uploaded again gets the next version
  scan_status  varchar(10) NOT NULL DEFAULT 'Pending' CHECK (scan_status IN ('Pending', 'Clean', 'Infected')),
  bytes        bytea NOT NULL CHECK (octet_length(bytes) <= 10485760),
  uploaded_by  text REFERENCES app_user (id) ON DELETE SET NULL,
  uploaded_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, line_id)
);

CREATE TABLE product_cert (
  product_id   bigint NOT NULL REFERENCES product (product_id) ON DELETE CASCADE,
  line_id      varchar(40) NOT NULL,
  cert_type    varchar(20) NOT NULL,
  cert_no      varchar(60) NOT NULL,
  issuer       varchar(120),
  valid_from   date,
  expiry_date  date,
  doc_id       varchar(40),                                -- attachment line on product_doc
  PRIMARY KEY (product_id, line_id),
  CHECK (valid_from IS NULL OR expiry_date IS NULL OR valid_from <= expiry_date)
);
CREATE INDEX product_cert_expiry_idx ON product_cert (expiry_date);

CREATE TABLE product_uom_conv (
  product_id  bigint NOT NULL REFERENCES product (product_id) ON DELETE CASCADE,
  line_id     varchar(40) NOT NULL,
  from_uom    varchar(10) NOT NULL REFERENCES uom (code),
  to_uom      varchar(10) NOT NULL REFERENCES uom (code),
  factor      numeric(18,6) NOT NULL CHECK (factor > 0),
  PRIMARY KEY (product_id, line_id),
  UNIQUE (product_id, from_uom, to_uom),
  CHECK (from_uom <> to_uom)
);

CREATE TABLE product_pack_level (
  product_id  bigint NOT NULL REFERENCES product (product_id) ON DELETE CASCADE,
  line_id     varchar(40) NOT NULL,
  level       varchar(10) NOT NULL CHECK (level IN ('Each', 'Inner', 'Case', 'Pallet')),
  uom         varchar(10) NOT NULL REFERENCES uom (code),
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),
  gtin        varchar(14),
  length      numeric(18,4), width numeric(18,4), height numeric(18,4),
  PRIMARY KEY (product_id, line_id),
  UNIQUE (product_id, level)
);
CREATE UNIQUE INDEX product_pack_gtin_key ON product_pack_level (gtin) WHERE gtin IS NOT NULL;

CREATE TABLE variant_dim_value (
  product_id  bigint NOT NULL REFERENCES product (product_id) ON DELETE CASCADE,
  dimension   varchar(10) NOT NULL CHECK (dimension IN ('Size', 'Color', 'Style', 'Config', 'Version')),
  value_code  varchar(10) NOT NULL,
  allowed     boolean NOT NULL,
  PRIMARY KEY (product_id, dimension, value_code)
);

CREATE TABLE product_variant (
  product_id      bigint NOT NULL REFERENCES product (product_id) ON DELETE CASCADE,
  line_id         varchar(40) NOT NULL,
  variant_code    varchar(60) NOT NULL UNIQUE,             -- generated; immutable
  variant_name    varchar(150) NOT NULL,
  variant_gtin    varchar(14),
  variant_status  varchar(15) NOT NULL DEFAULT 'Inherit' CHECK (variant_status IN ('Inherit', 'Draft', 'Active', 'Blocked', 'Phase-Out', 'Obsolete')),
  variant_weight  numeric(18,4) CHECK (variant_weight >= 0), -- null inherits the master
  dims            jsonb NOT NULL,                          -- {"Size":"L","Color":"NVY"}
  PRIMARY KEY (product_id, line_id)
);
CREATE UNIQUE INDEX product_variant_gtin_key ON product_variant (variant_gtin) WHERE variant_gtin IS NOT NULL;

-- Variant price adjustment is a company value.
CREATE TABLE product_variant_company (
  product_id         bigint NOT NULL,
  line_id            varchar(40) NOT NULL,
  company_id         varchar(5) NOT NULL REFERENCES company (id),
  variant_price_adj  numeric(19,4) NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, line_id, company_id),
  FOREIGN KEY (product_id, line_id) REFERENCES product_variant (product_id, line_id) ON DELETE CASCADE
);

-- Approved Vendor List, per company.
CREATE TABLE product_vendor (
  product_id   bigint NOT NULL,
  company_id   varchar(5) NOT NULL,
  line_id      varchar(40) NOT NULL,
  vendor_id    bigint NOT NULL REFERENCES lookup (id),
  vendor_item  varchar(60),
  lead_time    integer CHECK (lead_time >= 0),
  moq          numeric(18,4) CHECK (moq >= 0),
  price        numeric(19,4) CHECK (price >= 0),
  ccy          char(3),
  valid_from   date,
  valid_to     date,
  priority     integer,
  PRIMARY KEY (product_id, company_id, line_id),
  FOREIGN KEY (product_id, company_id) REFERENCES product_company (product_id, company_id) ON DELETE CASCADE,
  CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to)
);

-- Product image (the DMS store in this build): JPG or PNG up to 5 MB.
CREATE TABLE product_image (
  product_id  bigint PRIMARY KEY REFERENCES product (product_id) ON DELETE CASCADE,
  mime_type   text NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg')),
  bytes       bytea NOT NULL CHECK (octet_length(bytes) <= 5242880),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text REFERENCES app_user (id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------------
-- Audit trail and AI usage
-- ---------------------------------------------------------------------
CREATE TABLE audit_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  user_id     text REFERENCES app_user (id) ON DELETE SET NULL,
  action      text NOT NULL,                              -- sign_in, sign_in_failed, create, update, delete, release ...
  module_id   text,
  page_id     text,
  record_id   text,
  detail      jsonb
);
CREATE INDEX audit_log_at_idx ON audit_log (at DESC);
CREATE INDEX audit_log_record_idx ON audit_log (module_id, page_id, record_id);

CREATE TABLE ai_request (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at                 timestamptz NOT NULL DEFAULT now(),
  user_id            text REFERENCES app_user (id) ON DELETE SET NULL,
  model              text NOT NULL,
  module_id          text,
  prompt_tokens      integer,
  completion_tokens  integer,
  ok                 boolean NOT NULL
);

COMMIT;

-- =====================================================================
-- SIS Infinity: typed views over the page records. Generated by `npm run db:views-file`;
-- do not edit by hand. One view per list page in every module, named
-- pages.<module>__<page>, e.g. pages.product_management__bom_mapping.
-- Each view has the page number (record_id), every column of the page with its
-- type, the status, and who created / changed the row and when.
-- Released Products and Company use their own tables (product, product_company,
-- company ...) and are not repeated here.
-- =====================================================================
BEGIN;
CREATE SCHEMA IF NOT EXISTS pages;

-- ---------------------------------------------------------------------
-- Accounts payable
-- ---------------------------------------------------------------------
-- Vendor invoices (Transactions): 9 columns
CREATE OR REPLACE VIEW pages.accounts_payable__vendor_invoices AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'vendor' AS vendor,
  r.data ->> 'vendorRef' AS vendor_ref,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN r.data ->> 'due' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'due', 10)::date END AS due,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'currency' AS currency,
  r.data ->> 'po' AS po,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'accounts-payable' AND r.page_id = 'vendor-invoices';
COMMENT ON VIEW pages.accounts_payable__vendor_invoices IS 'Accounts payable > Transactions > Vendor invoices';

-- Vendors (Masters): 9 columns
CREATE OR REPLACE VIEW pages.accounts_payable__vendors AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'group' AS group,
  r.data ->> 'city' AS city,
  r.data ->> 'currency' AS currency,
  r.data ->> 'terms' AS terms,
  CASE WHEN jsonb_typeof(r.data -> 'balance') = 'number' THEN (r.data ->> 'balance')::numeric WHEN r.data ->> 'balance' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'balance')::numeric END AS balance,
  r.data ->> 'trn' AS trn,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'accounts-payable' AND r.page_id = 'vendors';
COMMENT ON VIEW pages.accounts_payable__vendors IS 'Accounts payable > Masters > Vendors';

-- Vendor payments (Transactions): 7 columns
CREATE OR REPLACE VIEW pages.accounts_payable__vendor_payments AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'vendor' AS vendor,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'method' AS method,
  r.data ->> 'bank' AS bank,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'accounts-payable' AND r.page_id = 'vendor-payments';
COMMENT ON VIEW pages.accounts_payable__vendor_payments IS 'Accounts payable > Transactions > Vendor payments';

-- ---------------------------------------------------------------------
-- Accounts receivable
-- ---------------------------------------------------------------------
-- Customer invoices (Transactions): 8 columns
CREATE OR REPLACE VIEW pages.accounts_receivable__customer_invoices AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'customer' AS customer,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN r.data ->> 'due' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'due', 10)::date END AS due,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  CASE WHEN jsonb_typeof(r.data -> 'open') = 'number' THEN (r.data ->> 'open')::numeric WHEN r.data ->> 'open' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'open')::numeric END AS open,
  CASE WHEN jsonb_typeof(r.data -> 'overdue') = 'number' THEN (r.data ->> 'overdue')::numeric WHEN r.data ->> 'overdue' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'overdue')::numeric END AS overdue,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'accounts-receivable' AND r.page_id = 'customer-invoices';
COMMENT ON VIEW pages.accounts_receivable__customer_invoices IS 'Accounts receivable > Transactions > Customer invoices';

-- Customers (Masters): 8 columns
CREATE OR REPLACE VIEW pages.accounts_receivable__customers AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'group' AS group,
  r.data ->> 'city' AS city,
  CASE WHEN jsonb_typeof(r.data -> 'limit') = 'number' THEN (r.data ->> 'limit')::numeric WHEN r.data ->> 'limit' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'limit')::numeric END AS limit,
  CASE WHEN jsonb_typeof(r.data -> 'balance') = 'number' THEN (r.data ->> 'balance')::numeric WHEN r.data ->> 'balance' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'balance')::numeric END AS balance,
  r.data ->> 'terms' AS terms,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'accounts-receivable' AND r.page_id = 'customers';
COMMENT ON VIEW pages.accounts_receivable__customers IS 'Accounts receivable > Masters > Customers';

-- Customer payments (Transactions): 7 columns
CREATE OR REPLACE VIEW pages.accounts_receivable__customer_payments AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'customer' AS customer,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'method' AS method,
  r.data ->> 'bank' AS bank,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'accounts-receivable' AND r.page_id = 'customer-payments';
COMMENT ON VIEW pages.accounts_receivable__customer_payments IS 'Accounts receivable > Transactions > Customer payments';

-- ---------------------------------------------------------------------
-- Asset Management
-- ---------------------------------------------------------------------
-- Assets (Masters): 8 columns
CREATE OR REPLACE VIEW pages.asset_management__assets AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'group' AS group,
  r.data ->> 'site' AS site,
  CASE WHEN r.data ->> 'acquired' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'acquired', 10)::date END AS acquired,
  CASE WHEN jsonb_typeof(r.data -> 'cost') = 'number' THEN (r.data ->> 'cost')::numeric WHEN r.data ->> 'cost' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'cost')::numeric END AS cost,
  CASE WHEN jsonb_typeof(r.data -> 'nbv') = 'number' THEN (r.data ->> 'nbv')::numeric WHEN r.data ->> 'nbv' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'nbv')::numeric END AS nbv,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'asset-management' AND r.page_id = 'assets';
COMMENT ON VIEW pages.asset_management__assets IS 'Asset Management > Masters > Assets';

-- Work orders (Transactions): 8 columns
CREATE OR REPLACE VIEW pages.asset_management__work_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'asset' AS asset,
  r.data ->> 'type' AS type,
  r.data ->> 'priority' AS priority,
  CASE WHEN r.data ->> 'scheduled' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'scheduled', 10)::date END AS scheduled,
  r.data ->> 'technician' AS technician,
  CASE WHEN jsonb_typeof(r.data -> 'estimate') = 'number' THEN (r.data ->> 'estimate')::numeric WHEN r.data ->> 'estimate' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'estimate')::numeric END AS estimate,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'asset-management' AND r.page_id = 'work-orders';
COMMENT ON VIEW pages.asset_management__work_orders IS 'Asset Management > Transactions > Work orders';

-- Maintenance plans (Setup): 6 columns
CREATE OR REPLACE VIEW pages.asset_management__maintenance_plans AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'asset' AS asset,
  r.data ->> 'frequency' AS frequency,
  CASE WHEN r.data ->> 'next' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'next', 10)::date END AS next,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'asset-management' AND r.page_id = 'maintenance-plans';
COMMENT ON VIEW pages.asset_management__maintenance_plans IS 'Asset Management > Setup > Maintenance plans';

-- ---------------------------------------------------------------------
-- Business Intelligence
-- ---------------------------------------------------------------------
-- Report catalog (Masters): 7 columns
CREATE OR REPLACE VIEW pages.business_intelligence__reports AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'area' AS area,
  r.data ->> 'owner' AS owner,
  CASE WHEN r.data ->> 'refreshed' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'refreshed', 10)::date END AS refreshed,
  CASE WHEN jsonb_typeof(r.data -> 'views') = 'number' THEN (r.data ->> 'views')::numeric WHEN r.data ->> 'views' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'views')::numeric END AS views,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'business-intelligence' AND r.page_id = 'reports';
COMMENT ON VIEW pages.business_intelligence__reports IS 'Business Intelligence > Masters > Report catalog';

-- KPI definitions (Setup): 6 columns
CREATE OR REPLACE VIEW pages.business_intelligence__kpi_definitions AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'area' AS area,
  CASE WHEN jsonb_typeof(r.data -> 'target') = 'number' THEN (r.data ->> 'target')::numeric WHEN r.data ->> 'target' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'target')::numeric END AS target,
  CASE WHEN jsonb_typeof(r.data -> 'actual') = 'number' THEN (r.data ->> 'actual')::numeric WHEN r.data ->> 'actual' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'actual')::numeric END AS actual,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'business-intelligence' AND r.page_id = 'kpi-definitions';
COMMENT ON VIEW pages.business_intelligence__kpi_definitions IS 'Business Intelligence > Setup > KPI definitions';

-- Scheduled deliveries (Setup): 6 columns
CREATE OR REPLACE VIEW pages.business_intelligence__scheduled_deliveries AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'report' AS report,
  r.data ->> 'frequency' AS frequency,
  CASE WHEN jsonb_typeof(r.data -> 'recipients') = 'number' THEN (r.data ->> 'recipients')::numeric WHEN r.data ->> 'recipients' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'recipients')::numeric END AS recipients,
  CASE WHEN r.data ->> 'next' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'next', 10)::date END AS next,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'business-intelligence' AND r.page_id = 'scheduled-deliveries';
COMMENT ON VIEW pages.business_intelligence__scheduled_deliveries IS 'Business Intelligence > Setup > Scheduled deliveries';

-- ---------------------------------------------------------------------
-- Cash and bank
-- ---------------------------------------------------------------------
-- Bank accounts (Masters): 6 columns
CREATE OR REPLACE VIEW pages.cash_and_bank__bank_accounts AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'iban' AS iban,
  r.data ->> 'currency' AS currency,
  CASE WHEN jsonb_typeof(r.data -> 'balance') = 'number' THEN (r.data ->> 'balance')::numeric WHEN r.data ->> 'balance' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'balance')::numeric END AS balance,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'cash-and-bank' AND r.page_id = 'bank-accounts';
COMMENT ON VIEW pages.cash_and_bank__bank_accounts IS 'Cash and bank > Masters > Bank accounts';

-- Bank reconciliation (Transactions): 6 columns
CREATE OR REPLACE VIEW pages.cash_and_bank__bank_transactions AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'bank' AS bank,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'description' AS description,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'cash-and-bank' AND r.page_id = 'bank-transactions';
COMMENT ON VIEW pages.cash_and_bank__bank_transactions IS 'Cash and bank > Transactions > Bank reconciliation';

-- Bank statements (Inquiries): 7 columns
CREATE OR REPLACE VIEW pages.cash_and_bank__bank_statements AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'bank' AS bank,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'opening') = 'number' THEN (r.data ->> 'opening')::numeric WHEN r.data ->> 'opening' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'opening')::numeric END AS opening,
  CASE WHEN jsonb_typeof(r.data -> 'closing') = 'number' THEN (r.data ->> 'closing')::numeric WHEN r.data ->> 'closing' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'closing')::numeric END AS closing,
  CASE WHEN jsonb_typeof(r.data -> 'lines') = 'number' THEN (r.data ->> 'lines')::numeric WHEN r.data ->> 'lines' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'lines')::numeric END AS lines,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'cash-and-bank' AND r.page_id = 'bank-statements';
COMMENT ON VIEW pages.cash_and_bank__bank_statements IS 'Cash and bank > Inquiries > Bank statements';

-- Cash forecast (Inquiries): 6 columns
CREATE OR REPLACE VIEW pages.cash_and_bank__cash_forecast AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'source' AS source,
  CASE WHEN jsonb_typeof(r.data -> 'inflow') = 'number' THEN (r.data ->> 'inflow')::numeric WHEN r.data ->> 'inflow' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'inflow')::numeric END AS inflow,
  CASE WHEN jsonb_typeof(r.data -> 'outflow') = 'number' THEN (r.data ->> 'outflow')::numeric WHEN r.data ->> 'outflow' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'outflow')::numeric END AS outflow,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'cash-and-bank' AND r.page_id = 'cash-forecast';
COMMENT ON VIEW pages.cash_and_bank__cash_forecast IS 'Cash and bank > Inquiries > Cash forecast';

-- ---------------------------------------------------------------------
-- Credit and collections
-- ---------------------------------------------------------------------
-- Collection cases (Transactions): 7 columns
CREATE OR REPLACE VIEW pages.credit_and_collections__collection_cases AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'customer' AS customer,
  CASE WHEN jsonb_typeof(r.data -> 'overdueAmount') = 'number' THEN (r.data ->> 'overdueAmount')::numeric WHEN r.data ->> 'overdueAmount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'overdueAmount')::numeric END AS overdue_amount,
  CASE WHEN jsonb_typeof(r.data -> 'days') = 'number' THEN (r.data ->> 'days')::numeric WHEN r.data ->> 'days' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'days')::numeric END AS days,
  r.data ->> 'collector' AS collector,
  CASE WHEN r.data ->> 'next' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'next', 10)::date END AS next,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'credit-and-collections' AND r.page_id = 'collection-cases';
COMMENT ON VIEW pages.credit_and_collections__collection_cases IS 'Credit and collections > Transactions > Collection cases';

-- Credit holds (Transactions): 7 columns
CREATE OR REPLACE VIEW pages.credit_and_collections__credit_holds AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'customer' AS customer,
  r.data ->> 'order' AS order,
  CASE WHEN jsonb_typeof(r.data -> 'orderAmount') = 'number' THEN (r.data ->> 'orderAmount')::numeric WHEN r.data ->> 'orderAmount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'orderAmount')::numeric END AS order_amount,
  r.data ->> 'reason' AS reason,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'credit-and-collections' AND r.page_id = 'credit-holds';
COMMENT ON VIEW pages.credit_and_collections__credit_holds IS 'Credit and collections > Transactions > Credit holds';

-- Credit limit reviews (Transactions): 7 columns
CREATE OR REPLACE VIEW pages.credit_and_collections__credit_reviews AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'customer' AS customer,
  CASE WHEN jsonb_typeof(r.data -> 'current') = 'number' THEN (r.data ->> 'current')::numeric WHEN r.data ->> 'current' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'current')::numeric END AS current,
  CASE WHEN jsonb_typeof(r.data -> 'requested') = 'number' THEN (r.data ->> 'requested')::numeric WHEN r.data ->> 'requested' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'requested')::numeric END AS requested,
  CASE WHEN jsonb_typeof(r.data -> 'risk') = 'number' THEN (r.data ->> 'risk')::numeric WHEN r.data ->> 'risk' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'risk')::numeric END AS risk,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'credit-and-collections' AND r.page_id = 'credit-reviews';
COMMENT ON VIEW pages.credit_and_collections__credit_reviews IS 'Credit and collections > Transactions > Credit limit reviews';

-- ---------------------------------------------------------------------
-- Fleet management
-- ---------------------------------------------------------------------
-- Vehicles (Masters): 7 columns
CREATE OR REPLACE VIEW pages.fleet_management__vehicles AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'plate' AS plate,
  r.data ->> 'model' AS model,
  r.data ->> 'driver' AS driver,
  CASE WHEN jsonb_typeof(r.data -> 'odometer') = 'number' THEN (r.data ->> 'odometer')::numeric WHEN r.data ->> 'odometer' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'odometer')::numeric END AS odometer,
  CASE WHEN r.data ->> 'service' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'service', 10)::date END AS service,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'fleet-management' AND r.page_id = 'vehicles';
COMMENT ON VIEW pages.fleet_management__vehicles IS 'Fleet management > Masters > Vehicles';

-- Trips (Transactions): 8 columns
CREATE OR REPLACE VIEW pages.fleet_management__trips AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'vehicle' AS vehicle,
  r.data ->> 'driver' AS driver,
  r.data ->> 'route' AS route,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'distance') = 'number' THEN (r.data ->> 'distance')::numeric WHEN r.data ->> 'distance' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'distance')::numeric END AS distance,
  CASE WHEN jsonb_typeof(r.data -> 'cost') = 'number' THEN (r.data ->> 'cost')::numeric WHEN r.data ->> 'cost' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'cost')::numeric END AS cost,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'fleet-management' AND r.page_id = 'trips';
COMMENT ON VIEW pages.fleet_management__trips IS 'Fleet management > Transactions > Trips';

-- Fuel logs (Transactions): 7 columns
CREATE OR REPLACE VIEW pages.fleet_management__fuel_logs AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'vehicle' AS vehicle,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'litres') = 'number' THEN (r.data ->> 'litres')::numeric WHEN r.data ->> 'litres' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'litres')::numeric END AS litres,
  CASE WHEN jsonb_typeof(r.data -> 'cost') = 'number' THEN (r.data ->> 'cost')::numeric WHEN r.data ->> 'cost' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'cost')::numeric END AS cost,
  r.data ->> 'station' AS station,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'fleet-management' AND r.page_id = 'fuel-logs';
COMMENT ON VIEW pages.fleet_management__fuel_logs IS 'Fleet management > Transactions > Fuel logs';

-- ---------------------------------------------------------------------
-- General Ledger
-- ---------------------------------------------------------------------
-- General journals (Transactions): 8 columns
CREATE OR REPLACE VIEW pages.general_ledger__journals AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'description' AS description,
  r.data ->> 'type' AS type,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'debit') = 'number' THEN (r.data ->> 'debit')::numeric WHEN r.data ->> 'debit' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'debit')::numeric END AS debit,
  CASE WHEN jsonb_typeof(r.data -> 'lines') = 'number' THEN (r.data ->> 'lines')::numeric WHEN r.data ->> 'lines' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'lines')::numeric END AS lines,
  r.data ->> 'preparer' AS preparer,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'general-ledger' AND r.page_id = 'journals';
COMMENT ON VIEW pages.general_ledger__journals IS 'General Ledger > Transactions > General journals';

-- Chart of accounts (Masters): 5 columns
CREATE OR REPLACE VIEW pages.general_ledger__main_accounts AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'type' AS type,
  CASE WHEN jsonb_typeof(r.data -> 'balance') = 'number' THEN (r.data ->> 'balance')::numeric WHEN r.data ->> 'balance' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'balance')::numeric END AS balance,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'general-ledger' AND r.page_id = 'main-accounts';
COMMENT ON VIEW pages.general_ledger__main_accounts IS 'General Ledger > Masters > Chart of accounts';

-- Trial balance (Inquiries): 6 columns
CREATE OR REPLACE VIEW pages.general_ledger__trial_balance AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  CASE WHEN jsonb_typeof(r.data -> 'opening') = 'number' THEN (r.data ->> 'opening')::numeric WHEN r.data ->> 'opening' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'opening')::numeric END AS opening,
  CASE WHEN jsonb_typeof(r.data -> 'debit') = 'number' THEN (r.data ->> 'debit')::numeric WHEN r.data ->> 'debit' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'debit')::numeric END AS debit,
  CASE WHEN jsonb_typeof(r.data -> 'credit') = 'number' THEN (r.data ->> 'credit')::numeric WHEN r.data ->> 'credit' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'credit')::numeric END AS credit,
  CASE WHEN jsonb_typeof(r.data -> 'closing') = 'number' THEN (r.data ->> 'closing')::numeric WHEN r.data ->> 'closing' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'closing')::numeric END AS closing,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'general-ledger' AND r.page_id = 'trial-balance';
COMMENT ON VIEW pages.general_ledger__trial_balance IS 'General Ledger > Inquiries > Trial balance';

-- Fiscal periods (Setup): 6 columns
CREATE OR REPLACE VIEW pages.general_ledger__fiscal_periods AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  CASE WHEN r.data ->> 'start' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'start', 10)::date END AS start,
  CASE WHEN r.data ->> 'end' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'end', 10)::date END AS end,
  CASE WHEN jsonb_typeof(r.data -> 'journals') = 'number' THEN (r.data ->> 'journals')::numeric WHEN r.data ->> 'journals' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'journals')::numeric END AS journals,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'general-ledger' AND r.page_id = 'fiscal-periods';
COMMENT ON VIEW pages.general_ledger__fiscal_periods IS 'General Ledger > Setup > Fiscal periods';

-- ---------------------------------------------------------------------
-- Human resources
-- ---------------------------------------------------------------------
-- Employees (Masters): 8 columns
CREATE OR REPLACE VIEW pages.human_resources__employees AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'department' AS department,
  r.data ->> 'title' AS title,
  CASE WHEN r.data ->> 'hired' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'hired', 10)::date END AS hired,
  r.data ->> 'location' AS location,
  r.data ->> 'email' AS email,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'human-resources' AND r.page_id = 'employees';
COMMENT ON VIEW pages.human_resources__employees IS 'Human resources > Masters > Employees';

-- Leave requests (Transactions): 6 columns
CREATE OR REPLACE VIEW pages.human_resources__leave_requests AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'employee' AS employee,
  r.data ->> 'type' AS type,
  CASE WHEN r.data ->> 'start' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'start', 10)::date END AS start,
  CASE WHEN jsonb_typeof(r.data -> 'days') = 'number' THEN (r.data ->> 'days')::numeric WHEN r.data ->> 'days' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'days')::numeric END AS days,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'human-resources' AND r.page_id = 'leave-requests';
COMMENT ON VIEW pages.human_resources__leave_requests IS 'Human resources > Transactions > Leave requests';

-- Positions (Setup): 6 columns
CREATE OR REPLACE VIEW pages.human_resources__positions AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'title' AS title,
  r.data ->> 'department' AS department,
  r.data ->> 'site' AS site,
  CASE WHEN jsonb_typeof(r.data -> 'budget') = 'number' THEN (r.data ->> 'budget')::numeric WHEN r.data ->> 'budget' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'budget')::numeric END AS budget,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'human-resources' AND r.page_id = 'positions';
COMMENT ON VIEW pages.human_resources__positions IS 'Human resources > Setup > Positions';

-- Payroll runs (Transactions): 6 columns
CREATE OR REPLACE VIEW pages.human_resources__payroll_runs AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  CASE WHEN jsonb_typeof(r.data -> 'employees') = 'number' THEN (r.data ->> 'employees')::numeric WHEN r.data ->> 'employees' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'employees')::numeric END AS employees,
  CASE WHEN jsonb_typeof(r.data -> 'gross') = 'number' THEN (r.data ->> 'gross')::numeric WHEN r.data ->> 'gross' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'gross')::numeric END AS gross,
  CASE WHEN jsonb_typeof(r.data -> 'net') = 'number' THEN (r.data ->> 'net')::numeric WHEN r.data ->> 'net' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'net')::numeric END AS net,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'human-resources' AND r.page_id = 'payroll-runs';
COMMENT ON VIEW pages.human_resources__payroll_runs IS 'Human resources > Transactions > Payroll runs';

-- ---------------------------------------------------------------------
-- Inventory management
-- ---------------------------------------------------------------------
-- On-hand inventory (Inquiries): 8 columns
CREATE OR REPLACE VIEW pages.inventory_management__on_hand AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'item' AS item,
  r.data ->> 'warehouse' AS warehouse,
  CASE WHEN jsonb_typeof(r.data -> 'onHand') = 'number' THEN (r.data ->> 'onHand')::numeric WHEN r.data ->> 'onHand' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'onHand')::numeric END AS on_hand,
  CASE WHEN jsonb_typeof(r.data -> 'reserved') = 'number' THEN (r.data ->> 'reserved')::numeric WHEN r.data ->> 'reserved' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'reserved')::numeric END AS reserved,
  CASE WHEN jsonb_typeof(r.data -> 'unitCost') = 'number' THEN (r.data ->> 'unitCost')::numeric WHEN r.data ->> 'unitCost' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'unitCost')::numeric END AS unit_cost,
  CASE WHEN jsonb_typeof(r.data -> 'value') = 'number' THEN (r.data ->> 'value')::numeric WHEN r.data ->> 'value' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'value')::numeric END AS value,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'inventory-management' AND r.page_id = 'on-hand';
COMMENT ON VIEW pages.inventory_management__on_hand IS 'Inventory management > Inquiries > On-hand inventory';

-- Inventory movements (Transactions): 8 columns
CREATE OR REPLACE VIEW pages.inventory_management__movements AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'item' AS item,
  r.data ->> 'type' AS type,
  r.data ->> 'warehouse' AS warehouse,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN jsonb_typeof(r.data -> 'value') = 'number' THEN (r.data ->> 'value')::numeric WHEN r.data ->> 'value' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'value')::numeric END AS value,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'inventory-management' AND r.page_id = 'movements';
COMMENT ON VIEW pages.inventory_management__movements IS 'Inventory management > Transactions > Inventory movements';

-- Transfer orders (Transactions): 6 columns
CREATE OR REPLACE VIEW pages.inventory_management__transfer_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'from' AS from,
  r.data ->> 'to' AS to,
  CASE WHEN r.data ->> 'ship' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'ship', 10)::date END AS ship,
  CASE WHEN jsonb_typeof(r.data -> 'lines') = 'number' THEN (r.data ->> 'lines')::numeric WHEN r.data ->> 'lines' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'lines')::numeric END AS lines,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'inventory-management' AND r.page_id = 'transfer-orders';
COMMENT ON VIEW pages.inventory_management__transfer_orders IS 'Inventory management > Transactions > Transfer orders';

-- Counting journals (Transactions): 6 columns
CREATE OR REPLACE VIEW pages.inventory_management__counts AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'warehouse' AS warehouse,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'lines') = 'number' THEN (r.data ->> 'lines')::numeric WHEN r.data ->> 'lines' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'lines')::numeric END AS lines,
  CASE WHEN jsonb_typeof(r.data -> 'variance') = 'number' THEN (r.data ->> 'variance')::numeric WHEN r.data ->> 'variance' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'variance')::numeric END AS variance,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'inventory-management' AND r.page_id = 'counts';
COMMENT ON VIEW pages.inventory_management__counts IS 'Inventory management > Transactions > Counting journals';

-- ---------------------------------------------------------------------
-- Procurement
-- ---------------------------------------------------------------------
-- Purchase orders (Purchase orders): 7 columns
CREATE OR REPLACE VIEW pages.procurement__purchase_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'vendor' AS vendor,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN r.data ->> 'delivery' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'delivery', 10)::date END AS delivery,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'buyer' AS buyer,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'purchase-orders';
COMMENT ON VIEW pages.procurement__purchase_orders IS 'Procurement > Purchase orders > Purchase orders';

-- Purchase requisitions (Purchase requisitions): 8 columns
CREATE OR REPLACE VIEW pages.procurement__requisitions AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'description' AS description,
  r.data ->> 'requester' AS requester,
  r.data ->> 'department' AS department,
  CASE WHEN r.data ->> 'required' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'required', 10)::date END AS required,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'approver' AS approver,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'requisitions';
COMMENT ON VIEW pages.procurement__requisitions IS 'Procurement > Purchase requisitions > Purchase requisitions';

-- Quotations (Quotations): 6 columns
CREATE OR REPLACE VIEW pages.procurement__rfqs AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'title' AS title,
  r.data ->> 'category' AS category,
  CASE WHEN jsonb_typeof(r.data -> 'invited') = 'number' THEN (r.data ->> 'invited')::numeric WHEN r.data ->> 'invited' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'invited')::numeric END AS invited,
  CASE WHEN r.data ->> 'close' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'close', 10)::date END AS close,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'rfqs';
COMMENT ON VIEW pages.procurement__rfqs IS 'Procurement > Quotations > Quotations';

-- Purchase agreements (Purchase agreements): 7 columns
CREATE OR REPLACE VIEW pages.procurement__agreements AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'vendor' AS vendor,
  CASE WHEN r.data ->> 'from' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'from', 10)::date END AS from,
  CASE WHEN r.data ->> 'to' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'to', 10)::date END AS to,
  CASE WHEN jsonb_typeof(r.data -> 'committed') = 'number' THEN (r.data ->> 'committed')::numeric WHEN r.data ->> 'committed' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'committed')::numeric END AS committed,
  CASE WHEN jsonb_typeof(r.data -> 'utilized') = 'number' THEN (r.data ->> 'utilized')::numeric WHEN r.data ->> 'utilized' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'utilized')::numeric END AS utilized,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'agreements';
COMMENT ON VIEW pages.procurement__agreements IS 'Procurement > Purchase agreements > Purchase agreements';

-- My Purchase order (Purchase orders): 7 columns
CREATE OR REPLACE VIEW pages.procurement__my_purchase_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'vendor' AS vendor,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN r.data ->> 'delivery' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'delivery', 10)::date END AS delivery,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'buyer' AS buyer,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
-- Filtered view of purchase-orders; "mine" (buyer) is applied in the app
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'purchase-orders';
COMMENT ON VIEW pages.procurement__my_purchase_orders IS 'Procurement > Purchase orders > My Purchase order';

-- Draft purchase orders (Purchase orders): 7 columns
CREATE OR REPLACE VIEW pages.procurement__draft_purchase_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'vendor' AS vendor,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN r.data ->> 'delivery' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'delivery', 10)::date END AS delivery,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'buyer' AS buyer,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
-- Filtered view of purchase-orders (status Draft)
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'purchase-orders' AND r.status IN ('Draft');
COMMENT ON VIEW pages.procurement__draft_purchase_orders IS 'Procurement > Purchase orders > Draft purchase orders';

-- InReview purchase orders (Purchase orders): 7 columns
CREATE OR REPLACE VIEW pages.procurement__in_review_purchase_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'vendor' AS vendor,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN r.data ->> 'delivery' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'delivery', 10)::date END AS delivery,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'buyer' AS buyer,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
-- Filtered view of purchase-orders (status In review)
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'purchase-orders' AND r.status IN ('In review');
COMMENT ON VIEW pages.procurement__in_review_purchase_orders IS 'Procurement > Purchase orders > InReview purchase orders';

-- Approved purchase orders (Purchase orders): 7 columns
CREATE OR REPLACE VIEW pages.procurement__approved_purchase_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'vendor' AS vendor,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN r.data ->> 'delivery' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'delivery', 10)::date END AS delivery,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'buyer' AS buyer,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
-- Filtered view of purchase-orders (status Approved)
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'purchase-orders' AND r.status IN ('Approved');
COMMENT ON VIEW pages.procurement__approved_purchase_orders IS 'Procurement > Purchase orders > Approved purchase orders';

-- Confirm purchase orders (Purchase orders): 7 columns
CREATE OR REPLACE VIEW pages.procurement__confirmed_purchase_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'vendor' AS vendor,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN r.data ->> 'delivery' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'delivery', 10)::date END AS delivery,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'buyer' AS buyer,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
-- Filtered view of purchase-orders (status Confirmed)
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'purchase-orders' AND r.status IN ('Confirmed');
COMMENT ON VIEW pages.procurement__confirmed_purchase_orders IS 'Procurement > Purchase orders > Confirm purchase orders';

-- Cancelled purchase orders (Purchase orders): 7 columns
CREATE OR REPLACE VIEW pages.procurement__cancelled_purchase_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'vendor' AS vendor,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN r.data ->> 'delivery' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'delivery', 10)::date END AS delivery,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'buyer' AS buyer,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
-- Filtered view of purchase-orders (status Cancelled)
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'purchase-orders' AND r.status IN ('Cancelled');
COMMENT ON VIEW pages.procurement__cancelled_purchase_orders IS 'Procurement > Purchase orders > Cancelled purchase orders';

-- GRN purchase orders (Purchase orders): 7 columns
CREATE OR REPLACE VIEW pages.procurement__grn_purchase_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'vendor' AS vendor,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN r.data ->> 'delivery' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'delivery', 10)::date END AS delivery,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'buyer' AS buyer,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
-- Filtered view of purchase-orders (status Partially received, Received)
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'purchase-orders' AND r.status IN ('Partially received', 'Received');
COMMENT ON VIEW pages.procurement__grn_purchase_orders IS 'Procurement > Purchase orders > GRN purchase orders';

-- Backorder purchase lines details (Purchase orders > Follow-up): 10 columns
CREATE OR REPLACE VIEW pages.procurement__backorder_purchase_lines AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  CASE WHEN jsonb_typeof(r.data -> 'line') = 'number' THEN (r.data ->> 'line')::numeric WHEN r.data ->> 'line' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'line')::numeric END AS line,
  r.data ->> 'item' AS item,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN jsonb_typeof(r.data -> 'ordered') = 'number' THEN (r.data ->> 'ordered')::numeric WHEN r.data ->> 'ordered' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'ordered')::numeric END AS ordered,
  CASE WHEN jsonb_typeof(r.data -> 'received') = 'number' THEN (r.data ->> 'received')::numeric WHEN r.data ->> 'received' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'received')::numeric END AS received,
  CASE WHEN jsonb_typeof(r.data -> 'remaining') = 'number' THEN (r.data ->> 'remaining')::numeric WHEN r.data ->> 'remaining' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'remaining')::numeric END AS remaining,
  CASE WHEN r.data ->> 'delivery' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'delivery', 10)::date END AS delivery,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
-- Filtered view of open-purchase-order-lines (status Backordered)
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'open-purchase-order-lines' AND r.status IN ('Backordered');
COMMENT ON VIEW pages.procurement__backorder_purchase_lines IS 'Procurement > Purchase orders > Backorder purchase lines details';

-- Open purchase order lines (Purchase orders > Follow-up): 10 columns
CREATE OR REPLACE VIEW pages.procurement__open_purchase_order_lines AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  CASE WHEN jsonb_typeof(r.data -> 'line') = 'number' THEN (r.data ->> 'line')::numeric WHEN r.data ->> 'line' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'line')::numeric END AS line,
  r.data ->> 'item' AS item,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN jsonb_typeof(r.data -> 'ordered') = 'number' THEN (r.data ->> 'ordered')::numeric WHEN r.data ->> 'ordered' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'ordered')::numeric END AS ordered,
  CASE WHEN jsonb_typeof(r.data -> 'received') = 'number' THEN (r.data ->> 'received')::numeric WHEN r.data ->> 'received' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'received')::numeric END AS received,
  CASE WHEN jsonb_typeof(r.data -> 'remaining') = 'number' THEN (r.data ->> 'remaining')::numeric WHEN r.data ->> 'remaining' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'remaining')::numeric END AS remaining,
  CASE WHEN r.data ->> 'delivery' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'delivery', 10)::date END AS delivery,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'open-purchase-order-lines';
COMMENT ON VIEW pages.procurement__open_purchase_order_lines IS 'Procurement > Purchase orders > Open purchase order lines';

-- Planned purchase orders (Purchase orders > Planned purchase orders): 8 columns
CREATE OR REPLACE VIEW pages.procurement__planned_purchase_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'item' AS item,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN r.data ->> 'requirement' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'requirement', 10)::date END AS requirement,
  CASE WHEN r.data ->> 'orderDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'orderDate', 10)::date END AS order_date,
  r.data ->> 'warehouse' AS warehouse,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'planned-purchase-orders';
COMMENT ON VIEW pages.procurement__planned_purchase_orders IS 'Procurement > Purchase orders > Planned purchase orders';

-- Planned purchase orders overdue (Purchase orders > Planned purchase orders): 8 columns
CREATE OR REPLACE VIEW pages.procurement__planned_purchase_orders_overdue AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'item' AS item,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN r.data ->> 'requirement' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'requirement', 10)::date END AS requirement,
  CASE WHEN r.data ->> 'orderDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'orderDate', 10)::date END AS order_date,
  r.data ->> 'warehouse' AS warehouse,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
-- Filtered view of planned-purchase-orders (status Overdue)
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'planned-purchase-orders' AND r.status IN ('Overdue');
COMMENT ON VIEW pages.procurement__planned_purchase_orders_overdue IS 'Procurement > Purchase orders > Planned purchase orders overdue';

-- Product receipt (Purchase orders > Receiving products): 9 columns
CREATE OR REPLACE VIEW pages.procurement__product_receipts AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'po' AS po,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'item' AS item,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'warehouse' AS warehouse,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'product-receipts';
COMMENT ON VIEW pages.procurement__product_receipts IS 'Procurement > Purchase orders > Product receipt';

-- Product receipts not invoiced (Purchase orders > Receiving products): 9 columns
CREATE OR REPLACE VIEW pages.procurement__product_receipts_not_invoiced AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'po' AS po,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'item' AS item,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'warehouse' AS warehouse,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
-- Filtered view of product-receipts (status Not invoiced)
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'product-receipts' AND r.status IN ('Not invoiced');
COMMENT ON VIEW pages.procurement__product_receipts_not_invoiced IS 'Procurement > Purchase orders > Product receipts not invoiced';

-- Products received from consignment inventory (Purchase orders > Receiving products): 7 columns
CREATE OR REPLACE VIEW pages.procurement__consignment_receipts AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'item' AS item,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'warehouse' AS warehouse,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'consignment-receipts';
COMMENT ON VIEW pages.procurement__consignment_receipts IS 'Procurement > Purchase orders > Products received from consignment inventory';

-- My Purchase requisitions (Purchase requisitions): 8 columns
CREATE OR REPLACE VIEW pages.procurement__my_purchase_requisitions AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'description' AS description,
  r.data ->> 'requester' AS requester,
  r.data ->> 'department' AS department,
  CASE WHEN r.data ->> 'required' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'required', 10)::date END AS required,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'approver' AS approver,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
-- Filtered view of requisitions; "mine" (requester) is applied in the app
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'requisitions';
COMMENT ON VIEW pages.procurement__my_purchase_requisitions IS 'Procurement > Purchase requisitions > My Purchase requisitions';

-- Purchase requisitions assigned to me (Purchase requisitions > Follow-up): 8 columns
CREATE OR REPLACE VIEW pages.procurement__requisitions_assigned_to_me AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'description' AS description,
  r.data ->> 'requester' AS requester,
  r.data ->> 'department' AS department,
  CASE WHEN r.data ->> 'required' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'required', 10)::date END AS required,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'approver' AS approver,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
-- Filtered view of requisitions (status In review); "mine" (approver) is applied in the app
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'requisitions' AND r.status IN ('In review');
COMMENT ON VIEW pages.procurement__requisitions_assigned_to_me IS 'Procurement > Purchase requisitions > Purchase requisitions assigned to me';

-- Purchase requisition details (Purchase requisitions > Follow-up): 9 columns
CREATE OR REPLACE VIEW pages.procurement__purchase_requisition_details AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  CASE WHEN jsonb_typeof(r.data -> 'line') = 'number' THEN (r.data ->> 'line')::numeric WHEN r.data ->> 'line' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'line')::numeric END AS line,
  r.data ->> 'item' AS item,
  r.data ->> 'category' AS category,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'requester' AS requester,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'purchase-requisition-details';
COMMENT ON VIEW pages.procurement__purchase_requisition_details IS 'Procurement > Purchase requisitions > Purchase requisition details';

-- Consolidation Purchase requisitions (Purchase requisitions > Purchase requisition processing): 8 columns
CREATE OR REPLACE VIEW pages.procurement__consolidate_requisitions AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'category' AS category,
  CASE WHEN jsonb_typeof(r.data -> 'requisitions') = 'number' THEN (r.data ->> 'requisitions')::numeric WHEN r.data ->> 'requisitions' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'requisitions')::numeric END AS requisitions,
  CASE WHEN jsonb_typeof(r.data -> 'lines') = 'number' THEN (r.data ->> 'lines')::numeric WHEN r.data ->> 'lines' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'lines')::numeric END AS lines,
  r.data ->> 'buyer' AS buyer,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'consolidate-requisitions';
COMMENT ON VIEW pages.procurement__consolidate_requisitions IS 'Procurement > Purchase requisitions > Consolidation Purchase requisitions';

-- Release Purchase requisitions (Purchase requisitions > Purchase requisition processing): 8 columns
CREATE OR REPLACE VIEW pages.procurement__release_requisitions AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'category' AS category,
  CASE WHEN jsonb_typeof(r.data -> 'requisitions') = 'number' THEN (r.data ->> 'requisitions')::numeric WHEN r.data ->> 'requisitions' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'requisitions')::numeric END AS requisitions,
  CASE WHEN jsonb_typeof(r.data -> 'lines') = 'number' THEN (r.data ->> 'lines')::numeric WHEN r.data ->> 'lines' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'lines')::numeric END AS lines,
  r.data ->> 'buyer' AS buyer,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'release-requisitions';
COMMENT ON VIEW pages.procurement__release_requisitions IS 'Procurement > Purchase requisitions > Release Purchase requisitions';

-- Auto Release Purchase requisitions (Purchase requisitions > Purchase requisition processing): 8 columns
CREATE OR REPLACE VIEW pages.procurement__auto_release_requisitions AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'category' AS category,
  CASE WHEN jsonb_typeof(r.data -> 'requisitions') = 'number' THEN (r.data ->> 'requisitions')::numeric WHEN r.data ->> 'requisitions' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'requisitions')::numeric END AS requisitions,
  CASE WHEN jsonb_typeof(r.data -> 'lines') = 'number' THEN (r.data ->> 'lines')::numeric WHEN r.data ->> 'lines' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'lines')::numeric END AS lines,
  r.data ->> 'buyer' AS buyer,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'auto-release-requisitions';
COMMENT ON VIEW pages.procurement__auto_release_requisitions IS 'Procurement > Purchase requisitions > Auto Release Purchase requisitions';

-- Open Quotations (Quotations): 6 columns
CREATE OR REPLACE VIEW pages.procurement__open_quotations AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'title' AS title,
  r.data ->> 'category' AS category,
  CASE WHEN jsonb_typeof(r.data -> 'invited') = 'number' THEN (r.data ->> 'invited')::numeric WHEN r.data ->> 'invited' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'invited')::numeric END AS invited,
  CASE WHEN r.data ->> 'close' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'close', 10)::date END AS close,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
-- Filtered view of rfqs (status Draft, Sent, Bids received)
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'rfqs' AND r.status IN ('Draft', 'Sent', 'Bids received');
COMMENT ON VIEW pages.procurement__open_quotations IS 'Procurement > Quotations > Open Quotations';

-- Sent Quotations (Quotations > Follow-up): 6 columns
CREATE OR REPLACE VIEW pages.procurement__sent_quotations AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'title' AS title,
  r.data ->> 'category' AS category,
  CASE WHEN jsonb_typeof(r.data -> 'invited') = 'number' THEN (r.data ->> 'invited')::numeric WHEN r.data ->> 'invited' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'invited')::numeric END AS invited,
  CASE WHEN r.data ->> 'close' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'close', 10)::date END AS close,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
-- Filtered view of rfqs (status Sent)
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'rfqs' AND r.status IN ('Sent');
COMMENT ON VIEW pages.procurement__sent_quotations IS 'Procurement > Quotations > Sent Quotations';

-- Quotations follow-up (Quotations > Follow-up): 7 columns
CREATE OR REPLACE VIEW pages.procurement__quotations_follow_up AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN r.data ->> 'sent' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'sent', 10)::date END AS sent,
  CASE WHEN r.data ->> 'reply' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'reply', 10)::date END AS reply,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  CASE WHEN jsonb_typeof(r.data -> 'reminders') = 'number' THEN (r.data ->> 'reminders')::numeric WHEN r.data ->> 'reminders' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'reminders')::numeric END AS reminders,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'quotations-follow-up';
COMMENT ON VIEW pages.procurement__quotations_follow_up IS 'Procurement > Quotations > Quotations follow-up';

-- Quotations journals (Quotations > Follow-up): 7 columns
CREATE OR REPLACE VIEW pages.procurement__quotations_journals AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN r.data ->> 'sent' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'sent', 10)::date END AS sent,
  CASE WHEN r.data ->> 'reply' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'reply', 10)::date END AS reply,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  CASE WHEN jsonb_typeof(r.data -> 'reminders') = 'number' THEN (r.data ->> 'reminders')::numeric WHEN r.data ->> 'reminders' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'reminders')::numeric END AS reminders,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'quotations-journals';
COMMENT ON VIEW pages.procurement__quotations_journals IS 'Procurement > Quotations > Quotations journals';

-- Quotations Reminder (Quotations > Follow-up): 7 columns
CREATE OR REPLACE VIEW pages.procurement__quotations_reminder AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN r.data ->> 'sent' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'sent', 10)::date END AS sent,
  CASE WHEN r.data ->> 'reply' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'reply', 10)::date END AS reply,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  CASE WHEN jsonb_typeof(r.data -> 'reminders') = 'number' THEN (r.data ->> 'reminders')::numeric WHEN r.data ->> 'reminders' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'reminders')::numeric END AS reminders,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'quotations-reminder';
COMMENT ON VIEW pages.procurement__quotations_reminder IS 'Procurement > Quotations > Quotations Reminder';

-- Quotations Summary (Quotations > Follow-up): 8 columns
CREATE OR REPLACE VIEW pages.procurement__quotations_summary AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'item' AS item,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN jsonb_typeof(r.data -> 'quoted') = 'number' THEN (r.data ->> 'quoted')::numeric WHEN r.data ->> 'quoted' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'quoted')::numeric END AS quoted,
  CASE WHEN jsonb_typeof(r.data -> 'best') = 'number' THEN (r.data ->> 'best')::numeric WHEN r.data ->> 'best' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'best')::numeric END AS best,
  CASE WHEN jsonb_typeof(r.data -> 'variance') = 'number' THEN (r.data ->> 'variance')::numeric WHEN r.data ->> 'variance' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'variance')::numeric END AS variance,
  CASE WHEN jsonb_typeof(r.data -> 'leadTime') = 'number' THEN (r.data ->> 'leadTime')::numeric WHEN r.data ->> 'leadTime' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'leadTime')::numeric END AS lead_time,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'quotations-summary';
COMMENT ON VIEW pages.procurement__quotations_summary IS 'Procurement > Quotations > Quotations Summary';

-- Global Supplier (Suppliers): 8 columns
CREATE OR REPLACE VIEW pages.procurement__global_suppliers AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'group' AS group,
  r.data ->> 'country' AS country,
  r.data ->> 'category' AS category,
  r.data ->> 'currency' AS currency,
  r.data ->> 'terms' AS terms,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'global-suppliers';
COMMENT ON VIEW pages.procurement__global_suppliers IS 'Procurement > Suppliers > Global Supplier';

-- Released Supplier (Suppliers): 8 columns
CREATE OR REPLACE VIEW pages.procurement__released_suppliers AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'company' AS company,
  r.data ->> 'group' AS group,
  r.data ->> 'currency' AS currency,
  r.data ->> 'terms' AS terms,
  CASE WHEN jsonb_typeof(r.data -> 'balance') = 'number' THEN (r.data ->> 'balance')::numeric WHEN r.data ->> 'balance' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'balance')::numeric END AS balance,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'released-suppliers';
COMMENT ON VIEW pages.procurement__released_suppliers IS 'Procurement > Suppliers > Released Supplier';

-- Inactive Supplier (Suppliers): 8 columns
CREATE OR REPLACE VIEW pages.procurement__inactive_suppliers AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'group' AS group,
  r.data ->> 'country' AS country,
  r.data ->> 'category' AS category,
  r.data ->> 'currency' AS currency,
  r.data ->> 'terms' AS terms,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
-- Filtered view of global-suppliers (status Inactive)
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'global-suppliers' AND r.status IN ('Inactive');
COMMENT ON VIEW pages.procurement__inactive_suppliers IS 'Procurement > Suppliers > Inactive Supplier';

-- Approved Supplier vs item (Suppliers > Supplier/item relations): 7 columns
CREATE OR REPLACE VIEW pages.procurement__approved_supplier_item AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'item' AS item,
  CASE WHEN r.data ->> 'from' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'from', 10)::date END AS from,
  CASE WHEN r.data ->> 'to' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'to', 10)::date END AS to,
  r.data ->> 'level' AS level,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'approved-supplier-item';
COMMENT ON VIEW pages.procurement__approved_supplier_item IS 'Procurement > Suppliers > Approved Supplier vs item';

-- Approved Supplier vs Category (Suppliers > Supplier/item relations): 7 columns
CREATE OR REPLACE VIEW pages.procurement__approved_supplier_category AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'category' AS category,
  CASE WHEN r.data ->> 'from' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'from', 10)::date END AS from,
  CASE WHEN r.data ->> 'to' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'to', 10)::date END AS to,
  r.data ->> 'level' AS level,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'approved-supplier-category';
COMMENT ON VIEW pages.procurement__approved_supplier_category IS 'Procurement > Suppliers > Approved Supplier vs Category';

-- Supplier Onboarding (Suppliers > Supplier Portal): 8 columns
CREATE OR REPLACE VIEW pages.procurement__supplier_onboarding AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'country' AS country,
  r.data ->> 'category' AS category,
  r.data ->> 'owner' AS owner,
  CASE WHEN r.data ->> 'submitted' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'submitted', 10)::date END AS submitted,
  CASE WHEN jsonb_typeof(r.data -> 'progress') = 'number' THEN (r.data ->> 'progress')::numeric WHEN r.data ->> 'progress' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'progress')::numeric END AS progress,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'supplier-onboarding';
COMMENT ON VIEW pages.procurement__supplier_onboarding IS 'Procurement > Suppliers > Supplier Onboarding';

-- Supplier Portal requests (Suppliers > Supplier Portal): 6 columns
CREATE OR REPLACE VIEW pages.procurement__supplier_portal_requests AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'type' AS type,
  r.data ->> 'contact' AS contact,
  CASE WHEN r.data ->> 'submitted' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'submitted', 10)::date END AS submitted,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'supplier-portal-requests';
COMMENT ON VIEW pages.procurement__supplier_portal_requests IS 'Procurement > Suppliers > Supplier Portal requests';

-- Purchase agreement fulfillment (Purchase agreements): 7 columns
CREATE OR REPLACE VIEW pages.procurement__agreement_fulfillment AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN jsonb_typeof(r.data -> 'committed') = 'number' THEN (r.data ->> 'committed')::numeric WHEN r.data ->> 'committed' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'committed')::numeric END AS committed,
  CASE WHEN jsonb_typeof(r.data -> 'released') = 'number' THEN (r.data ->> 'released')::numeric WHEN r.data ->> 'released' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'released')::numeric END AS released,
  CASE WHEN jsonb_typeof(r.data -> 'fulfilled') = 'number' THEN (r.data ->> 'fulfilled')::numeric WHEN r.data ->> 'fulfilled' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'fulfilled')::numeric END AS fulfilled,
  CASE WHEN r.data ->> 'to' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'to', 10)::date END AS to,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'agreement-fulfillment';
COMMENT ON VIEW pages.procurement__agreement_fulfillment IS 'Procurement > Purchase agreements > Purchase agreement fulfillment';

-- Consignment orders (Consignment): 8 columns
CREATE OR REPLACE VIEW pages.procurement__consignment_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'item' AS item,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN r.data ->> 'delivery' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'delivery', 10)::date END AS delivery,
  r.data ->> 'warehouse' AS warehouse,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'consignment-orders';
COMMENT ON VIEW pages.procurement__consignment_orders IS 'Procurement > Consignment > Consignment orders';

-- Inventory ownership change (Consignment): 7 columns
CREATE OR REPLACE VIEW pages.procurement__inventory_ownership_change AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'item' AS item,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'inventory-ownership-change';
COMMENT ON VIEW pages.procurement__inventory_ownership_change IS 'Procurement > Consignment > Inventory ownership change';

-- GRN Register (Inquiries and reports): 9 columns
CREATE OR REPLACE VIEW pages.procurement__grn_register AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'po' AS po,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'item' AS item,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'user' AS user,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'grn-register';
COMMENT ON VIEW pages.procurement__grn_register IS 'Procurement > Inquiries and reports > GRN Register';

-- Transaction Receiving Register (Inquiries and reports): 9 columns
CREATE OR REPLACE VIEW pages.procurement__receiving_register AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'po' AS po,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'item' AS item,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'user' AS user,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'receiving-register';
COMMENT ON VIEW pages.procurement__receiving_register IS 'Procurement > Inquiries and reports > Transaction Receiving Register';

-- Global Transaction Receiving Register (Inquiries and reports): 9 columns
CREATE OR REPLACE VIEW pages.procurement__global_receiving_register AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'po' AS po,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'item' AS item,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'user' AS user,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'global-receiving-register';
COMMENT ON VIEW pages.procurement__global_receiving_register IS 'Procurement > Inquiries and reports > Global Transaction Receiving Register';

-- Confirmation (Inquiries and reports > Order posting): 8 columns
CREATE OR REPLACE VIEW pages.procurement__posting_confirmation AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'po' AS po,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'lines') = 'number' THEN (r.data ->> 'lines')::numeric WHEN r.data ->> 'lines' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'lines')::numeric END AS lines,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'user' AS user,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'posting-confirmation';
COMMENT ON VIEW pages.procurement__posting_confirmation IS 'Procurement > Inquiries and reports > Confirmation';

-- Product receipt (Inquiries and reports > Order posting): 8 columns
CREATE OR REPLACE VIEW pages.procurement__posting_product_receipt AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'po' AS po,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'lines') = 'number' THEN (r.data ->> 'lines')::numeric WHEN r.data ->> 'lines' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'lines')::numeric END AS lines,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'user' AS user,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'posting-product-receipt';
COMMENT ON VIEW pages.procurement__posting_product_receipt IS 'Procurement > Inquiries and reports > Product receipt';

-- Receipts list (Inquiries and reports > Order posting): 8 columns
CREATE OR REPLACE VIEW pages.procurement__posting_receipts_list AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'po' AS po,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'lines') = 'number' THEN (r.data ->> 'lines')::numeric WHEN r.data ->> 'lines' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'lines')::numeric END AS lines,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'user' AS user,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'posting-receipts-list';
COMMENT ON VIEW pages.procurement__posting_receipts_list IS 'Procurement > Inquiries and reports > Receipts list';

-- Purchase receiving log (Inquiries and reports > Transaction reports): 9 columns
CREATE OR REPLACE VIEW pages.procurement__purchase_receiving_log AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'po' AS po,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'item' AS item,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'user' AS user,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'purchase-receiving-log';
COMMENT ON VIEW pages.procurement__purchase_receiving_log IS 'Procurement > Inquiries and reports > Purchase receiving log';

-- Ledger posting for purchase orders (Inquiries and reports > Transaction reports): 7 columns
CREATE OR REPLACE VIEW pages.procurement__po_ledger_posting AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'po' AS po,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'account' AS account,
  CASE WHEN jsonb_typeof(r.data -> 'debit') = 'number' THEN (r.data ->> 'debit')::numeric WHEN r.data ->> 'debit' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'debit')::numeric END AS debit,
  CASE WHEN jsonb_typeof(r.data -> 'credit') = 'number' THEN (r.data ->> 'credit')::numeric WHEN r.data ->> 'credit' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'credit')::numeric END AS credit,
  r.data ->> 'postingType' AS posting_type,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'po-ledger-posting';
COMMENT ON VIEW pages.procurement__po_ledger_posting IS 'Procurement > Inquiries and reports > Ledger posting for purchase orders';

-- Suppliers (Inquiries and reports > Supplier reports): 7 columns
CREATE OR REPLACE VIEW pages.procurement__report_suppliers AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'group' AS group,
  r.data ->> 'country' AS country,
  r.data ->> 'phone' AS phone,
  r.data ->> 'contact' AS contact,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-suppliers';
COMMENT ON VIEW pages.procurement__report_suppliers IS 'Procurement > Inquiries and reports > Suppliers';

-- Supplier base data (Inquiries and reports > Supplier reports): 7 columns
CREATE OR REPLACE VIEW pages.procurement__report_supplier_base_data AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'group' AS group,
  r.data ->> 'country' AS country,
  r.data ->> 'phone' AS phone,
  r.data ->> 'contact' AS contact,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-supplier-base-data';
COMMENT ON VIEW pages.procurement__report_supplier_base_data IS 'Procurement > Inquiries and reports > Supplier base data';

-- Supplier phone list (Inquiries and reports > Supplier reports): 7 columns
CREATE OR REPLACE VIEW pages.procurement__report_supplier_phone_list AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'group' AS group,
  r.data ->> 'country' AS country,
  r.data ->> 'phone' AS phone,
  r.data ->> 'contact' AS contact,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-supplier-phone-list';
COMMENT ON VIEW pages.procurement__report_supplier_phone_list IS 'Procurement > Inquiries and reports > Supplier phone list';

-- Supplier Bank Account Inquiry (Inquiries and reports > Supplier reports): 7 columns
CREATE OR REPLACE VIEW pages.procurement__report_supplier_bank_accounts AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'bank' AS bank,
  r.data ->> 'iban' AS iban,
  r.data ->> 'currency' AS currency,
  CASE WHEN r.data ->> 'verified' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'verified', 10)::date END AS verified,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-supplier-bank-accounts';
COMMENT ON VIEW pages.procurement__report_supplier_bank_accounts IS 'Procurement > Inquiries and reports > Supplier Bank Account Inquiry';

-- Supplier certification inquiry (Inquiries and reports > Supplier reports): 6 columns
CREATE OR REPLACE VIEW pages.procurement__report_supplier_certifications AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'type' AS type,
  CASE WHEN r.data ->> 'issued' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'issued', 10)::date END AS issued,
  CASE WHEN r.data ->> 'expires' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'expires', 10)::date END AS expires,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-supplier-certifications';
COMMENT ON VIEW pages.procurement__report_supplier_certifications IS 'Procurement > Inquiries and reports > Supplier certification inquiry';

-- Supplier detail report (Inquiries and reports > Supplier reports): 7 columns
CREATE OR REPLACE VIEW pages.procurement__report_supplier_detail AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'group' AS group,
  r.data ->> 'country' AS country,
  r.data ->> 'phone' AS phone,
  r.data ->> 'contact' AS contact,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-supplier-detail';
COMMENT ON VIEW pages.procurement__report_supplier_detail IS 'Procurement > Inquiries and reports > Supplier detail report';

-- Categories (Inquiries and reports > Procurement category reports): 6 columns
CREATE OR REPLACE VIEW pages.procurement__report_categories AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'category' AS category,
  r.data ->> 'parent' AS parent,
  CASE WHEN jsonb_typeof(r.data -> 'suppliers') = 'number' THEN (r.data ->> 'suppliers')::numeric WHEN r.data ->> 'suppliers' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'suppliers')::numeric END AS suppliers,
  r.data ->> 'commodity' AS commodity,
  CASE WHEN jsonb_typeof(r.data -> 'spend') = 'number' THEN (r.data ->> 'spend')::numeric WHEN r.data ->> 'spend' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'spend')::numeric END AS spend,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-categories';
COMMENT ON VIEW pages.procurement__report_categories IS 'Procurement > Inquiries and reports > Categories';

-- Suppliers by category (Inquiries and reports > Procurement category reports): 5 columns
CREATE OR REPLACE VIEW pages.procurement__report_suppliers_by_category AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'category' AS category,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'level' AS level,
  CASE WHEN jsonb_typeof(r.data -> 'spend') = 'number' THEN (r.data ->> 'spend')::numeric WHEN r.data ->> 'spend' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'spend')::numeric END AS spend,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-suppliers-by-category';
COMMENT ON VIEW pages.procurement__report_suppliers_by_category IS 'Procurement > Inquiries and reports > Suppliers by category';

-- Commodity codes by category (Inquiries and reports > Procurement category reports): 6 columns
CREATE OR REPLACE VIEW pages.procurement__report_commodity_codes AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'category' AS category,
  r.data ->> 'parent' AS parent,
  CASE WHEN jsonb_typeof(r.data -> 'suppliers') = 'number' THEN (r.data ->> 'suppliers')::numeric WHEN r.data ->> 'suppliers' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'suppliers')::numeric END AS suppliers,
  r.data ->> 'commodity' AS commodity,
  CASE WHEN jsonb_typeof(r.data -> 'spend') = 'number' THEN (r.data ->> 'spend')::numeric WHEN r.data ->> 'spend' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'spend')::numeric END AS spend,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-commodity-codes';
COMMENT ON VIEW pages.procurement__report_commodity_codes IS 'Procurement > Inquiries and reports > Commodity codes by category';

-- Open PO lines by delivery date report (Inquiries and reports > Status): 8 columns
CREATE OR REPLACE VIEW pages.procurement__report_open_lines_by_date AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  CASE WHEN jsonb_typeof(r.data -> 'line') = 'number' THEN (r.data ->> 'line')::numeric WHEN r.data ->> 'line' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'line')::numeric END AS line,
  r.data ->> 'item' AS item,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN r.data ->> 'delivery' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'delivery', 10)::date END AS delivery,
  CASE WHEN jsonb_typeof(r.data -> 'remaining') = 'number' THEN (r.data ->> 'remaining')::numeric WHEN r.data ->> 'remaining' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'remaining')::numeric END AS remaining,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-open-lines-by-date';
COMMENT ON VIEW pages.procurement__report_open_lines_by_date IS 'Procurement > Inquiries and reports > Open PO lines by delivery date report';

-- Open PO lines by item report (Inquiries and reports > Status): 8 columns
CREATE OR REPLACE VIEW pages.procurement__report_open_lines_by_item AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  CASE WHEN jsonb_typeof(r.data -> 'line') = 'number' THEN (r.data ->> 'line')::numeric WHEN r.data ->> 'line' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'line')::numeric END AS line,
  r.data ->> 'item' AS item,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN r.data ->> 'delivery' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'delivery', 10)::date END AS delivery,
  CASE WHEN jsonb_typeof(r.data -> 'remaining') = 'number' THEN (r.data ->> 'remaining')::numeric WHEN r.data ->> 'remaining' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'remaining')::numeric END AS remaining,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-open-lines-by-item';
COMMENT ON VIEW pages.procurement__report_open_lines_by_item IS 'Procurement > Inquiries and reports > Open PO lines by item report';

-- Open PO lines by Supplier report (Inquiries and reports > Status): 8 columns
CREATE OR REPLACE VIEW pages.procurement__report_open_lines_by_supplier AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  CASE WHEN jsonb_typeof(r.data -> 'line') = 'number' THEN (r.data ->> 'line')::numeric WHEN r.data ->> 'line' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'line')::numeric END AS line,
  r.data ->> 'item' AS item,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN r.data ->> 'delivery' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'delivery', 10)::date END AS delivery,
  CASE WHEN jsonb_typeof(r.data -> 'remaining') = 'number' THEN (r.data ->> 'remaining')::numeric WHEN r.data ->> 'remaining' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'remaining')::numeric END AS remaining,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-open-lines-by-supplier';
COMMENT ON VIEW pages.procurement__report_open_lines_by_supplier IS 'Procurement > Inquiries and reports > Open PO lines by Supplier report';

-- Open PO report (Inquiries and reports > Status): 7 columns
CREATE OR REPLACE VIEW pages.procurement__report_open_po AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'category' AS category,
  r.data ->> 'buyer' AS buyer,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-open-po';
COMMENT ON VIEW pages.procurement__report_open_po IS 'Procurement > Inquiries and reports > Open PO report';

-- Purchase agreement fulfillment report (Inquiries and reports > Status): 7 columns
CREATE OR REPLACE VIEW pages.procurement__report_agreement_fulfillment AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN jsonb_typeof(r.data -> 'committed') = 'number' THEN (r.data ->> 'committed')::numeric WHEN r.data ->> 'committed' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'committed')::numeric END AS committed,
  CASE WHEN jsonb_typeof(r.data -> 'released') = 'number' THEN (r.data ->> 'released')::numeric WHEN r.data ->> 'released' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'released')::numeric END AS released,
  CASE WHEN jsonb_typeof(r.data -> 'fulfilled') = 'number' THEN (r.data ->> 'fulfilled')::numeric WHEN r.data ->> 'fulfilled' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'fulfilled')::numeric END AS fulfilled,
  CASE WHEN r.data ->> 'to' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'to', 10)::date END AS to,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-agreement-fulfillment';
COMMENT ON VIEW pages.procurement__report_agreement_fulfillment IS 'Procurement > Inquiries and reports > Purchase agreement fulfillment report';

-- Supplier/Item statistics (Inquiries and reports > Supplier statistics): 8 columns
CREATE OR REPLACE VIEW pages.procurement__report_supplier_item_stats AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'item' AS item,
  CASE WHEN jsonb_typeof(r.data -> 'orders') = 'number' THEN (r.data ->> 'orders')::numeric WHEN r.data ->> 'orders' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'orders')::numeric END AS orders,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  CASE WHEN jsonb_typeof(r.data -> 'onTime') = 'number' THEN (r.data ->> 'onTime')::numeric WHEN r.data ->> 'onTime' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'onTime')::numeric END AS on_time,
  CASE WHEN jsonb_typeof(r.data -> 'quality') = 'number' THEN (r.data ->> 'quality')::numeric WHEN r.data ->> 'quality' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'quality')::numeric END AS quality,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-supplier-item-stats';
COMMENT ON VIEW pages.procurement__report_supplier_item_stats IS 'Procurement > Inquiries and reports > Supplier/Item statistics';

-- Item/Supplier statistics (Inquiries and reports > Supplier statistics): 8 columns
CREATE OR REPLACE VIEW pages.procurement__report_item_supplier_stats AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'item' AS item,
  CASE WHEN jsonb_typeof(r.data -> 'orders') = 'number' THEN (r.data ->> 'orders')::numeric WHEN r.data ->> 'orders' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'orders')::numeric END AS orders,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  CASE WHEN jsonb_typeof(r.data -> 'onTime') = 'number' THEN (r.data ->> 'onTime')::numeric WHEN r.data ->> 'onTime' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'onTime')::numeric END AS on_time,
  CASE WHEN jsonb_typeof(r.data -> 'quality') = 'number' THEN (r.data ->> 'quality')::numeric WHEN r.data ->> 'quality' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'quality')::numeric END AS quality,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-item-supplier-stats';
COMMENT ON VIEW pages.procurement__report_item_supplier_stats IS 'Procurement > Inquiries and reports > Item/Supplier statistics';

-- Top Suppliers (Inquiries and reports > Supplier statistics): 8 columns
CREATE OR REPLACE VIEW pages.procurement__report_top_suppliers AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'item' AS item,
  CASE WHEN jsonb_typeof(r.data -> 'orders') = 'number' THEN (r.data ->> 'orders')::numeric WHEN r.data ->> 'orders' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'orders')::numeric END AS orders,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  CASE WHEN jsonb_typeof(r.data -> 'onTime') = 'number' THEN (r.data ->> 'onTime')::numeric WHEN r.data ->> 'onTime' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'onTime')::numeric END AS on_time,
  CASE WHEN jsonb_typeof(r.data -> 'quality') = 'number' THEN (r.data ->> 'quality')::numeric WHEN r.data ->> 'quality' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'quality')::numeric END AS quality,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-top-suppliers';
COMMENT ON VIEW pages.procurement__report_top_suppliers IS 'Procurement > Inquiries and reports > Top Suppliers';

-- Supplier Performance Report (Inquiries and reports > Supplier statistics): 8 columns
CREATE OR REPLACE VIEW pages.procurement__report_supplier_performance AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'item' AS item,
  CASE WHEN jsonb_typeof(r.data -> 'orders') = 'number' THEN (r.data ->> 'orders')::numeric WHEN r.data ->> 'orders' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'orders')::numeric END AS orders,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  CASE WHEN jsonb_typeof(r.data -> 'onTime') = 'number' THEN (r.data ->> 'onTime')::numeric WHEN r.data ->> 'onTime' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'onTime')::numeric END AS on_time,
  CASE WHEN jsonb_typeof(r.data -> 'quality') = 'number' THEN (r.data ->> 'quality')::numeric WHEN r.data ->> 'quality' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'quality')::numeric END AS quality,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-supplier-performance';
COMMENT ON VIEW pages.procurement__report_supplier_performance IS 'Procurement > Inquiries and reports > Supplier Performance Report';

-- Quotations item/Supplier (Inquiries and reports > Quotations statistics): 8 columns
CREATE OR REPLACE VIEW pages.procurement__report_quotes_item_supplier AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'item' AS item,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN jsonb_typeof(r.data -> 'quoted') = 'number' THEN (r.data ->> 'quoted')::numeric WHEN r.data ->> 'quoted' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'quoted')::numeric END AS quoted,
  CASE WHEN jsonb_typeof(r.data -> 'best') = 'number' THEN (r.data ->> 'best')::numeric WHEN r.data ->> 'best' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'best')::numeric END AS best,
  CASE WHEN jsonb_typeof(r.data -> 'variance') = 'number' THEN (r.data ->> 'variance')::numeric WHEN r.data ->> 'variance' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'variance')::numeric END AS variance,
  CASE WHEN jsonb_typeof(r.data -> 'leadTime') = 'number' THEN (r.data ->> 'leadTime')::numeric WHEN r.data ->> 'leadTime' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'leadTime')::numeric END AS lead_time,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-quotes-item-supplier';
COMMENT ON VIEW pages.procurement__report_quotes_item_supplier IS 'Procurement > Inquiries and reports > Quotations item/Supplier';

-- Quotations Supplier/item (Inquiries and reports > Quotations statistics): 8 columns
CREATE OR REPLACE VIEW pages.procurement__report_quotes_supplier_item AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'item' AS item,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN jsonb_typeof(r.data -> 'quoted') = 'number' THEN (r.data ->> 'quoted')::numeric WHEN r.data ->> 'quoted' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'quoted')::numeric END AS quoted,
  CASE WHEN jsonb_typeof(r.data -> 'best') = 'number' THEN (r.data ->> 'best')::numeric WHEN r.data ->> 'best' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'best')::numeric END AS best,
  CASE WHEN jsonb_typeof(r.data -> 'variance') = 'number' THEN (r.data ->> 'variance')::numeric WHEN r.data ->> 'variance' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'variance')::numeric END AS variance,
  CASE WHEN jsonb_typeof(r.data -> 'leadTime') = 'number' THEN (r.data ->> 'leadTime')::numeric WHEN r.data ->> 'leadTime' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'leadTime')::numeric END AS lead_time,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-quotes-supplier-item';
COMMENT ON VIEW pages.procurement__report_quotes_supplier_item IS 'Procurement > Inquiries and reports > Quotations Supplier/item';

-- Supplier performance (Inquiries and reports > Quotations statistics): 8 columns
CREATE OR REPLACE VIEW pages.procurement__report_quote_supplier_performance AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'item' AS item,
  CASE WHEN jsonb_typeof(r.data -> 'orders') = 'number' THEN (r.data ->> 'orders')::numeric WHEN r.data ->> 'orders' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'orders')::numeric END AS orders,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  CASE WHEN jsonb_typeof(r.data -> 'onTime') = 'number' THEN (r.data ->> 'onTime')::numeric WHEN r.data ->> 'onTime' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'onTime')::numeric END AS on_time,
  CASE WHEN jsonb_typeof(r.data -> 'quality') = 'number' THEN (r.data ->> 'quality')::numeric WHEN r.data ->> 'quality' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'quality')::numeric END AS quality,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-quote-supplier-performance';
COMMENT ON VIEW pages.procurement__report_quote_supplier_performance IS 'Procurement > Inquiries and reports > Supplier performance';

-- Cost Comparison Report (Inquiries and reports > Quotations statistics): 8 columns
CREATE OR REPLACE VIEW pages.procurement__report_cost_comparison AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'item' AS item,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN jsonb_typeof(r.data -> 'quoted') = 'number' THEN (r.data ->> 'quoted')::numeric WHEN r.data ->> 'quoted' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'quoted')::numeric END AS quoted,
  CASE WHEN jsonb_typeof(r.data -> 'best') = 'number' THEN (r.data ->> 'best')::numeric WHEN r.data ->> 'best' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'best')::numeric END AS best,
  CASE WHEN jsonb_typeof(r.data -> 'variance') = 'number' THEN (r.data ->> 'variance')::numeric WHEN r.data ->> 'variance' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'variance')::numeric END AS variance,
  CASE WHEN jsonb_typeof(r.data -> 'leadTime') = 'number' THEN (r.data ->> 'leadTime')::numeric WHEN r.data ->> 'leadTime' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'leadTime')::numeric END AS lead_time,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-cost-comparison';
COMMENT ON VIEW pages.procurement__report_cost_comparison IS 'Procurement > Inquiries and reports > Cost Comparison Report';

-- Purchase requisition statistics (Inquiries and reports > Purchase requisition statistics): 7 columns
CREATE OR REPLACE VIEW pages.procurement__report_requisition_stats AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'department' AS department,
  CASE WHEN jsonb_typeof(r.data -> 'requisitions') = 'number' THEN (r.data ->> 'requisitions')::numeric WHEN r.data ->> 'requisitions' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'requisitions')::numeric END AS requisitions,
  CASE WHEN jsonb_typeof(r.data -> 'approved') = 'number' THEN (r.data ->> 'approved')::numeric WHEN r.data ->> 'approved' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'approved')::numeric END AS approved,
  CASE WHEN jsonb_typeof(r.data -> 'rejected') = 'number' THEN (r.data ->> 'rejected')::numeric WHEN r.data ->> 'rejected' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'rejected')::numeric END AS rejected,
  CASE WHEN jsonb_typeof(r.data -> 'cycle') = 'number' THEN (r.data ->> 'cycle')::numeric WHEN r.data ->> 'cycle' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'cycle')::numeric END AS cycle,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-requisition-stats';
COMMENT ON VIEW pages.procurement__report_requisition_stats IS 'Procurement > Inquiries and reports > Purchase requisition statistics';

-- Supply risk assessment (Inquiries and reports > Supply risk assessment): 8 columns
CREATE OR REPLACE VIEW pages.procurement__report_supply_risk AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'category' AS category,
  CASE WHEN jsonb_typeof(r.data -> 'score') = 'number' THEN (r.data ->> 'score')::numeric WHEN r.data ->> 'score' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'score')::numeric END AS score,
  r.data ->> 'singleSource' AS single_source,
  r.data ->> 'countryRisk' AS country_risk,
  CASE WHEN jsonb_typeof(r.data -> 'spend') = 'number' THEN (r.data ->> 'spend')::numeric WHEN r.data ->> 'spend' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'spend')::numeric END AS spend,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-supply-risk';
COMMENT ON VIEW pages.procurement__report_supply_risk IS 'Procurement > Inquiries and reports > Supply risk assessment';

-- Purchase order report (Inquiries and reports > Supply risk assessment): 7 columns
CREATE OR REPLACE VIEW pages.procurement__report_purchase_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'category' AS category,
  r.data ->> 'buyer' AS buyer,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-purchase-orders';
COMMENT ON VIEW pages.procurement__report_purchase_orders IS 'Procurement > Inquiries and reports > Purchase order report';

-- Savings Report (Inquiries and reports > Supply risk assessment): 8 columns
CREATE OR REPLACE VIEW pages.procurement__report_savings AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'category' AS category,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN jsonb_typeof(r.data -> 'baseline') = 'number' THEN (r.data ->> 'baseline')::numeric WHEN r.data ->> 'baseline' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'baseline')::numeric END AS baseline,
  CASE WHEN jsonb_typeof(r.data -> 'actual') = 'number' THEN (r.data ->> 'actual')::numeric WHEN r.data ->> 'actual' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'actual')::numeric END AS actual,
  CASE WHEN jsonb_typeof(r.data -> 'saving') = 'number' THEN (r.data ->> 'saving')::numeric WHEN r.data ->> 'saving' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'saving')::numeric END AS saving,
  CASE WHEN jsonb_typeof(r.data -> 'pct') = 'number' THEN (r.data ->> 'pct')::numeric WHEN r.data ->> 'pct' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'pct')::numeric END AS pct,
  r.data ->> 'type' AS type,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-savings';
COMMENT ON VIEW pages.procurement__report_savings IS 'Procurement > Inquiries and reports > Savings Report';

-- Purchase Requisition Analyze (Inquiries and reports > Supply risk assessment): 7 columns
CREATE OR REPLACE VIEW pages.procurement__report_requisition_analysis AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'department' AS department,
  CASE WHEN jsonb_typeof(r.data -> 'requisitions') = 'number' THEN (r.data ->> 'requisitions')::numeric WHEN r.data ->> 'requisitions' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'requisitions')::numeric END AS requisitions,
  CASE WHEN jsonb_typeof(r.data -> 'approved') = 'number' THEN (r.data ->> 'approved')::numeric WHEN r.data ->> 'approved' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'approved')::numeric END AS approved,
  CASE WHEN jsonb_typeof(r.data -> 'rejected') = 'number' THEN (r.data ->> 'rejected')::numeric WHEN r.data ->> 'rejected' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'rejected')::numeric END AS rejected,
  CASE WHEN jsonb_typeof(r.data -> 'cycle') = 'number' THEN (r.data ->> 'cycle')::numeric WHEN r.data ->> 'cycle' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'cycle')::numeric END AS cycle,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-requisition-analysis';
COMMENT ON VIEW pages.procurement__report_requisition_analysis IS 'Procurement > Inquiries and reports > Purchase Requisition Analyze';

-- Purchase requisition details (Inquiries and reports > Supply risk assessment): 9 columns
CREATE OR REPLACE VIEW pages.procurement__report_requisition_details AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  CASE WHEN jsonb_typeof(r.data -> 'line') = 'number' THEN (r.data ->> 'line')::numeric WHEN r.data ->> 'line' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'line')::numeric END AS line,
  r.data ->> 'item' AS item,
  r.data ->> 'category' AS category,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'requester' AS requester,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-requisition-details';
COMMENT ON VIEW pages.procurement__report_requisition_details IS 'Procurement > Inquiries and reports > Purchase requisition details';

-- PR to PO creation logs (Inquiries and reports > Supply risk assessment): 7 columns
CREATE OR REPLACE VIEW pages.procurement__report_pr_to_po_log AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'requisition' AS requisition,
  r.data ->> 'po' AS po,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'user' AS user,
  CASE WHEN jsonb_typeof(r.data -> 'lines') = 'number' THEN (r.data ->> 'lines')::numeric WHEN r.data ->> 'lines' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'lines')::numeric END AS lines,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'report-pr-to-po-log';
COMMENT ON VIEW pages.procurement__report_pr_to_po_log IS 'Procurement > Inquiries and reports > PR to PO creation logs';

-- Finalize purchase orders (Tasks): 7 columns
CREATE OR REPLACE VIEW pages.procurement__finalize_purchase_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'po' AS po,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN r.data ->> 'due' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'due', 10)::date END AS due,
  r.data ->> 'owner' AS owner,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'finalize-purchase-orders';
COMMENT ON VIEW pages.procurement__finalize_purchase_orders IS 'Procurement > Tasks > Finalize purchase orders';

-- Create direct delivery (Tasks): 7 columns
CREATE OR REPLACE VIEW pages.procurement__create_direct_delivery AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'po' AS po,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN r.data ->> 'due' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'due', 10)::date END AS due,
  r.data ->> 'owner' AS owner,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'create-direct-delivery';
COMMENT ON VIEW pages.procurement__create_direct_delivery IS 'Procurement > Tasks > Create direct delivery';

-- Create rush orders (Tasks): 7 columns
CREATE OR REPLACE VIEW pages.procurement__create_rush_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'po' AS po,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN r.data ->> 'due' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'due', 10)::date END AS due,
  r.data ->> 'owner' AS owner,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'create-rush-orders';
COMMENT ON VIEW pages.procurement__create_rush_orders IS 'Procurement > Tasks > Create rush orders';

-- Procurement configuration (Configuration): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_procurement_configuration AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-procurement-configuration';
COMMENT ON VIEW pages.procurement__setup_procurement_configuration IS 'Procurement > Configuration > Procurement configuration';

-- Procurement Authorization process (Configuration): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_procurement_authorization_process AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-procurement-authorization-process';
COMMENT ON VIEW pages.procurement__setup_procurement_authorization_process IS 'Procurement > Configuration > Procurement Authorization process';

-- Supplier groups (Configuration > Suppliers): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_supplier_groups AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-supplier-groups';
COMMENT ON VIEW pages.procurement__setup_supplier_groups IS 'Procurement > Configuration > Supplier groups';

-- Supplier reasons (Configuration > Suppliers): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_supplier_reasons AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-supplier-reasons';
COMMENT ON VIEW pages.procurement__setup_supplier_reasons IS 'Procurement > Configuration > Supplier reasons';

-- Supplier evaluation criteria (Configuration > Suppliers): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_supplier_evaluation_criteria AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-supplier-evaluation-criteria';
COMMENT ON VIEW pages.procurement__setup_supplier_evaluation_criteria IS 'Procurement > Configuration > Supplier evaluation criteria';

-- Certification type (Configuration > Suppliers): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_certification_type AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-certification-type';
COMMENT ON VIEW pages.procurement__setup_certification_type IS 'Procurement > Configuration > Certification type';

-- Line of business (Configuration > Suppliers): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_line_of_business AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-line-of-business';
COMMENT ON VIEW pages.procurement__setup_line_of_business IS 'Procurement > Configuration > Line of business';

-- Supplier classification (Configuration > Suppliers): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_supplier_classification AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-supplier-classification';
COMMENT ON VIEW pages.procurement__setup_supplier_classification IS 'Procurement > Configuration > Supplier classification';

-- Supplier subtype classification (Configuration > Suppliers): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_supplier_subtype_classification AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-supplier-subtype-classification';
COMMENT ON VIEW pages.procurement__setup_supplier_subtype_classification IS 'Procurement > Configuration > Supplier subtype classification';

-- Information for Suppliers responding to POs (Configuration > Supplier collaboration): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_information_for_suppliers_responding_to_pos AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-information-for-suppliers-responding-to-pos';
COMMENT ON VIEW pages.procurement__setup_information_for_suppliers_responding_to_pos IS 'Procurement > Configuration > Information for Suppliers responding to POs';

-- PO Supplier report format setup (Configuration > Supplier collaboration): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_po_supplier_report_format_setup AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-po-supplier-report-format-setup';
COMMENT ON VIEW pages.procurement__setup_po_supplier_report_format_setup IS 'Procurement > Configuration > PO Supplier report format setup';

-- Purchase requisition permissions (Configuration > Policies): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_purchase_requisition_permissions AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-purchase-requisition-permissions';
COMMENT ON VIEW pages.procurement__setup_purchase_requisition_permissions IS 'Procurement > Configuration > Purchase requisition permissions';

-- Purchasing policies (Configuration > Policies): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_purchasing_policies AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-purchasing-policies';
COMMENT ON VIEW pages.procurement__setup_purchasing_policies IS 'Procurement > Configuration > Purchasing policies';

-- Trade agreement journal names (Configuration > Prices and discounts): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_trade_agreement_journal_names AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-trade-agreement-journal-names';
COMMENT ON VIEW pages.procurement__setup_trade_agreement_journal_names IS 'Procurement > Configuration > Trade agreement journal names';

-- Activate price/discount (Configuration > Prices and discounts): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_activate_price_discount AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-activate-price-discount';
COMMENT ON VIEW pages.procurement__setup_activate_price_discount IS 'Procurement > Configuration > Activate price/discount';

-- Attribute-based pricing details (Configuration > Prices and discounts): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_attribute_based_pricing_details AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-attribute-based-pricing-details';
COMMENT ON VIEW pages.procurement__setup_attribute_based_pricing_details IS 'Procurement > Configuration > Attribute-based pricing details';

-- Procurement catalogs (Configuration > Catalogs): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_procurement_catalogs AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-procurement-catalogs';
COMMENT ON VIEW pages.procurement__setup_procurement_catalogs IS 'Procurement > Configuration > Procurement catalogs';

-- Supplier catalogs (Configuration > Catalogs): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_supplier_catalogs AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-supplier-catalogs';
COMMENT ON VIEW pages.procurement__setup_supplier_catalogs IS 'Procurement > Configuration > Supplier catalogs';

-- External catalogs (Configuration > Catalogs): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_external_catalogs AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-external-catalogs';
COMMENT ON VIEW pages.procurement__setup_external_catalogs IS 'Procurement > Configuration > External catalogs';

-- Charges code (Configuration > Charges): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_charges_code AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-charges-code';
COMMENT ON VIEW pages.procurement__setup_charges_code IS 'Procurement > Configuration > Charges code';

-- Supplier charges group (Configuration > Charges): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_supplier_charges_group AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-supplier-charges-group';
COMMENT ON VIEW pages.procurement__setup_supplier_charges_group IS 'Procurement > Configuration > Supplier charges group';

-- Item charge groups (Configuration > Charges): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_item_charge_groups AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-item-charge-groups';
COMMENT ON VIEW pages.procurement__setup_item_charge_groups IS 'Procurement > Configuration > Item charge groups';

-- Automatic charges (Configuration > Charges): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_automatic_charges AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-automatic-charges';
COMMENT ON VIEW pages.procurement__setup_automatic_charges IS 'Procurement > Configuration > Automatic charges';

-- Terms of delivery (Configuration > Distribution): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_terms_of_delivery AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-terms-of-delivery';
COMMENT ON VIEW pages.procurement__setup_terms_of_delivery IS 'Procurement > Configuration > Terms of delivery';

-- Modes of delivery (Configuration > Distribution): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_modes_of_delivery AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-modes-of-delivery';
COMMENT ON VIEW pages.procurement__setup_modes_of_delivery IS 'Procurement > Configuration > Modes of delivery';

-- Destination codes (Configuration > Distribution): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_destination_codes AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-destination-codes';
COMMENT ON VIEW pages.procurement__setup_destination_codes IS 'Procurement > Configuration > Destination codes';

-- Purchase transport days (Configuration > Distribution): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_purchase_transport_days AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-purchase-transport-days';
COMMENT ON VIEW pages.procurement__setup_purchase_transport_days IS 'Procurement > Configuration > Purchase transport days';

-- Base of historic (Configuration > Savings report form setup): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_base_of_historic AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-base-of-historic';
COMMENT ON VIEW pages.procurement__setup_base_of_historic IS 'Procurement > Configuration > Base of historic';

-- Commodity (Configuration > Savings report form setup): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_commodity AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-commodity';
COMMENT ON VIEW pages.procurement__setup_commodity IS 'Procurement > Configuration > Commodity';

-- Type of savings (Configuration > Savings report form setup): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_type_of_savings AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-type-of-savings';
COMMENT ON VIEW pages.procurement__setup_type_of_savings IS 'Procurement > Configuration > Type of savings';

-- Reason of negative saving (Configuration > Savings report form setup): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_reason_of_negative_saving AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-reason-of-negative-saving';
COMMENT ON VIEW pages.procurement__setup_reason_of_negative_saving IS 'Procurement > Configuration > Reason of negative saving';

-- Product relationship types (Configuration > Savings report form setup): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_product_relationship_types AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-product-relationship-types';
COMMENT ON VIEW pages.procurement__setup_product_relationship_types IS 'Procurement > Configuration > Product relationship types';

-- Solicitation type (Configuration > Quotations): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_solicitation_type AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-solicitation-type';
COMMENT ON VIEW pages.procurement__setup_solicitation_type IS 'Procurement > Configuration > Solicitation type';

-- Scoring method (Configuration > Quotations): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_scoring_method AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-scoring-method';
COMMENT ON VIEW pages.procurement__setup_scoring_method IS 'Procurement > Configuration > Scoring method';

-- Supplier reply status (Configuration > Quotations): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_supplier_reply_status AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-supplier-reply-status';
COMMENT ON VIEW pages.procurement__setup_supplier_reply_status IS 'Procurement > Configuration > Supplier reply status';

-- Bidding guidance items (Configuration > Quotations): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_bidding_guidance_items AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-bidding-guidance-items';
COMMENT ON VIEW pages.procurement__setup_bidding_guidance_items IS 'Procurement > Configuration > Bidding guidance items';

-- Purchase agreement classification (Configuration > Quotations): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_purchase_agreement_classification AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-purchase-agreement-classification';
COMMENT ON VIEW pages.procurement__setup_purchase_agreement_classification IS 'Procurement > Configuration > Purchase agreement classification';

-- Purchase requisition types (Configuration > Quotations): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_purchase_requisition_types AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-purchase-requisition-types';
COMMENT ON VIEW pages.procurement__setup_purchase_requisition_types IS 'Procurement > Configuration > Purchase requisition types';

-- Purchase pools (Configuration > Purchase orders): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_purchase_pools AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-purchase-pools';
COMMENT ON VIEW pages.procurement__setup_purchase_pools IS 'Procurement > Configuration > Purchase pools';

-- Return action (Configuration > Purchase orders): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_return_action AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-return-action';
COMMENT ON VIEW pages.procurement__setup_return_action IS 'Procurement > Configuration > Return action';

-- Confirming PO codes (Configuration > Purchase orders): 3 columns
CREATE OR REPLACE VIEW pages.procurement__setup_confirming_po_codes AS
SELECT
  r.record_id,
  r.data ->> 'code' AS code,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'procurement' AND r.page_id = 'setup-confirming-po-codes';
COMMENT ON VIEW pages.procurement__setup_confirming_po_codes IS 'Procurement > Configuration > Confirming PO codes';

-- ---------------------------------------------------------------------
-- Product management
-- ---------------------------------------------------------------------
-- Global Products (Products): 8 columns
CREATE OR REPLACE VIEW pages.product_management__products AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'type' AS type,
  r.data ->> 'subtype' AS subtype,
  r.data ->> 'category' AS category,
  r.data ->> 'storageDim' AS storage_dim,
  r.data ->> 'trackingDim' AS tracking_dim,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'products';
COMMENT ON VIEW pages.product_management__products IS 'Product management > Products > Global Products';

-- Matrix Products (Products): 7 columns
CREATE OR REPLACE VIEW pages.product_management__matrix_products AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'dimensions' AS dimensions,
  r.data ->> 'sizeGroup' AS size_group,
  r.data ->> 'colorGroup' AS color_group,
  CASE WHEN jsonb_typeof(r.data -> 'variants') = 'number' THEN (r.data ->> 'variants')::numeric WHEN r.data ->> 'variants' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'variants')::numeric END AS variants,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'matrix-products';
COMMENT ON VIEW pages.product_management__matrix_products IS 'Product management > Products > Matrix Products';

-- Products by category (Products): 6 columns
CREATE OR REPLACE VIEW pages.product_management__products_by_category AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'category' AS category,
  r.data ->> 'product' AS product,
  r.data ->> 'hierarchy' AS hierarchy,
  CASE WHEN r.data ->> 'from' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'from', 10)::date END AS from,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'products-by-category';
COMMENT ON VIEW pages.product_management__products_by_category IS 'Product management > Products > Products by category';

-- BOM mapping (Manufacturing): 7 columns
CREATE OR REPLACE VIEW pages.product_management__bom_mapping AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'product' AS product,
  r.data ->> 'version' AS version_value,
  r.data ->> 'site' AS site,
  CASE WHEN jsonb_typeof(r.data -> 'lines') = 'number' THEN (r.data ->> 'lines')::numeric WHEN r.data ->> 'lines' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'lines')::numeric END AS lines,
  CASE WHEN r.data ->> 'from' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'from', 10)::date END AS from,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'bom-mapping';
COMMENT ON VIEW pages.product_management__bom_mapping IS 'Product management > Manufacturing > BOM mapping';

-- Finish Goods (Manufacturing): 7 columns
CREATE OR REPLACE VIEW pages.product_management__finished_goods AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'category' AS category,
  r.data ->> 'bom' AS bom,
  r.data ->> 'unit' AS unit,
  CASE WHEN jsonb_typeof(r.data -> 'cost') = 'number' THEN (r.data ->> 'cost')::numeric WHEN r.data ->> 'cost' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'cost')::numeric END AS cost,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'finished-goods';
COMMENT ON VIEW pages.product_management__finished_goods IS 'Product management > Manufacturing > Finish Goods';

-- Raw materials (Manufacturing): 8 columns
CREATE OR REPLACE VIEW pages.product_management__raw_materials AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'unit' AS unit,
  r.data ->> 'vendor' AS vendor,
  CASE WHEN jsonb_typeof(r.data -> 'onHand') = 'number' THEN (r.data ->> 'onHand')::numeric WHEN r.data ->> 'onHand' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'onHand')::numeric END AS on_hand,
  CASE WHEN jsonb_typeof(r.data -> 'reorder') = 'number' THEN (r.data ->> 'reorder')::numeric WHEN r.data ->> 'reorder' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'reorder')::numeric END AS reorder,
  CASE WHEN jsonb_typeof(r.data -> 'cost') = 'number' THEN (r.data ->> 'cost')::numeric WHEN r.data ->> 'cost' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'cost')::numeric END AS cost,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'raw-materials';
COMMENT ON VIEW pages.product_management__raw_materials IS 'Product management > Manufacturing > Raw materials';

-- Operations (Manufacturing): 6 columns
CREATE OR REPLACE VIEW pages.product_management__operations AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'workCenter' AS work_center,
  CASE WHEN jsonb_typeof(r.data -> 'setup') = 'number' THEN (r.data ->> 'setup')::numeric WHEN r.data ->> 'setup' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'setup')::numeric END AS setup,
  CASE WHEN jsonb_typeof(r.data -> 'run') = 'number' THEN (r.data ->> 'run')::numeric WHEN r.data ->> 'run' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'run')::numeric END AS run,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'operations';
COMMENT ON VIEW pages.product_management__operations IS 'Product management > Manufacturing > Operations';

-- Product vs Operations (Manufacturing): 7 columns
CREATE OR REPLACE VIEW pages.product_management__product_operations AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'product' AS product,
  CASE WHEN jsonb_typeof(r.data -> 'seq') = 'number' THEN (r.data ->> 'seq')::numeric WHEN r.data ->> 'seq' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'seq')::numeric END AS seq,
  r.data ->> 'operation' AS operation,
  r.data ->> 'workCenter' AS work_center,
  CASE WHEN jsonb_typeof(r.data -> 'run') = 'number' THEN (r.data ->> 'run')::numeric WHEN r.data ->> 'run' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'run')::numeric END AS run,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'product-operations';
COMMENT ON VIEW pages.product_management__product_operations IS 'Product management > Manufacturing > Product vs Operations';

-- Products report (Reports): 8 columns
CREATE OR REPLACE VIEW pages.product_management__products_report AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'category' AS category,
  r.data ->> 'type' AS type,
  r.data ->> 'lifecycle' AS lifecycle,
  CASE WHEN jsonb_typeof(r.data -> 'onHand') = 'number' THEN (r.data ->> 'onHand')::numeric WHEN r.data ->> 'onHand' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'onHand')::numeric END AS on_hand,
  CASE WHEN jsonb_typeof(r.data -> 'price') = 'number' THEN (r.data ->> 'price')::numeric WHEN r.data ->> 'price' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'price')::numeric END AS price,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'products-report';
COMMENT ON VIEW pages.product_management__products_report IS 'Product management > Reports > Products report';

-- Category (Categories): 5 columns
CREATE OR REPLACE VIEW pages.product_management__categories AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  CASE WHEN jsonb_typeof(r.data -> 'products') = 'number' THEN (r.data ->> 'products')::numeric WHEN r.data ->> 'products' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'products')::numeric END AS products,
  r.data ->> 'owner' AS owner,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'categories';
COMMENT ON VIEW pages.product_management__categories IS 'Product management > Categories > Category';

-- Category hierarchies (Categories): 6 columns
CREATE OR REPLACE VIEW pages.product_management__category_hierarchies AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'role' AS role,
  CASE WHEN jsonb_typeof(r.data -> 'levels') = 'number' THEN (r.data ->> 'levels')::numeric WHEN r.data ->> 'levels' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'levels')::numeric END AS levels,
  CASE WHEN jsonb_typeof(r.data -> 'categories') = 'number' THEN (r.data ->> 'categories')::numeric WHEN r.data ->> 'categories' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'categories')::numeric END AS categories,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'category-hierarchies';
COMMENT ON VIEW pages.product_management__category_hierarchies IS 'Product management > Categories > Category hierarchies';

-- Product management configuration (Setup): 4 columns
CREATE OR REPLACE VIEW pages.product_management__pim_parameters AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'value' AS value,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'pim-parameters';
COMMENT ON VIEW pages.product_management__pim_parameters IS 'Product management > Setup > Product management configuration';

-- Authorization process (Setup): 6 columns
CREATE OR REPLACE VIEW pages.product_management__authorization_process AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'step' AS step,
  r.data ->> 'approver' AS approver,
  r.data ->> 'rule' AS rule,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'authorization-process';
COMMENT ON VIEW pages.product_management__authorization_process IS 'Product management > Setup > Authorization process';

-- Product relationship types (Setup): 4 columns
CREATE OR REPLACE VIEW pages.product_management__relationship_types AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'description' AS description,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'relationship-types';
COMMENT ON VIEW pages.product_management__relationship_types IS 'Product management > Setup > Product relationship types';

-- Product lifecycle state (Setup): 5 columns
CREATE OR REPLACE VIEW pages.product_management__lifecycle_states AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'planning' AS planning,
  r.data ->> 'sales' AS sales,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'lifecycle-states';
COMMENT ON VIEW pages.product_management__lifecycle_states IS 'Product management > Setup > Product lifecycle state';

-- Product dimension (Setup > Dimension): 5 columns
CREATE OR REPLACE VIEW pages.product_management__product_dimensions AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'active' AS active,
  CASE WHEN jsonb_typeof(r.data -> 'products') = 'number' THEN (r.data ->> 'products')::numeric WHEN r.data ->> 'products' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'products')::numeric END AS products,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'product-dimensions';
COMMENT ON VIEW pages.product_management__product_dimensions IS 'Product management > Setup > Product dimension';

-- Storage dimension (Setup > Dimension): 6 columns
CREATE OR REPLACE VIEW pages.product_management__storage_dimensions AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'warehouseMandatory' AS warehouse_mandatory,
  r.data ->> 'locationActive' AS location_active,
  CASE WHEN jsonb_typeof(r.data -> 'products') = 'number' THEN (r.data ->> 'products')::numeric WHEN r.data ->> 'products' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'products')::numeric END AS products,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'storage-dimensions';
COMMENT ON VIEW pages.product_management__storage_dimensions IS 'Product management > Setup > Storage dimension';

-- Tracking dimension (Setup > Dimension): 6 columns
CREATE OR REPLACE VIEW pages.product_management__tracking_dimensions AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'batch' AS batch,
  r.data ->> 'serial' AS serial,
  CASE WHEN jsonb_typeof(r.data -> 'products') = 'number' THEN (r.data ->> 'products')::numeric WHEN r.data ->> 'products' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'products')::numeric END AS products,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'tracking-dimensions';
COMMENT ON VIEW pages.product_management__tracking_dimensions IS 'Product management > Setup > Tracking dimension';

-- Colors (Setup > Matrix type): 5 columns
CREATE OR REPLACE VIEW pages.product_management__colors AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'hex' AS hex,
  r.data ->> 'group' AS group,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'colors';
COMMENT ON VIEW pages.product_management__colors IS 'Product management > Setup > Colors';

-- Sizes (Setup > Matrix type): 5 columns
CREATE OR REPLACE VIEW pages.product_management__sizes AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'description' AS description,
  r.data ->> 'group' AS group,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'sizes';
COMMENT ON VIEW pages.product_management__sizes IS 'Product management > Setup > Sizes';

-- Type (Setup > Matrix type): 5 columns
CREATE OR REPLACE VIEW pages.product_management__matrix_types AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'description' AS description,
  r.data ->> 'group' AS group,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'matrix-types';
COMMENT ON VIEW pages.product_management__matrix_types IS 'Product management > Setup > Type';

-- Unit (Setup > Unit of measurement): 6 columns
CREATE OR REPLACE VIEW pages.product_management__units AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'symbol' AS symbol,
  r.data ->> 'name' AS name,
  r.data ->> 'unitClass' AS unit_class,
  r.data ->> 'decimals' AS decimals,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'units';
COMMENT ON VIEW pages.product_management__units IS 'Product management > Setup > Unit';

-- Unit Mapping (Setup > Unit of measurement): 6 columns
CREATE OR REPLACE VIEW pages.product_management__unit_mapping AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'from' AS from,
  r.data ->> 'factor' AS factor,
  r.data ->> 'to' AS to,
  r.data ->> 'scope' AS scope,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'product-management' AND r.page_id = 'unit-mapping';
COMMENT ON VIEW pages.product_management__unit_mapping IS 'Product management > Setup > Unit Mapping';

-- ---------------------------------------------------------------------
-- Production control
-- ---------------------------------------------------------------------
-- Production orders (Transactions): 7 columns
CREATE OR REPLACE VIEW pages.production_control__production_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'product' AS product,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN r.data ->> 'start' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'start', 10)::date END AS start,
  CASE WHEN r.data ->> 'end' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'end', 10)::date END AS end,
  r.data ->> 'workCenter' AS work_center,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'production-control' AND r.page_id = 'production-orders';
COMMENT ON VIEW pages.production_control__production_orders IS 'Production control > Transactions > Production orders';

-- Work centers (Setup): 6 columns
CREATE OR REPLACE VIEW pages.production_control__work_centers AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'site' AS site,
  CASE WHEN jsonb_typeof(r.data -> 'capacity') = 'number' THEN (r.data ->> 'capacity')::numeric WHEN r.data ->> 'capacity' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'capacity')::numeric END AS capacity,
  CASE WHEN jsonb_typeof(r.data -> 'utilization') = 'number' THEN (r.data ->> 'utilization')::numeric WHEN r.data ->> 'utilization' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'utilization')::numeric END AS utilization,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'production-control' AND r.page_id = 'work-centers';
COMMENT ON VIEW pages.production_control__work_centers IS 'Production control > Setup > Work centers';

-- Routes (Masters): 5 columns
CREATE OR REPLACE VIEW pages.production_control__routes AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'product' AS product,
  CASE WHEN jsonb_typeof(r.data -> 'operations') = 'number' THEN (r.data ->> 'operations')::numeric WHEN r.data ->> 'operations' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'operations')::numeric END AS operations,
  CASE WHEN jsonb_typeof(r.data -> 'runTime') = 'number' THEN (r.data ->> 'runTime')::numeric WHEN r.data ->> 'runTime' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'runTime')::numeric END AS run_time,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'production-control' AND r.page_id = 'routes';
COMMENT ON VIEW pages.production_control__routes IS 'Production control > Masters > Routes';

-- ---------------------------------------------------------------------
-- Project and accounting
-- ---------------------------------------------------------------------
-- Projects (Masters): 10 columns
CREATE OR REPLACE VIEW pages.project_and_accounting__projects AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'customer' AS customer,
  r.data ->> 'manager' AS manager,
  CASE WHEN r.data ->> 'start' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'start', 10)::date END AS start,
  CASE WHEN r.data ->> 'end' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'end', 10)::date END AS end,
  CASE WHEN jsonb_typeof(r.data -> 'budget') = 'number' THEN (r.data ->> 'budget')::numeric WHEN r.data ->> 'budget' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'budget')::numeric END AS budget,
  CASE WHEN jsonb_typeof(r.data -> 'actual') = 'number' THEN (r.data ->> 'actual')::numeric WHEN r.data ->> 'actual' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'actual')::numeric END AS actual,
  CASE WHEN jsonb_typeof(r.data -> 'complete') = 'number' THEN (r.data ->> 'complete')::numeric WHEN r.data ->> 'complete' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'complete')::numeric END AS complete,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'project-and-accounting' AND r.page_id = 'projects';
COMMENT ON VIEW pages.project_and_accounting__projects IS 'Project and accounting > Masters > Projects';

-- Timesheets (Transactions): 6 columns
CREATE OR REPLACE VIEW pages.project_and_accounting__timesheets AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'employee' AS employee,
  r.data ->> 'project' AS project,
  CASE WHEN r.data ->> 'week' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'week', 10)::date END AS week,
  CASE WHEN jsonb_typeof(r.data -> 'hours') = 'number' THEN (r.data ->> 'hours')::numeric WHEN r.data ->> 'hours' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'hours')::numeric END AS hours,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'project-and-accounting' AND r.page_id = 'timesheets';
COMMENT ON VIEW pages.project_and_accounting__timesheets IS 'Project and accounting > Transactions > Timesheets';

-- Expense reports (Transactions): 7 columns
CREATE OR REPLACE VIEW pages.project_and_accounting__expenses AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'employee' AS employee,
  r.data ->> 'project' AS project,
  r.data ->> 'category' AS category,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'project-and-accounting' AND r.page_id = 'expenses';
COMMENT ON VIEW pages.project_and_accounting__expenses IS 'Project and accounting > Transactions > Expense reports';

-- Project invoices (Transactions): 6 columns
CREATE OR REPLACE VIEW pages.project_and_accounting__project_invoices AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'project' AS project,
  r.data ->> 'customer' AS customer,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'project-and-accounting' AND r.page_id = 'project-invoices';
COMMENT ON VIEW pages.project_and_accounting__project_invoices IS 'Project and accounting > Transactions > Project invoices';

-- ---------------------------------------------------------------------
-- Quality control
-- ---------------------------------------------------------------------
-- Quality orders (Transactions): 7 columns
CREATE OR REPLACE VIEW pages.quality_control__quality_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'item' AS item,
  r.data ->> 'reference' AS reference,
  r.data ->> 'testGroup' AS test_group,
  CASE WHEN jsonb_typeof(r.data -> 'sample') = 'number' THEN (r.data ->> 'sample')::numeric WHEN r.data ->> 'sample' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'sample')::numeric END AS sample,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'quality-control' AND r.page_id = 'quality-orders';
COMMENT ON VIEW pages.quality_control__quality_orders IS 'Quality control > Transactions > Quality orders';

-- Non-conformances (Transactions): 8 columns
CREATE OR REPLACE VIEW pages.quality_control__nonconformances AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'item' AS item,
  r.data ->> 'type' AS type,
  r.data ->> 'severity' AS severity,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'owner' AS owner,
  CASE WHEN jsonb_typeof(r.data -> 'cost') = 'number' THEN (r.data ->> 'cost')::numeric WHEN r.data ->> 'cost' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'cost')::numeric END AS cost,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'quality-control' AND r.page_id = 'nonconformances';
COMMENT ON VIEW pages.quality_control__nonconformances IS 'Quality control > Transactions > Non-conformances';

-- Test groups (Setup): 5 columns
CREATE OR REPLACE VIEW pages.quality_control__test_groups AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  CASE WHEN jsonb_typeof(r.data -> 'tests') = 'number' THEN (r.data ->> 'tests')::numeric WHEN r.data ->> 'tests' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'tests')::numeric END AS tests,
  CASE WHEN jsonb_typeof(r.data -> 'aql') = 'number' THEN (r.data ->> 'aql')::numeric WHEN r.data ->> 'aql' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'aql')::numeric END AS aql,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'quality-control' AND r.page_id = 'test-groups';
COMMENT ON VIEW pages.quality_control__test_groups IS 'Quality control > Setup > Test groups';

-- ---------------------------------------------------------------------
-- Retail and Commerce
-- ---------------------------------------------------------------------
-- Stores (Masters): 7 columns
CREATE OR REPLACE VIEW pages.retail_and_commerce__stores AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'channel' AS channel,
  r.data ->> 'manager' AS manager,
  CASE WHEN jsonb_typeof(r.data -> 'registers') = 'number' THEN (r.data ->> 'registers')::numeric WHEN r.data ->> 'registers' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'registers')::numeric END AS registers,
  CASE WHEN jsonb_typeof(r.data -> 'mtd') = 'number' THEN (r.data ->> 'mtd')::numeric WHEN r.data ->> 'mtd' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'mtd')::numeric END AS mtd,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'retail-and-commerce' AND r.page_id = 'stores';
COMMENT ON VIEW pages.retail_and_commerce__stores IS 'Retail and Commerce > Masters > Stores';

-- Retail transactions (Transactions): 8 columns
CREATE OR REPLACE VIEW pages.retail_and_commerce__retail_transactions AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'store' AS store,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'register' AS register,
  CASE WHEN jsonb_typeof(r.data -> 'items') = 'number' THEN (r.data ->> 'items')::numeric WHEN r.data ->> 'items' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'items')::numeric END AS items,
  CASE WHEN jsonb_typeof(r.data -> 'total') = 'number' THEN (r.data ->> 'total')::numeric WHEN r.data ->> 'total' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'total')::numeric END AS total,
  r.data ->> 'payment' AS payment,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'retail-and-commerce' AND r.page_id = 'retail-transactions';
COMMENT ON VIEW pages.retail_and_commerce__retail_transactions IS 'Retail and Commerce > Transactions > Retail transactions';

-- Online orders (Transactions): 6 columns
CREATE OR REPLACE VIEW pages.retail_and_commerce__online_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'customer' AS customer,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'fulfilment' AS fulfilment,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'retail-and-commerce' AND r.page_id = 'online-orders';
COMMENT ON VIEW pages.retail_and_commerce__online_orders IS 'Retail and Commerce > Transactions > Online orders';

-- Promotions (Setup): 6 columns
CREATE OR REPLACE VIEW pages.retail_and_commerce__promotions AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  CASE WHEN jsonb_typeof(r.data -> 'discount') = 'number' THEN (r.data ->> 'discount')::numeric WHEN r.data ->> 'discount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'discount')::numeric END AS discount,
  CASE WHEN r.data ->> 'start' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'start', 10)::date END AS start,
  CASE WHEN r.data ->> 'end' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'end', 10)::date END AS end,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'retail-and-commerce' AND r.page_id = 'promotions';
COMMENT ON VIEW pages.retail_and_commerce__promotions IS 'Retail and Commerce > Setup > Promotions';

-- ---------------------------------------------------------------------
-- Sales & Distribution
-- ---------------------------------------------------------------------
-- Sales orders (Transactions): 8 columns
CREATE OR REPLACE VIEW pages.sales_and_distribution__sales_orders AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'customer' AS customer,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN r.data ->> 'ship' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'ship', 10)::date END AS ship,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'rep' AS rep,
  r.data ->> 'warehouse' AS warehouse,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'sales-and-distribution' AND r.page_id = 'sales-orders';
COMMENT ON VIEW pages.sales_and_distribution__sales_orders IS 'Sales & Distribution > Transactions > Sales orders';

-- Sales quotations (Transactions): 8 columns
CREATE OR REPLACE VIEW pages.sales_and_distribution__quotations AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'customer' AS customer,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN r.data ->> 'expiry' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'expiry', 10)::date END AS expiry,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  CASE WHEN jsonb_typeof(r.data -> 'probability') = 'number' THEN (r.data ->> 'probability')::numeric WHEN r.data ->> 'probability' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'probability')::numeric END AS probability,
  r.data ->> 'rep' AS rep,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'sales-and-distribution' AND r.page_id = 'quotations';
COMMENT ON VIEW pages.sales_and_distribution__quotations IS 'Sales & Distribution > Transactions > Sales quotations';

-- Deliveries (Transactions): 7 columns
CREATE OR REPLACE VIEW pages.sales_and_distribution__deliveries AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'order' AS order,
  r.data ->> 'customer' AS customer,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'carrier' AS carrier,
  r.data ->> 'warehouse' AS warehouse,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'sales-and-distribution' AND r.page_id = 'deliveries';
COMMENT ON VIEW pages.sales_and_distribution__deliveries IS 'Sales & Distribution > Transactions > Deliveries';

-- Return orders (Transactions): 6 columns
CREATE OR REPLACE VIEW pages.sales_and_distribution__returns AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'customer' AS customer,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'reason' AS reason,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'sales-and-distribution' AND r.page_id = 'returns';
COMMENT ON VIEW pages.sales_and_distribution__returns IS 'Sales & Distribution > Transactions > Return orders';

-- ---------------------------------------------------------------------
-- Supplier Portal
-- ---------------------------------------------------------------------
-- Supplier registrations (Transactions): 6 columns
CREATE OR REPLACE VIEW pages.supplier_portal__registrations AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'company' AS company,
  r.data ->> 'country' AS country,
  r.data ->> 'category' AS category,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'supplier-portal' AND r.page_id = 'registrations';
COMMENT ON VIEW pages.supplier_portal__registrations IS 'Supplier Portal > Transactions > Supplier registrations';

-- Supplier bids (Transactions): 7 columns
CREATE OR REPLACE VIEW pages.supplier_portal__bids AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'rfq' AS rfq,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  CASE WHEN jsonb_typeof(r.data -> 'leadTime') = 'number' THEN (r.data ->> 'leadTime')::numeric WHEN r.data ->> 'leadTime' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'leadTime')::numeric END AS lead_time,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'supplier-portal' AND r.page_id = 'bids';
COMMENT ON VIEW pages.supplier_portal__bids IS 'Supplier Portal > Transactions > Supplier bids';

-- Submitted invoices (Transactions): 6 columns
CREATE OR REPLACE VIEW pages.supplier_portal__submitted_invoices AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'amount') = 'number' THEN (r.data ->> 'amount')::numeric WHEN r.data ->> 'amount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'amount')::numeric END AS amount,
  r.data ->> 'po' AS po,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'supplier-portal' AND r.page_id = 'submitted-invoices';
COMMENT ON VIEW pages.supplier_portal__submitted_invoices IS 'Supplier Portal > Transactions > Submitted invoices';

-- Compliance documents (Masters): 5 columns
CREATE OR REPLACE VIEW pages.supplier_portal__compliance_documents AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'supplier' AS supplier,
  r.data ->> 'type' AS type,
  CASE WHEN r.data ->> 'expiry' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'expiry', 10)::date END AS expiry,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'supplier-portal' AND r.page_id = 'compliance-documents';
COMMENT ON VIEW pages.supplier_portal__compliance_documents IS 'Supplier Portal > Masters > Compliance documents';

-- ---------------------------------------------------------------------
-- System administration
-- ---------------------------------------------------------------------
-- Company hierarchies (Company Structures): 7 columns
CREATE OR REPLACE VIEW pages.system_administration__company_hierarchies AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'purpose' AS purpose,
  CASE WHEN jsonb_typeof(r.data -> 'levels') = 'number' THEN (r.data ->> 'levels')::numeric WHEN r.data ->> 'levels' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'levels')::numeric END AS levels,
  CASE WHEN jsonb_typeof(r.data -> 'units') = 'number' THEN (r.data ->> 'units')::numeric WHEN r.data ->> 'units' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'units')::numeric END AS units,
  CASE WHEN r.data ->> 'effective' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'effective', 10)::date END AS effective,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'company-hierarchies';
COMMENT ON VIEW pages.system_administration__company_hierarchies IS 'System administration > Company Structures > Company hierarchies';

-- Departments (Company Structures): 7 columns
CREATE OR REPLACE VIEW pages.system_administration__departments AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'type' AS type,
  r.data ->> 'manager' AS manager,
  r.data ->> 'site' AS site,
  CASE WHEN jsonb_typeof(r.data -> 'headcount') = 'number' THEN (r.data ->> 'headcount')::numeric WHEN r.data ->> 'headcount' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'headcount')::numeric END AS headcount,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'departments';
COMMENT ON VIEW pages.system_administration__departments IS 'System administration > Company Structures > Departments';

-- Data entities (Data management): 6 columns
CREATE OR REPLACE VIEW pages.system_administration__data_entities AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'category' AS category,
  r.data ->> 'area' AS area,
  CASE WHEN jsonb_typeof(r.data -> 'records') = 'number' THEN (r.data ->> 'records')::numeric WHEN r.data ->> 'records' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'records')::numeric END AS records,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'data-entities';
COMMENT ON VIEW pages.system_administration__data_entities IS 'System administration > Data management > Data entities';

-- Data templates (Data management): 7 columns
CREATE OR REPLACE VIEW pages.system_administration__data_templates AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  CASE WHEN jsonb_typeof(r.data -> 'entities') = 'number' THEN (r.data ->> 'entities')::numeric WHEN r.data ->> 'entities' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'entities')::numeric END AS entities,
  r.data ->> 'format' AS format,
  r.data ->> 'owner' AS owner,
  CASE WHEN r.data ->> 'updated' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'updated', 10)::date END AS updated,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'data-templates';
COMMENT ON VIEW pages.system_administration__data_templates IS 'System administration > Data management > Data templates';

-- Migration history (Data management): 8 columns
CREATE OR REPLACE VIEW pages.system_administration__migration_history AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'template' AS template,
  r.data ->> 'direction' AS direction,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'records') = 'number' THEN (r.data ->> 'records')::numeric WHEN r.data ->> 'records' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'records')::numeric END AS records,
  CASE WHEN jsonb_typeof(r.data -> 'errors') = 'number' THEN (r.data ->> 'errors')::numeric WHEN r.data ->> 'errors' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'errors')::numeric END AS errors,
  CASE WHEN jsonb_typeof(r.data -> 'duration') = 'number' THEN (r.data ->> 'duration')::numeric WHEN r.data ->> 'duration' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'duration')::numeric END AS duration,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'migration-history';
COMMENT ON VIEW pages.system_administration__migration_history IS 'System administration > Data management > Migration history';

-- Device list (Device setup): 7 columns
CREATE OR REPLACE VIEW pages.system_administration__device_list AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'type' AS type,
  r.data ->> 'name' AS name,
  r.data ->> 'site' AS site,
  r.data ->> 'serial' AS serial,
  CASE WHEN r.data ->> 'lastSeen' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'lastSeen', 10)::date END AS last_seen,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'device-list';
COMMENT ON VIEW pages.system_administration__device_list IS 'System administration > Device setup > Device list';

-- Device logs (Device setup): 6 columns
CREATE OR REPLACE VIEW pages.system_administration__device_logs AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'device' AS device,
  r.data ->> 'event' AS event,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'user' AS user,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'device-logs';
COMMENT ON VIEW pages.system_administration__device_logs IS 'System administration > Device setup > Device logs';

-- Device configuration (Device setup): 6 columns
CREATE OR REPLACE VIEW pages.system_administration__device_configuration AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'type' AS type,
  CASE WHEN jsonb_typeof(r.data -> 'settings') = 'number' THEN (r.data ->> 'settings')::numeric WHEN r.data ->> 'settings' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'settings')::numeric END AS settings,
  CASE WHEN jsonb_typeof(r.data -> 'assigned') = 'number' THEN (r.data ->> 'assigned')::numeric WHEN r.data ->> 'assigned' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'assigned')::numeric END AS assigned,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'device-configuration';
COMMENT ON VIEW pages.system_administration__device_configuration IS 'System administration > Device setup > Device configuration';

-- Email templates (Email setup): 6 columns
CREATE OR REPLACE VIEW pages.system_administration__email_templates AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'language' AS language,
  r.data ->> 'owner' AS owner,
  CASE WHEN r.data ->> 'updated' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'updated', 10)::date END AS updated,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'email-templates';
COMMENT ON VIEW pages.system_administration__email_templates IS 'System administration > Email setup > Email templates';

-- Email history (Email setup): 5 columns
CREATE OR REPLACE VIEW pages.system_administration__email_history AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'subject' AS subject,
  r.data ->> 'to' AS to,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'email-history';
COMMENT ON VIEW pages.system_administration__email_history IS 'System administration > Email setup > Email history';

-- Email configuration (Email setup): 6 columns
CREATE OR REPLACE VIEW pages.system_administration__email_configuration AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'address' AS address,
  r.data ->> 'provider' AS provider,
  r.data ->> 'server' AS server,
  CASE WHEN jsonb_typeof(r.data -> 'port') = 'number' THEN (r.data ->> 'port')::numeric WHEN r.data ->> 'port' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'port')::numeric END AS port,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'email-configuration';
COMMENT ON VIEW pages.system_administration__email_configuration IS 'System administration > Email setup > Email configuration';

-- Integrations (Integration): 6 columns
CREATE OR REPLACE VIEW pages.system_administration__integrations AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'protocol' AS protocol,
  r.data ->> 'direction' AS direction,
  CASE WHEN r.data ->> 'lastSync' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'lastSync', 10)::date END AS last_sync,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'integrations';
COMMENT ON VIEW pages.system_administration__integrations IS 'System administration > Integration > Integrations';

-- Endpoints (Integration): 6 columns
CREATE OR REPLACE VIEW pages.system_administration__endpoints AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'path' AS path,
  r.data ->> 'method' AS method,
  r.data ->> 'auth' AS auth,
  CASE WHEN jsonb_typeof(r.data -> 'calls') = 'number' THEN (r.data ->> 'calls')::numeric WHEN r.data ->> 'calls' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'calls')::numeric END AS calls,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'endpoints';
COMMENT ON VIEW pages.system_administration__endpoints IS 'System administration > Integration > Endpoints';

-- Integration logs (Integration): 6 columns
CREATE OR REPLACE VIEW pages.system_administration__integration_logs AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'integration' AS integration,
  r.data ->> 'direction' AS direction,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'size') = 'number' THEN (r.data ->> 'size')::numeric WHEN r.data ->> 'size' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'size')::numeric END AS size,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'integration-logs';
COMMENT ON VIEW pages.system_administration__integration_logs IS 'System administration > Integration > Integration logs';

-- Report designer (Report setup): 7 columns
CREATE OR REPLACE VIEW pages.system_administration__report_designer AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'format' AS format,
  r.data ->> 'language' AS language,
  r.data ->> 'owner' AS owner,
  CASE WHEN r.data ->> 'updated' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'updated', 10)::date END AS updated,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'report-designer';
COMMENT ON VIEW pages.system_administration__report_designer IS 'System administration > Report setup > Report designer';

-- Report mapping (Report setup): 6 columns
CREATE OR REPLACE VIEW pages.system_administration__report_mapping AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'document' AS document,
  r.data ->> 'design' AS design,
  r.data ->> 'entity' AS entity,
  r.data ->> 'destination' AS destination,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'report-mapping';
COMMENT ON VIEW pages.system_administration__report_mapping IS 'System administration > Report setup > Report mapping';

-- Report configuration (Report setup): 5 columns
CREATE OR REPLACE VIEW pages.system_administration__report_configuration AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'value' AS value,
  CASE WHEN r.data ->> 'updated' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'updated', 10)::date END AS updated,
  r.data ->> 'owner' AS owner,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'report-configuration';
COMMENT ON VIEW pages.system_administration__report_configuration IS 'System administration > Report setup > Report configuration';

-- Users (Security and Control): 6 columns
CREATE OR REPLACE VIEW pages.system_administration__users AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'email' AS email,
  r.data ->> 'role' AS role,
  CASE WHEN r.data ->> 'lastSignIn' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'lastSignIn', 10)::date END AS last_sign_in,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'users';
COMMENT ON VIEW pages.system_administration__users IS 'System administration > Security and Control > Users';

-- Role assign (Security and Control): 7 columns
CREATE OR REPLACE VIEW pages.system_administration__role_assign AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'user' AS user,
  r.data ->> 'role' AS role,
  r.data ->> 'entity' AS entity,
  CASE WHEN r.data ->> 'assigned' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'assigned', 10)::date END AS assigned,
  r.data ->> 'assignedBy' AS assigned_by,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'role-assign';
COMMENT ON VIEW pages.system_administration__role_assign IS 'System administration > Security and Control > Role assign';

-- Segregation of duties (Security and Control): 5 columns
CREATE OR REPLACE VIEW pages.system_administration__duty_rules AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'severity' AS severity,
  CASE WHEN jsonb_typeof(r.data -> 'conflicts') = 'number' THEN (r.data ->> 'conflicts')::numeric WHEN r.data ->> 'conflicts' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'conflicts')::numeric END AS conflicts,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'duty-rules';
COMMENT ON VIEW pages.system_administration__duty_rules IS 'System administration > Security and Control > Segregation of duties';

-- License configuration (Security and Control): 6 columns
CREATE OR REPLACE VIEW pages.system_administration__license_configuration AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'purchased' AS purchased,
  CASE WHEN jsonb_typeof(r.data -> 'assigned') = 'number' THEN (r.data ->> 'assigned')::numeric WHEN r.data ->> 'assigned' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'assigned')::numeric END AS assigned,
  CASE WHEN r.data ->> 'renewal' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'renewal', 10)::date END AS renewal,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'license-configuration';
COMMENT ON VIEW pages.system_administration__license_configuration IS 'System administration > Security and Control > License configuration';

-- Security configuration (Security and Control): 5 columns
CREATE OR REPLACE VIEW pages.system_administration__security_configuration AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'value' AS value,
  CASE WHEN r.data ->> 'updated' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'updated', 10)::date END AS updated,
  r.data ->> 'owner' AS owner,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'security-configuration';
COMMENT ON VIEW pages.system_administration__security_configuration IS 'System administration > Security and Control > Security configuration';

-- Tax codes (Tax Setup): 6 columns
CREATE OR REPLACE VIEW pages.system_administration__tax_codes AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  CASE WHEN jsonb_typeof(r.data -> 'rate') = 'number' THEN (r.data ->> 'rate')::numeric WHEN r.data ->> 'rate' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'rate')::numeric END AS rate,
  r.data ->> 'authority' AS authority,
  r.data ->> 'type' AS type,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'tax-codes';
COMMENT ON VIEW pages.system_administration__tax_codes IS 'System administration > Tax Setup > Tax codes';

-- Tax groups (Tax Setup): 5 columns
CREATE OR REPLACE VIEW pages.system_administration__tax_groups AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'codes' AS codes,
  r.data ->> 'appliesTo' AS applies_to,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'tax-groups';
COMMENT ON VIEW pages.system_administration__tax_groups IS 'System administration > Tax Setup > Tax groups';

-- Tax Assign (Tax Setup): 6 columns
CREATE OR REPLACE VIEW pages.system_administration__tax_assign AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'partyType' AS party_type,
  r.data ->> 'party' AS party,
  r.data ->> 'taxGroup' AS tax_group,
  CASE WHEN r.data ->> 'effective' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'effective', 10)::date END AS effective,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'tax-assign';
COMMENT ON VIEW pages.system_administration__tax_assign IS 'System administration > Tax Setup > Tax Assign';

-- Feature management (System configuration): 5 columns
CREATE OR REPLACE VIEW pages.system_administration__features AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'module' AS module,
  CASE WHEN r.data ->> 'available' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'available', 10)::date END AS available,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'features';
COMMENT ON VIEW pages.system_administration__features IS 'System administration > System configuration > Feature management';

-- Batch jobs (System configuration): 6 columns
CREATE OR REPLACE VIEW pages.system_administration__batch_jobs AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'description' AS description,
  r.data ->> 'recurrence' AS recurrence,
  CASE WHEN r.data ->> 'next' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'next', 10)::date END AS next,
  CASE WHEN jsonb_typeof(r.data -> 'duration') = 'number' THEN (r.data ->> 'duration')::numeric WHEN r.data ->> 'duration' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'duration')::numeric END AS duration,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'batch-jobs';
COMMENT ON VIEW pages.system_administration__batch_jobs IS 'System administration > System configuration > Batch jobs';

-- System configuration (System configuration): 5 columns
CREATE OR REPLACE VIEW pages.system_administration__system_configuration AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'name' AS name,
  r.data ->> 'value' AS value,
  CASE WHEN r.data ->> 'updated' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'updated', 10)::date END AS updated,
  r.data ->> 'owner' AS owner,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'system-administration' AND r.page_id = 'system-configuration';
COMMENT ON VIEW pages.system_administration__system_configuration IS 'System administration > System configuration > System configuration';

-- ---------------------------------------------------------------------
-- Warehouse management
-- ---------------------------------------------------------------------
-- Warehouse work (Transactions): 8 columns
CREATE OR REPLACE VIEW pages.warehouse_management__warehouse_work AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'type' AS type,
  r.data ->> 'warehouse' AS warehouse,
  r.data ->> 'location' AS location,
  r.data ->> 'worker' AS worker,
  CASE WHEN jsonb_typeof(r.data -> 'qty') = 'number' THEN (r.data ->> 'qty')::numeric WHEN r.data ->> 'qty' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'qty')::numeric END AS qty,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'warehouse-management' AND r.page_id = 'warehouse-work';
COMMENT ON VIEW pages.warehouse_management__warehouse_work IS 'Warehouse management > Transactions > Warehouse work';

-- Inbound loads (Transactions): 7 columns
CREATE OR REPLACE VIEW pages.warehouse_management__inbound_loads AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'vendor' AS vendor,
  r.data ->> 'po' AS po,
  CASE WHEN r.data ->> 'expected' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'expected', 10)::date END AS expected,
  CASE WHEN jsonb_typeof(r.data -> 'pallets') = 'number' THEN (r.data ->> 'pallets')::numeric WHEN r.data ->> 'pallets' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'pallets')::numeric END AS pallets,
  r.data ->> 'dock' AS dock,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'warehouse-management' AND r.page_id = 'inbound-loads';
COMMENT ON VIEW pages.warehouse_management__inbound_loads IS 'Warehouse management > Transactions > Inbound loads';

-- Outbound waves (Transactions): 6 columns
CREATE OR REPLACE VIEW pages.warehouse_management__outbound_waves AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'warehouse' AS warehouse,
  CASE WHEN r.data ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(r.data ->> 'date', 10)::date END AS date,
  CASE WHEN jsonb_typeof(r.data -> 'orders') = 'number' THEN (r.data ->> 'orders')::numeric WHEN r.data ->> 'orders' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'orders')::numeric END AS orders,
  CASE WHEN jsonb_typeof(r.data -> 'lines') = 'number' THEN (r.data ->> 'lines')::numeric WHEN r.data ->> 'lines' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'lines')::numeric END AS lines,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'warehouse-management' AND r.page_id = 'outbound-waves';
COMMENT ON VIEW pages.warehouse_management__outbound_waves IS 'Warehouse management > Transactions > Outbound waves';

-- Locations (Setup): 6 columns
CREATE OR REPLACE VIEW pages.warehouse_management__locations AS
SELECT
  r.record_id,
  r.data ->> 'id' AS id,
  r.data ->> 'warehouse' AS warehouse,
  r.data ->> 'zone' AS zone,
  r.data ->> 'profile' AS profile,
  CASE WHEN jsonb_typeof(r.data -> 'fill') = 'number' THEN (r.data ->> 'fill')::numeric WHEN r.data ->> 'fill' ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (r.data ->> 'fill')::numeric END AS fill,
  r.data ->> 'status' AS status_value,
  r.status,
  r.version,
  r.created_at,
  r.created_by,
  r.updated_at,
  r.updated_by
FROM record r WHERE r.module_id = 'warehouse-management' AND r.page_id = 'locations';
COMMENT ON VIEW pages.warehouse_management__locations IS 'Warehouse management > Setup > Locations';

-- ---------------------------------------------------------------------
-- Pages with their own tables
-- ---------------------------------------------------------------------
-- Released Products: one row per product and company it is released to (global + company values).
CREATE OR REPLACE VIEW pages.product_management__released_products AS
SELECT
  pc.company_id, p.product_id, p.product_code, p.product_name, p.search_name, p.product_type,
  p.item_category_code, ic.name AS category_name, br.name AS brand_name, mf.name AS manufacturer_name, p.mfr_part_no,
  p.primary_gtin, p.base_uom, p.is_variant_master, p.lifecycle_status, pc.company_status, p.completeness_pct, p.version_no,
  p.owner_company_id, p.hs_code, p.origin_country, p.is_hazardous, p.un_number,
  p.net_weight, p.gross_weight, p.weight_uom, p.volume, p.volume_uom,
  pc.is_stocked, pc.default_wh_id, wh.name AS default_warehouse, pc.safety_stock, pc.reorder_point, pc.abc_class, pc.valuation_method,
  pc.is_purchasable, pc.purchase_uom, pc.primary_vendor_id, vd.name AS primary_vendor, pc.std_purch_price, pc.purch_currency, pc.purch_lead_days,
  pc.is_sellable, pc.sales_uom, pc.base_sales_price, pc.sales_currency, pc.is_returnable,
  pc.supply_type, pc.mfg_type, pc.planning_method, pc.standard_cost, pc.avg_cost, pc.last_purch_cost,
  pc.released_at, p.created_by, p.created_at, p.modified_by, p.modified_at
FROM product p
JOIN product_company pc ON pc.product_id = p.product_id
JOIN item_category ic ON ic.code = p.item_category_code
LEFT JOIN lookup br ON br.id = p.brand_id
LEFT JOIN lookup mf ON mf.id = p.manufacturer_id
LEFT JOIN lookup wh ON wh.id = pc.default_wh_id
LEFT JOIN lookup vd ON vd.id = pc.primary_vendor_id;
COMMENT ON VIEW pages.product_management__released_products IS 'Product management > Products > Released Products';

-- Company (legal entities)
CREATE OR REPLACE VIEW pages.system_administration__companies AS
SELECT c.id AS company_id, c.name, c.country, c.currency, c.status, c.parent_id,
  c.detail, c.version, c.created_at, c.created_by, c.updated_at, c.updated_by
FROM company c;
COMMENT ON VIEW pages.system_administration__companies IS 'System administration > Company Structures > Company';

COMMIT;

-- 234 views:
--   pages.accounts_payable__vendor_invoices                          Accounts payable > Vendor invoices
--   pages.accounts_payable__vendors                                  Accounts payable > Vendors
--   pages.accounts_payable__vendor_payments                          Accounts payable > Vendor payments
--   pages.accounts_receivable__customer_invoices                     Accounts receivable > Customer invoices
--   pages.accounts_receivable__customers                             Accounts receivable > Customers
--   pages.accounts_receivable__customer_payments                     Accounts receivable > Customer payments
--   pages.asset_management__assets                                   Asset Management > Assets
--   pages.asset_management__work_orders                              Asset Management > Work orders
--   pages.asset_management__maintenance_plans                        Asset Management > Maintenance plans
--   pages.business_intelligence__reports                             Business Intelligence > Report catalog
--   pages.business_intelligence__kpi_definitions                     Business Intelligence > KPI definitions
--   pages.business_intelligence__scheduled_deliveries                Business Intelligence > Scheduled deliveries
--   pages.cash_and_bank__bank_accounts                               Cash and bank > Bank accounts
--   pages.cash_and_bank__bank_transactions                           Cash and bank > Bank reconciliation
--   pages.cash_and_bank__bank_statements                             Cash and bank > Bank statements
--   pages.cash_and_bank__cash_forecast                               Cash and bank > Cash forecast
--   pages.credit_and_collections__collection_cases                   Credit and collections > Collection cases
--   pages.credit_and_collections__credit_holds                       Credit and collections > Credit holds
--   pages.credit_and_collections__credit_reviews                     Credit and collections > Credit limit reviews
--   pages.fleet_management__vehicles                                 Fleet management > Vehicles
--   pages.fleet_management__trips                                    Fleet management > Trips
--   pages.fleet_management__fuel_logs                                Fleet management > Fuel logs
--   pages.general_ledger__journals                                   General Ledger > General journals
--   pages.general_ledger__main_accounts                              General Ledger > Chart of accounts
--   pages.general_ledger__trial_balance                              General Ledger > Trial balance
--   pages.general_ledger__fiscal_periods                             General Ledger > Fiscal periods
--   pages.human_resources__employees                                 Human resources > Employees
--   pages.human_resources__leave_requests                            Human resources > Leave requests
--   pages.human_resources__positions                                 Human resources > Positions
--   pages.human_resources__payroll_runs                              Human resources > Payroll runs
--   pages.inventory_management__on_hand                              Inventory management > On-hand inventory
--   pages.inventory_management__movements                            Inventory management > Inventory movements
--   pages.inventory_management__transfer_orders                      Inventory management > Transfer orders
--   pages.inventory_management__counts                               Inventory management > Counting journals
--   pages.procurement__purchase_orders                               Procurement > Purchase orders
--   pages.procurement__requisitions                                  Procurement > Purchase requisitions
--   pages.procurement__rfqs                                          Procurement > Quotations
--   pages.procurement__agreements                                    Procurement > Purchase agreements
--   pages.procurement__my_purchase_orders                            Procurement > My Purchase order
--   pages.procurement__draft_purchase_orders                         Procurement > Draft purchase orders
--   pages.procurement__in_review_purchase_orders                     Procurement > InReview purchase orders
--   pages.procurement__approved_purchase_orders                      Procurement > Approved purchase orders
--   pages.procurement__confirmed_purchase_orders                     Procurement > Confirm purchase orders
--   pages.procurement__cancelled_purchase_orders                     Procurement > Cancelled purchase orders
--   pages.procurement__grn_purchase_orders                           Procurement > GRN purchase orders
--   pages.procurement__backorder_purchase_lines                      Procurement > Backorder purchase lines details
--   pages.procurement__open_purchase_order_lines                     Procurement > Open purchase order lines
--   pages.procurement__planned_purchase_orders                       Procurement > Planned purchase orders
--   pages.procurement__planned_purchase_orders_overdue               Procurement > Planned purchase orders overdue
--   pages.procurement__product_receipts                              Procurement > Product receipt
--   pages.procurement__product_receipts_not_invoiced                 Procurement > Product receipts not invoiced
--   pages.procurement__consignment_receipts                          Procurement > Products received from consignment inventory
--   pages.procurement__my_purchase_requisitions                      Procurement > My Purchase requisitions
--   pages.procurement__requisitions_assigned_to_me                   Procurement > Purchase requisitions assigned to me
--   pages.procurement__purchase_requisition_details                  Procurement > Purchase requisition details
--   pages.procurement__consolidate_requisitions                      Procurement > Consolidation Purchase requisitions
--   pages.procurement__release_requisitions                          Procurement > Release Purchase requisitions
--   pages.procurement__auto_release_requisitions                     Procurement > Auto Release Purchase requisitions
--   pages.procurement__open_quotations                               Procurement > Open Quotations
--   pages.procurement__sent_quotations                               Procurement > Sent Quotations
--   pages.procurement__quotations_follow_up                          Procurement > Quotations follow-up
--   pages.procurement__quotations_journals                           Procurement > Quotations journals
--   pages.procurement__quotations_reminder                           Procurement > Quotations Reminder
--   pages.procurement__quotations_summary                            Procurement > Quotations Summary
--   pages.procurement__global_suppliers                              Procurement > Global Supplier
--   pages.procurement__released_suppliers                            Procurement > Released Supplier
--   pages.procurement__inactive_suppliers                            Procurement > Inactive Supplier
--   pages.procurement__approved_supplier_item                        Procurement > Approved Supplier vs item
--   pages.procurement__approved_supplier_category                    Procurement > Approved Supplier vs Category
--   pages.procurement__supplier_onboarding                           Procurement > Supplier Onboarding
--   pages.procurement__supplier_portal_requests                      Procurement > Supplier Portal requests
--   pages.procurement__agreement_fulfillment                         Procurement > Purchase agreement fulfillment
--   pages.procurement__consignment_orders                            Procurement > Consignment orders
--   pages.procurement__inventory_ownership_change                    Procurement > Inventory ownership change
--   pages.procurement__grn_register                                  Procurement > GRN Register
--   pages.procurement__receiving_register                            Procurement > Transaction Receiving Register
--   pages.procurement__global_receiving_register                     Procurement > Global Transaction Receiving Register
--   pages.procurement__posting_confirmation                          Procurement > Confirmation
--   pages.procurement__posting_product_receipt                       Procurement > Product receipt
--   pages.procurement__posting_receipts_list                         Procurement > Receipts list
--   pages.procurement__purchase_receiving_log                        Procurement > Purchase receiving log
--   pages.procurement__po_ledger_posting                             Procurement > Ledger posting for purchase orders
--   pages.procurement__report_suppliers                              Procurement > Suppliers
--   pages.procurement__report_supplier_base_data                     Procurement > Supplier base data
--   pages.procurement__report_supplier_phone_list                    Procurement > Supplier phone list
--   pages.procurement__report_supplier_bank_accounts                 Procurement > Supplier Bank Account Inquiry
--   pages.procurement__report_supplier_certifications                Procurement > Supplier certification inquiry
--   pages.procurement__report_supplier_detail                        Procurement > Supplier detail report
--   pages.procurement__report_categories                             Procurement > Categories
--   pages.procurement__report_suppliers_by_category                  Procurement > Suppliers by category
--   pages.procurement__report_commodity_codes                        Procurement > Commodity codes by category
--   pages.procurement__report_open_lines_by_date                     Procurement > Open PO lines by delivery date report
--   pages.procurement__report_open_lines_by_item                     Procurement > Open PO lines by item report
--   pages.procurement__report_open_lines_by_supplier                 Procurement > Open PO lines by Supplier report
--   pages.procurement__report_open_po                                Procurement > Open PO report
--   pages.procurement__report_agreement_fulfillment                  Procurement > Purchase agreement fulfillment report
--   pages.procurement__report_supplier_item_stats                    Procurement > Supplier/Item statistics
--   pages.procurement__report_item_supplier_stats                    Procurement > Item/Supplier statistics
--   pages.procurement__report_top_suppliers                          Procurement > Top Suppliers
--   pages.procurement__report_supplier_performance                   Procurement > Supplier Performance Report
--   pages.procurement__report_quotes_item_supplier                   Procurement > Quotations item/Supplier
--   pages.procurement__report_quotes_supplier_item                   Procurement > Quotations Supplier/item
--   pages.procurement__report_quote_supplier_performance             Procurement > Supplier performance
--   pages.procurement__report_cost_comparison                        Procurement > Cost Comparison Report
--   pages.procurement__report_requisition_stats                      Procurement > Purchase requisition statistics
--   pages.procurement__report_supply_risk                            Procurement > Supply risk assessment
--   pages.procurement__report_purchase_orders                        Procurement > Purchase order report
--   pages.procurement__report_savings                                Procurement > Savings Report
--   pages.procurement__report_requisition_analysis                   Procurement > Purchase Requisition Analyze
--   pages.procurement__report_requisition_details                    Procurement > Purchase requisition details
--   pages.procurement__report_pr_to_po_log                           Procurement > PR to PO creation logs
--   pages.procurement__finalize_purchase_orders                      Procurement > Finalize purchase orders
--   pages.procurement__create_direct_delivery                        Procurement > Create direct delivery
--   pages.procurement__create_rush_orders                            Procurement > Create rush orders
--   pages.procurement__setup_procurement_configuration               Procurement > Procurement configuration
--   pages.procurement__setup_procurement_authorization_process       Procurement > Procurement Authorization process
--   pages.procurement__setup_supplier_groups                         Procurement > Supplier groups
--   pages.procurement__setup_supplier_reasons                        Procurement > Supplier reasons
--   pages.procurement__setup_supplier_evaluation_criteria            Procurement > Supplier evaluation criteria
--   pages.procurement__setup_certification_type                      Procurement > Certification type
--   pages.procurement__setup_line_of_business                        Procurement > Line of business
--   pages.procurement__setup_supplier_classification                 Procurement > Supplier classification
--   pages.procurement__setup_supplier_subtype_classification         Procurement > Supplier subtype classification
--   pages.procurement__setup_information_for_suppliers_responding_to_posProcurement > Information for Suppliers responding to POs
--   pages.procurement__setup_po_supplier_report_format_setup         Procurement > PO Supplier report format setup
--   pages.procurement__setup_purchase_requisition_permissions        Procurement > Purchase requisition permissions
--   pages.procurement__setup_purchasing_policies                     Procurement > Purchasing policies
--   pages.procurement__setup_trade_agreement_journal_names           Procurement > Trade agreement journal names
--   pages.procurement__setup_activate_price_discount                 Procurement > Activate price/discount
--   pages.procurement__setup_attribute_based_pricing_details         Procurement > Attribute-based pricing details
--   pages.procurement__setup_procurement_catalogs                    Procurement > Procurement catalogs
--   pages.procurement__setup_supplier_catalogs                       Procurement > Supplier catalogs
--   pages.procurement__setup_external_catalogs                       Procurement > External catalogs
--   pages.procurement__setup_charges_code                            Procurement > Charges code
--   pages.procurement__setup_supplier_charges_group                  Procurement > Supplier charges group
--   pages.procurement__setup_item_charge_groups                      Procurement > Item charge groups
--   pages.procurement__setup_automatic_charges                       Procurement > Automatic charges
--   pages.procurement__setup_terms_of_delivery                       Procurement > Terms of delivery
--   pages.procurement__setup_modes_of_delivery                       Procurement > Modes of delivery
--   pages.procurement__setup_destination_codes                       Procurement > Destination codes
--   pages.procurement__setup_purchase_transport_days                 Procurement > Purchase transport days
--   pages.procurement__setup_base_of_historic                        Procurement > Base of historic
--   pages.procurement__setup_commodity                               Procurement > Commodity
--   pages.procurement__setup_type_of_savings                         Procurement > Type of savings
--   pages.procurement__setup_reason_of_negative_saving               Procurement > Reason of negative saving
--   pages.procurement__setup_product_relationship_types              Procurement > Product relationship types
--   pages.procurement__setup_solicitation_type                       Procurement > Solicitation type
--   pages.procurement__setup_scoring_method                          Procurement > Scoring method
--   pages.procurement__setup_supplier_reply_status                   Procurement > Supplier reply status
--   pages.procurement__setup_bidding_guidance_items                  Procurement > Bidding guidance items
--   pages.procurement__setup_purchase_agreement_classification       Procurement > Purchase agreement classification
--   pages.procurement__setup_purchase_requisition_types              Procurement > Purchase requisition types
--   pages.procurement__setup_purchase_pools                          Procurement > Purchase pools
--   pages.procurement__setup_return_action                           Procurement > Return action
--   pages.procurement__setup_confirming_po_codes                     Procurement > Confirming PO codes
--   pages.product_management__products                               Product management > Global Products
--   pages.product_management__matrix_products                        Product management > Matrix Products
--   pages.product_management__products_by_category                   Product management > Products by category
--   pages.product_management__bom_mapping                            Product management > BOM mapping
--   pages.product_management__finished_goods                         Product management > Finish Goods
--   pages.product_management__raw_materials                          Product management > Raw materials
--   pages.product_management__operations                             Product management > Operations
--   pages.product_management__product_operations                     Product management > Product vs Operations
--   pages.product_management__products_report                        Product management > Products report
--   pages.product_management__categories                             Product management > Category
--   pages.product_management__category_hierarchies                   Product management > Category hierarchies
--   pages.product_management__pim_parameters                         Product management > Product management configuration
--   pages.product_management__authorization_process                  Product management > Authorization process
--   pages.product_management__relationship_types                     Product management > Product relationship types
--   pages.product_management__lifecycle_states                       Product management > Product lifecycle state
--   pages.product_management__product_dimensions                     Product management > Product dimension
--   pages.product_management__storage_dimensions                     Product management > Storage dimension
--   pages.product_management__tracking_dimensions                    Product management > Tracking dimension
--   pages.product_management__colors                                 Product management > Colors
--   pages.product_management__sizes                                  Product management > Sizes
--   pages.product_management__matrix_types                           Product management > Type
--   pages.product_management__units                                  Product management > Unit
--   pages.product_management__unit_mapping                           Product management > Unit Mapping
--   pages.production_control__production_orders                      Production control > Production orders
--   pages.production_control__work_centers                           Production control > Work centers
--   pages.production_control__routes                                 Production control > Routes
--   pages.project_and_accounting__projects                           Project and accounting > Projects
--   pages.project_and_accounting__timesheets                         Project and accounting > Timesheets
--   pages.project_and_accounting__expenses                           Project and accounting > Expense reports
--   pages.project_and_accounting__project_invoices                   Project and accounting > Project invoices
--   pages.quality_control__quality_orders                            Quality control > Quality orders
--   pages.quality_control__nonconformances                           Quality control > Non-conformances
--   pages.quality_control__test_groups                               Quality control > Test groups
--   pages.retail_and_commerce__stores                                Retail and Commerce > Stores
--   pages.retail_and_commerce__retail_transactions                   Retail and Commerce > Retail transactions
--   pages.retail_and_commerce__online_orders                         Retail and Commerce > Online orders
--   pages.retail_and_commerce__promotions                            Retail and Commerce > Promotions
--   pages.sales_and_distribution__sales_orders                       Sales & Distribution > Sales orders
--   pages.sales_and_distribution__quotations                         Sales & Distribution > Sales quotations
--   pages.sales_and_distribution__deliveries                         Sales & Distribution > Deliveries
--   pages.sales_and_distribution__returns                            Sales & Distribution > Return orders
--   pages.supplier_portal__registrations                             Supplier Portal > Supplier registrations
--   pages.supplier_portal__bids                                      Supplier Portal > Supplier bids
--   pages.supplier_portal__submitted_invoices                        Supplier Portal > Submitted invoices
--   pages.supplier_portal__compliance_documents                      Supplier Portal > Compliance documents
--   pages.system_administration__company_hierarchies                 System administration > Company hierarchies
--   pages.system_administration__departments                         System administration > Departments
--   pages.system_administration__data_entities                       System administration > Data entities
--   pages.system_administration__data_templates                      System administration > Data templates
--   pages.system_administration__migration_history                   System administration > Migration history
--   pages.system_administration__device_list                         System administration > Device list
--   pages.system_administration__device_logs                         System administration > Device logs
--   pages.system_administration__device_configuration                System administration > Device configuration
--   pages.system_administration__email_templates                     System administration > Email templates
--   pages.system_administration__email_history                       System administration > Email history
--   pages.system_administration__email_configuration                 System administration > Email configuration
--   pages.system_administration__integrations                        System administration > Integrations
--   pages.system_administration__endpoints                           System administration > Endpoints
--   pages.system_administration__integration_logs                    System administration > Integration logs
--   pages.system_administration__report_designer                     System administration > Report designer
--   pages.system_administration__report_mapping                      System administration > Report mapping
--   pages.system_administration__report_configuration                System administration > Report configuration
--   pages.system_administration__users                               System administration > Users
--   pages.system_administration__role_assign                         System administration > Role assign
--   pages.system_administration__duty_rules                          System administration > Segregation of duties
--   pages.system_administration__license_configuration               System administration > License configuration
--   pages.system_administration__security_configuration              System administration > Security configuration
--   pages.system_administration__tax_codes                           System administration > Tax codes
--   pages.system_administration__tax_groups                          System administration > Tax groups
--   pages.system_administration__tax_assign                          System administration > Tax Assign
--   pages.system_administration__features                            System administration > Feature management
--   pages.system_administration__batch_jobs                          System administration > Batch jobs
--   pages.system_administration__system_configuration                System administration > System configuration
--   pages.warehouse_management__warehouse_work                       Warehouse management > Warehouse work
--   pages.warehouse_management__inbound_loads                        Warehouse management > Inbound loads
--   pages.warehouse_management__outbound_waves                       Warehouse management > Outbound waves
--   pages.warehouse_management__locations                            Warehouse management > Locations
--   pages.product_management__released_products                      Product management > Released Products (product + product_company)
--   pages.system_administration__companies                           System administration > Company (company)
