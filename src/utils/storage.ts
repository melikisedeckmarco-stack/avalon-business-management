import type { Business, BusinessAppState, BusinessRoute, Product } from '../businessTypes.ts';
import type {
  AppModule,
  AppRoute,
  AvalonAppState,
  Branch,
  Transaction,
  UserAccount,
} from '../types.ts';
import {
  PROVIDER_NAMES,
  SYNC_STATUS_LABELS,
  TRANSACTION_STATUS_LABELS,
  TRANSACTION_TYPE_LABELS,
} from './formatters.ts';

const OFFLINE_QUEUE_KEY = 'avalon_money_offline_queue_v3';
const CLIENT_DEVICE_ID_KEY = 'avalon_client_device_id_v1';
const OFFLINE_SNAPSHOT_KEY = 'avalon_offline_session_snapshot_v1';
const RUNTIME_MODE_KEY = 'avalon_runtime_mode_v1';
const COMPANY_RECOVERY_KEY = 'avalon_company_recovery_pack_v1';
const NAV_STATE_KEY = 'avalon_nav_state_v1';
const UI_SUBSTATE_PREFIX = 'avalon_ui_substate_v1:';

const VALID_APP_MODULES = new Set<AppModule>([
  'MONEY_SERVICES',
  'BUSINESS_MANAGEMENT',
  'OWNER_CONSOLIDATED',
  'HOTSPOT_WIFI',
  'MESSAGING_CENTER',
  'GPS_CENTER',
  'SPIN_COMMUNITY',
  'CUSTOMER_ORDERS',
  'EMPLOYMENT_CONTRACTS',
]);

const VALID_MONEY_ROUTES = new Set<AppRoute>([
  'DASHBOARD',
  'RECORD',
  'LEDGER',
  'FLOATS',
  'REPORTS',
  'AUDIT',
  'BRANCHES',
]);

const VALID_BIZ_ROUTES = new Set<BusinessRoute>([
  'BIZ_DASHBOARD',
  'POS',
  'PRODUCTS',
  'INVENTORY',
  'PURCHASES',
  'CUSTOMERS',
  'STAFF_SHIFTS',
  'BIZ_REPORTS',
  'BIZ_SETTINGS',
]);

export interface PersistedNavState {
  userId: string;
  module: AppModule;
  moneyRoute: AppRoute;
  bizRoute: BusinessRoute;
  selectedBranchId: string;
  selectedBusinessId: string;
  selectedBizBranchId: string;
  updatedAt: string;
}

