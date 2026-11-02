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
-- Global values live in `product`, company values in `product_company`,
-- site values (and the warehouse-level default location) in `product_site`.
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
  product_subtype       varchar(15) NOT NULL DEFAULT 'Product' CHECK (product_subtype IN ('Product', 'Product master')),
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

-- Values per company the product is released to.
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
  released_at           timestamptz NOT NULL DEFAULT now(),
  row_version           integer NOT NULL DEFAULT 1,
  PRIMARY KEY (product_id, company_id)
);
CREATE INDEX product_company_company_idx ON product_company (company_id);

-- Values per site of the company (and the default location in the site's default warehouse).
CREATE TABLE product_site (
  product_id            bigint NOT NULL,
  company_id            varchar(5) NOT NULL,
  site_id               bigint NOT NULL REFERENCES lookup (id),
  abc_class             char(1) CHECK (abc_class IN ('A', 'B', 'C')),
  -- 5. Inventory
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
  -- 10. Lifecycle
  site_status           varchar(25) NOT NULL DEFAULT 'Inherit' CHECK (site_status IN ('Inherit', 'Blocked for purchase', 'Blocked for sales', 'Blocked for production')),
  PRIMARY KEY (product_id, site_id),
  FOREIGN KEY (product_id, company_id) REFERENCES product_company (product_id, company_id) ON DELETE CASCADE
);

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
