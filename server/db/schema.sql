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