export function loadPersistedNavState(userId?: string): PersistedNavState | null {
  try {
    const raw = window.localStorage.getItem(NAV_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedNavState> | null;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.userId !== 'string') {
      return null;
    }
    if (userId && parsed.userId !== userId) {
      return null;
    }
    if (!parsed.module || !VALID_APP_MODULES.has(parsed.module)) {
      return null;
    }
    const moneyRoute: AppRoute =
      parsed.moneyRoute && VALID_MONEY_ROUTES.has(parsed.moneyRoute)
        ? parsed.moneyRoute
        : 'DASHBOARD';
    const bizRoute: BusinessRoute =
      parsed.bizRoute && VALID_BIZ_ROUTES.has(parsed.bizRoute)
        ? parsed.bizRoute
        : 'BIZ_DASHBOARD';
    return {
      userId: parsed.userId,
      module: parsed.module,
      moneyRoute,
      bizRoute,
      selectedBranchId:
        typeof parsed.selectedBranchId === 'string' && parsed.selectedBranchId
          ? parsed.selectedBranchId
          : 'ALL',
      selectedBusinessId:
        typeof parsed.selectedBusinessId === 'string' ? parsed.selectedBusinessId : '',
      selectedBizBranchId:
        typeof parsed.selectedBizBranchId === 'string' && parsed.selectedBizBranchId
          ? parsed.selectedBizBranchId
          : 'ALL',
      updatedAt:
        typeof parsed.updatedAt === 'string'
          ? parsed.updatedAt
          : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function savePersistedNavState(state: PersistedNavState): void {
  try {
    window.localStorage.setItem(NAV_STATE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearPersistedNavState(): void {
  try {
    window.localStorage.removeItem(NAV_STATE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function parseNavHash(): {
  module?: AppModule;
  moneyRoute?: AppRoute;
  bizRoute?: BusinessRoute;
  businessId?: string;
} | null {
  try {
    if (typeof window === 'undefined') return null;
    const h = window.location.hash || '';
    if (!h.startsWith('#nav=')) return null;
    const payload = decodeURIComponent(h.slice(5));
    const parts = payload.split('/');
    const mod = parts[0] as AppModule | undefined;
    if (!mod || !VALID_APP_MODULES.has(mod)) return null;
    const sub = parts[1];
    const extra = parts[2];
    const result: {
      module?: AppModule;
      moneyRoute?: AppRoute;
      bizRoute?: BusinessRoute;
      businessId?: string;
    } = { module: mod };
    if (mod === 'MONEY_SERVICES' && sub && VALID_MONEY_ROUTES.has(sub as AppRoute)) {
      result.moneyRoute = sub as AppRoute;
    } else if (
      mod === 'BUSINESS_MANAGEMENT' &&
      sub &&
      VALID_BIZ_ROUTES.has(sub as BusinessRoute)
    ) {
      result.bizRoute = sub as BusinessRoute;
      if (extra) result.businessId = extra;
    }
    return result;
  } catch {
    return null;
  }
}

export function buildNavHash(params: {
  module: AppModule;
  moneyRoute: AppRoute;
  bizRoute: BusinessRoute;
  businessId?: string;
}): string {
  if (params.module === 'MONEY_SERVICES') {
    return `#nav=${encodeURIComponent(`${params.module}/${params.moneyRoute}`)}`;
  }
  if (params.module === 'BUSINESS_MANAGEMENT') {
    const bizPart = params.businessId ? `/${params.businessId}` : '';
    return `#nav=${encodeURIComponent(`${params.module}/${params.bizRoute}${bizPart}`)}`;
  }
  return `#nav=${encodeURIComponent(params.module)}`;
}

export function loadUiSubState<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(`${UI_SUBSTATE_PREFIX}${key}`);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveUiSubState<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(`${UI_SUBSTATE_PREFIX}${key}`, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export function removeUiSubState(key: string): void {
  try {
    window.localStorage.removeItem(`${UI_SUBSTATE_PREFIX}${key}`);
  } catch {
    // Ignore storage errors
  }
}

const DEMO_BRANCH_ID_SET = new Set([
  'br-kariakoo',
  'br-arusha',
  'br-mwanza',
  'br-dodoma',
]);

const DEMO_USER_ID_SET = new Set([
  'usr-owner-01',
  'usr-mgr-01',
  'usr-csh-01',
  'usr-csh-02',
  'usr-aud-01',
  'usr-biz-mgr-dldm',
  'usr-biz-cashier-dldm',
  'usr-biz-csh-stat',
]);

export interface OfflineSessionSnapshot {
  user: UserAccount;
  demoModeAllowed: boolean;
  serverState?: AvalonAppState;
  businessState?: BusinessAppState;
  savedAt: string;
}

export interface CompanyRecoveryPack {
  owner: UserAccount;
  staffAccounts: UserAccount[];
  branches: Branch[];
  businesses: Business[];
  products: Product[];
  savedAt: string;
}

export function sanitizeUserForSnapshot(user: UserAccount): UserAccount {
  const { demoAccessCode: _ignored, ...safeUser } = user;
  return safeUser;
}

function compactMoneyStateForSnapshot(
  state: AvalonAppState,
  maxTransactions = 500,
  maxAuditLogs = 120
): AvalonAppState {
  return {
    ...state,
    transactions: state.transactions.slice(0, maxTransactions),
    auditLogs: state.auditLogs.slice(0, maxAuditLogs),
  };
}

function compactBusinessStateForSnapshot(
  state: BusinessAppState,
  maxSales = 500,
  maxAuditLogs = 120
): BusinessAppState {
  return {
    ...state,
    sales: state.sales.slice(0, maxSales),
    auditLogs: state.auditLogs.slice(0, maxAuditLogs),
  };
}

export function loadOfflineSnapshot(): OfflineSessionSnapshot | null {
  try {
    const raw = window.localStorage.getItem(OFFLINE_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OfflineSessionSnapshot> | null;
    if (!parsed || !parsed.user || typeof parsed.user.id !== 'string' || typeof parsed.user.role !== 'string') {
      return null;
    }
    const demoAllowed = Boolean(parsed.demoModeAllowed);

    // If demo mode is not allowed, purge any legacy demo user from offline session
    if (!demoAllowed && DEMO_USER_ID_SET.has(parsed.user.id)) {
      window.localStorage.removeItem(OFFLINE_SNAPSHOT_KEY);
      return null;
    }

    let serverState = parsed.serverState;
    if (!demoAllowed && serverState) {
      serverState = {
        ...serverState,
        branches: serverState.branches.filter((b) => !DEMO_BRANCH_ID_SET.has(b.id)),
        transactions: serverState.transactions.filter((t) => !t.id.startsWith('tx-demo-')),
      };
    }

    let businessState = parsed.businessState;
    if (!demoAllowed && businessState) {
      businessState = {
        ...businessState,
        businesses: businessState.businesses.filter(
          (b) => b.id !== 'biz-dldm' && b.id !== 'biz-stat' && b.id !== 'biz-hw' && b.id !== 'biz-salon'
        ),
      };
    }

    return {
      user: sanitizeUserForSnapshot(parsed.user),
      demoModeAllowed: demoAllowed,
      serverState,
      businessState,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveCompanyRecoveryPack(pack: CompanyRecoveryPack): void {
  try {
    const cleanStaff = pack.staffAccounts
      .filter((u) => !DEMO_USER_ID_SET.has(u.id) && u.role !== 'OWNER')
      .map(sanitizeUserForSnapshot);
    const cleanBranches = pack.branches.filter((b) => !DEMO_BRANCH_ID_SET.has(b.id));
    const cleanBiz = pack.businesses.filter(
      (b) => b.id !== 'biz-dldm' && b.id !== 'biz-stat' && b.id !== 'biz-hw' && b.id !== 'biz-salon'
    );
    const cleanProds = pack.products.filter(
      (p) => !p.id.startsWith('prod-dldm-') && !p.id.startsWith('prod-stat-')
    );

    const payload: CompanyRecoveryPack = {
      owner: sanitizeUserForSnapshot(pack.owner),
      staffAccounts: cleanStaff,
      branches: cleanBranches,
      businesses: cleanBiz,
      products: cleanProds,
      savedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(COMPANY_RECOVERY_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota
  }
}

export function loadCompanyRecoveryPack(): CompanyRecoveryPack | null {
  try {
    const raw = window.localStorage.getItem(COMPANY_RECOVERY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CompanyRecoveryPack> | null;
    if (!parsed || !parsed.owner || typeof parsed.owner.email !== 'string') {
      return null;
    }
    return {
      owner: sanitizeUserForSnapshot(parsed.owner),
      staffAccounts: Array.isArray(parsed.staffAccounts)
        ? parsed.staffAccounts.map(sanitizeUserForSnapshot)
        : [],
      branches: Array.isArray(parsed.branches) ? parsed.branches : [],
      businesses: Array.isArray(parsed.businesses) ? parsed.businesses : [],
      products: Array.isArray(parsed.products) ? parsed.products : [],
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function clearCompanyRecoveryPack(): void {
  try {
    window.localStorage.removeItem(COMPANY_RECOVERY_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function saveOfflineSnapshot(snapshot: OfflineSessionSnapshot): void {
  try {
    const payload: OfflineSessionSnapshot = {
      user: sanitizeUserForSnapshot(snapshot.user),
      demoModeAllowed: Boolean(snapshot.demoModeAllowed),
      serverState: snapshot.serverState
        ? compactMoneyStateForSnapshot(snapshot.serverState)
        : undefined,
      businessState: snapshot.businessState
        ? compactBusinessStateForSnapshot(snapshot.businessState)
        : undefined,
      savedAt: snapshot.savedAt,
    };
    window.localStorage.setItem(OFFLINE_SNAPSHOT_KEY, JSON.stringify(payload));
  } catch {
    // Fallback with smaller history slice if localStorage quota is tight
    try {
      const minimalPayload: OfflineSessionSnapshot = {
        user: sanitizeUserForSnapshot(snapshot.user),
        demoModeAllowed: Boolean(snapshot.demoModeAllowed),
        serverState: snapshot.serverState
          ? compactMoneyStateForSnapshot(snapshot.serverState, 100, 30)
          : undefined,
        businessState: snapshot.businessState
          ? compactBusinessStateForSnapshot(snapshot.businessState, 100, 30)
          : undefined,
        savedAt: snapshot.savedAt,
      };
      window.localStorage.setItem(OFFLINE_SNAPSHOT_KEY, JSON.stringify(minimalPayload));
    } catch {
      // Ignore storage quota errors
    }
  }
}

export function clearOfflineSnapshot(): void {
  try {
    window.localStorage.removeItem(OFFLINE_SNAPSHOT_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function loadCachedRuntimeMode(): { demoModeAllowed?: boolean; bootstrapRequired?: boolean } | null {
  try {
    const raw = window.localStorage.getItem(RUNTIME_MODE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { demoModeAllowed?: unknown; bootstrapRequired?: unknown } | null;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      demoModeAllowed: typeof parsed.demoModeAllowed === 'boolean' ? parsed.demoModeAllowed : undefined,
      bootstrapRequired: typeof parsed.bootstrapRequired === 'boolean' ? parsed.bootstrapRequired : undefined,
    };
  } catch {
    return null;
  }
}

export function saveCachedRuntimeMode(mode: { demoModeAllowed?: boolean; bootstrapRequired?: boolean }): void {
  try {
    window.localStorage.setItem(RUNTIME_MODE_KEY, JSON.stringify(mode));
  } catch {
    // Ignore storage quota errors
  }
}

export function getOrCreateClientDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(CLIENT_DEVICE_ID_KEY);
    if (existing && /^DEV-WEB-[A-Z0-9]{6,12}$/.test(existing)) {
      return existing;
    }
    const bytes = new Uint8Array(4);
    if (window.crypto?.getRandomValues) {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    const suffix = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    const created = `DEV-WEB-${suffix}`;
    window.localStorage.setItem(CLIENT_DEVICE_ID_KEY, created);
    return created;
  } catch {
    return 'DEV-WEB-BROWSER';
  }
}

export function loadOfflineQueue(): Transaction[] {
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Transaction[]) : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(queue: Transaction[]): void {
  try {
    window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearOfflineQueue(): void {
  try {
    window.localStorage.removeItem(OFFLINE_QUEUE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function normalizeReference(ref: string): string {
  return ref.trim().toUpperCase().replace(/\s+/g, '');
}

export function buildIdempotencyKey(
  branchId: string,
  provider: string,
  reference: string,
  nonce?: string
): string {
  const base = `idem-${branchId}-${provider}-${normalizeReference(reference)}`;
  return nonce ? `${base}-${nonce}` : base;
}

export function isDuplicateTransaction(
  existing: Transaction[],
  reference: string,
  provider: string,
  branchId: string
): boolean {
  const normRef = normalizeReference(reference);
  const candidateKey = buildIdempotencyKey(branchId, provider, normRef);
  return existing.some(
    (tx) =>
      tx.idempotencyKey === candidateKey ||
      (normalizeReference(tx.reference) === normRef && tx.provider === provider)
  );
}

export function escapeCsvCell(val: string | number | null | undefined): string {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? String(val) : '0';
  }
  let s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s) && !/^-\d+(\.\d+)?$/.test(s)) {
    s = `'${s}`;
  }
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportTransactionsCsv(
  transactions: Transaction[],
  branchLookup: Record<string, string>,
  filenamePrefix = 'avalon-money-demo-report'
): void {
  const headers = [
    'Timestamp',
    'Branch',
    'Reference',
    'Idempotency Key',
    'Status',
    'Sync Status',
    'Type',
    'Source Channel',
    'Destination Channel',
    'Amount (TZS)',
    'Estimated Commission - Unconfirmed (TZS)',
    'Confirmed Profit (TZS)',
    'Customer / Account',
    'Recorded By',
    'Confirmed By',
    'Edited By',
    'Reversed By',
    'Reversal Reason',
    'Device ID',
    'Notes',
  ];

  const rows = transactions.map((tx) => [
    tx.createdAt,
    branchLookup[tx.branchId] || tx.branchId,
    tx.reference,
    tx.idempotencyKey,
    TRANSACTION_STATUS_LABELS[tx.status],
    SYNC_STATUS_LABELS[tx.syncStatus],
    TRANSACTION_TYPE_LABELS[tx.type],
    PROVIDER_NAMES[tx.provider],
    tx.destinationProvider ? PROVIDER_NAMES[tx.destinationProvider] : '',
    tx.amountTzs,
    tx.estimatedCommissionTzs,
    tx.confirmedProfitTzs ?? 0,
    tx.customerIdentifier,
    tx.userName,
    tx.confirmedBy || '',
    tx.editedBy || '',
    tx.reversedBy || '',
    tx.reversalReason || '',
    tx.deviceId,
    tx.notes,
  ]);

  const csvContent = [headers, ...rows]
    .map((row) => row.map(escapeCsvCell).join(','))
    .join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const dateStr = new Date().toISOString().slice(0, 10);
  link.download = `${filenamePrefix}-${dateStr}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportGenericCsv(
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
  filenamePrefix: string
): void {
  const csvContent = [headers, ...rows]
    .map((row) => row.map(escapeCsvCell).join(','))
    .join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filenamePrefix}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
