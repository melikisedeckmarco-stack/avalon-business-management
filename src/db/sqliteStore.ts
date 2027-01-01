import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  BranchInventory,
  Business,
  BusinessAppState,
  BusinessAuditLog,
  BusinessBranch,
  BusinessExpense,
  Customer,
  CustomerCreditRepayment,
  EmployeeAttendance,
  PaymentMethodPos,
  PosSale,
  PosSaleLineItem,
  PosShift,
  PosTerminal,
  Product,
  ProductCategory,
  PurchaseOrder,
  StockCount,
  StockMovement,
  StockTransfer,
  Supplier,
  SupplierPayment,
} from '../businessTypes.ts';
import { BUSINESS_DEMO_USERS, INITIAL_BUSINESS_STATE } from '../data/businessDemoData.ts';
import { DEMO_USERS, INITIAL_DEMO_STATE } from '../data/demoData.ts';
import { formatPaymentAccountsForSms } from '../constants/paymentChannels.ts';
import {
  isPlaceholderPhoneNumber,
  resolveDisplayBranchPhone,
} from '../utils/formatters.ts';
import { resolveEffectiveProductPrices, type PriceTier } from '../utils/pricing.ts';
import type {
  AlarmStatus,
  DeviceAlarmRecord,
  GpsAnchorRecord,
  GpsAnchorType,
  GpsWaypointRecord,
  LocationSource,
} from '../presenceTypes.ts';
import type {
  HotspotFraudAlertType,
  HotspotPlan,
  HotspotRouter,
  HotspotRouterType,
  HotspotSecurityAlert,
  HotspotSecuritySettings,
  HotspotSession,
  HotspotSessionStatus,
  HotspotVoucherApplication,
  VoucherApplicationStatus,
  MessageChannel,
  MessageOutboxItem,
  MessageOutboxStatus,
  MessagingSettings,
  SecurityIncidentRecord,
  SecurityIncidentType,
} from '../hotspotAndMessagingTypes.ts';
import type {
  CompliancePermitCategory,
  CompliancePermitRecord,
  ContractLossIncident,
  EmploymentContract,
  EmploymentContractTemplate,
  JobApplicationRecord,
} from '../contractTypes.ts';
import type {
  PrintWatcherDevice,
  PrintWatcherJob,
  PrintWatcherJobStatus,
} from '../printWatcherTypes.ts';
import type {
  AuditLogEntry,
  AvalonAppState,
  Branch,
  FloatAdjustment,
  ProviderId,
  ReconciliationRecord,
  Transaction,
  TransactionType,
  UserAccount,
  WakalaSimRoute,
  WakalaSmsInboxItem,
  WakalaSmsStatus,
} from '../types.ts';
import { computeBranchBalances } from '../utils/balanceEngine.ts';
import {
  ALL_PROVIDER_IDS,
  containsSensitiveSecretPattern,
  estimateCommissionTzs,
  formatTzs,
  getCashImpact,
  getTransactionProviderDeltas,
  isProviderAllowedForType,
  PROVIDER_NAMES,
  TRANSACTION_TYPE_LABELS,
} from '../utils/formatters.ts';
import { normalizeTzPhone, parseAgentSmsText } from '../utils/smsParser.ts';
import {
  ALLOWED_SPIN_TOKENS,
  SAFARI_ANIMALS,
  SPIN_COMMISSION_RATE,
  SPIN_DURATION_MS,
  SPIN_GROUP_SIZE,
  formatSpinGroupLabel,
  getSpinGroupTierCode,
  type AdminSpinStatePayload,
  type AnimalBetStatus,
  type AnimalRoundStatus,
  type AnimalSpinBet,
  type AnimalSpinRound,
  type CommunityComment,
  type CommunityPost,
  type CommunityReactionType,
  type FacebookPostLog,
  type PlayerLoyaltyStatus,
  type PromoSpinToken,
  type PromoSpinTokenSourceType,
  type PromoSpinTokenStatus,
  type PublicSpinStatePayload,
  type SpinApplication,
  type SpinApplicationStatus,
  type SpinGroup,
  type SpinGroupEntry,
  type SpinGroupStatus,
  type SpinPaymentEvent,
  type SpinSettings,
  type SpinTokenAmountTzs,
} from '../communityAndSpinTypes.ts';

export interface StoredUserAuthRecord {
  profile: UserAccount;
  salt: string;
  codeHash: string;
  isDemoAccount: boolean;
  tokensValidAfterMs: number;
  createdBy?: string | null;
  createdAt?: string | null;
}

export interface AuthSessionRecord {
  sid: string;
  userId: string;
  deviceId: string;
  deviceLabel: string;
  ipAddress: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: number;
  revokedAt: string | null;
  revokedReason: string | null;
}

export interface UserMfaRecord {
  userId: string;
  mfaEnabled: boolean;
  totpSecretEnc: string | null;
  recoveryCodesHashJson: string | null;
  verifiedAt: string | null;
  updatedAt: string;
}

export interface LoginAttemptRecord {
  attemptKey: string;
  failedCount: number;
  firstFailedAt: number;
  lastAttemptAt: number;
  lockedUntil: number;
}

export interface WebAuthnCredentialRecord {
  credentialId: string;
  userId: string;
  publicKeySpkiB64: string;
  alg: number;
  signCount: number;
  deviceLabel: string;
  transports: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

export interface WebAuthnChallengeRecord {
  challenge: string;
  purpose: 'REGISTER' | 'LOGIN';
  userId: string | null;
  rpId: string;
  expiresAt: number;
  createdAt: string;
}

export interface BackupHistoryRecord {
  id: string;
  createdAt: string;
  backupType: 'SCHEDULED' | 'MANUAL' | 'PRE_RESTORE';
  encrypted: boolean;
  checksumSha256: string;
  fileName: string;
  sizeBytes: number;
  offSiteTarget: string | null;
  status: 'CREATED' | 'VERIFIED' | 'FAILED';
  verifiedAt: string | null;
}

export interface DbIntegrityReport {
  dbPath: string;
  journalMode: string;
  integrityCheck: string;
  foreignKeyViolations: number;
  appliedMigrations: string[];
  tableCounts: Record<string, number>;
}

const DEFAULT_DB_PATH = path.resolve(process.cwd(), 'data', 'avalon.sqlite');

export const SEEDED_DEMO_USER_IDS = new Set([
  ...DEMO_USERS.map((u) => u.id),
  ...BUSINESS_DEMO_USERS.map((u) => u.id),
]);

export function getPersistentStorageRoot(): string {
  const raw = (process.env.AVALON_PERSISTENT_ROOT || '/var/data').trim() || '/var/data';
  return path.resolve(raw);
}

export function isPathWithinRoot(
  targetPath: string,
  rootPath: string,
  allowRootEqual = false
): boolean {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedRoot = path.resolve(rootPath);
  if (resolvedTarget === resolvedRoot) {
    return allowRootEqual;
  }
  const prefix = resolvedRoot.endsWith(path.sep)
    ? resolvedRoot
    : `${resolvedRoot}${path.sep}`;
  return resolvedTarget.startsWith(prefix);
}

export function isManagedCloudRunDeploy(): boolean {
  if (process.env.RENDER) return false;
  if (process.env.AVALON_STRICT_PRODUCTION === 'true') return false;
  const kService = (process.env.K_SERVICE || '').trim();
  if (!kService) return false;
  // Keep strict production enforcement active inside AI Studio dev containers (ais-dev-*)
  // so Stage 3D / Phase 1.2 security startup checks continue to validate Render/prod rules.
  if (kService.startsWith('ais-dev-')) return false;
  return true;
}

export function resolveWritableCloudRunStoragePath(...segments: string[]): string {
  const cwdBase = path.resolve(process.cwd(), 'data');
  try {
    fs.mkdirSync(cwdBase, { recursive: true });
    fs.accessSync(cwdBase, fs.constants.W_OK);
    return path.resolve(cwdBase, ...segments);
  } catch {
    const tmpBase = path.join(os.tmpdir(), 'avalon-data');
    fs.mkdirSync(tmpBase, { recursive: true });
    return path.resolve(tmpBase, ...segments);
  }
}

export function resolveDbPath(): string {
  const raw = (process.env.AVALON_DB_PATH || '').trim();
  if (process.env.NODE_ENV === 'production') {
    if (isManagedCloudRunDeploy()) {
      if (!raw) {
        return resolveWritableCloudRunStoragePath('avalon.sqlite');
      }
      if (!path.isAbsolute(raw)) {
        throw new Error(
          'FATAL STORAGE CONFIGURATION: AVALON_DB_PATH must be an absolute path when NODE_ENV=production.'
        );
      }
      const resolved = path.resolve(raw);
      if ((process.env.AVALON_PERSISTENT_ROOT || '').trim()) {
        const root = getPersistentStorageRoot();
        if (!isPathWithinRoot(resolved, root, false)) {
          throw new Error(
            'FATAL STORAGE CONFIGURATION: AVALON_DB_PATH must reside inside the configured persistent storage root when NODE_ENV=production.'
          );
        }
      }
      return resolved;
    }
    if (!raw) {
      throw new Error(
        'FATAL STORAGE CONFIGURATION: AVALON_DB_PATH is required when NODE_ENV=production. Ephemeral fallback is disabled.'
      );
    }
    if (!path.isAbsolute(raw)) {
      throw new Error(
        'FATAL STORAGE CONFIGURATION: AVALON_DB_PATH must be an absolute path when NODE_ENV=production.'
      );
    }
    const resolved = path.resolve(raw);
    const root = getPersistentStorageRoot();
    if (!isPathWithinRoot(resolved, root, false)) {
      throw new Error(
        'FATAL STORAGE CONFIGURATION: AVALON_DB_PATH must reside inside the configured persistent storage root when NODE_ENV=production.'
      );
    }
    return resolved;
  }
  return raw ? path.resolve(raw) : DEFAULT_DB_PATH;
}

let dbInstance: DatabaseSync | null = null;
let inTransactionDepth = 0;

function ensureDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  const dbPath = resolveDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA wal_autocheckpoint = 200;');
  db.exec('PRAGMA cache_size = -8000;');
  runMigrations(db);
  seedIfEmpty(db);
  dbInstance = db;
  return db;
}

export function pingDatabase(): boolean {
  const db = ensureDb();
  const row = db.prepare('SELECT 1 AS ok').get() as { ok?: number } | undefined;
  return row?.ok === 1;
}

export function closeDb(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // Ignore close errors
    }
    dbInstance = null;
    inTransactionDepth = 0;
  }
}

export function withDbTransaction<T>(fn: () => T): T {
  const db = ensureDb();
  if (inTransactionDepth > 0) {
    return fn();
  }
  db.exec('BEGIN IMMEDIATE;');
  inTransactionDepth += 1;
  try {
    const result = fn();
    db.exec('COMMIT;');
    inTransactionDepth -= 1;
    return result;
  } catch (err) {
    inTransactionDepth -= 1;
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  }
}

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
    name: string;
  }>;
  return cols.some((c) => c.name === column);
}

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const applied001 = db
    .prepare(`SELECT version FROM schema_migrations WHERE version = ?`)
    .get('001_initial_money_and_business') as { version?: string } | undefined;

  if (!applied001) {
    db.exec(`
      -- MODULE 1: MONEY SERVICES TABLES
      CREATE TABLE IF NOT EXISTS money_branches (
        id TEXT PRIMARY KEY,
        code TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS money_transactions (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT UNIQUE NOT NULL,
        reference TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS money_float_adjustments (
        id TEXT PRIMARY KEY,
        branch_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS money_reconciliations (
        id TEXT PRIMARY KEY,
        branch_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS money_audit_logs (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        action TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      -- MODULE 2: BUSINESS MANAGEMENT TABLES
      CREATE TABLE IF NOT EXISTS biz_businesses (
        id TEXT PRIMARY KEY,
        code TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        industry TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS biz_branches (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        UNIQUE(business_id, code)
      );

      CREATE TABLE IF NOT EXISTS app_users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        role TEXT NOT NULL,
        business_id TEXT,
        salt TEXT NOT NULL,
        code_hash TEXT NOT NULL,
        profile_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS biz_categories (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        name TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS biz_products (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        category_id TEXT NOT NULL,
        sku TEXT NOT NULL,
        barcode TEXT NOT NULL,
        name TEXT NOT NULL,
        archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        UNIQUE(business_id, sku)
      );

      CREATE TABLE IF NOT EXISTS biz_inventory (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        variant_id TEXT,
        quantity_on_hand REAL NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS biz_stock_movements (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        type TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS biz_stock_transfers (
        id TEXT PRIMARY KEY,
        transfer_number TEXT UNIQUE NOT NULL,
        business_id TEXT NOT NULL,
        from_branch_id TEXT NOT NULL,
        to_branch_id TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS biz_stock_counts (
        id TEXT PRIMARY KEY,
        count_number TEXT UNIQUE NOT NULL,
        business_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS biz_suppliers (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS biz_purchase_orders (
        id TEXT PRIMARY KEY,
        po_number TEXT UNIQUE NOT NULL,
        business_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        supplier_id TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS biz_supplier_payments (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        supplier_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS biz_customers (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS biz_credit_repayments (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        customer_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS biz_shifts (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        status TEXT NOT NULL,
        opened_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS biz_attendance (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        clock_in_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS biz_expenses (
        id TEXT PRIMARY KEY,
        business_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        expense_date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS biz_sales (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT UNIQUE NOT NULL,
        receipt_number TEXT NOT NULL,
        business_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        shift_id TEXT,
        cashier_user_id TEXT NOT NULL,
        customer_id TEXT,
        status TEXT NOT NULL,
        total_tzs REAL NOT NULL,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS biz_audit_logs (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        business_id TEXT NOT NULL,
        branch_id TEXT NOT NULL,
        action TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
    `);

    db.prepare(
      `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
    ).run('001_initial_money_and_business', new Date().toISOString());
  }

  const applied002 = db
    .prepare(`SELECT version FROM schema_migrations WHERE version = ?`)
    .get('002_phase1_integrity_auth_backups') as { version?: string } | undefined;

  if (!applied002) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      // Additive user security columns preserving all existing user rows
      if (!hasColumn(db, 'app_users', 'is_demo_account')) {
        db.exec(
          `ALTER TABLE app_users ADD COLUMN is_demo_account INTEGER NOT NULL DEFAULT 0;`
        );
      }
      if (!hasColumn(db, 'app_users', 'tokens_valid_after')) {
        db.exec(
          `ALTER TABLE app_users ADD COLUMN tokens_valid_after INTEGER NOT NULL DEFAULT 0;`
        );
      }
      if (!hasColumn(db, 'app_users', 'updated_at')) {
        db.exec(`ALTER TABLE app_users ADD COLUMN updated_at TEXT;`);
      }

      // Mark initial seeded demo accounts cleanly without touching custom accounts
      const markDemoStmt = db.prepare(
        `UPDATE app_users SET is_demo_account = 1 WHERE id = ?`
      );
      for (const demoId of SEEDED_DEMO_USER_IDS) {
        markDemoStmt.run(demoId);
      }

      // Security tables (rate limiting, lockout, token revocation, MFA readiness)
      db.exec(`
        CREATE TABLE IF NOT EXISTS auth_login_attempts (
          attempt_key TEXT PRIMARY KEY,
          failed_count INTEGER NOT NULL DEFAULT 0,
          first_failed_at INTEGER NOT NULL,
          last_attempt_at INTEGER NOT NULL,
          locked_until INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS auth_revoked_tokens (
          jti TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          revoked_at TEXT NOT NULL,
          reason TEXT NOT NULL,
          FOREIGN KEY(user_id) REFERENCES app_users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS auth_user_mfa (
          user_id TEXT PRIMARY KEY,
          mfa_enabled INTEGER NOT NULL DEFAULT 0,
          totp_secret_enc TEXT,
          recovery_codes_hash_json TEXT,
          verified_at TEXT,
          updated_at TEXT NOT NULL,
          FOREIGN KEY(user_id) REFERENCES app_users(id) ON DELETE CASCADE
        );

        -- Archive tables so historical audit & stock records are never silently truncated
        CREATE TABLE IF NOT EXISTS money_audit_logs_archive (
          id TEXT PRIMARY KEY,
          timestamp TEXT NOT NULL,
          branch_id TEXT NOT NULL,
          action TEXT NOT NULL,
          archived_at TEXT NOT NULL,
          payload_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS biz_audit_logs_archive (
          id TEXT PRIMARY KEY,
          timestamp TEXT NOT NULL,
          business_id TEXT NOT NULL,
          branch_id TEXT NOT NULL,
          action TEXT NOT NULL,
          archived_at TEXT NOT NULL,
          payload_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS biz_stock_movements_archive (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          branch_id TEXT NOT NULL,
          product_id TEXT NOT NULL,
          type TEXT NOT NULL,
          created_at TEXT NOT NULL,
          archived_at TEXT NOT NULL,
          payload_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS backup_history (
          id TEXT PRIMARY KEY,
          created_at TEXT NOT NULL,
          backup_type TEXT NOT NULL,
          encrypted INTEGER NOT NULL DEFAULT 0,
          checksum_sha256 TEXT NOT NULL,
          file_name TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          off_site_target TEXT,
          status TEXT NOT NULL,
          verified_at TEXT
        );

        -- Operational & integrity indexes
        CREATE INDEX IF NOT EXISTS idx_money_tx_branch_created
          ON money_transactions(branch_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_money_tx_ref_provider
          ON money_transactions(reference, provider);
        CREATE INDEX IF NOT EXISTS idx_money_audit_ts
          ON money_audit_logs(timestamp DESC);
        CREATE INDEX IF NOT EXISTS idx_money_audit_branch
          ON money_audit_logs(branch_id);

        CREATE INDEX IF NOT EXISTS idx_biz_branches_biz
          ON biz_branches(business_id);
        CREATE INDEX IF NOT EXISTS idx_biz_products_biz_arch
          ON biz_products(business_id, archived);
        CREATE INDEX IF NOT EXISTS idx_biz_inv_lookup
          ON biz_inventory(business_id, branch_id, product_id);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_biz_inv_unique_slot
          ON biz_inventory(branch_id, product_id, COALESCE(variant_id, ''));
        CREATE INDEX IF NOT EXISTS idx_biz_movements_lookup
          ON biz_stock_movements(business_id, branch_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_biz_sales_lookup
          ON biz_sales(business_id, branch_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_biz_audit_lookup
          ON biz_audit_logs(business_id, timestamp DESC);
        CREATE INDEX IF NOT EXISTS idx_auth_revoked_exp
          ON auth_revoked_tokens(expires_at);
        CREATE INDEX IF NOT EXISTS idx_auth_revoked_user
          ON auth_revoked_tokens(user_id);
      `);

      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('002_phase1_integrity_auth_backups', new Date().toISOString());

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied003 = db
    .prepare(`SELECT version FROM schema_migrations WHERE version = ?`)
    .get('003_pos_terminals_and_category_permissions') as { version?: string } | undefined;

  if (!applied003) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS biz_terminals (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          branch_id TEXT NOT NULL,
          code TEXT NOT NULL,
          name TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'ACTIVE',
          assigned_cashier_user_id TEXT,
          current_shift_id TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          UNIQUE(business_id, code)
        );
        CREATE INDEX IF NOT EXISTS idx_biz_terminals_branch ON biz_terminals(branch_id);
        CREATE INDEX IF NOT EXISTS idx_biz_terminals_business ON biz_terminals(business_id);
      `);

      const branches = parseRows<BusinessBranch>(
        db,
        `SELECT payload_json FROM biz_branches ORDER BY created_at ASC`
      );

      const existingTerminals = parseRows<PosTerminal>(
        db,
        `SELECT payload_json FROM biz_terminals`
      );

      const branchHasTerminal = new Set(existingTerminals.map((t) => t.branchId));

      const insertTerminalStmt = db.prepare(`
        INSERT INTO biz_terminals (id, business_id, branch_id, code, name, status, assigned_cashier_user_id, current_shift_id, created_at, updated_at, payload_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const nowIso = new Date().toISOString();
      const seededMap = new Map<string, PosTerminal>();
      if (INITIAL_BUSINESS_STATE.terminals) {
        for (const t of INITIAL_BUSINESS_STATE.terminals) {
          seededMap.set(t.branchId, t);
        }
      }

      for (const br of branches) {
        if (!branchHasTerminal.has(br.id)) {
          const seeded = seededMap.get(br.id);
          const terminal: PosTerminal = seeded || {
            id: `trm-${br.id}-01`,
            businessId: br.businessId,
            branchId: br.id,
            name: `${br.name} Register 1`,
            code: `TRM-${br.code.replace(/[^A-Za-z0-9]/g, '')}-01`.toUpperCase(),
            status: 'ACTIVE',
            assignedCashierUserId: null,
            assignedCashierName: null,
            currentShiftId: null,
            createdAt: br.createdAt || nowIso,
            updatedAt: br.createdAt || nowIso,
          };

          insertTerminalStmt.run(
            terminal.id,
            terminal.businessId,
            terminal.branchId,
            terminal.code,
            terminal.name,
            terminal.status,
            terminal.assignedCashierUserId || null,
            terminal.currentShiftId || null,
            terminal.createdAt,
            terminal.updatedAt,
            JSON.stringify(terminal)
          );
          branchHasTerminal.add(br.id);
        }
      }

      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('003_pos_terminals_and_category_permissions', nowIso);

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied004 = db
    .prepare(`SELECT version FROM schema_migrations WHERE version = ?`)
    .get('004_device_sessions_and_staff_lifecycle') as { version?: string } | undefined;

  if (!applied004) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();

      if (!hasColumn(db, 'app_users', 'active')) {
        db.exec(`ALTER TABLE app_users ADD COLUMN active INTEGER NOT NULL DEFAULT 1;`);
      }
      if (!hasColumn(db, 'app_users', 'created_by')) {
        db.exec(`ALTER TABLE app_users ADD COLUMN created_by TEXT;`);
      }
      if (!hasColumn(db, 'app_users', 'created_at')) {
        db.exec(`ALTER TABLE app_users ADD COLUMN created_at TEXT;`);
      }

      // Backfill active status and created_at cleanly without altering existing passwords/profiles
      const existingUsers = db
        .prepare(`SELECT id, profile_json, updated_at, created_at FROM app_users`)
        .all() as Array<{
        id: string;
        profile_json: string;
        updated_at: string | null;
        created_at: string | null;
      }>;
      const syncUserStmt = db.prepare(
        `UPDATE app_users SET active = ?, created_at = ? WHERE id = ?`
      );
      for (const u of existingUsers) {
        let isActive = 1;
        try {
          const parsed = JSON.parse(u.profile_json) as { active?: boolean };
          if (parsed.active === false) isActive = 0;
        } catch {
          isActive = 1;
        }
        syncUserStmt.run(isActive, u.created_at || u.updated_at || nowIso, u.id);
      }

      db.exec(`
        CREATE TABLE IF NOT EXISTS auth_sessions (
          sid TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          device_id TEXT NOT NULL,
          device_label TEXT NOT NULL,
          ip_address TEXT NOT NULL,
          created_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          revoked_at TEXT,
          revoked_reason TEXT,
          FOREIGN KEY(user_id) REFERENCES app_users(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_auth_sessions_user_active
          ON auth_sessions(user_id, revoked_at, expires_at);
        CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires
          ON auth_sessions(expires_at);
      `);

      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('004_device_sessions_and_staff_lifecycle', nowIso);

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied005 = db
    .prepare(`SELECT version FROM schema_migrations WHERE version = ?`)
    .get('005_user_requested_fresh_start_20261216') as { version?: string } | undefined;

  if (!applied005) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      const nonDemoOwnerRow = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM app_users WHERE role = 'OWNER' AND is_demo_account = 0`
        )
        .get() as { cnt?: number } | undefined;

      if ((nonDemoOwnerRow?.cnt || 0) > 0) {
        executeFreshStartOnDb(db, null, 'FULL_RESET');
      }

      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('005_user_requested_fresh_start_20261216', nowIso);

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied006 = db
    .prepare(`SELECT version FROM schema_migrations WHERE version = ?`)
    .get('006_persist_demo_purged_state') as { version?: string } | undefined;

  if (!applied006) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      const totalUsers = (
        db.prepare(`SELECT COUNT(*) AS cnt FROM app_users`).get() as { cnt?: number } | undefined
      )?.cnt || 0;
      const nonDemoOwners = (
        db
          .prepare(`SELECT COUNT(*) AS cnt FROM app_users WHERE role = 'OWNER' AND is_demo_account = 0`)
          .get() as { cnt?: number } | undefined
      )?.cnt || 0;
      const demoUsersRemaining = (
        db
          .prepare(`SELECT COUNT(*) AS cnt FROM app_users WHERE is_demo_account = 1`)
          .get() as { cnt?: number } | undefined
      )?.cnt || 0;

      if (totalUsers > 0) {
        db.prepare(
          `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('initialSeedDone', 'true')`
        ).run();
      }
      if (nonDemoOwners > 0 && demoUsersRemaining === 0) {
        db.prepare(
          `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('demoPurged', 'true')`
        ).run();
      }

      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('006_persist_demo_purged_state', nowIso);

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied007 = db
    .prepare(`SELECT version FROM schema_migrations WHERE version = ?`)
    .get('007_hotspot_and_messaging_outbox') as { version?: string } | undefined;

  if (!applied007) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();

      db.exec(`
        CREATE TABLE IF NOT EXISTS hotspot_routers (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          router_type TEXT NOT NULL,
          ssid TEXT NOT NULL,
          branch_id TEXT,
          ip_or_host TEXT NOT NULL DEFAULT '',
          control_url TEXT NOT NULL DEFAULT '',
          token_hash TEXT,
          active INTEGER NOT NULL DEFAULT 1,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS hotspot_plans (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          duration_minutes INTEGER NOT NULL,
          price_tzs INTEGER NOT NULL,
          speed_limit_mbps INTEGER NOT NULL DEFAULT 2,
          data_cap_mb INTEGER NOT NULL DEFAULT 0,
          active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS hotspot_sessions (
          id TEXT PRIMARY KEY,
          voucher_code TEXT UNIQUE NOT NULL,
          customer_name TEXT NOT NULL DEFAULT '',
          customer_phone TEXT NOT NULL DEFAULT '',
          customer_mac TEXT NOT NULL DEFAULT '',
          customer_ip TEXT NOT NULL DEFAULT '',
          router_id TEXT,
          router_name TEXT,
          plan_id TEXT NOT NULL,
          plan_name TEXT NOT NULL,
          duration_minutes INTEGER NOT NULL,
          amount_tzs INTEGER NOT NULL,
          payment_method TEXT NOT NULL,
          status TEXT NOT NULL,
          started_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          expired_at TEXT,
          revoked_reason TEXT,
          created_by_user_id TEXT NOT NULL,
          created_by_name TEXT NOT NULL,
          branch_id TEXT,
          router_disconnect_synced INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_hotspot_sessions_status_exp
          ON hotspot_sessions(status, expires_at);

        CREATE TABLE IF NOT EXISTS hotspot_voucher_applications (
          id TEXT PRIMARY KEY,
          application_code TEXT UNIQUE NOT NULL,
          customer_name TEXT NOT NULL,
          customer_phone TEXT NOT NULL,
          device_type TEXT NOT NULL DEFAULT '',
          device_mac TEXT NOT NULL DEFAULT '',
          plan_id TEXT NOT NULL,
          plan_name TEXT NOT NULL,
          plan_price_tzs INTEGER NOT NULL,
          plan_duration_minutes INTEGER NOT NULL,
          payment_preference TEXT NOT NULL DEFAULT 'CASH_COUNTER',
          status TEXT NOT NULL DEFAULT 'PENDING',
          router_id TEXT,
          router_name TEXT,
          branch_id TEXT,
          voucher_code_issued TEXT,
          issued_session_id TEXT,
          processed_by_user_id TEXT,
          processed_by_name TEXT,
          created_at TEXT NOT NULL,
          processed_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_hotspot_apps_status_created
          ON hotspot_voucher_applications(status, created_at);
        CREATE INDEX IF NOT EXISTS idx_hotspot_apps_code
          ON hotspot_voucher_applications(application_code);

        CREATE TABLE IF NOT EXISTS hotspot_security_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          anti_fraud_enabled INTEGER NOT NULL DEFAULT 1,
          block_free_without_owner INTEGER NOT NULL DEFAULT 1,
          auto_lock_suspicious_voucher_issue INTEGER NOT NULL DEFAULT 1,
          alert_owner_whatsapp_sms INTEGER NOT NULL DEFAULT 1,
          emergency_lockdown INTEGER NOT NULL DEFAULT 0,
          max_vouchers_per_staff_15m INTEGER NOT NULL DEFAULT 12,
          max_revokes_per_staff_1h INTEGER NOT NULL DEFAULT 3,
          max_failed_voucher_attempts_15m INTEGER NOT NULL DEFAULT 5,
          max_pending_apps_per_customer_1h INTEGER NOT NULL DEFAULT 3,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS hotspot_security_alerts (
          id TEXT PRIMARY KEY,
          alert_type TEXT NOT NULL,
          severity TEXT NOT NULL,
          blocked INTEGER NOT NULL DEFAULT 0,
          summary TEXT NOT NULL,
          actor_user_id TEXT,
          actor_name TEXT,
          branch_id TEXT,
          target_mac TEXT,
          target_phone TEXT,
          client_ip TEXT,
          voucher_code TEXT,
          resolved INTEGER NOT NULL DEFAULT 0,
          resolved_by TEXT,
          resolved_at TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_hotspot_sec_alerts_res_created
          ON hotspot_security_alerts(resolved, created_at DESC);

        CREATE TABLE IF NOT EXISTS message_outbox (
          id TEXT PRIMARY KEY,
          channel TEXT NOT NULL,
          recipient TEXT NOT NULL,
          subject TEXT NOT NULL DEFAULT '',
          body TEXT NOT NULL,
          sender_phone TEXT NOT NULL DEFAULT '',
          sender_email TEXT NOT NULL DEFAULT '',
          related_entity_type TEXT NOT NULL DEFAULT '',
          related_entity_id TEXT NOT NULL DEFAULT '',
          message_kind TEXT NOT NULL DEFAULT 'GENERAL',
          status TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          next_retry_at TEXT,
          created_at TEXT NOT NULL,
          sent_at TEXT,
          branch_id TEXT,
          created_by_user_id TEXT,
          created_by_name TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_message_outbox_status_created
          ON message_outbox(status, created_at);
        CREATE INDEX IF NOT EXISTS idx_message_outbox_channel_status
          ON message_outbox(channel, status);

        CREATE TABLE IF NOT EXISTS messaging_settings (
          id TEXT PRIMARY KEY,
          system_email TEXT NOT NULL,
          business_phone TEXT NOT NULL,
          business_whatsapp TEXT NOT NULL,
          auto_thank_you_enabled INTEGER NOT NULL DEFAULT 1,
          thank_you_template TEXT NOT NULL,
          sms_gateway_mode TEXT NOT NULL DEFAULT 'ANDROID_SIM_BRIDGE',
          device_bridge_token_hash TEXT,
          updated_at TEXT NOT NULL
        );
      `);

      const planCount = (
        db.prepare(`SELECT COUNT(*) AS cnt FROM hotspot_plans`).get() as { cnt?: number } | undefined
      )?.cnt || 0;
      if (planCount === 0) {
        const insertPlan = db.prepare(`
          INSERT INTO hotspot_plans (id, name, duration_minutes, price_tzs, speed_limit_mbps, data_cap_mb, active, created_at)
          VALUES (?, ?, ?, ?, ?, ?, 1, ?)
        `);
        insertPlan.run('hplan-2h-500', 'Masaa 2 (Basic)', 120, 500, 3, 0, nowIso);
        insertPlan.run('hplan-6h-1000', 'Masaa 6 (Half Day)', 360, 1000, 4, 0, nowIso);
        insertPlan.run('hplan-24h-2000', 'Masaa 24 (Siku Nzima)', 1440, 2000, 5, 0, nowIso);
        insertPlan.run('hplan-7d-10000', 'Wiki 1 (Unlimited)', 10080, 10000, 6, 0, nowIso);
      }

      const msgSettingsCount = (
        db.prepare(`SELECT COUNT(*) AS cnt FROM messaging_settings`).get() as { cnt?: number } | undefined
      )?.cnt || 0;
      if (msgSettingsCount === 0) {
        db.prepare(`
          INSERT INTO messaging_settings (
            id, system_email, business_phone, business_whatsapp,
            auto_thank_you_enabled, thank_you_template, sms_gateway_mode,
            device_bridge_token_hash, updated_at
          ) VALUES (?, ?, ?, ?, 1, ?, 'ANDROID_SIM_BRIDGE', NULL, ?)
        `).run(
          'default',
          'avalonpossystem@gmail.com',
          '0613601119',
          '0613601119',
          'Asante sana {customer} kwa kufanya biashara na AVALON! Risiti {ref} ya {amount} imekamilika. Kwa huduma au maulizo wasiliana nasi 0613601119.',
          nowIso
        );
      }

      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('007_hotspot_and_messaging_outbox', nowIso);

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied008 = db
    .prepare(`SELECT version FROM schema_migrations WHERE version = ?`)
    .get('008_device_presence_and_alarms');
  if (!applied008) {
    const nowIso = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS device_presence (
          sid TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          lat REAL,
          lng REAL,
          accuracy_m REAL,
          location_label TEXT,
          location_source TEXT NOT NULL DEFAULT 'NONE',
          location_updated_at TEXT,
          app_route TEXT,
          heartbeat_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_device_presence_user
          ON device_presence(user_id);

        CREATE TABLE IF NOT EXISTS device_alarms (
          id TEXT PRIMARY KEY,
          target_user_id TEXT NOT NULL,
          target_sid TEXT,
          sender_user_id TEXT NOT NULL,
          sender_name TEXT NOT NULL,
          message TEXT NOT NULL,
          status TEXT NOT NULL,
          created_at TEXT NOT NULL,
          acked_at TEXT,
          acked_sid TEXT,
          acked_device_label TEXT,
          expires_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_device_alarms_target_status
          ON device_alarms(target_user_id, status, expires_at);
        CREATE INDEX IF NOT EXISTS idx_device_alarms_created
          ON device_alarms(created_at DESC);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('008_device_presence_and_alarms', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied009 = db
    .prepare(`SELECT version FROM schema_migrations WHERE version = ?`)
    .get('009_gps_gis_and_router_locations');
  if (!applied009) {
    const nowIso = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS gps_anchors (
          id TEXT PRIMARY KEY,
          entity_type TEXT NOT NULL,
          entity_id TEXT,
          name TEXT NOT NULL,
          lat REAL NOT NULL,
          lng REAL NOT NULL,
          geofence_radius_m INTEGER NOT NULL DEFAULT 100,
          coverage_radius_m INTEGER,
          notes TEXT,
          updated_by TEXT,
          updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_gps_anchors_entity
          ON gps_anchors(entity_type, entity_id)
          WHERE entity_id IS NOT NULL;

        CREATE TABLE IF NOT EXISTS gps_waypoints (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id TEXT NOT NULL,
          sid TEXT NOT NULL,
          lat REAL NOT NULL,
          lng REAL NOT NULL,
          accuracy_m REAL,
          speed_mps REAL,
          heading_deg REAL,
          source TEXT NOT NULL DEFAULT 'GPS',
          recorded_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_gps_waypoints_user_time
          ON gps_waypoints(user_id, recorded_at DESC);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('009_gps_gis_and_router_locations', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied010 = db
    .prepare(`SELECT version FROM schema_migrations WHERE version = ?`)
    .get('010_contacts_directory');
  if (!applied010) {
    const nowIso = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS app_contacts (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          phone TEXT,
          email TEXT,
          source TEXT NOT NULL DEFAULT 'MANUAL',
          notes TEXT,
          dedupe_key TEXT UNIQUE,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_app_contacts_name
          ON app_contacts(name COLLATE NOCASE);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('010_contacts_directory', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied011 = db
    .prepare(`SELECT version FROM schema_migrations WHERE version = ?`)
    .get('011_hotspot_voucher_applications');
  if (!applied011) {
    const nowIso = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS hotspot_voucher_applications (
          id TEXT PRIMARY KEY,
          application_code TEXT UNIQUE NOT NULL,
          customer_name TEXT NOT NULL,
          customer_phone TEXT NOT NULL,
          device_type TEXT NOT NULL DEFAULT '',
          device_mac TEXT NOT NULL DEFAULT '',
          plan_id TEXT NOT NULL,
          plan_name TEXT NOT NULL,
          plan_price_tzs INTEGER NOT NULL,
          plan_duration_minutes INTEGER NOT NULL,
          payment_preference TEXT NOT NULL DEFAULT 'CASH_COUNTER',
          status TEXT NOT NULL DEFAULT 'PENDING',
          router_id TEXT,
          router_name TEXT,
          branch_id TEXT,
          voucher_code_issued TEXT,
          issued_session_id TEXT,
          processed_by_user_id TEXT,
          processed_by_name TEXT,
          created_at TEXT NOT NULL,
          processed_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_hotspot_apps_status_created
          ON hotspot_voucher_applications(status, created_at);
        CREATE INDEX IF NOT EXISTS idx_hotspot_apps_code
          ON hotspot_voucher_applications(application_code);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('011_hotspot_voucher_applications', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied012 = db
    .prepare(`SELECT version FROM schema_migrations WHERE version = ?`)
    .get('012_clean_halotel_demo_router');
  if (!applied012) {
    const nowIso = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare(
        `DELETE FROM hotspot_routers WHERE id = 'rtr-halotel-01' AND name = 'Halotel 4G Wi-Fi Router 01'`
      ).run();
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('012_clean_halotel_demo_router', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied013 = db
    .prepare(`SELECT version FROM schema_migrations WHERE version = ?`)
    .get('013_community_chat_and_spin_lottery');
  if (!applied013) {
    const nowIso = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS community_posts (
          id TEXT PRIMARY KEY,
          author_name TEXT NOT NULL,
          visitor_id TEXT NOT NULL,
          message TEXT NOT NULL,
          likes_count INTEGER NOT NULL DEFAULT 0,
          dislikes_count INTEGER NOT NULL DEFAULT 0,
          pinned INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_community_posts_created
          ON community_posts(pinned DESC, created_at DESC);

        CREATE TABLE IF NOT EXISTS community_comments (
          id TEXT PRIMARY KEY,
          post_id TEXT NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE,
          author_name TEXT NOT NULL,
          visitor_id TEXT NOT NULL,
          message TEXT NOT NULL,
          likes_count INTEGER NOT NULL DEFAULT 0,
          dislikes_count INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_community_comments_post_created
          ON community_comments(post_id, created_at ASC);

        CREATE TABLE IF NOT EXISTS community_reactions (
          target_type TEXT NOT NULL,
          target_id TEXT NOT NULL,
          visitor_id TEXT NOT NULL,
          reaction TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (target_type, target_id, visitor_id)
        );
        CREATE INDEX IF NOT EXISTS idx_community_reactions_target
          ON community_reactions(target_type, target_id);

        CREATE TABLE IF NOT EXISTS spin_applications (
          id TEXT PRIMARY KEY,
          request_code TEXT UNIQUE NOT NULL,
          customer_name TEXT NOT NULL,
          customer_phone TEXT NOT NULL,
          token_amount_tzs INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'PENDING',
          group_id TEXT,
          group_number INTEGER,
          group_label TEXT,
          processed_by_user_id TEXT,
          processed_by_name TEXT,
          created_at TEXT NOT NULL,
          processed_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_spin_apps_status_created
          ON spin_applications(status, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_spin_apps_phone
          ON spin_applications(customer_phone);

        CREATE TABLE IF NOT EXISTS spin_groups (
          id TEXT PRIMARY KEY,
          group_number INTEGER UNIQUE NOT NULL,
          group_label TEXT NOT NULL,
          token_amount_tzs INTEGER NOT NULL,
          max_players INTEGER NOT NULL DEFAULT 5,
          status TEXT NOT NULL DEFAULT 'OPEN',
          total_pool_tzs INTEGER NOT NULL,
          commission_tzs INTEGER NOT NULL,
          payout_tzs INTEGER NOT NULL,
          winner_slot_index INTEGER,
          winner_entry_id TEXT,
          winner_name TEXT,
          winner_phone TEXT,
          payout_paid INTEGER NOT NULL DEFAULT 0,
          payout_paid_at TEXT,
          spin_duration_ms INTEGER NOT NULL DEFAULT 40000,
          spin_started_at TEXT,
          spin_ends_at TEXT,
          created_by_user_id TEXT,
          created_at TEXT NOT NULL,
          completed_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_spin_groups_status_num
          ON spin_groups(status, token_amount_tzs, group_number ASC);

        CREATE TABLE IF NOT EXISTS spin_group_entries (
          id TEXT PRIMARY KEY,
          group_id TEXT NOT NULL REFERENCES spin_groups(id) ON DELETE CASCADE,
          slot_index INTEGER NOT NULL,
          application_id TEXT UNIQUE NOT NULL,
          customer_name TEXT NOT NULL,
          customer_phone TEXT NOT NULL,
          token_amount_tzs INTEGER NOT NULL,
          added_by_user_id TEXT,
          added_by_name TEXT,
          added_at TEXT NOT NULL,
          UNIQUE (group_id, slot_index)
        );
        CREATE INDEX IF NOT EXISTS idx_spin_entries_group_slot
          ON spin_group_entries(group_id, slot_index ASC);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('013_community_chat_and_spin_lottery', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied014 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('014_spin_settings_loyalty_animals_autopay_fb');
  if (!applied014) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      if (!hasColumn(db, 'spin_groups', 'commission_percent')) {
        db.exec(`
          ALTER TABLE spin_groups ADD COLUMN commission_percent INTEGER NOT NULL DEFAULT 15;
          UPDATE spin_groups
          SET commission_percent = ROUND(commission_tzs * 100.0 / total_pool_tzs)
          WHERE total_pool_tzs > 0;
        `);
      }
      if (!hasColumn(db, 'spin_applications', 'payment_method')) {
        db.exec(`ALTER TABLE spin_applications ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'COUNTER';`);
      }
      if (!hasColumn(db, 'spin_applications', 'payment_ref')) {
        db.exec(`ALTER TABLE spin_applications ADD COLUMN payment_ref TEXT;`);
      }
      if (!hasColumn(db, 'spin_applications', 'used_free_token')) {
        db.exec(`ALTER TABLE spin_applications ADD COLUMN used_free_token INTEGER NOT NULL DEFAULT 0;`);
      }

      db.exec(`
        CREATE TABLE IF NOT EXISTS spin_settings (
          id TEXT PRIMARY KEY,
          commission_percent INTEGER NOT NULL DEFAULT 15,
          animal_commission_percent INTEGER NOT NULL DEFAULT 20,
          cooldown_rounds INTEGER NOT NULL DEFAULT 1,
          loyalty_threshold_plays INTEGER NOT NULL DEFAULT 5,
          lipa_namba_number TEXT NOT NULL DEFAULT '0613601119',
          lipa_namba_name TEXT NOT NULL DEFAULT 'AVALON TECH TANZANIA',
          auto_approve_sms INTEGER NOT NULL DEFAULT 1,
          fb_auto_post_enabled INTEGER NOT NULL DEFAULT 0,
          fb_page_id TEXT NOT NULL DEFAULT '',
          fb_page_token TEXT,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS spin_player_loyalty (
          customer_phone_norm TEXT PRIMARY KEY,
          customer_name TEXT NOT NULL,
          customer_phone TEXT NOT NULL,
          total_plays INTEGER NOT NULL DEFAULT 0,
          total_wins INTEGER NOT NULL DEFAULT 0,
          loyalty_points INTEGER NOT NULL DEFAULT 0,
          free_tokens_available INTEGER NOT NULL DEFAULT 0,
          last_won_group_number INTEGER,
          last_won_tier_tzs INTEGER,
          last_played_at TEXT,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS animal_spin_rounds (
          id TEXT PRIMARY KEY,
          round_number INTEGER UNIQUE NOT NULL,
          round_label TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'OPEN',
          total_pool_tzs INTEGER NOT NULL DEFAULT 0,
          commission_percent INTEGER NOT NULL DEFAULT 20,
          commission_tzs INTEGER NOT NULL DEFAULT 0,
          distributable_pool_tzs INTEGER NOT NULL DEFAULT 0,
          winning_animal_index INTEGER,
          winning_animal_code TEXT,
          winning_animal_name TEXT,
          spin_duration_ms INTEGER NOT NULL DEFAULT 40000,
          spin_started_at TEXT,
          spin_ends_at TEXT,
          created_by_user_id TEXT,
          created_at TEXT NOT NULL,
          completed_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_animal_rounds_status
          ON animal_spin_rounds(status, round_number DESC);

        CREATE TABLE IF NOT EXISTS animal_spin_bets (
          id TEXT PRIMARY KEY,
          round_id TEXT NOT NULL REFERENCES animal_spin_rounds(id) ON DELETE CASCADE,
          bet_code TEXT UNIQUE NOT NULL,
          customer_name TEXT NOT NULL,
          customer_phone TEXT NOT NULL,
          customer_phone_norm TEXT NOT NULL,
          animal_index INTEGER NOT NULL,
          animal_code TEXT NOT NULL,
          animal_name TEXT NOT NULL,
          amount_tzs INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'PENDING_PAYMENT',
          payout_tzs INTEGER NOT NULL DEFAULT 0,
          is_winner INTEGER NOT NULL DEFAULT 0,
          payout_paid INTEGER NOT NULL DEFAULT 0,
          payout_paid_at TEXT,
          payment_method TEXT NOT NULL DEFAULT 'COUNTER',
          payment_ref TEXT,
          processed_by_user_id TEXT,
          processed_by_name TEXT,
          created_at TEXT NOT NULL,
          confirmed_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_animal_bets_round_status
          ON animal_spin_bets(round_id, status, created_at ASC);
        CREATE INDEX IF NOT EXISTS idx_animal_bets_phone
          ON animal_spin_bets(customer_phone_norm, status);

        CREATE TABLE IF NOT EXISTS spin_payment_events (
          id TEXT PRIMARY KEY,
          source TEXT NOT NULL,
          provider TEXT NOT NULL,
          tx_ref TEXT NOT NULL,
          sender_phone TEXT NOT NULL,
          sender_phone_norm TEXT NOT NULL,
          amount_tzs INTEGER NOT NULL,
          raw_text TEXT NOT NULL,
          matched_entity_type TEXT,
          matched_entity_id TEXT,
          status TEXT NOT NULL,
          created_at TEXT NOT NULL,
          UNIQUE (provider, tx_ref)
        );
        CREATE INDEX IF NOT EXISTS idx_spin_payment_events_created
          ON spin_payment_events(created_at DESC);

        CREATE TABLE IF NOT EXISTS facebook_post_logs (
          id TEXT PRIMARY KEY,
          trigger_type TEXT NOT NULL,
          message TEXT NOT NULL,
          external_post_id TEXT,
          status TEXT NOT NULL,
          error_message TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_facebook_post_logs_created
          ON facebook_post_logs(created_at DESC);
      `);

      const existingSettingsCount = db
        .prepare(`SELECT COUNT(*) AS cnt FROM spin_settings`)
        .get() as { cnt?: number } | undefined;
      if (Number(existingSettingsCount?.cnt || 0) === 0) {
        db.prepare(
          `INSERT INTO spin_settings (
             id, commission_percent, animal_commission_percent, cooldown_rounds,
             loyalty_threshold_plays, lipa_namba_number, lipa_namba_name,
             auto_approve_sms, fb_auto_post_enabled, fb_page_id, fb_page_token, updated_at
           ) VALUES ('default', 15, 20, 1, 5, '0613601119', 'AVALON TECH TANZANIA', 1, 0, '', NULL, ?)`
        ).run(nowIso);
      }

      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('014_spin_settings_loyalty_animals_autopay_fb', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied015 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('015_promo_spin_tokens');
  if (!applied015) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      if (!hasColumn(db, 'spin_settings', 'promo_auto_issue_enabled')) {
        db.exec(`ALTER TABLE spin_settings ADD COLUMN promo_auto_issue_enabled INTEGER NOT NULL DEFAULT 1;`);
      }
      if (!hasColumn(db, 'spin_settings', 'promo_min_purchase_tzs')) {
        db.exec(`ALTER TABLE spin_settings ADD COLUMN promo_min_purchase_tzs INTEGER NOT NULL DEFAULT 200;`);
      }
      if (!hasColumn(db, 'spin_settings', 'promo_default_token_tzs')) {
        db.exec(`ALTER TABLE spin_settings ADD COLUMN promo_default_token_tzs INTEGER NOT NULL DEFAULT 500;`);
      }

      db.exec(`
        CREATE TABLE IF NOT EXISTS promo_spin_tokens (
          id TEXT PRIMARY KEY,
          promo_code TEXT UNIQUE NOT NULL,
          source_type TEXT NOT NULL,
          source_ref TEXT NOT NULL,
          customer_name TEXT NOT NULL,
          customer_phone TEXT NOT NULL,
          customer_phone_norm TEXT NOT NULL,
          purchase_amount_tzs INTEGER NOT NULL DEFAULT 0,
          token_amount_tzs INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'AVAILABLE',
          redeemed_application_id TEXT,
          redeemed_group_label TEXT,
          issued_by_name TEXT,
          created_at TEXT NOT NULL,
          redeemed_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_promo_spin_tokens_phone
          ON promo_spin_tokens(customer_phone_norm, status, created_at DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_promo_spin_tokens_source
          ON promo_spin_tokens(source_type, source_ref);
      `);

      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('015_promo_spin_tokens', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const hasSpinGroupCodes = db
    .prepare(`SELECT version FROM schema_migrations WHERE version = ?`)
    .get('016_spin_group_tier_codes') as { version?: string } | undefined;

  if (!hasSpinGroupCodes) {
    const nowIso = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE;');
    try {
      const groupCols = db
        .prepare(`PRAGMA table_info(spin_groups)`)
        .all() as Array<{ name: string }>;
      const colNames = new Set(groupCols.map((c) => c.name));
      if (!colNames.has('group_code')) {
        db.exec(`ALTER TABLE spin_groups ADD COLUMN group_code TEXT NOT NULL DEFAULT '';`);
      }
      if (!colNames.has('tier_sequence')) {
        db.exec(`ALTER TABLE spin_groups ADD COLUMN tier_sequence INTEGER NOT NULL DEFAULT 1;`);
      }

      // Backfill existing spin_groups with canonical tier codes (1A, 1B, 2A, 2B, 3A, 3B)
      const existingGroups = db
        .prepare(
          `SELECT id, group_number, group_label, token_amount_tzs
           FROM spin_groups
           ORDER BY token_amount_tzs ASC, group_number ASC`
        )
        .all() as Array<{
          id: string;
          group_number: number;
          group_label: string;
          token_amount_tzs: number;
        }>;
      const tierSeqCounter = new Map<number, number>();
      const updGroup = db.prepare(
        `UPDATE spin_groups SET group_code = ?, tier_sequence = ?, group_label = ? WHERE id = ?`
      );
      const updAppLabel = db.prepare(
        `UPDATE spin_applications SET group_label = ? WHERE group_id = ?`
      );
      const updPromoLabel = db.prepare(
        `UPDATE promo_spin_tokens SET redeemed_group_label = ? WHERE redeemed_group_label = ?`
      );

      for (const g of existingGroups) {
        const tierAmt = Number(g.token_amount_tzs);
        const nextSeq = (tierSeqCounter.get(tierAmt) || 0) + 1;
        tierSeqCounter.set(tierAmt, nextSeq);
        const code = getSpinGroupTierCode(tierAmt);
        const newLabel = formatSpinGroupLabel(code, nextSeq);
        updGroup.run(code, nextSeq, newLabel, g.id);
        updAppLabel.run(newLabel, g.id);
        if (g.group_label && g.group_label !== newLabel) {
          updPromoLabel.run(newLabel, g.group_label);
        }
      }

      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('016_spin_group_tier_codes', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied017 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('017_facebook_business_auto_promo');
  if (!applied017) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      if (!hasColumn(db, 'spin_settings', 'fb_biz_promo_enabled')) {
        db.exec(`
          ALTER TABLE spin_settings ADD COLUMN fb_biz_promo_enabled INTEGER NOT NULL DEFAULT 1;
          ALTER TABLE spin_settings ADD COLUMN fb_biz_promo_interval_days INTEGER NOT NULL DEFAULT 3;
          ALTER TABLE spin_settings ADD COLUMN fb_biz_promo_phone TEXT NOT NULL DEFAULT '0613601119';
          ALTER TABLE spin_settings ADD COLUMN fb_biz_promo_location TEXT NOT NULL DEFAULT 'AVALON Business Center';
          ALTER TABLE spin_settings ADD COLUMN fb_biz_last_promo_at TEXT;
          ALTER TABLE spin_settings ADD COLUMN fb_biz_promo_last_theme TEXT NOT NULL DEFAULT '';
          ALTER TABLE spin_settings ADD COLUMN fb_biz_promo_email TEXT NOT NULL DEFAULT 'avalonpossystem@gmail.com';
          ALTER TABLE spin_settings ADD COLUMN fb_biz_promo_public_url TEXT NOT NULL DEFAULT 'https://avalon-tz.duckdns.org/hub';
        `);
      }
      if (!hasColumn(db, 'spin_settings', 'fb_biz_promo_email')) {
        db.exec(`
          ALTER TABLE spin_settings ADD COLUMN fb_biz_promo_email TEXT NOT NULL DEFAULT 'avalonpossystem@gmail.com';
          ALTER TABLE spin_settings ADD COLUMN fb_biz_promo_public_url TEXT NOT NULL DEFAULT 'https://avalon-tz.duckdns.org/hub';
        `);
      }
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('017_facebook_business_auto_promo', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied018 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('018_customer_orders');
  if (!applied018) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      db.exec(`
        CREATE TABLE IF NOT EXISTS biz_customer_orders (
          id TEXT PRIMARY KEY,
          business_id TEXT,
          branch_id TEXT,
          customer_name TEXT NOT NULL,
          customer_phone TEXT NOT NULL,
          fulfillment_type TEXT NOT NULL,
          delivery_address TEXT,
          delivery_distance_km REAL DEFAULT 0,
          is_free_delivery INTEGER DEFAULT 0,
          delivery_fee_tzs REAL DEFAULT 0,
          items_json TEXT NOT NULL,
          total_amount_tzs REAL NOT NULL,
          status TEXT NOT NULL DEFAULT 'PENDING',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          payload_json TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_biz_customer_orders_branch ON biz_customer_orders(branch_id);
        CREATE INDEX IF NOT EXISTS idx_biz_customer_orders_status ON biz_customer_orders(status);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('018_customer_orders', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied019 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('019_customer_order_payment_tracking');
  if (!applied019) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      if (!hasColumn(db, 'biz_customer_orders', 'payment_status')) {
        db.exec(`
          ALTER TABLE biz_customer_orders ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'UNPAID';
          ALTER TABLE biz_customer_orders ADD COLUMN payment_provider TEXT;
          ALTER TABLE biz_customer_orders ADD COLUMN payment_ref TEXT;
          ALTER TABLE biz_customer_orders ADD COLUMN payment_received_line TEXT;
          ALTER TABLE biz_customer_orders ADD COLUMN paid_amount_tzs REAL DEFAULT 0;
          ALTER TABLE biz_customer_orders ADD COLUMN paid_at TEXT;
          ALTER TABLE biz_customer_orders ADD COLUMN payment_sms_raw TEXT;
        `);
      }
      db.exec(`
        CREATE TABLE IF NOT EXISTS order_payment_events (
          id TEXT PRIMARY KEY,
          source TEXT NOT NULL,
          provider TEXT NOT NULL,
          tx_ref TEXT NOT NULL,
          sender_phone TEXT,
          sender_name TEXT,
          received_line TEXT,
          amount_tzs REAL NOT NULL,
          raw_text TEXT NOT NULL,
          matched_order_id TEXT,
          status TEXT NOT NULL DEFAULT 'UNMATCHED',
          created_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_order_payment_events_provider_ref
          ON order_payment_events(provider, tx_ref);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('019_customer_order_payment_tracking', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied020 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('020_facebook_daily_cartoon_promo');
  if (!applied020) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      if (!hasColumn(db, 'spin_settings', 'fb_biz_promo_media_mode')) {
        db.exec(`
          ALTER TABLE spin_settings ADD COLUMN fb_biz_promo_media_mode TEXT NOT NULL DEFAULT 'ANIMATION';
        `);
      }
      // Switch default 3-day interval to 1 post per day for daily Facebook cartoons
      db.exec(`
        UPDATE spin_settings
        SET fb_biz_promo_interval_days = 1
        WHERE id = 'default' AND (fb_biz_promo_interval_days IS NULL OR fb_biz_promo_interval_days = 3);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('020_facebook_daily_cartoon_promo', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied021 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('021_customer_order_payment_method');
  if (!applied021) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      if (!hasColumn(db, 'biz_customer_orders', 'payment_method')) {
        db.exec(`
          ALTER TABLE biz_customer_orders ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'ONLINE';
        `);
      }
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('021_customer_order_payment_method', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied022 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('022_customer_order_tracking_72h');
  if (!applied022) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      if (!hasColumn(db, 'biz_customer_orders', 'tracking_code')) {
        db.exec(`
          ALTER TABLE biz_customer_orders ADD COLUMN tracking_code TEXT;
          ALTER TABLE biz_customer_orders ADD COLUMN accepted_at TEXT;
          ALTER TABLE biz_customer_orders ADD COLUMN expires_at TEXT;
        `);
      }
      db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_biz_customer_orders_tracking_code
          ON biz_customer_orders(tracking_code);
      `);
      // Backfill existing rows with a deterministic tracking code and 72h expiry for ACCEPTED unpaid orders
      const existingRows = db
        .prepare(`SELECT id, status, payment_status, updated_at, tracking_code FROM biz_customer_orders`)
        .all() as Array<{
          id: string;
          status: string;
          payment_status: string;
          updated_at: string;
          tracking_code?: string | null;
        }>;
      const updateBackfill = db.prepare(`
        UPDATE biz_customer_orders
        SET tracking_code = ?, accepted_at = COALESCE(accepted_at, ?), expires_at = COALESCE(expires_at, ?)
        WHERE id = ?
      `);
      for (const er of existingRows) {
        const code =
          (er.tracking_code || '').trim() ||
          `AV-${er.id.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase()}`;
        const isAcceptedUnpaid = er.status === 'ACCEPTED' && er.payment_status !== 'PAID';
        const accAt = isAcceptedUnpaid ? er.updated_at || nowIso : null;
        const expAt =
          isAcceptedUnpaid && accAt
            ? new Date(new Date(accAt).getTime() + 72 * 60 * 60 * 1000).toISOString()
            : null;
        updateBackfill.run(code, accAt, expAt, er.id);
      }
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('022_customer_order_tracking_72h', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied023 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('023_customer_order_processed_72h');
  if (!applied023) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      const processedRows = db
        .prepare(
          `SELECT id, paid_at, updated_at FROM biz_customer_orders
           WHERE status = 'PROCESSED' AND expires_at IS NULL`
        )
        .all() as Array<{ id: string; paid_at?: string | null; updated_at?: string | null }>;
      const setExp = db.prepare(`UPDATE biz_customer_orders SET expires_at = ? WHERE id = ?`);
      for (const pr of processedRows) {
        const baseIso = pr.paid_at || pr.updated_at || nowIso;
        const baseMs = Date.parse(baseIso);
        const expIso = new Date(
          (Number.isFinite(baseMs) ? baseMs : Date.now()) + 72 * 60 * 60 * 1000
        ).toISOString();
        setExp.run(expIso, pr.id);
      }
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('023_customer_order_processed_72h', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied024 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('024_customer_order_pos_sync');
  if (!applied024) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      if (!hasColumn(db, 'biz_customer_orders', 'pos_sale_id')) {
        db.exec(`
          ALTER TABLE biz_customer_orders ADD COLUMN pos_sale_id TEXT;
          ALTER TABLE biz_customer_orders ADD COLUMN pos_receipt_number TEXT;
        `);
      }
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('024_customer_order_pos_sync', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied025 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('025_wakala_sms_inbox_and_sim_routes');
  if (!applied025) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      db.exec(`
        CREATE TABLE IF NOT EXISTS wakala_sim_routes (
          id TEXT PRIMARY KEY,
          sim_phone TEXT NOT NULL UNIQUE,
          label TEXT NOT NULL,
          branch_id TEXT NOT NULL,
          default_provider TEXT NOT NULL,
          auto_post INTEGER NOT NULL DEFAULT 0,
          active INTEGER NOT NULL DEFAULT 1,
          last_seen_at TEXT,
          last_provider TEXT,
          total_events INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS wakala_sms_inbox (
          id TEXT PRIMARY KEY,
          provider TEXT NOT NULL,
          tx_type TEXT NOT NULL,
          amount_tzs INTEGER NOT NULL,
          commission_tzs INTEGER NOT NULL DEFAULT 0,
          reference TEXT NOT NULL,
          customer_identifier TEXT NOT NULL,
          received_line TEXT NOT NULL,
          branch_id TEXT NOT NULL,
          sender_label TEXT NOT NULL,
          raw_text TEXT NOT NULL,
          confidence TEXT NOT NULL,
          status TEXT NOT NULL,
          posted_transaction_id TEXT,
          error_note TEXT,
          sms_hash TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE UNIQUE INDEX IF NOT EXISTS idx_wakala_sms_hash ON wakala_sms_inbox(sms_hash);
        CREATE INDEX IF NOT EXISTS idx_wakala_sms_status ON wakala_sms_inbox(status, created_at DESC);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('025_wakala_sms_inbox_and_sim_routes', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied026 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('026_web_push_vapid_and_subscriptions');
  if (!applied026) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      db.exec(`
        CREATE TABLE IF NOT EXISTS web_push_config (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          public_key TEXT NOT NULL,
          private_key TEXT NOT NULL,
          subject TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS web_push_subscriptions (
          endpoint TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          sid TEXT,
          subscription_json TEXT NOT NULL,
          user_agent TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_web_push_subs_user
          ON web_push_subscriptions(user_id, updated_at DESC);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('026_web_push_vapid_and_subscriptions', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied027 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('027_webauthn_biometric_passkeys');
  if (!applied027) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      db.exec(`
        CREATE TABLE IF NOT EXISTS webauthn_credentials (
          credential_id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          public_key_spki_b64 TEXT NOT NULL,
          alg INTEGER NOT NULL,
          sign_count INTEGER NOT NULL DEFAULT 0,
          device_label TEXT NOT NULL DEFAULT '',
          transports_json TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL,
          last_used_at TEXT,
          FOREIGN KEY(user_id) REFERENCES app_users(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_webauthn_credentials_user
          ON webauthn_credentials(user_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS webauthn_challenges (
          challenge TEXT PRIMARY KEY,
          purpose TEXT NOT NULL,
          user_id TEXT,
          rp_id TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_webauthn_challenges_exp
          ON webauthn_challenges(expires_at);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('027_webauthn_biometric_passkeys', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied028 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('028_auto_messaging_and_eod_scheduler');
  if (!applied028) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      const alterColumns = [
        `ALTER TABLE messaging_settings ADD COLUMN auto_send_pos_receipt_enabled INTEGER NOT NULL DEFAULT 1`,
        `ALTER TABLE messaging_settings ADD COLUMN auto_receipt_channel TEXT NOT NULL DEFAULT 'WHATSAPP'`,
        `ALTER TABLE messaging_settings ADD COLUMN auto_eod_report_enabled INTEGER NOT NULL DEFAULT 1`,
        `ALTER TABLE messaging_settings ADD COLUMN auto_eod_report_hour_eat INTEGER NOT NULL DEFAULT 21`,
        `ALTER TABLE messaging_settings ADD COLUMN owner_alert_phone TEXT NOT NULL DEFAULT '0613601119'`,
        `ALTER TABLE messaging_settings ADD COLUMN auto_debt_reminder_enabled INTEGER NOT NULL DEFAULT 1`,
        `ALTER TABLE messaging_settings ADD COLUMN last_eod_sent_date_eat TEXT`,
        `ALTER TABLE messaging_settings ADD COLUMN last_debt_reminder_date_eat TEXT`,
      ];
      for (const ddl of alterColumns) {
        try {
          db.exec(ddl);
        } catch {
          // Ignore if column already exists on recovered DB
        }
      }
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('028_auto_messaging_and_eod_scheduler', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied029 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('029_customer_credit_repayments');
  if (!applied029) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      db.exec(`
        CREATE TABLE IF NOT EXISTS biz_credit_repayments (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          customer_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          payload_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_biz_credit_repay_biz_created
          ON biz_credit_repayments (business_id, created_at DESC);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('029_customer_credit_repayments', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied030 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('030_multi_store_customer_orders');
  if (!applied030) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      const alterOrderCols: Array<[string, string]> = [
        ['branch_ids_json', `ALTER TABLE biz_customer_orders ADD COLUMN branch_ids_json TEXT`],
        ['allocations_json', `ALTER TABLE biz_customer_orders ADD COLUMN allocations_json TEXT`],
        ['is_multi_store', `ALTER TABLE biz_customer_orders ADD COLUMN is_multi_store INTEGER NOT NULL DEFAULT 0`],
        ['collected_by_branch_id', `ALTER TABLE biz_customer_orders ADD COLUMN collected_by_branch_id TEXT`],
        ['collected_by_branch_name', `ALTER TABLE biz_customer_orders ADD COLUMN collected_by_branch_name TEXT`],
        ['collected_by_user_id', `ALTER TABLE biz_customer_orders ADD COLUMN collected_by_user_id TEXT`],
        ['collected_by_user_name', `ALTER TABLE biz_customer_orders ADD COLUMN collected_by_user_name TEXT`],
        ['collected_amount_tzs', `ALTER TABLE biz_customer_orders ADD COLUMN collected_amount_tzs REAL DEFAULT 0`],
        ['collected_at', `ALTER TABLE biz_customer_orders ADD COLUMN collected_at TEXT`],
      ];
      for (const [col, ddl] of alterOrderCols) {
        if (!hasColumn(db, 'biz_customer_orders', col)) {
          db.exec(ddl);
        }
      }
      db.exec(`
        CREATE TABLE IF NOT EXISTS biz_customer_order_branches (
          order_id TEXT NOT NULL,
          branch_id TEXT NOT NULL,
          business_id TEXT NOT NULL DEFAULT '',
          PRIMARY KEY (order_id, branch_id)
        );
        CREATE INDEX IF NOT EXISTS idx_biz_customer_order_branches_branch
          ON biz_customer_order_branches(branch_id);
      `);
      const existingOrders = db
        .prepare(`SELECT id, branch_id, business_id FROM biz_customer_orders`)
        .all() as Array<{ id: string; branch_id?: string | null; business_id?: string | null }>;
      const insBranch = db.prepare(
        `INSERT OR IGNORE INTO biz_customer_order_branches (order_id, branch_id, business_id) VALUES (?, ?, ?)`
      );
      const updBranchJson = db.prepare(
        `UPDATE biz_customer_orders SET branch_ids_json = COALESCE(branch_ids_json, ?) WHERE id = ?`
      );
      for (const er of existingOrders) {
        const bid = String(er.branch_id || '').trim();
        if (bid) {
          insBranch.run(er.id, bid, String(er.business_id || '').trim());
          updBranchJson.run(JSON.stringify([bid]), er.id);
        } else {
          updBranchJson.run('[]', er.id);
        }
      }
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('030_multi_store_customer_orders', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied031 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('031_hotspot_security_shields');
  if (!applied031) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      db.exec(`
        CREATE TABLE IF NOT EXISTS hotspot_security_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          anti_fraud_enabled INTEGER NOT NULL DEFAULT 1,
          block_free_without_owner INTEGER NOT NULL DEFAULT 1,
          auto_lock_suspicious_voucher_issue INTEGER NOT NULL DEFAULT 1,
          alert_owner_whatsapp_sms INTEGER NOT NULL DEFAULT 1,
          emergency_lockdown INTEGER NOT NULL DEFAULT 0,
          max_vouchers_per_staff_15m INTEGER NOT NULL DEFAULT 12,
          max_revokes_per_staff_1h INTEGER NOT NULL DEFAULT 3,
          max_failed_voucher_attempts_15m INTEGER NOT NULL DEFAULT 5,
          max_pending_apps_per_customer_1h INTEGER NOT NULL DEFAULT 3,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS hotspot_security_alerts (
          id TEXT PRIMARY KEY,
          alert_type TEXT NOT NULL,
          severity TEXT NOT NULL,
          blocked INTEGER NOT NULL DEFAULT 0,
          summary TEXT NOT NULL,
          actor_user_id TEXT,
          actor_name TEXT,
          branch_id TEXT,
          target_mac TEXT,
          target_phone TEXT,
          client_ip TEXT,
          voucher_code TEXT,
          resolved INTEGER NOT NULL DEFAULT 0,
          resolved_by TEXT,
          resolved_at TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_hotspot_sec_alerts_res_created
          ON hotspot_security_alerts(resolved, created_at DESC);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('031_hotspot_security_shields', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied032 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('032_employment_contracts_and_liability');
  if (!applied032) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      db.exec(`
        CREATE TABLE IF NOT EXISTS employment_contract_template (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          payload_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS employment_contracts (
          id TEXT PRIMARY KEY,
          contract_number TEXT UNIQUE NOT NULL,
          employee_user_id TEXT,
          venture_name TEXT NOT NULL,
          job_title TEXT NOT NULL,
          employee_name TEXT NOT NULL,
          employee_phone TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'PENDING_SIGNATURE',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          payload_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_emp_contracts_status_updated
          ON employment_contracts(status, updated_at DESC);

        CREATE TABLE IF NOT EXISTS employment_loss_incidents (
          id TEXT PRIMARY KEY,
          contract_id TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'OPEN',
          incident_date TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          FOREIGN KEY(contract_id) REFERENCES employment_contracts(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_emp_loss_contract_created
          ON employment_loss_incidents(contract_id, created_at DESC);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('032_employment_contracts_and_liability', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied033 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('033_print_watcher_audit');
  if (!applied033) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      db.exec(`
        CREATE TABLE IF NOT EXISTS print_watcher_devices (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL,
          branch_id TEXT NOT NULL DEFAULT 'ALL',
          name TEXT NOT NULL,
          printer_filter TEXT NOT NULL DEFAULT '',
          agent_token_hash TEXT NOT NULL,
          token_prefix TEXT NOT NULL,
          price_per_bw_page_tzs INTEGER NOT NULL DEFAULT 300,
          price_per_color_page_tzs INTEGER NOT NULL DEFAULT 500,
          active INTEGER NOT NULL DEFAULT 1,
          last_seen_at TEXT,
          last_ip TEXT,
          last_hostname TEXT,
          created_by_name TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_pw_devices_biz
          ON print_watcher_devices(business_id, created_at DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_pw_devices_token_hash
          ON print_watcher_devices(agent_token_hash);

        CREATE TABLE IF NOT EXISTS print_watcher_jobs (
          id TEXT PRIMARY KEY,
          device_id TEXT NOT NULL,
          device_name TEXT NOT NULL DEFAULT '',
          business_id TEXT NOT NULL,
          branch_id TEXT NOT NULL DEFAULT 'ALL',
          external_job_id TEXT NOT NULL,
          dedup_key TEXT UNIQUE NOT NULL,
          document_name TEXT NOT NULL DEFAULT '',
          printer_name TEXT NOT NULL DEFAULT '',
          pc_user TEXT NOT NULL DEFAULT '',
          pages_printed INTEGER NOT NULL DEFAULT 1,
          copies INTEGER NOT NULL DEFAULT 1,
          total_pages INTEGER NOT NULL DEFAULT 1,
          is_color INTEGER NOT NULL DEFAULT 0,
          unit_price_tzs INTEGER NOT NULL DEFAULT 300,
          expected_revenue_tzs INTEGER NOT NULL DEFAULT 300,
          status TEXT NOT NULL DEFAULT 'UNBILLED',
          pos_sale_id TEXT,
          notes TEXT NOT NULL DEFAULT '',
          printed_at TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY(device_id) REFERENCES print_watcher_devices(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_pw_jobs_biz_printed
          ON print_watcher_jobs(business_id, printed_at DESC);
        CREATE INDEX IF NOT EXISTS idx_pw_jobs_status
          ON print_watcher_jobs(business_id, status, printed_at DESC);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('033_print_watcher_audit', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied034 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('034_job_applications');
  if (!applied034) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      db.exec(`
        CREATE TABLE IF NOT EXISTS job_applications (
          id TEXT PRIMARY KEY,
          reference_code TEXT UNIQUE NOT NULL,
          full_name TEXT NOT NULL,
          phone TEXT NOT NULL,
          id_type TEXT NOT NULL,
          id_number TEXT NOT NULL,
          position_applied TEXT NOT NULL,
          preferred_location TEXT NOT NULL DEFAULT '',
          guarantor_name TEXT NOT NULL,
          guarantor_phone TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'PENDING',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          payload_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_job_apps_status_created
          ON job_applications(status, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_job_apps_phone
          ON job_applications(phone, created_at DESC);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('034_job_applications', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied035 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('035_avalon_pay_readiness');
  if (!applied035) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      db.exec(`
        CREATE TABLE IF NOT EXISTS avalon_pay_settings (
          id TEXT PRIMARY KEY,
          mode TEXT NOT NULL DEFAULT 'PRE_LICENSED',
          license_ref TEXT NOT NULL DEFAULT '',
          trust_bank_name TEXT NOT NULL DEFAULT '',
          trust_account_ref TEXT NOT NULL DEFAULT '',
          activated_by TEXT,
          activated_at TEXT,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS avalon_pay_accounts (
          id TEXT PRIMARY KEY,
          account_no TEXT UNIQUE NOT NULL,
          full_name TEXT NOT NULL,
          phone TEXT UNIQUE NOT NULL,
          nida_number TEXT NOT NULL DEFAULT '',
          pin_salt TEXT NOT NULL,
          pin_hash TEXT NOT NULL,
          balance_tzs INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'TRIAL',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_avalon_pay_accounts_created
          ON avalon_pay_accounts(created_at DESC);
        CREATE TABLE IF NOT EXISTS avalon_pay_audit (
          id TEXT PRIMARY KEY,
          actor TEXT NOT NULL,
          action TEXT NOT NULL,
          summary TEXT NOT NULL,
          details_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_avalon_pay_audit_created
          ON avalon_pay_audit(created_at DESC);
      `);
      db.prepare(
        `INSERT OR IGNORE INTO avalon_pay_settings (id, mode, updated_at) VALUES ('default', 'PRE_LICENSED', ?)`
      ).run(nowIso);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('035_avalon_pay_readiness', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied036 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('036_outbox_media_attachment');
  if (!applied036) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      db.exec(`
        CREATE TABLE IF NOT EXISTS message_outbox_media (
          outbox_id TEXT PRIMARY KEY,
          mime_type TEXT NOT NULL,
          file_name TEXT NOT NULL,
          base64_data TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('036_outbox_media_attachment', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied037 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('037_avalon_pay_customer_sessions');
  if (!applied037) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      db.exec(`
        CREATE TABLE IF NOT EXISTS avalon_pay_sessions (
          token_hash TEXT PRIMARY KEY,
          account_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_avalon_pay_sessions_account
          ON avalon_pay_sessions(account_id);
        CREATE TABLE IF NOT EXISTS avalon_pay_login_guards (
          account_id TEXT PRIMARY KEY,
          failed_attempts INTEGER NOT NULL DEFAULT 0,
          locked_until TEXT,
          last_login_at TEXT
        );
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('037_avalon_pay_customer_sessions', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied038 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('038_avalon_pay_agents');
  if (!applied038) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      db.exec(`
        CREATE TABLE IF NOT EXISTS avalon_pay_agents (
          id TEXT PRIMARY KEY,
          agent_code TEXT UNIQUE NOT NULL,
          till_number TEXT UNIQUE NOT NULL,
          business_name TEXT NOT NULL,
          owner_name TEXT NOT NULL,
          phone TEXT UNIQUE NOT NULL,
          nida_number TEXT NOT NULL,
          region TEXT NOT NULL DEFAULT 'Dar es Salaam',
          district_area TEXT NOT NULL DEFAULT '',
          guarantor_name TEXT NOT NULL DEFAULT '',
          guarantor_phone TEXT NOT NULL DEFAULT '',
          pin_salt TEXT NOT NULL,
          pin_hash TEXT NOT NULL,
          float_balance_tzs INTEGER NOT NULL DEFAULT 0,
          daily_limit_tzs INTEGER NOT NULL DEFAULT 5000000,
          status TEXT NOT NULL DEFAULT 'TRIAL',
          created_by TEXT NOT NULL DEFAULT 'OWNER',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_avalon_pay_agents_created
          ON avalon_pay_agents(created_at DESC);
        CREATE TABLE IF NOT EXISTS avalon_pay_agent_sessions (
          token_hash TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_avalon_pay_agent_sessions_agent
          ON avalon_pay_agent_sessions(agent_id);
        CREATE TABLE IF NOT EXISTS avalon_pay_agent_login_guards (
          agent_id TEXT PRIMARY KEY,
          failed_attempts INTEGER NOT NULL DEFAULT 0,
          locked_until TEXT,
          last_login_at TEXT
        );
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('038_avalon_pay_agents', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied039 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('039_avalon_pay_otc_transfers');
  if (!applied039) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      const agentCols = db
        .prepare(`PRAGMA table_info(avalon_pay_agents)`)
        .all() as Array<{ name: string }>;
      if (!agentCols.some((c) => c.name === 'commission_earned_tzs')) {
        db.exec(
          `ALTER TABLE avalon_pay_agents ADD COLUMN commission_earned_tzs INTEGER NOT NULL DEFAULT 0;`
        );
      }
      db.exec(`
        CREATE TABLE IF NOT EXISTS avalon_pay_otc_transfers (
          id TEXT PRIMARY KEY,
          ref_code TEXT UNIQUE NOT NULL,
          sender_agent_id TEXT NOT NULL,
          sender_agent_code TEXT NOT NULL,
          sender_business_name TEXT NOT NULL,
          sender_name TEXT NOT NULL,
          sender_phone TEXT NOT NULL,
          receiver_name TEXT NOT NULL,
          receiver_phone TEXT NOT NULL,
          receiver_id_number TEXT NOT NULL,
          amount_tzs INTEGER NOT NULL,
          fee_tzs INTEGER NOT NULL,
          sender_debit_tzs INTEGER NOT NULL,
          sender_commission_tzs INTEGER NOT NULL,
          receiver_commission_tzs INTEGER NOT NULL,
          hq_fee_tzs INTEGER NOT NULL,
          secret_pin_salt TEXT NOT NULL,
          secret_pin_hash TEXT NOT NULL,
          pin_attempts INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'PENDING',
          is_trial INTEGER NOT NULL DEFAULT 1,
          receiving_agent_id TEXT,
          receiving_agent_code TEXT,
          receiving_business_name TEXT,
          face_verified INTEGER NOT NULL DEFAULT 0,
          paid_out_at TEXT,
          cancelled_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_avalon_pay_otc_created
          ON avalon_pay_otc_transfers(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_avalon_pay_otc_sender
          ON avalon_pay_otc_transfers(sender_agent_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_avalon_pay_otc_receiver
          ON avalon_pay_otc_transfers(receiving_agent_id, paid_out_at DESC);
        CREATE TABLE IF NOT EXISTS avalon_pay_float_ledger (
          id TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL,
          agent_code TEXT NOT NULL,
          ref_code TEXT NOT NULL,
          entry_type TEXT NOT NULL,
          delta_tzs INTEGER NOT NULL,
          before_tzs INTEGER NOT NULL,
          after_tzs INTEGER NOT NULL,
          summary TEXT NOT NULL,
          actor TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_avalon_pay_float_ledger_agent
          ON avalon_pay_float_ledger(agent_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_avalon_pay_float_ledger_created
          ON avalon_pay_float_ledger(created_at DESC);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('039_avalon_pay_otc_transfers', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied040 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('040_avalon_pay_customer_agent_sync');
  if (!applied040) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      db.exec(`
        CREATE TABLE IF NOT EXISTS avalon_pay_account_txs (
          id TEXT PRIMARY KEY,
          ref_code TEXT UNIQUE NOT NULL,
          tx_type TEXT NOT NULL,
          account_id TEXT NOT NULL,
          account_no TEXT NOT NULL,
          customer_name TEXT NOT NULL,
          customer_phone TEXT NOT NULL,
          agent_id TEXT,
          agent_code TEXT,
          till_number TEXT,
          agent_business_name TEXT,
          amount_tzs INTEGER NOT NULL,
          fee_tzs INTEGER NOT NULL DEFAULT 0,
          agent_commission_tzs INTEGER NOT NULL DEFAULT 0,
          balance_before_tzs INTEGER NOT NULL,
          balance_after_tzs INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'COMPLETED',
          is_trial INTEGER NOT NULL DEFAULT 1,
          summary TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_avalon_pay_account_txs_acc
          ON avalon_pay_account_txs(account_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_avalon_pay_account_txs_agent
          ON avalon_pay_account_txs(agent_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_avalon_pay_account_txs_created
          ON avalon_pay_account_txs(created_at DESC);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('040_avalon_pay_customer_agent_sync', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied041 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('041_avalon_pay_comprehensive_kyc');
  if (!applied041) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      const accountCols = db.prepare(`PRAGMA table_info(avalon_pay_accounts)`).all() as Array<{ name: string }>;
      if (!accountCols.some((c) => c.name === 'dob')) {
        db.exec(`ALTER TABLE avalon_pay_accounts ADD COLUMN dob TEXT NOT NULL DEFAULT '';`);
      }
      if (!accountCols.some((c) => c.name === 'id_type')) {
        db.exec(`ALTER TABLE avalon_pay_accounts ADD COLUMN id_type TEXT NOT NULL DEFAULT 'NIDA';`);
      }
      if (!accountCols.some((c) => c.name === 'id_number')) {
        db.exec(`ALTER TABLE avalon_pay_accounts ADD COLUMN id_number TEXT NOT NULL DEFAULT '';`);
      }
      if (!accountCols.some((c) => c.name === 'address')) {
        db.exec(`ALTER TABLE avalon_pay_accounts ADD COLUMN address TEXT NOT NULL DEFAULT '';`);
      }
      if (!accountCols.some((c) => c.name === 'region')) {
        db.exec(`ALTER TABLE avalon_pay_accounts ADD COLUMN region TEXT NOT NULL DEFAULT 'Dar es Salaam';`);
      }

      const agentCols = db.prepare(`PRAGMA table_info(avalon_pay_agents)`).all() as Array<{ name: string }>;
      if (!agentCols.some((c) => c.name === 'dob')) {
        db.exec(`ALTER TABLE avalon_pay_agents ADD COLUMN dob TEXT NOT NULL DEFAULT '';`);
      }
      if (!agentCols.some((c) => c.name === 'id_type')) {
        db.exec(`ALTER TABLE avalon_pay_agents ADD COLUMN id_type TEXT NOT NULL DEFAULT 'NIDA';`);
      }
      if (!agentCols.some((c) => c.name === 'id_number')) {
        db.exec(`ALTER TABLE avalon_pay_agents ADD COLUMN id_number TEXT NOT NULL DEFAULT '';`);
      }
      if (!agentCols.some((c) => c.name === 'address')) {
        db.exec(`ALTER TABLE avalon_pay_agents ADD COLUMN address TEXT NOT NULL DEFAULT '';`);
      }

      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('041_avalon_pay_comprehensive_kyc', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied042 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('042_system_staff_comprehensive_kyc');
  if (!applied042) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      const userCols = db.prepare(`PRAGMA table_info(app_users)`).all() as Array<{ name: string }>;
      if (!userCols.some((c) => c.name === 'dob')) {
        db.exec(`ALTER TABLE app_users ADD COLUMN dob TEXT NOT NULL DEFAULT '';`);
      }
      if (!userCols.some((c) => c.name === 'id_type')) {
        db.exec(`ALTER TABLE app_users ADD COLUMN id_type TEXT NOT NULL DEFAULT 'NIDA';`);
      }
      if (!userCols.some((c) => c.name === 'id_number')) {
        db.exec(`ALTER TABLE app_users ADD COLUMN id_number TEXT NOT NULL DEFAULT '';`);
      }
      if (!userCols.some((c) => c.name === 'address')) {
        db.exec(`ALTER TABLE app_users ADD COLUMN address TEXT NOT NULL DEFAULT '';`);
      }
      if (!userCols.some((c) => c.name === 'region')) {
        db.exec(`ALTER TABLE app_users ADD COLUMN region TEXT NOT NULL DEFAULT 'Dar es Salaam';`);
      }

      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('042_system_staff_comprehensive_kyc', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied043 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('043_branch_inventory_assets');
  if (!applied043) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      db.exec(`
        CREATE TABLE IF NOT EXISTS branch_inventory_assets (
          id TEXT PRIMARY KEY,
          branch_id TEXT NOT NULL DEFAULT 'MAIN',
          branch_name TEXT NOT NULL DEFAULT 'Duka Kuu',
          item_name TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'VITENDEA KAZI',
          barcode TEXT UNIQUE NOT NULL,
          serial_number TEXT NOT NULL DEFAULT '',
          qty INTEGER NOT NULL DEFAULT 1,
          condition TEXT NOT NULL DEFAULT 'NEW',
          status TEXT NOT NULL DEFAULT 'ASSIGNED',
          assigned_staff_name TEXT NOT NULL DEFAULT '',
          assigned_staff_phone TEXT NOT NULL DEFAULT '',
          owner_signature TEXT NOT NULL DEFAULT '',
          staff_signature TEXT NOT NULL DEFAULT '',
          handed_over_at TEXT NOT NULL,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_branch_assets_branch
          ON branch_inventory_assets(branch_id, created_at DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_branch_assets_barcode
          ON branch_inventory_assets(barcode);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('043_branch_inventory_assets', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied044 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('044_branch_authorized_devices');
  if (!applied044) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      db.exec(`
        CREATE TABLE IF NOT EXISTS branch_authorized_devices (
          device_token TEXT PRIMARY KEY,
          branch_id TEXT NOT NULL DEFAULT 'MAIN',
          branch_name TEXT NOT NULL DEFAULT 'Duka Kuu',
          device_name TEXT NOT NULL,
          device_type TEXT NOT NULL DEFAULT 'PC',
          is_approved INTEGER NOT NULL DEFAULT 1,
          last_active_at TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_authorized_devices_branch
          ON branch_authorized_devices(branch_id, last_active_at DESC);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('044_branch_authorized_devices', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied045 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('045_agent_kyc_photos');
  if (!applied045) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      const agentCols = db.prepare(`PRAGMA table_info(avalon_pay_agents)`).all() as Array<{ name: string }>;
      if (!agentCols.some((c) => c.name === 'photo_url')) {
        db.exec(`ALTER TABLE avalon_pay_agents ADD COLUMN photo_url TEXT NOT NULL DEFAULT '';`);
      }
      if (!agentCols.some((c) => c.name === 'id_photo_url')) {
        db.exec(`ALTER TABLE avalon_pay_agents ADD COLUMN id_photo_url TEXT NOT NULL DEFAULT '';`);
      }
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('045_agent_kyc_photos', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied046 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('046_compliance_permits');
  if (!applied046) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      db.exec(`
        CREATE TABLE IF NOT EXISTS compliance_permits (
          id TEXT PRIMARY KEY,
          business_or_branch_name TEXT NOT NULL,
          category TEXT NOT NULL,
          title TEXT NOT NULL,
          permit_number TEXT NOT NULL DEFAULT '',
          issuer TEXT NOT NULL DEFAULT '',
          holder_name TEXT NOT NULL DEFAULT '',
          holder_phone TEXT NOT NULL DEFAULT '',
          issue_date TEXT NOT NULL DEFAULT '',
          expiry_date TEXT NOT NULL,
          alert_days_before INTEGER NOT NULL DEFAULT 30,
          renewal_cost_tzs REAL NOT NULL DEFAULT 0,
          notes TEXT NOT NULL DEFAULT '',
          updated_by TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_compliance_permits_expiry
          ON compliance_permits(expiry_date ASC);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('046_compliance_permits', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied047 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('047_clean_placeholder_branch_phone');
  if (!applied047) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      const msgRow = db
        .prepare(`SELECT business_phone, business_whatsapp FROM messaging_settings WHERE id = 'default'`)
        .get() as { business_phone?: string; business_whatsapp?: string } | undefined;
      const ownerRow = db
        .prepare(
          `SELECT profile_json FROM app_users WHERE role = 'OWNER' AND is_demo_account = 0 LIMIT 1`
        )
        .get() as { profile_json?: string } | undefined;
      let ownerPhone = '';
      if (ownerRow?.profile_json) {
        try {
          const parsedOwner = JSON.parse(ownerRow.profile_json) as { phone?: string };
          if (parsedOwner.phone && !isPlaceholderPhoneNumber(parsedOwner.phone)) {
            ownerPhone = parsedOwner.phone.trim();
          }
        } catch {
          // Ignore malformed owner JSON
        }
      }
      const fallbackPhone =
        resolveDisplayBranchPhone(msgRow?.business_phone, msgRow?.business_whatsapp) ||
        ownerPhone;

      const branchRows = db
        .prepare(`SELECT id, payload_json FROM biz_branches`)
        .all() as Array<{ id: string; payload_json: string }>;
      const updateStmt = db.prepare(`UPDATE biz_branches SET payload_json = ? WHERE id = ?`);
      let changedCount = 0;
      for (const row of branchRows) {
        try {
          const parsed = JSON.parse(row.payload_json) as BusinessBranch;
          if (!parsed.phone || isPlaceholderPhoneNumber(parsed.phone)) {
            const nextPhone = fallbackPhone || '';
            if ((parsed.phone || '') !== nextPhone) {
              parsed.phone = nextPhone;
              updateStmt.run(JSON.stringify(parsed), row.id);
              changedCount += 1;
            }
          }
        } catch {
          // Skip malformed row
        }
      }
      if (changedCount > 0) {
        const verRow = db
          .prepare(`SELECT value FROM app_meta WHERE key = 'businessVersion'`)
          .get() as { value?: string } | undefined;
        const nextVer = Number(verRow?.value || 1) + 1;
        db.prepare(
          `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('businessVersion', ?)`
        ).run(String(nextVer));
      }
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('047_clean_placeholder_branch_phone', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied048 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('048_avalon_pay_account_kyc_photos');
  if (!applied048) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      const accountCols = db
        .prepare(`PRAGMA table_info(avalon_pay_accounts)`)
        .all() as Array<{ name: string }>;
      if (!accountCols.some((c) => c.name === 'passport_photo_url')) {
        db.exec(
          `ALTER TABLE avalon_pay_accounts ADD COLUMN passport_photo_url TEXT NOT NULL DEFAULT '';`
        );
      }
      if (!accountCols.some((c) => c.name === 'nida_photo_url')) {
        db.exec(
          `ALTER TABLE avalon_pay_accounts ADD COLUMN nida_photo_url TEXT NOT NULL DEFAULT '';`
        );
      }
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('048_avalon_pay_account_kyc_photos', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied049 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('049_system_security_intrusion_shield');
  if (!applied049) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      db.exec(`
        CREATE TABLE IF NOT EXISTS security_incidents (
          id TEXT PRIMARY KEY,
          incident_type TEXT NOT NULL,
          severity TEXT NOT NULL,
          blocked INTEGER NOT NULL DEFAULT 1,
          auto_locked INTEGER NOT NULL DEFAULT 0,
          actor_user_id TEXT,
          actor_name TEXT,
          actor_role TEXT,
          actor_email TEXT,
          branch_id TEXT,
          device_id TEXT,
          ip_address TEXT,
          route TEXT NOT NULL,
          method TEXT NOT NULL,
          summary TEXT NOT NULL,
          details_json TEXT NOT NULL DEFAULT '{}',
          sms_sent INTEGER NOT NULL DEFAULT 0,
          whatsapp_sent INTEGER NOT NULL DEFAULT 0,
          resolved INTEGER NOT NULL DEFAULT 0,
          resolved_by TEXT,
          resolved_at TEXT,
          created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_sec_incidents_created
          ON security_incidents(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_sec_incidents_resolved
          ON security_incidents(resolved, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_sec_incidents_actor
          ON security_incidents(actor_user_id, created_at DESC);
      `);
      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('049_system_security_intrusion_shield', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  const applied050 = db
    .prepare(`SELECT 1 FROM schema_migrations WHERE version = ?`)
    .get('050_hotspot_world_class_strengthening');
  if (!applied050) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const nowIso = new Date().toISOString();
      const routerCols = db
        .prepare(`PRAGMA table_info(hotspot_routers)`)
        .all() as Array<{ name: string }>;
      const ensureRouterCol = (col: string, ddl: string) => {
        if (!routerCols.some((c) => c.name === col)) {
          db.exec(`ALTER TABLE hotspot_routers ADD COLUMN ${col} ${ddl};`);
        }
      };
      ensureRouterCol('last_synced_at', 'TEXT');
      ensureRouterCol('last_sync_ip', "TEXT NOT NULL DEFAULT ''");
      ensureRouterCol('last_sync_source', "TEXT NOT NULL DEFAULT ''");
      ensureRouterCol('last_active_count', 'INTEGER NOT NULL DEFAULT 0');
      ensureRouterCol('router_uptime', "TEXT NOT NULL DEFAULT ''");
      ensureRouterCol('router_model', "TEXT NOT NULL DEFAULT ''");
      ensureRouterCol('sync_interval_sec', 'INTEGER NOT NULL DEFAULT 15');
      ensureRouterCol('strict_mac_binding', 'INTEGER NOT NULL DEFAULT 1');

      const sessionCols = db
        .prepare(`PRAGMA table_info(hotspot_sessions)`)
        .all() as Array<{ name: string }>;
      const ensureSessionCol = (col: string, ddl: string) => {
        if (!sessionCols.some((c) => c.name === col)) {
          db.exec(`ALTER TABLE hotspot_sessions ADD COLUMN ${col} ${ddl};`);
        }
      };
      ensureSessionCol('speed_limit_mbps', 'INTEGER NOT NULL DEFAULT 3');
      ensureSessionCol('data_cap_mb', 'INTEGER NOT NULL DEFAULT 0');
      ensureSessionCol('data_used_mb', 'INTEGER NOT NULL DEFAULT 0');
      ensureSessionCol('batch_id', 'TEXT');
      ensureSessionCol('last_heartbeat_at', 'TEXT');
      ensureSessionCol('mac_reset_count', 'INTEGER NOT NULL DEFAULT 0');

      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_hotspot_sessions_batch
          ON hotspot_sessions(batch_id);
        CREATE INDEX IF NOT EXISTS idx_hotspot_sessions_mac_status
          ON hotspot_sessions(customer_mac, status);
      `);

      db.prepare(
        `INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`
      ).run('050_hotspot_world_class_strengthening', nowIso);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }
}

export function hashAccessCode(code: string): { salt: string; codeHash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const normalized = code.trim().toUpperCase();
  const codeHash = crypto.scryptSync(normalized, salt, 32).toString('hex');
  return { salt, codeHash };
}

export function sanitizeUserProfile(u: UserAccount): UserAccount {
  const copy: UserAccount = {
    id: u.id,
    name: u.name,
    email: u.email,
    ...(u.username ? { username: u.username } : {}),
    ...(u.phone ? { phone: u.phone } : {}),
    ...(u.avatarUrl ? { avatarUrl: u.avatarUrl } : {}),
    ...(u.dob ? { dob: u.dob } : {}),
    ...(u.idType ? { idType: u.idType } : {}),
    ...(u.idNumber ? { idNumber: u.idNumber } : {}),
    ...(u.idPhotoUrl ? { idPhotoUrl: u.idPhotoUrl } : {}),
    ...(u.certificatePhotoUrl ? { certificatePhotoUrl: u.certificatePhotoUrl } : {}),
    ...(u.address ? { address: u.address } : {}),
    ...(u.region ? { region: u.region } : {}),
    ...(u.guarantorName ? { guarantorName: u.guarantorName } : {}),
    ...(u.guarantorPhone ? { guarantorPhone: u.guarantorPhone } : {}),
    ...(u.guarantorRelation ? { guarantorRelation: u.guarantorRelation } : {}),
    ...(u.guarantorAddress ? { guarantorAddress: u.guarantorAddress } : {}),
    ...(u.guarantorIdNumber ? { guarantorIdNumber: u.guarantorIdNumber } : {}),
    role: u.role,
    branchId: u.branchId,
    branchName: u.branchName,
    deviceId: u.deviceId,
    title: u.title,
    ...(u.moduleAccess ? { moduleAccess: u.moduleAccess } : {}),
    ...(u.businessId !== undefined ? { businessId: u.businessId } : {}),
    ...(u.businessName ? { businessName: u.businessName } : {}),
    ...(u.assignedBranchIds ? { assignedBranchIds: [...u.assignedBranchIds] } : {}),
    ...(u.assignedTerminalIds ? { assignedTerminalIds: [...u.assignedTerminalIds] } : {}),
    ...(u.assignedCategoryIds ? { assignedCategoryIds: [...u.assignedCategoryIds] } : {}),
    ...(u.permissions ? { permissions: { ...u.permissions } } : {}),
    ...(u.active !== undefined ? { active: u.active } : {}),
  };
  return copy;
}

function seedUsers(db: DatabaseSync): void {
  const nowIso = new Date().toISOString();
  const allSeeded: UserAccount[] = [
    ...DEMO_USERS.map((u) => ({
      ...u,
      moduleAccess:
        u.role === 'OWNER' || u.role === 'AUDITOR'
          ? ('BOTH' as const)
          : ('MONEY_SERVICES' as const),
      active: true,
    })),
    ...BUSINESS_DEMO_USERS,
  ];

  const seededIds = allSeeded.map((u) => u.id);
  const placeholders = seededIds.map(() => '?').join(', ');
  // Remove non-seeded accounts before upserting so seeded rows keep their primary key intact
  // and ON DELETE CASCADE on auth_sessions does not wipe active sessions across /api/demo/reset.
  db.prepare(`DELETE FROM app_users WHERE id NOT IN (${placeholders})`).run(...seededIds);

  const upsert = db.prepare(`
    INSERT INTO app_users (
      id, email, role, business_id, salt, code_hash, profile_json,
      is_demo_account, tokens_valid_after, updated_at, active, created_by, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      email = excluded.email,
      role = excluded.role,
      business_id = excluded.business_id,
      salt = excluded.salt,
      code_hash = excluded.code_hash,
      profile_json = excluded.profile_json,
      is_demo_account = excluded.is_demo_account,
      tokens_valid_after = excluded.tokens_valid_after,
      updated_at = excluded.updated_at,
      active = excluded.active,
      created_by = excluded.created_by
  `);

  for (const u of allSeeded) {
    const { salt, codeHash } = hashAccessCode(u.demoAccessCode || 'AVALON-DEMO');
    const clean = sanitizeUserProfile(u);
    upsert.run(
      clean.id,
      clean.email.toLowerCase(),
      clean.role,
      clean.businessId || null,
      salt,
      codeHash,
      JSON.stringify(clean),
      1,
      0,
      nowIso,
      clean.active === false ? 0 : 1,
      'SYSTEM_SEED',
      nowIso
    );
  }
}

function syncTableIncremental<T>(params: {
  db: DatabaseSync;
  tableName: string;
  items: T[];
  getId: (item: T) => string;
  upsertSql: string;
  buildUpsertParams: (item: T, json: string) => Array<string | number | null>;
  appendOnly?: boolean;
}): void {
  const {
    db,
    tableName,
    items,
    getId,
    upsertSql,
    buildUpsertParams,
    appendOnly = false,
  } = params;

  const existingRows = db
    .prepare(`SELECT id, payload_json FROM ${tableName}`)
    .all() as Array<{ id: string; payload_json: string }>;
  const existingMap = new Map(existingRows.map((r) => [r.id, r.payload_json]));

  const upsertStmt = db.prepare(upsertSql);
  const seenIds = new Set<string>();

  for (const item of items) {
    const id = getId(item);
    seenIds.add(id);
    const json = JSON.stringify(item);
    const prevJson = existingMap.get(id);
    if (prevJson === json) {
      continue;
    }
    if (appendOnly && prevJson !== undefined) {
      continue;
    }
    upsertStmt.run(...buildUpsertParams(item, json));
  }

  if (!appendOnly) {
    const deleteStmt = db.prepare(`DELETE FROM ${tableName} WHERE id = ?`);
    for (const existingId of existingMap.keys()) {
      if (!seenIds.has(existingId)) {
        deleteStmt.run(existingId);
      }
    }
  }
}

function clearMoneyTablesForDemoReset(db: DatabaseSync): void {
  db.exec(`
    DELETE FROM money_branches;
    DELETE FROM money_transactions;
    DELETE FROM money_float_adjustments;
    DELETE FROM money_reconciliations;
    DELETE FROM money_audit_logs;
    DELETE FROM money_audit_logs_archive;
  `);
}

function clearBusinessTablesForDemoReset(db: DatabaseSync): void {
  db.exec(`
    DELETE FROM biz_businesses;
    DELETE FROM biz_branches;
    DELETE FROM biz_terminals;
    DELETE FROM biz_categories;
    DELETE FROM biz_products;
    DELETE FROM biz_inventory;
    DELETE FROM biz_stock_movements;
    DELETE FROM biz_stock_movements_archive;
    DELETE FROM biz_stock_transfers;
    DELETE FROM biz_stock_counts;
    DELETE FROM biz_suppliers;
    DELETE FROM biz_purchase_orders;
    DELETE FROM biz_supplier_payments;
    DELETE FROM biz_customers;
    DELETE FROM biz_credit_repayments;
    DELETE FROM biz_shifts;
    DELETE FROM biz_attendance;
    DELETE FROM biz_expenses;
    DELETE FROM biz_sales;
    DELETE FROM biz_audit_logs;
    DELETE FROM biz_audit_logs_archive;
  `);
}

function writeMoneyStateToDb(
  db: DatabaseSync,
  state: AvalonAppState,
  options: { isDemoReset?: boolean } = {}
): void {
  if (options.isDemoReset) {
    clearMoneyTablesForDemoReset(db);
  }

  syncTableIncremental({
    db,
    tableName: 'money_branches',
    items: state.branches,
    getId: (b) => b.id,
    upsertSql: `
      INSERT INTO money_branches (id, code, name, payload_json)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        code = excluded.code,
        name = excluded.name,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (b, json) => [b.id, b.code, b.name, json],
  });

  syncTableIncremental({
    db,
    tableName: 'money_transactions',
    items: state.transactions,
    getId: (tx) => tx.id,
    upsertSql: `
      INSERT INTO money_transactions
      (id, idempotency_key, reference, branch_id, provider, status, created_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        idempotency_key = excluded.idempotency_key,
        reference = excluded.reference,
        branch_id = excluded.branch_id,
        provider = excluded.provider,
        status = excluded.status,
        created_at = excluded.created_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (tx, json) => [
      tx.id,
      tx.idempotencyKey,
      tx.reference,
      tx.branchId,
      tx.provider,
      tx.status,
      tx.createdAt,
      json,
    ],
  });

  syncTableIncremental({
    db,
    tableName: 'money_float_adjustments',
    items: state.floatAdjustments,
    getId: (a) => a.id,
    upsertSql: `
      INSERT INTO money_float_adjustments (id, branch_id, created_at, payload_json)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        branch_id = excluded.branch_id,
        created_at = excluded.created_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (a, json) => [a.id, a.branchId, a.createdAt, json],
  });

  syncTableIncremental({
    db,
    tableName: 'money_reconciliations',
    items: state.reconciliations,
    getId: (r) => r.id,
    upsertSql: `
      INSERT INTO money_reconciliations (id, branch_id, created_at, payload_json)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        branch_id = excluded.branch_id,
        created_at = excluded.created_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (r, json) => [r.id, r.branchId, r.createdAt, json],
  });

  // Append-only: never truncate or silently delete Money Services audit history
  syncTableIncremental({
    db,
    tableName: 'money_audit_logs',
    items: state.auditLogs,
    getId: (l) => l.id,
    appendOnly: true,
    upsertSql: `
      INSERT OR IGNORE INTO money_audit_logs (id, timestamp, branch_id, action, payload_json)
      VALUES (?, ?, ?, ?, ?)
    `,
    buildUpsertParams: (l, json) => [l.id, l.timestamp, l.branchId, l.action, json],
  });

  db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)`).run(
    'lastSimulatedSyncAt',
    state.lastSimulatedSyncAt || ''
  );
  db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)`).run(
    'dataSourceMode',
    state.dataSourceMode
  );
  const curMoneyVerRow = db
    .prepare(`SELECT value FROM app_meta WHERE key = 'moneyVersion'`)
    .get() as { value?: string } | undefined;
  const nextMoneyVer = (curMoneyVerRow?.value ? Number(curMoneyVerRow.value) : 0) + 1;
  db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('moneyVersion', ?)`).run(
    String(nextMoneyVer)
  );
}

function writeBusinessStateToDb(
  db: DatabaseSync,
  state: BusinessAppState,
  options: { isDemoReset?: boolean } = {}
): void {
  if (options.isDemoReset) {
    clearBusinessTablesForDemoReset(db);
  }

  syncTableIncremental({
    db,
    tableName: 'biz_businesses',
    items: state.businesses,
    getId: (b) => b.id,
    upsertSql: `
      INSERT INTO biz_businesses (id, code, name, industry, created_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        code = excluded.code,
        name = excluded.name,
        industry = excluded.industry,
        created_at = excluded.created_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (b, json) => [b.id, b.code, b.name, b.industry, b.createdAt, json],
  });

  syncTableIncremental({
    db,
    tableName: 'biz_branches',
    items: state.branches,
    getId: (br) => br.id,
    upsertSql: `
      INSERT INTO biz_branches (id, business_id, code, name, created_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        business_id = excluded.business_id,
        code = excluded.code,
        name = excluded.name,
        created_at = excluded.created_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (br, json) => [
      br.id,
      br.businessId,
      br.code,
      br.name,
      br.createdAt,
      json,
    ],
  });

  syncTableIncremental({
    db,
    tableName: 'biz_terminals',
    items: state.terminals || [],
    getId: (t) => t.id,
    upsertSql: `
      INSERT INTO biz_terminals (id, business_id, branch_id, code, name, status, assigned_cashier_user_id, current_shift_id, created_at, updated_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        business_id = excluded.business_id,
        branch_id = excluded.branch_id,
        code = excluded.code,
        name = excluded.name,
        status = excluded.status,
        assigned_cashier_user_id = excluded.assigned_cashier_user_id,
        current_shift_id = excluded.current_shift_id,
        updated_at = excluded.updated_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (t, json) => [
      t.id,
      t.businessId,
      t.branchId,
      t.code,
      t.name,
      t.status,
      t.assignedCashierUserId || null,
      t.currentShiftId || null,
      t.createdAt,
      t.updatedAt || t.createdAt,
      json,
    ],
  });

  syncTableIncremental({
    db,
    tableName: 'biz_categories',
    items: state.categories,
    getId: (c) => c.id,
    upsertSql: `
      INSERT INTO biz_categories (id, business_id, name, payload_json)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        business_id = excluded.business_id,
        name = excluded.name,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (c, json) => [c.id, c.businessId, c.name, json],
  });

  syncTableIncremental({
    db,
    tableName: 'biz_products',
    items: state.products,
    getId: (p) => p.id,
    upsertSql: `
      INSERT INTO biz_products (id, business_id, category_id, sku, barcode, name, archived, created_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        business_id = excluded.business_id,
        category_id = excluded.category_id,
        sku = excluded.sku,
        barcode = excluded.barcode,
        name = excluded.name,
        archived = excluded.archived,
        created_at = excluded.created_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (p, json) => [
      p.id,
      p.businessId,
      p.categoryId,
      p.sku,
      p.barcode,
      p.name,
      p.archived ? 1 : 0,
      p.createdAt,
      json,
    ],
  });

  syncTableIncremental({
    db,
    tableName: 'biz_inventory',
    items: state.inventory,
    getId: (inv) => inv.id,
    upsertSql: `
      INSERT INTO biz_inventory (id, business_id, branch_id, product_id, variant_id, quantity_on_hand, updated_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        business_id = excluded.business_id,
        branch_id = excluded.branch_id,
        product_id = excluded.product_id,
        variant_id = excluded.variant_id,
        quantity_on_hand = excluded.quantity_on_hand,
        updated_at = excluded.updated_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (inv, json) => [
      inv.id,
      inv.businessId,
      inv.branchId,
      inv.productId,
      inv.variantId,
      inv.quantityOnHand,
      inv.updatedAt,
      json,
    ],
  });

  // Append-only: never truncate or silently delete stock movement ledger
  syncTableIncremental({
    db,
    tableName: 'biz_stock_movements',
    items: state.stockMovements,
    getId: (m) => m.id,
    appendOnly: true,
    upsertSql: `
      INSERT OR IGNORE INTO biz_stock_movements (id, business_id, branch_id, product_id, type, created_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `,
    buildUpsertParams: (m, json) => [
      m.id,
      m.businessId,
      m.branchId,
      m.productId,
      m.type,
      m.createdAt,
      json,
    ],
  });

  syncTableIncremental({
    db,
    tableName: 'biz_stock_transfers',
    items: state.stockTransfers,
    getId: (t) => t.id,
    upsertSql: `
      INSERT INTO biz_stock_transfers (id, transfer_number, business_id, from_branch_id, to_branch_id, status, created_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        transfer_number = excluded.transfer_number,
        business_id = excluded.business_id,
        from_branch_id = excluded.from_branch_id,
        to_branch_id = excluded.to_branch_id,
        status = excluded.status,
        created_at = excluded.created_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (t, json) => [
      t.id,
      t.transferNumber,
      t.businessId,
      t.fromBranchId,
      t.toBranchId,
      t.status,
      t.createdAt,
      json,
    ],
  });

  syncTableIncremental({
    db,
    tableName: 'biz_stock_counts',
    items: state.stockCounts,
    getId: (sc) => sc.id,
    upsertSql: `
      INSERT INTO biz_stock_counts (id, count_number, business_id, branch_id, status, created_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        count_number = excluded.count_number,
        business_id = excluded.business_id,
        branch_id = excluded.branch_id,
        status = excluded.status,
        created_at = excluded.created_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (sc, json) => [
      sc.id,
      sc.countNumber,
      sc.businessId,
      sc.branchId,
      sc.status,
      sc.createdAt,
      json,
    ],
  });

  syncTableIncremental({
    db,
    tableName: 'biz_suppliers',
    items: state.suppliers,
    getId: (s) => s.id,
    upsertSql: `
      INSERT INTO biz_suppliers (id, business_id, name, created_at, payload_json)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        business_id = excluded.business_id,
        name = excluded.name,
        created_at = excluded.created_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (s, json) => [s.id, s.businessId, s.name, s.createdAt, json],
  });

  syncTableIncremental({
    db,
    tableName: 'biz_purchase_orders',
    items: state.purchaseOrders,
    getId: (po) => po.id,
    upsertSql: `
      INSERT INTO biz_purchase_orders (id, po_number, business_id, branch_id, supplier_id, status, created_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        po_number = excluded.po_number,
        business_id = excluded.business_id,
        branch_id = excluded.branch_id,
        supplier_id = excluded.supplier_id,
        status = excluded.status,
        created_at = excluded.created_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (po, json) => [
      po.id,
      po.poNumber,
      po.businessId,
      po.branchId,
      po.supplierId,
      po.status,
      po.createdAt,
      json,
    ],
  });

  syncTableIncremental({
    db,
    tableName: 'biz_supplier_payments',
    items: state.supplierPayments,
    getId: (sp) => sp.id,
    upsertSql: `
      INSERT INTO biz_supplier_payments (id, business_id, supplier_id, created_at, payload_json)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        business_id = excluded.business_id,
        supplier_id = excluded.supplier_id,
        created_at = excluded.created_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (sp, json) => [
      sp.id,
      sp.businessId,
      sp.supplierId,
      sp.createdAt,
      json,
    ],
  });

  syncTableIncremental({
    db,
    tableName: 'biz_customers',
    items: state.customers,
    getId: (c) => c.id,
    upsertSql: `
      INSERT INTO biz_customers (id, business_id, name, created_at, payload_json)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        business_id = excluded.business_id,
        name = excluded.name,
        created_at = excluded.created_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (c, json) => [c.id, c.businessId, c.name, c.createdAt, json],
  });

  syncTableIncremental({
    db,
    tableName: 'biz_credit_repayments',
    items: state.creditRepayments ?? [],
    getId: (r) => r.id,
    upsertSql: `
      INSERT INTO biz_credit_repayments (id, business_id, customer_id, created_at, payload_json)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        business_id = excluded.business_id,
        customer_id = excluded.customer_id,
        created_at = excluded.created_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (r, json) => [r.id, r.businessId, r.customerId, r.createdAt, json],
  });

  syncTableIncremental({
    db,
    tableName: 'biz_shifts',
    items: state.shifts,
    getId: (sh) => sh.id,
    upsertSql: `
      INSERT INTO biz_shifts (id, business_id, branch_id, status, opened_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        business_id = excluded.business_id,
        branch_id = excluded.branch_id,
        status = excluded.status,
        opened_at = excluded.opened_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (sh, json) => [
      sh.id,
      sh.businessId,
      sh.branchId,
      sh.status,
      sh.openedAt,
      json,
    ],
  });

  syncTableIncremental({
    db,
    tableName: 'biz_attendance',
    items: state.attendance,
    getId: (a) => a.id,
    upsertSql: `
      INSERT INTO biz_attendance (id, business_id, branch_id, user_id, clock_in_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        business_id = excluded.business_id,
        branch_id = excluded.branch_id,
        user_id = excluded.user_id,
        clock_in_at = excluded.clock_in_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (a, json) => [
      a.id,
      a.businessId,
      a.branchId,
      a.userId,
      a.clockInAt,
      json,
    ],
  });

  syncTableIncremental({
    db,
    tableName: 'biz_expenses',
    items: state.expenses,
    getId: (ex) => ex.id,
    upsertSql: `
      INSERT INTO biz_expenses (id, business_id, branch_id, expense_date, created_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        business_id = excluded.business_id,
        branch_id = excluded.branch_id,
        expense_date = excluded.expense_date,
        created_at = excluded.created_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (ex, json) => [
      ex.id,
      ex.businessId,
      ex.branchId,
      ex.expenseDate,
      ex.createdAt,
      json,
    ],
  });

  syncTableIncremental({
    db,
    tableName: 'biz_sales',
    items: state.sales,
    getId: (sl) => sl.id,
    upsertSql: `
      INSERT INTO biz_sales (id, idempotency_key, receipt_number, business_id, branch_id, shift_id, cashier_user_id, customer_id, status, total_tzs, created_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        idempotency_key = excluded.idempotency_key,
        receipt_number = excluded.receipt_number,
        business_id = excluded.business_id,
        branch_id = excluded.branch_id,
        shift_id = excluded.shift_id,
        cashier_user_id = excluded.cashier_user_id,
        customer_id = excluded.customer_id,
        status = excluded.status,
        total_tzs = excluded.total_tzs,
        created_at = excluded.created_at,
        payload_json = excluded.payload_json
    `,
    buildUpsertParams: (sl, json) => [
      sl.id,
      sl.idempotencyKey,
      sl.receiptNumber,
      sl.businessId,
      sl.branchId,
      sl.shiftId,
      sl.cashierUserId,
      sl.customerId,
      sl.status,
      sl.totalTzs,
      sl.createdAt,
      json,
    ],
  });

  // Append-only: never truncate or silently delete business audit history
  syncTableIncremental({
    db,
    tableName: 'biz_audit_logs',
    items: state.auditLogs,
    getId: (l) => l.id,
    appendOnly: true,
    upsertSql: `
      INSERT OR IGNORE INTO biz_audit_logs (id, timestamp, business_id, branch_id, action, payload_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `,
    buildUpsertParams: (l, json) => [
      l.id,
      l.timestamp,
      l.businessId,
      l.branchId,
      l.action,
      json,
    ],
  });

  db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)`).run(
    'lastPosSyncAt',
    state.lastPosSyncAt || ''
  );
  const curBizVerRow = db
    .prepare(`SELECT value FROM app_meta WHERE key = 'businessVersion'`)
    .get() as { value?: string } | undefined;
  const nextBizVer = (curBizVerRow?.value ? Number(curBizVerRow.value) : 0) + 1;
  db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('businessVersion', ?)`).run(
    String(nextBizVer)
  );
}

function seedIfEmpty(db: DatabaseSync): void {
  if (process.env.NODE_ENV === 'production') {
    return;
  }
  const demoPurgedRow = db
    .prepare(`SELECT value FROM app_meta WHERE key = 'demoPurged'`)
    .get() as { value?: string } | undefined;
  if (demoPurgedRow?.value === 'true') {
    return;
  }
  const initialSeedRow = db
    .prepare(`SELECT value FROM app_meta WHERE key = 'initialSeedDone'`)
    .get() as { value?: string } | undefined;
  if (initialSeedRow?.value === 'true') {
    return;
  }
  const existingUsersRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM app_users`)
    .get() as { cnt: number };
  if (existingUsersRow.cnt > 0) {
    db.prepare(
      `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('initialSeedDone', 'true')`
    ).run();
    return;
  }

  const row = db
    .prepare(`SELECT COUNT(*) AS cnt FROM money_branches`)
    .get() as { cnt: number };
  if (row.cnt === 0) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      seedUsers(db);
      writeMoneyStateToDb(
        db,
        JSON.parse(JSON.stringify(INITIAL_DEMO_STATE)) as AvalonAppState,
        { isDemoReset: true }
      );
      writeBusinessStateToDb(
        db,
        JSON.parse(JSON.stringify(INITIAL_BUSINESS_STATE)) as BusinessAppState,
        { isDemoReset: true }
      );
      db.prepare(
        `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('initialSeedDone', 'true')`
      ).run();
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  } else {
    const bizCount = db
      .prepare(`SELECT COUNT(*) AS cnt FROM biz_businesses`)
      .get() as { cnt: number };
    if (bizCount.cnt === 0) {
      db.exec('BEGIN IMMEDIATE;');
      try {
        seedUsers(db);
        writeBusinessStateToDb(
          db,
          JSON.parse(JSON.stringify(INITIAL_BUSINESS_STATE)) as BusinessAppState,
          { isDemoReset: true }
        );
        db.prepare(
          `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('initialSeedDone', 'true')`
        ).run();
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    }
  }
}

function parseRows<T>(db: DatabaseSync, sql: string): T[] {
  const rows = db.prepare(sql).all() as Array<{ payload_json: string }>;
  return rows.map((r) => JSON.parse(r.payload_json) as T);
}

export function getStoredUsers(): StoredUserAuthRecord[] {
  const db = ensureDb();
  const rows = db
    .prepare(
      `SELECT salt, code_hash, profile_json, is_demo_account, tokens_valid_after, active, created_by, created_at FROM app_users`
    )
    .all() as Array<{
    salt: string;
    code_hash: string;
    profile_json: string;
    is_demo_account: number;
    tokens_valid_after: number;
    active: number;
    created_by: string | null;
    created_at: string | null;
  }>;
  return rows.map((r) => {
    const profile = JSON.parse(r.profile_json) as UserAccount;
    if (r.active === 0 && profile.active !== false) {
      profile.active = false;
    }
    return {
      profile,
      salt: r.salt,
      codeHash: r.code_hash,
      isDemoAccount: Boolean(r.is_demo_account),
      tokensValidAfterMs: Number(r.tokens_valid_after || 0),
      createdBy: r.created_by ?? null,
      createdAt: r.created_at ?? null,
    };
  });
}

export function findStoredUserById(id: string): StoredUserAuthRecord | null {
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT salt, code_hash, profile_json, is_demo_account, tokens_valid_after, active, created_by, created_at FROM app_users WHERE id = ?`
    )
    .get(id) as
    | {
        salt: string;
        code_hash: string;
        profile_json: string;
        is_demo_account: number;
        tokens_valid_after: number;
        active: number;
        created_by: string | null;
        created_at: string | null;
      }
    | undefined;
  if (!row) return null;
  const profile = JSON.parse(row.profile_json) as UserAccount;
  if (row.active === 0 && profile.active !== false) {
    profile.active = false;
  }
  return {
    profile,
    salt: row.salt,
    codeHash: row.code_hash,
    isDemoAccount: Boolean(row.is_demo_account),
    tokensValidAfterMs: Number(row.tokens_valid_after || 0),
    createdBy: row.created_by ?? null,
    createdAt: row.created_at ?? null,
  };
}

export function countNonDemoOwners(): number {
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM app_users WHERE role = 'OWNER' AND is_demo_account = 0 AND active = 1`
    )
    .get() as { cnt: number };
  return Number(row?.cnt || 0);
}

export function upsertStoredUser(
  profile: UserAccount,
  accessCode?: string,
  options: { isDemoAccount?: boolean; createdBy?: string | null } = {}
): UserAccount {
  const db = ensureDb();
  const clean = sanitizeUserProfile(profile);
  const existing = db
    .prepare(
      `SELECT salt, code_hash, is_demo_account, tokens_valid_after, created_by, created_at FROM app_users WHERE id = ?`
    )
    .get(clean.id) as
    | {
        salt: string;
        code_hash: string;
        is_demo_account: number;
        tokens_valid_after: number;
        created_by: string | null;
        created_at: string | null;
      }
    | undefined;

  let salt = existing?.salt || '';
  let codeHash = existing?.code_hash || '';
  let isDemoAccount =
    options.isDemoAccount !== undefined
      ? options.isDemoAccount
        ? 1
        : 0
      : existing?.is_demo_account ?? 0;

  if (accessCode && accessCode.trim()) {
    const hashed = hashAccessCode(accessCode);
    salt = hashed.salt;
    codeHash = hashed.codeHash;
    if (options.isDemoAccount === undefined) {
      isDemoAccount = 0;
    }
  } else if (!existing) {
    const hashed = hashAccessCode(crypto.randomBytes(16).toString('hex'));
    salt = hashed.salt;
    codeHash = hashed.codeHash;
    isDemoAccount = 0;
  }

  const nowIso = new Date().toISOString();
  const validAfter = existing?.tokens_valid_after ?? 0;
  const activeInt = clean.active === false ? 0 : 1;
  const createdBy = existing ? existing.created_by : (options.createdBy ?? null);
  const createdAt = existing?.created_at || nowIso;

  // Use ON CONFLICT DO UPDATE (never INSERT OR REPLACE) so MFA/session/revocation FKs stay intact
  db.prepare(`
    INSERT INTO app_users (
      id, email, role, business_id, salt, code_hash, profile_json,
      is_demo_account, tokens_valid_after, updated_at, active, created_by, created_at,
      dob, id_type, id_number, address, region
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      email = excluded.email,
      role = excluded.role,
      business_id = excluded.business_id,
      salt = excluded.salt,
      code_hash = excluded.code_hash,
      profile_json = excluded.profile_json,
      is_demo_account = excluded.is_demo_account,
      tokens_valid_after = excluded.tokens_valid_after,
      updated_at = excluded.updated_at,
      active = excluded.active,
      dob = excluded.dob,
      id_type = excluded.id_type,
      id_number = excluded.id_number,
      address = excluded.address,
      region = excluded.region
  `).run(
    clean.id,
    clean.email.toLowerCase(),
    clean.role,
    clean.businessId || null,
    salt,
    codeHash,
    JSON.stringify(clean),
    isDemoAccount,
    validAfter,
    nowIso,
    activeInt,
    createdBy,
    createdAt,
    clean.dob || '',
    clean.idType || 'NIDA',
    clean.idNumber || '',
    clean.address || '',
    clean.region || 'Dar es Salaam'
  );
  return clean;
}

export function setUserTokensValidAfter(userId: string, validAfterMs: number): void {
  const db = ensureDb();
  db.prepare(
    `UPDATE app_users SET tokens_valid_after = ?, updated_at = ? WHERE id = ?`
  ).run(validAfterMs, new Date().toISOString(), userId);
}

export function isTokenJtiRevoked(jti: string): boolean {
  const db = ensureDb();
  const row = db
    .prepare(`SELECT jti FROM auth_revoked_tokens WHERE jti = ?`)
    .get(jti) as { jti?: string } | undefined;
  return Boolean(row?.jti);
}

export function revokeTokenJti(params: {
  jti: string;
  userId: string;
  expiresAtMs: number;
  reason: string;
}): void {
  const db = ensureDb();
  const nowMs = Date.now();
  db.prepare(`DELETE FROM auth_revoked_tokens WHERE expires_at < ?`).run(nowMs);
  db.prepare(`
    INSERT OR IGNORE INTO auth_revoked_tokens (jti, user_id, expires_at, revoked_at, reason)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    params.jti,
    params.userId,
    params.expiresAtMs,
    new Date().toISOString(),
    params.reason
  );
}

function mapAuthSessionRow(r: {
  sid: string;
  user_id: string;
  device_id: string;
  device_label: string;
  ip_address: string;
  created_at: string;
  last_seen_at: string;
  expires_at: number;
  revoked_at: string | null;
  revoked_reason: string | null;
}): AuthSessionRecord {
  return {
    sid: r.sid,
    userId: r.user_id,
    deviceId: r.device_id,
    deviceLabel: r.device_label,
    ipAddress: r.ip_address,
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at,
    expiresAt: Number(r.expires_at),
    revokedAt: r.revoked_at ?? null,
    revokedReason: r.revoked_reason ?? null,
  };
}

export function sanitizeDeviceIdForStorage(raw: unknown, fallback = 'DEV-UNKNOWN'): string {
  const candidate = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (/^DEV-[A-Z0-9-]{4,36}$/.test(candidate)) {
    return candidate;
  }
  const cleanFallback = fallback.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (cleanFallback.length >= 4 && cleanFallback.length <= 40) {
    return cleanFallback;
  }
  return 'DEV-UNKNOWN';
}

export function sanitizeDeviceLabelForStorage(raw: unknown): string {
  const clean = (typeof raw === 'string' ? raw : '')
    .replace(/[\r\n\t\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean ? clean.slice(0, 120) : 'Unknown Device';
}

export function createAuthSession(params: {
  sid?: string;
  userId: string;
  deviceId: string;
  deviceLabel: string;
  ipAddress: string;
  expiresAtMs: number;
  createdAt?: string;
}): AuthSessionRecord {
  const db = ensureDb();
  const nowMs = Date.now();
  // Clean up clearly expired historical sessions beyond 24h grace
  db.prepare(`DELETE FROM auth_sessions WHERE expires_at < ?`).run(
    nowMs - 24 * 60 * 60 * 1000
  );

  const sid = (params.sid || crypto.randomUUID()).trim();
  const createdAt = params.createdAt || new Date(nowMs).toISOString();
  const deviceId = sanitizeDeviceIdForStorage(params.deviceId);
  const deviceLabel = sanitizeDeviceLabelForStorage(params.deviceLabel);
  const ipAddress = sanitizeDeviceLabelForStorage(params.ipAddress || 'unknown').slice(0, 64);

  db.prepare(`
    INSERT INTO auth_sessions (
      sid, user_id, device_id, device_label, ip_address,
      created_at, last_seen_at, expires_at, revoked_at, revoked_reason
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)
  `).run(
    sid,
    params.userId,
    deviceId,
    deviceLabel,
    ipAddress,
    createdAt,
    createdAt,
    params.expiresAtMs
  );

  return {
    sid,
    userId: params.userId,
    deviceId,
    deviceLabel,
    ipAddress,
    createdAt,
    lastSeenAt: createdAt,
    expiresAt: params.expiresAtMs,
    revokedAt: null,
    revokedReason: null,
  };
}

export function findAuthSessionBySid(sid: string): AuthSessionRecord | null {
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT sid, user_id, device_id, device_label, ip_address, created_at, last_seen_at, expires_at, revoked_at, revoked_reason FROM auth_sessions WHERE sid = ?`
    )
    .get(sid) as
    | {
        sid: string;
        user_id: string;
        device_id: string;
        device_label: string;
        ip_address: string;
        created_at: string;
        last_seen_at: string;
        expires_at: number;
        revoked_at: string | null;
        revoked_reason: string | null;
      }
    | undefined;
  return row ? mapAuthSessionRow(row) : null;
}

export function listUserAuthSessions(
  userId: string,
  options: { includeRevoked?: boolean; nowMs?: number } = {}
): AuthSessionRecord[] {
  const db = ensureDb();
  const nowMs = options.nowMs ?? Date.now();
  const sql = options.includeRevoked
    ? `SELECT sid, user_id, device_id, device_label, ip_address, created_at, last_seen_at, expires_at, revoked_at, revoked_reason FROM auth_sessions WHERE user_id = ? ORDER BY last_seen_at DESC`
    : `SELECT sid, user_id, device_id, device_label, ip_address, created_at, last_seen_at, expires_at, revoked_at, revoked_reason FROM auth_sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY last_seen_at DESC`;
  const rows = (
    options.includeRevoked
      ? db.prepare(sql).all(userId)
      : db.prepare(sql).all(userId, nowMs)
  ) as Array<{
    sid: string;
    user_id: string;
    device_id: string;
    device_label: string;
    ip_address: string;
    created_at: string;
    last_seen_at: string;
    expires_at: number;
    revoked_at: string | null;
    revoked_reason: string | null;
  }>;
  return rows.map(mapAuthSessionRow);
}

export function touchAuthSessionLastSeen(
  sid: string,
  options: { minIntervalMs?: number; nowMs?: number; ipAddress?: string } = {}
): boolean {
  const db = ensureDb();
  const nowMs = options.nowMs ?? Date.now();
  const minIntervalMs = options.minIntervalMs ?? 60_000;
  const existing = db
    .prepare(
      `SELECT last_seen_at, revoked_at FROM auth_sessions WHERE sid = ?`
    )
    .get(sid) as { last_seen_at: string; revoked_at: string | null } | undefined;
  if (!existing || existing.revoked_at !== null) {
    return false;
  }
  const lastMs = Date.parse(existing.last_seen_at);
  if (minIntervalMs > 0 && Number.isFinite(lastMs) && nowMs - lastMs < minIntervalMs) {
    return false;
  }
  const nowIso = new Date(nowMs).toISOString();
  if (options.ipAddress) {
    const cleanIp = sanitizeDeviceLabelForStorage(options.ipAddress).slice(0, 64);
    db.prepare(
      `UPDATE auth_sessions SET last_seen_at = ?, ip_address = ? WHERE sid = ? AND revoked_at IS NULL`
    ).run(nowIso, cleanIp, sid);
  } else {
    db.prepare(
      `UPDATE auth_sessions SET last_seen_at = ? WHERE sid = ? AND revoked_at IS NULL`
    ).run(nowIso, sid);
  }
  return true;
}

export function revokeAuthSessionBySid(sid: string, reason: string): boolean {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  const cleanReason = sanitizeDeviceLabelForStorage(reason || 'REVOKED').slice(0, 64);
  const res = db
    .prepare(
      `UPDATE auth_sessions SET revoked_at = ?, revoked_reason = ? WHERE sid = ? AND revoked_at IS NULL`
    )
    .run(nowIso, cleanReason, sid);
  return Number(res.changes || 0) > 0;
}

export function revokeAllUserAuthSessions(
  userId: string,
  reason: string,
  options: { exceptSid?: string } = {}
): number {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  const cleanReason = sanitizeDeviceLabelForStorage(reason || 'REVOKE_ALL').slice(0, 64);
  const res = options.exceptSid
    ? db
        .prepare(
          `UPDATE auth_sessions SET revoked_at = ?, revoked_reason = ? WHERE user_id = ? AND revoked_at IS NULL AND sid <> ?`
        )
        .run(nowIso, cleanReason, userId, options.exceptSid)
    : db
        .prepare(
          `UPDATE auth_sessions SET revoked_at = ?, revoked_reason = ? WHERE user_id = ? AND revoked_at IS NULL`
        )
        .run(nowIso, cleanReason, userId);
  return Number(res.changes || 0);
}

export function purgeExpiredAuthSessions(nowMs = Date.now()): number {
  const db = ensureDb();
  const res = db
    .prepare(`DELETE FROM auth_sessions WHERE expires_at < ?`)
    .run(nowMs);
  return Number(res.changes || 0);
}

export function saveWebAuthnChallenge(params: {
  challenge: string;
  purpose: 'REGISTER' | 'LOGIN';
  userId?: string | null;
  rpId: string;
  ttlMs?: number;
}): WebAuthnChallengeRecord {
  const db = ensureDb();
  const nowMs = Date.now();
  db.prepare(`DELETE FROM webauthn_challenges WHERE expires_at <= ?`).run(nowMs);
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = nowMs + (params.ttlMs ?? 5 * 60_000);
  db.prepare(`
    INSERT OR REPLACE INTO webauthn_challenges (
      challenge, purpose, user_id, rp_id, expires_at, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    params.challenge,
    params.purpose,
    params.userId ?? null,
    params.rpId,
    expiresAt,
    createdAt
  );
  return {
    challenge: params.challenge,
    purpose: params.purpose,
    userId: params.userId ?? null,
    rpId: params.rpId,
    expiresAt,
    createdAt,
  };
}

export function consumeWebAuthnChallenge(
  challenge: string,
  purpose: 'REGISTER' | 'LOGIN'
): WebAuthnChallengeRecord | null {
  const db = ensureDb();
  const nowMs = Date.now();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const row = db
      .prepare(
        `SELECT challenge, purpose, user_id, rp_id, expires_at, created_at FROM webauthn_challenges WHERE challenge = ? AND purpose = ?`
      )
      .get(challenge, purpose) as
      | {
          challenge: string;
          purpose: 'REGISTER' | 'LOGIN';
          user_id: string | null;
          rp_id: string;
          expires_at: number;
          created_at: string;
        }
      | undefined;
    db.prepare(`DELETE FROM webauthn_challenges WHERE challenge = ?`).run(challenge);
    db.exec('COMMIT;');
    if (!row || row.expires_at <= nowMs) return null;
    return {
      challenge: row.challenge,
      purpose: row.purpose,
      userId: row.user_id,
      rpId: row.rp_id,
      expiresAt: row.expires_at,
      createdAt: row.created_at,
    };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

function mapWebAuthnCredentialRow(row: {
  credential_id: string;
  user_id: string;
  public_key_spki_b64: string;
  alg: number;
  sign_count: number;
  device_label: string;
  transports_json: string;
  created_at: string;
  last_used_at: string | null;
}): WebAuthnCredentialRecord {
  let transports: string[] = [];
  try {
    const parsed = JSON.parse(row.transports_json);
    if (Array.isArray(parsed)) {
      transports = parsed.filter((t): t is string => typeof t === 'string');
    }
  } catch {
    transports = [];
  }
  return {
    credentialId: row.credential_id,
    userId: row.user_id,
    publicKeySpkiB64: row.public_key_spki_b64,
    alg: row.alg,
    signCount: row.sign_count,
    deviceLabel: row.device_label,
    transports,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
  };
}

export function saveWebAuthnCredential(params: {
  credentialId: string;
  userId: string;
  publicKeySpkiB64: string;
  alg: number;
  signCount: number;
  deviceLabel: string;
  transports?: string[];
}): WebAuthnCredentialRecord {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  const cleanLabel = sanitizeDeviceLabelForStorage(params.deviceLabel || 'Biometric Passkey');
  const transports = Array.isArray(params.transports)
    ? params.transports.filter((t): t is string => typeof t === 'string').slice(0, 8)
    : [];
  db.prepare(`
    INSERT OR REPLACE INTO webauthn_credentials (
      credential_id, user_id, public_key_spki_b64, alg, sign_count,
      device_label, transports_json, created_at, last_used_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
  `).run(
    params.credentialId,
    params.userId,
    params.publicKeySpkiB64,
    params.alg,
    Math.max(0, Math.floor(params.signCount)),
    cleanLabel,
    JSON.stringify(transports),
    nowIso
  );
  return {
    credentialId: params.credentialId,
    userId: params.userId,
    publicKeySpkiB64: params.publicKeySpkiB64,
    alg: params.alg,
    signCount: Math.max(0, Math.floor(params.signCount)),
    deviceLabel: cleanLabel,
    transports,
    createdAt: nowIso,
    lastUsedAt: null,
  };
}

export function listUserWebAuthnCredentials(userId: string): WebAuthnCredentialRecord[] {
  const db = ensureDb();
  const rows = db
    .prepare(
      `SELECT credential_id, user_id, public_key_spki_b64, alg, sign_count, device_label, transports_json, created_at, last_used_at FROM webauthn_credentials WHERE user_id = ? ORDER BY created_at DESC`
    )
    .all(userId) as Array<{
    credential_id: string;
    user_id: string;
    public_key_spki_b64: string;
    alg: number;
    sign_count: number;
    device_label: string;
    transports_json: string;
    created_at: string;
    last_used_at: string | null;
  }>;
  return rows.map(mapWebAuthnCredentialRow);
}

export function findWebAuthnCredentialById(
  credentialId: string
): WebAuthnCredentialRecord | null {
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT credential_id, user_id, public_key_spki_b64, alg, sign_count, device_label, transports_json, created_at, last_used_at FROM webauthn_credentials WHERE credential_id = ?`
    )
    .get(credentialId) as
    | {
        credential_id: string;
        user_id: string;
        public_key_spki_b64: string;
        alg: number;
        sign_count: number;
        device_label: string;
        transports_json: string;
        created_at: string;
        last_used_at: string | null;
      }
    | undefined;
  return row ? mapWebAuthnCredentialRow(row) : null;
}

export function updateWebAuthnCredentialSignCount(
  credentialId: string,
  signCount: number
): void {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  db.prepare(
    `UPDATE webauthn_credentials SET sign_count = ?, last_used_at = ? WHERE credential_id = ?`
  ).run(Math.max(0, Math.floor(signCount)), nowIso, credentialId);
}

export function deleteUserWebAuthnCredential(
  userId: string,
  credentialId: string
): boolean {
  const db = ensureDb();
  const res = db
    .prepare(`DELETE FROM webauthn_credentials WHERE credential_id = ? AND user_id = ?`)
    .run(credentialId, userId);
  return Number(res.changes || 0) > 0;
}

export function getLoginAttemptRecord(attemptKey: string): LoginAttemptRecord | null {
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT attempt_key, failed_count, first_failed_at, last_attempt_at, locked_until FROM auth_login_attempts WHERE attempt_key = ?`
    )
    .get(attemptKey) as
    | {
        attempt_key: string;
        failed_count: number;
        first_failed_at: number;
        last_attempt_at: number;
        locked_until: number;
      }
    | undefined;
  if (!row) return null;
  return {
    attemptKey: row.attempt_key,
    failedCount: row.failed_count,
    firstFailedAt: row.first_failed_at,
    lastAttemptAt: row.last_attempt_at,
    lockedUntil: row.locked_until,
  };
}

export function saveLoginAttemptRecord(rec: LoginAttemptRecord): void {
  const db = ensureDb();
  db.prepare(`
    INSERT INTO auth_login_attempts (
      attempt_key, failed_count, first_failed_at, last_attempt_at, locked_until
    )
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(attempt_key) DO UPDATE SET
      failed_count = excluded.failed_count,
      first_failed_at = excluded.first_failed_at,
      last_attempt_at = excluded.last_attempt_at,
      locked_until = excluded.locked_until
  `).run(
    rec.attemptKey,
    rec.failedCount,
    rec.firstFailedAt,
    rec.lastAttemptAt,
    rec.lockedUntil
  );
}

export function deleteLoginAttemptRecord(attemptKey: string): void {
  const db = ensureDb();
  db.prepare(`DELETE FROM auth_login_attempts WHERE attempt_key = ?`).run(attemptKey);
}

export function deleteLoginAttemptsForEmail(email: string): void {
  const clean = email.trim().toLowerCase();
  if (!clean) return;
  const db = ensureDb();
  const escaped = clean.replace(/[\\%_]/g, '\\$&');
  db.prepare(
    `DELETE FROM auth_login_attempts WHERE attempt_key = ? OR attempt_key LIKE ? ESCAPE '\\'`
  ).run(`acct:${clean}`, `ip_acct:%:${escaped}`);
}

export function getUserMfaRecord(userId: string): UserMfaRecord | null {
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT user_id, mfa_enabled, totp_secret_enc, recovery_codes_hash_json, verified_at, updated_at FROM auth_user_mfa WHERE user_id = ?`
    )
    .get(userId) as
    | {
        user_id: string;
        mfa_enabled: number;
        totp_secret_enc: string | null;
        recovery_codes_hash_json: string | null;
        verified_at: string | null;
        updated_at: string;
      }
    | undefined;
  if (!row) return null;
  return {
    userId: row.user_id,
    mfaEnabled: Boolean(row.mfa_enabled),
    totpSecretEnc: row.totp_secret_enc,
    recoveryCodesHashJson: row.recovery_codes_hash_json,
    verifiedAt: row.verified_at,
    updatedAt: row.updated_at,
  };
}

export function saveUserMfaRecord(rec: UserMfaRecord): void {
  const db = ensureDb();
  db.prepare(`
    INSERT INTO auth_user_mfa (
      user_id, mfa_enabled, totp_secret_enc, recovery_codes_hash_json, verified_at, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      mfa_enabled = excluded.mfa_enabled,
      totp_secret_enc = excluded.totp_secret_enc,
      recovery_codes_hash_json = excluded.recovery_codes_hash_json,
      verified_at = excluded.verified_at,
      updated_at = excluded.updated_at
  `).run(
    rec.userId,
    rec.mfaEnabled ? 1 : 0,
    rec.totpSecretEnc,
    rec.recoveryCodesHashJson,
    rec.verifiedAt,
    rec.updatedAt
  );
}

export function createSqliteVacuumSnapshot(destPath: string): void {
  const db = ensureDb();
  const escaped = destPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}';`);
}

export function recordBackupHistory(rec: BackupHistoryRecord): void {
  const db = ensureDb();
  db.prepare(`
    INSERT INTO backup_history (
      id, created_at, backup_type, encrypted, checksum_sha256,
      file_name, size_bytes, off_site_target, status, verified_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      off_site_target = excluded.off_site_target,
      status = excluded.status,
      verified_at = excluded.verified_at
  `).run(
    rec.id,
    rec.createdAt,
    rec.backupType,
    rec.encrypted ? 1 : 0,
    rec.checksumSha256,
    rec.fileName,
    rec.sizeBytes,
    rec.offSiteTarget,
    rec.status,
    rec.verifiedAt
  );
}

export function listBackupHistory(limit = 50): BackupHistoryRecord[] {
  const db = ensureDb();
  const rows = db
    .prepare(
      `SELECT id, created_at, backup_type, encrypted, checksum_sha256, file_name, size_bytes, off_site_target, status, verified_at FROM backup_history ORDER BY created_at DESC LIMIT ?`
    )
    .all(limit) as Array<{
    id: string;
    created_at: string;
    backup_type: 'SCHEDULED' | 'MANUAL' | 'PRE_RESTORE';
    encrypted: number;
    checksum_sha256: string;
    file_name: string;
    size_bytes: number;
    off_site_target: string | null;
    status: 'CREATED' | 'VERIFIED' | 'FAILED';
    verified_at: string | null;
  }>;
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.created_at,
    backupType: r.backup_type,
    encrypted: Boolean(r.encrypted),
    checksumSha256: r.checksum_sha256,
    fileName: r.file_name,
    sizeBytes: r.size_bytes,
    offSiteTarget: r.off_site_target,
    status: r.status,
    verifiedAt: r.verified_at,
  }));
}

export function getBackupHistoryById(id: string): BackupHistoryRecord | null {
  const db = ensureDb();
  const r = db
    .prepare(
      `SELECT id, created_at, backup_type, encrypted, checksum_sha256, file_name, size_bytes, off_site_target, status, verified_at FROM backup_history WHERE id = ?`
    )
    .get(id) as
    | {
        id: string;
        created_at: string;
        backup_type: 'SCHEDULED' | 'MANUAL' | 'PRE_RESTORE';
        encrypted: number;
        checksum_sha256: string;
        file_name: string;
        size_bytes: number;
        off_site_target: string | null;
        status: 'CREATED' | 'VERIFIED' | 'FAILED';
        verified_at: string | null;
      }
    | undefined;
  if (!r) return null;
  return {
    id: r.id,
    createdAt: r.created_at,
    backupType: r.backup_type,
    encrypted: Boolean(r.encrypted),
    checksumSha256: r.checksum_sha256,
    fileName: r.file_name,
    sizeBytes: r.size_bytes,
    offSiteTarget: r.off_site_target,
    status: r.status,
    verifiedAt: r.verified_at,
  };
}

export function archiveOperationalLogsBefore(cutoffIso: string): {
  moneyAuditArchived: number;
  bizAuditArchived: number;
  stockMovementsArchived: number;
} {
  return withDbTransaction(() => {
    const db = ensureDb();
    const nowIso = new Date().toISOString();

    const moneyOld = db
      .prepare(`SELECT id, timestamp, branch_id, action, payload_json FROM money_audit_logs WHERE timestamp < ?`)
      .all(cutoffIso) as Array<{
      id: string;
      timestamp: string;
      branch_id: string;
      action: string;
      payload_json: string;
    }>;
    const insMoneyArch = db.prepare(`
      INSERT OR IGNORE INTO money_audit_logs_archive (id, timestamp, branch_id, action, archived_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const delMoneyOld = db.prepare(`DELETE FROM money_audit_logs WHERE id = ?`);
    for (const r of moneyOld) {
      insMoneyArch.run(r.id, r.timestamp, r.branch_id, r.action, nowIso, r.payload_json);
      delMoneyOld.run(r.id);
    }

    const bizOld = db
      .prepare(`SELECT id, timestamp, business_id, branch_id, action, payload_json FROM biz_audit_logs WHERE timestamp < ?`)
      .all(cutoffIso) as Array<{
      id: string;
      timestamp: string;
      business_id: string;
      branch_id: string;
      action: string;
      payload_json: string;
    }>;
    const insBizArch = db.prepare(`
      INSERT OR IGNORE INTO biz_audit_logs_archive (id, timestamp, business_id, branch_id, action, archived_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const delBizOld = db.prepare(`DELETE FROM biz_audit_logs WHERE id = ?`);
    for (const r of bizOld) {
      insBizArch.run(
        r.id,
        r.timestamp,
        r.business_id,
        r.branch_id,
        r.action,
        nowIso,
        r.payload_json
      );
      delBizOld.run(r.id);
    }

    const movOld = db
      .prepare(`SELECT id, business_id, branch_id, product_id, type, created_at, payload_json FROM biz_stock_movements WHERE created_at < ?`)
      .all(cutoffIso) as Array<{
      id: string;
      business_id: string;
      branch_id: string;
      product_id: string;
      type: string;
      created_at: string;
      payload_json: string;
    }>;
    const insMovArch = db.prepare(`
      INSERT OR IGNORE INTO biz_stock_movements_archive (id, business_id, branch_id, product_id, type, created_at, archived_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const delMovOld = db.prepare(`DELETE FROM biz_stock_movements WHERE id = ?`);
    for (const r of movOld) {
      insMovArch.run(
        r.id,
        r.business_id,
        r.branch_id,
        r.product_id,
        r.type,
        r.created_at,
        nowIso,
        r.payload_json
      );
      delMovOld.run(r.id);
    }

    return {
      moneyAuditArchived: moneyOld.length,
      bizAuditArchived: bizOld.length,
      stockMovementsArchived: movOld.length,
    };
  });
}

export function getDbIntegrityReport(): DbIntegrityReport {
  const db = ensureDb();
  const journalRow = db.prepare(`PRAGMA journal_mode;`).get() as {
    journal_mode?: string;
  };
  const integrityRow = db.prepare(`PRAGMA integrity_check;`).get() as {
    integrity_check?: string;
  };
  const fkViolations = db.prepare(`PRAGMA foreign_key_check;`).all();
  const migrations = (
    db
      .prepare(`SELECT version FROM schema_migrations ORDER BY applied_at ASC`)
      .all() as Array<{ version: string }>
  ).map((m) => m.version);

  const tables = (
    db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC`
      )
      .all() as Array<{ name: string }>
  ).map((t) => t.name);

  const tableCounts: Record<string, number> = {};
  for (const name of tables) {
    const row = db
      .prepare(`SELECT COUNT(*) AS cnt FROM "${name}"`)
      .get() as { cnt: number };
    tableCounts[name] = row.cnt;
  }

  return {
    dbPath: resolveDbPath(),
    journalMode: journalRow?.journal_mode || 'unknown',
    integrityCheck: integrityRow?.integrity_check || 'unknown',
    foreignKeyViolations: fkViolations.length,
    appliedMigrations: migrations,
    tableCounts,
  };
}

export function getMoneyState(): AvalonAppState {
  const db = ensureDb();
  const syncMeta = db
    .prepare(`SELECT value FROM app_meta WHERE key = 'lastSimulatedSyncAt'`)
    .get() as { value?: string } | undefined;
  return {
    branches: parseRows<Branch>(
      db,
      `SELECT payload_json FROM money_branches ORDER BY rowid ASC`
    ),
    transactions: parseRows<Transaction>(
      db,
      `SELECT payload_json FROM money_transactions ORDER BY created_at DESC`
    ),
    floatAdjustments: parseRows<FloatAdjustment>(
      db,
      `SELECT payload_json FROM money_float_adjustments ORDER BY created_at DESC`
    ),
    reconciliations: parseRows<ReconciliationRecord>(
      db,
      `SELECT payload_json FROM money_reconciliations ORDER BY created_at DESC`
    ),
    auditLogs: parseRows<AuditLogEntry>(
      db,
      `SELECT payload_json FROM money_audit_logs ORDER BY timestamp DESC`
    ),
    lastSimulatedSyncAt: syncMeta?.value ? syncMeta.value : null,
    dataSourceMode: 'DEMO_BACKEND',
  };
}

export function saveMoneyState(state: AvalonAppState): void {
  withDbTransaction(() => {
    const db = ensureDb();
    writeMoneyStateToDb(db, state);
  });
}

export function resetMoneyState(): AvalonAppState {
  return withDbTransaction(() => {
    const db = ensureDb();
    const fresh = JSON.parse(JSON.stringify(INITIAL_DEMO_STATE)) as AvalonAppState;
    writeMoneyStateToDb(db, fresh, { isDemoReset: true });
    return fresh;
  });
}

export function getBusinessState(): BusinessAppState {
  const db = ensureDb();
  const syncMeta = db
    .prepare(`SELECT value FROM app_meta WHERE key = 'lastPosSyncAt'`)
    .get() as { value?: string } | undefined;
  const users = getStoredUsers()
    .map((u) => u.profile)
    .filter((u) => u.moduleAccess === 'BUSINESS' || u.moduleAccess === 'BOTH');

  return {
    businesses: parseRows<Business>(
      db,
      `SELECT payload_json FROM biz_businesses ORDER BY created_at ASC`
    ),
    branches: parseRows<BusinessBranch>(
      db,
      `SELECT payload_json FROM biz_branches ORDER BY created_at ASC`
    ),
    terminals: parseRows<PosTerminal>(
      db,
      `SELECT payload_json FROM biz_terminals ORDER BY name ASC`
    ),
    categories: parseRows<ProductCategory>(
      db,
      `SELECT payload_json FROM biz_categories ORDER BY name ASC`
    ),
    products: parseRows<Product>(
      db,
      `SELECT payload_json FROM biz_products ORDER BY name ASC`
    ),
    inventory: parseRows<BranchInventory>(db, `SELECT payload_json FROM biz_inventory`),
    stockMovements: parseRows<StockMovement>(
      db,
      `SELECT payload_json FROM biz_stock_movements ORDER BY created_at DESC`
    ),
    stockTransfers: parseRows<StockTransfer>(
      db,
      `SELECT payload_json FROM biz_stock_transfers ORDER BY created_at DESC`
    ),
    stockCounts: parseRows<StockCount>(
      db,
      `SELECT payload_json FROM biz_stock_counts ORDER BY created_at DESC`
    ),
    suppliers: parseRows<Supplier>(
      db,
      `SELECT payload_json FROM biz_suppliers ORDER BY name ASC`
    ),
    purchaseOrders: parseRows<PurchaseOrder>(
      db,
      `SELECT payload_json FROM biz_purchase_orders ORDER BY created_at DESC`
    ),
    supplierPayments: parseRows<SupplierPayment>(
      db,
      `SELECT payload_json FROM biz_supplier_payments ORDER BY created_at DESC`
    ),
    customers: parseRows<Customer>(
      db,
      `SELECT payload_json FROM biz_customers ORDER BY name ASC`
    ),
    creditRepayments: parseRows<CustomerCreditRepayment>(
      db,
      `SELECT payload_json FROM biz_credit_repayments ORDER BY created_at DESC LIMIT 500`
    ),
    shifts: parseRows<PosShift>(
      db,
      `SELECT payload_json FROM biz_shifts ORDER BY opened_at DESC`
    ),
    attendance: parseRows<EmployeeAttendance>(
      db,
      `SELECT payload_json FROM biz_attendance ORDER BY clock_in_at DESC`
    ),
    expenses: parseRows<BusinessExpense>(
      db,
      `SELECT payload_json FROM biz_expenses ORDER BY created_at DESC`
    ),
    sales: parseRows<PosSale>(
      db,
      `SELECT payload_json FROM biz_sales ORDER BY created_at DESC`
    ),
    employees: users,
    auditLogs: parseRows<BusinessAuditLog>(
      db,
      `SELECT payload_json FROM biz_audit_logs ORDER BY timestamp DESC`
    ),
    lastPosSyncAt: syncMeta?.value ? syncMeta.value : null,
  };
}

export function saveBusinessState(state: BusinessAppState): void {
  withDbTransaction(() => {
    const db = ensureDb();
    writeBusinessStateToDb(db, state);
  });
}

export function isDemoWorkspacePurged(): boolean {
  const db = ensureDb();
  const row = db
    .prepare(`SELECT value FROM app_meta WHERE key = 'demoPurged'`)
    .get() as { value?: string } | undefined;
  return row?.value === 'true';
}

export function resetAllDemoStates(): {
  money: AvalonAppState;
  business: BusinessAppState;
} {
  return withDbTransaction(() => {
    const db = ensureDb();
    seedUsers(db);
    const freshMoney = JSON.parse(
      JSON.stringify(INITIAL_DEMO_STATE)
    ) as AvalonAppState;
    const freshBiz = JSON.parse(
      JSON.stringify(INITIAL_BUSINESS_STATE)
    ) as BusinessAppState;
    writeMoneyStateToDb(db, freshMoney, { isDemoReset: true });
    writeBusinessStateToDb(db, freshBiz, { isDemoReset: true });
    db.prepare(
      `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('demoPurged', 'false')`
    ).run();
    db.prepare(
      `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('initialSeedDone', 'true')`
    ).run();
    return { money: freshMoney, business: freshBiz };
  });
}

export function getSyncVersions(): {
  moneyVersion: number;
  businessVersion: number;
  serverTime: string;
} {
  const db = ensureDb();
  const mRow = db
    .prepare(`SELECT value FROM app_meta WHERE key = 'moneyVersion'`)
    .get() as { value?: string } | undefined;
  const bRow = db
    .prepare(`SELECT value FROM app_meta WHERE key = 'businessVersion'`)
    .get() as { value?: string } | undefined;
  return {
    moneyVersion: mRow?.value ? Number(mRow.value) : 1,
    businessVersion: bRow?.value ? Number(bRow.value) : 1,
    serverTime: new Date().toISOString(),
  };
}

export function deleteStoredUser(userId: string): boolean {
  return withDbTransaction(() => {
    const db = ensureDb();
    const res = db.prepare(`DELETE FROM app_users WHERE id = ?`).run(userId);
    return Number(res.changes || 0) > 0;
  });
}

export function purgeDemoSeedData(actorUserId: string): {
  removedDemoUsers: number;
  removedDemoBranches: number;
  removedDemoBusinesses: number;
} {
  return withDbTransaction(() => {
    const db = ensureDb();

    // 1. Remove seeded demo user accounts (preserve real accounts and current actor)
    const userRes = db
      .prepare(`DELETE FROM app_users WHERE is_demo_account = 1 AND id != ?`)
      .run(actorUserId);
    const removedDemoUsers = Number(userRes.changes || 0);

    // 2. Remove seeded Money Services demo branches and their sample records
    const demoBranchIds = INITIAL_DEMO_STATE.branches.map((b) => b.id);
    let removedDemoBranches = 0;
    if (demoBranchIds.length > 0) {
      const ph = demoBranchIds.map(() => '?').join(', ');
      const brRes = db
        .prepare(`DELETE FROM money_branches WHERE id IN (${ph})`)
        .run(...demoBranchIds);
      removedDemoBranches = Number(brRes.changes || 0);

      db.prepare(`DELETE FROM money_transactions WHERE branch_id IN (${ph})`).run(
        ...demoBranchIds
      );
      db.prepare(`DELETE FROM money_float_adjustments WHERE branch_id IN (${ph})`).run(
        ...demoBranchIds
      );
      db.prepare(`DELETE FROM money_reconciliations WHERE branch_id IN (${ph})`).run(
        ...demoBranchIds
      );
      db.prepare(
        `DELETE FROM money_audit_logs WHERE branch_id IN (${ph}) OR id LIKE 'aud-seed-%'`
      ).run(...demoBranchIds);
    }

    // 3. Remove seeded demo retail/service businesses and their child records
    const demoBizIds = INITIAL_BUSINESS_STATE.businesses.map((b) => b.id);
    let removedDemoBusinesses = 0;
    if (demoBizIds.length > 0) {
      const ph = demoBizIds.map(() => '?').join(', ');
      const bizRes = db
        .prepare(`DELETE FROM biz_businesses WHERE id IN (${ph})`)
        .run(...demoBizIds);
      removedDemoBusinesses = Number(bizRes.changes || 0);

      const childTables = [
        'biz_branches',
        'biz_terminals',
        'biz_categories',
        'biz_products',
        'biz_inventory',
        'biz_stock_movements',
        'biz_stock_transfers',
        'biz_stock_counts',
        'biz_suppliers',
        'biz_purchase_orders',
        'biz_supplier_payments',
        'biz_customers',
        'biz_credit_repayments',
        'biz_shifts',
        'biz_attendance',
        'biz_expenses',
        'biz_sales',
        'biz_audit_logs',
      ];
      for (const tbl of childTables) {
        db.prepare(`DELETE FROM ${tbl} WHERE business_id IN (${ph})`).run(
          ...demoBizIds
        );
      }
      db.prepare(`DELETE FROM print_watcher_devices WHERE business_id IN (${ph})`).run(
        ...demoBizIds
      );
    }

    // 4. Remove legacy seeded Halotel demo router if untouched
    db.prepare(
      `DELETE FROM hotspot_routers WHERE id = 'rtr-halotel-01' AND name = 'Halotel 4G Wi-Fi Router 01'`
    ).run();

    const mRow = db
      .prepare(`SELECT value FROM app_meta WHERE key = 'moneyVersion'`)
      .get() as { value?: string } | undefined;
    const bRow = db
      .prepare(`SELECT value FROM app_meta WHERE key = 'businessVersion'`)
      .get() as { value?: string } | undefined;
    db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('moneyVersion', ?)`).run(
      String((mRow?.value ? Number(mRow.value) : 0) + 1)
    );
    db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('businessVersion', ?)`).run(
      String((bRow?.value ? Number(bRow.value) : 0) + 1)
    );
    db.prepare(
      `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('demoPurged', 'true')`
    ).run();
    db.prepare(
      `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('initialSeedDone', 'true')`
    ).run();

    return {
      removedDemoUsers,
      removedDemoBranches,
      removedDemoBusinesses,
    };
  });
}

function executeFreshStartOnDb(
  db: DatabaseSync,
  actorUserId: string | null,
  mode: 'MONEY_RESET' | 'FULL_RESET'
): {
  clearedTransactions: number;
  clearedAdjustments: number;
  clearedReconciliations: number;
  resetBranches: number;
  clearedSales: number;
  zeroedInventory: number;
  removedDemoUsers: number;
  removedDemoBranches: number;
  removedDemoBusinesses: number;
  clearedPrintJobs: number;
  clearedOutboxMessages: number;
} {
  let removedDemoUsers = 0;
  let removedDemoBranches = 0;
  let removedDemoBusinesses = 0;

  if (mode === 'FULL_RESET') {
    const userRes = actorUserId
      ? db
          .prepare(`DELETE FROM app_users WHERE is_demo_account = 1 AND id != ?`)
          .run(actorUserId)
      : db.prepare(`DELETE FROM app_users WHERE is_demo_account = 1`).run();
    removedDemoUsers = Number(userRes.changes || 0);

    const demoBranchIds = INITIAL_DEMO_STATE.branches.map((b) => b.id);
    if (demoBranchIds.length > 0) {
      const ph = demoBranchIds.map(() => '?').join(', ');
      const brRes = db
        .prepare(`DELETE FROM money_branches WHERE id IN (${ph})`)
        .run(...demoBranchIds);
      removedDemoBranches = Number(brRes.changes || 0);
    }

    const demoBizIds = INITIAL_BUSINESS_STATE.businesses.map((b) => b.id);
    if (demoBizIds.length > 0) {
      const ph = demoBizIds.map(() => '?').join(', ');
      const bizRes = db
        .prepare(`DELETE FROM biz_businesses WHERE id IN (${ph})`)
        .run(...demoBizIds);
      removedDemoBusinesses = Number(bizRes.changes || 0);

      const childTables = [
        'biz_branches',
        'biz_terminals',
        'biz_categories',
        'biz_products',
        'biz_inventory',
        'biz_stock_movements',
        'biz_stock_transfers',
        'biz_stock_counts',
        'biz_suppliers',
        'biz_purchase_orders',
        'biz_supplier_payments',
        'biz_customers',
        'biz_credit_repayments',
        'biz_shifts',
        'biz_attendance',
        'biz_expenses',
        'biz_sales',
        'biz_audit_logs',
      ];
      for (const tbl of childTables) {
        db.prepare(`DELETE FROM ${tbl} WHERE business_id IN (${ph})`).run(...demoBizIds);
      }
      db.prepare(`DELETE FROM print_watcher_devices WHERE business_id IN (${ph})`).run(
        ...demoBizIds
      );
    }

    db.prepare(
      `DELETE FROM hotspot_routers WHERE id = 'rtr-halotel-01' AND name = 'Halotel 4G Wi-Fi Router 01'`
    ).run();
  }

  // Always wipe all Money Services transactions, float adjustments, reconciliations & audit logs
  const clearedTransactions = Number(
    db.prepare(`DELETE FROM money_transactions`).run().changes || 0
  );
  const clearedAdjustments = Number(
    db.prepare(`DELETE FROM money_float_adjustments`).run().changes || 0
  );
  const clearedReconciliations = Number(
    db.prepare(`DELETE FROM money_reconciliations`).run().changes || 0
  );
  db.prepare(`DELETE FROM money_audit_logs`).run();
  db.prepare(`DELETE FROM money_audit_logs_archive`).run();

  // Reset every remaining Money branch's Opening Cash in Hand & all 6 Opening Floats to 0
  const remainingBranches = db
    .prepare(`SELECT id, payload_json FROM money_branches`)
    .all() as Array<{ id: string; payload_json: string }>;
  const updateBranchStmt = db.prepare(
    `UPDATE money_branches SET payload_json = ? WHERE id = ?`
  );
  let resetBranches = 0;
  for (const row of remainingBranches) {
    try {
      const parsed = JSON.parse(row.payload_json) as Branch;
      const zeroed: Branch = {
        ...parsed,
        openingCashTzs: 0,
        openingFloats: {
          M_PESA: 0,
          AIRTEL_MONEY: 0,
          YAS_TIGO_PESA: 0,
          HALOPESA: 0,
          CRDB: 0,
          NMB: 0,
        },
      };
      updateBranchStmt.run(JSON.stringify(zeroed), row.id);
      resetBranches += 1;
    } catch {
      // Ignore malformed row
    }
  }

  let clearedSales = 0;
  let zeroedInventory = 0;
  let clearedPrintJobs = 0;
  let clearedOutboxMessages = 0;
  if (mode === 'FULL_RESET') {
    clearedSales = Number(db.prepare(`DELETE FROM biz_sales`).run().changes || 0);
    db.prepare(`DELETE FROM biz_stock_movements`).run();
    db.prepare(`DELETE FROM biz_stock_movements_archive`).run();
    db.prepare(`DELETE FROM biz_stock_transfers`).run();
    db.prepare(`DELETE FROM biz_stock_counts`).run();
    db.prepare(`DELETE FROM biz_purchase_orders`).run();
    db.prepare(`DELETE FROM biz_supplier_payments`).run();
    db.prepare(`DELETE FROM biz_credit_repayments`).run();
    db.prepare(`DELETE FROM biz_shifts`).run();
    db.prepare(`DELETE FROM biz_attendance`).run();
    db.prepare(`DELETE FROM biz_expenses`).run();
    db.prepare(`DELETE FROM biz_audit_logs`).run();
    db.prepare(`DELETE FROM biz_audit_logs_archive`).run();

    // Clear pre-launch test logs/jobs/orders/sessions while keeping hardware/contract/settings config
    clearedPrintJobs = Number(db.prepare(`DELETE FROM print_watcher_jobs`).run().changes || 0);
    clearedOutboxMessages = Number(db.prepare(`DELETE FROM message_outbox`).run().changes || 0);
    db.prepare(`DELETE FROM wakala_sms_inbox`).run();
    db.prepare(`DELETE FROM order_payment_events`).run();
    db.prepare(`DELETE FROM biz_customer_orders`).run();
    db.prepare(`DELETE FROM hotspot_security_alerts`).run();
    db.prepare(`DELETE FROM hotspot_voucher_applications`).run();
    db.prepare(`DELETE FROM hotspot_sessions`).run();
    db.prepare(
      `UPDATE messaging_settings SET last_eod_sent_date_eat = NULL, last_debt_reminder_date_eat = NULL WHERE id = 'default'`
    ).run();
    db.prepare(`DELETE FROM app_meta WHERE key = 'last_eod_alert_sent_date'`).run();

    const invRows = db
      .prepare(`SELECT id, payload_json FROM biz_inventory`)
      .all() as Array<{ id: string; payload_json: string }>;
    const updateInvStmt = db.prepare(
      `UPDATE biz_inventory SET quantity_on_hand = 0, updated_at = ?, payload_json = ? WHERE id = ?`
    );
    const nowIso = new Date().toISOString();
    for (const invRow of invRows) {
      try {
        const parsed = JSON.parse(invRow.payload_json) as BranchInventory;
        const zeroInv: BranchInventory = {
          ...parsed,
          quantityOnHand: 0,
          updatedAt: nowIso,
        };
        updateInvStmt.run(nowIso, JSON.stringify(zeroInv), invRow.id);
        zeroedInventory += 1;
      } catch {
        // Ignore malformed row
      }
    }

    const custRows = db
      .prepare(`SELECT id, payload_json FROM biz_customers`)
      .all() as Array<{ id: string; payload_json: string }>;
    const updateCustStmt = db.prepare(
      `UPDATE biz_customers SET payload_json = ? WHERE id = ?`
    );
    for (const custRow of custRows) {
      try {
        const parsed = JSON.parse(custRow.payload_json) as Customer;
        updateCustStmt.run(
          JSON.stringify({
            ...parsed,
            creditBalanceTzs: 0,
            loyaltyPoints: 0,
            totalSpentTzs: 0,
            visitCount: 0,
          }),
          custRow.id
        );
      } catch {
        // Ignore
      }
    }

    const supRows = db
      .prepare(`SELECT id, payload_json FROM biz_suppliers`)
      .all() as Array<{ id: string; payload_json: string }>;
    const updateSupStmt = db.prepare(
      `UPDATE biz_suppliers SET payload_json = ? WHERE id = ?`
    );
    for (const supRow of supRows) {
      try {
        const parsed = JSON.parse(supRow.payload_json) as Supplier;
        updateSupStmt.run(
          JSON.stringify({
            ...parsed,
            balanceOwedTzs: 0,
          }),
          supRow.id
        );
      } catch {
        // Ignore
      }
    }
  }

  const mRow = db
    .prepare(`SELECT value FROM app_meta WHERE key = 'moneyVersion'`)
    .get() as { value?: string } | undefined;
  const bRow = db
    .prepare(`SELECT value FROM app_meta WHERE key = 'businessVersion'`)
    .get() as { value?: string } | undefined;
  db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('moneyVersion', ?)`).run(
    String((mRow?.value ? Number(mRow.value) : 0) + 1)
  );
  db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('businessVersion', ?)`).run(
    String((bRow?.value ? Number(bRow.value) : 0) + 1)
  );
  if (mode === 'FULL_RESET') {
    db.prepare(
      `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('demoPurged', 'true')`
    ).run();
    db.prepare(
      `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('initialSeedDone', 'true')`
    ).run();
  }

  return {
    clearedTransactions,
    clearedAdjustments,
    clearedReconciliations,
    resetBranches,
    clearedSales,
    zeroedInventory,
    removedDemoUsers,
    removedDemoBranches,
    removedDemoBusinesses,
    clearedPrintJobs,
    clearedOutboxMessages,
  };
}

export function getLaunchReadinessDbMetrics(ownerUserId: string) {
  const db = ensureDb();
  const users = getStoredUsers();
  const demoUsersCount = users.filter((u) => u.isDemoAccount).length;
  const nonDemoOwnersCount = users.filter(
    (u) => !u.isDemoAccount && u.profile.role === 'OWNER' && u.profile.active !== false
  ).length;
  const realStaffUsers = users.filter(
    (u) => !u.isDemoAccount && u.profile.role !== 'OWNER' && u.profile.active !== false
  );
  const ownerAccount =
    users.find((u) => u.profile.id === ownerUserId) ||
    users.find((u) => u.profile.role === 'OWNER' && !u.isDemoAccount) ||
    users.find((u) => u.profile.role === 'OWNER');

  const demoBranchIds = new Set(INITIAL_DEMO_STATE.branches.map((b) => b.id));
  const demoBizIds = new Set(INITIAL_BUSINESS_STATE.businesses.map((b) => b.id));

  const moneyState = getMoneyState();
  const realMoneyBranches = moneyState.branches.filter((b) => !demoBranchIds.has(b.id));
  const fundedCashPointsCount = realMoneyBranches.filter((b) => {
    const floatSum = Object.values(b.openingFloats || {}).reduce(
      (s, v) => s + (Number(v) || 0),
      0
    );
    return (Number(b.openingCashTzs) || 0) > 0 || floatSum > 0;
  }).length;

  const businessState = getBusinessState();
  const realBusinesses = businessState.businesses.filter((b) => !demoBizIds.has(b.id));
  const realBizIdSet = new Set(realBusinesses.map((b) => b.id));
  const realProducts = businessState.products.filter((p) => realBizIdSet.has(p.businessId));
  const stockedProductIds = new Set(
    businessState.inventory
      .filter((inv) => realBizIdSet.has(inv.businessId) && inv.quantityOnHand > 0)
      .map((inv) => inv.productId)
  );
  const stockedProductsCount = realProducts.filter(
    (p) => !p.trackStock || stockedProductIds.has(p.id)
  ).length;
  const trackedExpiryProductsCount = realProducts.filter(
    (p) => typeof p.expiryDate === 'string' && p.expiryDate.trim().length > 0
  ).length;

  const contracts = listEmploymentContracts();
  const activeSignedContractsCount = contracts.filter((c) => c.status === 'ACTIVE').length;
  const pendingContractsCount = contracts.filter(
    (c) => c.status === 'PENDING_SIGNATURE' || c.status === 'DRAFT'
  ).length;

  const pwDevices = listPrintWatcherDevices();
  const activePwDevices = pwDevices.filter((d) => d.active);
  const nowMs = Date.now();
  const onlinePwDevices = activePwDevices.filter((d) => {
    if (!d.lastSeenAt) return false;
    const ts = Date.parse(d.lastSeenAt);
    return Number.isFinite(ts) && nowMs - ts <= 240_000;
  });

  const ownerMfa = ownerAccount ? getUserMfaRecord(ownerAccount.profile.id) : null;
  const ownerPasskeyRow = ownerAccount
    ? (db
        .prepare(`SELECT COUNT(*) AS cnt FROM webauthn_credentials WHERE user_id = ?`)
        .get(ownerAccount.profile.id) as { cnt?: number } | undefined)
    : undefined;
  const ownerPasskeyCount = Number(ownerPasskeyRow?.cnt || 0);

  const backups = listBackupHistory(20);
  const verifiedBackups = backups.filter((b) => b.status === 'VERIFIED');
  const msgSettings = getMessagingSettingsRow();

  return {
    demoPurgedFlag: getAppMetaValue('demoPurged') === 'true',
    demoUsersCount,
    nonDemoOwnersCount,
    realStaffCount: realStaffUsers.length,
    ownerPhoneConfigured: Boolean(ownerAccount?.profile.phone?.trim()),
    ownerMfaEnabled: Boolean(ownerMfa?.mfaEnabled),
    ownerPasskeyCount,
    demoMoneyBranchesRemaining: moneyState.branches.filter((b) => demoBranchIds.has(b.id)).length,
    demoBusinessesRemaining: businessState.businesses.filter((b) => demoBizIds.has(b.id)).length,
    realMoneyBranchesCount: realMoneyBranches.length,
    realMoneyBranchNames: realMoneyBranches.map((b) => b.name),
    fundedCashPointsCount,
    realBusinessesCount: realBusinesses.length,
    realBusinessSummaries: realBusinesses.map((b) => ({
      id: b.id,
      name: b.name,
      category: b.industry,
    })),
    realProductsCount: realProducts.length,
    stockedProductsCount,
    trackedExpiryProductsCount,
    activeSignedContractsCount,
    pendingContractsCount,
    pwActiveDevicesCount: activePwDevices.length,
    pwOnlineDevicesCount: onlinePwDevices.length,
    ownerAlertPhone: msgSettings.ownerAlertPhone,
    autoEodReportEnabled: msgSettings.autoEodReportEnabled,
    autoEodReportHourEat: msgSettings.autoEodReportHourEat,
    smsDeviceBridgeConfigured: msgSettings.hasDeviceBridgeToken,
    verifiedBackupCount: verifiedBackups.length,
    latestBackupAt: verifiedBackups[0]?.createdAt || backups[0]?.createdAt || null,
  };
}

export function freshStartWorkspace(params: {
  actorUserId: string;
  mode: 'MONEY_RESET' | 'FULL_RESET';
}): ReturnType<typeof executeFreshStartOnDb> {
  return withDbTransaction(() => {
    const db = ensureDb();
    return executeFreshStartOnDb(db, params.actorUserId, params.mode);
  });
}

export function incrementSyncVersion(module: 'MONEY' | 'BUSINESS'): number {
  return withDbTransaction(() => {
    const db = ensureDb();
    const key = module === 'MONEY' ? 'moneyVersion' : 'businessVersion';
    const row = db
      .prepare(`SELECT value FROM app_meta WHERE key = ?`)
      .get(key) as { value?: string } | undefined;
    const nextVer = (row?.value ? Number(row.value) : 0) + 1;
    db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)`).run(
      key,
      String(nextVer)
    );
    return nextVer;
  });
}

export function getAppMetaValue(key: string): string | null {
  const db = ensureDb();
  const row = db
    .prepare(`SELECT value FROM app_meta WHERE key = ?`)
    .get(key) as { value?: string } | undefined;
  return row?.value !== undefined ? String(row.value) : null;
}

export function setAppMetaValue(key: string, value: string): void {
  const db = ensureDb();
  db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)`).run(key, value);
}

export interface StoredUserWithMfa extends StoredUserAuthRecord {
  mfa: Omit<UserMfaRecord, 'userId'> | null;
}

export function exportStoredUsersWithMfa(): StoredUserWithMfa[] {
  const users = getStoredUsers();
  return users.map((u) => {
    const mfa = getUserMfaRecord(u.profile.id);
    return {
      ...u,
      mfa: mfa
        ? {
            mfaEnabled: mfa.mfaEnabled,
            totpSecretEnc: mfa.totpSecretEnc,
            recoveryCodesHashJson: mfa.recoveryCodesHashJson,
            verifiedAt: mfa.verifiedAt,
            updatedAt: mfa.updatedAt,
          }
        : null,
    };
  });
}

export function restoreCloudWorkspaceSnapshot(params: {
  users: StoredUserWithMfa[];
  moneyState?: AvalonAppState | null;
  businessState?: BusinessAppState | null;
}): { restoredUsers: number; restoredBranches: number; restoredBusinesses: number } {
  return withDbTransaction(() => {
    const db = ensureDb();
    let restoredUsers = 0;

    for (const rec of params.users) {
      if (!rec || !rec.profile || typeof rec.profile.id !== 'string') continue;
      const clean = sanitizeUserProfile(rec.profile);
      const emailLower = clean.email.trim().toLowerCase();
      if (!emailLower) continue;

      // Prevent email collision with seeded demo rows if a real account adopted the same email
      db.prepare(
        `DELETE FROM app_users WHERE LOWER(email) = ? AND id != ? AND is_demo_account = 1`
      ).run(emailLower, clean.id);

      const activeInt = clean.active === false ? 0 : 1;
      const isDemoInt = rec.isDemoAccount ? 1 : 0;
      const validAfter = Number(rec.tokensValidAfterMs || 0);
      const nowIso = new Date().toISOString();
      const createdAt = rec.createdAt || nowIso;
      const createdBy = rec.createdBy ?? null;

      db.prepare(`
        INSERT INTO app_users (
          id, email, role, business_id, salt, code_hash, profile_json,
          is_demo_account, tokens_valid_after, updated_at, active, created_by, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          email = excluded.email,
          role = excluded.role,
          business_id = excluded.business_id,
          salt = excluded.salt,
          code_hash = excluded.code_hash,
          profile_json = excluded.profile_json,
          is_demo_account = excluded.is_demo_account,
          tokens_valid_after = excluded.tokens_valid_after,
          updated_at = excluded.updated_at,
          active = excluded.active
      `).run(
        clean.id,
        emailLower,
        clean.role,
        clean.businessId || null,
        rec.salt,
        rec.codeHash,
        JSON.stringify(clean),
        isDemoInt,
        validAfter,
        nowIso,
        activeInt,
        createdBy,
        createdAt
      );

      if (rec.mfa) {
        saveUserMfaRecord({
          userId: clean.id,
          mfaEnabled: Boolean(rec.mfa.mfaEnabled),
          totpSecretEnc: rec.mfa.totpSecretEnc ?? null,
          recoveryCodesHashJson: rec.mfa.recoveryCodesHashJson ?? null,
          verifiedAt: rec.mfa.verifiedAt ?? null,
          updatedAt: rec.mfa.updatedAt || nowIso,
        });
      }
      restoredUsers += 1;
    }

    let restoredBranches = 0;
    if (params.moneyState && Array.isArray(params.moneyState.branches) && params.moneyState.branches.length > 0) {
      const currentMoney = getMoneyState();
      const mergedAudit =
        Array.isArray(params.moneyState.auditLogs) && params.moneyState.auditLogs.length > 0
          ? params.moneyState.auditLogs
          : currentMoney.auditLogs;
      writeMoneyStateToDb(db, {
        ...params.moneyState,
        auditLogs: mergedAudit,
      });
      restoredBranches = params.moneyState.branches.length;
    }

    let restoredBusinesses = 0;
    if (params.businessState && Array.isArray(params.businessState.businesses) && params.businessState.businesses.length > 0) {
      const currentBiz = getBusinessState();
      const mergedBizAudit =
        Array.isArray(params.businessState.auditLogs) && params.businessState.auditLogs.length > 0
          ? params.businessState.auditLogs
          : currentBiz.auditLogs;
      writeBusinessStateToDb(db, {
        ...params.businessState,
        auditLogs: mergedBizAudit,
      });
      restoredBusinesses = params.businessState.businesses.length;
    }

    if (restoredUsers > 0) {
      db.prepare(
        `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('initialSeedDone', 'true')`
      ).run();
      const hasNonDemoOwner = params.users.some(
        (u) => u?.profile?.role === 'OWNER' && !u.isDemoAccount
      );
      const hasDemoUsers = params.users.some((u) => Boolean(u?.isDemoAccount));
      if (hasNonDemoOwner && !hasDemoUsers) {
        db.prepare(
          `INSERT OR REPLACE INTO app_meta (key, value) VALUES ('demoPurged', 'true')`
        ).run();
      }
    }

    return { restoredUsers, restoredBranches, restoredBusinesses };
  });
}

// Lightweight branch/business lookup + single-row Money audit append
// Eliminates full-state JSON parsing during fast staff/hotspot/messaging actions
export function getBranchAndBusinessNamesLight(): {
  moneyBranches: Array<{ id: string; name: string; code: string }>;
  businesses: Array<{ id: string; name: string; code: string }>;
  bizBranches: Array<{ id: string; businessId: string; name: string; code: string }>;
} {
  const db = ensureDb();
  const moneyRows = db
    .prepare(`SELECT id, code, name FROM money_branches`)
    .all() as Array<{ id: string; code: string; name: string }>;
  const bizRows = db
    .prepare(`SELECT id, code, name FROM biz_businesses`)
    .all() as Array<{ id: string; code: string; name: string }>;
  const bizBrRows = db
    .prepare(`SELECT id, business_id, code, name FROM biz_branches`)
    .all() as Array<{ id: string; business_id: string; code: string; name: string }>;
  return {
    moneyBranches: moneyRows,
    businesses: bizRows,
    bizBranches: bizBrRows.map((r) => ({
      id: r.id,
      businessId: r.business_id,
      code: r.code,
      name: r.name,
    })),
  };
}

export function appendMoneyAuditDirect(
  entry: Omit<AuditLogEntry, 'id' | 'timestamp'>
): AuditLogEntry {
  return withDbTransaction(() => {
    const db = ensureDb();
    const record: AuditLogEntry = {
      ...entry,
      id: `aud-${crypto.randomUUID()}`,
      timestamp: new Date().toISOString(),
    };
    db.prepare(
      `INSERT INTO money_audit_logs (id, timestamp, branch_id, action, payload_json) VALUES (?, ?, ?, ?, ?)`
    ).run(
      record.id,
      record.timestamp,
      record.branchId,
      record.action,
      JSON.stringify(record)
    );
    const curMoneyVerRow = db
      .prepare(`SELECT value FROM app_meta WHERE key = 'moneyVersion'`)
      .get() as { value?: string } | undefined;
    const nextMoneyVer = (curMoneyVerRow?.value ? Number(curMoneyVerRow.value) : 0) + 1;
    db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('moneyVersion', ?)`).run(
      String(nextMoneyVer)
    );
    return record;
  });
}

// ============================================================================
// HALOTEL / WI-FI HOTSPOT STORE HELPERS
// ============================================================================

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function timingSafeHexEquals(aHex: string, bHex: string): boolean {
  if (aHex.length !== bHex.length) return false;
  return crypto.timingSafeEqual(Buffer.from(aHex, 'utf8'), Buffer.from(bHex, 'utf8'));
}

const VOUCHER_CHARSET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function generateHighEntropyVoucherCode(db: DatabaseSync): string {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    let part1 = '';
    let part2 = '';
    for (let i = 0; i < 4; i += 1) {
      part1 += VOUCHER_CHARSET[crypto.randomInt(0, VOUCHER_CHARSET.length)];
      part2 += VOUCHER_CHARSET[crypto.randomInt(0, VOUCHER_CHARSET.length)];
    }
    const candidate = `AV-${part1}-${part2}`;
    const clash = db
      .prepare(`SELECT 1 FROM hotspot_sessions WHERE voucher_code = ?`)
      .get(candidate);
    if (!clash) return candidate;
  }
  return `AV-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export function normalizeHotspotMacAddress(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/[^0-9A-F]/g, '');
  if (!cleaned) return '';
  if (cleaned.length !== 12) return 'INVALID';
  return cleaned.match(/.{2}/g)!.join(':');
}

export function listHotspotRouters(): HotspotRouter[] {
  const db = ensureDb();
  const rows = db
    .prepare(
      `SELECT id, name, router_type, ssid, branch_id, ip_or_host, control_url, token_hash, active, notes,
              last_synced_at, last_sync_ip, last_sync_source, last_active_count,
              router_uptime, router_model, sync_interval_sec, strict_mac_binding,
              created_at, updated_at
       FROM hotspot_routers ORDER BY created_at ASC`
    )
    .all() as Array<{
    id: string;
    name: string;
    router_type: HotspotRouterType;
    ssid: string;
    branch_id: string | null;
    ip_or_host: string;
    control_url: string;
    token_hash: string | null;
    active: number;
    notes: string;
    last_synced_at: string | null;
    last_sync_ip: string | null;
    last_sync_source: string | null;
    last_active_count: number | null;
    router_uptime: string | null;
    router_model: string | null;
    sync_interval_sec: number | null;
    strict_mac_binding: number | null;
    created_at: string;
    updated_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    routerType: r.router_type,
    ssid: r.ssid,
    branchId: r.branch_id,
    ipOrHost: r.ip_or_host,
    controlUrl: r.control_url,
    hasBridgeToken: Boolean(r.token_hash),
    active: Boolean(r.active),
    notes: r.notes,
    lastSyncedAt: r.last_synced_at || null,
    lastSyncIp: r.last_sync_ip || null,
    lastSyncSource: r.last_sync_source || null,
    lastActiveCount: Number(r.last_active_count || 0),
    routerUptime: r.router_uptime || null,
    routerModel: r.router_model || null,
    syncIntervalSec: Math.max(5, Math.min(300, Number(r.sync_interval_sec || 15))),
    strictMacBinding: r.strict_mac_binding === null ? true : Boolean(r.strict_mac_binding),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function upsertHotspotRouter(params: {
  id?: string;
  name: string;
  routerType: HotspotRouterType;
  ssid: string;
  branchId: string | null;
  ipOrHost: string;
  controlUrl: string;
  active: boolean;
  notes: string;
  rotateToken?: boolean;
  syncIntervalSec?: number;
  strictMacBinding?: boolean;
}): { router: HotspotRouter; plainBridgeToken?: string } {
  return withDbTransaction(() => {
    const db = ensureDb();
    const nowIso = new Date().toISOString();
    const id = params.id || `rtr-${crypto.randomUUID().slice(0, 8)}`;
    const existing = db
      .prepare(`SELECT created_at, token_hash, sync_interval_sec, strict_mac_binding FROM hotspot_routers WHERE id = ?`)
      .get(id) as
      | {
          created_at?: string;
          token_hash?: string | null;
          sync_interval_sec?: number | null;
          strict_mac_binding?: number | null;
        }
      | undefined;

    let plainBridgeToken: string | undefined;
    let nextTokenHash = existing?.token_hash || null;
    if (params.rotateToken || !existing) {
      plainBridgeToken = `AVLR-${crypto.randomBytes(24).toString('hex')}`;
      nextTokenHash = sha256Hex(plainBridgeToken);
    }

    const syncIntervalSec =
      typeof params.syncIntervalSec === 'number' && Number.isFinite(params.syncIntervalSec)
        ? Math.max(5, Math.min(300, Math.round(params.syncIntervalSec)))
        : Math.max(5, Math.min(300, Number(existing?.sync_interval_sec || 15)));
    const strictMacBinding =
      typeof params.strictMacBinding === 'boolean'
        ? params.strictMacBinding
          ? 1
          : 0
        : existing?.strict_mac_binding ?? 1;

    db.prepare(`
      INSERT INTO hotspot_routers (
        id, name, router_type, ssid, branch_id, ip_or_host, control_url, token_hash, active, notes,
        sync_interval_sec, strict_mac_binding, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        router_type = excluded.router_type,
        ssid = excluded.ssid,
        branch_id = excluded.branch_id,
        ip_or_host = excluded.ip_or_host,
        control_url = excluded.control_url,
        token_hash = excluded.token_hash,
        active = excluded.active,
        notes = excluded.notes,
        sync_interval_sec = excluded.sync_interval_sec,
        strict_mac_binding = excluded.strict_mac_binding,
        updated_at = excluded.updated_at
    `).run(
      id,
      params.name,
      params.routerType,
      params.ssid,
      params.branchId ?? null,
      params.ipOrHost ?? '',
      params.controlUrl ?? '',
      nextTokenHash,
      params.active === false ? 0 : 1,
      params.notes ?? '',
      syncIntervalSec,
      strictMacBinding,
      existing?.created_at || nowIso,
      nowIso
    );

    const router = listHotspotRouters().find((r) => r.id === id)!;
    return { router, plainBridgeToken };
  });
}

export function recordHotspotRouterHeartbeat(params: {
  routerId: string;
  syncIp: string;
  syncSource: string;
  activeCount?: number;
  uptime?: string;
  model?: string;
}): void {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  const activeCount =
    typeof params.activeCount === 'number' && Number.isFinite(params.activeCount)
      ? Math.max(0, Math.min(5000, Math.round(params.activeCount)))
      : null;
  db.prepare(`
    UPDATE hotspot_routers
    SET last_synced_at = ?,
        last_sync_ip = CASE WHEN ? != '' THEN ? ELSE last_sync_ip END,
        last_sync_source = CASE WHEN ? != '' THEN ? ELSE last_sync_source END,
        last_active_count = COALESCE(?, last_active_count),
        router_uptime = CASE WHEN ? != '' THEN ? ELSE router_uptime END,
        router_model = CASE WHEN ? != '' THEN ? ELSE router_model END
    WHERE id = ?
  `).run(
    nowIso,
    params.syncIp,
    params.syncIp,
    params.syncSource,
    params.syncSource,
    activeCount,
    params.uptime || '',
    (params.uptime || '').slice(0, 64),
    params.model || '',
    (params.model || '').slice(0, 80),
    params.routerId
  );
}

export function verifyHotspotRouterToken(routerId: string, plainToken: string): HotspotRouter | null {
  if (!routerId || !plainToken) return null;
  const db = ensureDb();
  const row = db
    .prepare(`SELECT id, token_hash, active FROM hotspot_routers WHERE id = ?`)
    .get(routerId) as { id: string; token_hash: string | null; active: number } | undefined;
  if (!row || !row.active || !row.token_hash) return null;
  const incomingHash = sha256Hex(plainToken.trim());
  if (!timingSafeHexEquals(incomingHash, row.token_hash)) return null;
  return listHotspotRouters().find((r) => r.id === row.id) || null;
}

export function listHotspotPlans(onlyActive = false): HotspotPlan[] {
  const db = ensureDb();
  const sql = onlyActive
    ? `SELECT id, name, duration_minutes, price_tzs, speed_limit_mbps, data_cap_mb, active, created_at FROM hotspot_plans WHERE active = 1 ORDER BY price_tzs ASC, duration_minutes ASC`
    : `SELECT id, name, duration_minutes, price_tzs, speed_limit_mbps, data_cap_mb, active, created_at FROM hotspot_plans ORDER BY price_tzs ASC, duration_minutes ASC`;
  const rows = db.prepare(sql).all() as Array<{
    id: string;
    name: string;
    duration_minutes: number;
    price_tzs: number;
    speed_limit_mbps: number;
    data_cap_mb: number;
    active: number;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    durationMinutes: Number(r.duration_minutes),
    priceTzs: Number(r.price_tzs),
    speedLimitMbps: Number(r.speed_limit_mbps),
    dataCapMb: Number(r.data_cap_mb),
    active: Boolean(r.active),
    createdAt: r.created_at,
  }));
}

export function upsertHotspotPlan(params: {
  id?: string;
  name: string;
  durationMinutes: number;
  priceTzs: number;
  speedLimitMbps: number;
  dataCapMb: number;
  active: boolean;
}): HotspotPlan {
  return withDbTransaction(() => {
    const db = ensureDb();
    const nowIso = new Date().toISOString();
    const id = params.id || `hplan-${crypto.randomUUID().slice(0, 8)}`;
    const existing = db
      .prepare(`SELECT created_at FROM hotspot_plans WHERE id = ?`)
      .get(id) as { created_at?: string } | undefined;
    db.prepare(`
      INSERT INTO hotspot_plans (id, name, duration_minutes, price_tzs, speed_limit_mbps, data_cap_mb, active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        duration_minutes = excluded.duration_minutes,
        price_tzs = excluded.price_tzs,
        speed_limit_mbps = excluded.speed_limit_mbps,
        data_cap_mb = excluded.data_cap_mb,
        active = excluded.active
    `).run(
      id,
      params.name,
      Math.max(5, Math.round(params.durationMinutes)),
      Math.max(0, Math.round(params.priceTzs)),
      Math.max(1, Math.round(params.speedLimitMbps || 3)),
      Math.max(0, Math.round(params.dataCapMb || 0)),
      params.active ? 1 : 0,
      existing?.created_at || nowIso
    );
    return listHotspotPlans(false).find((p) => p.id === id)!;
  });
}

function mapHotspotSessionRow(r: {
  id: string;
  voucher_code: string;
  customer_name: string;
  customer_phone: string;
  customer_mac: string;
  customer_ip: string;
  router_id: string | null;
  router_name: string | null;
  plan_id: string;
  plan_name: string;
  duration_minutes: number;
  amount_tzs: number;
  speed_limit_mbps?: number | null;
  data_cap_mb?: number | null;
  data_used_mb?: number | null;
  batch_id?: string | null;
  last_heartbeat_at?: string | null;
  mac_reset_count?: number | null;
  payment_method: HotspotSession['paymentMethod'];
  status: HotspotSessionStatus;
  started_at: string;
  expires_at: string;
  expired_at: string | null;
  revoked_reason: string | null;
  created_by_user_id: string;
  created_by_name: string;
  branch_id: string | null;
  router_disconnect_synced: number;
}): HotspotSession {
  return {
    id: r.id,
    voucherCode: r.voucher_code,
    customerName: r.customer_name,
    customerPhone: r.customer_phone,
    customerMac: r.customer_mac,
    customerIp: r.customer_ip,
    routerId: r.router_id,
    routerName: r.router_name || undefined,
    planId: r.plan_id,
    planName: r.plan_name,
    durationMinutes: Number(r.duration_minutes),
    amountTzs: Number(r.amount_tzs),
    speedLimitMbps: Math.max(1, Number(r.speed_limit_mbps || 3)),
    dataCapMb: Math.max(0, Number(r.data_cap_mb || 0)),
    dataUsedMb: Math.max(0, Number(r.data_used_mb || 0)),
    batchId: r.batch_id || null,
    lastHeartbeatAt: r.last_heartbeat_at || null,
    macResetCount: Math.max(0, Number(r.mac_reset_count || 0)),
    paymentMethod: r.payment_method,
    status: r.status,
    startedAt: r.started_at,
    expiresAt: r.expires_at,
    expiredAt: r.expired_at,
    revokedReason: r.revoked_reason,
    createdByUserId: r.created_by_user_id,
    createdByName: r.created_by_name,
    branchId: r.branch_id,
    routerDisconnectSynced: Boolean(r.router_disconnect_synced),
  };
}

export function expireDueHotspotSessions(nowIso = new Date().toISOString()): number {
  const db = ensureDb();
  const res = db
    .prepare(
      `UPDATE hotspot_sessions
       SET status = 'EXPIRED', expired_at = COALESCE(expired_at, ?)
       WHERE status = 'ACTIVE'
         AND (expires_at <= ? OR (data_cap_mb > 0 AND data_used_mb >= data_cap_mb))`
    )
    .run(nowIso, nowIso);
  return Number(res.changes || 0);
}

export function listHotspotSessions(limit = 250): HotspotSession[] {
  expireDueHotspotSessions();
  const db = ensureDb();
  const rows = db
    .prepare(`SELECT * FROM hotspot_sessions ORDER BY started_at DESC LIMIT ?`)
    .all(Math.max(1, Math.min(500, limit))) as Parameters<typeof mapHotspotSessionRow>[0][];
  return rows.map(mapHotspotSessionRow);
}

function insertHotspotSessionRow(
  db: DatabaseSync,
  params: {
    customerName: string;
    customerPhone: string;
    customerMac: string;
    customerIp: string;
    routerId: string | null;
    routerName: string | null;
    plan: HotspotPlan;
    paymentMethod: HotspotSession['paymentMethod'];
    createdByUserId: string;
    createdByName: string;
    branchId: string | null;
    batchId?: string | null;
  }
): HotspotSession {
  const now = new Date();
  const startedAt = now.toISOString();
  const expiresAt = new Date(
    now.getTime() + params.plan.durationMinutes * 60_000
  ).toISOString();
  const id = `hs-${crypto.randomUUID().slice(0, 10)}`;
  const voucherCode = generateHighEntropyVoucherCode(db);
  const normMac = normalizeHotspotMacAddress(params.customerMac);
  const cleanMac = normMac === 'INVALID' ? '' : normMac;

  db.prepare(`
    INSERT INTO hotspot_sessions (
      id, voucher_code, customer_name, customer_phone, customer_mac, customer_ip,
      router_id, router_name, plan_id, plan_name, duration_minutes, amount_tzs,
      speed_limit_mbps, data_cap_mb, data_used_mb, batch_id, last_heartbeat_at, mac_reset_count,
      payment_method, status, started_at, expires_at, expired_at, revoked_reason,
      created_by_user_id, created_by_name, branch_id, router_disconnect_synced
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, 0, ?, 'ACTIVE', ?, ?, NULL, NULL, ?, ?, ?, 0)
  `).run(
    id,
    voucherCode,
    params.customerName,
    params.customerPhone,
    cleanMac,
    params.customerIp,
    params.routerId,
    params.routerName,
    params.plan.id,
    params.plan.name,
    params.plan.durationMinutes,
    params.plan.priceTzs,
    Math.max(1, Math.round(params.plan.speedLimitMbps || 3)),
    Math.max(0, Math.round(params.plan.dataCapMb || 0)),
    params.batchId || null,
    params.paymentMethod,
    startedAt,
    expiresAt,
    params.createdByUserId,
    params.createdByName,
    params.branchId
  );
  const row = db
    .prepare(`SELECT * FROM hotspot_sessions WHERE id = ?`)
    .get(id) as Parameters<typeof mapHotspotSessionRow>[0];
  return mapHotspotSessionRow(row);
}

export function createHotspotSession(params: {
  customerName: string;
  customerPhone: string;
  customerMac: string;
  customerIp: string;
  routerId: string | null;
  routerName: string | null;
  plan: HotspotPlan;
  paymentMethod: HotspotSession['paymentMethod'];
  createdByUserId: string;
  createdByName: string;
  branchId: string | null;
  batchId?: string | null;
}): HotspotSession {
  return withDbTransaction(() => {
    const db = ensureDb();
    return insertHotspotSessionRow(db, params);
  });
}

export function createHotspotVoucherBatch(params: {
  count: number;
  plan: HotspotPlan;
  routerId: string | null;
  routerName: string | null;
  paymentMethod: HotspotSession['paymentMethod'];
  createdByUserId: string;
  createdByName: string;
  branchId: string | null;
  labelPrefix?: string;
}): { batchId: string; sessions: HotspotSession[] } {
  return withDbTransaction(() => {
    const db = ensureDb();
    const safeCount = Math.max(1, Math.min(50, Math.round(params.count)));
    const batchId = `hbatch-${crypto.randomUUID().slice(0, 8)}`;
    const prefix = (params.labelPrefix || 'Voucher Card').trim();
    const sessions: HotspotSession[] = [];
    for (let i = 1; i <= safeCount; i += 1) {
      sessions.push(
        insertHotspotSessionRow(db, {
          customerName: `${prefix} #${i}`,
          customerPhone: '',
          customerMac: '',
          customerIp: '',
          routerId: params.routerId,
          routerName: params.routerName,
          plan: params.plan,
          paymentMethod: params.paymentMethod,
          createdByUserId: params.createdByUserId,
          createdByName: params.createdByName,
          branchId: params.branchId,
          batchId,
        })
      );
    }
    return { batchId, sessions };
  });
}

export function extendHotspotSession(
  sessionId: string,
  addMinutes: number,
  addAmountTzs: number
): HotspotSession | null {
  return withDbTransaction(() => {
    const db = ensureDb();
    const existing = db
      .prepare(`SELECT * FROM hotspot_sessions WHERE id = ?`)
      .get(sessionId) as Parameters<typeof mapHotspotSessionRow>[0] | undefined;
    if (!existing) return null;

    const nowMs = Date.now();
    const curExpMs = Date.parse(existing.expires_at);
    const baseMs = Number.isFinite(curExpMs) && curExpMs > nowMs ? curExpMs : nowMs;
    const nextExpIso = new Date(baseMs + Math.max(5, addMinutes) * 60_000).toISOString();

    db.prepare(`
      UPDATE hotspot_sessions
      SET status = 'ACTIVE',
          duration_minutes = duration_minutes + ?,
          amount_tzs = amount_tzs + ?,
          expires_at = ?,
          expired_at = NULL,
          revoked_reason = NULL,
          router_disconnect_synced = 0
      WHERE id = ?
    `).run(Math.max(5, Math.round(addMinutes)), Math.max(0, Math.round(addAmountTzs)), nextExpIso, sessionId);

    const updated = db
      .prepare(`SELECT * FROM hotspot_sessions WHERE id = ?`)
      .get(sessionId) as Parameters<typeof mapHotspotSessionRow>[0];
    return mapHotspotSessionRow(updated);
  });
}

export function resetHotspotSessionMac(
  sessionId: string,
  newMac?: string
): { previousMac: string; session: HotspotSession } | null {
  return withDbTransaction(() => {
    const db = ensureDb();
    const existing = db
      .prepare(`SELECT * FROM hotspot_sessions WHERE id = ?`)
      .get(sessionId) as Parameters<typeof mapHotspotSessionRow>[0] | undefined;
    if (!existing) return null;

    const normalized = newMac ? normalizeHotspotMacAddress(newMac) : '';
    if (normalized === 'INVALID') {
      throw new Error('Muundo wa MAC address si sahihi (mfano: AA:BB:CC:11:22:33).');
    }

    const previousMac = existing.customer_mac || '';
    db.prepare(`
      UPDATE hotspot_sessions
      SET customer_mac = ?,
          customer_ip = '',
          mac_reset_count = COALESCE(mac_reset_count, 0) + 1,
          router_disconnect_synced = 0
      WHERE id = ?
    `).run(normalized, sessionId);

    const updated = db
      .prepare(`SELECT * FROM hotspot_sessions WHERE id = ?`)
      .get(sessionId) as Parameters<typeof mapHotspotSessionRow>[0];
    return { previousMac, session: mapHotspotSessionRow(updated) };
  });
}

export function recordHotspotSessionsUsage(
  updates: Array<{ sessionId?: string; voucherCode?: string; dataUsedMb: number }>
): number {
  if (!Array.isArray(updates) || updates.length === 0) return 0;
  return withDbTransaction(() => {
    const db = ensureDb();
    const nowIso = new Date().toISOString();
    let changed = 0;
    for (const item of updates.slice(0, 500)) {
      const mb = Math.max(0, Math.round(Number(item.dataUsedMb) || 0));
      if (item.sessionId) {
        const res = db
          .prepare(
            `UPDATE hotspot_sessions
             SET data_used_mb = MAX(COALESCE(data_used_mb, 0), ?),
                 last_heartbeat_at = ?
             WHERE id = ? AND status = 'ACTIVE'`
          )
          .run(mb, nowIso, item.sessionId);
        changed += Number(res.changes || 0);
      } else if (item.voucherCode) {
        const res = db
          .prepare(
            `UPDATE hotspot_sessions
             SET data_used_mb = MAX(COALESCE(data_used_mb, 0), ?),
                 last_heartbeat_at = ?
             WHERE voucher_code = ? AND status = 'ACTIVE'`
          )
          .run(mb, nowIso, item.voucherCode.trim().toUpperCase());
        changed += Number(res.changes || 0);
      }
    }
    expireDueHotspotSessions(nowIso);
    return changed;
  });
}

export function revokeHotspotSession(sessionId: string, reason: string): HotspotSession | null {
  return withDbTransaction(() => {
    const db = ensureDb();
    const nowIso = new Date().toISOString();
    const res = db
      .prepare(
        `UPDATE hotspot_sessions
         SET status = 'REVOKED', expired_at = COALESCE(expired_at, ?), revoked_reason = ?, router_disconnect_synced = 0
         WHERE id = ?`
      )
      .run(nowIso, reason || 'Disconnected by staff', sessionId);
    if (!res.changes) return null;
    const row = db
      .prepare(`SELECT * FROM hotspot_sessions WHERE id = ?`)
      .get(sessionId) as Parameters<typeof mapHotspotSessionRow>[0];
    return mapHotspotSessionRow(row);
  });
}

export function listHotspotSessionsForRouterSync(routerId: string): {
  activeSessions: HotspotSession[];
  pendingDisconnects: HotspotSession[];
} {
  expireDueHotspotSessions();
  const db = ensureDb();
  const activeRows = db
    .prepare(
      `SELECT * FROM hotspot_sessions
       WHERE (router_id = ? OR router_id IS NULL) AND status = 'ACTIVE'
       ORDER BY started_at DESC`
    )
    .all(routerId) as Parameters<typeof mapHotspotSessionRow>[0][];
  const pendingRows = db
    .prepare(
      `SELECT * FROM hotspot_sessions
       WHERE (router_id = ? OR router_id IS NULL)
         AND status IN ('EXPIRED', 'REVOKED')
         AND router_disconnect_synced = 0
       ORDER BY expired_at DESC LIMIT 100`
    )
    .all(routerId) as Parameters<typeof mapHotspotSessionRow>[0][];
  return {
    activeSessions: activeRows.map(mapHotspotSessionRow),
    pendingDisconnects: pendingRows.map(mapHotspotSessionRow),
  };
}

export function markHotspotSessionsRouterSynced(sessionIds: string[]): number {
  if (sessionIds.length === 0) return 0;
  return withDbTransaction(() => {
    const db = ensureDb();
    const ph = sessionIds.map(() => '?').join(', ');
    const res = db
      .prepare(`UPDATE hotspot_sessions SET router_disconnect_synced = 1 WHERE id IN (${ph})`)
      .run(...sessionIds);
    return Number(res.changes || 0);
  });
}

function mapHotspotApplicationRow(r: {
  id: string;
  application_code: string;
  customer_name: string;
  customer_phone: string;
  device_type: string;
  device_mac: string;
  plan_id: string;
  plan_name: string;
  plan_price_tzs: number;
  plan_duration_minutes: number;
  payment_preference: 'CASH_COUNTER' | 'MOBILE_MONEY' | 'HALOPESA';
  status: VoucherApplicationStatus;
  router_id: string | null;
  router_name: string | null;
  branch_id: string | null;
  voucher_code_issued: string | null;
  issued_session_id: string | null;
  processed_by_user_id: string | null;
  processed_by_name: string | null;
  created_at: string;
  processed_at: string | null;
}): HotspotVoucherApplication {
  return {
    id: r.id,
    applicationCode: r.application_code,
    customerName: r.customer_name,
    customerPhone: r.customer_phone,
    deviceType: r.device_type,
    deviceMac: r.device_mac,
    planId: r.plan_id,
    planName: r.plan_name,
    planPriceTzs: Number(r.plan_price_tzs || 0),
    planDurationMinutes: Number(r.plan_duration_minutes || 0),
    paymentPreference: r.payment_preference,
    status: r.status,
    routerId: r.router_id,
    routerName: r.router_name || undefined,
    branchId: r.branch_id,
    voucherCodeIssued: r.voucher_code_issued || undefined,
    issuedSessionId: r.issued_session_id || undefined,
    processedByUserId: r.processed_by_user_id || undefined,
    processedByName: r.processed_by_name || undefined,
    createdAt: r.created_at,
    processedAt: r.processed_at,
  };
}

export function expireDueHotspotVoucherApplications(maxAgeHours = 48): number {
  const db = ensureDb();
  const thresholdIso = new Date(Date.now() - maxAgeHours * 3600_000).toISOString();
  const res = db
    .prepare(
      `UPDATE hotspot_voucher_applications
       SET status = 'EXPIRED'
       WHERE status = 'PENDING' AND created_at < ?`
    )
    .run(thresholdIso);
  return Number(res.changes || 0);
}

export function listHotspotVoucherApplications(options: {
  status?: string;
  branchId?: string | null;
  limit?: number;
} = {}): HotspotVoucherApplication[] {
  expireDueHotspotVoucherApplications();
  const db = ensureDb();
  const limit = Math.max(1, Math.min(200, options.limit || 100));

  let sql = `SELECT * FROM hotspot_voucher_applications`;
  const conditions: string[] = [];
  const args: Array<string | number | null> = [];

  if (options.status && options.status !== 'ALL') {
    conditions.push(`status = ?`);
    args.push(options.status.toUpperCase());
  }
  if (options.branchId) {
    conditions.push(`(branch_id = ? OR branch_id IS NULL)`);
    args.push(options.branchId);
  }

  if (conditions.length > 0) {
    sql += ` WHERE ` + conditions.join(' AND ');
  }
  sql += ` ORDER BY created_at DESC LIMIT ?`;
  args.push(limit);

  const rows = db.prepare(sql).all(...args) as Parameters<typeof mapHotspotApplicationRow>[0][];
  return rows.map(mapHotspotApplicationRow);
}

export function findHotspotVoucherApplicationByCode(code: string): HotspotVoucherApplication | null {
  const cleanCode = code.trim().toUpperCase();
  if (!cleanCode) return null;
  const db = ensureDb();
  const row = db
    .prepare(`SELECT * FROM hotspot_voucher_applications WHERE application_code = ? LIMIT 1`)
    .get(cleanCode) as Parameters<typeof mapHotspotApplicationRow>[0] | undefined;
  return row ? mapHotspotApplicationRow(row) : null;
}

export function createHotspotVoucherApplication(params: {
  customerName: string;
  customerPhone: string;
  deviceType?: string;
  deviceMac?: string;
  planId: string;
  routerId?: string | null;
  branchId?: string | null;
  paymentPreference?: 'CASH_COUNTER' | 'MOBILE_MONEY' | 'HALOPESA';
}): HotspotVoucherApplication {
  return withDbTransaction(() => {
    const db = ensureDb();
    const plans = listHotspotPlans(false);
    const plan = plans.find((p) => p.id === params.planId && p.active) ||
                 plans.find((p) => p.id === params.planId);
    if (!plan) {
      throw new Error('Kifurushi cha Wi-Fi hakikupatikana.');
    }

    const router = params.routerId ? listHotspotRouters().find((r) => r.id === params.routerId) : null;
    const branchId = params.branchId || router?.branchId || null;
    const routerName = router?.name || null;

    const id = `vapp-${crypto.randomUUID().slice(0, 10)}`;
    const randomSuffix = crypto.randomInt(10000, 99999);
    const applicationCode = `AVW-${randomSuffix}`;
    const nowIso = new Date().toISOString();
    const normMac = normalizeHotspotMacAddress(params.deviceMac || '');
    const cleanMac = normMac === 'INVALID' ? '' : normMac;

    db.prepare(`
      INSERT INTO hotspot_voucher_applications (
        id, application_code, customer_name, customer_phone, device_type, device_mac,
        plan_id, plan_name, plan_price_tzs, plan_duration_minutes, payment_preference,
        status, router_id, router_name, branch_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?)
    `).run(
      id,
      applicationCode,
      params.customerName.trim(),
      params.customerPhone.trim(),
      (params.deviceType || 'Smart Device').trim(),
      cleanMac,
      plan.id,
      plan.name,
      plan.priceTzs,
      plan.durationMinutes,
      params.paymentPreference || 'CASH_COUNTER',
      router?.id || null,
      routerName,
      branchId,
      nowIso
    );

    const row = db
      .prepare(`SELECT * FROM hotspot_voucher_applications WHERE id = ?`)
      .get(id) as Parameters<typeof mapHotspotApplicationRow>[0];
    return mapHotspotApplicationRow(row);
  });
}

export function approveHotspotVoucherApplication(params: {
  applicationId: string;
  processedByUserId: string;
  processedByName: string;
  overrideRouterId?: string | null;
}): { application: HotspotVoucherApplication; session: HotspotSession } {
  return withDbTransaction(() => {
    const db = ensureDb();
    const existing = db
      .prepare(`SELECT * FROM hotspot_voucher_applications WHERE id = ?`)
      .get(params.applicationId) as Parameters<typeof mapHotspotApplicationRow>[0] | undefined;
    if (!existing) {
      throw new Error('Ombi la vocha halikupatikana.');
    }
    if (existing.status !== 'PENDING') {
      throw new Error(`Ombi hili lilikwishashughulikiwa tayari (${existing.status}).`);
    }

    const plans = listHotspotPlans(false);
    const plan = plans.find((p) => p.id === existing.plan_id) || {
      id: existing.plan_id,
      name: existing.plan_name,
      durationMinutes: existing.plan_duration_minutes,
      priceTzs: existing.plan_price_tzs,
      speedLimitMbps: 3,
      dataCapMb: 0,
      active: true,
      createdAt: existing.created_at,
    };

    const targetRouterId = params.overrideRouterId || existing.router_id || null;
    const router = targetRouterId ? listHotspotRouters().find((r) => r.id === targetRouterId) : null;

    const session = insertHotspotSessionRow(db, {
      customerName: existing.customer_name,
      customerPhone: existing.customer_phone,
      customerMac: existing.device_mac || '',
      customerIp: '',
      routerId: router?.id || null,
      routerName: router?.name || existing.router_name || null,
      plan,
      paymentMethod: existing.payment_preference === 'MOBILE_MONEY' ? 'MOBILE_MONEY' : existing.payment_preference === 'HALOPESA' ? 'HALOPESA' : 'CASH',
      createdByUserId: params.processedByUserId,
      createdByName: params.processedByName,
      branchId: existing.branch_id || router?.branchId || null,
    });

    const nowIso = new Date().toISOString();
    const updateRes = db.prepare(`
      UPDATE hotspot_voucher_applications
      SET status = 'APPROVED',
          voucher_code_issued = ?,
          issued_session_id = ?,
          processed_by_user_id = ?,
          processed_by_name = ?,
          processed_at = ?
      WHERE id = ? AND status = 'PENDING'
    `).run(
      session.voucherCode,
      session.id,
      params.processedByUserId,
      params.processedByName,
      nowIso,
      params.applicationId
    );
    if (!updateRes.changes) {
      throw new Error('Ombi hili limekwishashughulikiwa tayari na mhudumu mwingine.');
    }

    // Auto-dispatch SMS/WhatsApp message to customer if phone number provided
    if (existing.customer_phone && existing.customer_phone.length >= 9) {
      const msgBody = `Habari ${existing.customer_name}, vocha yako ya Avalon Wi-Fi imewashwa! Vocha: ${session.voucherCode}. Kifurushi: ${plan.name} (${plan.speedLimitMbps} Mbps). Unganisha Wi-Fi ya '${router?.ssid || 'Avalon Wi-Fi'}' kuanza kutumia intaneti yenye kasi!`;
      enqueueOutboxMessage({
        channel: 'SMS',
        recipient: existing.customer_phone,
        subject: 'Vocha ya Avalon Wi-Fi',
        body: msgBody,
        messageKind: 'HOTSPOT_VOUCHER',
        relatedEntityType: 'HOTSPOT_SESSION',
        relatedEntityId: session.id,
        branchId: existing.branch_id,
        createdByUserId: params.processedByUserId,
        createdByName: params.processedByName,
      });
    }

    const updatedApp = db
      .prepare(`SELECT * FROM hotspot_voucher_applications WHERE id = ?`)
      .get(params.applicationId) as Parameters<typeof mapHotspotApplicationRow>[0];

    return {
      application: mapHotspotApplicationRow(updatedApp),
      session,
    };
  });
}

export function rejectHotspotVoucherApplication(
  applicationId: string,
  processedByUserId: string,
  processedByName: string
): HotspotVoucherApplication | null {
  return withDbTransaction(() => {
    const db = ensureDb();
    const nowIso = new Date().toISOString();
    const res = db
      .prepare(
        `UPDATE hotspot_voucher_applications
         SET status = 'REJECTED',
             processed_by_user_id = ?,
             processed_by_name = ?,
             processed_at = ?
         WHERE id = ? AND status = 'PENDING'`
      )
      .run(processedByUserId, processedByName, nowIso, applicationId);
    if (!res.changes) return null;
    const row = db
      .prepare(`SELECT * FROM hotspot_voucher_applications WHERE id = ?`)
      .get(applicationId) as Parameters<typeof mapHotspotApplicationRow>[0];
    return mapHotspotApplicationRow(row);
  });
}

export function deleteHotspotVoucherApplication(applicationId: string): boolean {
  const db = ensureDb();
  const res = db.prepare(`DELETE FROM hotspot_voucher_applications WHERE id = ?`).run(applicationId);
  return Number(res.changes || 0) > 0;
}

function cleanBulkIds(rawIds: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawIds) {
    if (typeof raw !== 'string') continue;
    const id = raw.trim();
    if (!id || id.length > 120 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= 500) break;
  }
  return out;
}

export function deleteHotspotVoucherApplicationsBulk(applicationIds: string[]): number {
  const ids = cleanBulkIds(applicationIds);
  if (ids.length === 0) return 0;
  return withDbTransaction(() => {
    const db = ensureDb();
    const ph = ids.map(() => '?').join(',');
    const res = db
      .prepare(`DELETE FROM hotspot_voucher_applications WHERE id IN (${ph})`)
      .run(...ids);
    return Number(res.changes || 0);
  });
}

export function findHotspotSessionByVoucher(voucherCode: string): HotspotSession | null {
  expireDueHotspotSessions();
  const cleanCode = voucherCode.trim().toUpperCase();
  if (!cleanCode) return null;
  const db = ensureDb();
  let row = db
    .prepare(`SELECT * FROM hotspot_sessions WHERE voucher_code = ? LIMIT 1`)
    .get(cleanCode) as Parameters<typeof mapHotspotSessionRow>[0] | undefined;
  if (!row) {
    const compact = cleanCode.replace(/[^A-Z0-9]/g, '');
    if (compact.length === 10 && compact.startsWith('AV')) {
      const formatted = `AV-${compact.slice(2, 6)}-${compact.slice(6, 10)}`;
      row = db
        .prepare(`SELECT * FROM hotspot_sessions WHERE voucher_code = ? LIMIT 1`)
        .get(formatted) as Parameters<typeof mapHotspotSessionRow>[0] | undefined;
    }
  }
  return row ? mapHotspotSessionRow(row) : null;
}

export function bindHotspotSessionDevice(
  sessionId: string,
  customerMac: string,
  customerIp: string,
  routerId?: string,
  routerName?: string
): HotspotSession | null {
  return withDbTransaction(() => {
    const db = ensureDb();
    const existing = db
      .prepare(`SELECT * FROM hotspot_sessions WHERE id = ?`)
      .get(sessionId) as Parameters<typeof mapHotspotSessionRow>[0] | undefined;
    if (!existing) return null;

    const normMac = normalizeHotspotMacAddress(customerMac);
    const cleanMac = normMac === 'INVALID' ? '' : normMac;
    const cleanIp = customerIp.trim().slice(0, 64);
    const nextMac = existing.customer_mac || cleanMac;
    const nextIp = cleanIp || existing.customer_ip;
    const nextRouterId = existing.router_id || routerId || null;
    const nextRouterName = existing.router_name || routerName || null;
    const nowIso = new Date().toISOString();

    db.prepare(`
      UPDATE hotspot_sessions
      SET customer_mac = ?,
          customer_ip = ?,
          router_id = ?,
          router_name = ?,
          last_heartbeat_at = ?
      WHERE id = ?
    `).run(nextMac, nextIp, nextRouterId, nextRouterName, nowIso, sessionId);

    const updated = db
      .prepare(`SELECT * FROM hotspot_sessions WHERE id = ?`)
      .get(sessionId) as Parameters<typeof mapHotspotSessionRow>[0];
    return mapHotspotSessionRow(updated);
  });
}

// ============================================================================
// HOTSPOT ANTI-FRAUD SETTINGS & SECURITY ALERTS
// ============================================================================

const DEFAULT_HOTSPOT_SECURITY_SETTINGS: HotspotSecuritySettings = {
  antiFraudEnabled: true,
  blockFreeWithoutOwner: true,
  autoLockSuspiciousVoucherIssue: true,
  alertOwnerWhatsAppSms: true,
  emergencyLockdown: false,
  maxVouchersPerStaff15Min: 12,
  maxRevokesPerStaffHour: 3,
  maxFailedVoucherAttempts15Min: 5,
  maxPendingAppsPerCustomerHour: 3,
  updatedAt: new Date(0).toISOString(),
};

export function getHotspotSecuritySettings(): HotspotSecuritySettings {
  const db = ensureDb();
  const row = db
    .prepare(`SELECT * FROM hotspot_security_settings WHERE id = 1`)
    .get() as
    | {
        anti_fraud_enabled: number;
        block_free_without_owner: number;
        auto_lock_suspicious_voucher_issue: number;
        alert_owner_whatsapp_sms: number;
        emergency_lockdown: number;
        max_vouchers_per_staff_15m: number;
        max_revokes_per_staff_1h: number;
        max_failed_voucher_attempts_15m: number;
        max_pending_apps_per_customer_1h: number;
        updated_at: string;
      }
    | undefined;
  if (!row) {
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT OR IGNORE INTO hotspot_security_settings (
        id, anti_fraud_enabled, block_free_without_owner, auto_lock_suspicious_voucher_issue,
        alert_owner_whatsapp_sms, emergency_lockdown, max_vouchers_per_staff_15m,
        max_revokes_per_staff_1h, max_failed_voucher_attempts_15m, max_pending_apps_per_customer_1h,
        updated_at
      ) VALUES (1, 1, 1, 1, 1, 0, 12, 3, 5, 3, ?)
    `).run(nowIso);
    return { ...DEFAULT_HOTSPOT_SECURITY_SETTINGS, updatedAt: nowIso };
  }
  return {
    antiFraudEnabled: Boolean(row.anti_fraud_enabled),
    blockFreeWithoutOwner: Boolean(row.block_free_without_owner),
    autoLockSuspiciousVoucherIssue: Boolean(row.auto_lock_suspicious_voucher_issue),
    alertOwnerWhatsAppSms: Boolean(row.alert_owner_whatsapp_sms),
    emergencyLockdown: Boolean(row.emergency_lockdown),
    maxVouchersPerStaff15Min: Math.max(2, Number(row.max_vouchers_per_staff_15m) || 12),
    maxRevokesPerStaffHour: Math.max(1, Number(row.max_revokes_per_staff_1h) || 3),
    maxFailedVoucherAttempts15Min: Math.max(2, Number(row.max_failed_voucher_attempts_15m) || 5),
    maxPendingAppsPerCustomerHour: Math.max(1, Number(row.max_pending_apps_per_customer_1h) || 3),
    updatedAt: row.updated_at,
  };
}

export function updateHotspotSecuritySettings(
  patch: Partial<HotspotSecuritySettings>
): HotspotSecuritySettings {
  return withDbTransaction(() => {
    const cur = getHotspotSecuritySettings();
    const next: HotspotSecuritySettings = {
      antiFraudEnabled:
        typeof patch.antiFraudEnabled === 'boolean'
          ? patch.antiFraudEnabled
          : cur.antiFraudEnabled,
      blockFreeWithoutOwner:
        typeof patch.blockFreeWithoutOwner === 'boolean'
          ? patch.blockFreeWithoutOwner
          : cur.blockFreeWithoutOwner,
      autoLockSuspiciousVoucherIssue:
        typeof patch.autoLockSuspiciousVoucherIssue === 'boolean'
          ? patch.autoLockSuspiciousVoucherIssue
          : cur.autoLockSuspiciousVoucherIssue,
      alertOwnerWhatsAppSms:
        typeof patch.alertOwnerWhatsAppSms === 'boolean'
          ? patch.alertOwnerWhatsAppSms
          : cur.alertOwnerWhatsAppSms,
      emergencyLockdown:
        typeof patch.emergencyLockdown === 'boolean'
          ? patch.emergencyLockdown
          : cur.emergencyLockdown,
      maxVouchersPerStaff15Min:
        typeof patch.maxVouchersPerStaff15Min === 'number' && Number.isFinite(patch.maxVouchersPerStaff15Min)
          ? Math.max(2, Math.min(200, Math.round(patch.maxVouchersPerStaff15Min)))
          : cur.maxVouchersPerStaff15Min,
      maxRevokesPerStaffHour:
        typeof patch.maxRevokesPerStaffHour === 'number' && Number.isFinite(patch.maxRevokesPerStaffHour)
          ? Math.max(1, Math.min(50, Math.round(patch.maxRevokesPerStaffHour)))
          : cur.maxRevokesPerStaffHour,
      maxFailedVoucherAttempts15Min:
        typeof patch.maxFailedVoucherAttempts15Min === 'number' &&
        Number.isFinite(patch.maxFailedVoucherAttempts15Min)
          ? Math.max(2, Math.min(50, Math.round(patch.maxFailedVoucherAttempts15Min)))
          : cur.maxFailedVoucherAttempts15Min,
      maxPendingAppsPerCustomerHour:
        typeof patch.maxPendingAppsPerCustomerHour === 'number' &&
        Number.isFinite(patch.maxPendingAppsPerCustomerHour)
          ? Math.max(1, Math.min(20, Math.round(patch.maxPendingAppsPerCustomerHour)))
          : cur.maxPendingAppsPerCustomerHour,
      updatedAt: new Date().toISOString(),
    };
    const db = ensureDb();
    db.prepare(`
      INSERT OR REPLACE INTO hotspot_security_settings (
        id, anti_fraud_enabled, block_free_without_owner, auto_lock_suspicious_voucher_issue,
        alert_owner_whatsapp_sms, emergency_lockdown, max_vouchers_per_staff_15m,
        max_revokes_per_staff_1h, max_failed_voucher_attempts_15m, max_pending_apps_per_customer_1h,
        updated_at
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      next.antiFraudEnabled ? 1 : 0,
      next.blockFreeWithoutOwner ? 1 : 0,
      next.autoLockSuspiciousVoucherIssue ? 1 : 0,
      next.alertOwnerWhatsAppSms ? 1 : 0,
      next.emergencyLockdown ? 1 : 0,
      next.maxVouchersPerStaff15Min,
      next.maxRevokesPerStaffHour,
      next.maxFailedVoucherAttempts15Min,
      next.maxPendingAppsPerCustomerHour,
      next.updatedAt
    );
    return next;
  });
}

function mapHotspotSecurityAlertRow(r: {
  id: string;
  alert_type: HotspotFraudAlertType;
  severity: 'WARNING' | 'CRITICAL';
  blocked: number;
  summary: string;
  actor_user_id: string | null;
  actor_name: string | null;
  branch_id: string | null;
  target_mac: string | null;
  target_phone: string | null;
  client_ip: string | null;
  voucher_code: string | null;
  resolved: number;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
}): HotspotSecurityAlert {
  return {
    id: r.id,
    alertType: r.alert_type,
    severity: r.severity,
    blocked: Boolean(r.blocked),
    summary: r.summary,
    actorUserId: r.actor_user_id,
    actorName: r.actor_name,
    branchId: r.branch_id,
    targetMac: r.target_mac,
    targetPhone: r.target_phone,
    clientIp: r.client_ip,
    voucherCode: r.voucher_code,
    resolved: Boolean(r.resolved),
    resolvedBy: r.resolved_by,
    resolvedAt: r.resolved_at,
    createdAt: r.created_at,
  };
}

export function recordHotspotSecurityAlert(params: {
  alertType: HotspotFraudAlertType;
  severity: 'WARNING' | 'CRITICAL';
  blocked: boolean;
  summary: string;
  actorUserId?: string | null;
  actorName?: string | null;
  branchId?: string | null;
  targetMac?: string | null;
  targetPhone?: string | null;
  clientIp?: string | null;
  voucherCode?: string | null;
}): HotspotSecurityAlert {
  const db = ensureDb();
  const id = `hsa-${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();
  db.prepare(`
    INSERT INTO hotspot_security_alerts (
      id, alert_type, severity, blocked, summary, actor_user_id, actor_name,
      branch_id, target_mac, target_phone, client_ip, voucher_code,
      resolved, resolved_by, resolved_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?)
  `).run(
    id,
    params.alertType,
    params.severity,
    params.blocked ? 1 : 0,
    params.summary.slice(0, 400),
    params.actorUserId || null,
    params.actorName || null,
    params.branchId || null,
    params.targetMac || null,
    params.targetPhone || null,
    params.clientIp || null,
    params.voucherCode || null,
    nowIso
  );
  const row = db
    .prepare(`SELECT * FROM hotspot_security_alerts WHERE id = ?`)
    .get(id) as Parameters<typeof mapHotspotSecurityAlertRow>[0];
  return mapHotspotSecurityAlertRow(row);
}

export function listHotspotSecurityAlerts(
  limit = 60,
  onlyUnresolved = false
): HotspotSecurityAlert[] {
  const db = ensureDb();
  const sql = onlyUnresolved
    ? `SELECT * FROM hotspot_security_alerts WHERE resolved = 0 ORDER BY created_at DESC LIMIT ?`
    : `SELECT * FROM hotspot_security_alerts ORDER BY resolved ASC, created_at DESC LIMIT ?`;
  const rows = db
    .prepare(sql)
    .all(Math.max(1, Math.min(200, limit))) as Parameters<typeof mapHotspotSecurityAlertRow>[0][];
  return rows.map(mapHotspotSecurityAlertRow);
}

export function resolveHotspotSecurityAlert(
  alertId: string,
  resolvedByName: string
): HotspotSecurityAlert | null {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE hotspot_security_alerts
       SET resolved = 1, resolved_by = ?, resolved_at = ?
       WHERE id = ?`
    )
    .run(resolvedByName, nowIso, alertId);
  if (!res.changes) return null;
  const row = db
    .prepare(`SELECT * FROM hotspot_security_alerts WHERE id = ?`)
    .get(alertId) as Parameters<typeof mapHotspotSecurityAlertRow>[0] | undefined;
  return row ? mapHotspotSecurityAlertRow(row) : null;
}

export function resolveAllHotspotSecurityAlerts(resolvedByName: string): number {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE hotspot_security_alerts
       SET resolved = 1, resolved_by = ?, resolved_at = ?
       WHERE resolved = 0`
    )
    .run(resolvedByName, nowIso);
  return Number(res.changes || 0);
}

export function countRecentHotspotSessionsByStaff(userId: string, minutes: number): number {
  const db = ensureDb();
  const sinceIso = new Date(Date.now() - Math.max(1, minutes) * 60_000).toISOString();
  const row = db
    .prepare(
      `SELECT COUNT(*) as cnt FROM hotspot_sessions
       WHERE created_by_user_id = ? AND started_at >= ?`
    )
    .get(userId, sinceIso) as { cnt?: number } | undefined;
  return Number(row?.cnt || 0);
}

export function countRecentHotspotRevokesByStaff(userId: string, minutes: number): number {
  const db = ensureDb();
  const sinceIso = new Date(Date.now() - Math.max(1, minutes) * 60_000).toISOString();
  const rows = db
    .prepare(
      `SELECT payload_json FROM money_audit_logs
       WHERE action = 'HOTSPOT_VOUCHER_REVOKED' AND timestamp >= ?`
    )
    .all(sinceIso) as Array<{ payload_json: string }>;
  let cnt = 0;
  for (const r of rows) {
    try {
      const parsed = JSON.parse(r.payload_json) as { userId?: string };
      if (parsed.userId === userId) cnt += 1;
    } catch {
      // Ignore malformed JSON log
    }
  }
  return cnt;
}

export function countRecentPendingAppsByPhoneOrMac(
  phone: string,
  mac: string,
  minutes: number
): number {
  const db = ensureDb();
  const sinceIso = new Date(Date.now() - Math.max(1, minutes) * 60_000).toISOString();
  const cleanPhone = phone.replace(/\D+/g, '');
  const cleanMac = mac.trim().toUpperCase();
  if (!cleanPhone && !cleanMac) return 0;
  if (cleanMac && cleanPhone) {
    const tail = cleanPhone.slice(-9);
    const row = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM hotspot_voucher_applications
         WHERE status = 'PENDING' AND created_at >= ?
           AND (REPLACE(REPLACE(customer_phone, ' ', ''), '+', '') LIKE ? OR UPPER(device_mac) = ?)`
      )
      .get(sinceIso, `%${tail}`, cleanMac) as { cnt?: number } | undefined;
    return Number(row?.cnt || 0);
  }
  const tail = cleanPhone.slice(-9);
  const row = db
    .prepare(
      `SELECT COUNT(*) as cnt FROM hotspot_voucher_applications
       WHERE status = 'PENDING' AND created_at >= ?
         AND REPLACE(REPLACE(customer_phone, ' ', ''), '+', '') LIKE ?`
    )
    .get(sinceIso, `%${tail}`) as { cnt?: number } | undefined;
  return Number(row?.cnt || 0);
}

export function countRecentUnresolvedLockAlertsForActor(
  userId: string,
  minutes: number
): number {
  const db = ensureDb();
  const sinceIso = new Date(Date.now() - Math.max(1, minutes) * 60_000).toISOString();
  const row = db
    .prepare(
      `SELECT COUNT(*) as cnt FROM hotspot_security_alerts
       WHERE resolved = 0
         AND blocked = 1
         AND actor_user_id = ?
         AND alert_type IN ('STAFF_BURST', 'EXCESS_REVOKES')
         AND created_at >= ?`
    )
    .get(userId, sinceIso) as { cnt?: number } | undefined;
  return Number(row?.cnt || 0);
}

// ============================================================================
// DIRECT IN-APP MESSAGING & PERSISTENT OUTBOX HELPERS
// ============================================================================

export function getMessagingSettingsRow(): {
  systemEmail: string;
  businessPhone: string;
  businessWhatsapp: string;
  autoThankYouEnabled: boolean;
  thankYouTemplate: string;
  autoSendPosReceiptEnabled: boolean;
  autoReceiptChannel: 'WHATSAPP' | 'SMS' | 'BOTH';
  autoEodReportEnabled: boolean;
  autoEodReportHourEat: number;
  ownerAlertPhone: string;
  autoDebtReminderEnabled: boolean;
  lastEodSentDateEat: string | null;
  lastDebtReminderDateEat: string | null;
  smsGatewayMode: MessagingSettings['smsGatewayMode'];
  hasDeviceBridgeToken: boolean;
  deviceBridgeTokenHash: string | null;
  updatedAt: string;
} {
  const db = ensureDb();
  const row = db
    .prepare(`SELECT * FROM messaging_settings WHERE id = 'default'`)
    .get() as
    | {
        system_email: string;
        business_phone: string;
        business_whatsapp: string;
        auto_thank_you_enabled: number;
        thank_you_template: string;
        auto_send_pos_receipt_enabled?: number;
        auto_receipt_channel?: string;
        auto_eod_report_enabled?: number;
        auto_eod_report_hour_eat?: number;
        owner_alert_phone?: string;
        auto_debt_reminder_enabled?: number;
        last_eod_sent_date_eat?: string | null;
        last_debt_reminder_date_eat?: string | null;
        sms_gateway_mode: MessagingSettings['smsGatewayMode'];
        device_bridge_token_hash: string | null;
        updated_at: string;
      }
    | undefined;
  if (!row) {
    const nowIso = new Date().toISOString();
    return {
      systemEmail: 'avalonpossystem@gmail.com',
      businessPhone: '0613601119',
      businessWhatsapp: '0613601119',
      autoThankYouEnabled: true,
      thankYouTemplate:
        'Asante sana {customer} kwa kufanya biashara na AVALON! Risiti {ref} ya {amount} imekamilika. Kwa huduma wasiliana nasi 0613601119.',
      autoSendPosReceiptEnabled: true,
      autoReceiptChannel: 'WHATSAPP',
      autoEodReportEnabled: true,
      autoEodReportHourEat: 21,
      ownerAlertPhone: '0613601119',
      autoDebtReminderEnabled: true,
      lastEodSentDateEat: null,
      lastDebtReminderDateEat: null,
      smsGatewayMode: 'ANDROID_SIM_BRIDGE',
      hasDeviceBridgeToken: false,
      deviceBridgeTokenHash: null,
      updatedAt: nowIso,
    };
  }
  const chRaw = (row.auto_receipt_channel || 'WHATSAPP').toUpperCase();
  const autoReceiptChannel: 'WHATSAPP' | 'SMS' | 'BOTH' =
    chRaw === 'SMS' || chRaw === 'BOTH' ? chRaw : 'WHATSAPP';
  const rawHour = Number(row.auto_eod_report_hour_eat ?? 21);
  return {
    systemEmail: row.system_email,
    businessPhone: row.business_phone,
    businessWhatsapp: row.business_whatsapp,
    autoThankYouEnabled: Boolean(row.auto_thank_you_enabled),
    thankYouTemplate: row.thank_you_template,
    autoSendPosReceiptEnabled:
      row.auto_send_pos_receipt_enabled === undefined
        ? true
        : Boolean(row.auto_send_pos_receipt_enabled),
    autoReceiptChannel,
    autoEodReportEnabled:
      row.auto_eod_report_enabled === undefined
        ? true
        : Boolean(row.auto_eod_report_enabled),
    autoEodReportHourEat:
      Number.isFinite(rawHour) && rawHour >= 0 && rawHour <= 23 ? Math.floor(rawHour) : 21,
    ownerAlertPhone: (row.owner_alert_phone || row.business_whatsapp || row.business_phone || '0613601119').trim(),
    autoDebtReminderEnabled:
      row.auto_debt_reminder_enabled === undefined
        ? true
        : Boolean(row.auto_debt_reminder_enabled),
    lastEodSentDateEat: row.last_eod_sent_date_eat || null,
    lastDebtReminderDateEat: row.last_debt_reminder_date_eat || null,
    smsGatewayMode: row.sms_gateway_mode,
    hasDeviceBridgeToken: Boolean(row.device_bridge_token_hash),
    deviceBridgeTokenHash: row.device_bridge_token_hash,
    updatedAt: row.updated_at,
  };
}

export function updateMessagingSettingsRow(params: {
  systemEmail?: string;
  businessPhone?: string;
  businessWhatsapp?: string;
  autoThankYouEnabled?: boolean;
  thankYouTemplate?: string;
  autoSendPosReceiptEnabled?: boolean;
  autoReceiptChannel?: 'WHATSAPP' | 'SMS' | 'BOTH';
  autoEodReportEnabled?: boolean;
  autoEodReportHourEat?: number;
  ownerAlertPhone?: string;
  autoDebtReminderEnabled?: boolean;
  lastEodSentDateEat?: string | null;
  lastDebtReminderDateEat?: string | null;
  smsGatewayMode?: MessagingSettings['smsGatewayMode'];
}) {
  return withDbTransaction(() => {
    const db = ensureDb();
    const cur = getMessagingSettingsRow();
    const nowIso = new Date().toISOString();
    const nextHour =
      typeof params.autoEodReportHourEat === 'number' &&
      Number.isFinite(params.autoEodReportHourEat)
        ? Math.max(0, Math.min(23, Math.floor(params.autoEodReportHourEat)))
        : cur.autoEodReportHourEat;
    db.prepare(`
      INSERT INTO messaging_settings (
        id, system_email, business_phone, business_whatsapp,
        auto_thank_you_enabled, thank_you_template,
        auto_send_pos_receipt_enabled, auto_receipt_channel,
        auto_eod_report_enabled, auto_eod_report_hour_eat,
        owner_alert_phone, auto_debt_reminder_enabled,
        last_eod_sent_date_eat, last_debt_reminder_date_eat,
        sms_gateway_mode, device_bridge_token_hash, updated_at
      ) VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        system_email = excluded.system_email,
        business_phone = excluded.business_phone,
        business_whatsapp = excluded.business_whatsapp,
        auto_thank_you_enabled = excluded.auto_thank_you_enabled,
        thank_you_template = excluded.thank_you_template,
        auto_send_pos_receipt_enabled = excluded.auto_send_pos_receipt_enabled,
        auto_receipt_channel = excluded.auto_receipt_channel,
        auto_eod_report_enabled = excluded.auto_eod_report_enabled,
        auto_eod_report_hour_eat = excluded.auto_eod_report_hour_eat,
        owner_alert_phone = excluded.owner_alert_phone,
        auto_debt_reminder_enabled = excluded.auto_debt_reminder_enabled,
        last_eod_sent_date_eat = excluded.last_eod_sent_date_eat,
        last_debt_reminder_date_eat = excluded.last_debt_reminder_date_eat,
        sms_gateway_mode = excluded.sms_gateway_mode,
        updated_at = excluded.updated_at
    `).run(
      params.systemEmail?.trim() || cur.systemEmail,
      params.businessPhone?.trim() || cur.businessPhone,
      params.businessWhatsapp?.trim() || cur.businessWhatsapp,
      typeof params.autoThankYouEnabled === 'boolean'
        ? params.autoThankYouEnabled
          ? 1
          : 0
        : cur.autoThankYouEnabled
        ? 1
        : 0,
      params.thankYouTemplate?.trim() || cur.thankYouTemplate,
      typeof params.autoSendPosReceiptEnabled === 'boolean'
        ? params.autoSendPosReceiptEnabled
          ? 1
          : 0
        : cur.autoSendPosReceiptEnabled
        ? 1
        : 0,
      params.autoReceiptChannel || cur.autoReceiptChannel,
      typeof params.autoEodReportEnabled === 'boolean'
        ? params.autoEodReportEnabled
          ? 1
          : 0
        : cur.autoEodReportEnabled
        ? 1
        : 0,
      nextHour,
      params.ownerAlertPhone?.trim() || cur.ownerAlertPhone,
      typeof params.autoDebtReminderEnabled === 'boolean'
        ? params.autoDebtReminderEnabled
          ? 1
          : 0
        : cur.autoDebtReminderEnabled
        ? 1
        : 0,
      params.lastEodSentDateEat !== undefined
        ? params.lastEodSentDateEat
        : cur.lastEodSentDateEat,
      params.lastDebtReminderDateEat !== undefined
        ? params.lastDebtReminderDateEat
        : cur.lastDebtReminderDateEat,
      params.smsGatewayMode || cur.smsGatewayMode,
      cur.deviceBridgeTokenHash,
      nowIso
    );
    return getMessagingSettingsRow();
  });
}

export function rotateDeviceBridgeToken(): string {
  return withDbTransaction(() => {
    const db = ensureDb();
    const plain = `AVLSIM-${crypto.randomBytes(18).toString('hex')}`;
    const hash = sha256Hex(plain);
    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE messaging_settings SET device_bridge_token_hash = ?, updated_at = ? WHERE id = 'default'`
    ).run(hash, nowIso);
    return plain;
  });
}

export function verifyDeviceBridgeToken(plainToken: string): boolean {
  const token = plainToken.trim();
  if (!token) return false;
  const envToken = (process.env.AVALON_DEVICE_BRIDGE_TOKEN || '').trim();
  if (envToken && timingSafeHexEquals(sha256Hex(token), sha256Hex(envToken))) {
    return true;
  }
  const settings = getMessagingSettingsRow();
  if (!settings.deviceBridgeTokenHash) return false;
  return timingSafeHexEquals(sha256Hex(token), settings.deviceBridgeTokenHash);
}

function mapOutboxRow(r: {
  id: string;
  channel: MessageChannel;
  recipient: string;
  subject: string;
  body: string;
  sender_phone: string;
  sender_email: string;
  related_entity_type: string;
  related_entity_id: string;
  message_kind: MessageOutboxItem['messageKind'];
  status: MessageOutboxStatus;
  attempts: number;
  last_error: string | null;
  next_retry_at: string | null;
  created_at: string;
  sent_at: string | null;
  branch_id: string | null;
  created_by_user_id: string | null;
  created_by_name: string | null;
}): MessageOutboxItem {
  return {
    id: r.id,
    channel: r.channel,
    recipient: r.recipient,
    subject: r.subject,
    body: r.body,
    senderPhone: r.sender_phone,
    senderEmail: r.sender_email,
    relatedEntityType: r.related_entity_type,
    relatedEntityId: r.related_entity_id,
    messageKind: r.message_kind,
    status: r.status,
    attempts: Number(r.attempts || 0),
    lastError: r.last_error,
    nextRetryAt: r.next_retry_at,
    createdAt: r.created_at,
    sentAt: r.sent_at,
    branchId: r.branch_id,
    createdByUserId: r.created_by_user_id,
    createdByName: r.created_by_name,
  };
}

export function enqueueOutboxMessage(params: {
  channel: MessageChannel;
  recipient: string;
  subject?: string;
  body: string;
  senderPhone?: string;
  senderEmail?: string;
  relatedEntityType?: string;
  relatedEntityId?: string;
  messageKind?: MessageOutboxItem['messageKind'];
  branchId?: string | null;
  createdByUserId?: string | null;
  createdByName?: string | null;
}): MessageOutboxItem {
  return withDbTransaction(() => {
    const db = ensureDb();
    const settings = getMessagingSettingsRow();
    const id = `msg-${crypto.randomUUID().slice(0, 12)}`;
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO message_outbox (
        id, channel, recipient, subject, body, sender_phone, sender_email,
        related_entity_type, related_entity_id, message_kind,
        status, attempts, last_error, next_retry_at, created_at, sent_at,
        branch_id, created_by_user_id, created_by_name
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'QUEUED', 0, NULL, NULL, ?, NULL, ?, ?, ?)
    `).run(
      id,
      params.channel,
      params.recipient.trim(),
      (params.subject || '').trim(),
      params.body.trim(),
      (params.senderPhone || settings.businessPhone).trim(),
      (params.senderEmail || settings.systemEmail).trim(),
      (params.relatedEntityType || '').trim(),
      (params.relatedEntityId || '').trim(),
      params.messageKind || 'GENERAL',
      nowIso,
      params.branchId ?? null,
      params.createdByUserId ?? null,
      params.createdByName ?? null
    );
    const row = db
      .prepare(`SELECT * FROM message_outbox WHERE id = ?`)
      .get(id) as Parameters<typeof mapOutboxRow>[0];
    return mapOutboxRow(row);
  });
}

export function listOutboxMessages(options?: {
  status?: MessageOutboxStatus;
  channel?: MessageChannel;
  limit?: number;
}): MessageOutboxItem[] {
  const db = ensureDb();
  const clauses: string[] = [];
  const args: Array<string | number> = [];
  if (options?.status) {
    clauses.push(`status = ?`);
    args.push(options.status);
  }
  if (options?.channel) {
    clauses.push(`channel = ?`);
    args.push(options.channel);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(300, options?.limit ?? 150));
  const rows = db
    .prepare(`SELECT * FROM message_outbox ${where} ORDER BY created_at DESC LIMIT ?`)
    .all(...args, limit) as Parameters<typeof mapOutboxRow>[0][];
  return rows.map(mapOutboxRow);
}

export function getOutboxCounts(): { queued: number; failed: number; sent: number } {
  const db = ensureDb();
  const rows = db
    .prepare(`SELECT status, COUNT(*) AS cnt FROM message_outbox GROUP BY status`)
    .all() as Array<{ status: string; cnt: number }>;
  const counts = { queued: 0, failed: 0, sent: 0 };
  for (const r of rows) {
    if (r.status === 'QUEUED') counts.queued = Number(r.cnt || 0);
    else if (r.status === 'FAILED') counts.failed = Number(r.cnt || 0);
    else if (r.status === 'SENT') counts.sent = Number(r.cnt || 0);
  }
  return counts;
}

export function updateOutboxMessageStatus(params: {
  id: string;
  status: MessageOutboxStatus;
  lastError?: string | null;
  incrementAttempt?: boolean;
  nextRetryAt?: string | null;
}): MessageOutboxItem | null {
  return withDbTransaction(() => {
    const db = ensureDb();
    const nowIso = new Date().toISOString();
    const res = db
      .prepare(`
        UPDATE message_outbox
        SET status = ?,
            attempts = attempts + ?,
            last_error = ?,
            next_retry_at = ?,
            sent_at = CASE WHEN ? = 'SENT' THEN COALESCE(sent_at, ?) ELSE sent_at END
        WHERE id = ?
      `)
      .run(
        params.status,
        params.incrementAttempt ? 1 : 0,
        params.status === 'SENT' ? null : (params.lastError ?? null),
        params.status === 'SENT' ? null : (params.nextRetryAt ?? null),
        params.status,
        nowIso,
        params.id
      );
    if (!res.changes) return null;
    const row = db
      .prepare(`SELECT * FROM message_outbox WHERE id = ?`)
      .get(params.id) as Parameters<typeof mapOutboxRow>[0];
    return mapOutboxRow(row);
  });
}

export function pullQueuedMessagesForDevice(
  channels: MessageChannel[],
  limit = 20
): MessageOutboxItem[] {
  const db = ensureDb();
  const cleanChannels = channels.filter(
    (c): c is MessageChannel => c === 'SMS' || c === 'WHATSAPP' || c === 'EMAIL'
  );
  if (cleanChannels.length === 0) return [];
  const ph = cleanChannels.map(() => '?').join(', ');
  const nowIso = new Date().toISOString();
  const rows = db
    .prepare(
      `SELECT * FROM message_outbox
       WHERE channel IN (${ph})
         AND status IN ('QUEUED', 'FAILED')
         AND attempts < 10
         AND (next_retry_at IS NULL OR next_retry_at <= ?)
       ORDER BY created_at ASC
       LIMIT ?`
    )
    .all(...cleanChannels, nowIso, Math.max(1, Math.min(50, limit))) as Parameters<
    typeof mapOutboxRow
  >[0][];
  return rows.map(mapOutboxRow);
}

export interface StoredOutboxMedia {
  outboxId: string;
  mimeType: 'image/png' | 'image/jpeg' | 'application/pdf';
  fileName: string;
  base64: string;
}

export function saveOutboxMessageMedia(params: {
  outboxId: string;
  mimeType: 'image/png' | 'image/jpeg' | 'application/pdf';
  fileName: string;
  base64: string;
}): void {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT OR REPLACE INTO message_outbox_media (outbox_id, mime_type, file_name, base64_data, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(params.outboxId, params.mimeType, params.fileName, params.base64, nowIso);
}

export function getOutboxMessageMedia(outboxId: string): StoredOutboxMedia | null {
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT outbox_id, mime_type, file_name, base64_data
       FROM message_outbox_media
       WHERE outbox_id = ?`
    )
    .get(outboxId) as
    | {
        outbox_id: string;
        mime_type: 'image/png' | 'image/jpeg' | 'application/pdf';
        file_name: string;
        base64_data: string;
      }
    | undefined;
  if (!row) return null;
  return {
    outboxId: row.outbox_id,
    mimeType: row.mime_type,
    fileName: row.file_name,
    base64: row.base64_data,
  };
}

// ---------------------------------------------------------------------------
// Live Device Presence, Location & Remote Alarms (Migration 008)
// ---------------------------------------------------------------------------

export interface StoredDevicePresence {
  sid: string;
  userId: string;
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
  locationLabel: string | null;
  locationSource: LocationSource;
  locationUpdatedAt: string | null;
  appRoute: string | null;
  heartbeatAt: string;
}

function normalizeLocationSource(val: unknown): LocationSource {
  if (val === 'GPS' || val === 'BRANCH' || val === 'IP') return val;
  return 'NONE';
}

function normalizeAlarmStatus(val: unknown): AlarmStatus {
  if (val === 'ACKED' || val === 'CANCELLED') return val;
  return 'RINGING';
}

function mapPresenceRow(row: {
  sid: string;
  user_id: string;
  lat: number | null;
  lng: number | null;
  accuracy_m: number | null;
  location_label: string | null;
  location_source: string;
  location_updated_at: string | null;
  app_route: string | null;
  heartbeat_at: string;
}): StoredDevicePresence {
  return {
    sid: row.sid,
    userId: row.user_id,
    lat: typeof row.lat === 'number' && Number.isFinite(row.lat) ? row.lat : null,
    lng: typeof row.lng === 'number' && Number.isFinite(row.lng) ? row.lng : null,
    accuracyM:
      typeof row.accuracy_m === 'number' && Number.isFinite(row.accuracy_m)
        ? row.accuracy_m
        : null,
    locationLabel: row.location_label || null,
    locationSource: normalizeLocationSource(row.location_source),
    locationUpdatedAt: row.location_updated_at || null,
    appRoute: row.app_route || null,
    heartbeatAt: row.heartbeat_at,
  };
}

function mapAlarmRow(row: {
  id: string;
  target_user_id: string;
  target_sid: string | null;
  sender_user_id: string;
  sender_name: string;
  message: string;
  status: string;
  created_at: string;
  acked_at: string | null;
  acked_sid: string | null;
  acked_device_label: string | null;
  expires_at: number;
}): DeviceAlarmRecord {
  return {
    id: row.id,
    targetUserId: row.target_user_id,
    targetSid: row.target_sid || null,
    senderUserId: row.sender_user_id,
    senderName: row.sender_name,
    message: row.message,
    status: normalizeAlarmStatus(row.status),
    createdAt: row.created_at,
    ackedAt: row.acked_at || null,
    ackedSid: row.acked_sid || null,
    ackedDeviceLabel: row.acked_device_label || null,
    expiresAt: Number(row.expires_at),
  };
}

export function upsertDevicePresence(params: {
  sid: string;
  userId: string;
  lat?: number | null;
  lng?: number | null;
  accuracyM?: number | null;
  locationLabel?: string | null;
  locationSource?: LocationSource;
  appRoute?: string | null;
  nowIso?: string;
}): StoredDevicePresence {
  const db = ensureDb();
  const nowIso = params.nowIso || new Date().toISOString();
  const existing = getDevicePresenceBySid(params.sid);

  const hasCoords =
    typeof params.lat === 'number' &&
    Number.isFinite(params.lat) &&
    params.lat >= -90 &&
    params.lat <= 90 &&
    typeof params.lng === 'number' &&
    Number.isFinite(params.lng) &&
    params.lng >= -180 &&
    params.lng <= 180;

  let nextLat = existing?.lat ?? null;
  let nextLng = existing?.lng ?? null;
  let nextAcc = existing?.accuracyM ?? null;
  let nextLabel = existing?.locationLabel ?? null;
  let nextSource: LocationSource = existing?.locationSource ?? 'NONE';
  let nextLocAt = existing?.locationUpdatedAt ?? null;

  const incomingSource: LocationSource = params.locationSource || 'NONE';

  if (hasCoords && !(incomingSource === 'IP' && nextSource === 'GPS')) {
    const movedSignificantly =
      nextLat === null ||
      nextLng === null ||
      Math.abs(nextLat - (params.lat as number)) > 0.001 ||
      Math.abs(nextLng - (params.lng as number)) > 0.001;
    nextLat = params.lat as number;
    nextLng = params.lng as number;
    nextAcc =
      typeof params.accuracyM === 'number' &&
      Number.isFinite(params.accuracyM) &&
      params.accuracyM >= 0
        ? Math.min(100_000, Math.round(params.accuracyM))
        : null;
    nextSource = incomingSource === 'IP' ? 'IP' : 'GPS';
    nextLocAt = nowIso;
    if (params.locationLabel) {
      nextLabel = params.locationLabel.slice(0, 140);
    } else if (movedSignificantly) {
      // Clear stale label when coordinates shifted significantly
      nextLabel = null;
    }
  } else if (
    ((nextSource === 'NONE' && incomingSource !== 'NONE') ||
      (nextSource === 'BRANCH' && incomingSource === 'IP')) &&
    params.locationLabel
  ) {
    nextSource = incomingSource;
    nextLabel = params.locationLabel.slice(0, 140);
    nextLocAt = nowIso;
  }

  const nextRoute =
    typeof params.appRoute === 'string' && params.appRoute.trim()
      ? params.appRoute.trim().slice(0, 64)
      : existing?.appRoute ?? null;

  db.prepare(`
    INSERT INTO device_presence (
      sid, user_id, lat, lng, accuracy_m, location_label,
      location_source, location_updated_at, app_route, heartbeat_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(sid) DO UPDATE SET
      user_id = excluded.user_id,
      lat = excluded.lat,
      lng = excluded.lng,
      accuracy_m = excluded.accuracy_m,
      location_label = excluded.location_label,
      location_source = excluded.location_source,
      location_updated_at = excluded.location_updated_at,
      app_route = excluded.app_route,
      heartbeat_at = excluded.heartbeat_at
  `).run(
    params.sid,
    params.userId,
    nextLat,
    nextLng,
    nextAcc,
    nextLabel,
    nextSource,
    nextLocAt,
    nextRoute,
    nowIso
  );

  return {
    sid: params.sid,
    userId: params.userId,
    lat: nextLat,
    lng: nextLng,
    accuracyM: nextAcc,
    locationLabel: nextLabel,
    locationSource: nextSource,
    locationUpdatedAt: nextLocAt,
    appRoute: nextRoute,
    heartbeatAt: nowIso,
  };
}

export function updateDevicePresenceLabel(sid: string, label: string): void {
  const db = ensureDb();
  const cleanLabel = label.trim().slice(0, 140);
  if (!cleanLabel) return;
  db.prepare(`UPDATE device_presence SET location_label = ? WHERE sid = ?`).run(
    cleanLabel,
    sid
  );
}

export function getDevicePresenceBySid(sid: string): StoredDevicePresence | null {
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT sid, user_id, lat, lng, accuracy_m, location_label, location_source, location_updated_at, app_route, heartbeat_at
       FROM device_presence WHERE sid = ?`
    )
    .get(sid) as Parameters<typeof mapPresenceRow>[0] | undefined;
  return row ? mapPresenceRow(row) : null;
}

export function listAllDevicePresence(): StoredDevicePresence[] {
  const db = ensureDb();
  const rows = db
    .prepare(
      `SELECT sid, user_id, lat, lng, accuracy_m, location_label, location_source, location_updated_at, app_route, heartbeat_at
       FROM device_presence`
    )
    .all() as Parameters<typeof mapPresenceRow>[0][];
  return rows.map(mapPresenceRow);
}

export function createDeviceAlarm(params: {
  id?: string;
  targetUserId: string;
  targetSid?: string | null;
  senderUserId: string;
  senderName: string;
  message: string;
  ttlMs?: number;
}): DeviceAlarmRecord {
  const db = ensureDb();
  const nowMs = Date.now();
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = nowMs + (params.ttlMs ?? 15 * 60 * 1000);
  const id = (params.id || crypto.randomUUID()).trim();
  const targetSid = params.targetSid ? params.targetSid.trim() : null;
  const senderName = params.senderName.trim().slice(0, 100) || 'Owner';
  const message = params.message.trim().slice(0, 240) || 'Owner anakuhitaji mara moja.';

  db.prepare(`
    INSERT INTO device_alarms (
      id, target_user_id, target_sid, sender_user_id, sender_name,
      message, status, created_at, acked_at, acked_sid, acked_device_label, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'RINGING', ?, NULL, NULL, NULL, ?)
  `).run(
    id,
    params.targetUserId,
    targetSid,
    params.senderUserId,
    senderName,
    message,
    createdAt,
    expiresAt
  );

  return {
    id,
    targetUserId: params.targetUserId,
    targetSid,
    senderUserId: params.senderUserId,
    senderName,
    message,
    status: 'RINGING',
    createdAt,
    ackedAt: null,
    ackedSid: null,
    ackedDeviceLabel: null,
    expiresAt,
  };
}

export function findDeviceAlarmById(id: string): DeviceAlarmRecord | null {
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT id, target_user_id, target_sid, sender_user_id, sender_name,
              message, status, created_at, acked_at, acked_sid, acked_device_label, expires_at
       FROM device_alarms WHERE id = ?`
    )
    .get(id) as Parameters<typeof mapAlarmRow>[0] | undefined;
  return row ? mapAlarmRow(row) : null;
}

export function listActiveAlarmsForUser(
  userId: string,
  sid?: string | null,
  nowMs = Date.now()
): DeviceAlarmRecord[] {
  const db = ensureDb();
  const rows = (
    sid
      ? db
          .prepare(
            `SELECT id, target_user_id, target_sid, sender_user_id, sender_name,
                    message, status, created_at, acked_at, acked_sid, acked_device_label, expires_at
             FROM device_alarms
             WHERE target_user_id = ?
               AND status = 'RINGING'
               AND expires_at > ?
               AND (target_sid IS NULL OR target_sid = ?)
             ORDER BY created_at DESC`
          )
          .all(userId, nowMs, sid)
      : db
          .prepare(
            `SELECT id, target_user_id, target_sid, sender_user_id, sender_name,
                    message, status, created_at, acked_at, acked_sid, acked_device_label, expires_at
             FROM device_alarms
             WHERE target_user_id = ?
               AND status = 'RINGING'
               AND expires_at > ?
             ORDER BY created_at DESC`
          )
          .all(userId, nowMs)
  ) as Parameters<typeof mapAlarmRow>[0][];
  return rows.map(mapAlarmRow);
}

export function listRecentAlarmsForFleet(
  sinceMs = Date.now() - 24 * 60 * 60 * 1000
): DeviceAlarmRecord[] {
  const db = ensureDb();
  const sinceIso = new Date(sinceMs).toISOString();
  const rows = db
    .prepare(
      `SELECT id, target_user_id, target_sid, sender_user_id, sender_name,
              message, status, created_at, acked_at, acked_sid, acked_device_label, expires_at
       FROM device_alarms
       WHERE created_at >= ?
       ORDER BY created_at DESC
       LIMIT 200`
    )
    .all(sinceIso) as Parameters<typeof mapAlarmRow>[0][];
  return rows.map(mapAlarmRow);
}

export function ackDeviceAlarm(params: {
  id: string;
  targetUserId: string;
  ackedSid?: string | null;
  ackedDeviceLabel?: string | null;
}): DeviceAlarmRecord | null {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  const cleanLabel = params.ackedDeviceLabel
    ? sanitizeDeviceLabelForStorage(params.ackedDeviceLabel).slice(0, 120)
    : null;
  const res = db
    .prepare(
      `UPDATE device_alarms
       SET status = 'ACKED', acked_at = ?, acked_sid = ?, acked_device_label = ?
       WHERE id = ? AND target_user_id = ? AND status = 'RINGING'`
    )
    .run(nowIso, params.ackedSid || null, cleanLabel, params.id, params.targetUserId);
  if (!Number(res.changes || 0)) {
    const existing = findDeviceAlarmById(params.id);
    if (existing && existing.targetUserId === params.targetUserId) {
      return existing;
    }
    return null;
  }
  return findDeviceAlarmById(params.id);
}

export function cancelDeviceAlarm(id: string): DeviceAlarmRecord | null {
  const db = ensureDb();
  const res = db
    .prepare(
      `UPDATE device_alarms SET status = 'CANCELLED' WHERE id = ? AND status = 'RINGING'`
    )
    .run(id);
  if (!Number(res.changes || 0)) {
    return findDeviceAlarmById(id);
  }
  return findDeviceAlarmById(id);
}

export function purgeOldDeviceAlarms(olderThanMs = Date.now() - 7 * 24 * 60 * 60 * 1000): number {
  const db = ensureDb();
  const cutoffIso = new Date(olderThanMs).toISOString();
  const res = db.prepare(`DELETE FROM device_alarms WHERE created_at < ?`).run(cutoffIso);
  return Number(res.changes || 0);
}

// ---------------------------------------------------------------------------
// Precision GPS Anchors (Routers, Branches, Geofences) & Trails (Migration 009)
// ---------------------------------------------------------------------------

function normalizeAnchorType(val: unknown): GpsAnchorType {
  if (val === 'ROUTER' || val === 'BRANCH') return val;
  return 'ZONE';
}

function mapAnchorRow(row: {
  id: string;
  entity_type: string;
  entity_id: string | null;
  name: string;
  lat: number;
  lng: number;
  geofence_radius_m: number;
  coverage_radius_m: number | null;
  notes: string | null;
  updated_by: string | null;
  updated_at: string;
}): GpsAnchorRecord {
  return {
    id: row.id,
    entityType: normalizeAnchorType(row.entity_type),
    entityId: row.entity_id || null,
    name: row.name,
    lat: Number(row.lat),
    lng: Number(row.lng),
    geofenceRadiusM: Number(row.geofence_radius_m) || 100,
    coverageRadiusM:
      typeof row.coverage_radius_m === 'number' && Number.isFinite(row.coverage_radius_m)
        ? Number(row.coverage_radius_m)
        : null,
    notes: row.notes || null,
    updatedBy: row.updated_by || null,
    updatedAt: row.updated_at,
  };
}

function mapWaypointRow(row: {
  id: number;
  user_id: string;
  sid: string;
  lat: number;
  lng: number;
  accuracy_m: number | null;
  speed_mps: number | null;
  heading_deg: number | null;
  source: string;
  recorded_at: string;
}): GpsWaypointRecord {
  return {
    id: Number(row.id),
    userId: row.user_id,
    sid: row.sid,
    lat: Number(row.lat),
    lng: Number(row.lng),
    accuracyM:
      typeof row.accuracy_m === 'number' && Number.isFinite(row.accuracy_m)
        ? Number(row.accuracy_m)
        : null,
    speedMps:
      typeof row.speed_mps === 'number' && Number.isFinite(row.speed_mps)
        ? Number(row.speed_mps)
        : null,
    headingDeg:
      typeof row.heading_deg === 'number' && Number.isFinite(row.heading_deg)
        ? Number(row.heading_deg)
        : null,
    source: normalizeLocationSource(row.source),
    recordedAt: row.recorded_at,
  };
}

export function listGpsAnchors(): GpsAnchorRecord[] {
  const db = ensureDb();
  const rows = db
    .prepare(
      `SELECT id, entity_type, entity_id, name, lat, lng,
              geofence_radius_m, coverage_radius_m, notes, updated_by, updated_at
       FROM gps_anchors
       ORDER BY entity_type ASC, name ASC`
    )
    .all() as Parameters<typeof mapAnchorRow>[0][];
  return rows.map(mapAnchorRow);
}

export function upsertGpsAnchor(params: {
  id?: string | null;
  entityType: GpsAnchorType;
  entityId?: string | null;
  name: string;
  lat: number;
  lng: number;
  geofenceRadiusM?: number;
  coverageRadiusM?: number | null;
  notes?: string | null;
  updatedBy?: string | null;
}): GpsAnchorRecord {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  const entityType = normalizeAnchorType(params.entityType);
  const entityId = params.entityId ? params.entityId.trim().slice(0, 128) : null;
  const name = params.name.trim().slice(0, 120) || 'GPS Pin';
  const lat = Number(params.lat.toFixed(6));
  const lng = Number(params.lng.toFixed(6));
  const geofenceRadiusM = Math.max(
    10,
    Math.min(10_000, Math.round(params.geofenceRadiusM ?? 100))
  );
  const coverageRadiusM =
    typeof params.coverageRadiusM === 'number' && Number.isFinite(params.coverageRadiusM)
      ? Math.max(10, Math.min(5_000, Math.round(params.coverageRadiusM)))
      : entityType === 'ROUTER'
      ? 120
      : null;
  const notes = params.notes ? params.notes.trim().slice(0, 300) : null;
  const updatedBy = params.updatedBy ? params.updatedBy.trim().slice(0, 120) : null;

  let existingId: string | null = params.id ? params.id.trim() : null;
  if (!existingId && entityId) {
    const found = db
      .prepare(
        `SELECT id FROM gps_anchors WHERE entity_type = ? AND entity_id = ?`
      )
      .get(entityType, entityId) as { id?: string } | undefined;
    if (found?.id) existingId = found.id;
  }
  const id = existingId || crypto.randomUUID();

  db.prepare(`
    INSERT INTO gps_anchors (
      id, entity_type, entity_id, name, lat, lng,
      geofence_radius_m, coverage_radius_m, notes, updated_by, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      entity_type = excluded.entity_type,
      entity_id = excluded.entity_id,
      name = excluded.name,
      lat = excluded.lat,
      lng = excluded.lng,
      geofence_radius_m = excluded.geofence_radius_m,
      coverage_radius_m = excluded.coverage_radius_m,
      notes = excluded.notes,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `).run(
    id,
    entityType,
    entityId,
    name,
    lat,
    lng,
    geofenceRadiusM,
    coverageRadiusM,
    notes,
    updatedBy,
    nowIso
  );

  const row = db
    .prepare(
      `SELECT id, entity_type, entity_id, name, lat, lng,
              geofence_radius_m, coverage_radius_m, notes, updated_by, updated_at
       FROM gps_anchors WHERE id = ?`
    )
    .get(id) as Parameters<typeof mapAnchorRow>[0];
  return mapAnchorRow(row);
}

export function deleteGpsAnchor(id: string): boolean {
  const db = ensureDb();
  const res = db.prepare(`DELETE FROM gps_anchors WHERE id = ?`).run(id);
  return Number(res.changes || 0) > 0;
}

export function getLatestGpsWaypointForUser(userId: string): GpsWaypointRecord | null {
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT id, user_id, sid, lat, lng, accuracy_m, speed_mps, heading_deg, source, recorded_at
       FROM gps_waypoints
       WHERE user_id = ?
       ORDER BY recorded_at DESC, id DESC
       LIMIT 1`
    )
    .get(userId) as Parameters<typeof mapWaypointRow>[0] | undefined;
  return row ? mapWaypointRow(row) : null;
}

export function recordGpsWaypoint(params: {
  userId: string;
  sid: string;
  lat: number;
  lng: number;
  accuracyM?: number | null;
  speedMps?: number | null;
  headingDeg?: number | null;
  source: LocationSource;
  recordedAt?: string;
}): void {
  const db = ensureDb();
  const recordedAt = params.recordedAt || new Date().toISOString();
  db.prepare(`
    INSERT INTO gps_waypoints (
      user_id, sid, lat, lng, accuracy_m, speed_mps, heading_deg, source, recorded_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.userId,
    params.sid,
    Number(params.lat.toFixed(6)),
    Number(params.lng.toFixed(6)),
    typeof params.accuracyM === 'number' && Number.isFinite(params.accuracyM)
      ? Math.round(params.accuracyM)
      : null,
    typeof params.speedMps === 'number' && Number.isFinite(params.speedMps) && params.speedMps >= 0
      ? Number(params.speedMps.toFixed(2))
      : null,
    typeof params.headingDeg === 'number' && Number.isFinite(params.headingDeg)
      ? Number((((params.headingDeg % 360) + 360) % 360).toFixed(1))
      : null,
    params.source,
    recordedAt
  );
}

export function listGpsWaypointsForUser(
  userId: string,
  hours = 24,
  limit = 400
): GpsWaypointRecord[] {
  const db = ensureDb();
  const safeHours = Math.max(1, Math.min(168, hours));
  const sinceIso = new Date(Date.now() - safeHours * 60 * 60 * 1000).toISOString();
  const rows = db
    .prepare(
      `SELECT id, user_id, sid, lat, lng, accuracy_m, speed_mps, heading_deg, source, recorded_at
       FROM gps_waypoints
       WHERE user_id = ? AND recorded_at >= ?
       ORDER BY recorded_at ASC, id ASC
       LIMIT ?`
    )
    .all(userId, sinceIso, Math.max(10, Math.min(1000, limit))) as Parameters<
    typeof mapWaypointRow
  >[0][];
  return rows.map(mapWaypointRow);
}

export function purgeOldGpsWaypoints(
  olderThanMs = Date.now() - 7 * 24 * 60 * 60 * 1000
): number {
  const db = ensureDb();
  const cutoffIso = new Date(olderThanMs).toISOString();
  const res = db
    .prepare(`DELETE FROM gps_waypoints WHERE recorded_at < ?`)
    .run(cutoffIso);
  return Number(res.changes || 0);
}

// ---------------------------------------------------------------------------
// Unified Registered Contacts Directory (Migration 010)
// ---------------------------------------------------------------------------

export type ContactSourceKind =
  | 'MANUAL'
  | 'IMPORTED_VCF'
  | 'IMPORTED_CSV'
  | 'PHONE_PICKER'
  | 'CUSTOMER'
  | 'STAFF'
  | 'RECEIPT_HISTORY';

export interface UnifiedContactItem {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  source: ContactSourceKind;
  notes: string | null;
  deletable: boolean;
}

function normalizePhoneDedupe(raw: string | null | undefined): string {
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('255') && digits.length >= 12) {
    return digits.slice(-9);
  }
  if (digits.startsWith('0') && digits.length >= 10) {
    return digits.slice(-9);
  }
  return digits.length >= 7 ? digits : '';
}

function buildContactDedupeKey(phone: string | null, email: string | null, name: string): string {
  const p = normalizePhoneDedupe(phone);
  const e = (email || '').trim().toLowerCase();
  if (p) return `p:${p}`;
  if (e) return `e:${e}`;
  return `n:${name.trim().toLowerCase().slice(0, 80)}`;
}

function normalizeSavedContactSource(raw: unknown): ContactSourceKind {
  if (raw === 'IMPORTED_VCF' || raw === 'IMPORTED_CSV' || raw === 'PHONE_PICKER') {
    return raw;
  }
  return 'MANUAL';
}

export function upsertContactsBatch(
  entries: Array<{
    name?: string;
    phone?: string | null;
    email?: string | null;
    source?: string;
    notes?: string | null;
  }>
): { savedCount: number; totalSaved: number } {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  let savedCount = 0;

  withDbTransaction(() => {
    const stmt = db.prepare(`
      INSERT INTO app_contacts (
        id, name, phone, email, source, notes, dedupe_key, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(dedupe_key) DO UPDATE SET
        name = CASE WHEN length(excluded.name) > 0 THEN excluded.name ELSE app_contacts.name END,
        phone = COALESCE(NULLIF(excluded.phone, ''), app_contacts.phone),
        email = COALESCE(NULLIF(excluded.email, ''), app_contacts.email),
        notes = COALESCE(NULLIF(excluded.notes, ''), app_contacts.notes),
        updated_at = excluded.updated_at
    `);

    for (const raw of entries.slice(0, 500)) {
      const phone = typeof raw.phone === 'string' ? raw.phone.trim().slice(0, 40) : '';
      const email = typeof raw.email === 'string' ? raw.email.trim().toLowerCase().slice(0, 120) : '';
      const validEmail = email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
      const validPhone = phone && phone.replace(/\D/g, '').length >= 7 ? phone : '';
      if (!validPhone && !validEmail) continue;

      const rawName = typeof raw.name === 'string' ? raw.name.trim().slice(0, 100) : '';
      const name = rawName || validPhone || validEmail;
      const source = normalizeSavedContactSource(raw.source);
      const notes = typeof raw.notes === 'string' ? raw.notes.trim().slice(0, 160) : null;
      const dedupeKey = buildContactDedupeKey(validPhone || null, validEmail || null, name);

      stmt.run(
        crypto.randomUUID(),
        name,
        validPhone || null,
        validEmail || null,
        source,
        notes || null,
        dedupeKey,
        nowIso,
        nowIso
      );
      savedCount += 1;
    }
  });

  const countRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM app_contacts`)
    .get() as { cnt?: number } | undefined;

  return {
    savedCount,
    totalSaved: Number(countRow?.cnt || 0),
  };
}

export function deleteSavedContact(id: string): boolean {
  const db = ensureDb();
  const res = db.prepare(`DELETE FROM app_contacts WHERE id = ?`).run(id);
  return Number(res.changes || 0) > 0;
}

export function deleteSavedContactsBulk(contactIds: string[]): number {
  const ids = cleanBulkIds(contactIds);
  if (ids.length === 0) return 0;
  return withDbTransaction(() => {
    const db = ensureDb();
    const ph = ids.map(() => '?').join(',');
    const res = db.prepare(`DELETE FROM app_contacts WHERE id IN (${ph})`).run(...ids);
    return Number(res.changes || 0);
  });
}

export function listUnifiedContacts(
  query = '',
  limit = 120
): { contacts: UnifiedContactItem[]; totalSaved: number } {
  const db = ensureDb();
  const q = query.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, '');
  const byKey = new Map<string, UnifiedContactItem>();

  const register = (item: UnifiedContactItem) => {
    const pKey = normalizePhoneDedupe(item.phone);
    const eKey = (item.email || '').trim().toLowerCase();
    const key = pKey ? `p:${pKey}` : eKey ? `e:${eKey}` : `n:${item.name.toLowerCase()}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, item);
      return;
    }
    if (!existing.phone && item.phone) existing.phone = item.phone;
    if (!existing.email && item.email) existing.email = item.email;
    if ((!existing.name || existing.name === existing.phone || existing.name === existing.email) && item.name) {
      existing.name = item.name;
    }
  };

  // 1. Saved / imported contacts (highest priority)
  const savedRows = db
    .prepare(
      `SELECT id, name, phone, email, source, notes
       FROM app_contacts
       ORDER BY updated_at DESC
       LIMIT 600`
    )
    .all() as Array<{
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    source: string;
    notes: string | null;
  }>;

  for (const r of savedRows) {
    register({
      id: r.id,
      name: r.name,
      phone: r.phone || null,
      email: r.email || null,
      source: normalizeSavedContactSource(r.source),
      notes: r.notes || null,
      deletable: true,
    });
  }

  // 2. Registered POS Customers
  const custRows = db
    .prepare(`SELECT id, name, payload_json FROM biz_customers ORDER BY created_at DESC LIMIT 300`)
    .all() as Array<{ id: string; name: string; payload_json: string }>;
  for (const r of custRows) {
    try {
      const payload = JSON.parse(r.payload_json) as { phone?: string; email?: string };
      const phone = typeof payload.phone === 'string' && payload.phone.trim() ? payload.phone.trim() : null;
      const email = typeof payload.email === 'string' && payload.email.trim() ? payload.email.trim().toLowerCase() : null;
      if (!phone && !email) continue;
      register({
        id: `cust:${r.id}`,
        name: r.name,
        phone,
        email,
        source: 'CUSTOMER',
        notes: null,
        deletable: false,
      });
    } catch {
      // Ignore malformed row
    }
  }

  // 3. Registered Staff Accounts
  for (const u of getStoredUsers()) {
    const phone = u.profile.phone?.trim() || null;
    const email = u.profile.email?.trim().toLowerCase() || null;
    if (!phone && !email) continue;
    register({
      id: `staff:${u.profile.id}`,
      name: u.profile.name,
      phone,
      email,
      source: 'STAFF',
      notes: u.profile.role,
      deletable: false,
    });
  }

  // 4. Recent receipt / message recipients
  const outboxRows = db
    .prepare(
      `SELECT DISTINCT channel, recipient
       FROM message_outbox
       WHERE length(trim(recipient)) > 0
       ORDER BY rowid DESC
       LIMIT 200`
    )
    .all() as Array<{ channel: string; recipient: string }>;
  for (const r of outboxRows) {
    const rec = r.recipient.trim();
    const isEmail = rec.includes('@');
    register({
      id: `hist:${r.channel}:${rec}`,
      name: rec,
      phone: isEmail ? null : rec,
      email: isEmail ? rec.toLowerCase() : null,
      source: 'RECEIPT_HISTORY',
      notes: null,
      deletable: false,
    });
  }

  let items = Array.from(byKey.values());
  if (q) {
    items = items.filter((item) => {
      if (item.name.toLowerCase().includes(q)) return true;
      if (item.email && item.email.toLowerCase().includes(q)) return true;
      if (item.phone) {
        if (item.phone.toLowerCase().includes(q)) return true;
        if (qDigits.length >= 3 && item.phone.replace(/\D/g, '').includes(qDigits)) {
          return true;
        }
      }
      return false;
    });
  }

  items.sort((a, b) => a.name.localeCompare(b.name));
  return {
    contacts: items.slice(0, Math.max(10, Math.min(300, limit))),
    totalSaved: savedRows.length,
  };
}



export function deleteHotspotSession(sessionId: string): boolean {
  const db = ensureDb();
  const res = db.prepare(`DELETE FROM hotspot_sessions WHERE id = ?`).run(sessionId);
  return Number(res.changes || 0) > 0;
}

export function deleteHotspotSessionsBulk(sessionIds: string[]): number {
  const ids = cleanBulkIds(sessionIds);
  if (ids.length === 0) return 0;
  return withDbTransaction(() => {
    const db = ensureDb();
    const ph = ids.map(() => '?').join(',');
    const res = db.prepare(`DELETE FROM hotspot_sessions WHERE id IN (${ph})`).run(...ids);
    return Number(res.changes || 0);
  });
}

export function deleteHotspotPlan(planId: string): boolean {
  const db = ensureDb();
  const res = db.prepare(`DELETE FROM hotspot_plans WHERE id = ?`).run(planId);
  return Number(res.changes || 0) > 0;
}

export function deleteHotspotPlansBulk(planIds: string[]): number {
  const ids = cleanBulkIds(planIds);
  if (ids.length === 0) return 0;
  return withDbTransaction(() => {
    const db = ensureDb();
    const ph = ids.map(() => '?').join(',');
    const res = db.prepare(`DELETE FROM hotspot_plans WHERE id IN (${ph})`).run(...ids);
    return Number(res.changes || 0);
  });
}

export function deleteHotspotRouter(routerId: string): boolean {
  const db = ensureDb();
  const res = db.prepare(`DELETE FROM hotspot_routers WHERE id = ?`).run(routerId);
  return Number(res.changes || 0) > 0;
}

export function deleteOutboxMessage(messageId: string): boolean {
  const db = ensureDb();
  db.prepare(`DELETE FROM message_outbox_media WHERE outbox_id = ?`).run(messageId);
  const res = db.prepare(`DELETE FROM message_outbox WHERE id = ?`).run(messageId);
  return Number(res.changes || 0) > 0;
}

export function deleteOutboxMessagesBulk(messageIds: string[]): number {
  const ids = cleanBulkIds(messageIds);
  if (ids.length === 0) return 0;
  return withDbTransaction(() => {
    const db = ensureDb();
    const ph = ids.map(() => '?').join(',');
    db.prepare(`DELETE FROM message_outbox_media WHERE outbox_id IN (${ph})`).run(...ids);
    const res = db.prepare(`DELETE FROM message_outbox WHERE id IN (${ph})`).run(...ids);
    return Number(res.changes || 0);
  });
}

export function deleteGpsWaypoints(options?: { userId?: string; beforeIso?: string }): number {
  const db = ensureDb();
  const clauses: string[] = [];
  const args: string[] = [];
  if (options?.userId) {
    clauses.push(`user_id = ?`);
    args.push(options.userId);
  }
  if (options?.beforeIso) {
    clauses.push(`recorded_at < ?`);
    args.push(options.beforeIso);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const res = db.prepare(`DELETE FROM gps_waypoints ${where}`).run(...args);
  return Number(res.changes || 0);
}

export function runSafeDbMaintenance(forceWalTruncate = false): {
  dbHealthy: boolean;
  reconnected: boolean;
  walCheckpointed: boolean;
  expiredAuthSessionsPruned: number;
  stalePresencePruned: number;
  expiredAlarmsPruned: number;
  outboxRequeued: number;
  sentMessagesPruned: number;
  staleInboundSmsPruned: number;
} {
  let reconnected = false;
  try {
    if (!pingDatabase()) {
      closeDb();
      reconnected = pingDatabase();
    }
  } catch {
    try {
      closeDb();
      reconnected = pingDatabase();
    } catch {
      return {
        dbHealthy: false,
        reconnected: false,
        walCheckpointed: false,
        expiredAuthSessionsPruned: 0,
        stalePresencePruned: 0,
        expiredAlarmsPruned: 0,
        outboxRequeued: 0,
        sentMessagesPruned: 0,
        staleInboundSmsPruned: 0,
      };
    }
  }

  const db = ensureDb();
  let walCheckpointed = false;
  try {
    const dbPath = resolveDbPath();
    const walPath = `${dbPath}-wal`;
    const walBytes = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;
    const mode = forceWalTruncate || walBytes > 8 * 1024 * 1024 ? 'TRUNCATE' : 'PASSIVE';
    db.exec(`PRAGMA wal_checkpoint(${mode});`);
    walCheckpointed = true;
  } catch {
    walCheckpointed = false;
  }

  const nowMs = Date.now();
  const sevenDaysAgoMs = nowMs - 7 * 24 * 3600_000;
  const oneDayAgoIso = new Date(nowMs - 24 * 3600_000).toISOString();
  const thirtyDaysAgoIso = new Date(nowMs - 30 * 24 * 3600_000).toISOString();
  const fortyFiveDaysAgoIso = new Date(nowMs - 45 * 24 * 3600_000).toISOString();
  const nowIso = new Date(nowMs).toISOString();

  let expiredAuthSessionsPruned = 0;
  let stalePresencePruned = 0;
  let expiredAlarmsPruned = 0;
  let outboxRequeued = 0;
  let sentMessagesPruned = 0;
  let staleInboundSmsPruned = 0;

  try {
    const authRes = db
      .prepare(`DELETE FROM auth_sessions WHERE expires_at < ?`)
      .run(sevenDaysAgoMs);
    expiredAuthSessionsPruned = Number(authRes.changes || 0);
  } catch {
    // Non-fatal
  }

  try {
    const presRes = db
      .prepare(`DELETE FROM device_presence WHERE heartbeat_at < ?`)
      .run(oneDayAgoIso);
    stalePresencePruned = Number(presRes.changes || 0);
  } catch {
    // Non-fatal
  }

  try {
    const alarmRes = db
      .prepare(`DELETE FROM device_alarms WHERE status != 'ACTIVE' AND expires_at < ?`)
      .run(sevenDaysAgoMs);
    expiredAlarmsPruned = Number(alarmRes.changes || 0);
  } catch {
    // Non-fatal
  }

  try {
    const outRes = db
      .prepare(
        `UPDATE message_outbox
         SET status = 'QUEUED'
         WHERE status = 'FAILED'
           AND attempts < 3
           AND next_retry_at IS NOT NULL
           AND next_retry_at <= ?`
      )
      .run(nowIso);
    outboxRequeued = Number(outRes.changes || 0);
  } catch {
    // Non-fatal
  }

  try {
    const oldSentRes = db
      .prepare(
        `DELETE FROM message_outbox
         WHERE status = 'SENT'
           AND created_at < ?`
      )
      .run(thirtyDaysAgoIso);
    sentMessagesPruned = Number(oldSentRes.changes || 0);
  } catch {
    // Non-fatal
  }

  try {
    const oldInboundRes = db
      .prepare(
        `DELETE FROM sms_inbound
         WHERE received_at < ?`
      )
      .run(fortyFiveDaysAgoIso);
    staleInboundSmsPruned = Number(oldInboundRes.changes || 0);
  } catch {
    // Non-fatal
  }

  return {
    dbHealthy: true,
    reconnected,
    walCheckpointed,
    expiredAuthSessionsPruned,
    stalePresencePruned,
    expiredAlarmsPruned,
    outboxRequeued,
    sentMessagesPruned,
    staleInboundSmsPruned,
  };
}

// ---------------------------------------------------------------------------
// Public Community Chatting (Posts, Comments, Like / Dislike)
// ---------------------------------------------------------------------------

export function listCommunityPosts(options?: {
  viewerVisitorId?: string;
  limit?: number;
}): CommunityPost[] {
  const db = ensureDb();
  const limit = Math.max(1, Math.min(options?.limit ?? 40, 100));
  const viewerId = (options?.viewerVisitorId || '').trim();

  const postRows = db
    .prepare(
      `SELECT id, author_name, message, likes_count, dislikes_count, pinned, created_at
       FROM community_posts
       ORDER BY pinned DESC, created_at DESC
       LIMIT ?`
    )
    .all(limit) as Array<{
    id: string;
    author_name: string;
    message: string;
    likes_count: number;
    dislikes_count: number;
    pinned: number;
    created_at: string;
  }>;

  if (postRows.length === 0) return [];

  const postIds = postRows.map((p) => p.id);
  const placeholders = postIds.map(() => '?').join(', ');

  const commentRows = db
    .prepare(
      `SELECT id, post_id, author_name, message, likes_count, dislikes_count, created_at
       FROM community_comments
       WHERE post_id IN (${placeholders})
       ORDER BY created_at ASC`
    )
    .all(...postIds) as Array<{
    id: string;
    post_id: string;
    author_name: string;
    message: string;
    likes_count: number;
    dislikes_count: number;
    created_at: string;
  }>;

  const reactionMap = new Map<string, CommunityReactionType>();
  if (viewerId) {
    const reactRows = db
      .prepare(
        `SELECT target_type, target_id, reaction
         FROM community_reactions
         WHERE visitor_id = ?`
      )
      .all(viewerId) as Array<{
      target_type: string;
      target_id: string;
      reaction: string;
    }>;
    for (const r of reactRows) {
      if (r.reaction === 'LIKE' || r.reaction === 'DISLIKE') {
        reactionMap.set(`${r.target_type}:${r.target_id}`, r.reaction);
      }
    }
  }

  const commentsByPost = new Map<string, CommunityComment[]>();
  for (const c of commentRows) {
    const list = commentsByPost.get(c.post_id) || [];
    list.push({
      id: c.id,
      postId: c.post_id,
      authorName: c.author_name,
      message: c.message,
      likesCount: Number(c.likes_count || 0),
      dislikesCount: Number(c.dislikes_count || 0),
      viewerReaction: reactionMap.get(`COMMENT:${c.id}`) || null,
      createdAt: c.created_at,
    });
    commentsByPost.set(c.post_id, list);
  }

  return postRows.map((p) => ({
    id: p.id,
    authorName: p.author_name,
    message: p.message,
    likesCount: Number(p.likes_count || 0),
    dislikesCount: Number(p.dislikes_count || 0),
    pinned: p.pinned === 1,
    viewerReaction: reactionMap.get(`POST:${p.id}`) || null,
    comments: commentsByPost.get(p.id) || [],
    createdAt: p.created_at,
  }));
}

export function createCommunityPost(params: {
  authorName: string;
  message: string;
  visitorId: string;
}): CommunityPost {
  return withDbTransaction(() => {
    const db = ensureDb();
    const id = `post-${crypto.randomUUID().slice(0, 12)}`;
    const nowIso = new Date().toISOString();
    const authorName = params.authorName.trim();
    const message = params.message.trim();
    const visitorId = params.visitorId.trim();

    db.prepare(
      `INSERT INTO community_posts (id, author_name, visitor_id, message, likes_count, dislikes_count, pinned, created_at)
       VALUES (?, ?, ?, ?, 0, 0, 0, ?)`
    ).run(id, authorName, visitorId, message, nowIso);

    return {
      id,
      authorName,
      message,
      likesCount: 0,
      dislikesCount: 0,
      pinned: false,
      viewerReaction: null,
      comments: [],
      createdAt: nowIso,
    };
  });
}

export function createCommunityComment(params: {
  postId: string;
  authorName: string;
  message: string;
  visitorId: string;
}): CommunityComment {
  return withDbTransaction(() => {
    const db = ensureDb();
    const postExists = db
      .prepare(`SELECT id FROM community_posts WHERE id = ?`)
      .get(params.postId) as { id?: string } | undefined;
    if (!postExists?.id) {
      throw new Error('Post not found.');
    }
    const id = `cmt-${crypto.randomUUID().slice(0, 12)}`;
    const nowIso = new Date().toISOString();
    const authorName = params.authorName.trim();
    const message = params.message.trim();
    const visitorId = params.visitorId.trim();

    db.prepare(
      `INSERT INTO community_comments (id, post_id, author_name, visitor_id, message, likes_count, dislikes_count, created_at)
       VALUES (?, ?, ?, ?, ?, 0, 0, ?)`
    ).run(id, params.postId, authorName, visitorId, message, nowIso);

    return {
      id,
      postId: params.postId,
      authorName,
      message,
      likesCount: 0,
      dislikesCount: 0,
      viewerReaction: null,
      createdAt: nowIso,
    };
  });
}

export function toggleCommunityReaction(params: {
  targetType: 'POST' | 'COMMENT';
  targetId: string;
  visitorId: string;
  reaction: CommunityReactionType;
}): {
  targetType: 'POST' | 'COMMENT';
  targetId: string;
  likesCount: number;
  dislikesCount: number;
  viewerReaction: CommunityReactionType | null;
} {
  return withDbTransaction(() => {
    const db = ensureDb();
    const tableName = params.targetType === 'POST' ? 'community_posts' : 'community_comments';
    const targetRow = db
      .prepare(`SELECT id FROM ${tableName} WHERE id = ?`)
      .get(params.targetId) as { id?: string } | undefined;
    if (!targetRow?.id) {
      throw new Error(params.targetType === 'POST' ? 'Post not found.' : 'Comment not found.');
    }

    const existing = db
      .prepare(
        `SELECT reaction FROM community_reactions
         WHERE target_type = ? AND target_id = ? AND visitor_id = ?`
      )
      .get(params.targetType, params.targetId, params.visitorId) as
      | { reaction?: string }
      | undefined;

    let nextReaction: CommunityReactionType | null = params.reaction;
    const nowIso = new Date().toISOString();

    if (existing?.reaction === params.reaction) {
      db.prepare(
        `DELETE FROM community_reactions
         WHERE target_type = ? AND target_id = ? AND visitor_id = ?`
      ).run(params.targetType, params.targetId, params.visitorId);
      nextReaction = null;
    } else {
      db.prepare(
        `INSERT INTO community_reactions (target_type, target_id, visitor_id, reaction, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(target_type, target_id, visitor_id) DO UPDATE SET
           reaction = excluded.reaction,
           updated_at = excluded.updated_at`
      ).run(params.targetType, params.targetId, params.visitorId, params.reaction, nowIso);
    }

    const counts = db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN reaction = 'LIKE' THEN 1 ELSE 0 END), 0) AS likes_count,
           COALESCE(SUM(CASE WHEN reaction = 'DISLIKE' THEN 1 ELSE 0 END), 0) AS dislikes_count
         FROM community_reactions
         WHERE target_type = ? AND target_id = ?`
      )
      .get(params.targetType, params.targetId) as {
      likes_count?: number;
      dislikes_count?: number;
    };

    const likesCount = Number(counts?.likes_count || 0);
    const dislikesCount = Number(counts?.dislikes_count || 0);

    db.prepare(
      `UPDATE ${tableName} SET likes_count = ?, dislikes_count = ? WHERE id = ?`
    ).run(likesCount, dislikesCount, params.targetId);

    return {
      targetType: params.targetType,
      targetId: params.targetId,
      likesCount,
      dislikesCount,
      viewerReaction: nextReaction,
    };
  });
}

export function deleteCommunityPost(postId: string): boolean {
  return withDbTransaction(() => {
    const db = ensureDb();
    const commentIds = db
      .prepare(`SELECT id FROM community_comments WHERE post_id = ?`)
      .all(postId) as Array<{ id: string }>;
    for (const c of commentIds) {
      db.prepare(
        `DELETE FROM community_reactions WHERE target_type = 'COMMENT' AND target_id = ?`
      ).run(c.id);
    }
    db.prepare(
      `DELETE FROM community_reactions WHERE target_type = 'POST' AND target_id = ?`
    ).run(postId);
    const res = db.prepare(`DELETE FROM community_posts WHERE id = ?`).run(postId);
    return Number(res.changes || 0) > 0;
  });
}

export function deleteCommunityPostsBulk(postIds: string[]): number {
  const ids = cleanBulkIds(postIds);
  if (ids.length === 0) return 0;
  return withDbTransaction(() => {
    let deleted = 0;
    for (const id of ids) {
      if (deleteCommunityPost(id)) deleted += 1;
    }
    return deleted;
  });
}

export function deleteCommunityComment(commentId: string): boolean {
  return withDbTransaction(() => {
    const db = ensureDb();
    db.prepare(
      `DELETE FROM community_reactions WHERE target_type = 'COMMENT' AND target_id = ?`
    ).run(commentId);
    const res = db.prepare(`DELETE FROM community_comments WHERE id = ?`).run(commentId);
    return Number(res.changes || 0) > 0;
  });
}

export function togglePinCommunityPost(postId: string, pinned: boolean): boolean {
  const db = ensureDb();
  const res = db
    .prepare(`UPDATE community_posts SET pinned = ? WHERE id = ?`)
    .run(pinned ? 1 : 0, postId);
  return Number(res.changes || 0) > 0;
}

// ---------------------------------------------------------------------------
// 5-Player Spinning Wheel Lottery (Bahati Nasibu)
// ---------------------------------------------------------------------------

export function normalizeTzPhoneTail(rawPhone: string): string {
  const digits = String(rawPhone || '').replace(/\D+/g, '');
  if (!digits) return '';
  return digits.length >= 9 ? digits.slice(-9) : digits;
}

function clampInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

export function getSpinSettings(): SpinSettings {
  const db = ensureDb();
  const row = db
    .prepare(`SELECT * FROM spin_settings WHERE id = 'default'`)
    .get() as
    | {
        commission_percent: number;
        animal_commission_percent: number;
        cooldown_rounds: number;
        loyalty_threshold_plays: number;
        lipa_namba_number: string;
        lipa_namba_name: string;
        auto_approve_sms: number;
        fb_auto_post_enabled: number;
        fb_page_id: string;
        fb_page_token: string | null;
        promo_auto_issue_enabled?: number;
        promo_min_purchase_tzs?: number;
        promo_default_token_tzs?: number;
        fb_biz_promo_enabled?: number;
        fb_biz_promo_interval_days?: number;
        fb_biz_promo_media_mode?: string;
        fb_biz_promo_phone?: string;
        fb_biz_promo_location?: string;
        fb_biz_last_promo_at?: string | null;
        fb_biz_promo_last_theme?: string | null;
        fb_biz_promo_email?: string;
        fb_biz_promo_public_url?: string;
        updated_at: string;
      }
    | undefined;

  const envPageId = (process.env.AVALON_FB_PAGE_ID || '').trim();
  const envFbToken = (process.env.AVALON_FB_PAGE_ACCESS_TOKEN || '').trim();
  const hasPaymentWebhookSecret = Boolean((process.env.AVALON_PAYMENT_WEBHOOK_SECRET || '').trim());
  const hasClickPesaKeys = Boolean(
    (process.env.AVALON_CLICKPESA_CLIENT_ID || '').trim() &&
      (process.env.AVALON_CLICKPESA_API_KEY || '').trim()
  );

  if (!row) {
    return {
      commissionPercent: 15,
      animalCommissionPercent: 20,
      cooldownRounds: 1,
      loyaltyThresholdPlays: 5,
      lipaNambaNumber: '0613601119',
      lipaNambaName: 'AVALON TECH TANZANIA',
      autoApproveSmsPayments: true,
      facebookAutoPostEnabled: false,
      facebookPageId: envPageId,
      hasFacebookToken: Boolean(envFbToken),
      hasPaymentWebhookSecret,
      hasClickPesaKeys,
      promoAutoIssueEnabled: true,
      promoMinPurchaseTzs: 200,
      promoDefaultTokenTzs: 500,
      facebookBusinessPromoEnabled: true,
      facebookBusinessPromoIntervalDays: 1,
      facebookBusinessPromoMediaMode: 'ANIMATION',
      facebookBusinessPromoPhone: '0613601119',
      facebookBusinessPromoLocation: 'AVALON Business Center',
      facebookBusinessPromoEmail: 'avalonpossystem@gmail.com',
      facebookBusinessPromoPublicUrl: 'https://avalon-tz.duckdns.org/hub',
      lastBusinessPromoPostedAt: null,
      lastBusinessPromoTheme: null,
      updatedAt: new Date().toISOString(),
    };
  }

  const rawPromoTier = Number(row.promo_default_token_tzs ?? 500);
  const promoDefaultTokenTzs: SpinTokenAmountTzs = ALLOWED_SPIN_TOKENS.includes(
    rawPromoTier as SpinTokenAmountTzs
  )
    ? (rawPromoTier as SpinTokenAmountTzs)
    : 500;

  const rawMediaMode = (row.fb_biz_promo_media_mode || 'ANIMATION').trim().toUpperCase();
  const facebookBusinessPromoMediaMode: 'ANIMATION' | 'IMAGE' | 'TEXT' =
    rawMediaMode === 'IMAGE' || rawMediaMode === 'TEXT' ? rawMediaMode : 'ANIMATION';

  return {
    commissionPercent: clampInt(Number(row.commission_percent), 5, 35),
    animalCommissionPercent: clampInt(Number(row.animal_commission_percent), 5, 40),
    cooldownRounds: clampInt(Number(row.cooldown_rounds), 0, 5),
    loyaltyThresholdPlays: clampInt(Number(row.loyalty_threshold_plays), 2, 20),
    lipaNambaNumber: row.lipa_namba_number || '0613601119',
    lipaNambaName: row.lipa_namba_name || 'AVALON TECH TANZANIA',
    autoApproveSmsPayments: row.auto_approve_sms === 1,
    facebookAutoPostEnabled: row.fb_auto_post_enabled === 1,
    facebookPageId: (row.fb_page_id || '').trim() || envPageId,
    hasFacebookToken: Boolean((row.fb_page_token || '').trim() || envFbToken),
    hasPaymentWebhookSecret,
    hasClickPesaKeys,
    promoAutoIssueEnabled: Number(row.promo_auto_issue_enabled ?? 1) === 1,
    promoMinPurchaseTzs: clampInt(Number(row.promo_min_purchase_tzs ?? 200), 100, 100000),
    promoDefaultTokenTzs,
    facebookBusinessPromoEnabled:
      row.fb_biz_promo_enabled !== undefined
        ? Number(row.fb_biz_promo_enabled) === 1
        : true,
    facebookBusinessPromoIntervalDays: clampInt(
      Number(row.fb_biz_promo_interval_days ?? 1),
      1,
      30
    ),
    facebookBusinessPromoMediaMode,
    facebookBusinessPromoPhone:
      (row.fb_biz_promo_phone || '').trim() ||
      row.lipa_namba_number ||
      '0613601119',
    facebookBusinessPromoLocation:
      (row.fb_biz_promo_location || '').trim() || 'AVALON Business Center',
    facebookBusinessPromoEmail:
      (row.fb_biz_promo_email || '').trim() || 'avalonpossystem@gmail.com',
    facebookBusinessPromoPublicUrl:
      (row.fb_biz_promo_public_url || '').trim() ||
      'https://avalon-tz.duckdns.org/hub',
    lastBusinessPromoPostedAt: row.fb_biz_last_promo_at || null,
    lastBusinessPromoTheme: row.fb_biz_promo_last_theme || null,
    updatedAt: row.updated_at,
  };
}

export function getSpinFacebookSecretCredentials(): {
  autoPostEnabled: boolean;
  pageId: string;
  pageToken: string;
} {
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT fb_auto_post_enabled, fb_page_id, fb_page_token FROM spin_settings WHERE id = 'default'`
    )
    .get() as
    | {
        fb_auto_post_enabled: number;
        fb_page_id: string;
        fb_page_token: string | null;
      }
    | undefined;
  const pageId =
    (row?.fb_page_id || '').trim() || (process.env.AVALON_FB_PAGE_ID || '').trim();
  const pageToken =
    (row?.fb_page_token || '').trim() ||
    (process.env.AVALON_FB_PAGE_ACCESS_TOKEN || '').trim();
  return {
    autoPostEnabled: row?.fb_auto_post_enabled === 1,
    pageId,
    pageToken,
  };
}

export function updateSpinSettings(params: {
  commissionPercent?: number;
  animalCommissionPercent?: number;
  cooldownRounds?: number;
  loyaltyThresholdPlays?: number;
  lipaNambaNumber?: string;
  lipaNambaName?: string;
  autoApproveSmsPayments?: boolean;
  facebookAutoPostEnabled?: boolean;
  facebookPageId?: string;
  facebookPageToken?: string; // write-only secret; pass '' only when explicitly clearing
  clearFacebookToken?: boolean;
  promoAutoIssueEnabled?: boolean;
  promoMinPurchaseTzs?: number;
  promoDefaultTokenTzs?: number;
  facebookBusinessPromoEnabled?: boolean;
  facebookBusinessPromoIntervalDays?: number;
  facebookBusinessPromoMediaMode?: 'ANIMATION' | 'IMAGE' | 'TEXT';
  facebookBusinessPromoPhone?: string;
  facebookBusinessPromoLocation?: string;
  facebookBusinessPromoEmail?: string;
  facebookBusinessPromoPublicUrl?: string;
  lastBusinessPromoPostedAt?: string;
  lastBusinessPromoTheme?: string;
}): SpinSettings {
  return withDbTransaction(() => {
    const db = ensureDb();
    const cur = getSpinSettings();
    const existingRow = db
      .prepare(`SELECT fb_page_token FROM spin_settings WHERE id = 'default'`)
      .get() as { fb_page_token?: string | null } | undefined;

    const commissionPercent =
      typeof params.commissionPercent === 'number'
        ? clampInt(params.commissionPercent, 5, 35)
        : cur.commissionPercent;
    const animalCommissionPercent =
      typeof params.animalCommissionPercent === 'number'
        ? clampInt(params.animalCommissionPercent, 5, 40)
        : cur.animalCommissionPercent;
    const cooldownRounds =
      typeof params.cooldownRounds === 'number'
        ? clampInt(params.cooldownRounds, 0, 5)
        : cur.cooldownRounds;
    const loyaltyThresholdPlays =
      typeof params.loyaltyThresholdPlays === 'number'
        ? clampInt(params.loyaltyThresholdPlays, 2, 20)
        : cur.loyaltyThresholdPlays;
    const lipaNambaNumber =
      typeof params.lipaNambaNumber === 'string' && params.lipaNambaNumber.trim()
        ? params.lipaNambaNumber.trim().slice(0, 32)
        : cur.lipaNambaNumber;
    const lipaNambaName =
      typeof params.lipaNambaName === 'string' && params.lipaNambaName.trim()
        ? params.lipaNambaName.trim().slice(0, 60)
        : cur.lipaNambaName;
    const autoApproveSms =
      typeof params.autoApproveSmsPayments === 'boolean'
        ? params.autoApproveSmsPayments
          ? 1
          : 0
        : cur.autoApproveSmsPayments
        ? 1
        : 0;
    const fbAutoPostEnabled =
      typeof params.facebookAutoPostEnabled === 'boolean'
        ? params.facebookAutoPostEnabled
          ? 1
          : 0
        : cur.facebookAutoPostEnabled
        ? 1
        : 0;
    const fbPageId =
      typeof params.facebookPageId === 'string'
        ? params.facebookPageId.trim().slice(0, 64)
        : cur.facebookPageId;

    let fbPageToken = existingRow?.fb_page_token ?? null;
    if (params.clearFacebookToken) {
      fbPageToken = null;
    } else if (
      typeof params.facebookPageToken === 'string' &&
      params.facebookPageToken.trim().length > 0
    ) {
      fbPageToken = params.facebookPageToken.trim();
    }

    const promoAutoIssueEnabled =
      typeof params.promoAutoIssueEnabled === 'boolean'
        ? params.promoAutoIssueEnabled
          ? 1
          : 0
        : cur.promoAutoIssueEnabled
        ? 1
        : 0;
    const promoMinPurchaseTzs =
      typeof params.promoMinPurchaseTzs === 'number'
        ? clampInt(params.promoMinPurchaseTzs, 100, 100000)
        : cur.promoMinPurchaseTzs;
    const promoDefaultTokenTzs =
      typeof params.promoDefaultTokenTzs === 'number' &&
      ALLOWED_SPIN_TOKENS.includes(params.promoDefaultTokenTzs as SpinTokenAmountTzs)
        ? params.promoDefaultTokenTzs
        : cur.promoDefaultTokenTzs;

    const fbBizPromoEnabled =
      typeof params.facebookBusinessPromoEnabled === 'boolean'
        ? params.facebookBusinessPromoEnabled
          ? 1
          : 0
        : cur.facebookBusinessPromoEnabled
        ? 1
        : 0;
    const fbBizPromoIntervalDays =
      typeof params.facebookBusinessPromoIntervalDays === 'number'
        ? clampInt(params.facebookBusinessPromoIntervalDays, 1, 30)
        : cur.facebookBusinessPromoIntervalDays;
    const rawMediaParam = (params.facebookBusinessPromoMediaMode || '').trim().toUpperCase();
    const fbBizPromoMediaMode: 'ANIMATION' | 'IMAGE' | 'TEXT' =
      rawMediaParam === 'ANIMATION' || rawMediaParam === 'IMAGE' || rawMediaParam === 'TEXT'
        ? rawMediaParam
        : cur.facebookBusinessPromoMediaMode || 'ANIMATION';
    const fbBizPromoPhone =
      typeof params.facebookBusinessPromoPhone === 'string' &&
      params.facebookBusinessPromoPhone.trim()
        ? params.facebookBusinessPromoPhone.trim().slice(0, 32)
        : cur.facebookBusinessPromoPhone;
    const fbBizPromoLocation =
      typeof params.facebookBusinessPromoLocation === 'string' &&
      params.facebookBusinessPromoLocation.trim()
        ? params.facebookBusinessPromoLocation.trim().slice(0, 100)
        : cur.facebookBusinessPromoLocation;
    const lastPromoAt =
      typeof params.lastBusinessPromoPostedAt === 'string'
        ? params.lastBusinessPromoPostedAt
        : cur.lastBusinessPromoPostedAt;
    const lastPromoTheme =
      typeof params.lastBusinessPromoTheme === 'string'
        ? params.lastBusinessPromoTheme
        : cur.lastBusinessPromoTheme;

    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO spin_settings (
         id, commission_percent, animal_commission_percent, cooldown_rounds,
         loyalty_threshold_plays, lipa_namba_number, lipa_namba_name,
         auto_approve_sms, fb_auto_post_enabled, fb_page_id, fb_page_token,
         promo_auto_issue_enabled, promo_min_purchase_tzs, promo_default_token_tzs,
         fb_biz_promo_enabled, fb_biz_promo_interval_days, fb_biz_promo_media_mode,
         fb_biz_promo_phone, fb_biz_promo_location, fb_biz_last_promo_at,
         fb_biz_promo_last_theme, updated_at
       ) VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         commission_percent = excluded.commission_percent,
         animal_commission_percent = excluded.animal_commission_percent,
         cooldown_rounds = excluded.cooldown_rounds,
         loyalty_threshold_plays = excluded.loyalty_threshold_plays,
         lipa_namba_number = excluded.lipa_namba_number,
         lipa_namba_name = excluded.lipa_namba_name,
         auto_approve_sms = excluded.auto_approve_sms,
         fb_auto_post_enabled = excluded.fb_auto_post_enabled,
         fb_page_id = excluded.fb_page_id,
         fb_page_token = excluded.fb_page_token,
         promo_auto_issue_enabled = excluded.promo_auto_issue_enabled,
         promo_min_purchase_tzs = excluded.promo_min_purchase_tzs,
         promo_default_token_tzs = excluded.promo_default_token_tzs,
         fb_biz_promo_enabled = excluded.fb_biz_promo_enabled,
         fb_biz_promo_interval_days = excluded.fb_biz_promo_interval_days,
         fb_biz_promo_media_mode = excluded.fb_biz_promo_media_mode,
         fb_biz_promo_phone = excluded.fb_biz_promo_phone,
         fb_biz_promo_location = excluded.fb_biz_promo_location,
         fb_biz_last_promo_at = excluded.fb_biz_last_promo_at,
         fb_biz_promo_last_theme = excluded.fb_biz_promo_last_theme,
         updated_at = excluded.updated_at`
    ).run(
      commissionPercent,
      animalCommissionPercent,
      cooldownRounds,
      loyaltyThresholdPlays,
      lipaNambaNumber,
      lipaNambaName,
      autoApproveSms,
      fbAutoPostEnabled,
      fbPageId,
      fbPageToken,
      promoAutoIssueEnabled,
      promoMinPurchaseTzs,
      promoDefaultTokenTzs,
      fbBizPromoEnabled,
      fbBizPromoIntervalDays,
      fbBizPromoMediaMode,
      fbBizPromoPhone,
      fbBizPromoLocation,
      lastPromoAt,
      lastPromoTheme,
      nowIso
    );

    // Sync open (unstarted) spin groups to new commission rate so future rounds reflect choice
    db.prepare(
      `UPDATE spin_groups
       SET commission_percent = ?,
           commission_tzs = ROUND(total_pool_tzs * (? / 100.0)),
           payout_tzs = total_pool_tzs - ROUND(total_pool_tzs * (? / 100.0))
       WHERE status IN ('OPEN', 'READY')`
    ).run(commissionPercent, commissionPercent, commissionPercent);

    // Sync open animal round commission rate
    db.prepare(
      `UPDATE animal_spin_rounds
       SET commission_percent = ?,
           commission_tzs = ROUND(total_pool_tzs * (? / 100.0)),
           distributable_pool_tzs = total_pool_tzs - ROUND(total_pool_tzs * (? / 100.0))
       WHERE status = 'OPEN'`
    ).run(animalCommissionPercent, animalCommissionPercent, animalCommissionPercent);

    return getSpinSettings();
  });
}

export function recordBusinessPromoPosted(params: {
  theme: string;
  postedAtIso?: string;
}): void {
  const db = ensureDb();
  const postedAt = params.postedAtIso || new Date().toISOString();
  db.prepare(
    `UPDATE spin_settings
     SET fb_biz_last_promo_at = ?,
         fb_biz_promo_last_theme = ?,
         updated_at = ?
     WHERE id = 'default'`
  ).run(postedAt, params.theme, postedAt);
}

export function getActiveProductsForPromo(limit = 6): Array<{
  name: string;
  sellingPriceTzs: number;
  unitOfMeasure: string;
}> {
  const db = ensureDb();
  try {
    const rows = db
      .prepare(
        `SELECT name, payload_json FROM biz_products WHERE archived = 0 ORDER BY created_at DESC LIMIT ?`
      )
      .all(limit) as Array<{ name: string; payload_json: string }>;

    const results: Array<{ name: string; sellingPriceTzs: number; unitOfMeasure: string }> = [];
    for (const r of rows) {
      try {
        const parsed = JSON.parse(r.payload_json) as {
          sellingPriceTzs?: number;
          unitOfMeasure?: string;
        };
        results.push({
          name: r.name,
          sellingPriceTzs: Number(parsed.sellingPriceTzs || 0),
          unitOfMeasure: parsed.unitOfMeasure || 'Item',
        });
      } catch {
        results.push({
          name: r.name,
          sellingPriceTzs: 0,
          unitOfMeasure: 'Item',
        });
      }
    }
    return results;
  } catch {
    return [];
  }
}

function recordPlayerPlayLoyaltyTx(
  db: DatabaseSync,
  params: {
    customerName: string;
    customerPhone: string;
    usedFreeToken?: boolean;
    nowIso: string;
  }
) {
  const phoneNorm = normalizeTzPhoneTail(params.customerPhone);
  if (!phoneNorm) return;
  const settings = getSpinSettings();
  const threshold = settings.loyaltyThresholdPlays;

  const existing = db
    .prepare(`SELECT * FROM spin_player_loyalty WHERE customer_phone_norm = ?`)
    .get(phoneNorm) as
    | {
        total_plays: number;
        total_wins: number;
        loyalty_points: number;
        free_tokens_available: number;
      }
    | undefined;

  const prevPlays = Number(existing?.total_plays || 0);
  const prevWins = Number(existing?.total_wins || 0);
  let points = Number(existing?.loyalty_points || 0) + (params.usedFreeToken ? 0 : 1);
  let freeTokens = Number(existing?.free_tokens_available || 0);

  while (points >= threshold) {
    points -= threshold;
    freeTokens += 1;
  }

  db.prepare(
    `INSERT INTO spin_player_loyalty (
       customer_phone_norm, customer_name, customer_phone,
       total_plays, total_wins, loyalty_points, free_tokens_available,
       last_played_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(customer_phone_norm) DO UPDATE SET
       customer_name = excluded.customer_name,
       customer_phone = excluded.customer_phone,
       total_plays = excluded.total_plays,
       loyalty_points = excluded.loyalty_points,
       free_tokens_available = excluded.free_tokens_available,
       last_played_at = excluded.last_played_at,
       updated_at = excluded.updated_at`
  ).run(
    phoneNorm,
    params.customerName.trim(),
    params.customerPhone.trim(),
    prevPlays + 1,
    prevWins,
    points,
    freeTokens,
    params.nowIso,
    params.nowIso
  );
}

function recordPlayerWinLoyaltyTx(
  db: DatabaseSync,
  params: {
    customerName: string;
    customerPhone: string;
    groupNumber?: number | null;
    tierTzs?: number | null;
    nowIso: string;
  }
) {
  const phoneNorm = normalizeTzPhoneTail(params.customerPhone);
  if (!phoneNorm) return;
  const existing = db
    .prepare(`SELECT * FROM spin_player_loyalty WHERE customer_phone_norm = ?`)
    .get(phoneNorm) as
    | {
        total_plays: number;
        total_wins: number;
        loyalty_points: number;
        free_tokens_available: number;
      }
    | undefined;

  db.prepare(
    `INSERT INTO spin_player_loyalty (
       customer_phone_norm, customer_name, customer_phone,
       total_plays, total_wins, loyalty_points, free_tokens_available,
       last_won_group_number, last_won_tier_tzs, last_played_at, updated_at
     ) VALUES (?, ?, ?, ?, 1, 0, 0, ?, ?, ?, ?)
     ON CONFLICT(customer_phone_norm) DO UPDATE SET
       total_wins = spin_player_loyalty.total_wins + 1,
       last_won_group_number = COALESCE(excluded.last_won_group_number, spin_player_loyalty.last_won_group_number),
       last_won_tier_tzs = COALESCE(excluded.last_won_tier_tzs, spin_player_loyalty.last_won_tier_tzs),
       updated_at = excluded.updated_at`
  ).run(
    phoneNorm,
    params.customerName.trim(),
    params.customerPhone.trim(),
    Number(existing?.total_plays || 1),
    params.groupNumber ?? null,
    params.tierTzs ?? null,
    params.nowIso,
    params.nowIso
  );
}

export function getPlayerLoyaltyByPhone(rawPhone: string): PlayerLoyaltyStatus {
  const db = ensureDb();
  const phoneNorm = normalizeTzPhoneTail(rawPhone);
  const settings = getSpinSettings();
  if (!phoneNorm) {
    return {
      customerPhoneNorm: '',
      customerName: '',
      customerPhone: rawPhone.trim(),
      totalPlays: 0,
      totalWins: 0,
      loyaltyPoints: 0,
      freeTokensAvailable: 0,
      threshold: settings.loyaltyThresholdPlays,
      lastWonGroupNumber: null,
      lastWonTierTzs: null,
      lastPlayedAt: null,
    };
  }
  const row = db
    .prepare(`SELECT * FROM spin_player_loyalty WHERE customer_phone_norm = ?`)
    .get(phoneNorm) as
    | {
        customer_phone_norm: string;
        customer_name: string;
        customer_phone: string;
        total_plays: number;
        total_wins: number;
        loyalty_points: number;
        free_tokens_available: number;
        last_won_group_number: number | null;
        last_won_tier_tzs: number | null;
        last_played_at: string | null;
      }
    | undefined;

  if (!row) {
    return {
      customerPhoneNorm: phoneNorm,
      customerName: '',
      customerPhone: rawPhone.trim(),
      totalPlays: 0,
      totalWins: 0,
      loyaltyPoints: 0,
      freeTokensAvailable: 0,
      threshold: settings.loyaltyThresholdPlays,
      lastWonGroupNumber: null,
      lastWonTierTzs: null,
      lastPlayedAt: null,
    };
  }

  return {
    customerPhoneNorm: row.customer_phone_norm,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    totalPlays: Number(row.total_plays || 0),
    totalWins: Number(row.total_wins || 0),
    loyaltyPoints: Number(row.loyalty_points || 0),
    freeTokensAvailable: Number(row.free_tokens_available || 0),
    threshold: settings.loyaltyThresholdPlays,
    lastWonGroupNumber:
      row.last_won_group_number === null ? null : Number(row.last_won_group_number),
    lastWonTierTzs: row.last_won_tier_tzs === null ? null : Number(row.last_won_tier_tzs),
    lastPlayedAt: row.last_played_at,
  };
}

function mapSpinApplicationRow(r: {
  id: string;
  request_code: string;
  customer_name: string;
  customer_phone: string;
  token_amount_tzs: number;
  status: string;
  payment_method?: string | null;
  payment_ref?: string | null;
  used_free_token?: number | null;
  group_id: string | null;
  group_number: number | null;
  group_label: string | null;
  processed_by_user_id: string | null;
  processed_by_name: string | null;
  created_at: string;
  processed_at: string | null;
}): SpinApplication {
  return {
    id: r.id,
    requestCode: r.request_code,
    customerName: r.customer_name,
    customerPhone: r.customer_phone,
    tokenAmountTzs: Number(r.token_amount_tzs) as SpinTokenAmountTzs,
    status: r.status as SpinApplicationStatus,
    paymentMethod: (r.payment_method || 'COUNTER') as SpinApplication['paymentMethod'],
    paymentRef: r.payment_ref ?? null,
    usedFreeToken: Number(r.used_free_token || 0) === 1,
    groupId: r.group_id,
    groupNumber: r.group_number === null ? null : Number(r.group_number),
    groupLabel: r.group_label,
    processedByUserId: r.processed_by_user_id,
    processedByName: r.processed_by_name,
    createdAt: r.created_at,
    processedAt: r.processed_at,
  };
}

function mapSpinGroupEntryRow(r: {
  id: string;
  group_id: string;
  slot_index: number;
  application_id: string;
  customer_name: string;
  customer_phone: string;
  token_amount_tzs: number;
  added_by_user_id: string | null;
  added_by_name: string | null;
  added_at: string;
}): SpinGroupEntry {
  return {
    id: r.id,
    groupId: r.group_id,
    slotIndex: Number(r.slot_index),
    applicationId: r.application_id,
    customerName: r.customer_name,
    customerPhone: r.customer_phone,
    tokenAmountTzs: Number(r.token_amount_tzs) as SpinTokenAmountTzs,
    addedByUserId: r.added_by_user_id,
    addedByName: r.added_by_name,
    addedAt: r.added_at,
  };
}

function mapSpinGroupRow(
  r: {
    id: string;
    group_number: number;
    group_code?: string | null;
    tier_sequence?: number | null;
    group_label: string;
    token_amount_tzs: number;
    max_players: number;
    status: string;
    total_pool_tzs: number;
    commission_percent?: number | null;
    commission_tzs: number;
    payout_tzs: number;
    winner_slot_index: number | null;
    winner_entry_id: string | null;
    winner_name: string | null;
    winner_phone: string | null;
    payout_paid: number;
    payout_paid_at: string | null;
    spin_duration_ms: number;
    spin_started_at: string | null;
    spin_ends_at: string | null;
    created_at: string;
    completed_at: string | null;
  },
  entries: SpinGroupEntry[]
): SpinGroup {
  const totalPool = Number(r.total_pool_tzs);
  const commissionTzs = Number(r.commission_tzs);
  const tokenAmountTzs = Number(r.token_amount_tzs) as SpinTokenAmountTzs;
  const groupCode = (r.group_code || '').trim() || getSpinGroupTierCode(tokenAmountTzs);
  const tierSequence =
    typeof r.tier_sequence === 'number' && r.tier_sequence >= 1
      ? Number(r.tier_sequence)
      : 1;
  const commissionPercent =
    typeof r.commission_percent === 'number' && r.commission_percent > 0
      ? Number(r.commission_percent)
      : totalPool > 0
      ? Math.round((commissionTzs * 100) / totalPool)
      : Math.round(SPIN_COMMISSION_RATE * 100);

  return {
    id: r.id,
    groupNumber: Number(r.group_number),
    groupCode,
    tierSequence,
    groupLabel: r.group_label,
    tokenAmountTzs,
    maxPlayers: Number(r.max_players || SPIN_GROUP_SIZE),
    status: r.status as SpinGroupStatus,
    totalPoolTzs: totalPool,
    commissionPercent,
    commissionTzs,
    payoutTzs: Number(r.payout_tzs),
    winnerSlotIndex: r.winner_slot_index === null ? null : Number(r.winner_slot_index),
    winnerEntryId: r.winner_entry_id,
    winnerName: r.winner_name,
    winnerPhone: r.winner_phone,
    payoutPaid: r.payout_paid === 1,
    payoutPaidAt: r.payout_paid_at,
    spinDurationMs: Number(r.spin_duration_ms || SPIN_DURATION_MS),
    spinStartedAt: r.spin_started_at,
    spinEndsAt: r.spin_ends_at,
    createdAt: r.created_at,
    completedAt: r.completed_at,
    entries,
  };
}

function hydrateSpinGroups(
  db: DatabaseSync,
  groupRows: Array<Parameters<typeof mapSpinGroupRow>[0]>
): SpinGroup[] {
  if (groupRows.length === 0) return [];
  const ids = groupRows.map((g) => g.id);
  const placeholders = ids.map(() => '?').join(', ');
  const entryRows = db
    .prepare(
      `SELECT id, group_id, slot_index, application_id, customer_name, customer_phone,
              token_amount_tzs, added_by_user_id, added_by_name, added_at
       FROM spin_group_entries
       WHERE group_id IN (${placeholders})
       ORDER BY slot_index ASC`
    )
    .all(...ids) as Array<Parameters<typeof mapSpinGroupEntryRow>[0]>;

  const entriesByGroup = new Map<string, SpinGroupEntry[]>();
  for (const er of entryRows) {
    const list = entriesByGroup.get(er.group_id) || [];
    list.push(mapSpinGroupEntryRow(er));
    entriesByGroup.set(er.group_id, list);
  }

  return groupRows.map((gr) => mapSpinGroupRow(gr, entriesByGroup.get(gr.id) || []));
}

export function completeDueSpinGroups(): SpinGroup[] {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  const dueRows = db
    .prepare(
      `SELECT id FROM spin_groups
       WHERE status = 'SPINNING' AND spin_ends_at IS NOT NULL AND spin_ends_at <= ?`
    )
    .all(nowIso) as Array<{ id: string }>;

  if (dueRows.length === 0) return [];

  return withDbTransaction(() => {
    const updatedIds: string[] = [];
    for (const row of dueRows) {
      const res = db
        .prepare(
          `UPDATE spin_groups
           SET status = 'COMPLETED',
               completed_at = COALESCE(spin_ends_at, ?)
           WHERE id = ? AND status = 'SPINNING' AND spin_ends_at <= ?`
        )
        .run(nowIso, row.id, nowIso);
      if (Number(res.changes || 0) > 0) {
        updatedIds.push(row.id);
      }
    }
    if (updatedIds.length === 0) return [];
    const ph = updatedIds.map(() => '?').join(', ');
    const rows = db
      .prepare(`SELECT * FROM spin_groups WHERE id IN (${ph}) ORDER BY group_number DESC`)
      .all(...updatedIds) as Array<Parameters<typeof mapSpinGroupRow>[0]>;
    const hydrated = hydrateSpinGroups(db, rows);

    for (const grp of hydrated) {
      if (grp.winnerName && grp.winnerPhone) {
        recordPlayerWinLoyaltyTx(db, {
          customerName: grp.winnerName,
          customerPhone: grp.winnerPhone,
          groupNumber: grp.groupNumber,
          tierTzs: grp.tokenAmountTzs,
          nowIso,
        });
      }
    }

    return hydrated;
  });
}

export function createSpinApplication(params: {
  customerName: string;
  customerPhone: string;
  tokenAmountTzs: SpinTokenAmountTzs;
  paymentMethod?: SpinApplication['paymentMethod'];
  usedFreeToken?: boolean;
}): SpinApplication {
  if (!ALLOWED_SPIN_TOKENS.includes(params.tokenAmountTzs)) {
    throw new Error(
      'Kiasi cha token lazima kiwe TZS 500 (1A), 1,000 (1B), 2,000 (2A), 5,000 (2B), 10,000 (3A) au 20,000 (3B).'
    );
  }
  return withDbTransaction(() => {
    const db = ensureDb();
    const id = `spapp-${crypto.randomUUID().slice(0, 12)}`;
    const nowIso = new Date().toISOString();
    let requestCode = '';
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const randNum = crypto.randomInt(1000, 9999);
      const candidate = `SPN-${randNum}`;
      const exists = db
        .prepare(`SELECT id FROM spin_applications WHERE request_code = ?`)
        .get(candidate) as { id?: string } | undefined;
      if (!exists?.id) {
        requestCode = candidate;
        break;
      }
    }
    if (!requestCode) {
      requestCode = `SPN-${Date.now().toString().slice(-6)}`;
    }

    db.prepare(
      `INSERT INTO spin_applications (
         id, request_code, customer_name, customer_phone, token_amount_tzs,
         status, payment_method, payment_ref, used_free_token,
         group_id, group_number, group_label, processed_by_user_id,
         processed_by_name, created_at, processed_at
       ) VALUES (?, ?, ?, ?, ?, 'PENDING', ?, NULL, ?, NULL, NULL, NULL, NULL, NULL, ?, NULL)`
    ).run(
      id,
      requestCode,
      params.customerName.trim(),
      params.customerPhone.trim(),
      params.tokenAmountTzs,
      params.paymentMethod || 'COUNTER',
      params.usedFreeToken ? 1 : 0,
      nowIso
    );

    const row = db
      .prepare(`SELECT * FROM spin_applications WHERE id = ?`)
      .get(id) as Parameters<typeof mapSpinApplicationRow>[0];
    return mapSpinApplicationRow(row);
  });
}

export function listSpinApplicationsByPhone(customerPhone: string): SpinApplication[] {
  completeDueSpinGroups();
  const db = ensureDb();
  const tail = normalizeTzPhoneTail(customerPhone);
  if (!tail) return [];
  const rows = db
    .prepare(
      `SELECT * FROM spin_applications
       WHERE REPLACE(REPLACE(REPLACE(customer_phone, ' ', ''), '-', ''), '+', '') LIKE ?
       ORDER BY created_at DESC
       LIMIT 20`
    )
    .all(`%${tail}`) as Array<Parameters<typeof mapSpinApplicationRow>[0]>;
  return rows.map(mapSpinApplicationRow);
}

function isPlayerInRecentWinnerCooldownTx(
  db: DatabaseSync,
  phoneNorm: string,
  tokenAmountTzs: SpinTokenAmountTzs,
  cooldownRounds: number
): boolean {
  if (!phoneNorm || cooldownRounds <= 0) return false;
  const recentGroups = db
    .prepare(
      `SELECT winner_phone
       FROM spin_groups
       WHERE token_amount_tzs = ? AND status IN ('SPINNING', 'COMPLETED')
       ORDER BY group_number DESC
       LIMIT ?`
    )
    .all(tokenAmountTzs, cooldownRounds) as Array<{ winner_phone: string | null }>;

  return recentGroups.some(
    (g) => g.winner_phone && normalizeTzPhoneTail(g.winner_phone) === phoneNorm
  );
}

function createSpinGroupRowTx(
  db: DatabaseSync,
  params: {
    tokenAmountTzs: SpinTokenAmountTzs;
    actorUserId: string;
    nowIso: string;
  }
): Parameters<typeof mapSpinGroupRow>[0] {
  const settings = getSpinSettings();
  const maxRow = db
    .prepare(`SELECT COALESCE(MAX(group_number), 0) AS max_num FROM spin_groups`)
    .get() as { max_num?: number } | undefined;
  const nextGroupNumber = Number(maxRow?.max_num || 0) + 1;

  const maxSeqRow = db
    .prepare(
      `SELECT COALESCE(MAX(tier_sequence), 0) AS max_seq
       FROM spin_groups
       WHERE token_amount_tzs = ?`
    )
    .get(params.tokenAmountTzs) as { max_seq?: number } | undefined;
  const nextTierSeq = Number(maxSeqRow?.max_seq || 0) + 1;

  const groupCode = getSpinGroupTierCode(params.tokenAmountTzs);
  const groupLabel = formatSpinGroupLabel(groupCode, nextTierSeq);
  const groupId = `spgrp-${crypto.randomUUID().slice(0, 12)}`;
  const totalPoolTzs = params.tokenAmountTzs * SPIN_GROUP_SIZE;
  const commissionPct = settings.commissionPercent;
  const commissionTzs = Math.round(totalPoolTzs * (commissionPct / 100));
  const payoutTzs = totalPoolTzs - commissionTzs;

  db.prepare(
    `INSERT INTO spin_groups (
       id, group_number, group_code, tier_sequence, group_label, token_amount_tzs, max_players, status,
       total_pool_tzs, commission_percent, commission_tzs, payout_tzs,
       winner_slot_index, winner_entry_id, winner_name, winner_phone,
       payout_paid, payout_paid_at, spin_duration_ms, spin_started_at, spin_ends_at,
       created_by_user_id, created_at, completed_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, ?, NULL, NULL, NULL, NULL, 0, NULL, ?, NULL, NULL, ?, ?, NULL)`
  ).run(
    groupId,
    nextGroupNumber,
    groupCode,
    nextTierSeq,
    groupLabel,
    params.tokenAmountTzs,
    SPIN_GROUP_SIZE,
    totalPoolTzs,
    commissionPct,
    commissionTzs,
    payoutTzs,
    SPIN_DURATION_MS,
    params.actorUserId,
    params.nowIso
  );

  return db
    .prepare(`SELECT * FROM spin_groups WHERE id = ?`)
    .get(groupId) as Parameters<typeof mapSpinGroupRow>[0];
}

export function createEmptySpinGroup(params: {
  tokenAmountTzs: SpinTokenAmountTzs;
  actorUserId: string;
}): SpinGroup {
  if (!ALLOWED_SPIN_TOKENS.includes(params.tokenAmountTzs)) {
    throw new Error(
      'Chagua kundi sahihi: 1A (500), 1B (1,000), 2A (2,000), 2B (5,000), 3A (10,000) au 3B (20,000).'
    );
  }
  return withDbTransaction(() => {
    const db = ensureDb();
    const created = createSpinGroupRowTx(db, {
      tokenAmountTzs: params.tokenAmountTzs,
      actorUserId: params.actorUserId,
      nowIso: new Date().toISOString(),
    });
    const [hydrated] = hydrateSpinGroups(db, [created]);
    return hydrated;
  });
}

function insertPlayerIntoOpenGroupTx(
  db: DatabaseSync,
  params: {
    applicationId: string;
    customerName: string;
    customerPhone: string;
    tokenAmountTzs: SpinTokenAmountTzs;
    actorUserId: string;
    actorName: string;
    nowIso: string;
    usedFreeToken?: boolean;
    paymentMethod?: SpinApplication['paymentMethod'];
    paymentRef?: string | null;
    targetGroupId?: string | null;
    createNewGroup?: boolean;
  }
): { group: SpinGroup; slotIndex: number } {
  const settings = getSpinSettings();
  const phoneNorm = normalizeTzPhoneTail(params.customerPhone);
  let targetGroup: Parameters<typeof mapSpinGroupRow>[0] | null = null;
  let currentEntriesCount = 0;

  if (params.targetGroupId) {
    const manualGroup = db
      .prepare(`SELECT * FROM spin_groups WHERE id = ?`)
      .get(params.targetGroupId) as Parameters<typeof mapSpinGroupRow>[0] | undefined;
    if (!manualGroup) {
      throw new Error('Kundi ulilochagua halijapatikana.');
    }
    if (manualGroup.status !== 'OPEN') {
      throw new Error(`${manualGroup.group_label} haliko wazi tena (limejaa au linaendelea).`);
    }
    if (Number(manualGroup.token_amount_tzs) !== params.tokenAmountTzs) {
      throw new Error(
        `${manualGroup.group_label} ni la token ya TZS ${Number(manualGroup.token_amount_tzs).toLocaleString()} na haiendani na TZS ${params.tokenAmountTzs.toLocaleString()}.`
      );
    }
    const entries = db
      .prepare(`SELECT customer_phone FROM spin_group_entries WHERE group_id = ?`)
      .all(manualGroup.id) as Array<{ customer_phone: string }>;
    if (entries.length >= SPIN_GROUP_SIZE) {
      throw new Error(`${manualGroup.group_label} tayari limejaa (5/5). Chagua kundi lingine au Auto.`);
    }
    targetGroup = manualGroup;
    currentEntriesCount = entries.length;
  } else if (params.createNewGroup) {
    targetGroup = createSpinGroupRowTx(db, {
      tokenAmountTzs: params.tokenAmountTzs,
      actorUserId: params.actorUserId,
      nowIso: params.nowIso,
    });
    currentEntriesCount = 0;
  } else {
    const inCooldown = isPlayerInRecentWinnerCooldownTx(
      db,
      phoneNorm,
      params.tokenAmountTzs,
      settings.cooldownRounds
    );

    // Find OPEN groups for this exact token tier that still have < 5 entries
    const candidateGroups = db
      .prepare(
        `SELECT * FROM spin_groups
         WHERE status = 'OPEN' AND token_amount_tzs = ?
         ORDER BY tier_sequence ASC, group_number ASC`
      )
      .all(params.tokenAmountTzs) as Array<Parameters<typeof mapSpinGroupRow>[0]>;

    const openWithCounts: Array<{
      group: Parameters<typeof mapSpinGroupRow>[0];
      count: number;
      hasSamePhone: boolean;
    }> = [];

    for (const g of candidateGroups) {
      const entries = db
        .prepare(`SELECT customer_phone FROM spin_group_entries WHERE group_id = ?`)
        .all(g.id) as Array<{ customer_phone: string }>;
      if (entries.length >= SPIN_GROUP_SIZE) continue;
      openWithCounts.push({
        group: g,
        count: entries.length,
        hasSamePhone:
          Boolean(phoneNorm) &&
          entries.some((e) => normalizeTzPhoneTail(e.customer_phone) === phoneNorm),
      });
    }

    // Prefer an OPEN group without the same phone number (respecting cooldown when >1 open group exists),
    // otherwise fill the earliest OPEN group instead of spawning orphaned 1/5 chambers!
    const distinctCandidates = openWithCounts.filter((c) => !c.hasSamePhone);
    let chosen: (typeof openWithCounts)[number] | undefined;
    if (distinctCandidates.length > 0) {
      chosen =
        inCooldown && distinctCandidates.length > 1
          ? distinctCandidates[1]
          : distinctCandidates[0];
    } else if (openWithCounts.length > 0) {
      chosen = openWithCounts[0];
    }

    if (chosen) {
      targetGroup = chosen.group;
      currentEntriesCount = chosen.count;
    } else {
      targetGroup = createSpinGroupRowTx(db, {
        tokenAmountTzs: params.tokenAmountTzs,
        actorUserId: params.actorUserId,
        nowIso: params.nowIso,
      });
      currentEntriesCount = 0;
    }
  }

  const slotIndex = currentEntriesCount;
  const entryId = `spent-${crypto.randomUUID().slice(0, 12)}`;

  db.prepare(
    `INSERT INTO spin_group_entries (
       id, group_id, slot_index, application_id, customer_name, customer_phone,
       token_amount_tzs, added_by_user_id, added_by_name, added_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entryId,
    targetGroup.id,
    slotIndex,
    params.applicationId,
    params.customerName,
    params.customerPhone,
    params.tokenAmountTzs,
    params.actorUserId,
    params.actorName,
    params.nowIso
  );

  db.prepare(
    `UPDATE spin_applications
     SET status = 'ADDED_TO_GROUP',
         payment_method = COALESCE(?, payment_method),
         payment_ref = COALESCE(?, payment_ref),
         group_id = ?,
         group_number = ?,
         group_label = ?,
         processed_by_user_id = ?,
         processed_by_name = ?,
         processed_at = ?
     WHERE id = ?`
  ).run(
    params.paymentMethod ?? null,
    params.paymentRef ?? null,
    targetGroup.id,
    targetGroup.group_number,
    targetGroup.group_label,
    params.actorUserId,
    params.actorName,
    params.nowIso,
    params.applicationId
  );

  if (slotIndex + 1 >= SPIN_GROUP_SIZE) {
    db.prepare(`UPDATE spin_groups SET status = 'READY' WHERE id = ?`).run(targetGroup.id);
  }

  recordPlayerPlayLoyaltyTx(db, {
    customerName: params.customerName,
    customerPhone: params.customerPhone,
    usedFreeToken: params.usedFreeToken,
    nowIso: params.nowIso,
  });

  const updatedRow = db
    .prepare(`SELECT * FROM spin_groups WHERE id = ?`)
    .get(targetGroup.id) as Parameters<typeof mapSpinGroupRow>[0];
  const [hydrated] = hydrateSpinGroups(db, [updatedRow]);
  return { group: hydrated, slotIndex };
}

export function redeemFreeSpinTokenApplication(params: {
  customerName: string;
  customerPhone: string;
  tokenAmountTzs: SpinTokenAmountTzs;
}): { application: SpinApplication; group: SpinGroup; loyalty: PlayerLoyaltyStatus } {
  if (params.tokenAmountTzs !== 500 && params.tokenAmountTzs !== 1000) {
    throw new Error('Tiketi ya bure ya uaminifu inatumika kwa token ya TZS 500 au TZS 1,000.');
  }
  const phoneNorm = normalizeTzPhoneTail(params.customerPhone);
  if (!phoneNorm) {
    throw new Error('Namba ya simu si sahihi.');
  }

  return withDbTransaction(() => {
    const db = ensureDb();
    const loyaltyRow = db
      .prepare(`SELECT * FROM spin_player_loyalty WHERE customer_phone_norm = ?`)
      .get(phoneNorm) as { free_tokens_available?: number } | undefined;
    const avail = Number(loyaltyRow?.free_tokens_available || 0);
    if (avail < 1) {
      throw new Error('Bado huna Tiketi ya Bure ya Uaminifu kwa namba hii.');
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE spin_player_loyalty
       SET free_tokens_available = free_tokens_available - 1,
           updated_at = ?
       WHERE customer_phone_norm = ? AND free_tokens_available >= 1`
    ).run(nowIso, phoneNorm);

    const appId = `spapp-${crypto.randomUUID().slice(0, 12)}`;
    let requestCode = '';
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const randNum = crypto.randomInt(1000, 9999);
      const candidate = `FRE-${randNum}`;
      const exists = db
        .prepare(`SELECT id FROM spin_applications WHERE request_code = ?`)
        .get(candidate) as { id?: string } | undefined;
      if (!exists?.id) {
        requestCode = candidate;
        break;
      }
    }
    if (!requestCode) {
      requestCode = `FRE-${Date.now().toString().slice(-6)}`;
    }

    db.prepare(
      `INSERT INTO spin_applications (
         id, request_code, customer_name, customer_phone, token_amount_tzs,
         status, payment_method, payment_ref, used_free_token,
         group_id, group_number, group_label, processed_by_user_id,
         processed_by_name, created_at, processed_at
       ) VALUES (?, ?, ?, ?, ?, 'PENDING', 'LOYALTY_FREE', 'LOYALTY-REWARD', 1, NULL, NULL, NULL, NULL, NULL, ?, NULL)`
    ).run(
      appId,
      requestCode,
      params.customerName.trim(),
      params.customerPhone.trim(),
      params.tokenAmountTzs,
      nowIso
    );

    const { group } = insertPlayerIntoOpenGroupTx(db, {
      applicationId: appId,
      customerName: params.customerName.trim(),
      customerPhone: params.customerPhone.trim(),
      tokenAmountTzs: params.tokenAmountTzs,
      actorUserId: 'system-loyalty',
      actorName: 'Zawadi ya Uaminifu',
      nowIso,
      usedFreeToken: true,
      paymentMethod: 'LOYALTY_FREE',
      paymentRef: 'LOYALTY-REWARD',
    });

    const updatedAppRow = db
      .prepare(`SELECT * FROM spin_applications WHERE id = ?`)
      .get(appId) as Parameters<typeof mapSpinApplicationRow>[0];

    return {
      application: mapSpinApplicationRow(updatedAppRow),
      group,
      loyalty: getPlayerLoyaltyByPhone(params.customerPhone),
    };
  });
}

// ---------------------------------------------------------------------------
// Promotional Purchase-Linked Free Spin Tokens (Wi-Fi / POS / Promo)
// ---------------------------------------------------------------------------

interface PromoSpinTokenDbRow {
  id: string;
  promo_code: string;
  source_type: string;
  source_ref: string;
  customer_name: string;
  customer_phone: string;
  customer_phone_norm: string;
  purchase_amount_tzs: number;
  token_amount_tzs: number;
  status: string;
  redeemed_application_id: string | null;
  redeemed_group_label: string | null;
  issued_by_name: string | null;
  created_at: string;
  redeemed_at: string | null;
}

function mapPromoSpinTokenRow(row: PromoSpinTokenDbRow): PromoSpinToken {
  const tier = Number(row.token_amount_tzs) as SpinTokenAmountTzs;
  return {
    id: row.id,
    promoCode: row.promo_code,
    sourceType: row.source_type as PromoSpinTokenSourceType,
    sourceRef: row.source_ref,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    purchaseAmountTzs: Number(row.purchase_amount_tzs || 0),
    tokenAmountTzs: ALLOWED_SPIN_TOKENS.includes(tier) ? tier : 500,
    status: row.status as PromoSpinTokenStatus,
    redeemedApplicationId: row.redeemed_application_id,
    redeemedGroupLabel: row.redeemed_group_label,
    issuedByName: row.issued_by_name,
    createdAt: row.created_at,
    redeemedAt: row.redeemed_at,
  };
}

function computePromoTierFromPurchase(
  purchaseAmountTzs: number,
  defaultTier: SpinTokenAmountTzs
): SpinTokenAmountTzs {
  if (purchaseAmountTzs >= 10_000) return 2000;
  if (purchaseAmountTzs >= 3_000) return defaultTier === 2000 ? 2000 : 1000;
  return defaultTier;
}

export function issuePromoSpinToken(params: {
  sourceType: PromoSpinTokenSourceType;
  sourceRef: string;
  customerName: string;
  customerPhone: string;
  purchaseAmountTzs: number;
  tokenAmountTzs?: SpinTokenAmountTzs;
  issuedByName?: string | null;
  forceIssue?: boolean;
}): PromoSpinToken | null {
  const phoneNorm = normalizeTzPhoneTail(params.customerPhone);
  if (!phoneNorm || !params.sourceRef.trim()) return null;

  const settings = getSpinSettings();
  if (!params.forceIssue) {
    if (!settings.promoAutoIssueEnabled) return null;
    if (params.purchaseAmountTzs < settings.promoMinPurchaseTzs) return null;
  }

  return withDbTransaction(() => {
    const db = ensureDb();
    const existing = db
      .prepare(
        `SELECT * FROM promo_spin_tokens WHERE source_type = ? AND source_ref = ? LIMIT 1`
      )
      .get(params.sourceType, params.sourceRef.trim()) as unknown as
      | PromoSpinTokenDbRow
      | undefined;
    if (existing) {
      return mapPromoSpinTokenRow(existing);
    }

    const tier: SpinTokenAmountTzs =
      params.tokenAmountTzs && ALLOWED_SPIN_TOKENS.includes(params.tokenAmountTzs)
        ? params.tokenAmountTzs
        : computePromoTierFromPurchase(
            Math.max(0, Math.round(params.purchaseAmountTzs)),
            settings.promoDefaultTokenTzs
          );

    const id = `spprm-${crypto.randomUUID().slice(0, 12)}`;
    let promoCode = '';
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const randNum = crypto.randomInt(100000, 999999);
      const candidate = `PRM-${randNum}`;
      const dup = db
        .prepare(`SELECT id FROM promo_spin_tokens WHERE promo_code = ?`)
        .get(candidate) as { id?: string } | undefined;
      if (!dup?.id) {
        promoCode = candidate;
        break;
      }
    }
    if (!promoCode) {
      promoCode = `PRM-${Date.now().toString().slice(-6)}`;
    }

    const nowIso = new Date().toISOString();
    const cleanName = params.customerName.trim().slice(0, 60) || 'Mteja wa AVALON';
    const cleanPhone = params.customerPhone.trim().slice(0, 32);

    db.prepare(
      `INSERT INTO promo_spin_tokens (
         id, promo_code, source_type, source_ref, customer_name, customer_phone,
         customer_phone_norm, purchase_amount_tzs, token_amount_tzs, status,
         redeemed_application_id, redeemed_group_label, issued_by_name, created_at, redeemed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', NULL, NULL, ?, ?, NULL)`
    ).run(
      id,
      promoCode,
      params.sourceType,
      params.sourceRef.trim(),
      cleanName,
      cleanPhone,
      phoneNorm,
      Math.max(0, Math.round(params.purchaseAmountTzs)),
      tier,
      params.issuedByName?.trim() || null,
      nowIso
    );

    const created = db
      .prepare(`SELECT * FROM promo_spin_tokens WHERE id = ?`)
      .get(id) as unknown as PromoSpinTokenDbRow;
    return mapPromoSpinTokenRow(created);
  });
}

export function findPromoSpinTokenByCode(promoCode: string): PromoSpinToken | null {
  const cleanCode = promoCode.trim().toUpperCase();
  if (!cleanCode) return null;
  const db = ensureDb();
  const row = db
    .prepare(`SELECT * FROM promo_spin_tokens WHERE promo_code = ? LIMIT 1`)
    .get(cleanCode) as unknown as PromoSpinTokenDbRow | undefined;
  return row ? mapPromoSpinTokenRow(row) : null;
}

export function findPromoSpinTokenBySource(
  sourceType: PromoSpinTokenSourceType,
  sourceRef: string
): PromoSpinToken | null {
  const cleanRef = sourceRef.trim();
  if (!cleanRef) return null;
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT * FROM promo_spin_tokens WHERE source_type = ? AND source_ref = ? LIMIT 1`
    )
    .get(sourceType, cleanRef) as unknown as PromoSpinTokenDbRow | undefined;
  return row ? mapPromoSpinTokenRow(row) : null;
}

export function listPromoSpinTokensByPhone(phone: string): PromoSpinToken[] {
  const phoneNorm = normalizeTzPhoneTail(phone);
  if (!phoneNorm) return [];
  const db = ensureDb();
  const rows = db
    .prepare(
      `SELECT * FROM promo_spin_tokens
       WHERE customer_phone_norm = ?
       ORDER BY created_at DESC
       LIMIT 20`
    )
    .all(phoneNorm) as unknown as PromoSpinTokenDbRow[];
  return rows.map(mapPromoSpinTokenRow);
}

export function redeemPromoSpinTokenToGroup(params: {
  promoCode: string;
  customerName?: string;
}): { promoToken: PromoSpinToken; application: SpinApplication; group: SpinGroup } {
  const cleanCode = params.promoCode.trim().toUpperCase();
  if (!cleanCode || cleanCode.length < 5) {
    throw new Error('Weka kodi sahihi ya Promo Spin Token (mfano PRM-123456).');
  }

  return withDbTransaction(() => {
    const db = ensureDb();
    const row = db
      .prepare(`SELECT * FROM promo_spin_tokens WHERE promo_code = ?`)
      .get(cleanCode) as unknown as PromoSpinTokenDbRow | undefined;
    if (!row) {
      throw new Error('Kodi ya Promo Spin Token haikupatikana. Hakikisha umeandika kwa usahihi.');
    }
    if (row.status !== 'AVAILABLE') {
      throw new Error('Promo Spin Token hii tayari imeshatumika au muda wake umeisha.');
    }

    const tier = Number(row.token_amount_tzs) as SpinTokenAmountTzs;
    if (!ALLOWED_SPIN_TOKENS.includes(tier)) {
      throw new Error('Thamani ya Promo Token si sahihi.');
    }

    const nowIso = new Date().toISOString();
    const appId = `spapp-${crypto.randomUUID().slice(0, 12)}`;
    const suppliedName = (params.customerName || '').trim();
    const finalName =
      suppliedName.length >= 2 &&
      (row.customer_name === 'Mteja wa Wi-Fi' || row.customer_name === 'Walk-in Customer')
        ? suppliedName.slice(0, 50)
        : row.customer_name;

    const lockRes = db
      .prepare(
        `UPDATE promo_spin_tokens
         SET status = 'REDEEMED',
             redeemed_application_id = ?,
             redeemed_at = ?
         WHERE id = ? AND status = 'AVAILABLE'`
      )
      .run(appId, nowIso, row.id);
    if (Number(lockRes.changes || 0) !== 1) {
      throw new Error('Promo Spin Token hii tayari imeshatumika.');
    }

    let requestCode = row.promo_code;
    const dupAppCode = db
      .prepare(`SELECT id FROM spin_applications WHERE request_code = ?`)
      .get(requestCode) as { id?: string } | undefined;
    if (dupAppCode?.id) {
      requestCode = `PRM-${crypto.randomInt(100000, 999999)}`;
    }

    db.prepare(
      `INSERT INTO spin_applications (
         id, request_code, customer_name, customer_phone, token_amount_tzs,
         status, payment_method, payment_ref, used_free_token,
         group_id, group_number, group_label, processed_by_user_id,
         processed_by_name, created_at, processed_at
       ) VALUES (?, ?, ?, ?, ?, 'PENDING', 'PROMO_PURCHASE', ?, 1, NULL, NULL, NULL, NULL, NULL, ?, NULL)`
    ).run(appId, requestCode, finalName, row.customer_phone, tier, row.promo_code, nowIso);

    const { group } = insertPlayerIntoOpenGroupTx(db, {
      applicationId: appId,
      customerName: finalName,
      customerPhone: row.customer_phone,
      tokenAmountTzs: tier,
      actorUserId: 'system-promo',
      actorName: 'Promosheni ya Ununuzi',
      nowIso,
      usedFreeToken: true,
      paymentMethod: 'PROMO_PURCHASE',
      paymentRef: row.promo_code,
    });

    db.prepare(
      `UPDATE promo_spin_tokens SET redeemed_group_label = ? WHERE id = ?`
    ).run(group.groupLabel, row.id);

    const updatedPromo = db
      .prepare(`SELECT * FROM promo_spin_tokens WHERE id = ?`)
      .get(row.id) as unknown as PromoSpinTokenDbRow;
    const updatedAppRow = db
      .prepare(`SELECT * FROM spin_applications WHERE id = ?`)
      .get(appId) as Parameters<typeof mapSpinApplicationRow>[0];

    return {
      promoToken: mapPromoSpinTokenRow(updatedPromo),
      application: mapSpinApplicationRow(updatedAppRow),
      group,
    };
  });
}

export function approveSpinApplicationToGroup(params: {
  applicationId: string;
  actorUserId: string;
  actorName: string;
  paymentMethod?: SpinApplication['paymentMethod'];
  paymentRef?: string | null;
  targetGroupId?: string | null;
  createNewGroup?: boolean;
  overrideTokenAmountTzs?: SpinTokenAmountTzs | null;
}): { application: SpinApplication; group: SpinGroup } {
  return withDbTransaction(() => {
    const db = ensureDb();
    const appRow = db
      .prepare(`SELECT * FROM spin_applications WHERE id = ?`)
      .get(params.applicationId) as Parameters<typeof mapSpinApplicationRow>[0] | undefined;
    if (!appRow) {
      throw new Error('Ombi la Spin Token halijapatikana.');
    }
    if (appRow.status !== 'PENDING') {
      throw new Error('Ombi hili tayari limeshashughulikiwa.');
    }

    let tokenAmount = Number(appRow.token_amount_tzs) as SpinTokenAmountTzs;
    const isLockedPayment =
      appRow.payment_method === 'PROMO_PURCHASE' ||
      appRow.payment_method === 'LOYALTY_FREE' ||
      appRow.payment_method === 'PAYMENT_WEBHOOK' ||
      Boolean(appRow.payment_ref);

    // Allow attendant to match counter cash payment to chosen group tier if payment is not locked
    if (!isLockedPayment) {
      if (params.overrideTokenAmountTzs && ALLOWED_SPIN_TOKENS.includes(params.overrideTokenAmountTzs)) {
        tokenAmount = params.overrideTokenAmountTzs;
      } else if (params.targetGroupId) {
        const chosenGroup = db
          .prepare(`SELECT token_amount_tzs FROM spin_groups WHERE id = ?`)
          .get(params.targetGroupId) as { token_amount_tzs?: number } | undefined;
        const chosenTier = Number(chosenGroup?.token_amount_tzs) as SpinTokenAmountTzs;
        if (chosenGroup && ALLOWED_SPIN_TOKENS.includes(chosenTier) && chosenTier !== tokenAmount) {
          tokenAmount = chosenTier;
        }
      }
      if (tokenAmount !== Number(appRow.token_amount_tzs)) {
        db.prepare(`UPDATE spin_applications SET token_amount_tzs = ? WHERE id = ?`).run(
          tokenAmount,
          appRow.id
        );
      }
    }

    if (!ALLOWED_SPIN_TOKENS.includes(tokenAmount)) {
      throw new Error('Kiasi cha token si sahihi.');
    }
    const nowIso = new Date().toISOString();
    const { group } = insertPlayerIntoOpenGroupTx(db, {
      applicationId: appRow.id,
      customerName: appRow.customer_name,
      customerPhone: appRow.customer_phone,
      tokenAmountTzs: tokenAmount,
      actorUserId: params.actorUserId,
      actorName: params.actorName,
      nowIso,
      usedFreeToken: Number(appRow.used_free_token || 0) === 1,
      paymentMethod: params.paymentMethod,
      paymentRef: params.paymentRef,
      targetGroupId: params.targetGroupId || null,
      createNewGroup: Boolean(params.createNewGroup),
    });

    const updatedAppRow = db
      .prepare(`SELECT * FROM spin_applications WHERE id = ?`)
      .get(appRow.id) as Parameters<typeof mapSpinApplicationRow>[0];
    return {
      application: mapSpinApplicationRow(updatedAppRow),
      group,
    };
  });
}

export function createAndAddDirectSpinPlayer(params: {
  customerName: string;
  customerPhone: string;
  tokenAmountTzs: SpinTokenAmountTzs;
  actorUserId: string;
  actorName: string;
  targetGroupId?: string | null;
  createNewGroup?: boolean;
}): { application: SpinApplication; group: SpinGroup } {
  if (!ALLOWED_SPIN_TOKENS.includes(params.tokenAmountTzs)) {
    throw new Error(
      'Kiasi cha token lazima kiwe TZS 500 (1A), 1,000 (1B), 2,000 (2A), 5,000 (2B), 10,000 (3A) au 20,000 (3B).'
    );
  }
  return withDbTransaction(() => {
    const db = ensureDb();
    const appId = `spapp-${crypto.randomUUID().slice(0, 12)}`;
    const nowIso = new Date().toISOString();
    let requestCode = '';
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const randNum = crypto.randomInt(1000, 9999);
      const candidate = `SPN-${randNum}`;
      const exists = db
        .prepare(`SELECT id FROM spin_applications WHERE request_code = ?`)
        .get(candidate) as { id?: string } | undefined;
      if (!exists?.id) {
        requestCode = candidate;
        break;
      }
    }
    if (!requestCode) {
      requestCode = `SPN-${Date.now().toString().slice(-6)}`;
    }

    db.prepare(
      `INSERT INTO spin_applications (
         id, request_code, customer_name, customer_phone, token_amount_tzs,
         status, payment_method, payment_ref, used_free_token,
         group_id, group_number, group_label, processed_by_user_id,
         processed_by_name, created_at, processed_at
       ) VALUES (?, ?, ?, ?, ?, 'PENDING', 'COUNTER', NULL, 0, NULL, NULL, NULL, NULL, NULL, ?, NULL)`
    ).run(
      appId,
      requestCode,
      params.customerName.trim(),
      params.customerPhone.trim(),
      params.tokenAmountTzs,
      nowIso
    );

    const { group } = insertPlayerIntoOpenGroupTx(db, {
      applicationId: appId,
      customerName: params.customerName.trim(),
      customerPhone: params.customerPhone.trim(),
      tokenAmountTzs: params.tokenAmountTzs,
      actorUserId: params.actorUserId,
      actorName: params.actorName,
      nowIso,
      usedFreeToken: false,
      paymentMethod: 'COUNTER',
      targetGroupId: params.targetGroupId || null,
      createNewGroup: Boolean(params.createNewGroup),
    });

    const updatedAppRow = db
      .prepare(`SELECT * FROM spin_applications WHERE id = ?`)
      .get(appId) as Parameters<typeof mapSpinApplicationRow>[0];
    return {
      application: mapSpinApplicationRow(updatedAppRow),
      group,
    };
  });
}

export function rejectSpinApplication(params: {
  applicationId: string;
  actorUserId: string;
  actorName: string;
}): SpinApplication {
  return withDbTransaction(() => {
    const db = ensureDb();
    const appRow = db
      .prepare(`SELECT * FROM spin_applications WHERE id = ?`)
      .get(params.applicationId) as Parameters<typeof mapSpinApplicationRow>[0] | undefined;
    if (!appRow) {
      throw new Error('Ombi la Spin Token halijapatikana.');
    }
    if (appRow.status !== 'PENDING') {
      throw new Error('Ombi hili tayari limeshashughulikiwa.');
    }
    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE spin_applications
       SET status = 'REJECTED',
           processed_by_user_id = ?,
           processed_by_name = ?,
           processed_at = ?
       WHERE id = ?`
    ).run(params.actorUserId, params.actorName, nowIso, params.applicationId);
    const updated = db
      .prepare(`SELECT * FROM spin_applications WHERE id = ?`)
      .get(params.applicationId) as Parameters<typeof mapSpinApplicationRow>[0];
    return mapSpinApplicationRow(updated);
  });
}

export function startGroupSpin(params: { groupId: string }): SpinGroup {
  completeDueSpinGroups();
  return withDbTransaction(() => {
    const db = ensureDb();
    const settings = getSpinSettings();
    const groupRow = db
      .prepare(`SELECT * FROM spin_groups WHERE id = ?`)
      .get(params.groupId) as Parameters<typeof mapSpinGroupRow>[0] | undefined;
    if (!groupRow) {
      throw new Error('Kundi halijapatikana.');
    }
    if (groupRow.status !== 'READY') {
      throw new Error('Kundi linahitaji wachezaji 5 kamili kabla ya kucheza Spin.');
    }

    const entries = db
      .prepare(
        `SELECT * FROM spin_group_entries WHERE group_id = ? ORDER BY slot_index ASC`
      )
      .all(params.groupId) as Array<Parameters<typeof mapSpinGroupEntryRow>[0]>;

    if (entries.length !== SPIN_GROUP_SIZE) {
      throw new Error(
        `Kundi lina wachezaji ${entries.length}/${SPIN_GROUP_SIZE} badala ya ${SPIN_GROUP_SIZE}.`
      );
    }

    const winnerSlotIndex = crypto.randomInt(0, SPIN_GROUP_SIZE);
    const winnerEntry =
      entries.find((e) => Number(e.slot_index) === winnerSlotIndex) ||
      entries[winnerSlotIndex];
    const tokenTzs = Number(groupRow.token_amount_tzs);
    const totalPoolTzs = tokenTzs * SPIN_GROUP_SIZE;
    const commissionPct = settings.commissionPercent;
    const commissionTzs = Math.round(totalPoolTzs * (commissionPct / 100));
    const payoutTzs = totalPoolTzs - commissionTzs;

    const startedMs = Date.now();
    const spinStartedAt = new Date(startedMs).toISOString();
    const spinEndsAt = new Date(startedMs + SPIN_DURATION_MS).toISOString();

    db.prepare(
      `UPDATE spin_groups
       SET status = 'SPINNING',
           total_pool_tzs = ?,
           commission_percent = ?,
           commission_tzs = ?,
           payout_tzs = ?,
           winner_slot_index = ?,
           winner_entry_id = ?,
           winner_name = ?,
           winner_phone = ?,
           spin_duration_ms = ?,
           spin_started_at = ?,
           spin_ends_at = ?,
           completed_at = NULL
       WHERE id = ? AND status = 'READY'`
    ).run(
      totalPoolTzs,
      commissionPct,
      commissionTzs,
      payoutTzs,
      winnerSlotIndex,
      winnerEntry.id,
      winnerEntry.customer_name,
      winnerEntry.customer_phone,
      SPIN_DURATION_MS,
      spinStartedAt,
      spinEndsAt,
      params.groupId
    );

    const updated = db
      .prepare(`SELECT * FROM spin_groups WHERE id = ?`)
      .get(params.groupId) as Parameters<typeof mapSpinGroupRow>[0];
    const [hydrated] = hydrateSpinGroups(db, [updated]);
    return hydrated;
  });
}

export function markSpinGroupPayoutPaid(groupId: string): SpinGroup {
  completeDueSpinGroups();
  return withDbTransaction(() => {
    const db = ensureDb();
    const row = db
      .prepare(`SELECT * FROM spin_groups WHERE id = ?`)
      .get(groupId) as Parameters<typeof mapSpinGroupRow>[0] | undefined;
    if (!row) {
      throw new Error('Kundi halijapatikana.');
    }
    if (row.status !== 'COMPLETED') {
      throw new Error(
        'Subiri mzunguko wa sekunde 40 umalizike kabla ya kukamilisha malipo.'
      );
    }
    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE spin_groups SET payout_paid = 1, payout_paid_at = COALESCE(payout_paid_at, ?) WHERE id = ?`
    ).run(nowIso, groupId);
    const updated = db
      .prepare(`SELECT * FROM spin_groups WHERE id = ?`)
      .get(groupId) as Parameters<typeof mapSpinGroupRow>[0];
    const [hydrated] = hydrateSpinGroups(db, [updated]);
    return hydrated;
  });
}

export function mergeOpenSpinGroupsByTier(
  tokenAmountTzs?: SpinTokenAmountTzs | null
): {
  movedCount: number;
  deletedEmptyGroups: number;
  readyGroupsCount: number;
  mergedTiers: string[];
  updatedGroups: SpinGroup[];
} {
  completeDueSpinGroups();
  if (tokenAmountTzs !== undefined && tokenAmountTzs !== null) {
    if (!ALLOWED_SPIN_TOKENS.includes(tokenAmountTzs)) {
      throw new Error(
        'Chagua kundi sahihi: 1A (500), 1B (1,000), 2A (2,000), 2B (5,000), 3A (10,000) au 3B (20,000).'
      );
    }
  }

  return withDbTransaction(() => {
    const db = ensureDb();
    const tiersToMerge: SpinTokenAmountTzs[] =
      tokenAmountTzs && ALLOWED_SPIN_TOKENS.includes(tokenAmountTzs)
        ? [tokenAmountTzs]
        : [...ALLOWED_SPIN_TOKENS];

    let movedCount = 0;
    let deletedEmptyGroups = 0;
    let readyGroupsCount = 0;
    const mergedTiers: string[] = [];
    const touchedGroupIds: string[] = [];

    for (const tier of tiersToMerge) {
      const openGroups = db
        .prepare(
          `SELECT * FROM spin_groups
           WHERE status = 'OPEN' AND token_amount_tzs = ?
           ORDER BY tier_sequence ASC, group_number ASC`
        )
        .all(tier) as Array<Parameters<typeof mapSpinGroupRow>[0]>;

      if (openGroups.length < 2) continue;

      const groupIds = openGroups.map((g) => g.id);
      const placeholders = groupIds.map(() => '?').join(',');
      const allEntries = db
        .prepare(
          `SELECT id, group_id, slot_index, application_id, customer_name, customer_phone,
                  token_amount_tzs, added_by_user_id, added_by_name, added_at
           FROM spin_group_entries
           WHERE group_id IN (${placeholders})
           ORDER BY added_at ASC, slot_index ASC`
        )
        .all(...groupIds) as Array<{
        id: string;
        group_id: string;
        slot_index: number;
        application_id: string;
        customer_name: string;
        customer_phone: string;
        token_amount_tzs: number;
        added_by_user_id: string | null;
        added_by_name: string | null;
        added_at: string;
      }>;

      if (allEntries.length === 0) {
        // Keep the first open group, delete redundant empty ones
        for (let i = 1; i < openGroups.length; i += 1) {
          db.prepare(`DELETE FROM spin_groups WHERE id = ?`).run(openGroups[i].id);
          deletedEmptyGroups += 1;
        }
        mergedTiers.push(getSpinGroupTierCode(tier));
        touchedGroupIds.push(openGroups[0].id);
        continue;
      }

      // Pack ALL entries of this same tier together into the earliest open group(s), strictly max 5 per group.
      // This guarantees players waiting in separate chambers (even if sharing a phone number) unite so the wheel can spin!
      const buckets: Array<{
        group: Parameters<typeof mapSpinGroupRow>[0];
        entries: typeof allEntries;
      }> = openGroups.map((g) => ({
        group: g,
        entries: [],
      }));

      let bucketIdx = 0;
      for (const entry of allEntries) {
        while (bucketIdx < buckets.length && buckets[bucketIdx].entries.length >= SPIN_GROUP_SIZE) {
          bucketIdx += 1;
        }
        const targetBucket = buckets[Math.min(bucketIdx, buckets.length - 1)];
        if (entry.group_id !== targetBucket.group.id) {
          movedCount += 1;
        }
        targetBucket.entries.push(entry);
      }

      // Clear and re-insert entries cleanly inside transaction to avoid UNIQUE(group_id, slot_index) collisions
      db.prepare(`DELETE FROM spin_group_entries WHERE group_id IN (${placeholders})`).run(
        ...groupIds
      );

      const insEntry = db.prepare(
        `INSERT INTO spin_group_entries (
           id, group_id, slot_index, application_id, customer_name, customer_phone,
           token_amount_tzs, added_by_user_id, added_by_name, added_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const updApp = db.prepare(
        `UPDATE spin_applications
         SET group_id = ?, group_number = ?, group_label = ?
         WHERE id = ?`
      );
      const updPromo = db.prepare(
        `UPDATE promo_spin_tokens
         SET redeemed_group_label = ?
         WHERE redeemed_application_id = ?`
      );

      for (const bucket of buckets) {
        if (bucket.entries.length === 0) {
          db.prepare(`DELETE FROM spin_groups WHERE id = ?`).run(bucket.group.id);
          deletedEmptyGroups += 1;
          continue;
        }
        bucket.entries.forEach((entry, slotIndex) => {
          insEntry.run(
            entry.id,
            bucket.group.id,
            slotIndex,
            entry.application_id,
            entry.customer_name,
            entry.customer_phone,
            entry.token_amount_tzs,
            entry.added_by_user_id,
            entry.added_by_name,
            entry.added_at
          );
          updApp.run(
            bucket.group.id,
            bucket.group.group_number,
            bucket.group.group_label,
            entry.application_id
          );
          updPromo.run(bucket.group.group_label, entry.application_id);
        });
        if (bucket.entries.length >= SPIN_GROUP_SIZE) {
          db.prepare(`UPDATE spin_groups SET status = 'READY' WHERE id = ?`).run(
            bucket.group.id
          );
          readyGroupsCount += 1;
        }
        touchedGroupIds.push(bucket.group.id);
      }

      mergedTiers.push(getSpinGroupTierCode(tier));
    }

    const updatedGroups: SpinGroup[] = [];
    if (touchedGroupIds.length > 0) {
      const ph = touchedGroupIds.map(() => '?').join(',');
      const rows = db
        .prepare(`SELECT * FROM spin_groups WHERE id IN (${ph}) ORDER BY tier_sequence ASC, group_number ASC`)
        .all(...touchedGroupIds) as Array<Parameters<typeof mapSpinGroupRow>[0]>;
      updatedGroups.push(...hydrateSpinGroups(db, rows));
    }

    return {
      movedCount,
      deletedEmptyGroups,
      readyGroupsCount,
      mergedTiers,
      updatedGroups,
    };
  });
}

export function deleteSpinGroup(groupId: string): {
  deletedGroupLabel: string;
  deletedStatus: string;
  removedEntries: number;
} {
  completeDueSpinGroups();
  return withDbTransaction(() => {
    const db = ensureDb();
    const row = db
      .prepare(`SELECT * FROM spin_groups WHERE id = ?`)
      .get(groupId) as Parameters<typeof mapSpinGroupRow>[0] | undefined;
    if (!row) {
      throw new Error('Kundi halijapatikana.');
    }
    if (row.status === 'SPINNING') {
      throw new Error('Huwezi kufuta kundi linalozunguka. Subiri sekunde 40 zimalizike.');
    }
    const entriesRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM spin_group_entries WHERE group_id = ?`)
      .get(groupId) as { cnt?: number } | undefined;
    const entryCount = Number(entriesRow?.cnt || 0);

    if (row.status === 'READY' || (row.status === 'OPEN' && entryCount > 0)) {
      throw new Error(
        `Huwezi kufuta ${row.group_label} lenye wachezaji ${entryCount}/5 wanaosubiri. Chezesha au tumia kitufe cha Unganisha.`
      );
    }

    // Remove finished applications belonging strictly to this completed group
    if (row.status === 'COMPLETED') {
      db.prepare(`DELETE FROM spin_applications WHERE group_id = ?`).run(groupId);
    }
    db.prepare(`DELETE FROM spin_group_entries WHERE group_id = ?`).run(groupId);
    db.prepare(`DELETE FROM spin_groups WHERE id = ?`).run(groupId);

    return {
      deletedGroupLabel: row.group_label,
      deletedStatus: row.status,
      removedEntries: entryCount,
    };
  });
}

export function deleteCompletedSpinGroups(options?: { onlyPaid?: boolean }): {
  deletedGroups: number;
  deletedEntries: number;
} {
  completeDueSpinGroups();
  const onlyPaid = options?.onlyPaid !== false;
  return withDbTransaction(() => {
    const db = ensureDb();
    const rows = (
      onlyPaid
        ? db
            .prepare(`SELECT id FROM spin_groups WHERE status = 'COMPLETED' AND payout_paid = 1`)
            .all()
        : db.prepare(`SELECT id FROM spin_groups WHERE status = 'COMPLETED'`).all()
    ) as Array<{ id: string }>;

    if (rows.length === 0) {
      return { deletedGroups: 0, deletedEntries: 0 };
    }
    const ids = rows.map((r) => r.id);
    const ph = ids.map(() => '?').join(',');
    const countRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM spin_group_entries WHERE group_id IN (${ph})`)
      .get(...ids) as { cnt?: number } | undefined;
    const deletedEntries = Number(countRow?.cnt || 0);

    db.prepare(`DELETE FROM spin_applications WHERE group_id IN (${ph})`).run(...ids);
    db.prepare(`DELETE FROM spin_group_entries WHERE group_id IN (${ph})`).run(...ids);
    db.prepare(`DELETE FROM spin_groups WHERE id IN (${ph})`).run(...ids);

    return {
      deletedGroups: rows.length,
      deletedEntries,
    };
  });
}

export function deleteSpinGroupsBulk(
  groupIds: string[],
  allowUnpaidCompleted: boolean
): {
  deletedIds: string[];
  deletedLabels: string[];
  skippedCount: number;
} {
  const ids = cleanBulkIds(groupIds);
  if (ids.length === 0) return { deletedIds: [], deletedLabels: [], skippedCount: 0 };
  completeDueSpinGroups();
  return withDbTransaction(() => {
    const db = ensureDb();
    const deletedIds: string[] = [];
    const deletedLabels: string[] = [];
    let skippedCount = 0;
    for (const gid of ids) {
      const row = db
        .prepare(`SELECT * FROM spin_groups WHERE id = ?`)
        .get(gid) as Parameters<typeof mapSpinGroupRow>[0] | undefined;
      if (!row) continue;
      if (row.status === 'SPINNING' || row.status === 'READY') {
        skippedCount += 1;
        continue;
      }
      if (row.status === 'COMPLETED' && !row.payout_paid && !allowUnpaidCompleted) {
        skippedCount += 1;
        continue;
      }
      const entriesRow = db
        .prepare(`SELECT COUNT(*) AS cnt FROM spin_group_entries WHERE group_id = ?`)
        .get(gid) as { cnt?: number } | undefined;
      const entryCount = Number(entriesRow?.cnt || 0);
      if (row.status === 'OPEN' && entryCount > 0) {
        skippedCount += 1;
        continue;
      }
      if (row.status === 'COMPLETED') {
        db.prepare(`DELETE FROM spin_applications WHERE group_id = ?`).run(gid);
      }
      db.prepare(`DELETE FROM spin_group_entries WHERE group_id = ?`).run(gid);
      db.prepare(`DELETE FROM spin_groups WHERE id = ?`).run(gid);
      deletedIds.push(gid);
      deletedLabels.push(row.group_label);
    }
    return { deletedIds, deletedLabels, skippedCount };
  });
}

// ---------------------------------------------------------------------------
// Game #2: 20-Animal Prediction Wheel ("Spin ya Wanyama 20")
// ---------------------------------------------------------------------------

function mapAnimalBetRow(r: {
  id: string;
  round_id: string;
  bet_code: string;
  customer_name: string;
  customer_phone: string;
  animal_index: number;
  animal_code: string;
  animal_name: string;
  amount_tzs: number;
  status: string;
  payout_tzs: number;
  is_winner: number;
  payout_paid: number;
  payout_paid_at: string | null;
  payment_method: string | null;
  payment_ref: string | null;
  created_at: string;
  confirmed_at: string | null;
}): AnimalSpinBet {
  return {
    id: r.id,
    roundId: r.round_id,
    betCode: r.bet_code,
    customerName: r.customer_name,
    customerPhone: r.customer_phone,
    animalIndex: Number(r.animal_index),
    animalCode: r.animal_code,
    animalName: r.animal_name,
    amountTzs: Number(r.amount_tzs) as SpinTokenAmountTzs,
    status: r.status as AnimalBetStatus,
    payoutTzs: Number(r.payout_tzs || 0),
    isWinner: Number(r.is_winner || 0) === 1,
    payoutPaid: Number(r.payout_paid || 0) === 1,
    payoutPaidAt: r.payout_paid_at,
    paymentMethod: r.payment_method,
    paymentRef: r.payment_ref,
    createdAt: r.created_at,
    confirmedAt: r.confirmed_at,
  };
}

function mapAnimalRoundRow(
  r: {
    id: string;
    round_number: number;
    round_label: string;
    status: string;
    total_pool_tzs: number;
    commission_percent: number;
    commission_tzs: number;
    distributable_pool_tzs: number;
    winning_animal_index: number | null;
    winning_animal_code: string | null;
    winning_animal_name: string | null;
    spin_duration_ms: number;
    spin_started_at: string | null;
    spin_ends_at: string | null;
    created_at: string;
    completed_at: string | null;
  },
  bets: AnimalSpinBet[]
): AnimalSpinRound {
  return {
    id: r.id,
    roundNumber: Number(r.round_number),
    roundLabel: r.round_label,
    status: r.status as AnimalRoundStatus,
    totalPoolTzs: Number(r.total_pool_tzs || 0),
    commissionPercent: Number(r.commission_percent || 20),
    commissionTzs: Number(r.commission_tzs || 0),
    distributablePoolTzs: Number(r.distributable_pool_tzs || 0),
    winningAnimalIndex:
      r.winning_animal_index === null ? null : Number(r.winning_animal_index),
    winningAnimalCode: r.winning_animal_code,
    winningAnimalName: r.winning_animal_name,
    spinDurationMs: Number(r.spin_duration_ms || SPIN_DURATION_MS),
    spinStartedAt: r.spin_started_at,
    spinEndsAt: r.spin_ends_at,
    createdAt: r.created_at,
    completedAt: r.completed_at,
    bets,
  };
}

function hydrateAnimalRounds(
  db: DatabaseSync,
  roundRows: Array<Parameters<typeof mapAnimalRoundRow>[0]>,
  includePending = false
): AnimalSpinRound[] {
  if (roundRows.length === 0) return [];
  const ids = roundRows.map((r) => r.id);
  const ph = ids.map(() => '?').join(', ');
  const betRows = db
    .prepare(
      `SELECT * FROM animal_spin_bets
       WHERE round_id IN (${ph})
         ${includePending ? "AND status IN ('CONFIRMED', 'PENDING_PAYMENT')" : "AND status = 'CONFIRMED'"}
       ORDER BY created_at ASC`
    )
    .all(...ids) as Array<Parameters<typeof mapAnimalBetRow>[0]>;

  const betsByRound = new Map<string, AnimalSpinBet[]>();
  for (const br of betRows) {
    const list = betsByRound.get(br.round_id) || [];
    list.push(mapAnimalBetRow(br));
    betsByRound.set(br.round_id, list);
  }
  return roundRows.map((rr) => mapAnimalRoundRow(rr, betsByRound.get(rr.id) || []));
}

function getOrCreateOpenAnimalRoundTx(
  db: DatabaseSync,
  nowIso: string,
  createdByUserId: string | null = null
): Parameters<typeof mapAnimalRoundRow>[0] {
  const existing = db
    .prepare(
      `SELECT * FROM animal_spin_rounds WHERE status = 'OPEN' ORDER BY round_number ASC LIMIT 1`
    )
    .get() as Parameters<typeof mapAnimalRoundRow>[0] | undefined;
  if (existing) return existing;

  const settings = getSpinSettings();
  const maxRow = db
    .prepare(`SELECT COALESCE(MAX(round_number), 0) AS max_num FROM animal_spin_rounds`)
    .get() as { max_num?: number } | undefined;
  const nextNumber = Number(maxRow?.max_num || 0) + 1;
  const id = `anrnd-${crypto.randomUUID().slice(0, 12)}`;
  const roundLabel = `Wanyama #${nextNumber}`;

  db.prepare(
    `INSERT INTO animal_spin_rounds (
       id, round_number, round_label, status, total_pool_tzs,
       commission_percent, commission_tzs, distributable_pool_tzs,
       winning_animal_index, winning_animal_code, winning_animal_name,
       spin_duration_ms, spin_started_at, spin_ends_at,
       created_by_user_id, created_at, completed_at
     ) VALUES (?, ?, ?, 'OPEN', 0, ?, 0, 0, NULL, NULL, NULL, ?, NULL, NULL, ?, ?, NULL)`
  ).run(
    id,
    nextNumber,
    roundLabel,
    settings.animalCommissionPercent,
    SPIN_DURATION_MS,
    createdByUserId,
    nowIso
  );

  return db
    .prepare(`SELECT * FROM animal_spin_rounds WHERE id = ?`)
    .get(id) as Parameters<typeof mapAnimalRoundRow>[0];
}

function recomputeAnimalRoundTotalsTx(db: DatabaseSync, roundId: string) {
  const settings = getSpinSettings();
  const sumRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount_tzs), 0) AS total_pool
       FROM animal_spin_bets
       WHERE round_id = ? AND status = 'CONFIRMED'`
    )
    .get(roundId) as { total_pool?: number } | undefined;
  const totalPool = Number(sumRow?.total_pool || 0);
  const commissionPct = settings.animalCommissionPercent;
  const commissionTzs = Math.round(totalPool * (commissionPct / 100));
  const distributableTzs = totalPool - commissionTzs;

  db.prepare(
    `UPDATE animal_spin_rounds
     SET total_pool_tzs = ?,
         commission_percent = ?,
         commission_tzs = ?,
         distributable_pool_tzs = ?
     WHERE id = ?`
  ).run(totalPool, commissionPct, commissionTzs, distributableTzs, roundId);
}

export function completeDueAnimalRounds(): AnimalSpinRound[] {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  const dueRows = db
    .prepare(
      `SELECT id FROM animal_spin_rounds
       WHERE status = 'SPINNING' AND spin_ends_at IS NOT NULL AND spin_ends_at <= ?`
    )
    .all(nowIso) as Array<{ id: string }>;

  if (dueRows.length === 0) return [];

  return withDbTransaction(() => {
    const updatedIds: string[] = [];
    for (const row of dueRows) {
      const res = db
        .prepare(
          `UPDATE animal_spin_rounds
           SET status = 'COMPLETED',
               completed_at = COALESCE(spin_ends_at, ?)
           WHERE id = ? AND status = 'SPINNING' AND spin_ends_at <= ?`
        )
        .run(nowIso, row.id, nowIso);
      if (Number(res.changes || 0) > 0) {
        updatedIds.push(row.id);
      }
    }
    if (updatedIds.length === 0) return [];

    // Ensure next OPEN round exists cleanly so players can keep placing bets
    getOrCreateOpenAnimalRoundTx(db, nowIso, null);

    const ph = updatedIds.map(() => '?').join(', ');
    const rows = db
      .prepare(
        `SELECT * FROM animal_spin_rounds WHERE id IN (${ph}) ORDER BY round_number DESC`
      )
      .all(...updatedIds) as Array<Parameters<typeof mapAnimalRoundRow>[0]>;
    const hydrated = hydrateAnimalRounds(db, rows, false);

    for (const round of hydrated) {
      for (const bet of round.bets) {
        if (bet.isWinner) {
          recordPlayerWinLoyaltyTx(db, {
            customerName: bet.customerName,
            customerPhone: bet.customerPhone,
            groupNumber: null,
            tierTzs: bet.amountTzs,
            nowIso,
          });
        }
      }
    }
    return hydrated;
  });
}

export function createAnimalSpinBet(params: {
  customerName: string;
  customerPhone: string;
  animalIndex: number;
  amountTzs: SpinTokenAmountTzs;
  paymentMethod?: string;
}): AnimalSpinBet {
  if (!ALLOWED_SPIN_TOKENS.includes(params.amountTzs)) {
    throw new Error(
      'Kiasi cha bashiri lazima kiwe TZS 500, 1,000, 2,000, 5,000, 10,000 au 20,000.'
    );
  }
  const animal = SAFARI_ANIMALS[params.animalIndex];
  if (!animal) {
    throw new Error('Mnyama uliyemchagua hayupo kwenye orodha ya wanyama 20.');
  }
  const phoneNorm = normalizeTzPhoneTail(params.customerPhone);
  if (!phoneNorm) {
    throw new Error('Weka namba sahihi ya simu.');
  }

  return withDbTransaction(() => {
    const db = ensureDb();
    const nowIso = new Date().toISOString();
    const openRound = getOrCreateOpenAnimalRoundTx(db, nowIso, null);
    const id = `anbet-${crypto.randomUUID().slice(0, 12)}`;

    let betCode = '';
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const candidate = `WNY-${crypto.randomInt(1000, 9999)}`;
      const exists = db
        .prepare(`SELECT id FROM animal_spin_bets WHERE bet_code = ?`)
        .get(candidate) as { id?: string } | undefined;
      if (!exists?.id) {
        betCode = candidate;
        break;
      }
    }
    if (!betCode) {
      betCode = `WNY-${Date.now().toString().slice(-6)}`;
    }

    db.prepare(
      `INSERT INTO animal_spin_bets (
         id, round_id, bet_code, customer_name, customer_phone, customer_phone_norm,
         animal_index, animal_code, animal_name, amount_tzs, status,
         payout_tzs, is_winner, payout_paid, payout_paid_at,
         payment_method, payment_ref, processed_by_user_id, processed_by_name,
         created_at, confirmed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_PAYMENT', 0, 0, 0, NULL, ?, NULL, NULL, NULL, ?, NULL)`
    ).run(
      id,
      openRound.id,
      betCode,
      params.customerName.trim(),
      params.customerPhone.trim(),
      phoneNorm,
      animal.index,
      animal.code,
      animal.swName,
      params.amountTzs,
      params.paymentMethod || 'COUNTER',
      nowIso
    );

    const row = db
      .prepare(`SELECT * FROM animal_spin_bets WHERE id = ?`)
      .get(id) as Parameters<typeof mapAnimalBetRow>[0];
    return mapAnimalBetRow(row);
  });
}

function confirmAnimalBetToRoundTx(
  db: DatabaseSync,
  params: {
    betId: string;
    actorUserId: string;
    actorName: string;
    paymentMethod?: string;
    paymentRef?: string | null;
    nowIso: string;
  }
): { bet: AnimalSpinBet; round: AnimalSpinRound } {
  const betRow = db
    .prepare(`SELECT * FROM animal_spin_bets WHERE id = ?`)
    .get(params.betId) as Parameters<typeof mapAnimalBetRow>[0] | undefined;
  if (!betRow) {
    throw new Error('Tiketi ya mnyama haijapatikana.');
  }
  if (betRow.status !== 'PENDING_PAYMENT') {
    throw new Error('Tiketi hii tayari imeshathibitishwa au kukataliwa.');
  }

  let targetRound = db
    .prepare(`SELECT * FROM animal_spin_rounds WHERE id = ?`)
    .get(betRow.round_id) as Parameters<typeof mapAnimalRoundRow>[0] | undefined;

  if (!targetRound || targetRound.status !== 'OPEN') {
    targetRound = getOrCreateOpenAnimalRoundTx(db, params.nowIso, params.actorUserId);
  }

  db.prepare(
    `UPDATE animal_spin_bets
     SET round_id = ?,
         status = 'CONFIRMED',
         payment_method = COALESCE(?, payment_method),
         payment_ref = COALESCE(?, payment_ref),
         processed_by_user_id = ?,
         processed_by_name = ?,
         confirmed_at = ?
     WHERE id = ?`
  ).run(
    targetRound.id,
    params.paymentMethod ?? null,
    params.paymentRef ?? null,
    params.actorUserId,
    params.actorName,
    params.nowIso,
    betRow.id
  );

  recomputeAnimalRoundTotalsTx(db, targetRound.id);
  recordPlayerPlayLoyaltyTx(db, {
    customerName: betRow.customer_name,
    customerPhone: betRow.customer_phone,
    usedFreeToken: false,
    nowIso: params.nowIso,
  });

  const updatedBet = db
    .prepare(`SELECT * FROM animal_spin_bets WHERE id = ?`)
    .get(betRow.id) as Parameters<typeof mapAnimalBetRow>[0];
  const updatedRound = db
    .prepare(`SELECT * FROM animal_spin_rounds WHERE id = ?`)
    .get(targetRound.id) as Parameters<typeof mapAnimalRoundRow>[0];
  const [hydratedRound] = hydrateAnimalRounds(db, [updatedRound], false);

  return {
    bet: mapAnimalBetRow(updatedBet),
    round: hydratedRound,
  };
}

export function confirmAnimalSpinBet(params: {
  betId: string;
  actorUserId: string;
  actorName: string;
  paymentMethod?: string;
  paymentRef?: string | null;
}): { bet: AnimalSpinBet; round: AnimalSpinRound } {
  return withDbTransaction(() => {
    const db = ensureDb();
    return confirmAnimalBetToRoundTx(db, {
      ...params,
      nowIso: new Date().toISOString(),
    });
  });
}

export function createAndAddDirectAnimalBet(params: {
  customerName: string;
  customerPhone: string;
  animalIndex: number;
  amountTzs: SpinTokenAmountTzs;
  actorUserId: string;
  actorName: string;
}): { bet: AnimalSpinBet; round: AnimalSpinRound } {
  const created = createAnimalSpinBet({
    customerName: params.customerName,
    customerPhone: params.customerPhone,
    animalIndex: params.animalIndex,
    amountTzs: params.amountTzs,
    paymentMethod: 'COUNTER',
  });
  return confirmAnimalSpinBet({
    betId: created.id,
    actorUserId: params.actorUserId,
    actorName: params.actorName,
    paymentMethod: 'COUNTER',
  });
}

export function rejectAnimalSpinBet(params: {
  betId: string;
  actorUserId: string;
  actorName: string;
}): AnimalSpinBet {
  return withDbTransaction(() => {
    const db = ensureDb();
    const row = db
      .prepare(`SELECT * FROM animal_spin_bets WHERE id = ?`)
      .get(params.betId) as Parameters<typeof mapAnimalBetRow>[0] | undefined;
    if (!row) throw new Error('Tiketi ya mnyama haijapatikana.');
    if (row.status !== 'PENDING_PAYMENT') {
      throw new Error('Tiketi hii tayari imeshashughulikiwa.');
    }
    db.prepare(
      `UPDATE animal_spin_bets
       SET status = 'REJECTED',
           processed_by_user_id = ?,
           processed_by_name = ?,
           confirmed_at = ?
       WHERE id = ?`
    ).run(params.actorUserId, params.actorName, new Date().toISOString(), params.betId);

    const updated = db
      .prepare(`SELECT * FROM animal_spin_bets WHERE id = ?`)
      .get(params.betId) as Parameters<typeof mapAnimalBetRow>[0];
    return mapAnimalBetRow(updated);
  });
}

export function listAnimalBetsByPhone(customerPhone: string): AnimalSpinBet[] {
  completeDueAnimalRounds();
  const db = ensureDb();
  const tail = normalizeTzPhoneTail(customerPhone);
  if (!tail) return [];
  const rows = db
    .prepare(
      `SELECT * FROM animal_spin_bets
       WHERE customer_phone_norm = ?
       ORDER BY created_at DESC
       LIMIT 20`
    )
    .all(tail) as Array<Parameters<typeof mapAnimalBetRow>[0]>;
  return rows.map(mapAnimalBetRow);
}

export function startAnimalRoundSpin(params: { roundId: string }): AnimalSpinRound {
  completeDueAnimalRounds();
  return withDbTransaction(() => {
    const db = ensureDb();
    const settings = getSpinSettings();
    const roundRow = db
      .prepare(`SELECT * FROM animal_spin_rounds WHERE id = ?`)
      .get(params.roundId) as Parameters<typeof mapAnimalRoundRow>[0] | undefined;
    if (!roundRow) {
      throw new Error('Awamu ya Spin ya Wanyama haijapatikana.');
    }
    if (roundRow.status !== 'OPEN') {
      throw new Error('Awamu hii ya Wanyama tayari imeanza au imekamilika.');
    }

    const bets = db
      .prepare(
        `SELECT * FROM animal_spin_bets WHERE round_id = ? AND status = 'CONFIRMED' ORDER BY created_at ASC`
      )
      .all(params.roundId) as Array<Parameters<typeof mapAnimalBetRow>[0]>;

    if (bets.length === 0) {
      throw new Error('Lazima kuwepo walau mchezaji 1 aliyethibitishwa kabla ya kuanza Spin.');
    }

    const totalPoolTzs = bets.reduce((acc, b) => acc + Number(b.amount_tzs), 0);
    const commissionPct = settings.animalCommissionPercent;
    const commissionTzs = Math.round(totalPoolTzs * (commissionPct / 100));
    const distributablePoolTzs = totalPoolTzs - commissionTzs;

    const winningIndex = crypto.randomInt(0, SAFARI_ANIMALS.length);
    const winningAnimal = SAFARI_ANIMALS[winningIndex];

    const winningBets = bets.filter((b) => Number(b.animal_index) === winningIndex);
    const winningStakeTotal = winningBets.reduce((acc, b) => acc + Number(b.amount_tzs), 0);

    for (const b of bets) {
      if (Number(b.animal_index) === winningIndex && winningStakeTotal > 0) {
        const share = Math.floor(
          (Number(b.amount_tzs) / winningStakeTotal) * distributablePoolTzs
        );
        db.prepare(
          `UPDATE animal_spin_bets SET payout_tzs = ?, is_winner = 1 WHERE id = ?`
        ).run(share, b.id);
      } else {
        db.prepare(
          `UPDATE animal_spin_bets SET payout_tzs = 0, is_winner = 0 WHERE id = ?`
        ).run(b.id);
      }
    }

    const startedMs = Date.now();
    const spinStartedAt = new Date(startedMs).toISOString();
    const spinEndsAt = new Date(startedMs + SPIN_DURATION_MS).toISOString();

    db.prepare(
      `UPDATE animal_spin_rounds
       SET status = 'SPINNING',
           total_pool_tzs = ?,
           commission_percent = ?,
           commission_tzs = ?,
           distributable_pool_tzs = ?,
           winning_animal_index = ?,
           winning_animal_code = ?,
           winning_animal_name = ?,
           spin_duration_ms = ?,
           spin_started_at = ?,
           spin_ends_at = ?,
           completed_at = NULL
       WHERE id = ? AND status = 'OPEN'`
    ).run(
      totalPoolTzs,
      commissionPct,
      commissionTzs,
      distributablePoolTzs,
      winningAnimal.index,
      winningAnimal.code,
      winningAnimal.swName,
      SPIN_DURATION_MS,
      spinStartedAt,
      spinEndsAt,
      params.roundId
    );

    const updated = db
      .prepare(`SELECT * FROM animal_spin_rounds WHERE id = ?`)
      .get(params.roundId) as Parameters<typeof mapAnimalRoundRow>[0];
    const [hydrated] = hydrateAnimalRounds(db, [updated], false);
    return hydrated;
  });
}

export function markAnimalRoundPayoutsPaid(roundId: string): AnimalSpinRound {
  completeDueAnimalRounds();
  return withDbTransaction(() => {
    const db = ensureDb();
    const row = db
      .prepare(`SELECT * FROM animal_spin_rounds WHERE id = ?`)
      .get(roundId) as Parameters<typeof mapAnimalRoundRow>[0] | undefined;
    if (!row) throw new Error('Awamu ya Wanyama haijapatikana.');
    if (row.status !== 'COMPLETED') {
      throw new Error('Subiri mzunguko wa sekunde 40 ukamilike kwanza.');
    }
    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE animal_spin_bets
       SET payout_paid = 1, payout_paid_at = COALESCE(payout_paid_at, ?)
       WHERE round_id = ? AND status = 'CONFIRMED' AND is_winner = 1`
    ).run(nowIso, roundId);

    const updated = db
      .prepare(`SELECT * FROM animal_spin_rounds WHERE id = ?`)
      .get(roundId) as Parameters<typeof mapAnimalRoundRow>[0];
    const [hydrated] = hydrateAnimalRounds(db, [updated], false);
    return hydrated;
  });
}

// ---------------------------------------------------------------------------
// Automatic Lipa Namba SMS / Webhook Payment Capture
// ---------------------------------------------------------------------------

export function parseMobileMoneySms(rawText: string, hintProvider?: string): {
  provider: string;
  txRef: string;
  senderPhone: string;
  senderName: string;
  amountTzs: number;
  receivedLine: string;
  isDebit: boolean;
  explicitOrderCode: string;
} {
  const text = String(rawText || '').trim();
  const upper = text.toUpperCase();

  let provider = (hintProvider || '').trim().toUpperCase();
  if (!provider) {
    if (upper.includes('NMB') || upper.includes('30310076487')) {
      provider = 'NMB';
    } else if (
      upper.includes('CRDB') ||
      upper.includes('SIMBANKING') ||
      upper.includes('FAHARIHUDUMA') ||
      upper.includes('FAHARI HUDUMA') ||
      upper.includes('0152891261800')
    ) {
      provider = 'CRDB';
    } else if (upper.includes('EQUITY') || upper.includes('EAZZY') || upper.includes('3017111380158')) {
      provider = 'EQUITY';
    } else if (upper.includes('M-PESA') || upper.includes('MPESA') || upper.includes('VODACOM')) {
      provider = 'M-PESA';
    } else if (
      upper.includes('MIXX') ||
      upper.includes('TIGO') ||
      upper.includes('YAS')
    ) {
      provider = 'MIXX-YAS';
    } else if (upper.includes('AIRTEL')) {
      provider = 'AIRTEL-MONEY';
    } else if (upper.includes('HALOPESA') || upper.includes('HALOTEL')) {
      provider = 'HALOPESA';
    } else {
      provider = 'LIPA-NAMBA';
    }
  }

  // Default registered SIM line mapping
  let receivedLine = '';
  if (provider === 'NMB' || provider === 'CRDB' || provider === 'HALOPESA') {
    receivedLine = '0613601119';
  } else if (provider === 'EQUITY' || provider === 'M-PESA') {
    receivedLine = '0747401119';
  }

  // Detect outgoing debit / withdrawal alerts so we never falsely mark an order PAID
  const hasCreditCue =
    /\b(CREDITED|RECEIVED|DEPOSIT(?:ED)?|IMEPOKEA|UMEINGIZIWA|UMEPOKEA|MALIPO\s+YAMEPOKELEWA|CR\b)/i.test(
      text
    );
  const hasDebitCue =
    /\b(DEBIT(?:ED)?|WITHDRAWN|WITHDRAWAL|UMETOA|UMETUMA|UMETOLEWA|IMEKATWA|DR\b)/i.test(
      text
    );
  const isDebit = hasDebitCue && !hasCreditCue;

  // Extract amount after OR before currency prefix (Tsh 1,000.00 / TZS 500 / 25,000.00 TZS)
  let amountTzs = 0;
  const amountAfterRegex =
    /(?:TSH|TZS|SHS?)\.?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i;
  const amountBeforeRegex =
    /([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:TSH|TZS|SHS?)\b/i;
  const amountMatch = text.match(amountAfterRegex) || text.match(amountBeforeRegex);
  if (amountMatch && amountMatch[1]) {
    amountTzs = Math.round(Number(amountMatch[1].replace(/,/g, '')));
  }

  // Extract TZ sender mobile number (excluding merchant receiving SIMs when another exists)
  let senderPhone = '';
  const allPhoneMatches = Array.from(
    text.matchAll(/(?:\+?255|0)[\s-]?([67]\d{2})[\s-]?(\d{3})[\s-]?(\d{3})/g)
  );
  for (const m of allPhoneMatches) {
    const candidate = `0${m[1]}${m[2]}${m[3]}`;
    if (candidate !== '0613601119' && candidate !== '0747401119') {
      senderPhone = candidate;
      break;
    }
  }
  if (!senderPhone && allPhoneMatches.length > 0) {
    const first = allPhoneMatches[0];
    senderPhone = `0${first[1]}${first[2]}${first[3]}`;
  }

  // Extract optional sender name ("kutoka kwa JUMA MWINYI", "from JOHN DOE", "by JANE DOE")
  let senderName = '';
  const nameMatch = text.match(
    /(?:KUTOKA(?:\s+KWA)?|FROM|BY)\s+([A-Z][A-Z\s]{2,36}?)(?=\s+(?:SIMU|ON|REF|MUAMALA|KUMBUKUMBU|DATE|TAREHE|AT|VIA|0[67]|\+?255|[.,;\n]|$))/i
  );
  if (nameMatch && nameMatch[1]) {
    senderName = nameMatch[1].trim().replace(/\s+/g, ' ');
  }

  // Extract optional explicit customer order reference (#ord-xxxx or ord-xxxx)
  let explicitOrderCode = '';
  const ordMatch = upper.match(/\bORD-[A-Z0-9]{6,12}\b/);
  if (ordMatch && ordMatch[0]) {
    explicitOrderCode = ordMatch[0];
  } else {
    const hashRefMatch = upper.match(/(?:ORDER|ODA)\s*[:#-]?\s*([A-Z0-9]{6,12})\b/);
    if (hashRefMatch && hashRefMatch[1]) {
      explicitOrderCode = hashRefMatch[1];
    }
  }

  // Extract transaction ID / reference
  let txRef = '';
  const refRegex =
    /(?:TRANSACTION\s*ID|KUMBUKUMBU|MUAMALA|REF(?:ERENCE)?|RECEIPT|TXN\s*ID|TID)\s*[:#-]?\s*([A-Z0-9._-]{5,24})/i;
  const refMatch = text.match(refRegex);
  if (refMatch && refMatch[1]) {
    txRef = refMatch[1].replace(/[.,]+$/, '').toUpperCase();
  } else {
    const codeMatch = upper.match(/\b([A-Z]{2,4}[0-9]{5,14}[A-Z0-9]*)\b/);
    if (codeMatch && codeMatch[1]) {
      txRef = codeMatch[1];
    } else {
      txRef = `SMS-${crypto
        .createHash('sha256')
        .update(text)
        .digest('hex')
        .slice(0, 12)
        .toUpperCase()}`;
    }
  }

  return {
    provider,
    txRef,
    senderPhone,
    senderName,
    amountTzs,
    receivedLine,
    isDebit,
    explicitOrderCode,
  };
}

function mapSpinPaymentEventRow(r: {
  id: string;
  source: string;
  provider: string;
  tx_ref: string;
  sender_phone: string;
  amount_tzs: number;
  raw_text: string;
  matched_entity_type: string | null;
  matched_entity_id: string | null;
  status: string;
  created_at: string;
}): SpinPaymentEvent {
  return {
    id: r.id,
    source: r.source as SpinPaymentEvent['source'],
    provider: r.provider,
    txRef: r.tx_ref,
    senderPhone: r.sender_phone,
    amountTzs: Number(r.amount_tzs),
    rawText: r.raw_text,
    matchedEntityType: r.matched_entity_type as SpinPaymentEvent['matchedEntityType'],
    matchedEntityId: r.matched_entity_id,
    status: r.status as SpinPaymentEvent['status'],
    createdAt: r.created_at,
  };
}

export function processIncomingSpinPayment(params: {
  source: 'SMS_BRIDGE' | 'WEBHOOK' | 'MANUAL';
  provider: string;
  txRef: string;
  senderPhone: string;
  amountTzs: number;
  rawText: string;
}): {
  event: SpinPaymentEvent;
  duplicate: boolean;
  matchedSpinGroup?: SpinGroup;
  matchedSpinApplication?: SpinApplication;
  matchedAnimalRound?: AnimalSpinRound;
  matchedAnimalBet?: AnimalSpinBet;
} {
  return withDbTransaction(() => {
    const db = ensureDb();
    const providerClean = (params.provider || 'LIPA-NAMBA').trim().toUpperCase().slice(0, 32);
    const txRefClean = (params.txRef || '').trim().toUpperCase().slice(0, 64);
    const senderNorm = normalizeTzPhoneTail(params.senderPhone);
    const amount = Math.round(Number(params.amountTzs || 0));
    const nowIso = new Date().toISOString();

    if (!txRefClean) {
      throw new Error('Kumbukumbu ya malipo (txRef) haipo.');
    }

    const existing = db
      .prepare(`SELECT * FROM spin_payment_events WHERE provider = ? AND tx_ref = ?`)
      .get(providerClean, txRefClean) as Parameters<typeof mapSpinPaymentEventRow>[0] | undefined;

    if (existing) {
      return {
        event: mapSpinPaymentEventRow(existing),
        duplicate: true,
      };
    }

    const settings = getSpinSettings();
    let matchedType: SpinPaymentEvent['matchedEntityType'] = null;
    let matchedId: string | null = null;
    let status: SpinPaymentEvent['status'] = 'UNMATCHED';
    let matchedSpinGroup: SpinGroup | undefined;
    let matchedSpinApplication: SpinApplication | undefined;
    let matchedAnimalRound: AnimalSpinRound | undefined;
    let matchedAnimalBet: AnimalSpinBet | undefined;

    if (settings.autoApproveSmsPayments && senderNorm && amount > 0) {
      // 1. Check optional explicit request code in raw text first (SPN-1234 or WNY-1234)
      const explicitSpinCode = params.rawText.toUpperCase().match(/\bSPN-\d{4,6}\b/)?.[0];
      const explicitAnimalCode = params.rawText.toUpperCase().match(/\bWNY-\d{4,6}\b/)?.[0];

      let pendingSpinApp: Parameters<typeof mapSpinApplicationRow>[0] | undefined;
      if (explicitSpinCode) {
        pendingSpinApp = db
          .prepare(
            `SELECT * FROM spin_applications
             WHERE request_code = ? AND status = 'PENDING' AND token_amount_tzs = ?`
          )
          .get(explicitSpinCode, amount) as
          | Parameters<typeof mapSpinApplicationRow>[0]
          | undefined;
      }
      if (!pendingSpinApp) {
        const pendingApps = db
          .prepare(
            `SELECT * FROM spin_applications
             WHERE status = 'PENDING' AND token_amount_tzs = ?
             ORDER BY created_at ASC`
          )
          .all(amount) as Array<Parameters<typeof mapSpinApplicationRow>[0]>;
        pendingSpinApp = pendingApps.find(
          (a) => normalizeTzPhoneTail(a.customer_phone) === senderNorm
        );
      }

      if (pendingSpinApp) {
        const paymentMethod =
          params.source === 'WEBHOOK' ? 'PAYMENT_WEBHOOK' : 'LIPA_NAMBA_SMS';
        const res = insertPlayerIntoOpenGroupTx(db, {
          applicationId: pendingSpinApp.id,
          customerName: pendingSpinApp.customer_name,
          customerPhone: pendingSpinApp.customer_phone,
          tokenAmountTzs: Number(pendingSpinApp.token_amount_tzs) as SpinTokenAmountTzs,
          actorUserId: 'system-lipa-namba',
          actorName: `Auto Lipa Namba (${providerClean})`,
          nowIso,
          usedFreeToken: Number(pendingSpinApp.used_free_token || 0) === 1,
          paymentMethod,
          paymentRef: txRefClean,
        });
        const updatedApp = db
          .prepare(`SELECT * FROM spin_applications WHERE id = ?`)
          .get(pendingSpinApp.id) as Parameters<typeof mapSpinApplicationRow>[0];
        matchedSpinGroup = res.group;
        matchedSpinApplication = mapSpinApplicationRow(updatedApp);
        matchedType = 'SPIN_APPLICATION';
        matchedId = pendingSpinApp.id;
        status = 'MATCHED';
      } else {
        // 2. Try matching pending 20-Animal Spin bet
        let pendingBet: Parameters<typeof mapAnimalBetRow>[0] | undefined;
        if (explicitAnimalCode) {
          pendingBet = db
            .prepare(
              `SELECT * FROM animal_spin_bets
               WHERE bet_code = ? AND status = 'PENDING_PAYMENT' AND amount_tzs = ?`
            )
            .get(explicitAnimalCode, amount) as
            | Parameters<typeof mapAnimalBetRow>[0]
            | undefined;
        }
        if (!pendingBet) {
          pendingBet = db
            .prepare(
              `SELECT * FROM animal_spin_bets
               WHERE status = 'PENDING_PAYMENT' AND amount_tzs = ? AND customer_phone_norm = ?
               ORDER BY created_at ASC LIMIT 1`
            )
            .get(amount, senderNorm) as
            | Parameters<typeof mapAnimalBetRow>[0]
            | undefined;
        }

        if (pendingBet) {
          const paymentMethod =
            params.source === 'WEBHOOK' ? 'PAYMENT_WEBHOOK' : 'LIPA_NAMBA_SMS';
          const res = confirmAnimalBetToRoundTx(db, {
            betId: pendingBet.id,
            actorUserId: 'system-lipa-namba',
            actorName: `Auto Lipa Namba (${providerClean})`,
            paymentMethod,
            paymentRef: txRefClean,
            nowIso,
          });
          matchedAnimalBet = res.bet;
          matchedAnimalRound = res.round;
          matchedType = 'ANIMAL_BET';
          matchedId = pendingBet.id;
          status = 'MATCHED';
        }
      }
    }

    const eventId = `payevt-${crypto.randomUUID().slice(0, 12)}`;
    db.prepare(
      `INSERT INTO spin_payment_events (
         id, source, provider, tx_ref, sender_phone, sender_phone_norm,
         amount_tzs, raw_text, matched_entity_type, matched_entity_id, status, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      eventId,
      params.source,
      providerClean,
      txRefClean,
      params.senderPhone || senderNorm,
      senderNorm,
      amount,
      params.rawText.slice(0, 600),
      matchedType,
      matchedId,
      status,
      nowIso
    );

    const saved = db
      .prepare(`SELECT * FROM spin_payment_events WHERE id = ?`)
      .get(eventId) as Parameters<typeof mapSpinPaymentEventRow>[0];

    return {
      event: mapSpinPaymentEventRow(saved),
      duplicate: false,
      matchedSpinGroup,
      matchedSpinApplication,
      matchedAnimalRound,
      matchedAnimalBet,
    };
  });
}

// ---------------------------------------------------------------------------
// Facebook Page Post Logging
// ---------------------------------------------------------------------------

export function recordFacebookPostLog(params: {
  triggerType: FacebookPostLog['triggerType'];
  message: string;
  externalPostId?: string | null;
  status: FacebookPostLog['status'];
  errorMessage?: string | null;
}): FacebookPostLog {
  const db = ensureDb();
  const id = `fblog-${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO facebook_post_logs (
       id, trigger_type, message, external_post_id, status, error_message, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.triggerType,
    params.message.slice(0, 1200),
    params.externalPostId ?? null,
    params.status,
    params.errorMessage ? params.errorMessage.slice(0, 400) : null,
    nowIso
  );
  return {
    id,
    triggerType: params.triggerType,
    message: params.message,
    externalPostId: params.externalPostId ?? null,
    status: params.status,
    errorMessage: params.errorMessage ?? null,
    createdAt: nowIso,
  };
}

// ---------------------------------------------------------------------------
// Public & Admin Combined Spin Payloads
// ---------------------------------------------------------------------------

export function getPublicSpinState(): PublicSpinStatePayload {
  completeDueSpinGroups();
  completeDueAnimalRounds();
  const db = ensureDb();
  const settings = getSpinSettings();

  const activeRows = db
    .prepare(
      `SELECT * FROM spin_groups
       WHERE status IN ('OPEN', 'READY', 'SPINNING')
       ORDER BY
         CASE status WHEN 'SPINNING' THEN 0 WHEN 'READY' THEN 1 ELSE 2 END,
         group_number ASC`
    )
    .all() as Array<Parameters<typeof mapSpinGroupRow>[0]>;

  const recentRows = db
    .prepare(
      `SELECT * FROM spin_groups
       WHERE status = 'COMPLETED'
       ORDER BY completed_at DESC, group_number DESC
       LIMIT 15`
    )
    .all() as Array<Parameters<typeof mapSpinGroupRow>[0]>;

  // Animal spin: show SPINNING round if active, otherwise OPEN round (ensure OPEN exists)
  const spinningAnimalRow = db
    .prepare(
      `SELECT * FROM animal_spin_rounds WHERE status = 'SPINNING' ORDER BY round_number DESC LIMIT 1`
    )
    .get() as Parameters<typeof mapAnimalRoundRow>[0] | undefined;

  let activeAnimalRow = spinningAnimalRow;
  if (!activeAnimalRow) {
    const openRow = db
      .prepare(
        `SELECT * FROM animal_spin_rounds WHERE status = 'OPEN' ORDER BY round_number ASC LIMIT 1`
      )
      .get() as Parameters<typeof mapAnimalRoundRow>[0] | undefined;
    if (openRow) {
      activeAnimalRow = openRow;
    } else {
      activeAnimalRow = withDbTransaction(() =>
        getOrCreateOpenAnimalRoundTx(db, new Date().toISOString(), null)
      );
    }
  }

  const recentAnimalRows = db
    .prepare(
      `SELECT * FROM animal_spin_rounds
       WHERE status = 'COMPLETED'
       ORDER BY completed_at DESC, round_number DESC
       LIMIT 12`
    )
    .all() as Array<Parameters<typeof mapAnimalRoundRow>[0]>;

  return {
    serverTime: new Date().toISOString(),
    activeGroups: hydrateSpinGroups(db, activeRows),
    recentWinners: hydrateSpinGroups(db, recentRows),
    tokenTiers: [...ALLOWED_SPIN_TOKENS],
    groupSize: SPIN_GROUP_SIZE,
    commissionPercent: settings.commissionPercent,
    animalCommissionPercent: settings.animalCommissionPercent,
    loyaltyThresholdPlays: settings.loyaltyThresholdPlays,
    lipaNambaNumber: settings.lipaNambaNumber,
    lipaNambaName: settings.lipaNambaName,
    spinDurationMs: SPIN_DURATION_MS,
    activeAnimalRound: activeAnimalRow
      ? hydrateAnimalRounds(db, [activeAnimalRow], false)[0]
      : null,
    recentAnimalRounds: hydrateAnimalRounds(db, recentAnimalRows, false),
    promoAutoIssueEnabled: settings.promoAutoIssueEnabled,
    promoMinPurchaseTzs: settings.promoMinPurchaseTzs,
  };
}

export function getAdminSpinState(): AdminSpinStatePayload {
  const pub = getPublicSpinState();
  const db = ensureDb();
  const settings = getSpinSettings();

  const appRows = db
    .prepare(
      `SELECT * FROM spin_applications
       ORDER BY
         CASE status WHEN 'PENDING' THEN 0 ELSE 1 END,
         created_at DESC
       LIMIT 120`
    )
    .all() as Array<Parameters<typeof mapSpinApplicationRow>[0]>;

  const allGroupRows = db
    .prepare(
      `SELECT * FROM spin_groups
       ORDER BY
         CASE status WHEN 'SPINNING' THEN 0 WHEN 'READY' THEN 1 WHEN 'OPEN' THEN 2 ELSE 3 END,
         group_number DESC
       LIMIT 60`
    )
    .all() as Array<Parameters<typeof mapSpinGroupRow>[0]>;

  const pendingAnimalBetRows = db
    .prepare(
      `SELECT * FROM animal_spin_bets
       WHERE status = 'PENDING_PAYMENT'
       ORDER BY created_at ASC
       LIMIT 100`
    )
    .all() as Array<Parameters<typeof mapAnimalBetRow>[0]>;

  const recentAnimalAdminRows = db
    .prepare(
      `SELECT * FROM animal_spin_rounds
       ORDER BY
         CASE status WHEN 'SPINNING' THEN 0 WHEN 'OPEN' THEN 1 ELSE 2 END,
         round_number DESC
       LIMIT 25`
    )
    .all() as Array<Parameters<typeof mapAnimalRoundRow>[0]>;

  const paymentEventRows = db
    .prepare(`SELECT * FROM spin_payment_events ORDER BY created_at DESC LIMIT 60`)
    .all() as Array<Parameters<typeof mapSpinPaymentEventRow>[0]>;

  const fbLogRows = db
    .prepare(`SELECT * FROM facebook_post_logs ORDER BY created_at DESC LIMIT 30`)
    .all() as Array<{
    id: string;
    trigger_type: string;
    message: string;
    external_post_id: string | null;
    status: string;
    error_message: string | null;
    created_at: string;
  }>;

  const loyaltyRows = db
    .prepare(
      `SELECT * FROM spin_player_loyalty
       ORDER BY total_plays DESC, total_wins DESC
       LIMIT 40`
    )
    .all() as Array<{
    customer_phone_norm: string;
    customer_name: string;
    customer_phone: string;
    total_plays: number;
    total_wins: number;
    loyalty_points: number;
    free_tokens_available: number;
    last_won_group_number: number | null;
    last_won_tier_tzs: number | null;
    last_played_at: string | null;
  }>;

  const statsRow = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'OPEN' THEN 1 ELSE 0 END), 0) AS open_groups,
         COALESCE(SUM(CASE WHEN status = 'READY' THEN 1 ELSE 0 END), 0) AS ready_groups,
         COALESCE(SUM(CASE WHEN status = 'SPINNING' THEN 1 ELSE 0 END), 0) AS spinning_groups,
         COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END), 0) AS completed_games,
         COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN total_pool_tzs ELSE 0 END), 0) AS total_pool_tzs,
         COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN commission_tzs ELSE 0 END), 0) AS total_commission_tzs,
         COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN payout_tzs ELSE 0 END), 0) AS total_payout_tzs,
         COALESCE(SUM(CASE WHEN status = 'COMPLETED' AND payout_paid = 0 THEN 1 ELSE 0 END), 0) AS unpaid_payouts
       FROM spin_groups`
    )
    .get() as {
    open_groups?: number;
    ready_groups?: number;
    spinning_groups?: number;
    completed_games?: number;
    total_pool_tzs?: number;
    total_commission_tzs?: number;
    total_payout_tzs?: number;
    unpaid_payouts?: number;
  };

  const animalStatsRow = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END), 0) AS completed_rounds,
         COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN commission_tzs ELSE 0 END), 0) AS total_commission_tzs
       FROM animal_spin_rounds`
    )
    .get() as { completed_rounds?: number; total_commission_tzs?: number } | undefined;

  const pendingRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM spin_applications WHERE status = 'PENDING'`)
    .get() as { cnt?: number } | undefined;

  const promoRows = db
    .prepare(`SELECT * FROM promo_spin_tokens ORDER BY created_at DESC LIMIT 80`)
    .all() as unknown as PromoSpinTokenDbRow[];

  const promoStatsRow = db
    .prepare(
      `SELECT
         COUNT(*) AS issued_cnt,
         COALESCE(SUM(CASE WHEN status = 'REDEEMED' THEN 1 ELSE 0 END), 0) AS redeemed_cnt
       FROM promo_spin_tokens`
    )
    .get() as { issued_cnt?: number; redeemed_cnt?: number } | undefined;

  return {
    ...pub,
    applications: appRows.map(mapSpinApplicationRow),
    allGroups: hydrateSpinGroups(db, allGroupRows),
    pendingAnimalBets: pendingAnimalBetRows.map(mapAnimalBetRow),
    recentAnimalRoundsAdmin: hydrateAnimalRounds(db, recentAnimalAdminRows, false),
    settings,
    paymentEvents: paymentEventRows.map(mapSpinPaymentEventRow),
    facebookLogs: fbLogRows.map((r) => ({
      id: r.id,
      triggerType: r.trigger_type as FacebookPostLog['triggerType'],
      message: r.message,
      externalPostId: r.external_post_id,
      status: r.status as FacebookPostLog['status'],
      errorMessage: r.error_message,
      createdAt: r.created_at,
    })),
    loyaltyLeaderboard: loyaltyRows.map((r) => ({
      customerPhoneNorm: r.customer_phone_norm,
      customerName: r.customer_name,
      customerPhone: r.customer_phone,
      totalPlays: Number(r.total_plays || 0),
      totalWins: Number(r.total_wins || 0),
      loyaltyPoints: Number(r.loyalty_points || 0),
      freeTokensAvailable: Number(r.free_tokens_available || 0),
      threshold: settings.loyaltyThresholdPlays,
      lastWonGroupNumber:
        r.last_won_group_number === null ? null : Number(r.last_won_group_number),
      lastWonTierTzs: r.last_won_tier_tzs === null ? null : Number(r.last_won_tier_tzs),
      lastPlayedAt: r.last_played_at,
    })),
    promoSpinTokens: promoRows.map(mapPromoSpinTokenRow),
    stats: {
      pendingRequests: Number(pendingRow?.cnt || 0),
      openGroups: Number(statsRow?.open_groups || 0),
      readyToSpinGroups: Number(statsRow?.ready_groups || 0),
      spinningGroups: Number(statsRow?.spinning_groups || 0),
      completedGames: Number(statsRow?.completed_games || 0),
      totalPoolTzs: Number(statsRow?.total_pool_tzs || 0),
      totalCommissionTzs: Number(statsRow?.total_commission_tzs || 0),
      totalPayoutTzs: Number(statsRow?.total_payout_tzs || 0),
      unpaidPayoutCount: Number(statsRow?.unpaid_payouts || 0),
      animalCompletedRounds: Number(animalStatsRow?.completed_rounds || 0),
      animalCommissionTzs: Number(animalStatsRow?.total_commission_tzs || 0),
      pendingAnimalBetsCount: pendingAnimalBetRows.length,
      promoTokensIssuedCount: Number(promoStatsRow?.issued_cnt || 0),
      promoTokensRedeemedCount: Number(promoStatsRow?.redeemed_cnt || 0),
    },
  };
}

export interface CustomerOrderItem {
  productId: string;
  variantId?: string;
  modifierIds?: string[];
  businessId?: string;
  businessName?: string;
  branchId?: string;
  branchName?: string;
  productName: string;
  quantity: number;
  unitPriceTzs: number;
  totalPriceTzs: number;
  priceTier?: PriceTier;
}

export interface StoreOrderAllocation {
  branchId: string;
  branchName: string;
  businessId: string;
  businessName: string;
  itemsSubtotalTzs: number;
  deliveryFeeShareTzs: number;
  totalShareTzs: number;
  status: 'PENDING' | 'ACCEPTED' | 'PROCESSING' | 'PROCESSED' | 'CANCELLED';
  paymentSettled: boolean;
  settlementMethod:
    | 'ONLINE_AUTO_SPLIT'
    | 'COLLECTED_AT_STORE'
    | 'CLAIM_FROM_COLLECTOR'
    | null;
  claimStatus: 'NONE' | 'CLAIMABLE' | 'CLAIMED_PENDING' | 'SETTLED';
  claimChannel?: string | null;
  claimAccount?: string | null;
  claimNotes?: string | null;
  claimTxRef?: string | null;
  claimedByUserId?: string | null;
  claimedByUserName?: string | null;
  claimedAt?: string | null;
  settledByUserId?: string | null;
  settledByUserName?: string | null;
  settledAt?: string | null;
  stockDeducted?: boolean;
  posSaleId?: string | null;
  posReceiptNumber?: string | null;
}

export interface ScopedOutgoingClaim {
  branchId: string;
  branchName: string;
  totalShareTzs: number;
  claimStatus: StoreOrderAllocation['claimStatus'];
  claimChannel?: string | null;
  claimAccount?: string | null;
  claimNotes?: string | null;
  claimTxRef?: string | null;
  claimedByUserName?: string | null;
  claimedAt?: string | null;
  settledByUserName?: string | null;
  settledAt?: string | null;
}

export interface CustomerOrder {
  id: string;
  trackingCode: string;
  businessId?: string;
  branchId?: string;
  branchIds?: string[];
  businessIds?: string[];
  isMultiStore?: boolean;
  multiStoreCount?: number;
  storeAllocations?: StoreOrderAllocation[];
  customerName: string;
  customerPhone: string;
  fulfillmentType: 'DELIVERY' | 'PICKUP';
  deliveryAddress?: string;
  deliveryDistanceKm: number;
  isFreeDelivery: boolean;
  deliveryFeeTzs: number;
  items: CustomerOrderItem[];
  totalAmountTzs: number;
  status: 'PENDING' | 'ACCEPTED' | 'PROCESSING' | 'PROCESSED' | 'CANCELLED';
  paymentStatus: 'UNPAID' | 'PAID';
  paymentMethod: 'PAY_AT_STORE' | 'ONLINE';
  paymentProvider?: string | null;
  paymentRef?: string | null;
  paymentReceivedLine?: string | null;
  paidAmountTzs?: number;
  paidAt?: string | null;
  paymentSmsRaw?: string | null;
  acceptedAt?: string | null;
  expiresAt?: string | null;
  posSaleId?: string | null;
  posReceiptNumber?: string | null;
  collectedByBranchId?: string | null;
  collectedByBranchName?: string | null;
  collectedByUserId?: string | null;
  collectedByUserName?: string | null;
  collectedAmountTzs?: number;
  collectedAt?: string | null;
  scopedItemsTotalTzs?: number;
  scopedTotalTzs?: number;
  isScopedView?: boolean;
  outgoingSettlementClaims?: ScopedOutgoingClaim[];
  createdAt: string;
  updatedAt: string;
}

export interface OrderPaymentEvent {
  id: string;
  source: string;
  provider: string;
  txRef: string;
  senderPhone: string;
  senderName: string;
  receivedLine: string;
  amountTzs: number;
  rawText: string;
  matchedOrderId: string | null;
  status: 'MATCHED' | 'UNMATCHED' | 'IGNORED_DEBIT';
  createdAt: string;
}

function generateOrderTrackingCode(db: ReturnType<typeof ensureDb>): string {
  for (let i = 0; i < 10; i++) {
    const code = `AV-${crypto.randomInt(100000, 999999)}`;
    const exists = db
      .prepare(`SELECT 1 FROM biz_customer_orders WHERE tracking_code = ?`)
      .get(code);
    if (!exists) return code;
  }
  return `AV-${Date.now().toString().slice(-6)}`;
}

function synthesizeOrderAllocations(
  items: CustomerOrderItem[],
  fallbackBranchId: string,
  fallbackBusinessId: string,
  deliveryFeeTzs: number,
  orderStatus: CustomerOrder['status'],
  paymentStatus: CustomerOrder['paymentStatus'],
  posSaleId?: string | null,
  posReceiptNumber?: string | null
): StoreOrderAllocation[] {
  const bizState = getBusinessState();
  const branchById = new Map(bizState.branches.map((b) => [b.id, b]));
  const bizById = new Map(bizState.businesses.map((biz) => [biz.id, biz]));
  const productById = new Map(bizState.products.map((p) => [p.id, p]));

  const grouped = new Map<
    string,
    {
      branchId: string;
      branchName: string;
      businessId: string;
      businessName: string;
      itemsSubtotalTzs: number;
    }
  >();

  for (const it of items) {
    const prod = productById.get(it.productId);
    const bId =
      (it.branchId || '').trim() ||
      fallbackBranchId ||
      bizState.branches.find((b) => b.businessId === (it.businessId || prod?.businessId || fallbackBusinessId))?.id ||
      '';
    const br = branchById.get(bId);
    const bizId = (it.businessId || br?.businessId || prod?.businessId || fallbackBusinessId || '').trim();
    const biz = bizById.get(bizId);
    const key = bId || bizId || 'DEFAULT';
    const existing = grouped.get(key);
    const lineAmt = Math.round(Number(it.totalPriceTzs || 0));
    if (existing) {
      existing.itemsSubtotalTzs += lineAmt;
    } else {
      grouped.set(key, {
        branchId: bId,
        branchName: it.branchName || br?.name || biz?.name || 'Duka',
        businessId: bizId,
        businessName: it.businessName || biz?.name || '',
        itemsSubtotalTzs: lineAmt,
      });
    }
  }

  const list = Array.from(grouped.values());
  return list.map((g, idx) => {
    const deliv = idx === 0 ? Math.round(Number(deliveryFeeTzs || 0)) : 0;
    const settled = paymentStatus === 'PAID';
    return {
      branchId: g.branchId,
      branchName: g.branchName,
      businessId: g.businessId,
      businessName: g.businessName,
      itemsSubtotalTzs: g.itemsSubtotalTzs,
      deliveryFeeShareTzs: deliv,
      totalShareTzs: g.itemsSubtotalTzs + deliv,
      status: orderStatus,
      paymentSettled: settled,
      settlementMethod: settled ? 'ONLINE_AUTO_SPLIT' : null,
      claimStatus: settled ? 'SETTLED' : 'NONE',
      stockDeducted: orderStatus === 'PROCESSED',
      posSaleId: idx === 0 ? posSaleId || null : null,
      posReceiptNumber: idx === 0 ? posReceiptNumber || null : null,
    };
  });
}

function mapCustomerOrderRow(r: any): CustomerOrder {
  let items: CustomerOrderItem[] = [];
  try {
    items = JSON.parse(r.items_json);
  } catch {
    items = [];
  }
  let branchIds: string[] = [];
  try {
    if (r.branch_ids_json) {
      const parsed = JSON.parse(r.branch_ids_json);
      if (Array.isArray(parsed)) branchIds = parsed.filter((x) => typeof x === 'string' && x.trim().length > 0);
    }
  } catch {
    branchIds = [];
  }
  if (branchIds.length === 0) {
    const fromItems = Array.from(
      new Set(items.map((it) => String(it.branchId || '').trim()).filter(Boolean))
    );
    if (fromItems.length > 0) branchIds = fromItems;
    else if (r.branch_id) branchIds = [String(r.branch_id)];
  }

  let storeAllocations: StoreOrderAllocation[] = [];
  try {
    if (r.allocations_json) {
      const parsed = JSON.parse(r.allocations_json);
      if (Array.isArray(parsed)) storeAllocations = parsed;
    }
  } catch {
    storeAllocations = [];
  }

  const orderStatus = r.status as CustomerOrder['status'];
  const paymentStatus: CustomerOrder['paymentStatus'] =
    r.payment_status === 'PAID' ? 'PAID' : 'UNPAID';

  if (storeAllocations.length === 0 && items.length > 0) {
    storeAllocations = synthesizeOrderAllocations(
      items,
      String(r.branch_id || ''),
      String(r.business_id || ''),
      Number(r.delivery_fee_tzs || 0),
      orderStatus,
      paymentStatus,
      r.pos_sale_id || null,
      r.pos_receipt_number || null
    );
  }

  const businessIds = Array.from(
    new Set(
      storeAllocations
        .map((a) => String(a.businessId || '').trim())
        .concat(r.business_id ? [String(r.business_id)] : [])
        .filter(Boolean)
    )
  );
  const isMultiStore = r.is_multi_store === 1 || branchIds.length > 1 || storeAllocations.length > 1;
  const fallbackCode = `AV-${String(r.id || '').replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase()}`;

  return {
    id: r.id,
    trackingCode: r.tracking_code || fallbackCode,
    businessId: r.business_id,
    branchId: r.branch_id,
    branchIds,
    businessIds,
    isMultiStore,
    multiStoreCount: Math.max(branchIds.length, storeAllocations.length, 1),
    storeAllocations,
    customerName: r.customer_name,
    customerPhone: r.customer_phone,
    fulfillmentType: r.fulfillment_type as CustomerOrder['fulfillmentType'],
    deliveryAddress: r.delivery_address,
    deliveryDistanceKm: Number(r.delivery_distance_km || 0),
    isFreeDelivery: r.is_free_delivery === 1,
    deliveryFeeTzs: Number(r.delivery_fee_tzs || 0),
    items,
    totalAmountTzs: Number(r.total_amount_tzs || 0),
    status: orderStatus,
    paymentStatus,
    paymentMethod: r.payment_method === 'PAY_AT_STORE' ? 'PAY_AT_STORE' : 'ONLINE',
    paymentProvider: r.payment_provider || null,
    paymentRef: r.payment_ref || null,
    paymentReceivedLine: r.payment_received_line || null,
    paidAmountTzs: Number(r.paid_amount_tzs || 0),
    paidAt: r.paid_at || null,
    paymentSmsRaw: r.payment_sms_raw || null,
    acceptedAt: r.accepted_at || null,
    expiresAt: r.expires_at || null,
    posSaleId: r.pos_sale_id || null,
    posReceiptNumber: r.pos_receipt_number || null,
    collectedByBranchId: r.collected_by_branch_id || null,
    collectedByBranchName: r.collected_by_branch_name || null,
    collectedByUserId: r.collected_by_user_id || null,
    collectedByUserName: r.collected_by_user_name || null,
    collectedAmountTzs: Number(r.collected_amount_tzs || 0),
    collectedAt: r.collected_at || null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapOrderPaymentEventRow(r: any): OrderPaymentEvent {
  return {
    id: r.id,
    source: r.source,
    provider: r.provider,
    txRef: r.tx_ref,
    senderPhone: r.sender_phone || '',
    senderName: r.sender_name || '',
    receivedLine: r.received_line || '',
    amountTzs: Number(r.amount_tzs || 0),
    rawText: r.raw_text || '',
    matchedOrderId: r.matched_order_id || null,
    status: (r.status || 'UNMATCHED') as OrderPaymentEvent['status'],
    createdAt: r.created_at,
  };
}

export function createCustomerOrder(params: {
  businessId?: string;
  branchId?: string;
  customerName: string;
  customerPhone: string;
  fulfillmentType: 'DELIVERY' | 'PICKUP';
  paymentMethod?: 'PAY_AT_STORE' | 'ONLINE';
  deliveryAddress?: string;
  deliveryDistanceKm?: number;
  items: CustomerOrderItem[];
}): CustomerOrder {
  return withDbTransaction(() => {
    const db = ensureDb();
    const bizState = getBusinessState();
    const branchById = new Map(bizState.branches.map((b) => [b.id, b]));
    const bizById = new Map(bizState.businesses.map((biz) => [biz.id, biz]));
    const productById = new Map(bizState.products.map((p) => [p.id, p]));

    const normalizedItems: CustomerOrderItem[] = params.items.map((rawIt) => {
      const prod = productById.get(rawIt.productId);
      const requestedBranchId = String(rawIt.branchId || params.branchId || '').trim();
      const matchedBranch = branchById.get(requestedBranchId);

      const resolvedBizId =
        prod?.businessId ||
        matchedBranch?.businessId ||
        String(rawIt.businessId || params.businessId || '').trim();
      const resolvedBranch =
        (matchedBranch && (!prod || matchedBranch.businessId === prod.businessId)
          ? matchedBranch
          : bizState.branches.find((b) => b.businessId === resolvedBizId)) ||
        matchedBranch ||
        bizState.branches[0];
      const resolvedBiz = bizById.get(resolvedBizId || resolvedBranch?.businessId || '');

      const qty = Math.max(
        0.01,
        Number((Number.isFinite(rawIt.quantity) && rawIt.quantity > 0 ? rawIt.quantity : 1).toFixed(4))
      );

      let unitPriceTzs = Math.max(0, Number(rawIt.unitPriceTzs || 0));
      let displayName = String(rawIt.productName || '').trim();
      let appliedTier: PriceTier = rawIt.priceTier === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL';
      if (prod) {
        const variant = rawIt.variantId
          ? prod.variants.find((v) => v.id === rawIt.variantId)
          : undefined;
        const pricing = resolveEffectiveProductPrices(prod, resolvedBranch?.id, variant, {
          requestedTier: rawIt.priceTier === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL',
          quantity: qty,
        });
        appliedTier = pricing.appliedTier;
        const modIds = Array.isArray(rawIt.modifierIds) ? rawIt.modifierIds : [];
        const matchedMods = prod.modifiers.filter((m) => modIds.includes(m.id));
        const modDelta = matchedMods.reduce((s, m) => s + Number(m.priceDeltaTzs || 0), 0);
        unitPriceTzs = Math.max(0, pricing.unitPriceTzs + modDelta);
        if (!displayName) {
          displayName = variant ? `${prod.name} (${variant.name})` : prod.name;
        }
      }

      return {
        productId: rawIt.productId,
        ...(rawIt.variantId ? { variantId: rawIt.variantId } : {}),
        ...(Array.isArray(rawIt.modifierIds) && rawIt.modifierIds.length > 0
          ? { modifierIds: rawIt.modifierIds }
          : {}),
        businessId: resolvedBiz?.id || resolvedBizId,
        businessName: resolvedBiz?.name || rawIt.businessName || '',
        branchId: resolvedBranch?.id || requestedBranchId,
        branchName: resolvedBranch?.name || rawIt.branchName || '',
        productName: displayName || 'Bidhaa',
        quantity: qty,
        unitPriceTzs,
        totalPriceTzs: Math.round(qty * unitPriceTzs),
        priceTier: appliedTier,
      };
    });

    const id = `ord-${crypto.randomUUID().slice(0, 10)}`;
    const trackingCode = generateOrderTrackingCode(db);
    const nowIso = new Date().toISOString();
    const distance = Number(params.deliveryDistanceKm || 0);
    const isDelivery = params.fulfillmentType === 'DELIVERY';
    const isFree = isDelivery && distance <= 3.0;
    const deliveryFee = isDelivery && !isFree ? 3000 : 0;
    const itemsTotal = normalizedItems.reduce((sum, it) => sum + Number(it.totalPriceTzs || 0), 0);
    const totalAmount = itemsTotal + deliveryFee;
    const paymentMethod: 'PAY_AT_STORE' | 'ONLINE' =
      params.paymentMethod === 'PAY_AT_STORE' ? 'PAY_AT_STORE' : 'ONLINE';

    const storeAllocations = synthesizeOrderAllocations(
      normalizedItems,
      params.branchId || normalizedItems[0]?.branchId || '',
      params.businessId || normalizedItems[0]?.businessId || '',
      deliveryFee,
      'PENDING',
      'UNPAID'
    );
    const branchIds = Array.from(
      new Set(
        storeAllocations
          .map((a) => a.branchId)
          .concat(params.branchId ? [params.branchId] : [])
          .filter(Boolean)
      )
    );
    const businessIds = Array.from(
      new Set(
        storeAllocations
          .map((a) => a.businessId)
          .concat(params.businessId ? [params.businessId] : [])
          .filter(Boolean)
      )
    );
    const primaryBranchId = branchIds[0] || params.branchId || '';
    const primaryBusinessId = businessIds[0] || params.businessId || '';
    const isMultiStore = branchIds.length > 1 || storeAllocations.length > 1;

    const record: CustomerOrder = {
      id,
      trackingCode,
      businessId: primaryBusinessId,
      branchId: primaryBranchId,
      branchIds,
      businessIds,
      isMultiStore,
      multiStoreCount: Math.max(branchIds.length, storeAllocations.length, 1),
      storeAllocations,
      customerName: params.customerName.trim(),
      customerPhone: params.customerPhone.trim(),
      fulfillmentType: params.fulfillmentType,
      deliveryAddress: (params.deliveryAddress || '').trim(),
      deliveryDistanceKm: distance,
      isFreeDelivery: isFree,
      deliveryFeeTzs: deliveryFee,
      items: normalizedItems,
      totalAmountTzs: totalAmount,
      status: 'PENDING',
      paymentStatus: 'UNPAID',
      paymentMethod,
      paymentProvider: null,
      paymentRef: null,
      paymentReceivedLine: null,
      paidAmountTzs: 0,
      paidAt: null,
      paymentSmsRaw: null,
      acceptedAt: null,
      expiresAt: null,
      collectedByBranchId: null,
      collectedByBranchName: null,
      collectedByUserId: null,
      collectedByUserName: null,
      collectedAmountTzs: 0,
      collectedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    (db.prepare(`
      INSERT INTO biz_customer_orders (
        id, tracking_code, business_id, branch_id, branch_ids_json, allocations_json, is_multi_store,
        customer_name, customer_phone, fulfillment_type, delivery_address, delivery_distance_km,
        is_free_delivery, delivery_fee_tzs, items_json, total_amount_tzs,
        status, payment_status, payment_method, created_at, updated_at, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 'UNPAID', ?, ?, ?, ?)
    `) as any).run(
      record.id,
      record.trackingCode,
      record.businessId,
      record.branchId,
      JSON.stringify(branchIds),
      JSON.stringify(storeAllocations),
      isMultiStore ? 1 : 0,
      record.customerName,
      record.customerPhone,
      record.fulfillmentType,
      record.deliveryAddress,
      record.deliveryDistanceKm,
      record.isFreeDelivery ? 1 : 0,
      record.deliveryFeeTzs,
      JSON.stringify(record.items),
      record.totalAmountTzs,
      record.paymentMethod,
      record.createdAt,
      record.updatedAt,
      JSON.stringify(record)
    );

    const insOrderBranch = db.prepare(
      `INSERT OR IGNORE INTO biz_customer_order_branches (order_id, branch_id, business_id) VALUES (?, ?, ?)`
    );
    for (const alloc of storeAllocations) {
      if (alloc.branchId) {
        insOrderBranch.run(record.id, alloc.branchId, alloc.businessId || '');
      }
    }
    if (storeAllocations.length === 0 && primaryBranchId) {
      insOrderBranch.run(record.id, primaryBranchId, primaryBusinessId);
    }

    return record;
  });
}

export function purgeExpiredAcceptedCustomerOrders(): { deletedCount: number; deletedIds: string[] } {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  const expiredRows = db
    .prepare(
      `SELECT id FROM biz_customer_orders
       WHERE expires_at IS NOT NULL
         AND expires_at <= ?
         AND (
           (status = 'ACCEPTED' AND payment_status != 'PAID')
           OR status = 'PROCESSED'
         )`
    )
    .all(nowIso) as Array<{ id: string }>;

  if (expiredRows.length === 0) {
    return { deletedCount: 0, deletedIds: [] };
  }

  const deletedIds = expiredRows.map((r) => r.id);
  const ph = deletedIds.map(() => '?').join(',');
  (db.prepare(`DELETE FROM biz_customer_order_branches WHERE order_id IN (${ph})`).run as any)(...deletedIds);
  (db.prepare(`DELETE FROM biz_customer_orders WHERE id IN (${ph})`).run as any)(...deletedIds);
  return { deletedCount: deletedIds.length, deletedIds };
}

export function trackCustomerOrderByCode(rawCode: string): {
  trackingCode: string;
  orderRef: string;
  customerFirstName: string;
  maskedPhone: string;
  fulfillmentType: 'DELIVERY' | 'PICKUP';
  isFreeDelivery: boolean;
  deliveryFeeTzs: number;
  items: CustomerOrderItem[];
  totalAmountTzs: number;
  isMultiStore: boolean;
  multiStoreCount: number;
  status: CustomerOrder['status'];
  paymentStatus: CustomerOrder['paymentStatus'];
  paymentMethod: CustomerOrder['paymentMethod'];
  acceptedAt: string | null;
  expiresAt: string | null;
  remainingHours: number | null;
  isActive: boolean;
  createdAt: string;
} | null {
  purgeExpiredAcceptedCustomerOrders();
  const db = ensureDb();
  const cleaned = rawCode.trim().toUpperCase().replace(/^#+/, '');
  if (!cleaned || cleaned.length < 4) return null;

  const row = db
    .prepare(
      `SELECT * FROM biz_customer_orders
       WHERE UPPER(COALESCE(tracking_code, '')) = ?
          OR UPPER(id) = ?
          OR UPPER(SUBSTR(id, -6)) = ?
       LIMIT 1`
    )
    .get(cleaned, cleaned, cleaned) as any;

  if (!row) return null;
  const order = mapCustomerOrderRow(row);
  const firstName = (order.customerName || 'Mteja').trim().split(/\s+/)[0];
  const digits = (order.customerPhone || '').replace(/\D+/g, '');
  const maskedPhone =
    digits.length >= 6
      ? `${digits.slice(0, 3)}***${digits.slice(-3)}`
      : '***';

  let remainingHours: number | null = null;
  if (
    order.expiresAt &&
    ((order.status === 'ACCEPTED' && order.paymentStatus !== 'PAID') ||
      order.status === 'PROCESSED')
  ) {
    const diffMs = new Date(order.expiresAt).getTime() - Date.now();
    remainingHours = Math.max(0, Math.ceil(diffMs / (60 * 60 * 1000)));
  }

  return {
    trackingCode: order.trackingCode,
    orderRef: order.id.slice(-6).toUpperCase(),
    customerFirstName: firstName,
    maskedPhone,
    fulfillmentType: order.fulfillmentType,
    isFreeDelivery: order.isFreeDelivery,
    deliveryFeeTzs: order.deliveryFeeTzs,
    items: order.items,
    totalAmountTzs: order.totalAmountTzs,
    isMultiStore: Boolean(order.isMultiStore),
    multiStoreCount: order.multiStoreCount || 1,
    status: order.status,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    acceptedAt: order.acceptedAt || null,
    expiresAt: order.expiresAt || null,
    remainingHours,
    isActive: order.status !== 'CANCELLED',
    createdAt: order.createdAt,
  };
}

export function getCustomerOrderById(orderId: string): CustomerOrder | null {
  const db = ensureDb();
  const row = db
    .prepare(`SELECT * FROM biz_customer_orders WHERE id = ?`)
    .get(orderId) as any;
  return row ? mapCustomerOrderRow(row) : null;
}

export function listCustomerOrders(branchIds?: string[] | null): CustomerOrder[] {
  purgeExpiredAcceptedCustomerOrders();
  const db = ensureDb();
  let rows: any[];

  if (Array.isArray(branchIds)) {
    if (branchIds.length === 0) {
      return [];
    }
    const ph = branchIds.map(() => '?').join(',');
    const stmt = db.prepare(`
      SELECT DISTINCT o.*
      FROM biz_customer_orders o
      LEFT JOIN biz_customer_order_branches ob ON ob.order_id = o.id
      WHERE ob.branch_id IN (${ph}) OR o.branch_id IN (${ph})
      ORDER BY o.created_at DESC
    `);
    rows = (stmt.all as any)(...branchIds, ...branchIds) as any[];
  } else {
    rows = db.prepare(`SELECT * FROM biz_customer_orders ORDER BY created_at DESC`).all() as any[];
  }

  return rows.map(mapCustomerOrderRow);
}

export function projectCustomerOrderForActor(
  order: CustomerOrder,
  allowedBranchIds: string[] | null
): CustomerOrder {
  if (allowedBranchIds === null) {
    return {
      ...order,
      isScopedView: false,
      scopedItemsTotalTzs: order.items.reduce((s, it) => s + Number(it.totalPriceTzs || 0), 0),
      scopedTotalTzs: order.totalAmountTzs,
    };
  }
  const allowedSet = new Set(allowedBranchIds);
  const allAllocations = order.storeAllocations || [];
  const visibleItems = order.items.filter((it) => {
    const itemBranch = (it.branchId || order.branchId || '').trim();
    return itemBranch ? allowedSet.has(itemBranch) : false;
  });
  const visibleAllocations = allAllocations.filter((a) => allowedSet.has(a.branchId));
  const scopedItemsTotalTzs = visibleItems.reduce(
    (s, it) => s + Math.round(Number(it.totalPriceTzs || 0)),
    0
  );
  const scopedTotalTzs =
    visibleAllocations.length > 0
      ? visibleAllocations.reduce((s, a) => s + Math.round(Number(a.totalShareTzs || 0)), 0)
      : scopedItemsTotalTzs;

  const isCollectorBranch = Boolean(
    order.collectedByBranchId && allowedSet.has(order.collectedByBranchId)
  );
  const outgoingSettlementClaims: ScopedOutgoingClaim[] | undefined = isCollectorBranch
    ? allAllocations
        .filter((a) => !allowedSet.has(a.branchId))
        .map((a) => ({
          branchId: a.branchId,
          branchName: a.branchName,
          totalShareTzs: a.totalShareTzs,
          claimStatus: a.claimStatus,
          claimChannel: a.claimChannel || null,
          claimAccount: a.claimAccount || null,
          claimNotes: a.claimNotes || null,
          claimTxRef: a.claimTxRef || null,
          claimedByUserName: a.claimedByUserName || null,
          claimedAt: a.claimedAt || null,
          settledByUserName: a.settledByUserName || null,
          settledAt: a.settledAt || null,
        }))
    : undefined;

  return {
    ...order,
    items: visibleItems,
    storeAllocations: visibleAllocations,
    isScopedView: true,
    scopedItemsTotalTzs,
    scopedTotalTzs,
    outgoingSettlementClaims,
  };
}

export function listOrderPaymentEvents(limit = 40): OrderPaymentEvent[] {
  const db = ensureDb();
  const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
  const rows = db
    .prepare(`SELECT * FROM order_payment_events ORDER BY created_at DESC LIMIT ?`)
    .all(safeLimit) as any[];
  return rows.map(mapOrderPaymentEventRow);
}

export function matchIncomingPaymentToCustomerOrder(params: {
  source: 'SMS_BRIDGE' | 'WEBHOOK' | 'MANUAL';
  provider: string;
  txRef: string;
  senderPhone?: string;
  senderName?: string;
  receivedLine?: string;
  amountTzs: number;
  rawText: string;
  isDebit?: boolean;
  explicitOrderCode?: string;
}): {
  event: OrderPaymentEvent;
  duplicate: boolean;
  matchedOrder?: CustomerOrder;
  reason?: string;
} {
  return withDbTransaction(() => {
    const db = ensureDb();
    const providerClean = (params.provider || 'LIPA-NAMBA').trim().toUpperCase().slice(0, 32);
    const txRefClean = (params.txRef || '').trim().toUpperCase().slice(0, 64);
    const amount = Math.round(Number(params.amountTzs || 0));
    const receivedLine = (params.receivedLine || '').trim();
    const senderPhone = (params.senderPhone || '').trim();
    const senderName = (params.senderName || '').trim();
    const rawText = String(params.rawText || '').trim();
    const nowIso = new Date().toISOString();

    if (!txRefClean) {
      throw new Error('Kumbukumbu ya malipo (txRef) haipo.');
    }

    const existing = db
      .prepare(`SELECT * FROM order_payment_events WHERE provider = ? AND tx_ref = ?`)
      .get(providerClean, txRefClean) as any;
    if (existing) {
      return {
        event: mapOrderPaymentEventRow(existing),
        duplicate: true,
        reason: 'Muamala huu ulishanakiliwa awali.',
      };
    }

    let status: OrderPaymentEvent['status'] = params.isDebit ? 'IGNORED_DEBIT' : 'UNMATCHED';
    let matchedOrder: CustomerOrder | undefined;
    let reason = params.isDebit
      ? 'SMS ya kutoa/kutuma pesa (debit) imepuuzwa ili kuepuka makosa.'
      : '';

    if (!params.isDebit && amount > 0) {
      const openOrders = db
        .prepare(
          `SELECT * FROM biz_customer_orders
           WHERE payment_status = 'UNPAID'
             AND status IN ('PENDING', 'ACCEPTED', 'PROCESSING')
           ORDER BY created_at DESC`
        )
        .all() as any[];

      const upperRaw = rawText.toUpperCase();
      const senderTail = normalizeTzPhoneTail(senderPhone);
      const explicitUpper = (params.explicitOrderCode || '').trim().toUpperCase();

      // Priority 1: Explicit order ID / suffix in SMS narration
      let candidate = openOrders.find((o) => {
        const orderIdUpper = String(o.id || '').toUpperCase();
        const suffixUpper = orderIdUpper.slice(-6);
        const codeMatches =
          (explicitUpper && (orderIdUpper === explicitUpper || suffixUpper === explicitUpper)) ||
          (orderIdUpper.length > 4 && upperRaw.includes(orderIdUpper)) ||
          (suffixUpper.length === 6 && upperRaw.includes(`#${suffixUpper}`));
        return codeMatches && Math.round(Number(o.total_amount_tzs || 0)) === amount;
      });

      // Priority 2: Sender phone matches customer_phone + exact amount match
      if (!candidate && senderTail) {
        candidate = openOrders.find(
          (o) =>
            normalizeTzPhoneTail(o.customer_phone) === senderTail &&
            Math.round(Number(o.total_amount_tzs || 0)) === amount
        );
      }

      // Priority 3: Exact amount match + customer name word present in SMS
      if (!candidate) {
        const exactAmountOrders = openOrders.filter(
          (o) => Math.round(Number(o.total_amount_tzs || 0)) === amount
        );
        if (exactAmountOrders.length > 0) {
          const nameMatched = exactAmountOrders.filter((o) => {
            const words = String(o.customer_name || '')
              .toUpperCase()
              .split(/\s+/)
              .filter((w) => w.length >= 3);
            return words.some((w) => upperRaw.includes(w));
          });
          if (nameMatched.length === 1) {
            candidate = nameMatched[0];
          } else if (exactAmountOrders.length === 1) {
            candidate = exactAmountOrders[0];
          } else {
            reason = `Zimepatikana oda ${exactAmountOrders.length} zenye kiasi sawa (${amount.toLocaleString('en-US')} TZS). Ziunganishe kwa mkono.`;
          }
        } else {
          reason = `Hakuna oda ambayo haijalipiwa yenye kiasi cha ${amount.toLocaleString('en-US')} TZS.`;
        }
      }

      if (candidate) {
        status = 'MATCHED';
        (db.prepare(
          `UPDATE biz_customer_orders
           SET payment_status = 'PAID',
               payment_provider = ?,
               payment_ref = ?,
               payment_received_line = ?,
               paid_amount_tzs = ?,
               paid_at = ?,
               payment_sms_raw = ?,
               status = CASE WHEN status = 'PENDING' THEN 'ACCEPTED' ELSE status END,
               updated_at = ?
           WHERE id = ?`
        ) as any).run(
          providerClean,
          txRefClean,
          receivedLine,
          amount,
          nowIso,
          rawText,
          nowIso,
          candidate.id
        );

        const refreshed = db
          .prepare(`SELECT * FROM biz_customer_orders WHERE id = ?`)
          .get(candidate.id) as any;
        matchedOrder = mapCustomerOrderRow(refreshed);
        matchedOrder = settleAllAllocationsOnlineAutoSplit(db, matchedOrder, nowIso);

        const smsBody = `Habari ${matchedOrder.customerName}, tumepokea malipo yako ya ${amount.toLocaleString('en-US')} TZS kupitia ${providerClean} (Ref: ${txRefClean}) kwa Order #${matchedOrder.id.slice(-6)}. Oda yako sasa imewekwa PAID na inaandaliwa! Asante.`;
        try {
          enqueueOutboxMessage({
            channel: 'SMS',
            recipient: matchedOrder.customerPhone,
            body: smsBody,
            messageKind: 'GENERAL',
            relatedEntityType: 'CUSTOMER_ORDER',
            relatedEntityId: matchedOrder.id,
          });
        } catch {
          // ignore SMS queue error so payment capture never rolls back
        }
      }
    }

    const eventId = `opay-${crypto.randomUUID().slice(0, 10)}`;
    (db.prepare(
      `INSERT INTO order_payment_events (
        id, source, provider, tx_ref, sender_phone, sender_name,
        received_line, amount_tzs, raw_text, matched_order_id, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ) as any).run(
      eventId,
      params.source,
      providerClean,
      txRefClean,
      senderPhone,
      senderName,
      receivedLine,
      amount,
      rawText,
      matchedOrder?.id || null,
      status,
      nowIso
    );

    const eventRow = db
      .prepare(`SELECT * FROM order_payment_events WHERE id = ?`)
      .get(eventId) as any;

    return {
      event: mapOrderPaymentEventRow(eventRow),
      duplicate: false,
      matchedOrder,
      reason: matchedOrder ? undefined : reason,
    };
  });
}

export function linkPaymentEventToOrder(
  eventId: string,
  orderId: string
): { order: CustomerOrder; event: OrderPaymentEvent } {
  return withDbTransaction(() => {
    const db = ensureDb();
    const ev = db
      .prepare(`SELECT * FROM order_payment_events WHERE id = ?`)
      .get(eventId) as any;
    if (!ev) throw new Error('Kumbukumbu ya malipo haijapatikana.');
    if (ev.status === 'MATCHED' && ev.matched_order_id) {
      throw new Error('Malipo haya tayari yameunganishwa na oda nyingine.');
    }
    const orderRow = db
      .prepare(`SELECT * FROM biz_customer_orders WHERE id = ?`)
      .get(orderId) as any;
    if (!orderRow) throw new Error('Oda haijapatikana.');

    const nowIso = new Date().toISOString();
    (db.prepare(
      `UPDATE biz_customer_orders
       SET payment_status = 'PAID',
           payment_provider = ?,
           payment_ref = ?,
           payment_received_line = ?,
           paid_amount_tzs = ?,
           paid_at = ?,
           payment_sms_raw = ?,
           status = CASE WHEN status = 'PENDING' THEN 'ACCEPTED' ELSE status END,
           updated_at = ?
       WHERE id = ?`
    ) as any).run(
      ev.provider,
      ev.tx_ref,
      ev.received_line || '',
      Number(ev.amount_tzs || 0),
      nowIso,
      ev.raw_text || '',
      nowIso,
      orderId
    );

    (db.prepare(
      `UPDATE order_payment_events
       SET status = 'MATCHED', matched_order_id = ?
       WHERE id = ?`
    ) as any).run(orderId, eventId);

    let refreshedOrder = mapCustomerOrderRow(
      db.prepare(`SELECT * FROM biz_customer_orders WHERE id = ?`).get(orderId)
    );
    refreshedOrder = settleAllAllocationsOnlineAutoSplit(db, refreshedOrder, nowIso);
    const refreshedEvent = mapOrderPaymentEventRow(
      db.prepare(`SELECT * FROM order_payment_events WHERE id = ?`).get(eventId)
    );

    const smsBody = `Habari ${refreshedOrder.customerName}, tumepokea malipo yako ya ${Math.round(Number(ev.amount_tzs || 0)).toLocaleString('en-US')} TZS kupitia ${ev.provider} (Ref: ${ev.tx_ref}) kwa Order #${refreshedOrder.id.slice(-6)}. Oda yako sasa imewekwa PAID! Asante.`;
    try {
      enqueueOutboxMessage({
        channel: 'SMS',
        recipient: refreshedOrder.customerPhone,
        body: smsBody,
        messageKind: 'GENERAL',
        relatedEntityType: 'CUSTOMER_ORDER',
        relatedEntityId: refreshedOrder.id,
      });
    } catch {
      // ignore
    }

    return { order: refreshedOrder, event: refreshedEvent };
  });
}

function resolvePosPaymentMethodFromOrder(
  order: CustomerOrder,
  override?: PaymentMethodPos
): PaymentMethodPos {
  if (override) return override;
  const provUpper = String(order.paymentProvider || '').toUpperCase();
  if (
    provUpper.includes('NMB') ||
    provUpper.includes('CRDB') ||
    provUpper.includes('EQUITY') ||
    provUpper.includes('BANK')
  ) {
    return 'BANK';
  }
  if (order.paymentMethod === 'PAY_AT_STORE' || provUpper.includes('DUKANI') || provUpper.includes('CASH')) {
    return 'CASH';
  }
  return 'MOBILE_MONEY';
}

function syncAllocationToStorePosLedger(
  db: ReturnType<typeof ensureDb>,
  order: CustomerOrder,
  alloc: StoreOrderAllocation,
  opts: {
    settleLedger: boolean;
    deductStock: boolean;
    settlementMethod?: StoreOrderAllocation['settlementMethod'];
    paymentMethodOverride?: PaymentMethodPos;
    actor?: { id: string; name: string; role: string; deviceId?: string };
  }
): StoreOrderAllocation {
  const state = getBusinessState();
  const branch =
    state.branches.find((b) => b.id === alloc.branchId) ||
    state.branches.find((b) => b.businessId === alloc.businessId) ||
    state.branches[0];
  const business =
    state.businesses.find((biz) => biz.id === (alloc.businessId || branch?.businessId)) ||
    state.businesses[0];

  if (!business || !branch) return alloc;

  const nowIso = new Date().toISOString();
  const trackingCode =
    (order.trackingCode || '').trim() ||
    `AV-${order.id.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase()}`;

  const isSingleStore = (order.storeAllocations?.length || 1) <= 1 && !order.isMultiStore;
  const expectedSaleId = isSingleStore ? `sale-${order.id}` : `sale-${order.id}-${branch.id}`;
  const expectedIdemKey = isSingleStore
    ? `ord-pos-${order.id}`
    : `ord-pos-${order.id}-${branch.id}`;

  const branchItems = order.items.filter((it) => {
    const itemBranchId = (it.branchId || order.branchId || branch.id).trim();
    return itemBranchId === branch.id;
  });
  const effectiveItems = branchItems.length > 0 ? branchItems : isSingleStore ? order.items : [];

  const actorId = opts.actor?.id || 'system-orders';
  const actorName = opts.actor?.name || 'Online Orders';
  const actorRole = opts.actor?.role || 'CASHIER';

  let stateMutated = false;
  let updatedAlloc: StoreOrderAllocation = { ...alloc };

  if (opts.settleLedger && !updatedAlloc.posSaleId) {
    const existingSale = state.sales.find(
      (s) => s.id === expectedSaleId || s.idempotencyKey === expectedIdemKey
    );
    if (existingSale) {
      updatedAlloc.posSaleId = existingSale.id;
      updatedAlloc.posReceiptNumber = existingSale.receiptNumber;
      updatedAlloc.paymentSettled = true;
      if (opts.settlementMethod) updatedAlloc.settlementMethod = opts.settlementMethod;
    } else {
      const shortBranch = branch.id.replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase();
      let candidateReceipt = isSingleStore
        ? `ORD-${trackingCode}`
        : `ORD-${trackingCode}-${shortBranch || 'ST'}`;
      let suffixIdx = 2;
      while (state.sales.some((s) => s.receiptNumber === candidateReceipt)) {
        candidateReceipt = `${candidateReceipt}-${suffixIdx}`;
        suffixIdx += 1;
      }

      const lineItems: PosSaleLineItem[] = [];
      let subtotalTzs = 0;
      let taxTotalTzs = 0;
      let totalCostTzs = 0;

      for (let idx = 0; idx < effectiveItems.length; idx += 1) {
        const item = effectiveItems[idx];
        const qty = Math.max(0.01, Number(item.quantity || 1));
        const product = state.products.find((p) => p.id === item.productId);
        const variantId = item.variantId || null;
        const variant =
          variantId && product
            ? product.variants.find((v) => v.id === variantId)
            : undefined;
        const unitCostTzs = variant
          ? Number(variant.costTzs || 0)
          : product
          ? Number(product.purchaseCostTzs || 0)
          : 0;
        const lineTotal = Math.round(Number(item.totalPriceTzs || qty * item.unitPriceTzs));
        const taxRate =
          product && product.taxable
            ? Number(product.taxRatePct ?? business.defaultTaxRatePct ?? 0)
            : 0;
        const taxAmt = taxRate > 0 ? Math.round((lineTotal * taxRate) / (100 + taxRate)) : 0;
        const netSub = Math.max(0, lineTotal - taxAmt);

        subtotalTzs += netSub;
        taxTotalTzs += taxAmt;
        totalCostTzs += Math.round(unitCostTzs * qty);

        lineItems.push({
          id: `oli-${order.id.slice(-6)}-${branch.id.slice(-4)}-${idx + 1}`,
          productId: item.productId,
          variantId,
          productName: item.productName,
          sku: variant?.sku || product?.sku || `ORD-${idx + 1}`,
          unitOfMeasure: product?.unitOfMeasure || 'pcs',
          quantity: qty,
          unitPriceTzs: Number(item.unitPriceTzs || 0),
          unitCostTzs,
          modifiers: [],
          discountType: 'NONE',
          discountValue: 0,
          discountAmountTzs: 0,
          taxRatePct: taxRate,
          taxAmountTzs: taxAmt,
          lineSubtotalTzs: netSub,
          lineTotalTzs: lineTotal,
          refundedQty: 0,
        });
      }

      if (alloc.deliveryFeeShareTzs > 0) {
        const fee = Math.round(alloc.deliveryFeeShareTzs);
        subtotalTzs += fee;
        lineItems.push({
          id: `oli-${order.id.slice(-6)}-deliv`,
          productId: 'delivery-fee',
          variantId: null,
          productName: 'Gharama ya Delivery',
          sku: 'DELIVERY',
          unitOfMeasure: 'trip',
          quantity: 1,
          unitPriceTzs: fee,
          unitCostTzs: 0,
          modifiers: [],
          discountType: 'NONE',
          discountValue: 0,
          discountAmountTzs: 0,
          taxRatePct: 0,
          taxAmountTzs: 0,
          lineSubtotalTzs: fee,
          lineTotalTzs: fee,
          refundedQty: 0,
        });
      }

      const totalTzs = Math.round(Number(alloc.totalShareTzs || subtotalTzs + taxTotalTzs));
      const grossProfitTzs = Math.max(0, totalTzs - taxTotalTzs) - totalCostTzs;
      const posMethod = resolvePosPaymentMethodFromOrder(order, opts.paymentMethodOverride);

      const activeShift = state.shifts.find(
        (s) => s.branchId === branch.id && s.status === 'OPEN'
      );
      if (activeShift) {
        if (posMethod === 'CASH') {
          activeShift.cashSalesTzs += totalTzs;
        } else {
          activeShift.otherPaymentsTotalTzs += totalTzs;
        }
        activeShift.expectedCashTzs =
          activeShift.openingCashTzs +
          activeShift.cashInTotalTzs -
          activeShift.cashOutTotalTzs +
          activeShift.cashSalesTzs -
          activeShift.cashRefundsTzs;
      }

      const settlementTag =
        opts.settlementMethod === 'CLAIM_FROM_COLLECTOR'
          ? 'Claim ya Malipo Mtandaoni'
          : opts.settlementMethod === 'ONLINE_AUTO_SPLIT'
          ? 'Mgawanyo Otomatiki (Online)'
          : 'Malipo ya Dukani';

      const completedSale: PosSale = {
        id: expectedSaleId,
        idempotencyKey: expectedIdemKey,
        receiptNumber: candidateReceipt,
        businessId: business.id,
        branchId: branch.id,
        terminalId: activeShift?.terminalId || null,
        terminalName: activeShift?.terminalName,
        shiftId: activeShift?.id || null,
        cashierUserId: actorId,
        cashierName: actorName,
        customerId: null,
        customerName: `${order.customerName} (${order.customerPhone})`,
        ticketName: `Oda ${trackingCode}`,
        status: 'COMPLETED',
        items: lineItems,
        subtotalTzs,
        itemDiscountsTzs: 0,
        receiptDiscountType: 'NONE',
        receiptDiscountValue: 0,
        receiptDiscountTzs: 0,
        taxTotalTzs,
        totalTzs,
        totalCostTzs,
        grossProfitTzs,
        payments: [
          {
            method: posMethod,
            amountTzs: totalTzs,
            reference: alloc.claimTxRef || order.paymentRef || trackingCode,
          },
        ],
        amountTenderedTzs: totalTzs,
        changeDueTzs: 0,
        loyaltyPointsEarned: 0,
        loyaltyPointsRedeemed: 0,
        refunds: [],
        notes: `Oda ${trackingCode} · ${settlementTag}${
          order.paymentProvider ? ` · ${order.paymentProvider}` : ''
        }`,
        createdAt: order.createdAt || nowIso,
        completedAt: nowIso,
        syncStatus: 'SYNCED',
      };

      state.sales.unshift(completedSale);
      state.auditLogs.unshift({
        id: `baud-${crypto.randomUUID().slice(0, 12)}`,
        timestamp: nowIso,
        businessId: business.id,
        branchId: branch.id,
        userId: actorId,
        userName: actorName,
        userRole: actorRole as UserAccount['role'],
        deviceId: opts.actor?.deviceId || 'WEB-STAFF',
        action: 'POS_SALE_COMPLETED',
        summary: `${settlementTag}: ${trackingCode} · ${branch.name} (${totalTzs.toLocaleString(
          'en-US'
        )} TZS)`,
        severity: 'INFO',
      });
      stateMutated = true;

      updatedAlloc.posSaleId = completedSale.id;
      updatedAlloc.posReceiptNumber = completedSale.receiptNumber;
      updatedAlloc.paymentSettled = true;
      if (opts.settlementMethod) updatedAlloc.settlementMethod = opts.settlementMethod;
    }
  }

  if (opts.deductStock && !updatedAlloc.stockDeducted) {
    for (let idx = 0; idx < effectiveItems.length; idx += 1) {
      const item = effectiveItems[idx];
      const qty = Math.max(0.01, Number(item.quantity || 1));
      const product = state.products.find((p) => p.id === item.productId);
      const variantId = item.variantId || null;
      const variant =
        variantId && product
          ? product.variants.find((v) => v.id === variantId)
          : undefined;
      const unitCostTzs = variant
        ? Number(variant.costTzs || 0)
        : product
        ? Number(product.purchaseCostTzs || 0)
        : 0;

      if (product && product.trackStock) {
        let invRecord = state.inventory.find(
          (inv) =>
            inv.businessId === business.id &&
            inv.branchId === branch.id &&
            inv.productId === product.id &&
            (inv.variantId || null) === (variantId || null)
        );
        if (!invRecord) {
          invRecord = {
            id: `inv-${branch.id}-${product.id}${variantId ? `-${variantId}` : ''}`,
            businessId: business.id,
            branchId: branch.id,
            productId: product.id,
            variantId,
            quantityOnHand: 0,
            updatedAt: nowIso,
          };
          state.inventory.push(invRecord);
        }
        const nextBalance = Number((Number(invRecord.quantityOnHand || 0) - qty).toFixed(4));
        invRecord.quantityOnHand = nextBalance;
        invRecord.updatedAt = nowIso;

        const movement: StockMovement = {
          id: `mov-ord-${order.id.slice(-8)}-${branch.id.slice(-4)}-${idx + 1}`,
          businessId: business.id,
          branchId: branch.id,
          productId: product.id,
          variantId,
          productName: item.productName,
          sku: variant?.sku || product.sku,
          type: 'SALE_DEDUCTION',
          quantityDelta: -qty,
          balanceAfter: nextBalance,
          unitCostTzs,
          referenceId: updatedAlloc.posSaleId || expectedSaleId,
          referenceCode: updatedAlloc.posReceiptNumber || `ORD-${trackingCode}`,
          reason: `Oda ya Mtandaoni ${trackingCode} (${order.customerName})`,
          performedByUserId: actorId,
          performedByName: actorName,
          createdAt: nowIso,
        };
        state.stockMovements.unshift(movement);
        stateMutated = true;
      }
    }
    updatedAlloc.stockDeducted = true;
  }

  if (stateMutated) {
    saveBusinessState(state);
  }

  if (updatedAlloc.posSaleId && !order.posSaleId) {
    db.prepare(
      `UPDATE biz_customer_orders SET pos_sale_id = ?, pos_receipt_number = ? WHERE id = ?`
    ).run(updatedAlloc.posSaleId, updatedAlloc.posReceiptNumber ?? null, order.id);
  }

  return updatedAlloc;
}

function settleAllAllocationsOnlineAutoSplit(
  db: ReturnType<typeof ensureDb>,
  order: CustomerOrder,
  nowIso: string
): CustomerOrder {
  const allocations = order.storeAllocations || [];
  if (allocations.length === 0) return order;

  const updatedAllocations = allocations.map((alloc) => {
    const nextAlloc: StoreOrderAllocation = {
      ...alloc,
      paymentSettled: true,
      settlementMethod: 'ONLINE_AUTO_SPLIT',
      claimStatus: 'SETTLED',
      settledAt: alloc.settledAt || nowIso,
      settledByUserName: alloc.settledByUserName || 'Online Auto-Split',
    };
    return syncAllocationToStorePosLedger(db, order, nextAlloc, {
      settleLedger: true,
      deductStock: false,
      settlementMethod: 'ONLINE_AUTO_SPLIT',
    });
  });

  db.prepare(
    `UPDATE biz_customer_orders
     SET allocations_json = ?,
         pos_sale_id = COALESCE(pos_sale_id, ?),
         pos_receipt_number = COALESCE(pos_receipt_number, ?),
         updated_at = ?
     WHERE id = ?`
  ).run(
    JSON.stringify(updatedAllocations),
    updatedAllocations[0]?.posSaleId || null,
    updatedAllocations[0]?.posReceiptNumber || null,
    nowIso,
    order.id
  );

  return mapCustomerOrderRow(
    db.prepare(`SELECT * FROM biz_customer_orders WHERE id = ?`).get(order.id)
  );
}

export function collectFullCustomerOrderPayment(params: {
  orderId: string;
  collectorBranchId: string;
  receivedAmountTzs: number;
  paymentMethod: 'CASH' | 'MOBILE_MONEY' | 'BANK';
  reference?: string;
  notes?: string;
  actor: { id: string; name: string; role: string; deviceId?: string };
}): CustomerOrder {
  return withDbTransaction(() => {
    const db = ensureDb();
    const row = db
      .prepare(`SELECT * FROM biz_customer_orders WHERE id = ?`)
      .get(params.orderId) as any;
    if (!row) throw new Error('Oda haijapatikana.');
    const order = mapCustomerOrderRow(row);
    if (order.status === 'CANCELLED') {
      throw new Error('Huwezi kupokea malipo ya oda iliyoghairiwa.');
    }
    if (order.paymentStatus === 'PAID') {
      throw new Error('Oda hii tayari imeshalipiwa.');
    }

    const requiredTotal = Math.round(Number(order.totalAmountTzs || 0));
    const received = Math.round(Number(params.receivedAmountTzs || 0));
    if (received < requiredTotal) {
      throw new Error(
        `Kiasi kilichopokelewa (${received.toLocaleString('en-US')} TZS) ni pungufu ya jumla ya oda yote (${requiredTotal.toLocaleString('en-US')} TZS).`
      );
    }

    const bizState = getBusinessState();
    const collectorBranch = bizState.branches.find((b) => b.id === params.collectorBranchId);
    const collectorBranchName = collectorBranch?.name || 'Duka';
    const nowIso = new Date().toISOString();
    const trackingCode = order.trackingCode;

    const providerLabel =
      params.paymentMethod === 'CASH'
        ? 'DUKANI (CASH/POS)'
        : params.paymentMethod === 'BANK'
        ? 'DUKANI (BANK)'
        : 'DUKANI (MOBILE MONEY)';
    const posMethod: PaymentMethodPos =
      params.paymentMethod === 'CASH'
        ? 'CASH'
        : params.paymentMethod === 'BANK'
        ? 'BANK'
        : 'MOBILE_MONEY';

    const allocations = order.storeAllocations || [];
    let otherStoresHeldTotal = 0;

    const updatedAllocations = allocations.map((alloc) => {
      if (alloc.branchId === params.collectorBranchId) {
        const settledAlloc: StoreOrderAllocation = {
          ...alloc,
          paymentSettled: true,
          settlementMethod: 'COLLECTED_AT_STORE',
          claimStatus: 'SETTLED',
          settledByUserId: params.actor.id,
          settledByUserName: params.actor.name,
          settledAt: nowIso,
        };
        return syncAllocationToStorePosLedger(db, order, settledAlloc, {
          settleLedger: true,
          deductStock: false,
          settlementMethod: 'COLLECTED_AT_STORE',
          paymentMethodOverride: posMethod,
          actor: params.actor,
        });
      } else {
        otherStoresHeldTotal += Math.round(Number(alloc.totalShareTzs || 0));
        return {
          ...alloc,
          paymentSettled: false,
          settlementMethod: null,
          claimStatus: 'CLAIMABLE' as const,
        };
      }
    });

    // If paid in CASH and holding funds on behalf of partner stores, record CASH_IN on collector's open shift
    if (params.paymentMethod === 'CASH' && otherStoresHeldTotal > 0 && collectorBranch) {
      const freshState = getBusinessState();
      const openShift = freshState.shifts.find(
        (s) => s.branchId === collectorBranch.id && s.status === 'OPEN'
      );
      if (openShift) {
        openShift.movements.unshift({
          id: `mov-hold-${order.id.slice(-6)}-${Date.now().toString().slice(-4)}`,
          type: 'CASH_IN',
          amountTzs: otherStoresHeldTotal,
          reason: `Pesa ya maduka mengine (Oda ${trackingCode}) — inasubiri ku-claim`,
          recordedByName: params.actor.name,
          createdAt: nowIso,
        });
        openShift.cashInTotalTzs += otherStoresHeldTotal;
        openShift.expectedCashTzs =
          openShift.openingCashTzs +
          openShift.cashInTotalTzs -
          openShift.cashOutTotalTzs +
          openShift.cashSalesTzs -
          openShift.cashRefundsTzs;
        saveBusinessState(freshState);
      }
    }

    const nextRef = (params.reference || '').trim() || `COL-${trackingCode}`;
    db.prepare(`
      UPDATE biz_customer_orders
      SET payment_status = 'PAID',
          payment_provider = ?,
          payment_ref = ?,
          paid_amount_tzs = ?,
          paid_at = ?,
          collected_by_branch_id = ?,
          collected_by_branch_name = ?,
          collected_by_user_id = ?,
          collected_by_user_name = ?,
          collected_amount_tzs = ?,
          collected_at = ?,
          allocations_json = ?,
          status = CASE WHEN status = 'PENDING' THEN 'ACCEPTED' ELSE status END,
          updated_at = ?
      WHERE id = ?
    `).run(
      providerLabel,
      nextRef,
      requiredTotal,
      nowIso,
      params.collectorBranchId,
      collectorBranchName,
      params.actor.id,
      params.actor.name,
      requiredTotal,
      nowIso,
      JSON.stringify(updatedAllocations),
      nowIso,
      order.id
    );

    try {
      enqueueOutboxMessage({
        channel: 'SMS',
        recipient: order.customerPhone,
        body: `Habari ${order.customerName}, tumepokea malipo yako kamili ya ${requiredTotal.toLocaleString(
          'en-US'
        )} TZS kwa Oda ${trackingCode} kupitia ${collectorBranchName}. Asante!`,
        messageKind: 'GENERAL',
        relatedEntityType: 'CUSTOMER_ORDER',
        relatedEntityId: order.id,
      });
    } catch {
      // ignore SMS failure
    }

    return mapCustomerOrderRow(
      db.prepare(`SELECT * FROM biz_customer_orders WHERE id = ?`).get(order.id)
    );
  });
}

export function claimCustomerOrderPayment(params: {
  orderId: string;
  targetBranchId: string;
  payoutChannel: string;
  payoutAccount: string;
  notes?: string;
  actor: { id: string; name: string; role: string; deviceId?: string };
}): CustomerOrder {
  return withDbTransaction(() => {
    const db = ensureDb();
    const row = db
      .prepare(`SELECT * FROM biz_customer_orders WHERE id = ?`)
      .get(params.orderId) as any;
    if (!row) throw new Error('Oda haijapatikana.');
    const order = mapCustomerOrderRow(row);
    if (order.paymentStatus !== 'PAID') {
      throw new Error('Oda hii haijalipiwa bado.');
    }

    const allocations = order.storeAllocations || [];
    const targetAlloc = allocations.find((a) => a.branchId === params.targetBranchId);
    if (!targetAlloc) {
      throw new Error('Duka lako halina mgao wa bidhaa kwenye oda hii.');
    }
    if (targetAlloc.paymentSettled || targetAlloc.claimStatus === 'SETTLED') {
      throw new Error('Malipo ya duka lako kwenye oda hii tayari yameshakamilika.');
    }
    if (targetAlloc.claimStatus === 'CLAIMED_PENDING') {
      throw new Error('Ombi la claim kwa duka lako tayari limeshatumwa, linasubiri uthibitisho.');
    }
    if (targetAlloc.claimStatus !== 'CLAIMABLE') {
      throw new Error('Mgawo huu haujawekwa tayari kwa claim.');
    }

    const nowIso = new Date().toISOString();
    const updatedAllocations = allocations.map((a) =>
      a.branchId === params.targetBranchId
        ? {
            ...a,
            claimStatus: 'CLAIMED_PENDING' as const,
            claimChannel: (params.payoutChannel || 'MOBILE_MONEY').trim(),
            claimAccount: (params.payoutAccount || '').trim(),
            claimNotes: (params.notes || '').trim() || null,
            claimedByUserId: params.actor.id,
            claimedByUserName: params.actor.name,
            claimedAt: nowIso,
          }
        : a
    );

    db.prepare(
      `UPDATE biz_customer_orders SET allocations_json = ?, updated_at = ? WHERE id = ?`
    ).run(JSON.stringify(updatedAllocations), nowIso, order.id);

    const state = getBusinessState();
    state.auditLogs.unshift({
      id: `baud-${crypto.randomUUID().slice(0, 12)}`,
      timestamp: nowIso,
      businessId: targetAlloc.businessId || order.businessId || '',
      branchId: targetAlloc.branchId,
      userId: params.actor.id,
      userName: params.actor.name,
      userRole: params.actor.role as UserAccount['role'],
      deviceId: params.actor.deviceId || 'WEB-STAFF',
      action: 'BUSINESS_UPDATED',
      summary: `${targetAlloc.branchName} imetuma Claim ya ${targetAlloc.totalShareTzs.toLocaleString(
        'en-US'
      )} TZS kwa Oda ${order.trackingCode} (kutoka ${order.collectedByBranchName || 'Mpokeaji'})`,
      severity: 'INFO',
    });
    saveBusinessState(state);

    return mapCustomerOrderRow(
      db.prepare(`SELECT * FROM biz_customer_orders WHERE id = ?`).get(order.id)
    );
  });
}

export function settleClaimedOrderPayment(params: {
  orderId: string;
  targetBranchId: string;
  settlementChannel: 'MOBILE_MONEY' | 'BANK';
  txRef?: string;
  notes?: string;
  actor: { id: string; name: string; role: string; deviceId?: string };
}): CustomerOrder {
  return withDbTransaction(() => {
    const db = ensureDb();
    const row = db
      .prepare(`SELECT * FROM biz_customer_orders WHERE id = ?`)
      .get(params.orderId) as any;
    if (!row) throw new Error('Oda haijapatikana.');
    const order = mapCustomerOrderRow(row);
    if (order.paymentStatus !== 'PAID') {
      throw new Error('Oda hii haijalipiwa bado.');
    }

    const allocations = order.storeAllocations || [];
    const targetAlloc = allocations.find((a) => a.branchId === params.targetBranchId);
    if (!targetAlloc) {
      throw new Error('Mgawo wa duka hilo haujapatikana.');
    }
    if (targetAlloc.paymentSettled || targetAlloc.claimStatus === 'SETTLED') {
      throw new Error('Claim hii tayari imeshalipwa.');
    }

    const nowIso = new Date().toISOString();
    const refClean =
      (params.txRef || '').trim() || `CLM-${order.trackingCode}-${targetAlloc.branchId.slice(-4).toUpperCase()}`;

    const settledAllocDraft: StoreOrderAllocation = {
      ...targetAlloc,
      paymentSettled: true,
      settlementMethod: 'CLAIM_FROM_COLLECTOR',
      claimStatus: 'SETTLED',
      claimTxRef: refClean,
      claimNotes: (params.notes || '').trim() || targetAlloc.claimNotes || null,
      settledByUserId: params.actor.id,
      settledByUserName: params.actor.name,
      settledAt: nowIso,
    };

    const syncedTarget = syncAllocationToStorePosLedger(db, order, settledAllocDraft, {
      settleLedger: true,
      deductStock: false,
      settlementMethod: 'CLAIM_FROM_COLLECTOR',
      paymentMethodOverride: params.settlementChannel === 'BANK' ? 'BANK' : 'MOBILE_MONEY',
      actor: params.actor,
    });

    // If collector originally received CASH in drawer, record CASH_OUT transfer on collector's open shift
    if (
      order.collectedByBranchId &&
      String(order.paymentProvider || '').toUpperCase().includes('CASH')
    ) {
      const freshState = getBusinessState();
      const collectorShift = freshState.shifts.find(
        (s) => s.branchId === order.collectedByBranchId && s.status === 'OPEN'
      );
      if (collectorShift) {
        const amt = Math.round(Number(targetAlloc.totalShareTzs || 0));
        collectorShift.movements.unshift({
          id: `mov-rel-${order.id.slice(-6)}-${targetAlloc.branchId.slice(-4)}`,
          type: 'CASH_OUT',
          amountTzs: amt,
          reason: `Malipo ya Claim ya ${targetAlloc.branchName} (Oda ${order.trackingCode} · Ref: ${refClean})`,
          recordedByName: params.actor.name,
          createdAt: nowIso,
        });
        collectorShift.cashOutTotalTzs += amt;
        collectorShift.expectedCashTzs =
          collectorShift.openingCashTzs +
          collectorShift.cashInTotalTzs -
          collectorShift.cashOutTotalTzs +
          collectorShift.cashSalesTzs -
          collectorShift.cashRefundsTzs;
        saveBusinessState(freshState);
      }
    }

    const updatedAllocations = allocations.map((a) =>
      a.branchId === params.targetBranchId ? syncedTarget : a
    );

    db.prepare(
      `UPDATE biz_customer_orders SET allocations_json = ?, updated_at = ? WHERE id = ?`
    ).run(JSON.stringify(updatedAllocations), nowIso, order.id);

    return mapCustomerOrderRow(
      db.prepare(`SELECT * FROM biz_customer_orders WHERE id = ?`).get(order.id)
    );
  });
}

export function updateCustomerOrderStatus(
  orderId: string,
  status: CustomerOrder['status'],
  actor?: { id: string; name: string; role: string; deviceId?: string },
  scopedBranchIds?: string[] | null
): CustomerOrder | null {
  return withDbTransaction(() => {
    const db = ensureDb();
    const rawRow = db.prepare(`SELECT * FROM biz_customer_orders WHERE id = ?`).get(orderId) as any;
    if (!rawRow) return null;

    const currentOrder = mapCustomerOrderRow(rawRow);
    const nowIso = new Date().toISOString();
    const isPayAtStore = currentOrder.paymentMethod === 'PAY_AT_STORE';
    const trackingCode = currentOrder.trackingCode;
    const allocations = currentOrder.storeAllocations || [];
    const targetBranchSet =
      Array.isArray(scopedBranchIds) && scopedBranchIds.length > 0
        ? new Set(scopedBranchIds)
        : null;

    if (currentOrder.isMultiStore && allocations.length > 1) {
      if (status === 'PROCESSED' && currentOrder.paymentStatus !== 'PAID') {
        throw new Error(
          'Oda hii ya maduka tofauti haijalipiwa bado. Kwanza pokea malipo kamili ya oda yote au subiri malipo ya mtandaoni kabla ya kukamilisha.'
        );
      }

      const updatedAllocations = allocations.map((alloc) => {
        const matchesScope = !targetBranchSet || targetBranchSet.has(alloc.branchId);
        if (!matchesScope) return alloc;
        if (status === 'PROCESSED') {
          const nextAlloc: StoreOrderAllocation = {
            ...alloc,
            status: 'PROCESSED',
          };
          return syncAllocationToStorePosLedger(db, currentOrder, nextAlloc, {
            settleLedger: !nextAlloc.posSaleId && nextAlloc.paymentSettled,
            deductStock: true,
            actor,
          });
        }
        if (alloc.status === 'PROCESSED' && actor?.role?.toUpperCase() !== 'OWNER') {
          return alloc;
        }
        return {
          ...alloc,
          status,
        };
      });

      const allProcessed = updatedAllocations.every((a) => a.status === 'PROCESSED');
      const allCancelled = updatedAllocations.every((a) => a.status === 'CANCELLED');
      const anyProcessingOrProcessed = updatedAllocations.some(
        (a) => a.status === 'PROCESSING' || a.status === 'PROCESSED'
      );
      const anyAccepted = updatedAllocations.some((a) => a.status === 'ACCEPTED');

      const rolledStatus: CustomerOrder['status'] = allProcessed
        ? 'PROCESSED'
        : allCancelled
        ? 'CANCELLED'
        : anyProcessingOrProcessed
        ? 'PROCESSING'
        : anyAccepted
        ? 'ACCEPTED'
        : status;

      const expiresAtIso =
        rolledStatus === 'PROCESSED' || (rolledStatus === 'ACCEPTED' && currentOrder.paymentStatus !== 'PAID')
          ? new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString()
          : currentOrder.expiresAt || null;

      db.prepare(`
        UPDATE biz_customer_orders
        SET status = ?,
            allocations_json = ?,
            tracking_code = COALESCE(tracking_code, ?),
            accepted_at = CASE WHEN ? = 'ACCEPTED' THEN COALESCE(accepted_at, ?) ELSE accepted_at END,
            expires_at = COALESCE(?, expires_at),
            updated_at = ?
        WHERE id = ?
      `).run(
        rolledStatus,
        JSON.stringify(updatedAllocations),
        trackingCode,
        rolledStatus,
        nowIso,
        expiresAtIso,
        nowIso,
        orderId
      );

      if (rolledStatus === 'ACCEPTED' && currentOrder.status !== 'ACCEPTED') {
        const freeText = currentOrder.isFreeDelivery
          ? ' Umepewa offer ya FREE DELIVERY (ndani ya km 3)!'
          : '';
        const totalFormatted = `${Math.round(currentOrder.totalAmountTzs).toLocaleString('en-US')} TZS`;
        const smsBody = isPayAtStore
          ? `Habari ${currentOrder.customerName}, Order yako ya maduka ${updatedAllocations.length} imekubaliwa na Avalon! Code: ${trackingCode} (${totalFormatted}).${freeText} Karibu dukani ndani ya masaa 72. Asante.`
          : `Habari ${currentOrder.customerName}, Order yako ya maduka ${updatedAllocations.length} imekubaliwa na Avalon! Code: ${trackingCode} (${totalFormatted}).${freeText} Lipia ndani ya masaa 72. ${formatPaymentAccountsForSms()} Asante.`;
        try {
          enqueueOutboxMessage({
            channel: 'SMS',
            recipient: currentOrder.customerPhone,
            body: smsBody,
            messageKind: 'GENERAL',
            relatedEntityType: 'CUSTOMER_ORDER',
            relatedEntityId: orderId,
          });
        } catch {
          // ignore
        }
      } else if (rolledStatus === 'PROCESSED' && currentOrder.status !== 'PROCESSED') {
        try {
          enqueueOutboxMessage({
            channel: 'SMS',
            recipient: currentOrder.customerPhone,
            body: `Habari ${currentOrder.customerName}, Order yako (${trackingCode}) ya maduka ${updatedAllocations.length} imekamilika (PROCESSED) kikamilifu! Asante kwa kuchagua Avalon.`,
            messageKind: 'GENERAL',
            relatedEntityType: 'CUSTOMER_ORDER',
            relatedEntityId: orderId,
          });
        } catch {
          // ignore
        }
      }

      return mapCustomerOrderRow(
        db.prepare(`SELECT * FROM biz_customer_orders WHERE id = ?`).get(orderId)
      );
    }

    // Single-store order path (backward-compatible)
    if (status === 'PROCESSED') {
      const nextProvider =
        currentOrder.paymentProvider || (isPayAtStore ? 'DUKANI (CASH/POS)' : 'DUKANI (ONLINE VERIFIED)');
      const processedExpiresAtIso = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
      db.prepare(`
        UPDATE biz_customer_orders
        SET status = ?,
            payment_status = 'PAID',
            payment_provider = COALESCE(payment_provider, ?),
            paid_amount_tzs = CASE WHEN COALESCE(paid_amount_tzs, 0) > 0 THEN paid_amount_tzs ELSE total_amount_tzs END,
            paid_at = COALESCE(paid_at, ?),
            expires_at = ?,
            updated_at = ?
        WHERE id = ?
      `).run(status, nextProvider, nowIso, processedExpiresAtIso, nowIso, orderId);

      const refreshed = mapCustomerOrderRow(
        db.prepare(`SELECT * FROM biz_customer_orders WHERE id = ?`).get(orderId)
      );
      const updatedAllocs = (refreshed.storeAllocations || []).map((alloc) => {
        const nextAlloc: StoreOrderAllocation = {
          ...alloc,
          status: 'PROCESSED',
          paymentSettled: true,
          settlementMethod:
            alloc.settlementMethod ||
            (isPayAtStore ? 'COLLECTED_AT_STORE' : 'ONLINE_AUTO_SPLIT'),
          claimStatus: 'SETTLED',
          settledAt: alloc.settledAt || nowIso,
        };
        return syncAllocationToStorePosLedger(db, refreshed, nextAlloc, {
          settleLedger: true,
          deductStock: true,
          settlementMethod: nextAlloc.settlementMethod,
          actor,
        });
      });
      db.prepare(
        `UPDATE biz_customer_orders
         SET allocations_json = ?,
             pos_sale_id = COALESCE(pos_sale_id, ?),
             pos_receipt_number = COALESCE(pos_receipt_number, ?),
             updated_at = ?
         WHERE id = ?`
      ).run(
        JSON.stringify(updatedAllocs),
        updatedAllocs[0]?.posSaleId || null,
        updatedAllocs[0]?.posReceiptNumber || null,
        nowIso,
        orderId
      );
    } else if (status === 'ACCEPTED') {
      const expiresAtIso = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
      const updatedAllocs = allocations.map((a) => ({ ...a, status: 'ACCEPTED' as const }));
      db.prepare(`
        UPDATE biz_customer_orders
        SET status = ?,
            allocations_json = ?,
            tracking_code = COALESCE(tracking_code, ?),
            accepted_at = COALESCE(accepted_at, ?),
            expires_at = ?,
            updated_at = ?
        WHERE id = ?
      `).run(status, JSON.stringify(updatedAllocs), trackingCode, nowIso, expiresAtIso, nowIso, orderId);
    } else {
      const updatedAllocs = allocations.map((a) => ({ ...a, status }));
      db.prepare(`
        UPDATE biz_customer_orders
        SET status = ?, allocations_json = ?, updated_at = ?
        WHERE id = ?
      `).run(status, JSON.stringify(updatedAllocs), nowIso, orderId);
    }

    if (status === 'ACCEPTED') {
      const freeText = currentOrder.isFreeDelivery ? ' Umepewa offer ya FREE DELIVERY (ndani ya km 3)!' : '';
      const totalFormatted = `${Math.round(Number(currentOrder.totalAmountTzs || 0)).toLocaleString('en-US')} TZS`;
      const smsBody = isPayAtStore
        ? `Habari ${currentOrder.customerName}, Order yako imekubaliwa na Avalon! Code ya kufuatilia: ${trackingCode} (${totalFormatted}).${freeText} Umechagua KULIPIA DUKANI — karibu dukani ndani ya masaa 72 (kabla haijafutwa kiotomatiki). Fuatilia kwenye ukurasa wetu kwa code ${trackingCode}. Asante.`
        : `Habari ${currentOrder.customerName}, Order yako imekubaliwa na Avalon! Code ya kufuatilia: ${trackingCode} (${totalFormatted}).${freeText} Lipia ndani ya masaa 72 ili iwe processed (kabla haijafutwa kiotomatiki). ${formatPaymentAccountsForSms()} Asante.`;
      try {
        enqueueOutboxMessage({
          channel: 'SMS',
          recipient: currentOrder.customerPhone,
          body: smsBody,
          messageKind: 'GENERAL',
          relatedEntityType: 'CUSTOMER_ORDER',
          relatedEntityId: orderId,
        });
      } catch {
        // ignore
      }
    } else if (status === 'PROCESSED') {
      const smsBody = `Habari ${currentOrder.customerName}, Order yako (${trackingCode}) imeshalipiwa${isPayAtStore ? ' dukani' : ''} na imeshakuwa processed kikamilifu! Kumbukumbu yake itabaki kwenye mfumo kwa masaa 72 kisha itajifuta yenyewe kiotomatiki. Asante kwa kuchagua Avalon.`;
      try {
        enqueueOutboxMessage({
          channel: 'SMS',
          recipient: currentOrder.customerPhone,
          body: smsBody,
          messageKind: 'GENERAL',
          relatedEntityType: 'CUSTOMER_ORDER',
          relatedEntityId: orderId,
        });
      } catch {
        // ignore
      }
    }

    const updatedRow = db.prepare(`SELECT * FROM biz_customer_orders WHERE id = ?`).get(orderId) as any;
    return mapCustomerOrderRow(updatedRow);
  });
}

export function deleteCustomerOrder(orderId: string, userRole: string): boolean {
  return withDbTransaction(() => {
    const db = ensureDb();
    const row = db.prepare(`SELECT * FROM biz_customer_orders WHERE id = ?`).get(orderId) as { status: string } | undefined;
    if (!row) return false;

    const isOwner = userRole.toUpperCase() === 'OWNER';
    if (!isOwner && row.status === 'PROCESSED') {
      throw new Error('Mmiliki wa mfumo pekee ndiye anayeweza kufuta oda zilizolipwa na kuwekwa processed.');
    }

    db.prepare(`DELETE FROM biz_customer_order_branches WHERE order_id = ?`).run(orderId);
    db.prepare(`DELETE FROM biz_customer_orders WHERE id = ?`).run(orderId);
    return true;
  });
}

export function deleteCustomerOrdersBulk(
  orderIds: string[],
  userRole: string
): { deletedIds: string[]; skippedProcessedCount: number } {
  const ids = cleanBulkIds(orderIds);
  if (ids.length === 0) return { deletedIds: [], skippedProcessedCount: 0 };
  const isOwner = userRole.toUpperCase() === 'OWNER';
  return withDbTransaction(() => {
    const db = ensureDb();
    const ph = ids.map(() => '?').join(',');
    const rows = db
      .prepare(`SELECT id, status FROM biz_customer_orders WHERE id IN (${ph})`)
      .all(...ids) as Array<{ id: string; status: string }>;
    const deletableIds: string[] = [];
    let skippedProcessedCount = 0;
    for (const r of rows) {
      if (!isOwner && r.status === 'PROCESSED') {
        skippedProcessedCount += 1;
        continue;
      }
      deletableIds.push(r.id);
    }
    if (deletableIds.length > 0) {
      const delPh = deletableIds.map(() => '?').join(',');
      db.prepare(`DELETE FROM biz_customer_order_branches WHERE order_id IN (${delPh})`).run(...deletableIds);
      db.prepare(`DELETE FROM biz_customer_orders WHERE id IN (${delPh})`).run(...deletableIds);
    }
    return { deletedIds: deletableIds, skippedProcessedCount };
  });
}

// ---------------------------------------------------------------------------
// Wakala Agency SIM Routing & 6-Channel SMS Auto-Capture Inbox
// (M-Pesa, HaloPesa, Tigo Pesa / Mixx by Yas, Airtel Money, NMB, CRDB)
// ---------------------------------------------------------------------------

function normalizeWakalaSimPhone(raw: string): string {
  const cleaned = normalizeTzPhone(String(raw || '').trim());
  const digits = cleaned.replace(/[^\d]/g, '');
  if (/^0[67]\d{8}$/.test(cleaned)) return cleaned;
  if (/^255([67]\d{8})$/.test(digits)) return `0${digits.slice(3)}`;
  return String(raw || '').trim().replace(/\s+/g, '').slice(0, 32);
}

function normalizeWakalaRef(ref: string): string {
  return String(ref || '').trim().toUpperCase().replace(/\s+/g, '');
}

function mapWakalaSimRouteRow(r: any): WakalaSimRoute {
  return {
    id: String(r.id),
    simPhone: String(r.sim_phone),
    label: String(r.label),
    branchId: String(r.branch_id),
    defaultProvider: String(r.default_provider) as ProviderId,
    autoPost: Number(r.auto_post) === 1,
    active: Number(r.active) === 1,
    lastSeenAt: r.last_seen_at ? String(r.last_seen_at) : null,
    lastProvider: r.last_provider ? String(r.last_provider) : null,
    totalEvents: Number(r.total_events || 0),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapWakalaSmsInboxRow(r: any): WakalaSmsInboxItem {
  return {
    id: String(r.id),
    provider: String(r.provider) as ProviderId,
    txType: String(r.tx_type) as TransactionType,
    amountTzs: Number(r.amount_tzs || 0),
    commissionTzs: Number(r.commission_tzs || 0),
    reference: String(r.reference || ''),
    customerIdentifier: String(r.customer_identifier || ''),
    receivedLine: String(r.received_line || ''),
    branchId: String(r.branch_id || ''),
    senderLabel: String(r.sender_label || ''),
    rawText: String(r.raw_text || ''),
    confidence: (r.confidence || 'MEDIUM') as 'HIGH' | 'MEDIUM' | 'LOW',
    status: String(r.status) as WakalaSmsStatus,
    postedTransactionId: r.posted_transaction_id ? String(r.posted_transaction_id) : null,
    errorNote: r.error_note ? String(r.error_note) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function listWakalaSimRoutes(): WakalaSimRoute[] {
  const db = ensureDb();
  const rows = db
    .prepare(`SELECT * FROM wakala_sim_routes ORDER BY created_at ASC`)
    .all();
  return rows.map(mapWakalaSimRouteRow);
}

export function upsertWakalaSimRoute(input: {
  id?: string;
  simPhone: string;
  label: string;
  branchId: string;
  defaultProvider: ProviderId;
  autoPost: boolean;
  active?: boolean;
}): WakalaSimRoute {
  return withDbTransaction(() => {
    const db = ensureDb();
    const simPhone = normalizeWakalaSimPhone(input.simPhone);
    if (!simPhone || simPhone.length < 4) {
      throw new Error('Weka namba halali ya laini au kifaa cha Wakala (mfano 0754XXXXXX).');
    }
    if (!ALL_PROVIDER_IDS.includes(input.defaultProvider)) {
      throw new Error('Mtandao au benki iliyochaguliwa si sahihi.');
    }
    const label = String(input.label || '').trim().slice(0, 80) || `${PROVIDER_NAMES[input.defaultProvider]} (${simPhone})`;
    const nowIso = new Date().toISOString();

    const existing = input.id
      ? (db.prepare(`SELECT * FROM wakala_sim_routes WHERE id = ?`).get(input.id) as any)
      : (db.prepare(`SELECT * FROM wakala_sim_routes WHERE sim_phone = ?`).get(simPhone) as any);

    if (existing) {
      db.prepare(`
        UPDATE wakala_sim_routes
        SET sim_phone = ?, label = ?, branch_id = ?, default_provider = ?, auto_post = ?, active = ?, updated_at = ?
        WHERE id = ?
      `).run(
        simPhone,
        label,
        input.branchId,
        input.defaultProvider,
        input.autoPost ? 1 : 0,
        input.active === false ? 0 : 1,
        nowIso,
        existing.id
      );
      const updated = db.prepare(`SELECT * FROM wakala_sim_routes WHERE id = ?`).get(existing.id);
      return mapWakalaSimRouteRow(updated);
    }

    const id = `sim-${crypto.randomUUID().slice(0, 12)}`;
    db.prepare(`
      INSERT INTO wakala_sim_routes (
        id, sim_phone, label, branch_id, default_provider, auto_post, active,
        last_seen_at, last_provider, total_events, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0, ?, ?)
    `).run(
      id,
      simPhone,
      label,
      input.branchId,
      input.defaultProvider,
      input.autoPost ? 1 : 0,
      input.active === false ? 0 : 1,
      nowIso,
      nowIso
    );
    const created = db.prepare(`SELECT * FROM wakala_sim_routes WHERE id = ?`).get(id);
    return mapWakalaSimRouteRow(created);
  });
}

export function deleteWakalaSimRoute(id: string): boolean {
  const db = ensureDb();
  const res = db.prepare(`DELETE FROM wakala_sim_routes WHERE id = ?`).run(id);
  return Number(res.changes || 0) > 0;
}

export function deleteWakalaSimRoutesBulk(routeIds: string[]): number {
  const ids = cleanBulkIds(routeIds);
  if (ids.length === 0) return 0;
  return withDbTransaction(() => {
    const db = ensureDb();
    const ph = ids.map(() => '?').join(',');
    const res = db.prepare(`DELETE FROM wakala_sim_routes WHERE id IN (${ph})`).run(...ids);
    return Number(res.changes || 0);
  });
}

export function listWakalaSmsInbox(opts?: {
  branchId?: string | null;
  status?: string | null;
  limit?: number;
}): WakalaSmsInboxItem[] {
  const db = ensureDb();
  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (opts?.branchId && opts.branchId !== 'ALL') {
    clauses.push(`branch_id = ?`);
    params.push(opts.branchId);
  }
  if (opts?.status && opts.status !== 'ALL') {
    clauses.push(`status = ?`);
    params.push(opts.status);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(200, Math.max(10, Number(opts?.limit || 80)));
  const rows = db
    .prepare(`SELECT * FROM wakala_sms_inbox ${whereSql} ORDER BY created_at DESC LIMIT ?`)
    .all(...params, limit);
  return rows.map(mapWakalaSmsInboxRow);
}

function mapProviderAliasToId(raw: string | undefined | null): ProviderId | null {
  const u = String(raw || '').trim().toUpperCase();
  if (!u) return null;
  if (u === 'M_PESA' || u === 'M-PESA' || u === 'MPESA' || u === 'VODACOM') return 'M_PESA';
  if (u === 'HALOPESA' || u === 'HALO_PESA' || u === 'HALOTEL') return 'HALOPESA';
  if (
    u === 'YAS_TIGO_PESA' ||
    u === 'TIGO_PESA' ||
    u === 'TIGOPESA' ||
    u === 'TIGO' ||
    u === 'MIXX' ||
    u === 'MIXX-YAS' ||
    u === 'MIXX_BY_YAS' ||
    u === 'YAS'
  ) {
    return 'YAS_TIGO_PESA';
  }
  if (u === 'AIRTEL_MONEY' || u === 'AIRTEL-MONEY' || u === 'AIRTEL') return 'AIRTEL_MONEY';
  if (u === 'NMB' || u === 'NMB_WAKALA') return 'NMB';
  if (u === 'CRDB' || u === 'CRDB_WAKALA' || u === 'SIMBANKING') return 'CRDB';
  return null;
}

function tryPostWakalaTransactionToMoneyLedger(
  state: AvalonAppState,
  params: {
    branchId: string;
    provider: ProviderId;
    type: TransactionType;
    amountTzs: number;
    estimatedCommissionTzs: number;
    reference: string;
    customerIdentifier: string;
    notes: string;
    actorId: string;
    actorName: string;
    actorRole: UserAccount['role'];
    deviceId: string;
  }
): { ok: true; tx: Transaction } | { ok: false; reason: string } {
  const branch = state.branches.find((b) => b.id === params.branchId);
  if (!branch) {
    return { ok: false, reason: `Tawi (${params.branchId}) halijapatikana kwenye Money Services.` };
  }

  const ref = normalizeWakalaRef(params.reference);
  if (ref.length < 4) {
    return { ok: false, reason: 'Namba ya muamala (Reference) haikupatikana au ni fupi mno.' };
  }
  if (!Number.isFinite(params.amountTzs) || params.amountTzs <= 0) {
    return { ok: false, reason: 'Kiasi cha muamala hakikupatikana kwenye SMS.' };
  }
  if (!isProviderAllowedForType(params.provider, params.type)) {
    return {
      ok: false,
      reason: `Aina ya muamala (${params.type}) haiendani na ${PROVIDER_NAMES[params.provider]}.`,
    };
  }

  const idemKey = `idem-${params.branchId}-${params.provider}-${ref}`;
  const isDuplicate = state.transactions.some(
    (t) =>
      t.idempotencyKey === idemKey ||
      (normalizeWakalaRef(t.reference) === ref && t.provider === params.provider)
  );
  if (isDuplicate) {
    return {
      ok: false,
      reason: `Muamala ${ref} (${PROVIDER_NAMES[params.provider]}) tayari upo kwenye Ledger.`,
    };
  }

  const bal = computeBranchBalances(branch, state.transactions, state.floatAdjustments);
  const cashDelta = getCashImpact(params.type, params.amountTzs);
  if (bal.currentCashTzs + cashDelta < 0) {
    return {
      ok: false,
      reason: `Salio la Cash la ${branch.name} (${formatTzs(bal.currentCashTzs)}) halitoshi kutoa ${formatTzs(params.amountTzs)}.`,
    };
  }

  const deltas = getTransactionProviderDeltas({
    type: params.type,
    provider: params.provider,
    amountTzs: params.amountTzs,
  });
  for (const d of deltas) {
    if (bal.providers[d.provider].currentBalanceTzs + d.delta < 0) {
      return {
        ok: false,
        reason: `Salio la Float ya ${PROVIDER_NAMES[d.provider]} kwenye ${branch.name} (${formatTzs(bal.providers[d.provider].currentBalanceTzs)}) halitoshi.`,
      };
    }
  }

  const nowIso = new Date().toISOString();
  const txRecord: Transaction = {
    id: `tx-${crypto.randomUUID()}`,
    idempotencyKey: idemKey,
    reference: ref,
    branchId: params.branchId,
    userId: params.actorId,
    userName: params.actorName,
    userRole: params.actorRole,
    deviceId: params.deviceId,
    type: params.type,
    provider: params.provider,
    amountTzs: Math.round(params.amountTzs),
    estimatedCommissionTzs: Math.max(0, Math.round(params.estimatedCommissionTzs)),
    confirmedProfitTzs: null,
    status: 'CONFIRMED',
    customerIdentifier: params.customerIdentifier.trim() || 'Wakala SMS',
    notes: params.notes.trim(),
    createdAt: nowIso,
    confirmedAt: nowIso,
    confirmedBy: params.actorName,
    syncStatus: 'SYNCED',
    syncedAt: nowIso,
  };

  state.transactions = [txRecord, ...state.transactions];
  state.auditLogs = [
    {
      id: `aud-${crypto.randomUUID()}`,
      timestamp: nowIso,
      userId: params.actorId,
      userName: params.actorName,
      userRole: params.actorRole,
      branchId: params.branchId,
      deviceId: params.deviceId,
      action: 'WAKALA_SMS_POSTED',
      summary: `Wakala SMS -> ${PROVIDER_NAMES[params.provider]} ${TRANSACTION_TYPE_LABELS[params.type]} ${formatTzs(params.amountTzs)} (Ref: ${ref})`,
      severity: 'INFO',
    },
    ...state.auditLogs,
  ];

  saveMoneyState(state);
  return { ok: true, tx: txRecord };
}

export function ingestWakalaSms(params: {
  rawText: string;
  receivedLine?: string;
  senderLabel?: string;
  hintProvider?: string;
  branchId?: string;
  forceAutoPost?: boolean;
}): {
  ignored: boolean;
  duplicate: boolean;
  autoPosted: boolean;
  reason?: string;
  item?: WakalaSmsInboxItem;
  postedTransaction?: Transaction;
} {
  return withDbTransaction(() => {
    const db = ensureDb();
    const rawText = String(params.rawText || '').trim();
    if (!rawText) {
      return { ignored: true, duplicate: false, autoPosted: false, reason: 'SMS tupu.' };
    }

    // Security policy: never store SMS containing OTP / PIN / Passwords
    if (containsSensitiveSecretPattern(rawText)) {
      return {
        ignored: true,
        duplicate: false,
        autoPosted: false,
        reason: 'Ujumbe una neno la siri / OTP / PIN — umezuiwa kwa usalama (Zero-PIN policy).',
      };
    }

    const normalizedSim = normalizeWakalaSimPhone(params.receivedLine || '');
    const simRouteRow = normalizedSim
      ? (db
          .prepare(`SELECT * FROM wakala_sim_routes WHERE sim_phone = ? AND active = 1`)
          .get(normalizedSim) as any)
      : undefined;
    const simRoute = simRouteRow ? mapWakalaSimRouteRow(simRouteRow) : null;

    const hintProv =
      mapProviderAliasToId(params.hintProvider) || simRoute?.defaultProvider || null;

    const combinedText =
      params.senderLabel && !rawText.toLowerCase().includes(params.senderLabel.toLowerCase())
        ? `From: ${params.senderLabel}\n${rawText}`
        : rawText;

    const parsed = parseAgentSmsText(
      combinedText,
      hintProv || 'M_PESA',
      hintProv === 'CRDB' || hintProv === 'NMB' ? 'BANK_DEPOSIT' : 'CASH_IN',
      hintProv
    );

    const effectiveProvider: ProviderId = parsed.provider || hintProv || 'M_PESA';
    const isBank = effectiveProvider === 'CRDB' || effectiveProvider === 'NMB';
    const effectiveTxType: TransactionType =
      parsed.txType && isProviderAllowedForType(effectiveProvider, parsed.txType)
        ? parsed.txType
        : isBank
        ? 'BANK_DEPOSIT'
        : 'CASH_IN';

    // Update SIM route health telemetry even if it was promo/OTP (without storing OTP text)
    const nowIso = new Date().toISOString();
    if (simRoute) {
      db.prepare(`
        UPDATE wakala_sim_routes
        SET last_seen_at = ?, last_provider = ?, total_events = COALESCE(total_events, 0) + 1, updated_at = ?
        WHERE id = ?
      `).run(nowIso, effectiveProvider, nowIso, simRoute.id);
    }

    if (parsed.isPromotionalOrOtp) {
      return {
        ignored: true,
        duplicate: false,
        autoPosted: false,
        reason: 'SMS ya matangazo/OTP imepuuzwa kiotomatiki.',
      };
    }

    const amountTzs = parsed.amountTzs && parsed.amountTzs > 0 ? Math.round(parsed.amountTzs) : 0;
    const ref = normalizeWakalaRef(parsed.reference);

    if (amountTzs <= 0 && !ref) {
      return {
        ignored: true,
        duplicate: false,
        autoPosted: false,
        reason: 'SMS haina kiasi wala namba ya muamala (si SMS ya muamala).',
      };
    }

    const smsHash = crypto
      .createHash('sha256')
      .update(`${effectiveProvider}|${ref || rawText.slice(0, 140)}|${amountTzs}`)
      .digest('hex')
      .slice(0, 32);

    const existingByHash = db
      .prepare(`SELECT * FROM wakala_sms_inbox WHERE sms_hash = ?`)
      .get(smsHash) as any;
    if (existingByHash) {
      return {
        ignored: false,
        duplicate: true,
        autoPosted: false,
        reason: 'SMS hii tayari ilishapokelewa awali.',
        item: mapWakalaSmsInboxRow(existingByHash),
      };
    }

    if (ref.length >= 4) {
      const existingByRef = db
        .prepare(`SELECT * FROM wakala_sms_inbox WHERE provider = ? AND reference = ? LIMIT 1`)
        .get(effectiveProvider, ref) as any;
      if (existingByRef) {
        return {
          ignored: false,
          duplicate: true,
          autoPosted: false,
          reason: `Muamala ${ref} wa ${PROVIDER_NAMES[effectiveProvider]} tayari upo kwenye Inbox.`,
          item: mapWakalaSmsInboxRow(existingByRef),
        };
      }
    }

    const state = getMoneyState();
    const resolvedBranchId =
      (params.branchId && state.branches.some((b) => b.id === params.branchId)
        ? params.branchId
        : undefined) ||
      (simRoute && state.branches.some((b) => b.id === simRoute.branchId)
        ? simRoute.branchId
        : undefined) ||
      state.branches[0]?.id ||
      'br-kariakoo';

    const commissionTzs =
      parsed.commissionTzs !== null
        ? parsed.commissionTzs
        : estimateCommissionTzs(effectiveTxType, effectiveProvider, amountTzs);

    const overallConfidence: 'HIGH' | 'MEDIUM' | 'LOW' = parsed.isSuspiciousPersonalSender
      ? 'LOW'
      : parsed.provider &&
        ref.length >= 5 &&
        amountTzs > 0 &&
        parsed.txTypeConfidence === 'HIGH'
      ? 'HIGH'
      : amountTzs > 0 && ref.length >= 4
      ? 'MEDIUM'
      : 'LOW';

    const shouldTryAutoPost =
      Boolean(params.forceAutoPost || simRoute?.autoPost) &&
      overallConfidence === 'HIGH' &&
      !parsed.isSuspiciousPersonalSender &&
      amountTzs > 0 &&
      ref.length >= 4;

    let status: WakalaSmsStatus = 'PENDING_REVIEW';
    let postedTx: Transaction | undefined;
    let errorNote: string | null = parsed.isSuspiciousPersonalSender
      ? parsed.suspiciousReason
      : null;

    if (shouldTryAutoPost) {
      const postRes = tryPostWakalaTransactionToMoneyLedger(state, {
        branchId: resolvedBranchId,
        provider: effectiveProvider,
        type: effectiveTxType,
        amountTzs,
        estimatedCommissionTzs: commissionTzs,
        reference: ref,
        customerIdentifier: parsed.customerIdentifier || 'Wakala SMS',
        notes: `Auto-captured SMS (${normalizedSim || simRoute?.label || 'Android Bridge'})`,
        actorId: 'system-wakala-bridge',
        actorName: simRoute ? `Wakala Bridge (${simRoute.label})` : 'Wakala SMS Bridge',
        actorRole: 'MANAGER',
        deviceId: normalizedSim ? `SIM-${normalizedSim}` : 'WAKALA-SMS-BRIDGE',
      });
      if (postRes.ok) {
        status = 'POSTED';
        postedTx = postRes.tx;
      } else {
        status = 'PENDING_REVIEW';
        errorNote = `Imewekwa kwenye mapitio: ${postRes.reason}`;
      }
    }

    const id = `wsms-${crypto.randomUUID().slice(0, 12)}`;
    const senderLabelFinal = (params.senderLabel || parsed.senderLabel || effectiveProvider).slice(0, 48);

    db.prepare(`
      INSERT INTO wakala_sms_inbox (
        id, provider, tx_type, amount_tzs, commission_tzs, reference, customer_identifier,
        received_line, branch_id, sender_label, raw_text, confidence, status,
        posted_transaction_id, error_note, sms_hash, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      effectiveProvider,
      effectiveTxType,
      amountTzs,
      commissionTzs,
      ref,
      parsed.customerIdentifier || '',
      normalizedSim || '',
      resolvedBranchId,
      senderLabelFinal,
      rawText.slice(0, 1200),
      overallConfidence,
      status,
      postedTx?.id || null,
      errorNote,
      smsHash,
      nowIso,
      nowIso
    );

    const saved = mapWakalaSmsInboxRow(
      db.prepare(`SELECT * FROM wakala_sms_inbox WHERE id = ?`).get(id)
    );

    return {
      ignored: false,
      duplicate: false,
      autoPosted: Boolean(postedTx),
      item: saved,
      postedTransaction: postedTx,
    };
  });
}

export function approveAndPostWakalaSms(
  inboxId: string,
  actor: { id: string; name: string; role: UserAccount['role']; deviceId: string; branchId?: string | null },
  overrides?: {
    branchId?: string;
    provider?: ProviderId;
    type?: TransactionType;
    amountTzs?: number;
    estimatedCommissionTzs?: number;
    reference?: string;
    customerIdentifier?: string;
    notes?: string;
  }
): { item: WakalaSmsInboxItem; tx: Transaction } {
  return withDbTransaction(() => {
    const db = ensureDb();
    const row = db.prepare(`SELECT * FROM wakala_sms_inbox WHERE id = ?`).get(inboxId) as any;
    if (!row) {
      throw new Error('SMS hiyo ya Wakala haikupatikana.');
    }
    const existing = mapWakalaSmsInboxRow(row);
    if (existing.status === 'POSTED' && existing.postedTransactionId) {
      throw new Error('SMS hii tayari imesharikodiwa kwenye Ledger.');
    }

    const branchId =
      actor.role === 'OWNER'
        ? overrides?.branchId || existing.branchId
        : actor.branchId || existing.branchId;

    if (actor.role !== 'OWNER' && branchId !== actor.branchId) {
      throw new Error('Huna ruhusa ya kurikodi muamala kwa tawi jingine.');
    }

    const provider = overrides?.provider || existing.provider;
    const txType = overrides?.type || existing.txType;
    const amountTzs =
      overrides?.amountTzs !== undefined ? Math.round(Number(overrides.amountTzs)) : existing.amountTzs;
    const commissionTzs =
      overrides?.estimatedCommissionTzs !== undefined
        ? Math.max(0, Math.round(Number(overrides.estimatedCommissionTzs)))
        : existing.commissionTzs;
    const reference = overrides?.reference !== undefined ? overrides.reference : existing.reference;
    const customerIdentifier =
      overrides?.customerIdentifier !== undefined
        ? overrides.customerIdentifier
        : existing.customerIdentifier;
    const notes =
      overrides?.notes !== undefined
        ? overrides.notes
        : `Imethibitishwa kutoka Wakala SMS (${existing.receivedLine || existing.senderLabel})`;

    if (containsSensitiveSecretPattern(`${reference} ${customerIdentifier} ${notes}`)) {
      throw new Error('Usiweke PIN, OTP au neno la siri kwenye maelezo ya muamala.');
    }

    const state = getMoneyState();
    const postRes = tryPostWakalaTransactionToMoneyLedger(state, {
      branchId,
      provider,
      type: txType,
      amountTzs,
      estimatedCommissionTzs: commissionTzs,
      reference,
      customerIdentifier: customerIdentifier || 'Wakala SMS',
      notes,
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      deviceId: actor.deviceId,
    });

    if (!postRes.ok) {
      throw new Error(postRes.reason);
    }

    const nowIso = new Date().toISOString();
    db.prepare(`
      UPDATE wakala_sms_inbox
      SET status = 'POSTED',
          provider = ?,
          tx_type = ?,
          amount_tzs = ?,
          commission_tzs = ?,
          reference = ?,
          branch_id = ?,
          posted_transaction_id = ?,
          error_note = NULL,
          updated_at = ?
      WHERE id = ?
    `).run(
      provider,
      txType,
      amountTzs,
      commissionTzs,
      normalizeWakalaRef(reference),
      branchId,
      postRes.tx.id,
      nowIso,
      inboxId
    );

    const updatedItem = mapWakalaSmsInboxRow(
      db.prepare(`SELECT * FROM wakala_sms_inbox WHERE id = ?`).get(inboxId)
    );
    return { item: updatedItem, tx: postRes.tx };
  });
}

export function dismissWakalaSms(inboxId: string, reason?: string): WakalaSmsInboxItem | null {
  const db = ensureDb();
  const row = db.prepare(`SELECT * FROM wakala_sms_inbox WHERE id = ?`).get(inboxId) as any;
  if (!row) return null;
  const nowIso = new Date().toISOString();
  db.prepare(`
    UPDATE wakala_sms_inbox
    SET status = 'IGNORED', error_note = COALESCE(?, error_note), updated_at = ?
    WHERE id = ? AND status != 'POSTED'
  `).run(reason ? reason.slice(0, 180) : null, nowIso, inboxId);
  const updated = db.prepare(`SELECT * FROM wakala_sms_inbox WHERE id = ?`).get(inboxId);
  return updated ? mapWakalaSmsInboxRow(updated) : null;
}

export interface WebPushVapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface WebPushSubscriptionRecord {
  endpoint: string;
  userId: string;
  sid: string | null;
  subscriptionJson: string;
  userAgent: string;
  createdAt: string;
  updatedAt: string;
}

export function getOrCreateWebPushVapidConfig(
  generateKeys: () => { publicKey: string; privateKey: string }
): WebPushVapidConfig {
  const db = ensureDb();
  const existing = db
    .prepare(`SELECT public_key, private_key, subject FROM web_push_config WHERE id = 1`)
    .get() as { public_key: string; private_key: string; subject: string } | undefined;
  if (existing && existing.public_key && existing.private_key) {
    return {
      publicKey: existing.public_key,
      privateKey: existing.private_key,
      subject: existing.subject || 'mailto:avalonpossystem@gmail.com',
    };
  }
  const keys = generateKeys();
  const subject = 'mailto:avalonpossystem@gmail.com';
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT OR REPLACE INTO web_push_config (id, public_key, private_key, subject, created_at)
     VALUES (1, ?, ?, ?, ?)`
  ).run(keys.publicKey, keys.privateKey, subject, nowIso);
  return {
    publicKey: keys.publicKey,
    privateKey: keys.privateKey,
    subject,
  };
}

export function upsertWebPushSubscription(params: {
  endpoint: string;
  userId: string;
  sid: string | null;
  subscriptionJson: string;
  userAgent?: string;
}): void {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  db.prepare(`
    INSERT INTO web_push_subscriptions (
      endpoint, user_id, sid, subscription_json, user_agent, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET
      user_id = excluded.user_id,
      sid = excluded.sid,
      subscription_json = excluded.subscription_json,
      user_agent = excluded.user_agent,
      updated_at = excluded.updated_at
  `).run(
    params.endpoint,
    params.userId,
    params.sid,
    params.subscriptionJson,
    (params.userAgent || '').slice(0, 240),
    nowIso,
    nowIso
  );
}

export function deleteWebPushSubscription(endpoint: string, userId?: string): void {
  const db = ensureDb();
  if (userId) {
    db.prepare(`DELETE FROM web_push_subscriptions WHERE endpoint = ? AND user_id = ?`).run(
      endpoint,
      userId
    );
  } else {
    db.prepare(`DELETE FROM web_push_subscriptions WHERE endpoint = ?`).run(endpoint);
  }
}

export function listWebPushSubscriptionsForUser(
  userId: string,
  targetSid?: string | null
): WebPushSubscriptionRecord[] {
  const db = ensureDb();
  const rows = (
    targetSid
      ? db
          .prepare(
            `SELECT * FROM web_push_subscriptions WHERE user_id = ? AND (sid = ? OR sid IS NULL) ORDER BY updated_at DESC`
          )
          .all(userId, targetSid)
      : db
          .prepare(
            `SELECT * FROM web_push_subscriptions WHERE user_id = ? ORDER BY updated_at DESC`
          )
          .all(userId)
  ) as Array<{
    endpoint: string;
    user_id: string;
    sid: string | null;
    subscription_json: string;
    user_agent: string;
    created_at: string;
    updated_at: string;
  }>;
  return rows.map((r) => ({
    endpoint: r.endpoint,
    userId: r.user_id,
    sid: r.sid,
    subscriptionJson: r.subscription_json,
    userAgent: r.user_agent,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

// ============================================================================
// OWNER MASTER EMPLOYMENT CONTRACTS & LOSS / LEGAL RECOVERY LEDGER
// ============================================================================

export function buildDefaultEmploymentContractTemplate(): EmploymentContractTemplate {
  return {
    companyLegalName: 'AVALON INVESTMENT',
    companyRegistrationNote: 'Mmiliki wa Biashara, Wakala wa Fedha, POS & Miradi ya Huduma Tanzania',
    employerRepresentativeTitle: 'Mkurugenzi & Mmiliki (Managing Director & Owner)',
    jurisdictionCity: 'Dar es Salaam, Tanzania',
    governingLawTextSw:
      'Mkataba huu unasimamiwa na Sheria ya Ajira na Mahusiano Kazini, Sura ya 366 (Employment and Labour Relations Act, Cap. 366), Kanuni ya Adhabu (Cap. 16), Sheria ya Makosa ya Mtandao (2015), na Sheria ya Mikataba (Cap. 345) za Jamhuri ya Muungano wa Tanzania.',
    governingLawTextEn:
      'This Agreement is governed by the Employment and Labour Relations Act (Cap. 366), the Penal Code (Cap. 16), the Cybercrimes Act (2015), and the Law of Contract Act (Cap. 345) of the United Republic of Tanzania.',
    defaultProbationMonths: 3,
    defaultNoticeDays: 28,
    defaultMaxMonthlyDeductionPct: 33,
    defaultEmployerSignatureDataUrl: null,
    updatedAt: new Date().toISOString(),
    clauses: [
      {
        id: 'cl-scope',
        number: '1',
        titleSw: 'Upeo wa Ajira & Kazi Yoyote ya Mwajiri',
        titleEn: 'Scope of Employment Across Any Employer Venture',
        bodySw:
          'Mwajiri anamwajiri Mfanyakazi kufanya kazi katika tawi, duka, mradi au biashara yoyote iliyoanzishwa au itakayoanzishwa na Mwajiri (ikiwemo Wakala wa Fedha, Duka/POS, Hotspot Wi-Fi, Usafirishaji, au mradi mwingine wowote uliotajwa kwenye jedwali la mkataba huu) kwa uaminifu, bidii, na uadilifu wa hali ya juu.',
        bodyEn:
          'The Employer engages the Employee to serve diligently and faithfully in the designated business, branch, shop, agency outlet, Wi-Fi hotspot, or any existing or newly launched venture specified in this contract schedule.',
      },
      {
        id: 'cl-custody',
        number: '2',
        titleSw: 'Utunzaji wa Fedha, Float, Stoki, Vocha & Mali za Kazi',
        titleEn: 'Safekeeping of Cash, Float, Inventory, Vouchers & Assets',
        bodySw:
          'Mfanyakazi atakuwa na wajibu wa moja kwa moja kutunza fedha taslimu (Cash Vault/Drawer), salio la simu na benki (Float), bidhaa za stoo, vocha za Wi-Fi, mashine za POS, na vifaa vyote atakavyokabidhiwa. Hairuhusiwi kuchanganya fedha za biashara na matumizi binafsi, kutoa mikopo isiyoidhinishwa, au kufanya miamala/mauzo bila kumbukumbu za mfumo.',
        bodyEn:
          'The Employee is strictly accountable for all cash, mobile/bank floats, stock, Wi-Fi vouchers, POS hardware, and company assets entrusted to them. Mixing business funds with personal funds, issuing unauthorized credit, or bypassing official system logs is strictly prohibited.',
      },
      {
        id: 'cl-deduction',
        number: '3',
        titleSw: 'Ridhaa ya Maandishi ya Kufidia Hasara Kupitia Mshahara (ELRA Cap. 366 Kifungu cha 28)',
        titleEn: 'Written Consent for Loss Recovery via Salary Deduction (ELRA Cap. 366 s. 28)',
        bodySw:
          'Mfanyakazi anakubali kwa hiari na kwa maandishi kuwa endapo kwa makosa ya uzembe mkubwa (gross negligence), upotevu usioelezeka, upungufu wa hesabu (shortage) kwenye zamu yake, uharibifu wa makusudi wa vifaa, au ukiukwaji wa taratibu za kazi atasababisha hasara iliyothibitishwa kwa ukaguzi (audit), Mwajiri anayo haki kisheria kukata kiasi hicho cha hasara kutoka kwenye mshahara wake wa mwezi hadi hasara yote itakapofidiwa, kwa kuzingatia ukomo wa makato wa Sheria za Kazi Tanzania (isipozidi theluthi moja 1/3 ya mshahara wa mwezi kwa kila awamu au kwa makubaliano ya ziada ya maandishi).',
        bodyEn:
          'Pursuant to Section 28 of the Employment and Labour Relations Act (Cap. 366), the Employee voluntarily consents in writing that where verified negligence, unexplained cash/float/stock shortage, unauthorized voucher issuance, or willful asset damage during their shift causes proven financial loss, the Employer may deduct the verified loss from the Employee’s monthly salary in lawful installments (not exceeding statutory monthly deduction caps unless otherwise settled in writing) until recovered in full.',
      },
      {
        id: 'cl-legal',
        number: '4',
        titleSw: 'Hatua za Kisheria, Polisi & Mahakama za Tanzania',
        titleEn: 'Legal Escalation, Tanzania Police & Courts of Law',
        bodySw:
          'Endapo hasara au kosa la Mfanyakazi linahusisha wizi, ubadhirifu (theft by servant), kughushi nyaraka/risiti, udanganyifu wa kielektroniki/mifumo, kutoroka na mali au fedha, au endapo kiasi cha hasara kinazidi uwezo wa kufidiwa kupitia mshahara, Mwajiri anayo haki kamili ya kuwasilisha shauri mbele ya Jeshi la Polisi Tanzania (kwa uchunguzi na mashtaka ya jinai chini ya Kanuni ya Adhabu Sura ya 16 na Cybercrimes Act 2015), Tume ya Usuluhishi na Uamuzi (CMA), na Mahakama zenye mamlaka katika Jamhuri ya Muungano wa Tanzania dhidi ya Mfanyakazi na/au Mdhamini wake bila kuathiri haki ya kudai fidia ya madai.',
        bodyEn:
          'Where loss or misconduct involves theft by servant, embezzlement, forgery of receipts/records, cyber/system fraud, absconding with company property, or loss exceeding recoverable wages, the Employer reserves the unrestricted right to institute criminal and civil proceedings before the Tanzania Police Force (Penal Code Cap. 16 & Cybercrimes Act 2015), the Commission for Mediation and Arbitration (CMA), and competent Courts of Tanzania against the Employee and/or Guarantor.',
      },
      {
        id: 'cl-guarantor',
        number: '5',
        titleSw: 'Usiri wa Biashara, Mdhamini & Kusitisha Mkataba',
        titleEn: 'Confidentiality, Guarantor Undertaking & Termination',
        bodySw:
          'Mfanyakazi atatunza siri zote za biashara, wateja, namba za siri na bei za Mwajiri wakati wote wa ajira na baada ya kuondoka. Mkataba huu unaweza kusitishwa kwa notisi ya maandishi ya siku 28 (au siku 7 wakati wa majaribio) au mara moja (summary dismissal) kwa utovu mkubwa wa nidhamu kulingana na Kanuni za Sheria ya Ajira Tanzania. Mdhamini aliyetajwa anathibitisha kumfahamu Mfanyakazi na anawajibika kutoa ushirikiano na dhamana pale upotevu au utoro unapotokea.',
        bodyEn:
          'The Employee shall keep all trade secrets, customer lists, pricing, and system credentials strictly confidential during and after employment. Termination shall follow statutory notice under ELRA Cap. 366 (or summary dismissal for gross misconduct after a fair hearing). The named Guarantor confirms responsibility to assist and stand surety should default or absconding occur.',
      },
    ],
  };
}

export function getEmploymentContractTemplate(): EmploymentContractTemplate {
  const db = ensureDb();
  const row = db
    .prepare(`SELECT payload_json, updated_at FROM employment_contract_template WHERE id = 1`)
    .get() as { payload_json: string; updated_at: string } | undefined;
  if (!row) {
    const def = buildDefaultEmploymentContractTemplate();
    db.prepare(
      `INSERT OR IGNORE INTO employment_contract_template (id, payload_json, updated_at) VALUES (1, ?, ?)`
    ).run(JSON.stringify(def), def.updatedAt);
    return def;
  }
  try {
    const parsed = JSON.parse(row.payload_json) as EmploymentContractTemplate;
    return {
      ...buildDefaultEmploymentContractTemplate(),
      ...parsed,
      clauses:
        Array.isArray(parsed.clauses) && parsed.clauses.length > 0
          ? parsed.clauses
          : buildDefaultEmploymentContractTemplate().clauses,
      updatedAt: row.updated_at || parsed.updatedAt,
    };
  } catch {
    return buildDefaultEmploymentContractTemplate();
  }
}

export function updateEmploymentContractTemplate(
  next: EmploymentContractTemplate
): EmploymentContractTemplate {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  const normalized: EmploymentContractTemplate = {
    ...next,
    updatedAt: nowIso,
  };
  db.prepare(
    `INSERT OR REPLACE INTO employment_contract_template (id, payload_json, updated_at) VALUES (1, ?, ?)`
  ).run(JSON.stringify(normalized), nowIso);
  return normalized;
}

export function listEmploymentContracts(): EmploymentContract[] {
  const db = ensureDb();
  const rows = db
    .prepare(`SELECT payload_json FROM employment_contracts ORDER BY updated_at DESC`)
    .all() as Array<{ payload_json: string }>;
  const out: EmploymentContract[] = [];
  for (const r of rows) {
    try {
      out.push(JSON.parse(r.payload_json) as EmploymentContract);
    } catch {
      // Skip malformed row
    }
  }
  return out;
}

export function getEmploymentContractById(id: string): EmploymentContract | null {
  const db = ensureDb();
  const row = db
    .prepare(`SELECT payload_json FROM employment_contracts WHERE id = ?`)
    .get(id) as { payload_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.payload_json) as EmploymentContract;
  } catch {
    return null;
  }
}

export function upsertEmploymentContract(contract: EmploymentContract): EmploymentContract {
  const db = ensureDb();
  db.prepare(`
    INSERT INTO employment_contracts (
      id, contract_number, employee_user_id, venture_name, job_title,
      employee_name, employee_phone, status, created_at, updated_at, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      contract_number = excluded.contract_number,
      employee_user_id = excluded.employee_user_id,
      venture_name = excluded.venture_name,
      job_title = excluded.job_title,
      employee_name = excluded.employee_name,
      employee_phone = excluded.employee_phone,
      status = excluded.status,
      updated_at = excluded.updated_at,
      payload_json = excluded.payload_json
  `).run(
    contract.id,
    contract.contractNumber,
    contract.employeeUserId || null,
    contract.ventureName,
    contract.jobTitle,
    contract.employeeName,
    contract.employeePhone || '',
    contract.status,
    contract.createdAt,
    contract.updatedAt,
    JSON.stringify(contract)
  );
  return contract;
}

export function deleteEmploymentContract(id: string): boolean {
  const db = ensureDb();
  const res = db.prepare(`DELETE FROM employment_contracts WHERE id = ?`).run(id);
  return Number(res.changes || 0) > 0;
}

export function listContractLossIncidents(): ContractLossIncident[] {
  const db = ensureDb();
  const rows = db
    .prepare(`SELECT payload_json FROM employment_loss_incidents ORDER BY created_at DESC`)
    .all() as Array<{ payload_json: string }>;
  const out: ContractLossIncident[] = [];
  for (const r of rows) {
    try {
      out.push(JSON.parse(r.payload_json) as ContractLossIncident);
    } catch {
      // Skip malformed row
    }
  }
  return out;
}

export function getContractLossIncidentById(id: string): ContractLossIncident | null {
  const db = ensureDb();
  const row = db
    .prepare(`SELECT payload_json FROM employment_loss_incidents WHERE id = ?`)
    .get(id) as { payload_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.payload_json) as ContractLossIncident;
  } catch {
    return null;
  }
}

export function upsertContractLossIncident(
  incident: ContractLossIncident
): ContractLossIncident {
  const db = ensureDb();
  db.prepare(`
    INSERT INTO employment_loss_incidents (
      id, contract_id, status, incident_date, created_at, updated_at, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      status = excluded.status,
      incident_date = excluded.incident_date,
      updated_at = excluded.updated_at,
      payload_json = excluded.payload_json
  `).run(
    incident.id,
    incident.contractId,
    incident.status,
    incident.incidentDate,
    incident.createdAt,
    incident.updatedAt,
    JSON.stringify(incident)
  );
  return incident;
}

export function deleteContractLossIncident(id: string): boolean {
  const db = ensureDb();
  const res = db.prepare(`DELETE FROM employment_loss_incidents WHERE id = ?`).run(id);
  return Number(res.changes || 0) > 0;
}

// ============================================================================
// STATIONERY PRINT WATCHER (WINDOWS PC AGENT & PAGE AUDIT)
// ============================================================================

function mapPrintWatcherDeviceRow(r: any): PrintWatcherDevice {
  return {
    id: String(r.id),
    businessId: String(r.business_id),
    branchId: String(r.branch_id || 'ALL'),
    name: String(r.name),
    printerFilter: String(r.printer_filter || ''),
    tokenPrefix: String(r.token_prefix || ''),
    pricePerBwPageTzs: Number(r.price_per_bw_page_tzs || 300),
    pricePerColorPageTzs: Number(r.price_per_color_page_tzs || 500),
    active: Number(r.active ?? 1) === 1,
    lastSeenAt: r.last_seen_at ? String(r.last_seen_at) : null,
    lastIp: r.last_ip ? String(r.last_ip) : null,
    lastHostname: r.last_hostname ? String(r.last_hostname) : null,
    createdByName: String(r.created_by_name || ''),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapPrintWatcherJobRow(r: any): PrintWatcherJob {
  return {
    id: String(r.id),
    deviceId: String(r.device_id),
    deviceName: String(r.device_name || ''),
    businessId: String(r.business_id),
    branchId: String(r.branch_id || 'ALL'),
    externalJobId: String(r.external_job_id || ''),
    dedupKey: String(r.dedup_key),
    documentName: String(r.document_name || ''),
    printerName: String(r.printer_name || ''),
    pcUser: String(r.pc_user || ''),
    pagesPrinted: Number(r.pages_printed || 1),
    copies: Number(r.copies || 1),
    totalPages: Number(r.total_pages || 1),
    isColor: Number(r.is_color || 0) === 1,
    unitPriceTzs: Number(r.unit_price_tzs || 0),
    expectedRevenueTzs: Number(r.expected_revenue_tzs || 0),
    status: (r.status || 'UNBILLED') as PrintWatcherJobStatus,
    posSaleId: r.pos_sale_id ? String(r.pos_sale_id) : null,
    notes: String(r.notes || ''),
    printedAt: String(r.printed_at),
    createdAt: String(r.created_at),
  };
}

export function listPrintWatcherDevices(businessId?: string): PrintWatcherDevice[] {
  const db = ensureDb();
  const rows = businessId
    ? (db
        .prepare(
          `SELECT * FROM print_watcher_devices WHERE business_id = ? ORDER BY created_at DESC`
        )
        .all(businessId) as any[])
    : (db
        .prepare(`SELECT * FROM print_watcher_devices ORDER BY created_at DESC`)
        .all() as any[]);
  return rows.map(mapPrintWatcherDeviceRow);
}

export function getPrintWatcherDeviceById(id: string): PrintWatcherDevice | null {
  const db = ensureDb();
  const row = db
    .prepare(`SELECT * FROM print_watcher_devices WHERE id = ?`)
    .get(id) as any;
  return row ? mapPrintWatcherDeviceRow(row) : null;
}

export function findPrintWatcherDeviceWithHashByTokenHash(
  tokenHash: string
): (PrintWatcherDevice & { agentTokenHash: string }) | null {
  const db = ensureDb();
  const row = db
    .prepare(`SELECT * FROM print_watcher_devices WHERE agent_token_hash = ?`)
    .get(tokenHash) as any;
  if (!row) return null;
  return {
    ...mapPrintWatcherDeviceRow(row),
    agentTokenHash: String(row.agent_token_hash),
  };
}

export function createPrintWatcherDevice(
  device: PrintWatcherDevice & { agentTokenHash: string }
): PrintWatcherDevice {
  const db = ensureDb();
  db.prepare(`
    INSERT INTO print_watcher_devices (
      id, business_id, branch_id, name, printer_filter, agent_token_hash, token_prefix,
      price_per_bw_page_tzs, price_per_color_page_tzs, active,
      last_seen_at, last_ip, last_hostname, created_by_name, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    device.id,
    device.businessId,
    device.branchId,
    device.name,
    device.printerFilter,
    device.agentTokenHash,
    device.tokenPrefix,
    device.pricePerBwPageTzs,
    device.pricePerColorPageTzs,
    device.active ? 1 : 0,
    device.lastSeenAt,
    device.lastIp,
    device.lastHostname,
    device.createdByName,
    device.createdAt,
    device.updatedAt
  );
  return getPrintWatcherDeviceById(device.id)!;
}

export function updatePrintWatcherDevice(
  id: string,
  patch: Partial<{
    name: string;
    branchId: string;
    printerFilter: string;
    pricePerBwPageTzs: number;
    pricePerColorPageTzs: number;
    active: boolean;
    agentTokenHash: string;
    tokenPrefix: string;
  }>
): PrintWatcherDevice | null {
  const db = ensureDb();
  const existing = db
    .prepare(`SELECT * FROM print_watcher_devices WHERE id = ?`)
    .get(id) as any;
  if (!existing) return null;
  const nowIso = new Date().toISOString();
  db.prepare(`
    UPDATE print_watcher_devices
    SET name = ?, branch_id = ?, printer_filter = ?, price_per_bw_page_tzs = ?,
        price_per_color_page_tzs = ?, active = ?, agent_token_hash = ?,
        token_prefix = ?, updated_at = ?
    WHERE id = ?
  `).run(
    patch.name ?? existing.name,
    patch.branchId ?? existing.branch_id,
    patch.printerFilter ?? existing.printer_filter,
    patch.pricePerBwPageTzs ?? existing.price_per_bw_page_tzs,
    patch.pricePerColorPageTzs ?? existing.price_per_color_page_tzs,
    patch.active !== undefined ? (patch.active ? 1 : 0) : existing.active,
    patch.agentTokenHash ?? existing.agent_token_hash,
    patch.tokenPrefix ?? existing.token_prefix,
    nowIso,
    id
  );
  return getPrintWatcherDeviceById(id);
}

export function touchPrintWatcherDeviceSeen(
  deviceId: string,
  ip: string | null,
  hostname: string | null
): void {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  db.prepare(`
    UPDATE print_watcher_devices
    SET last_seen_at = ?,
        last_ip = COALESCE(?, last_ip),
        last_hostname = COALESCE(?, last_hostname),
        updated_at = ?
    WHERE id = ?
  `).run(nowIso, ip, hostname, nowIso, deviceId);
}

export function deletePrintWatcherDevice(id: string): boolean {
  const db = ensureDb();
  const res = db.prepare(`DELETE FROM print_watcher_devices WHERE id = ?`).run(id);
  return Number(res.changes || 0) > 0;
}

export function listPrintWatcherJobs(params: {
  businessId?: string;
  deviceId?: string;
  limit?: number;
}): PrintWatcherJob[] {
  const db = ensureDb();
  const limit = Math.min(500, Math.max(10, Number(params.limit || 200)));
  if (params.businessId && params.deviceId) {
    const rows = db
      .prepare(
        `SELECT * FROM print_watcher_jobs WHERE business_id = ? AND device_id = ? ORDER BY printed_at DESC LIMIT ?`
      )
      .all(params.businessId, params.deviceId, limit) as any[];
    return rows.map(mapPrintWatcherJobRow);
  }
  if (params.businessId) {
    const rows = db
      .prepare(
        `SELECT * FROM print_watcher_jobs WHERE business_id = ? ORDER BY printed_at DESC LIMIT ?`
      )
      .all(params.businessId, limit) as any[];
    return rows.map(mapPrintWatcherJobRow);
  }
  const rows = db
    .prepare(`SELECT * FROM print_watcher_jobs ORDER BY printed_at DESC LIMIT ?`)
    .all(limit) as any[];
  return rows.map(mapPrintWatcherJobRow);
}

export function getPrintWatcherJobById(id: string): PrintWatcherJob | null {
  const db = ensureDb();
  const row = db
    .prepare(`SELECT * FROM print_watcher_jobs WHERE id = ?`)
    .get(id) as any;
  return row ? mapPrintWatcherJobRow(row) : null;
}

export function insertPrintWatcherJobIdempotent(
  job: PrintWatcherJob
): { inserted: boolean; job: PrintWatcherJob } {
  const db = ensureDb();
  const res = db.prepare(`
    INSERT INTO print_watcher_jobs (
      id, device_id, device_name, business_id, branch_id, external_job_id, dedup_key,
      document_name, printer_name, pc_user, pages_printed, copies, total_pages,
      is_color, unit_price_tzs, expected_revenue_tzs, status, pos_sale_id, notes,
      printed_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(dedup_key) DO NOTHING
  `).run(
    job.id,
    job.deviceId,
    job.deviceName,
    job.businessId,
    job.branchId,
    job.externalJobId,
    job.dedupKey,
    job.documentName,
    job.printerName,
    job.pcUser,
    job.pagesPrinted,
    job.copies,
    job.totalPages,
    job.isColor ? 1 : 0,
    job.unitPriceTzs,
    job.expectedRevenueTzs,
    job.status,
    job.posSaleId,
    job.notes,
    job.printedAt,
    job.createdAt
  );
  if (Number(res.changes || 0) > 0) {
    return { inserted: true, job };
  }
  const existing = db
    .prepare(`SELECT * FROM print_watcher_jobs WHERE dedup_key = ?`)
    .get(job.dedupKey) as any;
  return { inserted: false, job: mapPrintWatcherJobRow(existing) };
}

export function updatePrintWatcherJobStatus(
  id: string,
  status: PrintWatcherJobStatus,
  posSaleId?: string | null,
  notes?: string
): PrintWatcherJob | null {
  const db = ensureDb();
  const existing = getPrintWatcherJobById(id);
  if (!existing) return null;
  db.prepare(`
    UPDATE print_watcher_jobs
    SET status = ?,
        pos_sale_id = COALESCE(?, pos_sale_id),
        notes = COALESCE(?, notes)
    WHERE id = ?
  `).run(status, posSaleId ?? null, notes ?? null, id);
  return getPrintWatcherJobById(id);
}

export function bulkMarkPrintWatcherJobsReconciled(
  businessId: string,
  jobIds: string[],
  note?: string
): number {
  const db = ensureDb();
  if (jobIds.length === 0) return 0;
  let updatedCount = 0;
  const stmt = db.prepare(`
    UPDATE print_watcher_jobs
    SET status = 'BILLED',
        notes = CASE WHEN ? != '' THEN ? ELSE notes END
    WHERE id = ? AND business_id = ? AND status = 'UNBILLED'
  `);
  const safeNote = (note || '').slice(0, 180);
  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const jid of jobIds) {
      const res = stmt.run(safeNote, safeNote, jid, businessId);
      updatedCount += Number(res.changes || 0);
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return updatedCount;
}

// ============================================================================
// PUBLIC JOB APPLICATIONS & OWNER HIRING INBOX
// ============================================================================

export function listJobApplications(): JobApplicationRecord[] {
  const db = ensureDb();
  const rows = db
    .prepare(`SELECT payload_json FROM job_applications ORDER BY created_at DESC`)
    .all() as Array<{ payload_json: string }>;
  const out: JobApplicationRecord[] = [];
  for (const r of rows) {
    try {
      out.push(JSON.parse(r.payload_json) as JobApplicationRecord);
    } catch {
      // Skip malformed row
    }
  }
  return out;
}

export function getJobApplicationById(id: string): JobApplicationRecord | null {
  const db = ensureDb();
  const row = db
    .prepare(`SELECT payload_json FROM job_applications WHERE id = ?`)
    .get(id) as { payload_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.payload_json) as JobApplicationRecord;
  } catch {
    return null;
  }
}

export function getJobApplicationByReference(
  referenceCode: string
): JobApplicationRecord | null {
  const db = ensureDb();
  const normalized = referenceCode.trim().toUpperCase();
  if (!normalized) return null;
  const row = db
    .prepare(`SELECT payload_json FROM job_applications WHERE reference_code = ?`)
    .get(normalized) as { payload_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.payload_json) as JobApplicationRecord;
  } catch {
    return null;
  }
}

export function upsertJobApplication(
  application: JobApplicationRecord
): JobApplicationRecord {
  const db = ensureDb();
  db.prepare(`
    INSERT INTO job_applications (
      id, reference_code, full_name, phone, id_type, id_number,
      position_applied, preferred_location, guarantor_name, guarantor_phone,
      status, created_at, updated_at, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      full_name = excluded.full_name,
      phone = excluded.phone,
      id_type = excluded.id_type,
      id_number = excluded.id_number,
      position_applied = excluded.position_applied,
      preferred_location = excluded.preferred_location,
      guarantor_name = excluded.guarantor_name,
      guarantor_phone = excluded.guarantor_phone,
      status = excluded.status,
      updated_at = excluded.updated_at,
      payload_json = excluded.payload_json
  `).run(
    application.id,
    application.referenceCode,
    application.fullName,
    application.phone,
    application.idType,
    application.idNumber,
    application.positionApplied,
    application.preferredLocation,
    application.guarantorName,
    application.guarantorPhone,
    application.status,
    application.createdAt,
    application.updatedAt,
    JSON.stringify(application)
  );
  return application;
}

export function deleteJobApplication(id: string): boolean {
  const db = ensureDb();
  const res = db.prepare(`DELETE FROM job_applications WHERE id = ?`).run(id);
  return Number(res.changes || 0) > 0;
}

export type AvalonPayMode = 'PRE_LICENSED' | 'LICENSED_LIVE';

export interface AvalonPaySettingsRecord {
  mode: AvalonPayMode;
  isRegistered: boolean;
  licenseRef: string;
  trustBankName: string;
  trustAccountRef: string;
  activatedBy: string | null;
  activatedAt: string | null;
  updatedAt: string;
}

export interface AvalonPayPublicAccountRecord {
  id: string;
  accountNo: string;
  fullName: string;
  phone: string;
  nidaNumber: string;
  passportPhotoUrl: string;
  nidaPhotoUrl: string;
  balanceTzs: number;
  status: 'TRIAL' | 'ACTIVE' | 'FROZEN';
  createdAt: string;
  updatedAt: string;
}

export interface AvalonPayAuditRecord {
  id: string;
  actor: string;
  action: string;
  summary: string;
  createdAt: string;
}

export function getAvalonPaySettings(): AvalonPaySettingsRecord {
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT mode, license_ref, trust_bank_name, trust_account_ref, activated_by, activated_at, updated_at
       FROM avalon_pay_settings WHERE id = 'default'`
    )
    .get() as Record<string, unknown> | undefined;
  if (!row) {
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT OR IGNORE INTO avalon_pay_settings (id, mode, updated_at) VALUES ('default', 'PRE_LICENSED', ?)`
    ).run(nowIso);
    return {
      mode: 'PRE_LICENSED',
      isRegistered: false,
      licenseRef: '',
      trustBankName: '',
      trustAccountRef: '',
      activatedBy: null,
      activatedAt: null,
      updatedAt: nowIso,
    };
  }
  const mode: AvalonPayMode = row.mode === 'LICENSED_LIVE' ? 'LICENSED_LIVE' : 'PRE_LICENSED';
  return {
    mode,
    isRegistered: mode === 'LICENSED_LIVE',
    licenseRef: String(row.license_ref || ''),
    trustBankName: String(row.trust_bank_name || ''),
    trustAccountRef: String(row.trust_account_ref || ''),
    activatedBy: row.activated_by ? String(row.activated_by) : null,
    activatedAt: row.activated_at ? String(row.activated_at) : null,
    updatedAt: String(row.updated_at || ''),
  };
}

export function updateAvalonPaySettings(input: {
  mode: AvalonPayMode;
  licenseRef: string;
  trustBankName: string;
  trustAccountRef: string;
  activatedBy: string | null;
  activatedAt: string | null;
}): AvalonPaySettingsRecord {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO avalon_pay_settings (
       id, mode, license_ref, trust_bank_name, trust_account_ref, activated_by, activated_at, updated_at
     ) VALUES ('default', ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       mode = excluded.mode,
       license_ref = excluded.license_ref,
       trust_bank_name = excluded.trust_bank_name,
       trust_account_ref = excluded.trust_account_ref,
       activated_by = excluded.activated_by,
       activated_at = excluded.activated_at,
       updated_at = excluded.updated_at`
  ).run(
    input.mode,
    input.licenseRef,
    input.trustBankName,
    input.trustAccountRef,
    input.activatedBy,
    input.activatedAt,
    nowIso
  );
  return getAvalonPaySettings();
}

export function countAvalonPayAccounts(): number {
  const db = ensureDb();
  const row = db.prepare(`SELECT COUNT(*) AS c FROM avalon_pay_accounts`).get() as
    | { c: number }
    | undefined;
  return Number(row?.c || 0);
}

export function listAvalonPayAccounts(): AvalonPayPublicAccountRecord[] {
  const db = ensureDb();
  const rows = db
    .prepare(
      `SELECT id, account_no, full_name, phone, nida_number, passport_photo_url, nida_photo_url, balance_tzs, status, created_at, updated_at
       FROM avalon_pay_accounts ORDER BY created_at DESC LIMIT 200`
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => mapAvalonPayPublicRow(r));
}

export function findAvalonPayAccountByPhone(
  normalizedPhone: string
): AvalonPayPublicAccountRecord | null {
  const db = ensureDb();
  const r = db
    .prepare(
      `SELECT id, account_no, full_name, phone, nida_number, passport_photo_url, nida_photo_url, balance_tzs, status, created_at, updated_at
       FROM avalon_pay_accounts WHERE phone = ? LIMIT 1`
    )
    .get(normalizedPhone) as Record<string, unknown> | undefined;
  if (!r) return null;
  return mapAvalonPayPublicRow(r);
}

export function createAvalonPayAccount(input: {
  fullName: string;
  phone: string;
  nidaNumber: string;
  passportPhotoUrl?: string;
  nidaPhotoUrl?: string;
  pin: string;
  status?: 'TRIAL' | 'ACTIVE';
}): AvalonPayPublicAccountRecord {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  const id = `avp-${crypto.randomUUID()}`;
  const yr = new Date().getFullYear();
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  const accountNo = `AV-W-${yr}-${suffix}`;
  const pinSalt = crypto.randomBytes(16).toString('hex');
  const pinHash = crypto.scryptSync(input.pin, pinSalt, 32).toString('hex');
  const accountStatus = input.status || 'TRIAL';
  const passportPhotoUrl = String(input.passportPhotoUrl || '').trim();
  const nidaPhotoUrl = String(input.nidaPhotoUrl || '').trim();
  db.prepare(
    `INSERT INTO avalon_pay_accounts (
       id, account_no, full_name, phone, nida_number, passport_photo_url, nida_photo_url, pin_salt, pin_hash, balance_tzs, status, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
  ).run(
    id,
    accountNo,
    input.fullName,
    input.phone,
    input.nidaNumber,
    passportPhotoUrl,
    nidaPhotoUrl,
    pinSalt,
    pinHash,
    accountStatus,
    nowIso,
    nowIso
  );
  return {
    id,
    accountNo,
    fullName: input.fullName,
    phone: input.phone,
    nidaNumber: input.nidaNumber,
    passportPhotoUrl,
    nidaPhotoUrl,
    balanceTzs: 0,
    status: accountStatus,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function findAvalonPayAccountById(
  id: string
): AvalonPayPublicAccountRecord | null {
  const db = ensureDb();
  const r = db
    .prepare(
      `SELECT id, account_no, full_name, phone, nida_number, passport_photo_url, nida_photo_url, balance_tzs, status, created_at, updated_at
       FROM avalon_pay_accounts WHERE id = ? LIMIT 1`
    )
    .get(id) as Record<string, unknown> | undefined;
  if (!r) return null;
  return mapAvalonPayPublicRow(r);
}

export function updateAvalonPayAccountStatus(
  id: string,
  status: 'TRIAL' | 'ACTIVE' | 'FROZEN'
): AvalonPayPublicAccountRecord | null {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  const res = db
    .prepare(`UPDATE avalon_pay_accounts SET status = ?, updated_at = ? WHERE id = ?`)
    .run(status, nowIso, id);
  if (Number(res.changes || 0) === 0) return null;
  return findAvalonPayAccountById(id);
}

function mapAvalonPayPublicRow(
  r: Record<string, unknown>
): AvalonPayPublicAccountRecord {
  return {
    id: String(r.id),
    accountNo: String(r.account_no),
    fullName: String(r.full_name),
    phone: String(r.phone),
    nidaNumber: String(r.nida_number || ''),
    passportPhotoUrl: String(r.passport_photo_url || ''),
    nidaPhotoUrl: String(r.nida_photo_url || ''),
    balanceTzs: Number(r.balance_tzs || 0),
    status:
      r.status === 'ACTIVE' || r.status === 'FROZEN' ? r.status : 'TRIAL',
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function hashAvalonPaySessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function verifyScryptPin(pin: string, salt: string, storedHex: string): boolean {
  const derived = crypto.scryptSync(pin, salt, 32);
  const stored = Buffer.from(storedHex, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

function findAvalonPayAuthRowByIdentifier(
  rawIdentifier: string
): Record<string, unknown> | undefined {
  const db = ensureDb();
  const trimmed = rawIdentifier.trim();
  if (!trimmed) return undefined;
  if (trimmed.toUpperCase().startsWith('AV-W-')) {
    return db
      .prepare(
        `SELECT id, account_no, full_name, phone, nida_number, passport_photo_url, nida_photo_url, pin_salt, pin_hash, balance_tzs, status, created_at, updated_at
         FROM avalon_pay_accounts WHERE UPPER(account_no) = UPPER(?) LIMIT 1`
      )
      .get(trimmed) as Record<string, unknown> | undefined;
  }
  const normalizedPhone = trimmed.replace(/[^\d+]/g, '');
  const exact = db
    .prepare(
      `SELECT id, account_no, full_name, phone, nida_number, passport_photo_url, nida_photo_url, pin_salt, pin_hash, balance_tzs, status, created_at, updated_at
       FROM avalon_pay_accounts WHERE phone = ? LIMIT 1`
    )
    .get(normalizedPhone) as Record<string, unknown> | undefined;
  if (exact) return exact;
  // Also match local vs +255 formats using the last 9 digits
  const digits = normalizedPhone.replace(/\D/g, '');
  if (digits.length >= 9) {
    const tail = digits.slice(-9);
    return db
      .prepare(
        `SELECT id, account_no, full_name, phone, nida_number, passport_photo_url, nida_photo_url, pin_salt, pin_hash, balance_tzs, status, created_at, updated_at
         FROM avalon_pay_accounts WHERE REPLACE(REPLACE(phone, '+', ''), ' ', '') LIKE ? LIMIT 1`
      )
      .get(`%${tail}`) as Record<string, unknown> | undefined;
  }
  return undefined;
}

export function verifyAvalonPayCustomerLogin(
  identifier: string,
  pin: string
):
  | { ok: true; account: AvalonPayPublicAccountRecord; lastLoginAt: string | null }
  | { ok: false; code: 'INVALID_CREDENTIALS' | 'LOCKED' | 'FROZEN'; lockedUntil?: string } {
  const db = ensureDb();
  const row = findAvalonPayAuthRowByIdentifier(identifier);
  if (!row) return { ok: false, code: 'INVALID_CREDENTIALS' };

  const id = String(row.id);
  const now = Date.now();
  const guard = db
    .prepare(
      `SELECT failed_attempts, locked_until, last_login_at
       FROM avalon_pay_login_guards WHERE account_id = ? LIMIT 1`
    )
    .get(id) as
    | { failed_attempts: number; locked_until: string | null; last_login_at: string | null }
    | undefined;

  if (guard?.locked_until) {
    const lockMs = Date.parse(guard.locked_until);
    if (Number.isFinite(lockMs) && lockMs > now) {
      return { ok: false, code: 'LOCKED', lockedUntil: guard.locked_until };
    }
  }

  const pinOk = verifyScryptPin(pin, String(row.pin_salt), String(row.pin_hash));
  if (!pinOk) {
    const nextAttempts =
      guard?.locked_until && Date.parse(guard.locked_until) <= now
        ? 1
        : Number(guard?.failed_attempts || 0) + 1;
    const lockUntil =
      nextAttempts >= 5 ? new Date(now + 15 * 60_000).toISOString() : null;
    db.prepare(
      `INSERT INTO avalon_pay_login_guards (account_id, failed_attempts, locked_until, last_login_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(account_id) DO UPDATE SET
         failed_attempts = excluded.failed_attempts,
         locked_until = excluded.locked_until`
    ).run(id, nextAttempts, lockUntil, guard?.last_login_at || null);
    if (lockUntil) return { ok: false, code: 'LOCKED', lockedUntil: lockUntil };
    return { ok: false, code: 'INVALID_CREDENTIALS' };
  }

  const account = mapAvalonPayPublicRow(row);
  if (account.status === 'FROZEN') {
    return { ok: false, code: 'FROZEN' };
  }

  const nowIso = new Date(now).toISOString();
  db.prepare(
    `INSERT INTO avalon_pay_login_guards (account_id, failed_attempts, locked_until, last_login_at)
     VALUES (?, 0, NULL, ?)
     ON CONFLICT(account_id) DO UPDATE SET
       failed_attempts = 0,
       locked_until = NULL,
       last_login_at = excluded.last_login_at`
  ).run(id, nowIso);

  return { ok: true, account, lastLoginAt: nowIso };
}

export function createAvalonPaySession(accountId: string): {
  token: string;
  expiresAt: string;
} {
  const db = ensureDb();
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const expiresAt = new Date(now + 2 * 60 * 60_000).toISOString();
  const token = `avps_${crypto.randomBytes(32).toString('base64url')}`;
  const tokenHash = hashAvalonPaySessionToken(token);
  db.prepare(`DELETE FROM avalon_pay_sessions WHERE expires_at <= ?`).run(nowIso);
  db.prepare(
    `INSERT INTO avalon_pay_sessions (token_hash, account_id, created_at, expires_at)
     VALUES (?, ?, ?, ?)`
  ).run(tokenHash, accountId, nowIso, expiresAt);
  return { token, expiresAt };
}

export function getAvalonPaySessionAccount(rawToken: string): {
  account: AvalonPayPublicAccountRecord;
  lastLoginAt: string | null;
  expiresAt: string;
} | null {
  if (!rawToken) return null;
  const db = ensureDb();
  const tokenHash = hashAvalonPaySessionToken(rawToken);
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT a.id, a.account_no, a.full_name, a.phone, a.nida_number, a.passport_photo_url, a.nida_photo_url, a.balance_tzs, a.status,
              a.created_at, a.updated_at, s.expires_at, g.last_login_at
       FROM avalon_pay_sessions s
       INNER JOIN avalon_pay_accounts a ON a.id = s.account_id
       LEFT JOIN avalon_pay_login_guards g ON g.account_id = a.id
       WHERE s.token_hash = ? AND s.expires_at > ?
       LIMIT 1`
    )
    .get(tokenHash, nowIso) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    account: mapAvalonPayPublicRow(row),
    lastLoginAt: row.last_login_at ? String(row.last_login_at) : null,
    expiresAt: String(row.expires_at),
  };
}

export function deleteAvalonPaySession(rawToken: string): void {
  if (!rawToken) return;
  const db = ensureDb();
  db.prepare(`DELETE FROM avalon_pay_sessions WHERE token_hash = ?`).run(
    hashAvalonPaySessionToken(rawToken)
  );
}

export function deleteAllAvalonPaySessionsForAccount(
  accountId: string,
  exceptRawToken?: string
): void {
  const db = ensureDb();
  if (exceptRawToken) {
    db.prepare(
      `DELETE FROM avalon_pay_sessions WHERE account_id = ? AND token_hash != ?`
    ).run(accountId, hashAvalonPaySessionToken(exceptRawToken));
  } else {
    db.prepare(`DELETE FROM avalon_pay_sessions WHERE account_id = ?`).run(accountId);
  }
}

export function updateAvalonPayAccountNida(
  accountId: string,
  nidaNumber: string,
  photos?: { passportPhotoUrl?: string; nidaPhotoUrl?: string }
): AvalonPayPublicAccountRecord | null {
  const db = ensureDb();
  const existing = findAvalonPayAccountById(accountId);
  if (!existing) return null;
  const nowIso = new Date().toISOString();
  const nextPassportPhotoUrl =
    photos?.passportPhotoUrl !== undefined
      ? String(photos.passportPhotoUrl || '').trim()
      : existing.passportPhotoUrl;
  const nextNidaPhotoUrl =
    photos?.nidaPhotoUrl !== undefined
      ? String(photos.nidaPhotoUrl || '').trim()
      : existing.nidaPhotoUrl;
  const res = db
    .prepare(
      `UPDATE avalon_pay_accounts
       SET nida_number = ?, passport_photo_url = ?, nida_photo_url = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(nidaNumber, nextPassportPhotoUrl, nextNidaPhotoUrl, nowIso, accountId);
  if (Number(res.changes || 0) === 0) return null;
  return findAvalonPayAccountById(accountId);
}

export function verifyAndChangeAvalonPayAccountPin(
  accountId: string,
  currentPin: string,
  newPin: string
): { ok: true; account: AvalonPayPublicAccountRecord } | { ok: false; code: 'NOT_FOUND' | 'WRONG_PIN' } {
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT id, account_no, full_name, phone, nida_number, pin_salt, pin_hash, balance_tzs, status, created_at, updated_at
       FROM avalon_pay_accounts WHERE id = ? LIMIT 1`
    )
    .get(accountId) as Record<string, unknown> | undefined;
  if (!row) return { ok: false, code: 'NOT_FOUND' };
  if (!verifyScryptPin(currentPin, String(row.pin_salt), String(row.pin_hash))) {
    return { ok: false, code: 'WRONG_PIN' };
  }
  const newSalt = crypto.randomBytes(16).toString('hex');
  const newHash = crypto.scryptSync(newPin, newSalt, 32).toString('hex');
  const nowIso = new Date().toISOString();
  db.prepare(
    `UPDATE avalon_pay_accounts SET pin_salt = ?, pin_hash = ?, updated_at = ? WHERE id = ?`
  ).run(newSalt, newHash, nowIso, accountId);
  const updated = findAvalonPayAccountById(accountId)!;
  return { ok: true, account: updated };
}

export function deleteAvalonPayAccount(id: string): boolean {
  const db = ensureDb();
  db.prepare(`DELETE FROM avalon_pay_sessions WHERE account_id = ?`).run(id);
  db.prepare(`DELETE FROM avalon_pay_login_guards WHERE account_id = ?`).run(id);
  const res = db.prepare(`DELETE FROM avalon_pay_accounts WHERE id = ?`).run(id);
  return Number(res.changes || 0) > 0;
}

export function appendAvalonPayAudit(input: {
  actor: string;
  action: string;
  summary: string;
  details?: Record<string, unknown>;
}): void {
  const db = ensureDb();
  const id = `avpa-${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO avalon_pay_audit (id, actor, action, summary, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.actor,
    input.action,
    input.summary,
    JSON.stringify(input.details || {}),
    new Date().toISOString()
  );
}

export function listAvalonPayAudit(limit = 30): AvalonPayAuditRecord[] {
  const db = ensureDb();
  const safeLimit = Math.min(100, Math.max(1, Math.round(limit)));
  const rows = db
    .prepare(
      `SELECT id, actor, action, summary, created_at
       FROM avalon_pay_audit ORDER BY created_at DESC LIMIT ?`
    )
    .all(safeLimit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    actor: String(r.actor),
    action: String(r.action),
    summary: String(r.summary),
    createdAt: String(r.created_at),
  }));
}

export type AvalonPayAgentStatus = 'TRIAL' | 'ACTIVE' | 'FROZEN';

export interface AvalonPayAgentRecord {
  id: string;
  agentCode: string;
  tillNumber: string;
  businessName: string;
  ownerName: string;
  phone: string;
  dob: string;
  idType: string;
  idNumber: string;
  nidaNumber: string;
  address: string;
  region: string;
  districtArea: string;
  guarantorName: string;
  guarantorPhone: string;
  photoUrl: string;
  idPhotoUrl: string;
  floatBalanceTzs: number;
  commissionEarnedTzs: number;
  dailyLimitTzs: number;
  status: AvalonPayAgentStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface AvalonPayPublicAgentDirectoryItem {
  agentCode: string;
  tillNumber: string;
  businessName: string;
  region: string;
  districtArea: string;
  status: 'TRIAL' | 'ACTIVE';
}

function mapAvalonPayAgentRow(r: Record<string, unknown>): AvalonPayAgentRecord {
  const nidaNum = String(r.nida_number || '');
  const idNum = String(r.id_number || '') || nidaNum;
  return {
    id: String(r.id),
    agentCode: String(r.agent_code),
    tillNumber: String(r.till_number),
    businessName: String(r.business_name),
    ownerName: String(r.owner_name),
    phone: String(r.phone),
    dob: String(r.dob || ''),
    idType: String(r.id_type || 'NIDA'),
    idNumber: idNum,
    nidaNumber: nidaNum || idNum,
    address: String(r.address || ''),
    region: String(r.region || 'Dar es Salaam'),
    districtArea: String(r.district_area || ''),
    guarantorName: String(r.guarantor_name || ''),
    guarantorPhone: String(r.guarantor_phone || ''),
    photoUrl: String(r.photo_url || ''),
    idPhotoUrl: String(r.id_photo_url || ''),
    floatBalanceTzs: Number(r.float_balance_tzs || 0),
    commissionEarnedTzs: Number(r.commission_earned_tzs || 0),
    dailyLimitTzs: Number(r.daily_limit_tzs || 5_000_000),
    status: r.status === 'ACTIVE' || r.status === 'FROZEN' ? r.status : 'TRIAL',
    createdBy: String(r.created_by || 'OWNER'),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function generateUniqueAgentCodes(): { agentCode: string; tillNumber: string } {
  const db = ensureDb();
  const yr = new Date().getFullYear();
  let agentCode = '';
  for (let i = 0; i < 20; i++) {
    const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
    const candidate = `AV-AG-${yr}-${suffix}`;
    const exists = db
      .prepare(`SELECT 1 FROM avalon_pay_agents WHERE agent_code = ? LIMIT 1`)
      .get(candidate);
    if (!exists) {
      agentCode = candidate;
      break;
    }
  }
  if (!agentCode) {
    agentCode = `AV-AG-${yr}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  }

  let tillNumber = '';
  for (let i = 0; i < 30; i++) {
    const num = crypto.randomInt(100000, 999999);
    const candidate = String(num);
    const exists = db
      .prepare(`SELECT 1 FROM avalon_pay_agents WHERE till_number = ? LIMIT 1`)
      .get(candidate);
    if (!exists) {
      tillNumber = candidate;
      break;
    }
  }
  if (!tillNumber) {
    tillNumber = String(crypto.randomInt(1000000, 9999999));
  }
  return { agentCode, tillNumber };
}

const AVALON_AGENT_SELECT_COLS = `id, agent_code, till_number, business_name, owner_name, phone, dob, id_type, id_number, nida_number,
  address, region, district_area, guarantor_name, guarantor_phone, photo_url, id_photo_url,
  float_balance_tzs, commission_earned_tzs, daily_limit_tzs, status, created_by, created_at, updated_at`;

export function listAvalonPayAgents(): AvalonPayAgentRecord[] {
  const db = ensureDb();
  const rows = db
    .prepare(
      `SELECT ${AVALON_AGENT_SELECT_COLS}
       FROM avalon_pay_agents ORDER BY created_at DESC LIMIT 200`
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapAvalonPayAgentRow);
}

export function listPublicAvalonPayAgents(
  query?: string
): AvalonPayPublicAgentDirectoryItem[] {
  const db = ensureDb();
  const q = String(query || '').trim().toLowerCase();
  const rows = (
    q
      ? db
          .prepare(
            `SELECT agent_code, till_number, business_name, region, district_area, status
             FROM avalon_pay_agents
             WHERE status != 'FROZEN'
               AND (
                 LOWER(business_name) LIKE ?
                 OR LOWER(region) LIKE ?
                 OR LOWER(district_area) LIKE ?
                 OR LOWER(agent_code) LIKE ?
                 OR till_number LIKE ?
               )
             ORDER BY status ASC, created_at DESC
             LIMIT 100`
          )
          .all(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`)
      : db
          .prepare(
            `SELECT agent_code, till_number, business_name, region, district_area, status
             FROM avalon_pay_agents
             WHERE status != 'FROZEN'
             ORDER BY status ASC, created_at DESC
             LIMIT 100`
          )
          .all()
  ) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    agentCode: String(r.agent_code),
    tillNumber: String(r.till_number),
    businessName: String(r.business_name),
    region: String(r.region || ''),
    districtArea: String(r.district_area || ''),
    status: r.status === 'ACTIVE' ? 'ACTIVE' : 'TRIAL',
  }));
}

export function findAvalonPayAgentById(id: string): AvalonPayAgentRecord | null {
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT ${AVALON_AGENT_SELECT_COLS}
       FROM avalon_pay_agents WHERE id = ? LIMIT 1`
    )
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapAvalonPayAgentRow(row) : null;
}

export function findAvalonPayAgentByPhone(
  normalizedPhone: string
): AvalonPayAgentRecord | null {
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT ${AVALON_AGENT_SELECT_COLS}
       FROM avalon_pay_agents WHERE phone = ? LIMIT 1`
    )
    .get(normalizedPhone) as Record<string, unknown> | undefined;
  return row ? mapAvalonPayAgentRow(row) : null;
}

export function createAvalonPayAgent(input: {
  businessName: string;
  ownerName: string;
  phone: string;
  dob?: string;
  idType?: string;
  idNumber?: string;
  nidaNumber: string;
  address?: string;
  region: string;
  districtArea: string;
  guarantorName: string;
  guarantorPhone: string;
  photoUrl?: string;
  idPhotoUrl?: string;
  dailyLimitTzs: number;
  pin: string;
  status?: 'TRIAL' | 'ACTIVE';
  createdBy?: string;
}): AvalonPayAgentRecord {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  const id = `avag-${crypto.randomUUID()}`;
  const { agentCode, tillNumber } = generateUniqueAgentCodes();
  const pinSalt = crypto.randomBytes(16).toString('hex');
  const pinHash = crypto.scryptSync(input.pin, pinSalt, 32).toString('hex');
  const safeDailyLimit = Math.max(100_000, Math.min(500_000_000, Math.round(input.dailyLimitTzs)));
  const finalIdType = (input.idType || 'NIDA').trim().toUpperCase();
  const finalIdNumber = (input.idNumber || input.nidaNumber || '').trim();
  const finalNida = (input.nidaNumber || finalIdNumber).trim();
  db.prepare(
    `INSERT INTO avalon_pay_agents (
       id, agent_code, till_number, business_name, owner_name, phone,
       dob, id_type, id_number, nida_number, address, region, district_area,
       guarantor_name, guarantor_phone, photo_url, id_photo_url,
       pin_salt, pin_hash, float_balance_tzs, commission_earned_tzs, daily_limit_tzs, status, created_by, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)`
  ).run(
    id,
    agentCode,
    tillNumber,
    input.businessName,
    input.ownerName,
    input.phone,
    input.dob || '',
    finalIdType,
    finalIdNumber,
    finalNida,
    input.address || '',
    input.region,
    input.districtArea,
    input.guarantorName,
    input.guarantorPhone,
    input.photoUrl || '',
    input.idPhotoUrl || '',
    pinSalt,
    pinHash,
    safeDailyLimit,
    input.status || 'TRIAL',
    input.createdBy || 'OWNER',
    nowIso,
    nowIso
  );
  return findAvalonPayAgentById(id)!;
}

export function updateAvalonPayAgent(
  id: string,
  patch: {
    status?: AvalonPayAgentStatus;
    businessName?: string;
    ownerName?: string;
    dob?: string;
    idType?: string;
    idNumber?: string;
    nidaNumber?: string;
    address?: string;
    region?: string;
    districtArea?: string;
    guarantorName?: string;
    guarantorPhone?: string;
    photoUrl?: string;
    idPhotoUrl?: string;
    dailyLimitTzs?: number;
    newPin?: string;
  }
): AvalonPayAgentRecord | null {
  const db = ensureDb();
  const current = findAvalonPayAgentById(id);
  if (!current) return null;
  const nowIso = new Date().toISOString();
  const safeDailyLimit =
    patch.dailyLimitTzs !== undefined
      ? Math.max(100_000, Math.min(500_000_000, Math.round(patch.dailyLimitTzs)))
      : current.dailyLimitTzs;

  const nextIdNumber =
    patch.idNumber !== undefined
      ? patch.idNumber
      : patch.nidaNumber !== undefined
        ? patch.nidaNumber
        : current.idNumber;
  const nextNida =
    patch.nidaNumber !== undefined
      ? patch.nidaNumber
      : patch.idNumber !== undefined
        ? patch.idNumber
        : current.nidaNumber;

  db.prepare(
    `UPDATE avalon_pay_agents
     SET status = ?, business_name = ?, owner_name = ?, dob = ?, id_type = ?, id_number = ?, nida_number = ?,
         address = ?, region = ?, district_area = ?, guarantor_name = ?, guarantor_phone = ?,
         photo_url = ?, id_photo_url = ?, daily_limit_tzs = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    patch.status ?? current.status,
    patch.businessName !== undefined ? patch.businessName : current.businessName,
    patch.ownerName !== undefined ? patch.ownerName : current.ownerName,
    patch.dob !== undefined ? patch.dob : current.dob,
    patch.idType !== undefined ? patch.idType : current.idType,
    nextIdNumber,
    nextNida,
    patch.address !== undefined ? patch.address : current.address,
    patch.region !== undefined ? patch.region : current.region,
    patch.districtArea !== undefined ? patch.districtArea : current.districtArea,
    patch.guarantorName !== undefined ? patch.guarantorName : current.guarantorName,
    patch.guarantorPhone !== undefined ? patch.guarantorPhone : current.guarantorPhone,
    patch.photoUrl !== undefined ? patch.photoUrl : current.photoUrl,
    patch.idPhotoUrl !== undefined ? patch.idPhotoUrl : current.idPhotoUrl,
    safeDailyLimit,
    nowIso,
    id
  );

  if (patch.newPin) {
    const newSalt = crypto.randomBytes(16).toString('hex');
    const newHash = crypto.scryptSync(patch.newPin, newSalt, 32).toString('hex');
    db.prepare(
      `UPDATE avalon_pay_agents SET pin_salt = ?, pin_hash = ?, updated_at = ? WHERE id = ?`
    ).run(newSalt, newHash, nowIso, id);
    db.prepare(`DELETE FROM avalon_pay_agent_login_guards WHERE agent_id = ?`).run(id);
    deleteAllAvalonPayAgentSessions(id);
  } else if (patch.status === 'FROZEN') {
    deleteAllAvalonPayAgentSessions(id);
  }

  return findAvalonPayAgentById(id);
}

export function deleteAvalonPayAgent(id: string): boolean {
  const db = ensureDb();
  db.prepare(`DELETE FROM avalon_pay_agent_sessions WHERE agent_id = ?`).run(id);
  db.prepare(`DELETE FROM avalon_pay_agent_login_guards WHERE agent_id = ?`).run(id);
  const res = db.prepare(`DELETE FROM avalon_pay_agents WHERE id = ?`).run(id);
  return Number(res.changes || 0) > 0;
}

function findAvalonPayAgentAuthRowByIdentifier(
  rawIdentifier: string
): Record<string, unknown> | undefined {
  const db = ensureDb();
  const trimmed = rawIdentifier.trim();
  if (!trimmed) return undefined;
  const cols = `${AVALON_AGENT_SELECT_COLS}, pin_salt, pin_hash`;
  if (trimmed.toUpperCase().startsWith('AV-AG-')) {
    return db
      .prepare(`SELECT ${cols} FROM avalon_pay_agents WHERE UPPER(agent_code) = UPPER(?) LIMIT 1`)
      .get(trimmed) as Record<string, unknown> | undefined;
  }
  const digitsOnly = trimmed.replace(/\D/g, '');
  if (/^\d{6,7}$/.test(digitsOnly)) {
    const byTill = db
      .prepare(`SELECT ${cols} FROM avalon_pay_agents WHERE till_number = ? LIMIT 1`)
      .get(digitsOnly) as Record<string, unknown> | undefined;
    if (byTill) return byTill;
  }
  const normalizedPhone = trimmed.replace(/[^\d+]/g, '');
  const exact = db
    .prepare(`SELECT ${cols} FROM avalon_pay_agents WHERE phone = ? LIMIT 1`)
    .get(normalizedPhone) as Record<string, unknown> | undefined;
  if (exact) return exact;
  if (digitsOnly.length >= 9) {
    const tail = digitsOnly.slice(-9);
    return db
      .prepare(
        `SELECT ${cols} FROM avalon_pay_agents WHERE REPLACE(REPLACE(phone, '+', ''), ' ', '') LIKE ? LIMIT 1`
      )
      .get(`%${tail}`) as Record<string, unknown> | undefined;
  }
  return undefined;
}

export function verifyAvalonPayAgentLogin(
  identifier: string,
  pin: string
):
  | { ok: true; agent: AvalonPayAgentRecord; lastLoginAt: string | null }
  | { ok: false; code: 'INVALID_CREDENTIALS' | 'LOCKED' | 'FROZEN'; lockedUntil?: string } {
  const db = ensureDb();
  const row = findAvalonPayAgentAuthRowByIdentifier(identifier);
  if (!row) return { ok: false, code: 'INVALID_CREDENTIALS' };

  const id = String(row.id);
  const now = Date.now();
  const guard = db
    .prepare(
      `SELECT failed_attempts, locked_until, last_login_at
       FROM avalon_pay_agent_login_guards WHERE agent_id = ? LIMIT 1`
    )
    .get(id) as
    | { failed_attempts: number; locked_until: string | null; last_login_at: string | null }
    | undefined;

  if (guard?.locked_until) {
    const lockMs = Date.parse(guard.locked_until);
    if (Number.isFinite(lockMs) && lockMs > now) {
      return { ok: false, code: 'LOCKED', lockedUntil: guard.locked_until };
    }
  }

  const pinOk = verifyScryptPin(pin, String(row.pin_salt), String(row.pin_hash));
  if (!pinOk) {
    const nextAttempts =
      guard?.locked_until && Date.parse(guard.locked_until) <= now
        ? 1
        : Number(guard?.failed_attempts || 0) + 1;
    const lockUntil =
      nextAttempts >= 5 ? new Date(now + 15 * 60_000).toISOString() : null;
    db.prepare(
      `INSERT INTO avalon_pay_agent_login_guards (agent_id, failed_attempts, locked_until, last_login_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(agent_id) DO UPDATE SET
         failed_attempts = excluded.failed_attempts,
         locked_until = excluded.locked_until`
    ).run(id, nextAttempts, lockUntil, guard?.last_login_at || null);
    if (lockUntil) return { ok: false, code: 'LOCKED', lockedUntil: lockUntil };
    return { ok: false, code: 'INVALID_CREDENTIALS' };
  }

  const agent = mapAvalonPayAgentRow(row);
  if (agent.status === 'FROZEN') {
    return { ok: false, code: 'FROZEN' };
  }

  const nowIso = new Date(now).toISOString();
  db.prepare(
    `INSERT INTO avalon_pay_agent_login_guards (agent_id, failed_attempts, locked_until, last_login_at)
     VALUES (?, 0, NULL, ?)
     ON CONFLICT(agent_id) DO UPDATE SET
       failed_attempts = 0,
       locked_until = NULL,
       last_login_at = excluded.last_login_at`
  ).run(id, nowIso);

  return { ok: true, agent, lastLoginAt: nowIso };
}

export function createAvalonPayAgentSession(agentId: string): {
  token: string;
  expiresAt: string;
} {
  const db = ensureDb();
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const expiresAt = new Date(now + 2 * 60 * 60_000).toISOString();
  const token = `avags_${crypto.randomBytes(32).toString('base64url')}`;
  const tokenHash = hashAvalonPaySessionToken(token);
  db.prepare(`DELETE FROM avalon_pay_agent_sessions WHERE expires_at <= ?`).run(nowIso);
  db.prepare(
    `INSERT INTO avalon_pay_agent_sessions (token_hash, agent_id, created_at, expires_at)
     VALUES (?, ?, ?, ?)`
  ).run(tokenHash, agentId, nowIso, expiresAt);
  return { token, expiresAt };
}

export function getAvalonPaySessionAgent(rawToken: string): {
  agent: AvalonPayAgentRecord;
  lastLoginAt: string | null;
  expiresAt: string;
} | null {
  if (!rawToken) return null;
  const db = ensureDb();
  const tokenHash = hashAvalonPaySessionToken(rawToken);
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT a.id, a.agent_code, a.till_number, a.business_name, a.owner_name, a.phone, a.nida_number,
              a.region, a.district_area, a.guarantor_name, a.guarantor_phone,
              a.float_balance_tzs, a.commission_earned_tzs, a.daily_limit_tzs, a.status, a.created_by, a.created_at, a.updated_at,
              s.expires_at, g.last_login_at
       FROM avalon_pay_agent_sessions s
       INNER JOIN avalon_pay_agents a ON a.id = s.agent_id
       LEFT JOIN avalon_pay_agent_login_guards g ON g.agent_id = a.id
       WHERE s.token_hash = ? AND s.expires_at > ?
       LIMIT 1`
    )
    .get(tokenHash, nowIso) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    agent: mapAvalonPayAgentRow(row),
    lastLoginAt: row.last_login_at ? String(row.last_login_at) : null,
    expiresAt: String(row.expires_at),
  };
}

export function deleteAvalonPayAgentSession(rawToken: string): void {
  if (!rawToken) return;
  const db = ensureDb();
  db.prepare(`DELETE FROM avalon_pay_agent_sessions WHERE token_hash = ?`).run(
    hashAvalonPaySessionToken(rawToken)
  );
}

export function deleteAllAvalonPayAgentSessions(
  agentId: string,
  exceptRawToken?: string
): void {
  const db = ensureDb();
  if (exceptRawToken) {
    db.prepare(
      `DELETE FROM avalon_pay_agent_sessions WHERE agent_id = ? AND token_hash != ?`
    ).run(agentId, hashAvalonPaySessionToken(exceptRawToken));
  } else {
    db.prepare(`DELETE FROM avalon_pay_agent_sessions WHERE agent_id = ?`).run(agentId);
  }
}

export function verifyAndChangeAvalonPayAgentPin(
  agentId: string,
  currentPin: string,
  newPin: string
): { ok: true; agent: AvalonPayAgentRecord } | { ok: false; code: 'NOT_FOUND' | 'WRONG_PIN' } {
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT id, pin_salt, pin_hash FROM avalon_pay_agents WHERE id = ? LIMIT 1`
    )
    .get(agentId) as Record<string, unknown> | undefined;
  if (!row) return { ok: false, code: 'NOT_FOUND' };
  if (!verifyScryptPin(currentPin, String(row.pin_salt), String(row.pin_hash))) {
    return { ok: false, code: 'WRONG_PIN' };
  }
  const newSalt = crypto.randomBytes(16).toString('hex');
  const newHash = crypto.scryptSync(newPin, newSalt, 32).toString('hex');
  const nowIso = new Date().toISOString();
  db.prepare(
    `UPDATE avalon_pay_agents SET pin_salt = ?, pin_hash = ?, updated_at = ? WHERE id = ?`
  ).run(newSalt, newHash, nowIso, agentId);
  return { ok: true, agent: findAvalonPayAgentById(agentId)! };
}

export type AvalonPayOtcStatus = 'PENDING' | 'PAID_OUT' | 'LOCKED' | 'CANCELLED';

export interface AvalonPayOtcTransferRecord {
  id: string;
  refCode: string;
  senderAgentId: string;
  senderAgentCode: string;
  senderBusinessName: string;
  senderName: string;
  senderPhone: string;
  receiverName: string;
  receiverPhone: string;
  receiverIdNumber: string;
  amountTzs: number;
  feeTzs: number;
  senderDebitTzs: number;
  senderCommissionTzs: number;
  receiverCommissionTzs: number;
  hqFeeTzs: number;
  pinAttempts: number;
  status: AvalonPayOtcStatus;
  isTrial: boolean;
  receivingAgentId: string | null;
  receivingAgentCode: string | null;
  receivingBusinessName: string | null;
  faceVerified: boolean;
  paidOutAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AvalonPayFloatLedgerEntry {
  id: string;
  agentId: string;
  agentCode: string;
  refCode: string;
  entryType: string;
  deltaTzs: number;
  beforeTzs: number;
  afterTzs: number;
  summary: string;
  actor: string;
  createdAt: string;
}

export function computeAvalonPayOtcFee(amountTzs: number): {
  feeTzs: number;
  senderCommissionTzs: number;
  receiverCommissionTzs: number;
  hqFeeTzs: number;
} {
  const safe = Math.max(0, Math.round(amountTzs));
  const feeTzs = safe < 100_000 ? 1_000 : safe < 1_000_000 ? 2_000 : 5_000;
  const senderCommissionTzs = Math.round(feeTzs * 0.35);
  const receiverCommissionTzs = Math.round(feeTzs * 0.35);
  const hqFeeTzs = feeTzs - senderCommissionTzs - receiverCommissionTzs;
  return { feeTzs, senderCommissionTzs, receiverCommissionTzs, hqFeeTzs };
}

function mapOtcTransferRow(r: Record<string, unknown>): AvalonPayOtcTransferRecord {
  const st = String(r.status || 'PENDING');
  return {
    id: String(r.id),
    refCode: String(r.ref_code),
    senderAgentId: String(r.sender_agent_id),
    senderAgentCode: String(r.sender_agent_code),
    senderBusinessName: String(r.sender_business_name),
    senderName: String(r.sender_name),
    senderPhone: String(r.sender_phone),
    receiverName: String(r.receiver_name),
    receiverPhone: String(r.receiver_phone),
    receiverIdNumber: String(r.receiver_id_number || ''),
    amountTzs: Number(r.amount_tzs || 0),
    feeTzs: Number(r.fee_tzs || 0),
    senderDebitTzs: Number(r.sender_debit_tzs || 0),
    senderCommissionTzs: Number(r.sender_commission_tzs || 0),
    receiverCommissionTzs: Number(r.receiver_commission_tzs || 0),
    hqFeeTzs: Number(r.hq_fee_tzs || 0),
    pinAttempts: Number(r.pin_attempts || 0),
    status:
      st === 'PAID_OUT' || st === 'LOCKED' || st === 'CANCELLED' ? st : 'PENDING',
    isTrial: Number(r.is_trial || 0) === 1,
    receivingAgentId: r.receiving_agent_id ? String(r.receiving_agent_id) : null,
    receivingAgentCode: r.receiving_agent_code ? String(r.receiving_agent_code) : null,
    receivingBusinessName: r.receiving_business_name
      ? String(r.receiving_business_name)
      : null,
    faceVerified: Number(r.face_verified || 0) === 1,
    paidOutAt: r.paid_out_at ? String(r.paid_out_at) : null,
    cancelledAt: r.cancelled_at ? String(r.cancelled_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapFloatLedgerRow(r: Record<string, unknown>): AvalonPayFloatLedgerEntry {
  return {
    id: String(r.id),
    agentId: String(r.agent_id),
    agentCode: String(r.agent_code),
    refCode: String(r.ref_code),
    entryType: String(r.entry_type),
    deltaTzs: Number(r.delta_tzs || 0),
    beforeTzs: Number(r.before_tzs || 0),
    afterTzs: Number(r.after_tzs || 0),
    summary: String(r.summary),
    actor: String(r.actor),
    createdAt: String(r.created_at),
  };
}

function normalizeIdCompare(raw: string): string {
  return String(raw || '').replace(/[\s-]/g, '').toUpperCase();
}

function maskPhoneValue(raw: string): string {
  const clean = String(raw || '').trim();
  if (clean.length <= 5) return '***';
  return `${clean.slice(0, 3)}***${clean.slice(-3)}`;
}

function generateUniqueOtcRefCode(): string {
  const db = ensureDb();
  const yr = new Date().getFullYear();
  for (let i = 0; i < 20; i++) {
    const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    const candidate = `AV-TX-${yr}-${suffix}`;
    const exists = db
      .prepare(`SELECT 1 FROM avalon_pay_otc_transfers WHERE ref_code = ? LIMIT 1`)
      .get(candidate);
    if (!exists) return candidate;
  }
  return `AV-TX-${yr}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export function adjustAvalonPayAgentFloat(input: {
  agentId: string;
  deltaTzs: number;
  summary: string;
  actor: string;
}):
  | { ok: true; agent: AvalonPayAgentRecord; entry: AvalonPayFloatLedgerEntry }
  | { ok: false; code: 'NOT_FOUND' | 'INSUFFICIENT_FLOAT' | 'INVALID_AMOUNT' } {
  const db = ensureDb();
  const delta = Math.round(input.deltaTzs);
  if (!Number.isFinite(delta) || delta === 0) {
    return { ok: false, code: 'INVALID_AMOUNT' };
  }
  db.exec('BEGIN IMMEDIATE;');
  try {
    const row = db
      .prepare(
        `SELECT id, agent_code, float_balance_tzs FROM avalon_pay_agents WHERE id = ? LIMIT 1`
      )
      .get(input.agentId) as
      | { id: string; agent_code: string; float_balance_tzs: number }
      | undefined;
    if (!row) {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'NOT_FOUND' };
    }
    const beforeTzs = Number(row.float_balance_tzs || 0);
    const afterTzs = beforeTzs + delta;
    if (afterTzs < 0) {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'INSUFFICIENT_FLOAT' };
    }
    const nowIso = new Date().toISOString();
    const refCode = `AV-FL-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const entryId = `avfl-${crypto.randomUUID()}`;
    const entryType = delta > 0 ? 'OWNER_TOPUP' : 'OWNER_DEDUCT';
    db.prepare(
      `UPDATE avalon_pay_agents SET float_balance_tzs = ?, updated_at = ? WHERE id = ?`
    ).run(afterTzs, nowIso, input.agentId);
    db.prepare(
      `INSERT INTO avalon_pay_float_ledger (
         id, agent_id, agent_code, ref_code, entry_type, delta_tzs, before_tzs, after_tzs, summary, actor, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      entryId,
      input.agentId,
      String(row.agent_code),
      refCode,
      entryType,
      delta,
      beforeTzs,
      afterTzs,
      input.summary,
      input.actor,
      nowIso
    );
    db.exec('COMMIT;');
    const agent = findAvalonPayAgentById(input.agentId)!;
    const entry = mapFloatLedgerRow(
      db
        .prepare(`SELECT * FROM avalon_pay_float_ledger WHERE id = ?`)
        .get(entryId) as Record<string, unknown>
    );
    return { ok: true, agent, entry };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function issueAvalonPayOtcTransfer(input: {
  senderAgentId: string;
  senderName: string;
  senderPhone: string;
  receiverName: string;
  receiverPhone: string;
  receiverIdNumber: string;
  amountTzs: number;
  isTrial: boolean;
}):
  | {
      ok: true;
      transfer: AvalonPayOtcTransferRecord;
      secretPin: string;
      senderAgent: AvalonPayAgentRecord;
    }
  | { ok: false; code: 'AGENT_NOT_FOUND' | 'AGENT_FROZEN' | 'INSUFFICIENT_FLOAT' | 'DAILY_LIMIT_EXCEEDED' } {
  const db = ensureDb();
  const amount = Math.round(input.amountTzs);
  const { feeTzs, senderCommissionTzs, receiverCommissionTzs, hqFeeTzs } =
    computeAvalonPayOtcFee(amount);
  const senderDebitTzs = amount + feeTzs;

  db.exec('BEGIN IMMEDIATE;');
  try {
    const senderRow = db
      .prepare(
        `SELECT id, agent_code, business_name, float_balance_tzs, daily_limit_tzs, status
         FROM avalon_pay_agents WHERE id = ? LIMIT 1`
      )
      .get(input.senderAgentId) as
      | {
          id: string;
          agent_code: string;
          business_name: string;
          float_balance_tzs: number;
          daily_limit_tzs: number;
          status: string;
        }
      | undefined;
    if (!senderRow) {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'AGENT_NOT_FOUND' };
    }
    if (senderRow.status === 'FROZEN') {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'AGENT_FROZEN' };
    }
    const beforeTzs = Number(senderRow.float_balance_tzs || 0);
    if (beforeTzs < senderDebitTzs) {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'INSUFFICIENT_FLOAT' };
    }
    if (amount > Number(senderRow.daily_limit_tzs || 5_000_000)) {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'DAILY_LIMIT_EXCEEDED' };
    }

    const afterTzs = beforeTzs - senderDebitTzs;
    const nowIso = new Date().toISOString();
    const id = `avotc-${crypto.randomUUID()}`;
    const refCode = generateUniqueOtcRefCode();
    const secretPin = String(crypto.randomInt(100000, 999999));
    const secretPinSalt = crypto.randomBytes(16).toString('hex');
    const secretPinHash = crypto.scryptSync(secretPin, secretPinSalt, 32).toString('hex');

    db.prepare(
      `UPDATE avalon_pay_agents SET float_balance_tzs = ?, updated_at = ? WHERE id = ?`
    ).run(afterTzs, nowIso, input.senderAgentId);

    db.prepare(
      `INSERT INTO avalon_pay_otc_transfers (
         id, ref_code, sender_agent_id, sender_agent_code, sender_business_name,
         sender_name, sender_phone, receiver_name, receiver_phone, receiver_id_number,
         amount_tzs, fee_tzs, sender_debit_tzs, sender_commission_tzs, receiver_commission_tzs, hq_fee_tzs,
         secret_pin_salt, secret_pin_hash, pin_attempts, status, is_trial,
         face_verified, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'PENDING', ?, 0, ?, ?)`
    ).run(
      id,
      refCode,
      input.senderAgentId,
      String(senderRow.agent_code),
      String(senderRow.business_name),
      input.senderName,
      input.senderPhone,
      input.receiverName,
      input.receiverPhone,
      input.receiverIdNumber,
      amount,
      feeTzs,
      senderDebitTzs,
      senderCommissionTzs,
      receiverCommissionTzs,
      hqFeeTzs,
      secretPinSalt,
      secretPinHash,
      input.isTrial ? 1 : 0,
      nowIso,
      nowIso
    );

    db.prepare(
      `INSERT INTO avalon_pay_float_ledger (
         id, agent_id, agent_code, ref_code, entry_type, delta_tzs, before_tzs, after_tzs, summary, actor, created_at
       ) VALUES (?, ?, ?, ?, 'OTC_ISSUE_DEBIT', ?, ?, ?, ?, ?, ?)`
    ).run(
      `avfl-${crypto.randomUUID()}`,
      input.senderAgentId,
      String(senderRow.agent_code),
      refCode,
      -senderDebitTzs,
      beforeTzs,
      afterTzs,
      `Kutoa Secret PIN (${refCode}) kwa ${input.receiverName} -> Escrow (${amount} + ada ${feeTzs})`,
      `AGENT:${String(senderRow.agent_code)}`,
      nowIso
    );

    db.exec('COMMIT;');
    const transfer = mapOtcTransferRow(
      db
        .prepare(`SELECT * FROM avalon_pay_otc_transfers WHERE id = ?`)
        .get(id) as Record<string, unknown>
    );
    const senderAgent = findAvalonPayAgentById(input.senderAgentId)!;
    return { ok: true, transfer, secretPin, senderAgent };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function lookupAvalonPayOtcTransferByRef(refCode: string) {
  const db = ensureDb();
  const row = db
    .prepare(
      `SELECT id, ref_code, sender_agent_code, sender_business_name, receiver_name, receiver_phone,
              receiver_id_number, amount_tzs, fee_tzs, receiver_commission_tzs, pin_attempts,
              status, is_trial, receiving_agent_code, created_at
       FROM avalon_pay_otc_transfers
       WHERE UPPER(ref_code) = UPPER(?)
       LIMIT 1`
    )
    .get(refCode.trim()) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    refCode: String(row.ref_code),
    senderAgentCode: String(row.sender_agent_code),
    senderBusinessName: String(row.sender_business_name),
    receiverName: String(row.receiver_name),
    receiverPhoneMasked: maskPhoneValue(String(row.receiver_phone || '')),
    idRequired: String(row.receiver_id_number || '').trim().length > 0,
    amountTzs: Number(row.amount_tzs || 0),
    feeTzs: Number(row.fee_tzs || 0),
    receiverCommissionTzs: Number(row.receiver_commission_tzs || 0),
    pinAttempts: Number(row.pin_attempts || 0),
    status: String(row.status) as AvalonPayOtcStatus,
    isTrial: Number(row.is_trial || 0) === 1,
    receivingAgentCode: row.receiving_agent_code ? String(row.receiving_agent_code) : null,
    createdAt: String(row.created_at),
  };
}

export function redeemAvalonPayOtcTransfer(input: {
  receivingAgentId: string;
  refCode: string;
  secretPin: string;
  receiverIdNumber: string;
  faceVerified: boolean;
}):
  | {
      ok: true;
      transfer: AvalonPayOtcTransferRecord;
      receivingAgent: AvalonPayAgentRecord;
    }
  | {
      ok: false;
      code:
        | 'AGENT_FROZEN'
        | 'NOT_FOUND'
        | 'NOT_PENDING'
        | 'LOCKED'
        | 'FACE_NOT_VERIFIED'
        | 'ID_MISMATCH'
        | 'INVALID_PIN';
      pinAttempts?: number;
      remainingAttempts?: number;
    } {
  const db = ensureDb();
  if (!input.faceVerified) {
    return { ok: false, code: 'FACE_NOT_VERIFIED' };
  }

  db.exec('BEGIN IMMEDIATE;');
  try {
    const recvRow = db
      .prepare(
        `SELECT id, agent_code, business_name, float_balance_tzs, commission_earned_tzs, status
         FROM avalon_pay_agents WHERE id = ? LIMIT 1`
      )
      .get(input.receivingAgentId) as
      | {
          id: string;
          agent_code: string;
          business_name: string;
          float_balance_tzs: number;
          commission_earned_tzs: number;
          status: string;
        }
      | undefined;
    if (!recvRow || recvRow.status === 'FROZEN') {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'AGENT_FROZEN' };
    }

    const trRow = db
      .prepare(
        `SELECT * FROM avalon_pay_otc_transfers WHERE UPPER(ref_code) = UPPER(?) LIMIT 1`
      )
      .get(input.refCode.trim()) as Record<string, unknown> | undefined;
    if (!trRow) {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'NOT_FOUND' };
    }

    const status = String(trRow.status);
    if (status === 'LOCKED') {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'LOCKED' };
    }
    if (status !== 'PENDING') {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'NOT_PENDING' };
    }

    const storedId = normalizeIdCompare(String(trRow.receiver_id_number || ''));
    if (storedId) {
      const providedId = normalizeIdCompare(input.receiverIdNumber);
      if (!providedId || providedId !== storedId) {
        db.exec('ROLLBACK;');
        return { ok: false, code: 'ID_MISMATCH' };
      }
    }

    const pinOk = verifyScryptPin(
      input.secretPin.trim(),
      String(trRow.secret_pin_salt),
      String(trRow.secret_pin_hash)
    );
    const nowIso = new Date().toISOString();
    if (!pinOk) {
      const nextAttempts = Number(trRow.pin_attempts || 0) + 1;
      const locked = nextAttempts >= 3;
      db.prepare(
        `UPDATE avalon_pay_otc_transfers
         SET pin_attempts = ?, status = ?, updated_at = ?
         WHERE id = ?`
      ).run(nextAttempts, locked ? 'LOCKED' : 'PENDING', nowIso, String(trRow.id));
      db.exec('COMMIT;');
      if (locked) {
        return { ok: false, code: 'LOCKED', pinAttempts: nextAttempts, remainingAttempts: 0 };
      }
      return {
        ok: false,
        code: 'INVALID_PIN',
        pinAttempts: nextAttempts,
        remainingAttempts: Math.max(0, 3 - nextAttempts),
      };
    }

    const amountTzs = Number(trRow.amount_tzs || 0);
    const recvComm = Number(trRow.receiver_commission_tzs || 0);
    const sendComm = Number(trRow.sender_commission_tzs || 0);
    const senderAgentId = String(trRow.sender_agent_id);
    const refCode = String(trRow.ref_code);

    const recvBefore = Number(recvRow.float_balance_tzs || 0);
    const recvAfter = recvBefore + amountTzs;

    db.prepare(
      `UPDATE avalon_pay_agents
       SET float_balance_tzs = ?, commission_earned_tzs = commission_earned_tzs + ?, updated_at = ?
       WHERE id = ?`
    ).run(recvAfter, recvComm, nowIso, input.receivingAgentId);

    db.prepare(
      `UPDATE avalon_pay_agents
       SET commission_earned_tzs = commission_earned_tzs + ?, updated_at = ?
       WHERE id = ?`
    ).run(sendComm, nowIso, senderAgentId);

    db.prepare(
      `UPDATE avalon_pay_otc_transfers
       SET status = 'PAID_OUT',
           receiving_agent_id = ?,
           receiving_agent_code = ?,
           receiving_business_name = ?,
           face_verified = 1,
           paid_out_at = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      input.receivingAgentId,
      String(recvRow.agent_code),
      String(recvRow.business_name),
      nowIso,
      nowIso,
      String(trRow.id)
    );

    db.prepare(
      `INSERT INTO avalon_pay_float_ledger (
         id, agent_id, agent_code, ref_code, entry_type, delta_tzs, before_tzs, after_tzs, summary, actor, created_at
       ) VALUES (?, ?, ?, ?, 'OTC_PAYOUT_CREDIT', ?, ?, ?, ?, ?, ?)`
    ).run(
      `avfl-${crypto.randomUUID()}`,
      input.receivingAgentId,
      String(recvRow.agent_code),
      refCode,
      amountTzs,
      recvBefore,
      recvAfter,
      `Malipo kwa Secret PIN (${refCode}) -> ${String(trRow.receiver_name)} (+float ${amountTzs}, kamisheni +${recvComm})`,
      `AGENT:${String(recvRow.agent_code)}`,
      nowIso
    );

    db.exec('COMMIT;');
    const transfer = mapOtcTransferRow(
      db
        .prepare(`SELECT * FROM avalon_pay_otc_transfers WHERE id = ?`)
        .get(String(trRow.id)) as Record<string, unknown>
    );
    const receivingAgent = findAvalonPayAgentById(input.receivingAgentId)!;
    return { ok: true, transfer, receivingAgent };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function cancelAvalonPayOtcTransfer(input: {
  id: string;
  actor: string;
  restrictToSenderAgentId?: string;
}):
  | { ok: true; transfer: AvalonPayOtcTransferRecord }
  | { ok: false; code: 'NOT_FOUND' | 'FORBIDDEN' | 'CANNOT_CANCEL' } {
  const db = ensureDb();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const trRow = db
      .prepare(`SELECT * FROM avalon_pay_otc_transfers WHERE id = ? LIMIT 1`)
      .get(input.id) as Record<string, unknown> | undefined;
    if (!trRow) {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'NOT_FOUND' };
    }
    const senderAgentId = String(trRow.sender_agent_id);
    if (input.restrictToSenderAgentId && senderAgentId !== input.restrictToSenderAgentId) {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'FORBIDDEN' };
    }
    const status = String(trRow.status);
    if (input.restrictToSenderAgentId && status !== 'PENDING') {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'CANNOT_CANCEL' };
    }
    if (!input.restrictToSenderAgentId && status !== 'PENDING' && status !== 'LOCKED') {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'CANNOT_CANCEL' };
    }

    const senderDebitTzs = Number(trRow.sender_debit_tzs || 0);
    const refCode = String(trRow.ref_code);
    const nowIso = new Date().toISOString();

    const senderRow = db
      .prepare(`SELECT agent_code, float_balance_tzs FROM avalon_pay_agents WHERE id = ? LIMIT 1`)
      .get(senderAgentId) as { agent_code: string; float_balance_tzs: number } | undefined;

    if (senderRow) {
      const beforeTzs = Number(senderRow.float_balance_tzs || 0);
      const afterTzs = beforeTzs + senderDebitTzs;
      db.prepare(
        `UPDATE avalon_pay_agents SET float_balance_tzs = ?, updated_at = ? WHERE id = ?`
      ).run(afterTzs, nowIso, senderAgentId);
      db.prepare(
        `INSERT INTO avalon_pay_float_ledger (
           id, agent_id, agent_code, ref_code, entry_type, delta_tzs, before_tzs, after_tzs, summary, actor, created_at
         ) VALUES (?, ?, ?, ?, 'OTC_REFUND_CREDIT', ?, ?, ?, ?, ?, ?)`
      ).run(
        `avfl-${crypto.randomUUID()}`,
        senderAgentId,
        String(senderRow.agent_code),
        refCode,
        senderDebitTzs,
        beforeTzs,
        afterTzs,
        `Rejesho la float baada ya kughairi muamala ${refCode}`,
        input.actor,
        nowIso
      );
    }

    db.prepare(
      `UPDATE avalon_pay_otc_transfers
       SET status = 'CANCELLED', cancelled_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(nowIso, nowIso, input.id);

    db.exec('COMMIT;');
    const transfer = mapOtcTransferRow(
      db
        .prepare(`SELECT * FROM avalon_pay_otc_transfers WHERE id = ?`)
        .get(input.id) as Record<string, unknown>
    );
    return { ok: true, transfer };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function unlockAvalonPayOtcTransfer(id: string): AvalonPayOtcTransferRecord | null {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE avalon_pay_otc_transfers
       SET status = 'PENDING', pin_attempts = 0, updated_at = ?
       WHERE id = ? AND status = 'LOCKED'`
    )
    .run(nowIso, id);
  if (Number(res.changes || 0) === 0) return null;
  return mapOtcTransferRow(
    db
      .prepare(`SELECT * FROM avalon_pay_otc_transfers WHERE id = ?`)
      .get(id) as Record<string, unknown>
  );
}

export function listAvalonPayOtcTransfersForAgent(
  agentId: string,
  limit = 40
): AvalonPayOtcTransferRecord[] {
  const db = ensureDb();
  const safeLimit = Math.min(100, Math.max(1, Math.round(limit)));
  const rows = db
    .prepare(
      `SELECT id, ref_code, sender_agent_id, sender_agent_code, sender_business_name,
              sender_name, sender_phone, receiver_name, receiver_phone, receiver_id_number,
              amount_tzs, fee_tzs, sender_debit_tzs, sender_commission_tzs, receiver_commission_tzs, hq_fee_tzs,
              pin_attempts, status, is_trial, receiving_agent_id, receiving_agent_code, receiving_business_name,
              face_verified, paid_out_at, cancelled_at, created_at, updated_at
       FROM avalon_pay_otc_transfers
       WHERE sender_agent_id = ? OR receiving_agent_id = ?
       ORDER BY created_at DESC LIMIT ?`
    )
    .all(agentId, agentId, safeLimit) as Array<Record<string, unknown>>;
  // Mask receiver ID numbers for privacy in history lists
  return rows.map((r) => {
    const mapped = mapOtcTransferRow(r);
    return {
      ...mapped,
      receiverIdNumber: mapped.receiverIdNumber
        ? maskNidaLike(mapped.receiverIdNumber)
        : '',
    };
  });
}

function maskNidaLike(raw: string): string {
  const clean = raw.trim();
  if (clean.length <= 6) return '***';
  return `${clean.slice(0, 4)}****${clean.slice(-3)}`;
}

export function listAllAvalonPayOtcTransfers(limit = 60): AvalonPayOtcTransferRecord[] {
  const db = ensureDb();
  const safeLimit = Math.min(200, Math.max(1, Math.round(limit)));
  const rows = db
    .prepare(
      `SELECT id, ref_code, sender_agent_id, sender_agent_code, sender_business_name,
              sender_name, sender_phone, receiver_name, receiver_phone, receiver_id_number,
              amount_tzs, fee_tzs, sender_debit_tzs, sender_commission_tzs, receiver_commission_tzs, hq_fee_tzs,
              pin_attempts, status, is_trial, receiving_agent_id, receiving_agent_code, receiving_business_name,
              face_verified, paid_out_at, cancelled_at, created_at, updated_at
       FROM avalon_pay_otc_transfers
       ORDER BY created_at DESC LIMIT ?`
    )
    .all(safeLimit) as Array<Record<string, unknown>>;
  return rows.map(mapOtcTransferRow);
}

export function listAvalonPayFloatLedger(
  agentId?: string,
  limit = 50
): AvalonPayFloatLedgerEntry[] {
  const db = ensureDb();
  const safeLimit = Math.min(200, Math.max(1, Math.round(limit)));
  if (agentId) {
    const rows = db
      .prepare(
        `SELECT * FROM avalon_pay_float_ledger
         WHERE agent_id = ?
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(agentId, safeLimit) as Array<Record<string, unknown>>;
    return rows.map(mapFloatLedgerRow);
  }
  const rows = db
    .prepare(
      `SELECT * FROM avalon_pay_float_ledger
       ORDER BY created_at DESC LIMIT ?`
    )
    .all(safeLimit) as Array<Record<string, unknown>>;
  return rows.map(mapFloatLedgerRow);
}

export interface AvalonPayAccountTxRecord {
  id: string;
  refCode: string;
  txType: 'AGENT_DEPOSIT' | 'AGENT_WITHDRAW' | 'TRANSFER';
  accountId: string;
  accountNo: string;
  customerName: string;
  customerPhoneMasked: string;
  agentId: string | null;
  agentCode: string | null;
  tillNumber: string | null;
  agentBusinessName: string | null;
  amountTzs: number;
  feeTzs: number;
  agentCommissionTzs: number;
  balanceBeforeTzs: number;
  balanceAfterTzs: number;
  status: 'COMPLETED' | 'PENDING' | 'CANCELLED';
  isTrial: boolean;
  summary: string;
  createdAt: string;
}

export interface CustomerSafeInfoForAgent {
  id: string;
  accountNo: string;
  fullName: string;
  phoneMasked: string;
  status: 'TRIAL' | 'ACTIVE' | 'FROZEN';
  hasNida: boolean;
  createdAt: string;
}

export interface AgentSafeInfoForCustomer {
  agentCode: string;
  tillNumber: string;
  businessName: string;
  region: string;
  districtArea: string;
  status: 'TRIAL' | 'ACTIVE';
}

function mapAccountTxRow(r: Record<string, unknown>): AvalonPayAccountTxRecord {
  const phone = String(r.customer_phone || '');
  return {
    id: String(r.id),
    refCode: String(r.ref_code),
    txType: (String(r.tx_type) as any) || 'AGENT_DEPOSIT',
    accountId: String(r.account_id),
    accountNo: String(r.account_no),
    customerName: String(r.customer_name),
    customerPhoneMasked: maskPhoneValue(phone),
    agentId: r.agent_id ? String(r.agent_id) : null,
    agentCode: r.agent_code ? String(r.agent_code) : null,
    tillNumber: r.till_number ? String(r.till_number) : null,
    agentBusinessName: r.agent_business_name ? String(r.agent_business_name) : null,
    amountTzs: Number(r.amount_tzs || 0),
    feeTzs: Number(r.fee_tzs || 0),
    agentCommissionTzs: Number(r.agent_commission_tzs || 0),
    balanceBeforeTzs: Number(r.balance_before_tzs || 0),
    balanceAfterTzs: Number(r.balance_after_tzs || 0),
    status: (String(r.status) as any) || 'COMPLETED',
    isTrial: Number(r.is_trial || 0) === 1,
    summary: String(r.summary),
    createdAt: String(r.created_at),
  };
}

export function parseCustomerIdentifier(raw: string): string {
  let clean = String(raw || '').trim();
  if (clean.toUpperCase().startsWith('AVALONPAY:')) {
    const parts = clean.split(':');
    if (parts[1]) clean = parts[1].trim();
  }
  return clean;
}

export function verifyCustomerSafeInfoForAgent(
  rawIdentifier: string
): CustomerSafeInfoForAgent | null {
  const clean = parseCustomerIdentifier(rawIdentifier);
  const row = findAvalonPayAuthRowByIdentifier(clean);
  if (!row) return null;
  const phone = String(row.phone || '');
  return {
    id: String(row.id),
    accountNo: String(row.account_no),
    fullName: String(row.full_name),
    phoneMasked: maskPhoneValue(phone),
    status:
      row.status === 'ACTIVE' || row.status === 'FROZEN' ? (row.status as any) : 'TRIAL',
    hasNida: String(row.nida_number || '').trim().length >= 8,
    createdAt: String(row.created_at),
  };
}

export function verifyAgentSafeInfoForCustomer(
  rawTillOrCode: string
): AgentSafeInfoForCustomer | null {
  const clean = String(rawTillOrCode || '').trim();
  if (!clean) return null;
  const db = ensureDb();
  let row: Record<string, unknown> | undefined;
  if (clean.toUpperCase().startsWith('AV-AG-')) {
    row = db
      .prepare(
        `SELECT agent_code, till_number, business_name, region, district_area, status
         FROM avalon_pay_agents
         WHERE UPPER(agent_code) = UPPER(?) AND status != 'FROZEN'
         LIMIT 1`
      )
      .get(clean) as Record<string, unknown> | undefined;
  } else {
    const digits = clean.replace(/\D/g, '');
    row = db
      .prepare(
        `SELECT agent_code, till_number, business_name, region, district_area, status
         FROM avalon_pay_agents
         WHERE till_number = ? AND status != 'FROZEN'
         LIMIT 1`
      )
      .get(digits) as Record<string, unknown> | undefined;
  }
  if (!row) return null;
  return {
    agentCode: String(row.agent_code),
    tillNumber: String(row.till_number),
    businessName: String(row.business_name),
    region: String(row.region || ''),
    districtArea: String(row.district_area || ''),
    status: row.status === 'ACTIVE' ? 'ACTIVE' : 'TRIAL',
  };
}

export function executeAgentDepositToCustomerAccount(input: {
  agentId: string;
  customerIdentifier: string;
  amountTzs: number;
  isTrial: boolean;
}):
  | {
      ok: true;
      tx: AvalonPayAccountTxRecord;
      customer: CustomerSafeInfoForAgent;
      agent: AvalonPayAgentRecord;
    }
  | {
      ok: false;
      code:
        | 'AGENT_FROZEN'
        | 'AGENT_NOT_FOUND'
        | 'CUSTOMER_NOT_FOUND'
        | 'CUSTOMER_FROZEN'
        | 'INSUFFICIENT_FLOAT'
        | 'INVALID_AMOUNT';
    } {
  const db = ensureDb();
  const amount = Math.round(input.amountTzs);
  if (!Number.isFinite(amount) || amount < 1000 || amount > 10_000_000) {
    return { ok: false, code: 'INVALID_AMOUNT' };
  }

  db.exec('BEGIN IMMEDIATE;');
  try {
    const agentRow = db
      .prepare(
        `SELECT id, agent_code, till_number, business_name, float_balance_tzs, commission_earned_tzs, status
         FROM avalon_pay_agents WHERE id = ? LIMIT 1`
      )
      .get(input.agentId) as Record<string, unknown> | undefined;
    if (!agentRow) {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'AGENT_NOT_FOUND' };
    }
    if (agentRow.status === 'FROZEN') {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'AGENT_FROZEN' };
    }

    const agentFloatBefore = Number(agentRow.float_balance_tzs || 0);
    if (agentFloatBefore < amount) {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'INSUFFICIENT_FLOAT' };
    }

    const cleanCust = parseCustomerIdentifier(input.customerIdentifier);
    const custRow = findAvalonPayAuthRowByIdentifier(cleanCust);
    if (!custRow) {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'CUSTOMER_NOT_FOUND' };
    }
    if (custRow.status === 'FROZEN') {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'CUSTOMER_FROZEN' };
    }

    const custBalanceBefore = Number(custRow.balance_tzs || 0);
    const custBalanceAfter = custBalanceBefore + amount;
    const agentFloatAfter = agentFloatBefore - amount;

    // Agent deposit incentive commission (flat tier: 400 / 800 / 2,000)
    const commissionTzs = amount < 100_000 ? 400 : amount < 1_000_000 ? 800 : 2_000;
    const nowIso = new Date().toISOString();
    const yr = new Date().getFullYear();
    const refCode = `AV-DP-${yr}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const txId = `avtx-${crypto.randomUUID()}`;

    // 1. Credit customer wallet
    db.prepare(`UPDATE avalon_pay_accounts SET balance_tzs = ?, updated_at = ? WHERE id = ?`).run(
      custBalanceAfter,
      nowIso,
      String(custRow.id)
    );

    // 2. Debit agent float, credit commission
    db.prepare(
      `UPDATE avalon_pay_agents
       SET float_balance_tzs = ?, commission_earned_tzs = commission_earned_tzs + ?, updated_at = ?
       WHERE id = ?`
    ).run(agentFloatAfter, commissionTzs, nowIso, input.agentId);

    // 3. Log customer account tx
    db.prepare(
      `INSERT INTO avalon_pay_account_txs (
         id, ref_code, tx_type, account_id, account_no, customer_name, customer_phone,
         agent_id, agent_code, till_number, agent_business_name,
         amount_tzs, fee_tzs, agent_commission_tzs, balance_before_tzs, balance_after_tzs,
         status, is_trial, summary, created_at
       ) VALUES (?, ?, 'AGENT_DEPOSIT', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'COMPLETED', ?, ?, ?)`
    ).run(
      txId,
      refCode,
      String(custRow.id),
      String(custRow.account_no),
      String(custRow.full_name),
      String(custRow.phone),
      input.agentId,
      String(agentRow.agent_code),
      String(agentRow.till_number),
      String(agentRow.business_name),
      amount,
      commissionTzs,
      custBalanceBefore,
      custBalanceAfter,
      input.isTrial ? 1 : 0,
      `Weka pesa kupitia Wakala ${agentRow.business_name} (Till ${agentRow.till_number})`,
      nowIso
    );

    // 4. Log agent float ledger
    db.prepare(
      `INSERT INTO avalon_pay_float_ledger (
         id, agent_id, agent_code, ref_code, entry_type, delta_tzs, before_tzs, after_tzs, summary, actor, created_at
       ) VALUES (?, ?, ?, ?, 'CUSTOMER_CASH_IN_DEBIT', ?, ?, ?, ?, ?, ?)`
    ).run(
      `avfl-${crypto.randomUUID()}`,
      input.agentId,
      String(agentRow.agent_code),
      refCode,
      -amount,
      agentFloatBefore,
      agentFloatAfter,
      `Kuweka pesa kwa mteja ${custRow.full_name} (${custRow.account_no})`,
      `AGENT:${String(agentRow.agent_code)}`,
      nowIso
    );

    // 5. Append audit
    appendAvalonPayAudit({
      actor: `AGENT:${String(agentRow.agent_code)}`,
      action: 'CUSTOMER_DEPOSIT_COMPLETED',
      summary: `Wakala ${agentRow.agent_code} amemwekea mteja ${custRow.account_no} (${custRow.full_name}) TZS ${amount.toLocaleString()} · Kamisheni +TZS ${commissionTzs.toLocaleString()}`,
      details: { refCode, amount, accountNo: custRow.account_no, agentCode: agentRow.agent_code },
    });

    db.exec('COMMIT;');

    const tx = mapAccountTxRow(
      db.prepare(`SELECT * FROM avalon_pay_account_txs WHERE id = ?`).get(txId) as Record<string, unknown>
    );
    const agent = findAvalonPayAgentById(input.agentId)!;
    const customer = verifyCustomerSafeInfoForAgent(String(custRow.account_no))!;
    return { ok: true, tx, customer, agent };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function executeCustomerWithdrawalAtAgent(input: {
  accountId: string;
  customerPin: string;
  agentTillOrCode: string;
  amountTzs: number;
  isTrial: boolean;
}):
  | {
      ok: true;
      tx: AvalonPayAccountTxRecord;
      newCustomerBalanceTzs: number;
      agentSafe: AgentSafeInfoForCustomer;
    }
  | {
      ok: false;
      code:
        | 'CUSTOMER_NOT_FOUND'
        | 'CUSTOMER_FROZEN'
        | 'WRONG_PIN'
        | 'AGENT_NOT_FOUND'
        | 'AGENT_FROZEN'
        | 'INSUFFICIENT_BALANCE'
        | 'INVALID_AMOUNT';
    } {
  const db = ensureDb();
  const amount = Math.round(input.amountTzs);
  if (!Number.isFinite(amount) || amount < 1000 || amount > 10_000_000) {
    return { ok: false, code: 'INVALID_AMOUNT' };
  }

  const { feeTzs, receiverCommissionTzs } = computeAvalonPayOtcFee(amount);
  const totalDebit = amount + feeTzs;

  db.exec('BEGIN IMMEDIATE;');
  try {
    const custRow = db
      .prepare(
        `SELECT id, account_no, full_name, phone, pin_salt, pin_hash, balance_tzs, status
         FROM avalon_pay_accounts WHERE id = ? LIMIT 1`
      )
      .get(input.accountId) as Record<string, unknown> | undefined;
    if (!custRow) {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'CUSTOMER_NOT_FOUND' };
    }
    if (custRow.status === 'FROZEN') {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'CUSTOMER_FROZEN' };
    }
    if (!verifyScryptPin(input.customerPin, String(custRow.pin_salt), String(custRow.pin_hash))) {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'WRONG_PIN' };
    }

    const custBalanceBefore = Number(custRow.balance_tzs || 0);
    if (custBalanceBefore < totalDebit) {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'INSUFFICIENT_BALANCE' };
    }

    const agentClean = String(input.agentTillOrCode || '').trim();
    let agentRow: Record<string, unknown> | undefined;
    if (agentClean.toUpperCase().startsWith('AV-AG-')) {
      agentRow = db
        .prepare(`SELECT * FROM avalon_pay_agents WHERE UPPER(agent_code) = UPPER(?) LIMIT 1`)
        .get(agentClean) as Record<string, unknown> | undefined;
    } else {
      agentRow = db
        .prepare(`SELECT * FROM avalon_pay_agents WHERE till_number = ? LIMIT 1`)
        .get(agentClean.replace(/\D/g, '')) as Record<string, unknown> | undefined;
    }

    if (!agentRow) {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'AGENT_NOT_FOUND' };
    }
    if (agentRow.status === 'FROZEN') {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'AGENT_FROZEN' };
    }

    const agentFloatBefore = Number(agentRow.float_balance_tzs || 0);
    const agentFloatAfter = agentFloatBefore + amount;
    const custBalanceAfter = custBalanceBefore - totalDebit;

    const nowIso = new Date().toISOString();
    const yr = new Date().getFullYear();
    const refCode = `AV-WD-${yr}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const txId = `avtx-${crypto.randomUUID()}`;

    // 1. Debit customer wallet
    db.prepare(`UPDATE avalon_pay_accounts SET balance_tzs = ?, updated_at = ? WHERE id = ?`).run(
      custBalanceAfter,
      nowIso,
      input.accountId
    );

    // 2. Credit agent float (agent handed physical cash), credit withdrawal commission
    db.prepare(
      `UPDATE avalon_pay_agents
       SET float_balance_tzs = ?, commission_earned_tzs = commission_earned_tzs + ?, updated_at = ?
       WHERE id = ?`
    ).run(agentFloatAfter, receiverCommissionTzs, nowIso, String(agentRow.id));

    // 3. Log customer account tx
    db.prepare(
      `INSERT INTO avalon_pay_account_txs (
         id, ref_code, tx_type, account_id, account_no, customer_name, customer_phone,
         agent_id, agent_code, till_number, agent_business_name,
         amount_tzs, fee_tzs, agent_commission_tzs, balance_before_tzs, balance_after_tzs,
         status, is_trial, summary, created_at
       ) VALUES (?, ?, 'AGENT_WITHDRAW', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?)`
    ).run(
      txId,
      refCode,
      input.accountId,
      String(custRow.account_no),
      String(custRow.full_name),
      String(custRow.phone),
      String(agentRow.id),
      String(agentRow.agent_code),
      String(agentRow.till_number),
      String(agentRow.business_name),
      amount,
      feeTzs,
      receiverCommissionTzs,
      custBalanceBefore,
      custBalanceAfter,
      input.isTrial ? 1 : 0,
      `Kutoa pesa kwa Wakala ${agentRow.business_name} (Till ${agentRow.till_number})`,
      nowIso
    );

    // 4. Log agent float ledger
    db.prepare(
      `INSERT INTO avalon_pay_float_ledger (
         id, agent_id, agent_code, ref_code, entry_type, delta_tzs, before_tzs, after_tzs, summary, actor, created_at
       ) VALUES (?, ?, ?, ?, 'CUSTOMER_CASH_OUT_CREDIT', ?, ?, ?, ?, ?, ?)`
    ).run(
      `avfl-${crypto.randomUUID()}`,
      String(agentRow.id),
      String(agentRow.agent_code),
      refCode,
      amount,
      agentFloatBefore,
      agentFloatAfter,
      `Kumlipa fedha taslimu mteja ${custRow.full_name} (${custRow.account_no})`,
      `CUSTOMER:${String(custRow.account_no)}`,
      nowIso
    );

    // 5. Append audit
    appendAvalonPayAudit({
      actor: `CUSTOMER:${String(custRow.account_no)}`,
      action: 'CUSTOMER_WITHDRAWAL_COMPLETED',
      summary: `Mteja ${custRow.account_no} (${custRow.full_name}) ametoa TZS ${amount.toLocaleString()} kwa Wakala ${agentRow.agent_code} (Till ${agentRow.till_number})`,
      details: { refCode, amount, feeTzs, accountNo: custRow.account_no, tillNumber: agentRow.till_number },
    });

    db.exec('COMMIT;');

    const tx = mapAccountTxRow(
      db.prepare(`SELECT * FROM avalon_pay_account_txs WHERE id = ?`).get(txId) as Record<string, unknown>
    );
    const agentSafe: AgentSafeInfoForCustomer = {
      agentCode: String(agentRow.agent_code),
      tillNumber: String(agentRow.till_number),
      businessName: String(agentRow.business_name),
      region: String(agentRow.region || ''),
      districtArea: String(agentRow.district_area || ''),
      status: agentRow.status === 'ACTIVE' ? 'ACTIVE' : 'TRIAL',
    };
    return { ok: true, tx, newCustomerBalanceTzs: custBalanceAfter, agentSafe };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function executeAgentAssistedWithdrawal(input: {
  agentId: string;
  customerIdentifier: string;
  customerPin: string;
  amountTzs: number;
  isTrial: boolean;
}):
  | {
      ok: true;
      tx: AvalonPayAccountTxRecord;
      customer: CustomerSafeInfoForAgent;
      agent: AvalonPayAgentRecord;
    }
  | {
      ok: false;
      code:
        | 'AGENT_NOT_FOUND'
        | 'AGENT_FROZEN'
        | 'CUSTOMER_NOT_FOUND'
        | 'CUSTOMER_FROZEN'
        | 'WRONG_PIN'
        | 'INSUFFICIENT_BALANCE'
        | 'INVALID_AMOUNT';
    } {
  const clean = parseCustomerIdentifier(input.customerIdentifier);
  const custAuth = findAvalonPayAuthRowByIdentifier(clean);
  if (!custAuth) return { ok: false, code: 'CUSTOMER_NOT_FOUND' };

  const agent = findAvalonPayAgentById(input.agentId);
  if (!agent) return { ok: false, code: 'AGENT_NOT_FOUND' };

  const res = executeCustomerWithdrawalAtAgent({
    accountId: String(custAuth.id),
    customerPin: input.customerPin,
    agentTillOrCode: agent.tillNumber,
    amountTzs: input.amountTzs,
    isTrial: input.isTrial,
  });

  if (!res.ok) {
    return { ok: false, code: res.code as any };
  }

  const updatedAgent = findAvalonPayAgentById(input.agentId)!;
  const customerSafe = verifyCustomerSafeInfoForAgent(String(custAuth.account_no))!;
  return { ok: true, tx: res.tx, customer: customerSafe, agent: updatedAgent };
}

export function listAvalonPayAccountTxs(
  accountId: string,
  limit = 30
): AvalonPayAccountTxRecord[] {
  const db = ensureDb();
  const safeLimit = Math.min(100, Math.max(1, Math.round(limit)));
  const rows = db
    .prepare(
      `SELECT * FROM avalon_pay_account_txs
       WHERE account_id = ?
       ORDER BY created_at DESC LIMIT ?`
    )
    .all(accountId, safeLimit) as Array<Record<string, unknown>>;
  return rows.map(mapAccountTxRow);
}

export function upgradeCustomerToAvalonAgent(input: {
  accountId: string;
  businessName: string;
  ownerName: string;
  dob?: string;
  idType?: string;
  idNumber?: string;
  nidaNumber: string;
  address?: string;
  region: string;
  districtArea: string;
  guarantorName: string;
  guarantorPhone: string;
  photoUrl?: string;
  idPhotoUrl?: string;
  initialFloatTzs?: number;
  dailyLimitTzs?: number;
}):
  | { ok: true; agent: AvalonPayAgentRecord; accountNo: string }
  | { ok: false; code: 'CUSTOMER_NOT_FOUND' | 'ALREADY_AGENT' | 'INVALID_NIDA' | 'MISSING_FIELDS' } {
  const db = ensureDb();
  const idTypeClean = (input.idType || 'NIDA').trim().toUpperCase();
  const idNumClean = String(input.idNumber || input.nidaNumber || '').trim();
  const nidaClean = String(input.nidaNumber || idNumClean || '').trim();
  if (idNumClean.length < 5 || !input.businessName.trim() || !input.guarantorName.trim()) {
    return { ok: false, code: 'MISSING_FIELDS' };
  }

  db.exec('BEGIN IMMEDIATE;');
  try {
    const custRow = db
      .prepare(`SELECT * FROM avalon_pay_accounts WHERE id = ? LIMIT 1`)
      .get(input.accountId) as Record<string, unknown> | undefined;
    if (!custRow) {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'CUSTOMER_NOT_FOUND' };
    }

    const phone = String(custRow.phone || '');
    const existingAgent = db
      .prepare(`SELECT id FROM avalon_pay_agents WHERE phone = ? LIMIT 1`)
      .get(phone);
    if (existingAgent) {
      db.exec('ROLLBACK;');
      return { ok: false, code: 'ALREADY_AGENT' };
    }

    const resolvedPassportPhoto = (input.photoUrl || String(custRow.passport_photo_url || '')).trim();
    const resolvedIdPhoto = (input.idPhotoUrl || String(custRow.nida_photo_url || '')).trim();

    // Update customer KYC metadata
    db.prepare(
      `UPDATE avalon_pay_accounts
       SET id_type = ?, id_number = ?, nida_number = ?, passport_photo_url = ?, nida_photo_url = ?, address = ?, region = ?, dob = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      idTypeClean,
      idNumClean,
      nidaClean,
      resolvedPassportPhoto,
      resolvedIdPhoto,
      (input.address || String(custRow.address || '')).trim(),
      input.region.trim() || String(custRow.region || 'Dar es Salaam'),
      (input.dob || String(custRow.dob || '')).trim(),
      new Date().toISOString(),
      input.accountId
    );

    // Create official agent profile linked to this customer
    const { agentCode, tillNumber } = generateUniqueAgentCodes();
    const agentId = `avag-${crypto.randomUUID()}`;
    const nowIso = new Date().toISOString();
    const pinSalt = String(custRow.pin_salt);
    const pinHash = String(custRow.pin_hash); // share secure account PIN or agent credentials
    const initialFloat = Math.max(0, Math.round(input.initialFloatTzs || 0));
    const dailyLimit = Math.max(500_000, Math.min(100_000_000, Math.round(input.dailyLimitTzs || 5_000_000)));

    db.prepare(
      `INSERT INTO avalon_pay_agents (
         id, agent_code, till_number, business_name, owner_name, phone,
         dob, id_type, id_number, nida_number, address, region, district_area,
         guarantor_name, guarantor_phone, photo_url, id_photo_url,
         pin_salt, pin_hash, float_balance_tzs, daily_limit_tzs, status, created_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'TRIAL', 'CUSTOMER_UPGRADE', ?, ?)`
    ).run(
      agentId,
      agentCode,
      tillNumber,
      input.businessName.trim(),
      input.ownerName.trim() || String(custRow.full_name),
      phone,
      (input.dob || '').trim(),
      idTypeClean,
      idNumClean,
      nidaClean,
      (input.address || '').trim(),
      input.region.trim() || 'Dar es Salaam',
      input.districtArea.trim(),
      input.guarantorName.trim(),
      input.guarantorPhone.trim(),
      resolvedPassportPhoto,
      resolvedIdPhoto,
      pinSalt,
      pinHash,
      initialFloat,
      dailyLimit,
      nowIso,
      nowIso
    );

    if (initialFloat > 0) {
      db.prepare(
        `INSERT INTO avalon_pay_float_ledger (
           id, agent_id, agent_code, ref_code, entry_type, delta_tzs, before_tzs, after_tzs, summary, actor, created_at
         ) VALUES (?, ?, ?, ?, 'INITIAL_UPGRADE_TOPUP', ?, 0, ?, ?, ?, ?)`
      ).run(
        `avfl-${crypto.randomUUID()}`,
        agentId,
        agentCode,
        `AV-UPG-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        initialFloat,
        initialFloat,
        `Uboreshaji wa akaunti ya mteja kuwa Wakala Rasmi wa Avalon Pay`,
        `CUSTOMER:${String(custRow.account_no)}`,
        nowIso
      );
    }

    appendAvalonPayAudit({
      actor: `CUSTOMER:${String(custRow.account_no)}`,
      action: 'CUSTOMER_UPGRADED_TO_AGENT',
      summary: `Mteja ${custRow.account_no} (${custRow.full_name}) amejisajili kuwa Wakala Rasmi · Till ${tillNumber}`,
      details: { accountNo: custRow.account_no, agentCode, tillNumber, businessName: input.businessName },
    });

    db.exec('COMMIT;');
    const agent = findAvalonPayAgentById(agentId)!;
    return { ok: true, agent, accountNo: String(custRow.account_no) };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export interface BranchAssetRecord {
  id: string;
  branchId: string;
  branchName: string;
  itemName: string;
  category: string;
  barcode: string;
  serialNumber: string;
  qty: number;
  condition: string;
  status: string;
  assignedStaffName: string;
  assignedStaffPhone: string;
  ownerSignature: string;
  staffSignature: string;
  handedOverAt: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

function mapBranchAssetRow(r: Record<string, unknown>): BranchAssetRecord {
  return {
    id: String(r.id),
    branchId: String(r.branch_id || 'MAIN'),
    branchName: String(r.branch_name || 'Duka Kuu'),
    itemName: String(r.item_name),
    category: String(r.category || 'VITENDEA KAZI'),
    barcode: String(r.barcode),
    serialNumber: String(r.serial_number || ''),
    qty: Number(r.qty || 1),
    condition: String(r.condition || 'NEW'),
    status: String(r.status || 'ASSIGNED'),
    assignedStaffName: String(r.assigned_staff_name || ''),
    assignedStaffPhone: String(r.assigned_staff_phone || ''),
    ownerSignature: String(r.owner_signature || ''),
    staffSignature: String(r.staff_signature || ''),
    handedOverAt: String(r.handed_over_at || ''),
    notes: String(r.notes || ''),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function listBranchAssets(branchId?: string, limit = 100): BranchAssetRecord[] {
  const db = ensureDb();
  const safeLimit = Math.min(300, Math.max(1, Math.round(limit)));
  if (branchId && branchId !== 'ALL') {
    const rows = db
      .prepare(`SELECT * FROM branch_inventory_assets WHERE branch_id = ? ORDER BY created_at DESC LIMIT ?`)
      .all(branchId, safeLimit) as Array<Record<string, unknown>>;
    return rows.map(mapBranchAssetRow);
  }
  const rows = db
    .prepare(`SELECT * FROM branch_inventory_assets ORDER BY created_at DESC LIMIT ?`)
    .all(safeLimit) as Array<Record<string, unknown>>;
  return rows.map(mapBranchAssetRow);
}

export function createBranchAsset(input: {
  branchId: string;
  branchName: string;
  itemName: string;
  category: string;
  serialNumber?: string;
  qty?: number;
  condition: string;
  assignedStaffName: string;
  assignedStaffPhone: string;
  ownerSignature: string;
  staffSignature: string;
  notes?: string;
}): BranchAssetRecord {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  const id = `ast-${crypto.randomUUID()}`;
  const yr = new Date().getFullYear();
  const barcode = `AV-BAR-${yr}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  db.prepare(
    `INSERT INTO branch_inventory_assets (
       id, branch_id, branch_name, item_name, category, barcode, serial_number,
       qty, condition, status, assigned_staff_name, assigned_staff_phone,
       owner_signature, staff_signature, handed_over_at, notes, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ASSIGNED', ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.branchId || 'MAIN',
    input.branchName || 'Duka Kuu',
    input.itemName.trim(),
    input.category || 'VITENDEA KAZI',
    barcode,
    input.serialNumber?.trim() || '',
    Math.max(1, Math.round(input.qty || 1)),
    input.condition || 'NEW',
    input.assignedStaffName.trim(),
    input.assignedStaffPhone.trim(),
    input.ownerSignature.trim(),
    input.staffSignature.trim(),
    nowIso,
    input.notes?.trim() || '',
    nowIso,
    nowIso
  );

  return mapBranchAssetRow(
    db.prepare(`SELECT * FROM branch_inventory_assets WHERE id = ?`).get(id) as Record<string, unknown>
  );
}

export function updateBranchAsset(
  id: string,
  patch: {
    branchId?: string;
    branchName?: string;
    itemName?: string;
    category?: string;
    serialNumber?: string;
    qty?: number;
    condition?: string;
    status?: string;
    assignedStaffName?: string;
    assignedStaffPhone?: string;
    notes?: string;
  }
): BranchAssetRecord | null {
  const db = ensureDb();
  const existing = db
    .prepare(`SELECT * FROM branch_inventory_assets WHERE id = ?`)
    .get(id) as Record<string, unknown> | undefined;
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  const nextQty =
    typeof patch.qty === 'number' && Number.isFinite(patch.qty)
      ? Math.max(1, Math.round(patch.qty))
      : Number(existing.qty || 1);

  db.prepare(
    `UPDATE branch_inventory_assets
     SET branch_id = ?,
         branch_name = ?,
         item_name = ?,
         category = ?,
         serial_number = ?,
         qty = ?,
         condition = ?,
         status = ?,
         assigned_staff_name = ?,
         assigned_staff_phone = ?,
         notes = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(
    patch.branchId !== undefined ? patch.branchId.trim() || 'MAIN' : String(existing.branch_id || 'MAIN'),
    patch.branchName !== undefined ? patch.branchName.trim() || 'Duka Kuu' : String(existing.branch_name || 'Duka Kuu'),
    patch.itemName !== undefined ? patch.itemName.trim() || String(existing.item_name) : String(existing.item_name),
    patch.category !== undefined ? patch.category.trim() || 'VITENDEA KAZI' : String(existing.category || 'VITENDEA KAZI'),
    patch.serialNumber !== undefined ? patch.serialNumber.trim() : String(existing.serial_number || ''),
    nextQty,
    patch.condition !== undefined ? patch.condition.trim() || 'NEW' : String(existing.condition || 'NEW'),
    patch.status !== undefined ? patch.status.trim() || 'ASSIGNED' : String(existing.status || 'ASSIGNED'),
    patch.assignedStaffName !== undefined
      ? patch.assignedStaffName.trim()
      : String(existing.assigned_staff_name || ''),
    patch.assignedStaffPhone !== undefined
      ? patch.assignedStaffPhone.trim()
      : String(existing.assigned_staff_phone || ''),
    patch.notes !== undefined ? patch.notes.trim() : String(existing.notes || ''),
    nowIso,
    id
  );

  const updated = db
    .prepare(`SELECT * FROM branch_inventory_assets WHERE id = ?`)
    .get(id) as Record<string, unknown> | undefined;
  return updated ? mapBranchAssetRow(updated) : null;
}

export function deleteBranchAsset(id: string): boolean {
  const db = ensureDb();
  const res = db.prepare(`DELETE FROM branch_inventory_assets WHERE id = ?`).run(id);
  return res.changes > 0;
}

export interface BranchAuthorizedDeviceRecord {
  deviceToken: string;
  branchId: string;
  branchName: string;
  deviceName: string;
  deviceType: string;
  isApproved: boolean;
  lastActiveAt: string;
  createdAt: string;
}

function mapAuthorizedDeviceRow(r: Record<string, unknown>): BranchAuthorizedDeviceRecord {
  return {
    deviceToken: String(r.device_token),
    branchId: String(r.branch_id || 'MAIN'),
    branchName: String(r.branch_name || 'Duka Kuu'),
    deviceName: String(r.device_name || ''),
    deviceType: String(r.device_type || 'PC'),
    isApproved: Number(r.is_approved || 0) === 1,
    lastActiveAt: String(r.last_active_at || r.created_at || ''),
    createdAt: String(r.created_at || ''),
  };
}

export function listBranchAuthorizedDevices(
  branchId?: string,
  limit = 200
): BranchAuthorizedDeviceRecord[] {
  const db = ensureDb();
  const safeLimit = Math.min(300, Math.max(1, Math.round(limit)));
  if (branchId && branchId !== 'ALL') {
    const rows = db
      .prepare(
        `SELECT * FROM branch_authorized_devices
         WHERE branch_id = ?
         ORDER BY last_active_at DESC
         LIMIT ?`
      )
      .all(branchId, safeLimit) as Array<Record<string, unknown>>;
    return rows.map(mapAuthorizedDeviceRow);
  }
  const rows = db
    .prepare(
      `SELECT * FROM branch_authorized_devices
       ORDER BY last_active_at DESC
       LIMIT ?`
    )
    .all(safeLimit) as Array<Record<string, unknown>>;
  return rows.map(mapAuthorizedDeviceRow);
}

export function createBranchAuthorizedDevice(input: {
  branchId: string;
  branchName: string;
  deviceName: string;
  deviceType: string;
  isApproved?: boolean;
}): BranchAuthorizedDeviceRecord {
  const db = ensureDb();
  const nowIso = new Date().toISOString();
  const deviceToken = `AV-DEV-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const isApproved = input.isApproved === false ? 0 : 1;

  db.prepare(
    `INSERT INTO branch_authorized_devices (
       device_token, branch_id, branch_name, device_name, device_type,
       is_approved, last_active_at, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    deviceToken,
    input.branchId.trim() || 'MAIN',
    input.branchName.trim() || 'Duka Kuu',
    input.deviceName.trim(),
    input.deviceType.trim() || 'PC',
    isApproved,
    nowIso,
    nowIso
  );

  return mapAuthorizedDeviceRow(
    db
      .prepare(`SELECT * FROM branch_authorized_devices WHERE device_token = ?`)
      .get(deviceToken) as Record<string, unknown>
  );
}

export function updateBranchAuthorizedDevice(
  deviceToken: string,
  patch: {
    branchId?: string;
    branchName?: string;
    deviceName?: string;
    deviceType?: string;
    isApproved?: boolean;
  }
): BranchAuthorizedDeviceRecord | null {
  const db = ensureDb();
  const existing = db
    .prepare(`SELECT * FROM branch_authorized_devices WHERE device_token = ?`)
    .get(deviceToken) as Record<string, unknown> | undefined;
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  db.prepare(
    `UPDATE branch_authorized_devices
     SET branch_id = ?,
         branch_name = ?,
         device_name = ?,
         device_type = ?,
         is_approved = ?,
         last_active_at = ?
     WHERE device_token = ?`
  ).run(
    patch.branchId !== undefined ? patch.branchId.trim() || 'MAIN' : String(existing.branch_id || 'MAIN'),
    patch.branchName !== undefined ? patch.branchName.trim() || 'Duka Kuu' : String(existing.branch_name || 'Duka Kuu'),
    patch.deviceName !== undefined ? patch.deviceName.trim() || String(existing.device_name) : String(existing.device_name),
    patch.deviceType !== undefined ? patch.deviceType.trim() || 'PC' : String(existing.device_type || 'PC'),
    patch.isApproved !== undefined ? (patch.isApproved ? 1 : 0) : Number(existing.is_approved || 0),
    nowIso,
    deviceToken
  );

  const updated = db
    .prepare(`SELECT * FROM branch_authorized_devices WHERE device_token = ?`)
    .get(deviceToken) as Record<string, unknown> | undefined;
  return updated ? mapAuthorizedDeviceRow(updated) : null;
}

export function deleteBranchAuthorizedDevice(deviceToken: string): boolean {
  const db = ensureDb();
  const res = db
    .prepare(`DELETE FROM branch_authorized_devices WHERE device_token = ?`)
    .run(deviceToken);
  return res.changes > 0;
}

export function listAvalonPayAgentServedCustomerTxs(
  agentId: string,
  limit = 40
): AvalonPayAccountTxRecord[] {
  const db = ensureDb();
  const safeLimit = Math.min(100, Math.max(1, Math.round(limit)));
  const rows = db
    .prepare(
      `SELECT * FROM avalon_pay_account_txs
       WHERE agent_id = ?
       ORDER BY created_at DESC LIMIT ?`
    )
    .all(agentId, safeLimit) as Array<Record<string, unknown>>;
  return rows.map(mapAccountTxRow);
}

function mapCompliancePermitRow(r: Record<string, unknown>): CompliancePermitRecord {
  return {
    id: String(r.id),
    businessOrBranchName: String(r.business_or_branch_name || 'AVALON'),
    category: (String(r.category || 'BUSINESS_LICENSE') as CompliancePermitCategory),
    title: String(r.title || ''),
    permitNumber: String(r.permit_number || ''),
    issuer: String(r.issuer || ''),
    holderName: String(r.holder_name || ''),
    holderPhone: String(r.holder_phone || ''),
    issueDate: String(r.issue_date || ''),
    expiryDate: String(r.expiry_date || ''),
    alertDaysBefore: Number(r.alert_days_before ?? 30),
    renewalCostTzs: Number(r.renewal_cost_tzs ?? 0),
    notes: String(r.notes || ''),
    updatedBy: String(r.updated_by || ''),
    createdAt: String(r.created_at || ''),
    updatedAt: String(r.updated_at || ''),
  };
}

export function listCompliancePermits(limit = 300): CompliancePermitRecord[] {
  const db = ensureDb();
  const safeLimit = Math.min(500, Math.max(1, Math.round(limit)));
  const rows = db
    .prepare(
      `SELECT * FROM compliance_permits
       ORDER BY expiry_date ASC, updated_at DESC
       LIMIT ?`
    )
    .all(safeLimit) as Array<Record<string, unknown>>;
  return rows.map(mapCompliancePermitRow);
}

export function getCompliancePermitById(id: string): CompliancePermitRecord | null {
  const db = ensureDb();
  const row = db
    .prepare(`SELECT * FROM compliance_permits WHERE id = ?`)
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapCompliancePermitRow(row) : null;
}

export function upsertCompliancePermit(
  record: CompliancePermitRecord
): CompliancePermitRecord {
  const db = ensureDb();
  db.prepare(
    `INSERT INTO compliance_permits (
       id, business_or_branch_name, category, title, permit_number, issuer,
       holder_name, holder_phone, issue_date, expiry_date, alert_days_before,
       renewal_cost_tzs, notes, updated_by, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       business_or_branch_name = excluded.business_or_branch_name,
       category = excluded.category,
       title = excluded.title,
       permit_number = excluded.permit_number,
       issuer = excluded.issuer,
       holder_name = excluded.holder_name,
       holder_phone = excluded.holder_phone,
       issue_date = excluded.issue_date,
       expiry_date = excluded.expiry_date,
       alert_days_before = excluded.alert_days_before,
       renewal_cost_tzs = excluded.renewal_cost_tzs,
       notes = excluded.notes,
       updated_by = excluded.updated_by,
       updated_at = excluded.updated_at`
  ).run(
    record.id,
    record.businessOrBranchName,
    record.category,
    record.title,
    record.permitNumber,
    record.issuer,
    record.holderName,
    record.holderPhone,
    record.issueDate,
    record.expiryDate,
    record.alertDaysBefore,
    record.renewalCostTzs,
    record.notes,
    record.updatedBy,
    record.createdAt,
    record.updatedAt
  );
  return getCompliancePermitById(record.id) || record;
}

export function deleteCompliancePermit(id: string): boolean {
  const db = ensureDb();
  const res = db.prepare(`DELETE FROM compliance_permits WHERE id = ?`).run(id);
  return res.changes > 0;
}

// ============================================================================
// SYSTEM ANTI-HACKING SHIELD & SECURITY INCIDENT STORE
// ============================================================================

function mapSecurityIncidentRow(r: Record<string, unknown>): SecurityIncidentRecord {
  return {
    id: String(r.id),
    incidentType: String(r.incident_type || 'UNAUTHORIZED_ENDPOINT_PROBE') as SecurityIncidentType,
    severity: String(r.severity || 'WARNING') === 'CRITICAL' ? 'CRITICAL' : 'WARNING',
    blocked: Boolean(r.blocked),
    autoLocked: Boolean(r.auto_locked),
    actorUserId: r.actor_user_id ? String(r.actor_user_id) : null,
    actorName: r.actor_name ? String(r.actor_name) : null,
    actorRole: r.actor_role ? String(r.actor_role) : null,
    actorEmail: r.actor_email ? String(r.actor_email) : null,
    branchId: r.branch_id ? String(r.branch_id) : null,
    deviceId: r.device_id ? String(r.device_id) : null,
    ipAddress: r.ip_address ? String(r.ip_address) : null,
    route: String(r.route || ''),
    method: String(r.method || 'GET'),
    summary: String(r.summary || ''),
    detailsJson: String(r.details_json || '{}'),
    smsSent: Boolean(r.sms_sent),
    whatsappSent: Boolean(r.whatsapp_sent),
    resolved: Boolean(r.resolved),
    resolvedBy: r.resolved_by ? String(r.resolved_by) : null,
    resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
    createdAt: String(r.created_at || ''),
  };
}

export function recordSecurityIncident(params: {
  incidentType: SecurityIncidentType;
  severity: 'WARNING' | 'CRITICAL';
  blocked: boolean;
  autoLocked?: boolean;
  actorUserId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  actorEmail?: string | null;
  branchId?: string | null;
  deviceId?: string | null;
  ipAddress?: string | null;
  route: string;
  method: string;
  summary: string;
  details?: Record<string, unknown>;
  smsSent?: boolean;
  whatsappSent?: boolean;
}): SecurityIncidentRecord {
  return withDbTransaction(() => {
    const db = ensureDb();
    const id = `sec-${crypto.randomUUID().slice(0, 12)}`;
    const nowIso = new Date().toISOString();
    let detailsJson = '{}';
    if (params.details) {
      try {
        detailsJson = JSON.stringify(params.details).slice(0, 4000);
      } catch {
        detailsJson = '{}';
      }
    }
    db.prepare(
      `INSERT INTO security_incidents (
        id, incident_type, severity, blocked, auto_locked,
        actor_user_id, actor_name, actor_role, actor_email,
        branch_id, device_id, ip_address, route, method,
        summary, details_json, sms_sent, whatsapp_sent,
        resolved, resolved_by, resolved_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?)`
    ).run(
      id,
      params.incidentType,
      params.severity,
      params.blocked ? 1 : 0,
      params.autoLocked ? 1 : 0,
      params.actorUserId ?? null,
      params.actorName ?? null,
      params.actorRole ?? null,
      params.actorEmail ?? null,
      params.branchId ?? null,
      params.deviceId ?? null,
      params.ipAddress ?? null,
      String(params.route || '').slice(0, 240),
      String(params.method || 'GET').slice(0, 16),
      String(params.summary || '').slice(0, 600),
      detailsJson,
      params.smsSent ? 1 : 0,
      params.whatsappSent ? 1 : 0,
      nowIso
    );
    const row = db
      .prepare(`SELECT * FROM security_incidents WHERE id = ?`)
      .get(id) as Record<string, unknown>;
    return mapSecurityIncidentRow(row);
  });
}

export function updateSecurityIncidentStatus(
  id: string,
  patch: { smsSent?: boolean; whatsappSent?: boolean; autoLocked?: boolean; severity?: 'WARNING' | 'CRITICAL' }
): SecurityIncidentRecord | null {
  return withDbTransaction(() => {
    const db = ensureDb();
    const existing = db
      .prepare(`SELECT * FROM security_incidents WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) return null;
    db.prepare(
      `UPDATE security_incidents
       SET sms_sent = ?,
           whatsapp_sent = ?,
           auto_locked = ?,
           severity = ?
       WHERE id = ?`
    ).run(
      patch.smsSent !== undefined ? (patch.smsSent ? 1 : 0) : Number(existing.sms_sent || 0),
      patch.whatsappSent !== undefined ? (patch.whatsappSent ? 1 : 0) : Number(existing.whatsapp_sent || 0),
      patch.autoLocked !== undefined ? (patch.autoLocked ? 1 : 0) : Number(existing.auto_locked || 0),
      patch.severity ?? String(existing.severity || 'WARNING'),
      id
    );
    const updated = db
      .prepare(`SELECT * FROM security_incidents WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return updated ? mapSecurityIncidentRow(updated) : null;
  });
}

export function listSecurityIncidents(options?: {
  limit?: number;
  unresolvedOnly?: boolean;
}): SecurityIncidentRecord[] {
  const db = ensureDb();
  const safeLimit = Math.min(300, Math.max(1, Math.round(options?.limit ?? 120)));
  const sql = options?.unresolvedOnly
    ? `SELECT * FROM security_incidents WHERE resolved = 0 ORDER BY created_at DESC LIMIT ?`
    : `SELECT * FROM security_incidents ORDER BY created_at DESC LIMIT ?`;
  const rows = db.prepare(sql).all(safeLimit) as Array<Record<string, unknown>>;
  return rows.map(mapSecurityIncidentRow);
}

export function countRecentSecurityIncidentsForActor(
  actorUserId: string,
  withinMinutes = 10
): number {
  if (!actorUserId) return 0;
  const db = ensureDb();
  const cutoffIso = new Date(Date.now() - Math.max(1, withinMinutes) * 60_000).toISOString();
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM security_incidents
       WHERE actor_user_id = ? AND resolved = 0 AND blocked = 1 AND created_at >= ?`
    )
    .get(actorUserId, cutoffIso) as { cnt?: number } | undefined;
  return Number(row?.cnt || 0);
}

export function resolveSecurityIncident(
  id: string,
  resolvedBy: string
): SecurityIncidentRecord | null {
  return withDbTransaction(() => {
    const db = ensureDb();
    const nowIso = new Date().toISOString();
    const res = db
      .prepare(
        `UPDATE security_incidents
         SET resolved = 1, resolved_by = ?, resolved_at = ?
         WHERE id = ? AND resolved = 0`
      )
      .run(resolvedBy, nowIso, id);
    if (!res.changes) {
      const row = db
        .prepare(`SELECT * FROM security_incidents WHERE id = ?`)
        .get(id) as Record<string, unknown> | undefined;
      return row ? mapSecurityIncidentRow(row) : null;
    }
    const updated = db
      .prepare(`SELECT * FROM security_incidents WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return updated ? mapSecurityIncidentRow(updated) : null;
  });
}

export function resolveAllSecurityIncidents(resolvedBy: string): number {
  return withDbTransaction(() => {
    const db = ensureDb();
    const nowIso = new Date().toISOString();
    const res = db
      .prepare(
        `UPDATE security_incidents
         SET resolved = 1, resolved_by = ?, resolved_at = ?
         WHERE resolved = 0`
      )
      .run(resolvedBy, nowIso);
    return Number(res.changes || 0);
  });
}

export function hasKnownStaffDeviceOrIp(
  userId: string,
  deviceId: string,
  ipAddress: string
): {
  hasHistory: boolean;
  isKnown: boolean;
  isNewDevice: boolean;
  isNewIp: boolean;
  priorSessionCount: number;
} {
  const db = ensureDb();
  const rows = db
    .prepare(
      `SELECT device_id, ip_address FROM auth_sessions
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 60`
    )
    .all(userId) as Array<{ device_id: string; ip_address: string }>;

  if (rows.length === 0) {
    return {
      hasHistory: false,
      isKnown: true,
      isNewDevice: false,
      isNewIp: false,
      priorSessionCount: 0,
    };
  }

  const cleanDev = deviceId.trim().toUpperCase();
  const cleanIp = ipAddress.trim().replace(/^::ffff:/i, '');
  const matchedDevice = rows.some((r) => String(r.device_id || '').trim().toUpperCase() === cleanDev);
  const matchedIp = rows.some(
    (r) => String(r.ip_address || '').trim().replace(/^::ffff:/i, '') === cleanIp
  );

  return {
    hasHistory: true,
    isKnown: matchedDevice || matchedIp,
    isNewDevice: !matchedDevice,
    isNewIp: !matchedIp,
    priorSessionCount: rows.length,
  };
}

export function getOwnerAlertPhones(): string[] {
  const settings = getMessagingSettingsRow();
  const users = getStoredUsers();
  const candidates: string[] = [];

  if (settings.ownerAlertPhone && settings.ownerAlertPhone.trim()) {
    candidates.push(settings.ownerAlertPhone.trim());
  }

  const prodOwners = users.filter(
    (u) => u.profile.role === 'OWNER' && u.profile.active !== false && !u.isDemoAccount
  );
  const fallbackOwners =
    prodOwners.length > 0
      ? prodOwners
      : users.filter((u) => u.profile.role === 'OWNER' && u.profile.active !== false);

  for (const owner of fallbackOwners) {
    if (owner.profile.phone && owner.profile.phone.trim()) {
      candidates.push(owner.profile.phone.trim());
    }
  }

  if (settings.businessWhatsapp && settings.businessWhatsapp.trim()) {
    candidates.push(settings.businessWhatsapp.trim());
  }
  if (settings.businessPhone && settings.businessPhone.trim()) {
    candidates.push(settings.businessPhone.trim());
  }

  const deduped: string[] = [];
  const seenDigits = new Set<string>();
  for (const raw of candidates) {
    const digits = raw.replace(/\D+/g, '');
    if (digits.length < 9) continue;
    const key = digits.length >= 9 ? digits.slice(-9) : digits;
    if (seenDigits.has(key)) continue;
    seenDigits.add(key);
    deduped.push(raw);
  }
  return deduped;
}










