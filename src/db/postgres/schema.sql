-- ============================================================================
-- AVALON BUSINESS MANAGEMENT SYSTEM — PostgreSQL 16+ Target Schema Blueprint
-- Phase 1 Preparation Artifact (NOT executed automatically against cloud DB)
-- ============================================================================
-- Key architectural upgrades over single-node SQLite:
-- 1. Normalized relational columns + BIGINT integer TZS currency (zero float drift)
-- 2. Strict FOREIGN KEY constraints preventing cross-business or orphaned rows
-- 3. Composite UNIQUE constraints enforcing multi-device idempotency & duplicate ref blocks
-- 4. Multi-device sync registry & per-device idempotency tracking
-- 5. Append-only financial audit & stock movement ledgers with partition-ready timestamps
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- SHARED STAFF, AUTHENTICATION, SESSIONS & MFA
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS app_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('OWNER', 'MANAGER', 'CASHIER', 'AUDITOR', 'BUSINESS_MANAGER')),
  module_access TEXT NOT NULL CHECK (module_access IN ('MONEY_SERVICES', 'BUSINESS', 'BOTH')),
  money_branch_id TEXT,
  business_id TEXT,
  branch_id TEXT,
  assigned_branch_ids TEXT[] NOT NULL DEFAULT '{}',
  permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
  salt TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  is_demo_account BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  tokens_valid_after BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_revoked_tokens (
  jti UUID PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reason TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_login_attempts (
  attempt_key TEXT PRIMARY KEY,
  failed_count INTEGER NOT NULL DEFAULT 0,
  first_failed_at TIMESTAMPTZ NOT NULL,
  last_attempt_at TIMESTAMPTZ NOT NULL,
  locked_until TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS auth_user_mfa (
  user_id TEXT PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  totp_secret_enc TEXT,
  recovery_codes_hash_json JSONB,
  verified_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staff_devices (
  device_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  business_id TEXT,
  branch_id TEXT,
  last_sync_at TIMESTAMPTZ,
  app_version TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- MODULE 1: MONEY SERVICES (STRICTLY SEPARATE LEDGER)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS money_branches (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  region TEXT NOT NULL,
  address TEXT NOT NULL,
  manager_name TEXT NOT NULL,
  opening_cash_tzs BIGINT NOT NULL CHECK (opening_cash_tzs >= 0),
  daily_target_tzs BIGINT NOT NULL DEFAULT 0 CHECK (daily_target_tzs >= 0),
  opening_floats JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS money_transactions (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  reference TEXT NOT NULL,
  normalized_ref TEXT NOT NULL,
  branch_id TEXT NOT NULL REFERENCES money_branches(id),
  user_id TEXT NOT NULL REFERENCES app_users(id),
  device_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('CASH_IN', 'CASH_OUT', 'LIPA_CASHOUT', 'MONEY_TRANSFER', 'BANK_DEPOSIT', 'BANK_WITHDRAWAL', 'FLOAT_TRANSFER', 'REVERSAL')),
  provider TEXT NOT NULL,
  destination_provider TEXT,
  amount_tzs BIGINT NOT NULL CHECK (amount_tzs > 0),
  estimated_commission_tzs BIGINT NOT NULL DEFAULT 0 CHECK (estimated_commission_tzs >= 0),
  confirmed_profit_tzs BIGINT CHECK (confirmed_profit_tzs >= 0),
  status TEXT NOT NULL CHECK (status IN ('CONFIRMED', 'PENDING', 'FAILED', 'REVERSED')),
  sync_status TEXT NOT NULL CHECK (sync_status IN ('SYNCED', 'PENDING_SYNC', 'SYNC_FAILED')),
  reversed_transaction_id TEXT REFERENCES money_transactions(id),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Prevent duplicate active financial references per branch+provider
  CONSTRAINT uq_money_tx_branch_provider_ref UNIQUE (branch_id, provider, normalized_ref)
);

CREATE INDEX IF NOT EXISTS idx_pg_money_tx_branch_created
  ON money_transactions(branch_id, created_at DESC);

CREATE TABLE IF NOT EXISTS money_float_adjustments (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES money_branches(id),
  provider TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('CREDIT', 'DEBIT')),
  amount_tzs BIGINT NOT NULL CHECK (amount_tzs > 0),
  reason TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES app_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS money_reconciliations (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES money_branches(id),
  business_date DATE NOT NULL,
  physical_cash_counted_tzs BIGINT NOT NULL CHECK (physical_cash_counted_tzs >= 0),
  channel_lines JSONB NOT NULL,
  total_variance_tzs BIGINT NOT NULL,
  notes TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES app_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS money_audit_logs (
  id TEXT PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  branch_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_role TEXT NOT NULL,
  device_id TEXT NOT NULL,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_pg_money_audit_ts
  ON money_audit_logs(timestamp DESC);

-- ----------------------------------------------------------------------------
-- MODULE 2: MULTI-BUSINESS POS & INVENTORY (BUSINESS/BRANCH ISOLATED)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS biz_businesses (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  industry TEXT NOT NULL,
  tax_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 18.00 CHECK (tax_rate_pct >= 0 AND tax_rate_pct <= 100),
  allow_negative_stock BOOLEAN NOT NULL DEFAULT FALSE,
  loyalty_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS biz_branches (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES biz_businesses(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  opening_cash_tzs BIGINT NOT NULL DEFAULT 0 CHECK (opening_cash_tzs >= 0),
  is_headquarters BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, code),
  -- Composite key enabling branch-to-business referential integrity downstream
  UNIQUE (business_id, id)
);

CREATE TABLE IF NOT EXISTS biz_categories (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES biz_businesses(id),
  name TEXT NOT NULL,
  UNIQUE (business_id, id),
  UNIQUE (business_id, name)
);

CREATE TABLE IF NOT EXISTS biz_products (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES biz_businesses(id),
  category_id TEXT NOT NULL,
  sku TEXT NOT NULL,
  barcode TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  purchase_cost_tzs BIGINT NOT NULL CHECK (purchase_cost_tzs >= 0),
  selling_price_tzs BIGINT NOT NULL CHECK (selling_price_tzs >= 0),
  tax_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 18.00 CHECK (tax_rate_pct >= 0 AND tax_rate_pct <= 100),
  track_stock BOOLEAN NOT NULL DEFAULT TRUE,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  variants JSONB NOT NULL DEFAULT '[]'::jsonb,
  modifiers JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, id),
  UNIQUE (business_id, sku),
  FOREIGN KEY (business_id, category_id) REFERENCES biz_categories(business_id, id)
);

CREATE TABLE IF NOT EXISTS biz_inventory (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  variant_id TEXT,
  quantity_on_hand NUMERIC(14,3) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (business_id, branch_id) REFERENCES biz_branches(business_id, id),
  FOREIGN KEY (business_id, product_id) REFERENCES biz_products(business_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pg_biz_inventory_slot
  ON biz_inventory(branch_id, product_id, COALESCE(variant_id, ''));

CREATE TABLE IF NOT EXISTS biz_stock_movements (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  variant_id TEXT,
  type TEXT NOT NULL,
  quantity_delta NUMERIC(14,3) NOT NULL,
  balance_after NUMERIC(14,3) NOT NULL,
  unit_cost_tzs BIGINT NOT NULL DEFAULT 0 CHECK (unit_cost_tzs >= 0),
  reference_code TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_by_user_id TEXT NOT NULL REFERENCES app_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (business_id, branch_id) REFERENCES biz_branches(business_id, id),
  FOREIGN KEY (business_id, product_id) REFERENCES biz_products(business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_pg_biz_movements_lookup
  ON biz_stock_movements(business_id, branch_id, created_at DESC);

CREATE TABLE IF NOT EXISTS biz_sales (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  receipt_number TEXT NOT NULL,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  shift_id TEXT,
  cashier_user_id TEXT NOT NULL REFERENCES app_users(id),
  device_id TEXT,
  customer_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('OPEN_TICKET', 'COMPLETED', 'PARTIAL_REFUND', 'REFUNDED', 'VOIDED')),
  subtotal_tzs BIGINT NOT NULL CHECK (subtotal_tzs >= 0),
  discount_total_tzs BIGINT NOT NULL DEFAULT 0 CHECK (discount_total_tzs >= 0),
  tax_total_tzs BIGINT NOT NULL DEFAULT 0 CHECK (tax_total_tzs >= 0),
  total_tzs BIGINT NOT NULL CHECK (total_tzs >= 0),
  total_cost_tzs BIGINT NOT NULL DEFAULT 0 CHECK (total_cost_tzs >= 0),
  gross_profit_tzs BIGINT NOT NULL DEFAULT 0,
  line_items JSONB NOT NULL,
  payments JSONB NOT NULL,
  refunds JSONB NOT NULL DEFAULT '[]'::jsonb,
  sync_status TEXT NOT NULL DEFAULT 'SYNCED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  UNIQUE (business_id, receipt_number),
  FOREIGN KEY (business_id, branch_id) REFERENCES biz_branches(business_id, id)
);

CREATE INDEX IF NOT EXISTS idx_pg_biz_sales_lookup
  ON biz_sales(business_id, branch_id, created_at DESC);

CREATE TABLE IF NOT EXISTS biz_audit_logs (
  id TEXT PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_role TEXT NOT NULL,
  device_id TEXT NOT NULL,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_pg_biz_audit_lookup
  ON biz_audit_logs(business_id, timestamp DESC);

-- Recommended Row-Level Security (RLS) enforcement once app sets:
--   SET LOCAL app.current_business_id = '...';
--   SET LOCAL app.current_role = '...';
-- ALTER TABLE biz_sales ENABLE ROW LEVEL SECURITY;
-- CREATE POLICY biz_sales_tenant_isolation ON biz_sales
--   USING (current_setting('app.current_role', true) IN ('OWNER', 'AUDITOR')
--          OR business_id = current_setting('app.current_business_id', true));
