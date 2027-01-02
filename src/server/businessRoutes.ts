import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import type express from 'express';
import type {
  BranchInventory,
  Business,
  BusinessAppState,
  BusinessAuditLog,
  BusinessBranch,
  BusinessExpense,
  BusinessIndustry,
  Customer,
  CustomerCreditRepayment,
  EmployeeAttendance,
  PaymentMethodPos,
  PosPaymentSplit,
  PosSale,
  PosSaleLineItem,
  PosShift,
  Product,
  ProductCategory,
  ProductModifier,
  ProductVariant,
  PurchaseOrder,
  QueuedPosSalePayload,
  StockCount,
  StockMovement,
  StockTransfer,
  Supplier,
  SupplierPayment,
} from '../businessTypes.ts';
import {
  resolveEffectiveProductPrices,
  type BranchPriceOverride,
  type PriceTier,
} from '../utils/pricing.ts';
import { getDefaultPermissionsForRole } from '../data/businessDemoData.ts';
import {
  appendMoneyAuditDirect,
  enqueueOutboxMessage,
  findStoredUserById,
  getBusinessState,
  getMessagingSettingsRow,
  getStoredUsers,
  issuePromoSpinToken,
  saveBusinessState,
  upsertStoredUser,
  withDbTransaction,
} from '../db/sqliteStore.ts';
import { revokeAllUserSessions } from './authSecurity.ts';
import { dispatchOutboxItem } from './hotspotAndMessagingRoutes.ts';
import {
  fetchRemoteProductPhotoAsDataUrl,
  sanitizeProductImageUrl,
  saveProductPhotoDataUrl,
  searchOnlineProductPhotos,
} from './productMedia.ts';
import type { BusinessPermissionSet, UserAccount, UserRole } from '../types.ts';
import {
  containsSensitiveSecretPattern,
  formatTzs,
  isPlaceholderPhoneNumber,
  resolveDisplayBranchPhone,
} from '../utils/formatters.ts';

export interface AuthedBizRequest extends express.Request {
  authUser?: UserAccount;
}

function asStr(val: unknown): string {
  return typeof val === 'string' ? val : '';
}

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

function normCode(val: unknown): string {
  return asStr(val).trim().toUpperCase().replace(/\s+/g, '');
}

function resolveDefaultBranchPhone(requestedPhone: unknown, fallbackUserPhone?: string): string {
  let bizPhone = '';
  try {
    const msg = getMessagingSettingsRow();
    bizPhone = resolveDisplayBranchPhone(msg.businessPhone, msg.businessWhatsapp);
  } catch {
    bizPhone = '';
  }
  const fallback = bizPhone || (!isPlaceholderPhoneNumber(fallbackUserPhone) ? asStr(fallbackUserPhone).trim() : '');
  return resolveDisplayBranchPhone(asStr(requestedPhone), fallback);
}

function normalizeOptionalIsoDate(val: unknown): string | null {
  const s = asStr(val).trim().slice(0, 10);
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw { status: 400, message: 'Tarehe lazima iwe katika muundo wa YYYY-MM-DD.' };
  }
  const ts = Date.parse(`${s}T00:00:00Z`);
  if (!Number.isFinite(ts)) {
    throw { status: 400, message: 'Tarehe iliyoingizwa si sahihi.' };
  }
  return s;
}

const BIZ_PERMISSION_KEYS: Array<keyof BusinessPermissionSet> = [
  'canProcessPosSales',
  'canApplyDiscounts',
  'canProcessRefunds',
  'canManageProducts',
  'canAdjustStock',
  'canApproveTransfers',
  'canManagePurchases',
  'canManageCustomers',
  'canManageShifts',
  'canViewCostAndProfit',
  'canManageEmployees',
  'canExportReports',
];

function sanitizeBizPermOverrides(raw: unknown): Partial<BusinessPermissionSet> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const src = raw as Record<string, unknown>;
  const out: Partial<BusinessPermissionSet> = {};
  for (const key of BIZ_PERMISSION_KEYS) {
    if (typeof src[key] === 'boolean') {
      out[key] = src[key];
    }
  }
  return out;
}

function sanitizeProductVariants(raw: unknown, fallbackCost: number, fallbackPrice: number, fallbackWholesale: number): ProductVariant[] {
  if (!Array.isArray(raw)) return [];
  const out: ProductVariant[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const v = item as Record<string, unknown>;
    const name = asStr(v.name).trim();
    if (!name) continue;
    const cost = Number(v.costTzs ?? fallbackCost);
    const price = Number(v.priceTzs ?? fallbackPrice);
    const wholesale = Number(v.wholesalePriceTzs ?? fallbackWholesale);
    if (!Number.isFinite(cost) || cost < 0 || !Number.isFinite(price) || price < 0 || !Number.isFinite(wholesale) || wholesale < 0) {
      throw { status: 400, message: `Invalid price or cost for variant "${name}".` };
    }
    const sku = normCode(v.sku) || normCode(name).slice(0, 12) || makeId('VAR');
    out.push({
      id: asStr(v.id).trim() || makeId('var'),
      name,
      sku,
      barcode: asStr(v.barcode).trim() || sku,
      costTzs: Math.round(cost),
      priceTzs: Math.round(price),
      wholesalePriceTzs: Math.round(wholesale),
    });
  }
  return out;
}

function sanitizeProductModifiers(raw: unknown): ProductModifier[] {
  if (!Array.isArray(raw)) return [];
  const out: ProductModifier[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const m = item as Record<string, unknown>;
    const name = asStr(m.name).trim();
    if (!name) continue;
    const delta = Number(m.priceDeltaTzs ?? 0);
    if (!Number.isFinite(delta) || delta < 0) {
      throw { status: 400, message: `Invalid modifier price for "${name}".` };
    }
    out.push({
      id: asStr(m.id).trim() || makeId('mod'),
      name,
      priceDeltaTzs: Math.round(delta),
    });
  }
  return out;
}

function hasSensitive(values: Array<unknown>): boolean {
  return values.some((v) => {
    const s = asStr(v);
    return s ? containsSensitiveSecretPattern(s) : false;
  });
}

function makeInventoryId(
  branchId: string,
  productId: string,
  variantId: string | null
): string {
  return `${branchId}__${productId}__${variantId || 'DEFAULT'}`;
}

function getAllowedBusinessIds(user: UserAccount, state: BusinessAppState): string[] {
  if (user.role === 'OWNER' || user.role === 'AUDITOR') {
    return state.businesses.map((b) => b.id);
  }
  if (user.moduleAccess === 'MONEY_SERVICES' || user.moduleAccess === 'HOTSPOT_WIFI') {
    return [];
  }

  const branchDerivedBizIds = new Set<string>();
  const branchIdSet = new Set<string>(user.assignedBranchIds || []);
  if (user.branchId) branchIdSet.add(user.branchId);
  for (const br of state.branches) {
    if (branchIdSet.has(br.id)) {
      branchDerivedBizIds.add(br.businessId);
    }
  }

  if (branchDerivedBizIds.size > 0) {
    return Array.from(branchDerivedBizIds);
  }

  if (user.businessId && state.businesses.some((b) => b.id === user.businessId)) {
    return [user.businessId];
  }

  if (user.businessId === 'ALL' || user.role === 'BUSINESS_MANAGER' || user.role === 'MANAGER') {
    return state.businesses.map((b) => b.id);
  }

  return [];
}

function isBusinessUserAllowed(user: UserAccount): boolean {
  if (user.role === 'OWNER') return true;
  if (user.moduleAccess === 'HOTSPOT_WIFI' || user.moduleAccess === 'MONEY_SERVICES') {
    return false;
  }
  if (user.role === 'AUDITOR') return true;
  if (user.role === 'BUSINESS_MANAGER' || user.role === 'MANAGER') return true;
  return Boolean(
    user.businessId || user.branchId || (user.assignedBranchIds && user.assignedBranchIds.length > 0)
  );
}

function canAccessBusiness(
  user: UserAccount,
  businessId: string,
  state?: BusinessAppState
): boolean {
  if (!isBusinessUserAllowed(user)) return false;
  if (user.role === 'OWNER' || user.role === 'AUDITOR') return true;
  const st = state || getBusinessState();
  return getAllowedBusinessIds(user, st).includes(businessId);
}

function getAllowedBranchIds(user: UserAccount, state: BusinessAppState, businessId: string): string[] {
  const bizBranches = state.branches.filter((b) => b.businessId === businessId).map((b) => b.id);
  if (user.role === 'OWNER' || user.role === 'AUDITOR') return bizBranches;
  if (!getAllowedBusinessIds(user, state).includes(businessId)) return [];
  const assigned = new Set<string>(user.assignedBranchIds || []);
  if (user.branchId) assigned.add(user.branchId);
  const explicitBizMatches = bizBranches.filter((id) => assigned.has(id));
  if (explicitBizMatches.length > 0) {
    return explicitBizMatches;
  }
  if (user.role === 'BUSINESS_MANAGER' && (!user.assignedBranchIds || user.assignedBranchIds.length === 0)) {
    return bizBranches;
  }
  return [];
}

function canAccessBranch(user: UserAccount, state: BusinessAppState, businessId: string, branchId: string): boolean {
  if (!canAccessBusiness(user, businessId, state)) return false;
  const allowed = getAllowedBranchIds(user, state, businessId);
  return allowed.includes(branchId);
}

function hasBizPerm(user: UserAccount, perm: keyof BusinessPermissionSet): boolean {
  if (user.role === 'AUDITOR') return false;
  if (user.role === 'OWNER') return true;
  const perms = user.permissions || getDefaultPermissionsForRole(user.role);
  return Boolean(perms[perm]);
}

function appendBizAudit(
  state: BusinessAppState,
  entry: Omit<BusinessAuditLog, 'id' | 'timestamp'>
): void {
  const next: BusinessAuditLog = {
    ...entry,
    id: makeId('baud'),
    timestamp: new Date().toISOString(),
  };
  state.auditLogs = [next, ...state.auditLogs].slice(0, 400);
}

function logBizDenied(
  state: BusinessAppState,
  user: UserAccount,
  businessId: string,
  branchId: string,
  summary: string
): void {
  appendBizAudit(state, {
    userId: user.id,
    userName: user.name,
    userRole: user.role,
    businessId: businessId || 'ALL',
    branchId: branchId || 'ALL',
    deviceId: user.deviceId,
    action: 'PERMISSION_DENIED',
    summary: `Blocked (${user.role}): ${summary}`,
    severity: 'WARNING',
  });
}

function sanitizeCostAndProfit(user: UserAccount, state: BusinessAppState): BusinessAppState {
  const canViewCost =
    user.role === 'OWNER' ||
    user.role === 'AUDITOR' ||
    user.role === 'BUSINESS_MANAGER' ||
    Boolean(user.permissions?.canViewCostAndProfit);

  if (canViewCost) return state;

  return {
    ...state,
    products: state.products.map((p) => ({
      ...p,
      purchaseCostTzs: 0,
      variants: p.variants.map((v) => ({ ...v, costTzs: 0 })),
    })),
    sales: state.sales.map((s) => ({
      ...s,
      totalCostTzs: 0,
      grossProfitTzs: 0,
      items: s.items.map((i) => ({ ...i, unitCostTzs: 0 })),
    })),
  };
}

export function filterBusinessStateForUser(
  user: UserAccount,
  full: BusinessAppState
): BusinessAppState {
  if (!isBusinessUserAllowed(user)) {
    return {
      businesses: [],
      branches: [],
      terminals: [],
      categories: [],
      products: [],
      inventory: [],
      stockMovements: [],
      stockTransfers: [],
      stockCounts: [],
      suppliers: [],
      purchaseOrders: [],
      supplierPayments: [],
      customers: [],
      creditRepayments: [],
      shifts: [],
      attendance: [],
      expenses: [],
      sales: [],
      employees: [],
      auditLogs: [],
      lastPosSyncAt: null,
    };
  }

  if (user.role === 'OWNER' || user.role === 'AUDITOR') {
    return full;
  }

  const allowedBizIds = new Set(getAllowedBusinessIds(user, full));
  const allowedBranches = new Set<string>();
  for (const bId of allowedBizIds) {
    for (const brId of getAllowedBranchIds(user, full, bId)) {
      allowedBranches.add(brId);
    }
  }
  const isBizMgr =
    user.role === 'BUSINESS_MANAGER' &&
    (!user.assignedBranchIds || user.assignedBranchIds.length === 0);

  const scoped: BusinessAppState = {
    businesses: full.businesses.filter((b) => allowedBizIds.has(b.id)),
    branches: full.branches.filter((b) =>
      allowedBizIds.has(b.businessId) && (isBizMgr || allowedBranches.has(b.id))
    ),
    terminals: full.terminals.filter((t) => {
      if (!allowedBizIds.has(t.businessId)) return false;
      if (isBizMgr) return true;
      if (!allowedBranches.has(t.branchId)) return false;
      if (user.assignedTerminalIds && user.assignedTerminalIds.length > 0) {
        return user.assignedTerminalIds.includes(t.id);
      }
      return true;
    }),
    categories: full.categories.filter((c) => {
      if (!allowedBizIds.has(c.businessId)) return false;
      if (user.assignedCategoryIds && user.assignedCategoryIds.length > 0) {
        return user.assignedCategoryIds.includes(c.id);
      }
      return true;
    }),
    products: full.products.filter((p) => {
      if (!allowedBizIds.has(p.businessId)) return false;
      if (user.assignedCategoryIds && user.assignedCategoryIds.length > 0) {
        return user.assignedCategoryIds.includes(p.categoryId);
      }
      return true;
    }),
    inventory: full.inventory.filter(
      (i) => allowedBizIds.has(i.businessId) && (isBizMgr || allowedBranches.has(i.branchId))
    ),
    stockMovements: full.stockMovements.filter(
      (m) => allowedBizIds.has(m.businessId) && (isBizMgr || allowedBranches.has(m.branchId))
    ),
    stockTransfers: full.stockTransfers.filter(
      (t) =>
        allowedBizIds.has(t.businessId) &&
        (isBizMgr ||
          allowedBranches.has(t.fromBranchId) ||
          allowedBranches.has(t.toBranchId))
    ),
    stockCounts: full.stockCounts.filter(
      (c) => allowedBizIds.has(c.businessId) && (isBizMgr || allowedBranches.has(c.branchId))
    ),
    suppliers: full.suppliers.filter((s) => allowedBizIds.has(s.businessId)),
    purchaseOrders: full.purchaseOrders.filter(
      (p) => allowedBizIds.has(p.businessId) && (isBizMgr || allowedBranches.has(p.branchId))
    ),
    supplierPayments: full.supplierPayments.filter(
      (sp) => allowedBizIds.has(sp.businessId) && (isBizMgr || allowedBranches.has(sp.branchId))
    ),
    customers: full.customers.filter((c) => allowedBizIds.has(c.businessId)),
    creditRepayments: (full.creditRepayments || []).filter((r) => allowedBizIds.has(r.businessId)),
    shifts: full.shifts.filter(
      (s) => allowedBizIds.has(s.businessId) && (isBizMgr || allowedBranches.has(s.branchId))
    ),
    attendance: full.attendance.filter(
      (a) =>
        allowedBizIds.has(a.businessId) &&
        (isBizMgr || user.role === 'MANAGER'
          ? allowedBranches.has(a.branchId)
          : a.userId === user.id)
    ),
    expenses:
      user.role === 'CASHIER'
        ? []
        : full.expenses.filter(
            (e) => allowedBizIds.has(e.businessId) && (isBizMgr || allowedBranches.has(e.branchId))
          ),
    sales: full.sales.filter(
      (s) =>
        allowedBizIds.has(s.businessId) &&
        (isBizMgr || user.role === 'MANAGER' || user.role === 'AUDITOR'
          ? allowedBranches.has(s.branchId)
          : allowedBranches.has(s.branchId) && (s.cashierUserId === user.id || s.status === 'HELD'))
    ),
    employees:
      user.role === 'CASHIER'
        ? full.employees.filter((e) => e.id === user.id)
        : full.employees.filter((e) => Boolean(e.businessId && allowedBizIds.has(e.businessId))),
    auditLogs:
      user.role === 'CASHIER'
        ? []
        : full.auditLogs.filter(
            (l) =>
              allowedBizIds.has(l.businessId) &&
              (isBizMgr || l.branchId === 'ALL' || allowedBranches.has(l.branchId))
          ),
    lastPosSyncAt: full.lastPosSyncAt,
  };

  return sanitizeCostAndProfit(user, scoped);
}

function getStockRecord(
  state: BusinessAppState,
  branchId: string,
  productId: string,
  variantId: string | null
): BranchInventory | undefined {
  const id = makeInventoryId(branchId, productId, variantId);
  return state.inventory.find(
    (i) =>
      i.id === id ||
      (i.branchId === branchId &&
        i.productId === productId &&
        (i.variantId ?? null) === (variantId ?? null))
  );
}

function adjustBranchStock(
  state: BusinessAppState,
  params: {
    businessId: string;
    branchId: string;
    productId: string;
    variantId: string | null;
    productName: string;
    sku: string;
    delta: number;
    unitCostTzs: number;
    type: StockMovement['type'];
    referenceId: string;
    referenceCode: string;
    reason: string;
    user: UserAccount;
    allowNegativeStock: boolean;
  }
): { ok: true; balanceAfter: number } | { ok: false; error: string } {
  const now = new Date().toISOString();
  const invId = makeInventoryId(params.branchId, params.productId, params.variantId);
  const existing = state.inventory.find(
    (i) =>
      i.id === invId ||
      (i.branchId === params.branchId &&
        i.productId === params.productId &&
        (i.variantId ?? null) === (params.variantId ?? null))
  );
  const currentQty = existing ? existing.quantityOnHand : 0;

  // Allow variant deductions to draw from pooled (variantId: null) stock in the same branch
  // so legacy AI-catalog / CSV / Owner-edited products remain sellable without overselling.
  if (params.delta < 0 && params.variantId !== null) {
    const needed = Number(Math.abs(params.delta).toFixed(4));
    const pooled = state.inventory.find(
      (i) =>
        i.branchId === params.branchId &&
        i.productId === params.productId &&
        (i.variantId ?? null) === null
    );
    const pooledQty = pooled ? pooled.quantityOnHand : 0;

    if (currentQty < needed && pooled && pooledQty > 0) {
      const combinedQty = Number((currentQty + pooledQty).toFixed(4));
      if (!params.allowNegativeStock && combinedQty < needed) {
        return {
          ok: false,
          error: `Insufficient stock for ${params.productName} (${params.sku}). On hand: ${Math.max(0, combinedQty)}, needed: ${needed}.`,
        };
      }

      const fromVariant = Number(Math.min(Math.max(0, currentQty), needed).toFixed(4));
      const fromPooled = Number((needed - fromVariant).toFixed(4));

      if (fromVariant > 0 && existing) {
        existing.quantityOnHand = Number((existing.quantityOnHand - fromVariant).toFixed(4));
        existing.updatedAt = now;
        state.stockMovements.unshift({
          id: makeId('smov'),
          businessId: params.businessId,
          branchId: params.branchId,
          productId: params.productId,
          variantId: params.variantId,
          productName: params.productName,
          sku: params.sku,
          type: params.type,
          quantityDelta: -fromVariant,
          balanceAfter: existing.quantityOnHand,
          unitCostTzs: params.unitCostTzs,
          referenceId: params.referenceId,
          referenceCode: params.referenceCode,
          reason: params.reason,
          performedByUserId: params.user.id,
          performedByName: params.user.name,
          createdAt: now,
        });
      }

      if (fromPooled > 0) {
        pooled.quantityOnHand = Number((pooled.quantityOnHand - fromPooled).toFixed(4));
        pooled.updatedAt = now;
        state.stockMovements.unshift({
          id: makeId('smov'),
          businessId: params.businessId,
          branchId: params.branchId,
          productId: params.productId,
          variantId: null,
          productName: params.productName,
          sku: params.sku,
          type: params.type,
          quantityDelta: -fromPooled,
          balanceAfter: pooled.quantityOnHand,
          unitCostTzs: params.unitCostTzs,
          referenceId: params.referenceId,
          referenceCode: params.referenceCode,
          reason: `${params.reason} (pooled stock)`,
          performedByUserId: params.user.id,
          performedByName: params.user.name,
          createdAt: now,
        });
      }

      return {
        ok: true,
        balanceAfter: Number(
          ((existing ? existing.quantityOnHand : 0) + pooled.quantityOnHand).toFixed(4)
        ),
      };
    }
  }

  const nextQty = Number((currentQty + params.delta).toFixed(4));

  if (!params.allowNegativeStock && params.delta < 0 && nextQty < 0) {
    return {
      ok: false,
      error: `Insufficient stock for ${params.productName} (${params.sku}). On hand: ${currentQty}, needed: ${Math.abs(params.delta)}.`,
    };
  }

  if (existing) {
    existing.quantityOnHand = nextQty;
    existing.updatedAt = now;
  } else {
    state.inventory.push({
      id: invId,
      businessId: params.businessId,
      branchId: params.branchId,
      productId: params.productId,
      variantId: params.variantId,
      quantityOnHand: nextQty,
      updatedAt: now,
    });
  }

  state.stockMovements.unshift({
    id: makeId('smov'),
    businessId: params.businessId,
    branchId: params.branchId,
    productId: params.productId,
    variantId: params.variantId,
    productName: params.productName,
    sku: params.sku,
    type: params.type,
    quantityDelta: params.delta,
    balanceAfter: nextQty,
    unitCostTzs: params.unitCostTzs,
    referenceId: params.referenceId,
    referenceCode: params.referenceCode,
    reason: params.reason,
    performedByUserId: params.user.id,
    performedByName: params.user.name,
    createdAt: now,
  });

  return { ok: true, balanceAfter: nextQty };
}

function processPosSaleCore(
  state: BusinessAppState,
  user: UserAccount,
  input: {
    mode: 'COMPLETE' | 'HOLD';
    heldSaleId?: string;
    idempotencyKey?: string;
    businessId: string;
    branchId: string;
    terminalId?: string | null;
    shiftId?: string | null;
    customerId?: string | null;
    ticketName?: string;
    priceTier?: PriceTier;
    items: Array<{
      productId: string;
      variantId?: string | null;
      quantity: number;
      modifiers?: Array<{ id: string; name: string; priceDeltaTzs: number }>;
      discountType?: 'NONE' | 'PERCENT' | 'FIXED';
      discountValue?: number;
      priceTier?: PriceTier;
      serviceStaffUserId?: string | null;
      staffCommissionPct?: number;
    }>;
    receiptDiscountType?: 'NONE' | 'PERCENT' | 'FIXED';
    receiptDiscountValue?: number;
    payments?: PosPaymentSplit[];
    notes?: string;
    createdAt?: string;
    cashierUser?: UserAccount;
  }
): { ok: true; sale: PosSale } | { ok: false; status: number; error: string } {
  const business = state.businesses.find((b) => b.id === input.businessId);
  if (!business) return { ok: false, status: 404, error: 'Business not found.' };
  const branch = state.branches.find(
    (b) => b.id === input.branchId && b.businessId === business.id
  );
  if (!branch) {
    return {
      ok: false,
      status: 404,
      error: 'Store/branch does not belong to the selected business.',
    };
  }

  if (!Array.isArray(input.items) || input.items.length === 0) {
    return { ok: false, status: 400, error: 'Sale must include at least one item.' };
  }

  const idemKey =
    (input.idempotencyKey || '').trim() ||
    `pos-${business.id}-${branch.id}-${crypto.randomUUID()}`;

  const existingByIdem = state.sales.find((s) => s.idempotencyKey === idemKey);
  if (existingByIdem && !input.heldSaleId) {
    appendBizAudit(state, {
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      businessId: business.id,
      branchId: branch.id,
      deviceId: user.deviceId,
      action: 'DUPLICATE_SALE_PREVENTED',
      summary: `Duplicate POS sale blocked for idempotency key ${idemKey}`,
      severity: 'WARNING',
    });
    return {
      ok: false,
      status: 409,
      error: `Duplicate sale prevented (Receipt ${existingByIdem.receiptNumber} already recorded).`,
    };
  }

  let heldExisting: PosSale | undefined;
  if (input.heldSaleId) {
    heldExisting = state.sales.find(
      (s) =>
        s.id === input.heldSaleId &&
        s.businessId === business.id &&
        s.branchId === branch.id
    );
    if (!heldExisting || heldExisting.status !== 'HELD') {
      return { ok: false, status: 400, error: 'Held ticket not found or no longer open.' };
    }
  }

  const lineItems: PosSaleLineItem[] = [];
  let subtotalTzs = 0;
  let itemDiscountsTzs = 0;
  let taxTotalTzs = 0;
  let totalCostTzs = 0;

  // Track aggregate qty per tracked SKU/variant so negative stock check handles duplicate line items cleanly
  const stockCheckDemand = new Map<
    string,
    {
      product: Product;
      variantId: string | null;
      label: string;
      sku: string;
      unitCostTzs: number;
      qty: number;
    }
  >();

  for (const rawItem of input.items) {
    const product = state.products.find(
      (p) => p.id === rawItem.productId && p.businessId === business.id
    );
    if (!product) {
      return {
        ok: false,
        status: 403,
        error: 'Product not found in this business catalog (cross-business product access blocked).',
      };
    }
    if (product.archived) {
      return { ok: false, status: 400, error: `Product ${product.name} is archived.` };
    }

    const qty = Number(rawItem.quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      return { ok: false, status: 400, error: `Invalid quantity for ${product.name}.` };
    }

    const variantId = rawItem.variantId || null;
    const variant = variantId
      ? product.variants.find((v) => v.id === variantId)
      : undefined;
    if (variantId && !variant) {
      return { ok: false, status: 400, error: `Variant not found for ${product.name}.` };
    }

    const requestedTier: PriceTier =
      rawItem.priceTier === 'WHOLESALE' || input.priceTier === 'WHOLESALE'
        ? 'WHOLESALE'
        : 'RETAIL';
    const pricing = resolveEffectiveProductPrices(product, branch.id, variant, {
      requestedTier,
      quantity: qty,
    });
    const basePrice = pricing.unitPriceTzs;
    const baseCost = pricing.purchaseCostTzs;
    const appliedTier = pricing.appliedTier;
    const itemName = variant ? `${product.name} · ${variant.name}` : product.name;
    const itemSku = variant ? variant.sku : product.sku;

    const validMods: Array<{ id: string; name: string; priceDeltaTzs: number }> = [];
    let modSum = 0;
    if (Array.isArray(rawItem.modifiers)) {
      for (const rm of rawItem.modifiers) {
        const mod = product.modifiers.find((m) => m.id === rm.id);
        if (mod) {
          validMods.push({ id: mod.id, name: mod.name, priceDeltaTzs: mod.priceDeltaTzs });
          modSum += mod.priceDeltaTzs;
        }
      }
    }

    const unitEffectivePrice = basePrice + modSum;
    const grossLine = Math.round(unitEffectivePrice * qty);

    const dType = rawItem.discountType || 'NONE';
    if (dType !== 'NONE' && dType !== 'PERCENT' && dType !== 'FIXED') {
      return { ok: false, status: 400, error: `Invalid item discount type for ${product.name}.` };
    }
    const dVal = Number(rawItem.discountValue ?? 0);
    if (!Number.isFinite(dVal) || dVal < 0) {
      return { ok: false, status: 400, error: `Invalid item discount value for ${product.name}.` };
    }
    if (dType !== 'NONE' && dVal > 0 && !hasBizPerm(user, 'canApplyDiscounts')) {
      return { ok: false, status: 403, error: 'Role lacks permission to apply discounts.' };
    }
    let discountAmt = 0;
    if (dType === 'PERCENT') {
      const pct = Math.max(0, Math.min(100, dVal));
      discountAmt = Math.round((grossLine * pct) / 100);
    } else if (dType === 'FIXED') {
      discountAmt = Math.max(0, Math.min(grossLine, Math.round(dVal)));
    }

    const afterItemDiscount = Math.max(0, grossLine - discountAmt);
    const taxRate = product.taxable ? (product.taxRatePct ?? business.defaultTaxRatePct) : 0;
    const taxAmt = Math.round((afterItemDiscount * taxRate) / 100);
    const lineTotal = afterItemDiscount + taxAmt;

    const canOverrideCommission =
      user.role === 'OWNER' ||
      user.role === 'BUSINESS_MANAGER' ||
      user.role === 'MANAGER' ||
      hasBizPerm(user, 'canApplyDiscounts');

    let resolvedStaffId: string | null = null;
    let resolvedStaffName: string | null = null;
    const requestedStaffId = asStr(rawItem.serviceStaffUserId).trim();
    if (requestedStaffId) {
      const matchedEmp =
        state.employees.find(
          (e) =>
            e.id === requestedStaffId &&
            e.active &&
            (e.businessId === business.id || e.role === 'OWNER')
        ) ||
        (requestedStaffId === user.id ? user : undefined) ||
        (() => {
          const acc = findStoredUserById(requestedStaffId)?.profile;
          return acc && acc.active && (acc.businessId === business.id || acc.role === 'OWNER')
            ? acc
            : undefined;
        })();
      if (matchedEmp) {
        resolvedStaffId = matchedEmp.id;
        resolvedStaffName = matchedEmp.name;
      }
    }

    const defaultProdCommPct = Math.max(
      0,
      Math.min(80, Number(product.staffCommissionPct ?? 0))
    );
    let effectiveCommPct = defaultProdCommPct;
    if (rawItem.staffCommissionPct !== undefined && rawItem.staffCommissionPct !== null) {
      const reqPct = Number(rawItem.staffCommissionPct);
      if (!Number.isFinite(reqPct) || reqPct < 0 || reqPct > 80) {
        return {
          ok: false,
          status: 400,
          error: `Invalid staff commission % for ${product.name} (0% - 80%).`,
        };
      }
      if (canOverrideCommission || Math.abs(reqPct - defaultProdCommPct) < 0.01) {
        effectiveCommPct = Math.round(reqPct * 100) / 100;
      }
    }
    const baseStaffCommissionTzs =
      effectiveCommPct > 0 && (resolvedStaffId || business.industry === 'SALON' || defaultProdCommPct > 0)
        ? Math.round((afterItemDiscount * effectiveCommPct) / 100)
        : 0;

    subtotalTzs += grossLine;
    itemDiscountsTzs += discountAmt;
    taxTotalTzs += taxAmt;
    totalCostTzs += Math.round(baseCost * qty);

    lineItems.push({
      id: makeId('li'),
      productId: product.id,
      variantId,
      productName: itemName,
      sku: itemSku,
      unitOfMeasure: product.unitOfMeasure,
      quantity: qty,
      unitPriceTzs: basePrice,
      unitCostTzs: baseCost,
      modifiers: validMods,
      discountType: dType,
      priceTier: appliedTier,
      discountValue: dVal,
      discountAmountTzs: discountAmt,
      taxRatePct: taxRate,
      taxAmountTzs: taxAmt,
      lineSubtotalTzs: grossLine,
      lineTotalTzs: lineTotal,
      refundedQty: 0,
      ...(resolvedStaffId
        ? {
            serviceStaffUserId: resolvedStaffId,
            serviceStaffName: resolvedStaffName,
          }
        : {}),
      ...(effectiveCommPct > 0 ? { staffCommissionPct: effectiveCommPct } : {}),
      ...(baseStaffCommissionTzs > 0
        ? { staffCommissionTzs: baseStaffCommissionTzs }
        : {}),
    });

    if (product.trackStock) {
      const k = `${product.id}__${variantId || 'DEFAULT'}`;
      const prev = stockCheckDemand.get(k);
      if (prev) {
        prev.qty += qty;
      } else {
        stockCheckDemand.set(k, {
          product,
          variantId,
          label: itemName,
          sku: itemSku,
          unitCostTzs: baseCost,
          qty,
        });
      }
    }
  }

  const netBeforeReceiptDiscount = Math.max(0, subtotalTzs - itemDiscountsTzs);
  const rDiscType = input.receiptDiscountType || 'NONE';
  if (rDiscType !== 'NONE' && rDiscType !== 'PERCENT' && rDiscType !== 'FIXED') {
    return { ok: false, status: 400, error: 'Invalid receipt discount type.' };
  }
  const rDiscVal = Number(input.receiptDiscountValue ?? 0);
  if (!Number.isFinite(rDiscVal) || rDiscVal < 0) {
    return { ok: false, status: 400, error: 'Invalid receipt discount value.' };
  }
  if (rDiscType !== 'NONE' && rDiscVal > 0 && !hasBizPerm(user, 'canApplyDiscounts')) {
    return { ok: false, status: 403, error: 'Role lacks permission to apply receipt discounts.' };
  }
  let receiptDiscountTzs = 0;
  if (rDiscType === 'PERCENT') {
    const pct = Math.max(0, Math.min(100, rDiscVal));
    receiptDiscountTzs = Math.round((netBeforeReceiptDiscount * pct) / 100);
  } else if (rDiscType === 'FIXED') {
    receiptDiscountTzs = Math.max(0, Math.min(netBeforeReceiptDiscount, Math.round(rDiscVal)));
  }

  // Proportionally reduce tax if receipt-level discount is applied
  if (receiptDiscountTzs > 0 && netBeforeReceiptDiscount > 0 && taxTotalTzs > 0) {
    const ratio = (netBeforeReceiptDiscount - receiptDiscountTzs) / netBeforeReceiptDiscount;
    taxTotalTzs = Math.round(taxTotalTzs * ratio);
  }

  const netRevenueExTax = Math.max(0, netBeforeReceiptDiscount - receiptDiscountTzs);
  const totalTzs = netRevenueExTax + taxTotalTzs;
  const grossProfitTzs = netRevenueExTax - totalCostTzs;

  // Proportionally scale line staff commissions if a receipt-level discount was granted
  if (receiptDiscountTzs > 0 && netBeforeReceiptDiscount > 0) {
    const commScale = netRevenueExTax / netBeforeReceiptDiscount;
    for (const li of lineItems) {
      if (li.staffCommissionTzs && li.staffCommissionTzs > 0) {
        li.staffCommissionTzs = Math.round(li.staffCommissionTzs * commScale);
      }
    }
  }
  const totalStaffCommissionTzs = lineItems.reduce(
    (sum, li) => sum + (li.staffCommissionTzs || 0),
    0
  );

  let customer: Customer | undefined;
  if (input.customerId) {
    customer = state.customers.find(
      (c) => c.id === input.customerId && c.businessId === business.id
    );
    if (!customer) {
      return { ok: false, status: 404, error: 'Customer does not belong to this business.' };
    }
  }

  const now = new Date().toISOString();
  const saleCreatedAt =
    input.createdAt && !Number.isNaN(Date.parse(input.createdAt))
      ? input.createdAt
      : now;

  const actor = input.cashierUser || user;
  const terminal = input.terminalId
    ? state.terminals.find(
        (t) => t.id === input.terminalId && t.businessId === business.id && t.branchId === branch.id
      )
    : undefined;
  if (input.terminalId && !terminal) {
    return {
      ok: false,
      status: 400,
      error: 'Selected POS terminal does not belong to this store.',
    };
  }
  const assignedTerminalId = terminal?.id || null;
  const assignedTerminalName = terminal?.name || undefined;

  let receiptSeq = state.sales.filter((s) => s.businessId === business.id).length + 101;
  let candidateReceipt = `${branch.code}-${String(receiptSeq).padStart(6, '0')}`;
  while (state.sales.some((s) => s.receiptNumber === candidateReceipt)) {
    receiptSeq += 1;
    candidateReceipt = `${branch.code}-${String(receiptSeq).padStart(6, '0')}`;
  }
  const receiptNumber = heldExisting?.receiptNumber || candidateReceipt;

  if (input.mode === 'HOLD') {
    const heldSale: PosSale = {
      id: heldExisting?.id || makeId('pos'),
      idempotencyKey: heldExisting?.idempotencyKey || idemKey,
      receiptNumber,
      businessId: business.id,
      branchId: branch.id,
      terminalId: assignedTerminalId,
      terminalName: assignedTerminalName,
      shiftId: input.shiftId || null,
      cashierUserId: actor.id,
      cashierName: actor.name,
      customerId: customer?.id || null,
      customerName: customer?.name || 'Walk-in Customer',
      ticketName: (input.ticketName || '').trim() || `Ticket ${receiptNumber}`,
      status: 'HELD',
      priceTier: input.priceTier === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL',
      items: lineItems,
      subtotalTzs,
      itemDiscountsTzs,
      receiptDiscountType: rDiscType,
      receiptDiscountValue: rDiscVal,
      receiptDiscountTzs,
      taxTotalTzs,
      totalTzs,
      totalCostTzs,
      ...(totalStaffCommissionTzs > 0 ? { totalStaffCommissionTzs } : {}),
      grossProfitTzs,
      payments: [],
      amountTenderedTzs: 0,
      changeDueTzs: 0,
      loyaltyPointsEarned: 0,
      loyaltyPointsRedeemed: 0,
      refunds: [],
      notes: (input.notes || '').trim(),
      createdAt: heldExisting?.createdAt || saleCreatedAt,
      syncStatus: 'SYNCED',
    };

    if (heldExisting) {
      state.sales = state.sales.map((s) => (s.id === heldExisting!.id ? heldSale : s));
    } else {
      state.sales.unshift(heldSale);
    }

    appendBizAudit(state, {
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      businessId: business.id,
      branchId: branch.id,
      deviceId: user.deviceId,
      action: 'POS_TICKET_HELD',
      summary: `Held ticket ${heldSale.ticketName} (${formatTzs(totalTzs)})`,
      severity: 'INFO',
    });

    return { ok: true, sale: heldSale };
  }

  // COMPLETE SALE: Validate payments, shift, loyalty, credit, and inventory atomically
  const payments = Array.isArray(input.payments) ? input.payments : [];
  const validMethods: PaymentMethodPos[] = [
    'CASH',
    'BANK',
    'MOBILE_MONEY',
    'LOYALTY',
    'CREDIT',
  ];

  const cleanPayments: PosPaymentSplit[] = [];
  let amountTenderedTzs = 0;
  let cashTenderedTzs = 0;
  let loyaltyPointsRedeemed = 0;
  let creditUsedTzs = 0;

  for (const p of payments) {
    if (!validMethods.includes(p.method)) {
      return { ok: false, status: 400, error: `Invalid payment method ${String(p.method)}.` };
    }
    const amt = Math.round(Number(p.amountTzs));
    if (!Number.isFinite(amt) || amt <= 0) {
      return { ok: false, status: 400, error: 'Payment split amounts must be positive.' };
    }
    if (p.method === 'LOYALTY') {
      if (!business.loyaltyEnabled) {
        return { ok: false, status: 400, error: 'Loyalty program is disabled for this business.' };
      }
      if (!customer) {
        return { ok: false, status: 400, error: 'Select a registered customer to redeem loyalty points.' };
      }
      const rawPts = p.pointsUsed !== undefined ? Number(p.pointsUsed) : undefined;
      if (rawPts !== undefined && (!Number.isFinite(rawPts) || rawPts < 0)) {
        return { ok: false, status: 400, error: 'Loyalty points used must be a valid non-negative number.' };
      }
      const ptsNeeded =
        rawPts !== undefined && rawPts > 0
          ? Math.round(rawPts)
          : Math.ceil(amt / Math.max(1, business.loyaltyRedeemTzsPerPoint));
      if (customer.loyaltyPoints < ptsNeeded) {
        return {
          ok: false,
          status: 400,
          error: `Insufficient loyalty points (Available: ${customer.loyaltyPoints}, needed: ${ptsNeeded}).`,
        };
      }
      loyaltyPointsRedeemed += ptsNeeded;
    }
    if (p.method === 'CREDIT') {
      if (!customer || !customer.allowCreditSales) {
        return {
          ok: false,
          status: 403,
          error: 'Credit payment requires an authorized customer with credit enabled.',
        };
      }
      if (customer.creditBalanceTzs + creditUsedTzs + amt > customer.creditLimitTzs) {
        return {
          ok: false,
          status: 400,
          error: `Customer credit limit exceeded (Limit: ${formatTzs(customer.creditLimitTzs)}).`,
        };
      }
      creditUsedTzs += amt;
    }
    if (p.method === 'CASH') {
      cashTenderedTzs += amt;
    }
    amountTenderedTzs += amt;
    cleanPayments.push({
      method: p.method,
      amountTzs: amt,
      reference: p.reference ? p.reference.trim() : undefined,
      pointsUsed: p.pointsUsed,
    });
  }

  if (amountTenderedTzs < totalTzs) {
    return {
      ok: false,
      status: 400,
      error: `Payment tendered (${formatTzs(amountTenderedTzs)}) is less than sale total (${formatTzs(totalTzs)}).`,
    };
  }

  const changeDueTzs = Math.max(0, amountTenderedTzs - totalTzs);
  if (changeDueTzs > cashTenderedTzs) {
    return {
      ok: false,
      status: 400,
      error: 'Change due can only come from CASH overpayment.',
    };
  }

  // Atomic stock deduction check & apply
  for (const demand of stockCheckDemand.values()) {
    const res = adjustBranchStock(state, {
      businessId: business.id,
      branchId: branch.id,
      productId: demand.product.id,
      variantId: demand.variantId,
      productName: demand.label,
      sku: demand.sku,
      delta: -demand.qty,
      unitCostTzs: demand.unitCostTzs,
      type: 'SALE_DEDUCTION',
      referenceId: heldExisting?.id || idemKey,
      referenceCode: receiptNumber,
      reason: `POS sale ${receiptNumber}`,
      user: actor,
      allowNegativeStock: business.allowNegativeStock,
    });
    if (!res.ok) {
      return { ok: false, status: 400, error: res.error };
    }
  }

  // Link to active open POS shift for this terminal/branch if any
  const activeShift =
    (input.shiftId
      ? state.shifts.find(
          (s) => s.id === input.shiftId && s.branchId === branch.id && s.status === 'OPEN'
        )
      : undefined) ||
    (assignedTerminalId
      ? state.shifts.find(
          (s) =>
            s.branchId === branch.id &&
            s.terminalId === assignedTerminalId &&
            s.status === 'OPEN'
        )
      : undefined) ||
    state.shifts.find((s) => s.branchId === branch.id && s.status === 'OPEN');

  const netCashReceived = cashTenderedTzs - changeDueTzs;
  const nonCashTotal = totalTzs - netCashReceived;
  if (activeShift) {
    activeShift.cashSalesTzs += netCashReceived;
    activeShift.otherPaymentsTotalTzs += Math.max(0, nonCashTotal);
    activeShift.expectedCashTzs =
      activeShift.openingCashTzs +
      activeShift.cashInTotalTzs -
      activeShift.cashOutTotalTzs +
      activeShift.cashSalesTzs -
      activeShift.cashRefundsTzs;
  }

  let loyaltyPointsEarned = 0;
  if (customer) {
    if (business.loyaltyEnabled && business.loyaltyEarnTzsPerPoint > 0) {
      const cashAndDigitalPaid = Math.max(0, totalTzs - creditUsedTzs);
      loyaltyPointsEarned = Math.floor(
        cashAndDigitalPaid / business.loyaltyEarnTzsPerPoint
      );
    }
    customer.loyaltyPoints = Math.max(
      0,
      customer.loyaltyPoints - loyaltyPointsRedeemed + loyaltyPointsEarned
    );
    customer.totalSpentTzs += totalTzs;
    customer.visitCount += 1;
    customer.creditBalanceTzs += creditUsedTzs;
  }

  const completedSale: PosSale = {
    id: heldExisting?.id || makeId('pos'),
    idempotencyKey: heldExisting?.idempotencyKey || idemKey,
    receiptNumber,
    businessId: business.id,
    branchId: branch.id,
    terminalId: assignedTerminalId || activeShift?.terminalId || null,
    terminalName: assignedTerminalName || activeShift?.terminalName,
    shiftId: activeShift?.id || null,
    cashierUserId: actor.id,
    cashierName: actor.name,
    customerId: customer?.id || null,
    customerName: customer?.name || 'Walk-in Customer',
    ticketName: (input.ticketName || '').trim() || `Receipt ${receiptNumber}`,
    status: 'COMPLETED',
    priceTier: input.priceTier === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL',
    items: lineItems,
    subtotalTzs,
    itemDiscountsTzs,
    receiptDiscountType: rDiscType,
    receiptDiscountValue: rDiscVal,
    receiptDiscountTzs,
    taxTotalTzs,
    totalTzs,
    totalCostTzs,
    ...(totalStaffCommissionTzs > 0 ? { totalStaffCommissionTzs } : {}),
    grossProfitTzs,
    payments: cleanPayments,
    amountTenderedTzs,
    changeDueTzs,
    loyaltyPointsEarned,
    loyaltyPointsRedeemed,
    refunds: [],
    notes: (input.notes || '').trim(),
    createdAt: heldExisting?.createdAt || saleCreatedAt,
    completedAt: now,
    syncStatus: 'SYNCED',
  };

  if (heldExisting) {
    state.sales = state.sales.map((s) => (s.id === heldExisting!.id ? completedSale : s));
  } else {
    state.sales.unshift(completedSale);
  }

  appendBizAudit(state, {
    userId: actor.id,
    userName: actor.name,
    userRole: actor.role,
    businessId: business.id,
    branchId: branch.id,
    deviceId: actor.deviceId,
    action: 'POS_SALE_COMPLETED',
    summary: `Completed POS Receipt ${receiptNumber} for ${formatTzs(totalTzs)} (${cleanPayments
      .map((p) => p.method)
      .join('+')})`,
    severity: 'INFO',
  });

  return { ok: true, sale: completedSale };
}

export function registerBusinessRoutes(
  app: express.Application,
  requireAuth: express.RequestHandler
): void {
  // 1. Role-scoped Business Management state
  app.get('/api/business/state', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!isBusinessUserAllowed(user)) {
      res.status(403).json({
        error: 'This employee account is assigned solely to Money Services.',
      });
      return;
    }
    const state = getBusinessState();
    res.json(filterBusinessStateForUser(user, state));
  });

  // 2. Create a new independent business (Owner only)
  app.post('/api/business/businesses', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can create new businesses.' });
      return;
    }
    const body = req.body as {
      name?: string;
      code?: string;
      industry?: BusinessIndustry;
      description?: string;
      allowNegativeStock?: boolean;
      defaultTaxRatePct?: number;
      initialBranchName?: string;
      initialBranchCode?: string;
      initialBranchRegion?: string;
    };

    const name = asStr(body.name).trim();
    const code = normCode(body.code);
    if (name.length < 2 || code.length < 2) {
      res.status(400).json({ error: 'Business name and code are required.' });
      return;
    }
    const rawTaxPct = Number(body.defaultTaxRatePct ?? 18);
    if (!Number.isFinite(rawTaxPct) || rawTaxPct < 0 || rawTaxPct > 30) {
      res.status(400).json({ error: 'Default tax rate must be between 0% and 30%.' });
      return;
    }
    if (hasSensitive([name, code, body.description])) {
      res.status(400).json({ error: 'Security policy violation: sensitive keywords not permitted.' });
      return;
    }

    try {
      const created = withDbTransaction(() => {
        const state = getBusinessState();
        if (state.businesses.some((b) => normCode(b.code) === code)) {
          throw { status: 409, message: `Business code ${code} already exists.` };
        }
        const now = new Date().toISOString();
        const biz: Business = {
          id: makeId('biz'),
          code,
          name,
          industry: body.industry || 'RETAIL',
          description: asStr(body.description).trim() || `${name} retail operations`,
          currency: 'TZS',
          allowNegativeStock: Boolean(body.allowNegativeStock),
          defaultTaxRatePct: rawTaxPct,
          loyaltyEnabled: true,
          loyaltyEarnTzsPerPoint: 1000,
          loyaltyRedeemTzsPerPoint: 20,
          active: true,
          createdAt: now,
        };
        state.businesses.push(biz);

        if (biz.industry === 'ELECTRICAL_HARDWARE') {
          const elecCats = [
            { name: 'Nyaya & Cables (Wire)', colorHex: '#1849ab' },
            { name: 'Swichi & Soketi (Switches & Sockets)', colorHex: '#0d9488' },
            { name: 'Breakers, Main Switch & DB', colorHex: '#d97706' },
            { name: 'Taa & Balbu (LED Lighting)', colorHex: '#059669' },
            { name: 'Conduit, PVC & Zana za Umeme', colorHex: '#475569' },
          ];
          for (const ec of elecCats) {
            state.categories.push({
              id: makeId('cat'),
              businessId: biz.id,
              name: ec.name,
              parentCategoryId: null,
              colorHex: ec.colorHex,
              archived: false,
            });
          }
        } else {
          const defaultCat: ProductCategory = {
            id: makeId('cat'),
            businessId: biz.id,
            name: 'General Stock',
            parentCategoryId: null,
            colorHex: '#1849ab',
            archived: false,
          };
          state.categories.push(defaultCat);
        }

        let initialBranch: BusinessBranch | null = null;
        if (body.initialBranchName && body.initialBranchName.trim()) {
          const initialBranchPhone = resolveDefaultBranchPhone(
            (body as { initialBranchPhone?: string }).initialBranchPhone,
            user.phone
          );
          initialBranch = {
            id: makeId('sb'),
            businessId: biz.id,
            code: normCode(body.initialBranchCode || `${code}-01`),
            name: body.initialBranchName.trim(),
            region: (body.initialBranchRegion || 'Dar es Salaam').trim(),
            address: 'Main Street',
            phone: initialBranchPhone,
            managerName: user.name,
            openingPosCashTzs: 200_000,
            active: true,
            createdAt: now,
          };
          state.branches.push(initialBranch);
        }

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: biz.id,
          branchId: initialBranch?.id || 'ALL',
          deviceId: user.deviceId,
          action: 'BUSINESS_CREATED',
          summary: `Created independent business ${biz.name} (${biz.code})`,
          severity: 'INFO',
        });

        saveBusinessState(state);
        return { business: biz, initialBranch };
      });
      res.status(201).json(created);
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Failed to create business.' });
    }
  });

  // 3. Update business settings (negative stock prevention toggle, tax, loyalty)
  app.patch('/api/business/businesses/:id/settings', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    const businessId = req.params.id;
    if (user.role !== 'OWNER' && !(user.role === 'BUSINESS_MANAGER' && user.businessId === businessId)) {
      res.status(403).json({ error: 'Only Owner or assigned Business Manager can update business settings.' });
      return;
    }

    const body = req.body as Partial<Business>;
    try {
      const updated = withDbTransaction(() => {
        const state = getBusinessState();
        const biz = state.businesses.find((b) => b.id === businessId);
        if (!biz) throw { status: 404, message: 'Business not found.' };

        if (typeof body.allowNegativeStock === 'boolean') {
          biz.allowNegativeStock = body.allowNegativeStock;
        }
        if (body.defaultTaxRatePct !== undefined) {
          const tax = Number(body.defaultTaxRatePct);
          if (!Number.isFinite(tax) || tax < 0 || tax > 30) {
            throw { status: 400, message: 'Default tax rate must be 0%–30%.' };
          }
          biz.defaultTaxRatePct = tax;
        }
        if (typeof body.loyaltyEnabled === 'boolean') biz.loyaltyEnabled = body.loyaltyEnabled;
        if (body.loyaltyEarnTzsPerPoint !== undefined) {
          const earn = Number(body.loyaltyEarnTzsPerPoint);
          if (!Number.isFinite(earn) || earn < 100) {
            throw { status: 400, message: 'Loyalty earn rate must be at least 100 TZS.' };
          }
          biz.loyaltyEarnTzsPerPoint = Math.round(earn);
        }
        if (body.loyaltyRedeemTzsPerPoint !== undefined) {
          const redeem = Number(body.loyaltyRedeemTzsPerPoint);
          if (!Number.isFinite(redeem) || redeem < 1) {
            throw { status: 400, message: 'Loyalty redeem value must be at least 1 TZS.' };
          }
          biz.loyaltyRedeemTzsPerPoint = Math.round(redeem);
        }
        if (typeof body.name === 'string' && body.name.trim()) biz.name = body.name.trim();
        if (typeof body.description === 'string') biz.description = body.description.trim();

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: biz.id,
          branchId: 'ALL',
          deviceId: user.deviceId,
          action: 'BUSINESS_UPDATED',
          summary: `Updated ${biz.name} settings (Negative stock: ${biz.allowNegativeStock ? 'Allowed' : 'Blocked'}, Tax: ${biz.defaultTaxRatePct}%)`,
          severity: 'INFO',
        });

        saveBusinessState(state);
        return biz;
      });
      res.json({ business: updated });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Failed to update settings.' });
    }
  });

  // 4. Create store/branch inside a business
  app.post('/api/business/branches', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      businessId?: string;
      name?: string;
      code?: string;
      region?: string;
      address?: string;
      phone?: string;
      managerName?: string;
      openingPosCashTzs?: number;
    };
    const businessId = user.role === 'OWNER' ? asStr(body.businessId) : user.businessId || '';
    if (user.role !== 'OWNER' && !(user.role === 'BUSINESS_MANAGER' && user.businessId === businessId)) {
      res.status(403).json({ error: 'Only Owner or assigned Business Manager can create stores.' });
      return;
    }

    const name = asStr(body.name).trim();
    const code = normCode(body.code);
    if (!businessId || !name || !code) {
      res.status(400).json({ error: 'Business, store name, and store code are required.' });
      return;
    }
    const rawOpeningCash = Number(body.openingPosCashTzs ?? 200_000);
    if (!Number.isFinite(rawOpeningCash) || rawOpeningCash < 0) {
      res.status(400).json({ error: 'Opening POS cash must be a non-negative number.' });
      return;
    }

    try {
      const branch = withDbTransaction(() => {
        const state = getBusinessState();
        const biz = state.businesses.find((b) => b.id === businessId);
        if (!biz) throw { status: 404, message: 'Business not found.' };
        if (state.branches.some((b) => b.businessId === businessId && normCode(b.code) === code)) {
          throw { status: 409, message: `Store code ${code} already exists in ${biz.name}.` };
        }
        const created: BusinessBranch = {
          id: makeId('sb'),
          businessId,
          code,
          name,
          region: (asStr(body.region) || 'Dar es Salaam').trim(),
          address: (asStr(body.address) || 'Town Center').trim(),
          phone: resolveDefaultBranchPhone(body.phone, user.phone),
          managerName: (asStr(body.managerName) || user.name).trim(),
          openingPosCashTzs: Math.round(rawOpeningCash),
          active: true,
          createdAt: new Date().toISOString(),
        };
        state.branches.push(created);

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId,
          branchId: created.id,
          deviceId: user.deviceId,
          action: 'STORE_CREATED',
          summary: `Created store ${created.name} (${created.code}) under ${biz.name}`,
          severity: 'INFO',
        });

        saveBusinessState(state);
        return created;
      });
      res.status(201).json({ branch });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Failed to create store.' });
    }
  });

  // 4b. Update store/branch details (Owner or assigned Business Manager)
  app.patch('/api/business/branches/:id', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    const branchId = asStr(req.params.id);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      name?: string;
      region?: string;
      address?: string;
      phone?: string;
      managerName?: string;
      openingPosCashTzs?: number;
      active?: boolean;
    };

    try {
      const updated = withDbTransaction(() => {
        const state = getBusinessState();
        const branch = state.branches.find((b) => b.id === branchId);
        if (!branch) throw { status: 404, message: 'Store not found.' };

        if (
          user.role !== 'OWNER' &&
          !(user.role === 'BUSINESS_MANAGER' && user.businessId === branch.businessId)
        ) {
          throw {
            status: 403,
            message: 'Only Owner or assigned Business Manager can update store details.',
          };
        }

        if (typeof body.name === 'string') {
          const nextName = body.name.trim();
          if (!nextName) throw { status: 400, message: 'Store name cannot be empty.' };
          branch.name = nextName;
        }
        if (typeof body.region === 'string') branch.region = body.region.trim();
        if (typeof body.address === 'string') branch.address = body.address.trim();
        if (typeof body.phone === 'string') {
          const trimmed = body.phone.trim();
          branch.phone = trimmed && !isPlaceholderPhoneNumber(trimmed) ? trimmed : '';
        }
        if (typeof body.managerName === 'string' && body.managerName.trim()) {
          branch.managerName = body.managerName.trim();
        }
        if (body.openingPosCashTzs !== undefined) {
          const cash = Number(body.openingPosCashTzs);
          if (!Number.isFinite(cash) || cash < 0) {
            throw { status: 400, message: 'Opening POS cash must be a non-negative number.' };
          }
          branch.openingPosCashTzs = Math.round(cash);
        }
        if (typeof body.active === 'boolean' && user.role === 'OWNER') {
          branch.active = body.active;
        }

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: branch.businessId,
          branchId: branch.id,
          deviceId: user.deviceId,
          action: 'STORE_UPDATED',
          summary: `Updated store ${branch.name} (${branch.code})${branch.phone ? ` · Phone: ${branch.phone}` : ''}`,
          severity: 'INFO',
        });

        saveBusinessState(state);
        return branch;
      });
      res.json({ branch: updated });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Failed to update store.' });
    }
  });

  // 5. Delete store/branch (Owner only)
  app.delete('/api/business/branches/:id', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can delete stores/branches.' });
      return;
    }
    const branchId = asStr(req.params.id);
    try {
      withDbTransaction(() => {
        const state = getBusinessState();
        const idx = state.branches.findIndex((b) => b.id === branchId);
        if (idx < 0) throw { status: 404, message: 'Store not found.' };
        const branch = state.branches[idx];
        state.branches.splice(idx, 1);
        state.inventory = state.inventory.filter((inv) => inv.branchId !== branchId);
        state.terminals = state.terminals.filter((t) => t.branchId !== branchId);
        state.stockCounts = state.stockCounts.filter((c) => c.branchId !== branchId);
        state.stockTransfers = state.stockTransfers.filter(
          (tr) => tr.fromBranchId !== branchId && tr.toBranchId !== branchId
        );

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: branch.businessId,
          branchId: 'ALL',
          deviceId: user.deviceId,
          action: 'STORE_DELETED',
          summary: `Deleted store ${branch.name} (${branch.code})`,
          severity: 'WARNING',
        });

        saveBusinessState(state);
      });
      res.json({ ok: true });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Failed to delete store.' });
    }
  });

  // 6. Delete entire business (Owner only)
  app.delete('/api/business/businesses/:id', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can delete businesses.' });
      return;
    }
    const businessId = asStr(req.params.id);
    try {
      withDbTransaction(() => {
        const state = getBusinessState();
        const bizIdx = state.businesses.findIndex((b) => b.id === businessId);
        if (bizIdx < 0) throw { status: 404, message: 'Business not found.' };
        const biz = state.businesses[bizIdx];

        const removedBranchIds = new Set(
          state.branches.filter((b) => b.businessId === businessId).map((b) => b.id)
        );
        const removedProductIds = new Set(
          state.products.filter((p) => p.businessId === businessId).map((p) => p.id)
        );

        state.businesses.splice(bizIdx, 1);
        state.branches = state.branches.filter((b) => b.businessId !== businessId);
        state.terminals = state.terminals.filter(
          (t) => t.businessId !== businessId && !removedBranchIds.has(t.branchId)
        );
        state.products = state.products.filter((p) => p.businessId !== businessId);
        state.inventory = state.inventory.filter(
          (inv) => !removedBranchIds.has(inv.branchId) && !removedProductIds.has(inv.productId)
        );
        state.stockMovements = state.stockMovements.filter(
          (m) => m.businessId !== businessId && !removedBranchIds.has(m.branchId)
        );
        state.stockTransfers = state.stockTransfers.filter((tr) => tr.businessId !== businessId);
        state.stockCounts = state.stockCounts.filter((c) => c.businessId !== businessId);
        state.categories = state.categories.filter((c) => c.businessId !== businessId);
        state.sales = state.sales.filter((s) => s.businessId !== businessId);
        state.suppliers = state.suppliers.filter((sup) => sup.businessId !== businessId);
        state.purchaseOrders = state.purchaseOrders.filter((po) => po.businessId !== businessId);
        state.supplierPayments = state.supplierPayments.filter(
          (sp) => sp.businessId !== businessId
        );
        state.customers = state.customers.filter((cust) => cust.businessId !== businessId);
        state.creditRepayments = (state.creditRepayments || []).filter(
          (rep) => rep.businessId !== businessId
        );
        state.shifts = state.shifts.filter((sh) => sh.businessId !== businessId);
        state.attendance = state.attendance.filter((a) => a.businessId !== businessId);
        state.expenses = state.expenses.filter((exp) => exp.businessId !== businessId);

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: 'ALL',
          branchId: 'ALL',
          deviceId: user.deviceId,
          action: 'BUSINESS_DELETED',
          summary: `Deleted entire business ${biz.name} (${biz.code}) and all related records`,
          severity: 'WARNING',
        });

        saveBusinessState(state);
      });
      res.json({ ok: true });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Failed to delete business.' });
    }
  });

  // 5. Categories
  app.post('/api/business/categories', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageProducts')) {
      res.status(403).json({ error: 'Permission denied: cannot manage categories.' });
      return;
    }
    const body = req.body as { businessId?: string; name?: string; colorHex?: string };
    const businessId = user.role === 'OWNER' ? body.businessId || '' : user.businessId || '';
    if (!canAccessBusiness(user, businessId)) {
      res.status(403).json({ error: 'Cross-business access denied.' });
      return;
    }
    const name = (body.name || '').trim();
    if (!name) {
      res.status(400).json({ error: 'Category name is required.' });
      return;
    }

    const cat = withDbTransaction(() => {
      const state = getBusinessState();
      const created: ProductCategory = {
        id: makeId('cat'),
        businessId,
        name,
        parentCategoryId: null,
        colorHex: body.colorHex || '#1849ab',
        archived: false,
      };
      state.categories.push(created);
      saveBusinessState(state);
      return created;
    });
    res.status(201).json({ category: cat });
  });

  app.delete('/api/business/categories/:id', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta kategoria.' });
      return;
    }
    try {
      const deleted = withDbTransaction(() => {
        const state = getBusinessState();
        const cat = state.categories.find((c) => c.id === req.params.id);
        if (!cat) throw { status: 404, message: 'Category not found.' };
        if (!canAccessBusiness(user, cat.businessId)) {
          throw { status: 403, message: 'Cannot delete category of another business.' };
        }
        state.categories = state.categories.filter((c) => c.id !== cat.id);
        const fallbackCat = state.categories.find(
          (c) => c.businessId === cat.businessId && !c.archived
        );
        const now = new Date().toISOString();
        for (const p of state.products) {
          if (p.businessId === cat.businessId && p.categoryId === cat.id) {
            p.categoryId = fallbackCat?.id || '';
            p.updatedAt = now;
          }
        }
        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: cat.businessId,
          branchId: 'ALL',
          deviceId: user.deviceId,
          action: 'PRODUCT_UPDATED',
          summary: `Deleted category ${cat.name}`,
          severity: 'INFO',
        });
        saveBusinessState(state);
        return cat;
      });
      res.json({ ok: true, deletedCategoryId: deleted.id });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Failed to delete category.' });
    }
  });

  // 6. Products CRUD + Bulk + CSV Import
  app.post('/api/business/products', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageProducts')) {
      res.status(403).json({ error: 'Permission denied: cannot create products.' });
      return;
    }

    const body = req.body as Partial<Product> & {
      openingBranchId?: string;
      openingQty?: number;
    };
    const businessId = user.role === 'OWNER' ? body.businessId || '' : user.businessId || '';
    if (!canAccessBusiness(user, businessId)) {
      res.status(403).json({ error: 'Cross-business product creation denied.' });
      return;
    }

    const name = asStr(body.name).trim();
    const sku = normCode(body.sku);
    if (!name || !sku) {
      res.status(400).json({ error: 'Product name and SKU are required.' });
      return;
    }

    const rawSell = Number(body.sellingPriceTzs ?? 0);
    const rawCost = Number(body.purchaseCostTzs ?? 0);
    const rawWholesale = Number(body.wholesalePriceTzs ?? rawSell);
    const rawMinStock = Number(body.minStockLevel ?? 5);
    const rawOpenQty = body.openingQty !== undefined ? Number(body.openingQty) : 0;
    if (
      !Number.isFinite(rawSell) ||
      !Number.isFinite(rawCost) ||
      !Number.isFinite(rawWholesale) ||
      !Number.isFinite(rawMinStock) ||
      !Number.isFinite(rawOpenQty) ||
      rawSell < 0 ||
      rawCost < 0 ||
      rawWholesale < 0 ||
      rawMinStock < 0 ||
      rawOpenQty < 0
    ) {
      res.status(400).json({ error: 'Prices, costs, and stock quantities must be valid non-negative numbers.' });
      return;
    }
    const sellingPriceTzs = Math.round(rawSell);
    const purchaseCostTzs = Math.round(rawCost);
    const wholesalePriceTzs = Math.round(rawWholesale);

    try {
      const created = withDbTransaction(() => {
        const state = getBusinessState();
        const biz = state.businesses.find((b) => b.id === businessId);
        if (!biz) throw { status: 404, message: 'Business not found.' };
        if (state.products.some((p) => p.businessId === businessId && normCode(p.sku) === sku)) {
          throw { status: 409, message: `SKU ${sku} already exists in ${biz.name}.` };
        }

        const catId =
          asStr(body.categoryId) ||
          state.categories.find((c) => c.businessId === businessId)?.id ||
          '';
        const rawTax = Number(body.taxRatePct ?? (body.taxable === false ? 0 : biz.defaultTaxRatePct));
        if (!Number.isFinite(rawTax) || rawTax < 0 || rawTax > 30) {
          throw { status: 400, message: 'Product tax rate must be 0%–30%.' };
        }
        const expiryDate = normalizeOptionalIsoDate(body.expiryDate);
        const rawExpiryAlert = Number(body.expiryAlertDays ?? 30);
        const expiryAlertDays =
          Number.isFinite(rawExpiryAlert) && rawExpiryAlert >= 1 && rawExpiryAlert <= 365
            ? Math.round(rawExpiryAlert)
            : 30;
        const now = new Date().toISOString();
        const rawMinWholesale = Number(body.minWholesaleQty ?? 0);
        const minWholesaleQty =
          Number.isFinite(rawMinWholesale) && rawMinWholesale > 0
            ? Math.round(rawMinWholesale)
            : undefined;
        const rawStaffComm = Number(body.staffCommissionPct ?? 0);
        if (!Number.isFinite(rawStaffComm) || rawStaffComm < 0 || rawStaffComm > 80) {
          throw { status: 400, message: 'Staff/stylist commission % must be between 0 and 80.' };
        }
        const staffCommissionPct = Math.round(rawStaffComm * 100) / 100;
        const prod: Product = {
          id: makeId('prd'),
          businessId,
          categoryId: catId,
          subcategory: asStr(body.subcategory).trim(),
          name,
          sku,
          barcode: (asStr(body.barcode) || sku).trim(),
          imageUrl: sanitizeProductImageUrl(body.imageUrl, name),
          purchaseCostTzs,
          sellingPriceTzs,
          wholesalePriceTzs,
          ...(minWholesaleQty ? { minWholesaleQty } : {}),
          unitOfMeasure: (asStr(body.unitOfMeasure) || 'Unit').trim(),
          variants: sanitizeProductVariants(body.variants, purchaseCostTzs, sellingPriceTzs, wholesalePriceTzs),
          modifiers: sanitizeProductModifiers(body.modifiers),
          taxable: body.taxable ?? biz.defaultTaxRatePct > 0,
          taxRatePct: rawTax,
          trackStock: body.trackStock ?? true,
          minStockLevel: Math.round(rawMinStock),
          preferredSupplierId: body.preferredSupplierId || null,
          expiryDate,
          expiryAlertDays,
          ...(staffCommissionPct > 0 ? { staffCommissionPct } : {}),
          archived: false,
          createdAt: now,
          updatedAt: now,
        };
        state.products.push(prod);

        if (prod.trackStock && body.openingBranchId && rawOpenQty > 0) {
          if (!canAccessBranch(user, state, businessId, body.openingBranchId)) {
            throw { status: 403, message: 'Access denied to opening stock branch.' };
          }
          const openBr = state.branches.find(
            (b) => b.id === body.openingBranchId && b.businessId === businessId
          );
          if (openBr) {
            adjustBranchStock(state, {
              businessId,
              branchId: openBr.id,
              productId: prod.id,
              variantId: prod.variants[0]?.id || null,
              productName: prod.name,
              sku: prod.sku,
              delta: rawOpenQty,
              unitCostTzs: prod.purchaseCostTzs,
              type: 'OPENING_STOCK',
              referenceId: prod.id,
              referenceCode: prod.sku,
              reason: 'Initial opening stock on product creation',
              user,
              allowNegativeStock: biz.allowNegativeStock,
            });
          }
        }

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId,
          branchId: body.openingBranchId || 'ALL',
          deviceId: user.deviceId,
          action: 'PRODUCT_CREATED',
          summary: `Created product ${prod.name} (${prod.sku}) at ${formatTzs(prod.sellingPriceTzs)}`,
          severity: 'INFO',
        });

        saveBusinessState(state);
        return prod;
      });
      res.status(201).json({ product: created });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Failed to create product.' });
    }
  });

  // Upload compressed product photo (< 350 KB) into persistent /product-media storage
  app.post('/api/business/products/upload-photo', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageProducts')) {
      res.status(403).json({ error: 'Permission denied: cannot manage product photos.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      dataUrl?: unknown;
      productName?: unknown;
    };
    try {
      const saved = saveProductPhotoDataUrl(
        asStr(body.dataUrl),
        asStr(body.productName)
      );
      res.status(201).json(saved);
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindikana kuhifadhi picha ya bidhaa.',
      });
    }
  });

  // Suggest lightweight online thumbnails for a product name
  app.post('/api/business/products/suggest-photos', requireAuth, async (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageProducts')) {
      res.status(403).json({ error: 'Permission denied: cannot search product photos.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      query?: unknown;
      industry?: unknown;
    };
    const query = asStr(body.query).trim();
    if (query.length < 2) {
      res.status(400).json({ error: 'Andika jina la bidhaa angalau herufi 2.' });
      return;
    }
    try {
      const result = await searchOnlineProductPhotos({
        query,
        industry: asStr(body.industry).trim() || undefined,
      });
      res.json(result);
    } catch (err: unknown) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Imeshindikana kutafuta picha mtandaoni.',
      });
    }
  });

  // Safely fetch a selected online thumbnail so client can compress & store locally
  app.post('/api/business/products/import-photo', requireAuth, async (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageProducts')) {
      res.status(403).json({ error: 'Permission denied: cannot import product photos.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      url?: unknown;
    };
    try {
      const fetched = await fetchRemoteProductPhotoAsDataUrl(asStr(body.url));
      res.json(fetched);
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindikana kuleta picha hiyo.',
      });
    }
  });

  app.patch('/api/business/products/:id', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageProducts')) {
      res.status(403).json({ error: 'Permission denied: cannot edit products.' });
      return;
    }
    const body = req.body as Partial<Product> & {
      targetStockQty?: number;
      stockBranchId?: string;
      stockEditReason?: string;
    };
    try {
      const updated = withDbTransaction(() => {
        const state = getBusinessState();
        const prod = state.products.find((p) => p.id === req.params.id);
        if (!prod) throw { status: 404, message: 'Product not found.' };
        if (!canAccessBusiness(user, prod.businessId)) {
          throw { status: 403, message: 'Cannot modify product of another business.' };
        }
        if (typeof body.name === 'string' && body.name.trim()) prod.name = body.name.trim();
        if (typeof body.sku === 'string' && body.sku.trim()) {
          const nextSku = normCode(body.sku);
          if (nextSku && nextSku !== normCode(prod.sku)) {
            const biz = state.businesses.find((b) => b.id === prod.businessId);
            if (
              state.products.some(
                (p) =>
                  p.businessId === prod.businessId &&
                  p.id !== prod.id &&
                  normCode(p.sku) === nextSku
              )
            ) {
              throw {
                status: 409,
                message: `SKU ${nextSku} already exists in ${biz?.name || 'this business'}.`,
              };
            }
            if (prod.barcode === prod.sku) {
              prod.barcode = nextSku;
            }
            prod.sku = nextSku;
          }
        }
        if (typeof body.categoryId === 'string') prod.categoryId = body.categoryId;
        if (typeof body.subcategory === 'string') prod.subcategory = body.subcategory.trim();
        if (typeof body.barcode === 'string') prod.barcode = body.barcode.trim();
        if (body.imageUrl !== undefined) {
          prod.imageUrl = sanitizeProductImageUrl(body.imageUrl, prod.name);
        }
        const prevCost = prod.purchaseCostTzs;
        const prevSell = prod.sellingPriceTzs;
        const prevWholesale = prod.wholesalePriceTzs;
        const prevUom = prod.unitOfMeasure;
        if (typeof body.unitOfMeasure === 'string') prod.unitOfMeasure = body.unitOfMeasure.trim();
        if (body.purchaseCostTzs !== undefined) {
          const v = Number(body.purchaseCostTzs);
          if (!Number.isFinite(v) || v < 0) throw { status: 400, message: 'Invalid purchase cost.' };
          prod.purchaseCostTzs = Math.round(v);
        }
        if (body.sellingPriceTzs !== undefined) {
          const v = Number(body.sellingPriceTzs);
          if (!Number.isFinite(v) || v < 0) throw { status: 400, message: 'Invalid selling price.' };
          prod.sellingPriceTzs = Math.round(v);
        }
        if (body.wholesalePriceTzs !== undefined) {
          const v = Number(body.wholesalePriceTzs);
          if (!Number.isFinite(v) || v < 0) throw { status: 400, message: 'Invalid wholesale price.' };
          prod.wholesalePriceTzs = Math.round(v);
        }
        if (body.minWholesaleQty !== undefined) {
          const v = Number(body.minWholesaleQty);
          if (!Number.isFinite(v) || v < 0) throw { status: 400, message: 'Invalid minimum wholesale quantity.' };
          prod.minWholesaleQty = v > 0 ? Math.round(v) : undefined;
        }
        if (body.minStockLevel !== undefined) {
          const v = Number(body.minStockLevel);
          if (!Number.isFinite(v) || v < 0) throw { status: 400, message: 'Invalid minimum stock level.' };
          prod.minStockLevel = Math.round(v);
        }
        if (typeof body.taxable === 'boolean') prod.taxable = body.taxable;
        if (body.taxRatePct !== undefined) {
          const v = Number(body.taxRatePct);
          if (!Number.isFinite(v) || v < 0 || v > 30) throw { status: 400, message: 'Tax rate must be 0%–30%.' };
          prod.taxRatePct = v;
        }
        if (typeof body.trackStock === 'boolean') prod.trackStock = body.trackStock;
        if (body.expiryDate !== undefined) {
          prod.expiryDate = normalizeOptionalIsoDate(body.expiryDate);
        }
        if (body.expiryAlertDays !== undefined) {
          const d = Number(body.expiryAlertDays);
          if (!Number.isFinite(d) || d < 1 || d > 365) {
            throw { status: 400, message: 'Expiry alert days must be 1–365.' };
          }
          prod.expiryAlertDays = Math.round(d);
        }
        if (body.staffCommissionPct !== undefined) {
          const sc = Number(body.staffCommissionPct);
          if (!Number.isFinite(sc) || sc < 0 || sc > 80) {
            throw { status: 400, message: 'Staff/stylist commission % must be 0–80.' };
          }
          const cleanedSc = Math.round(sc * 100) / 100;
          if (cleanedSc > 0) prod.staffCommissionPct = cleanedSc;
          else delete prod.staffCommissionPct;
        }
        if (typeof body.archived === 'boolean') prod.archived = body.archived;
        if (Array.isArray(body.variants)) {
          prod.variants = sanitizeProductVariants(
            body.variants,
            prod.purchaseCostTzs,
            prod.sellingPriceTzs,
            prod.wholesalePriceTzs
          );
        }
        if (Array.isArray(body.modifiers)) {
          prod.modifiers = sanitizeProductModifiers(body.modifiers);
        }
        prod.updatedAt = new Date().toISOString();

        if (body.targetStockQty !== undefined) {
          if (user.role !== 'OWNER') {
            throw {
              status: 403,
              message:
                'Ruhusa imezuiwa: Marekebisho ya stoo wakati wa kuhariri bidhaa yanaruhusiwa kwa Mmiliki (Owner) pekee. Wafanyakazi hawaruhusiwi kubadilisha stoo waliyokabidhiwa bila uhakiki.',
            };
          }
          const rawTarget = Number(body.targetStockQty);
          if (!Number.isFinite(rawTarget) || rawTarget < 0) {
            throw { status: 400, message: 'Stock quantity must be a non-negative number.' };
          }
          const targetQty = Number(rawTarget.toFixed(4));
          const targetBranchId =
            asStr(body.stockBranchId).trim() ||
            state.branches.find((b) => b.businessId === prod.businessId)?.id;
          if (!targetBranchId) {
            throw { status: 400, message: 'Target branch is required to adjust stock.' };
          }
          const targetBranch = state.branches.find(
            (b) => b.id === targetBranchId && b.businessId === prod.businessId
          );
          if (!targetBranch) {
            throw {
              status: 400,
              message: 'Selected store branch does not belong to this product business.',
            };
          }
          const branchInvRows = state.inventory.filter(
            (i) => i.branchId === targetBranchId && i.productId === prod.id
          );
          const currentQty = Number(
            branchInvRows.reduce((sum, i) => sum + i.quantityOnHand, 0).toFixed(4)
          );
          const delta = Number((targetQty - currentQty).toFixed(4));
          if (delta !== 0) {
            const hasPooledRow = branchInvRows.some((i) => !i.variantId);
            const targetVariantId =
              hasPooledRow || prod.variants.length === 0
                ? null
                : prod.variants[0]?.id || null;
            const adjResult = adjustBranchStock(state, {
              businessId: prod.businessId,
              branchId: targetBranchId,
              productId: prod.id,
              variantId: targetVariantId,
              productName: prod.name,
              sku: prod.sku,
              delta,
              unitCostTzs: prod.purchaseCostTzs,
              type: 'ADJUSTMENT',
              referenceId: makeId('stk-edit'),
              referenceCode: `OWNER-EDIT-${prod.sku}`,
              reason:
                asStr(body.stockEditReason) ||
                `Marekebisho ya stoo na Mmiliki (kutoka ${currentQty} hadi ${targetQty})`,
              user,
              allowNegativeStock: false,
            });
            if (!adjResult.ok) {
              throw { status: 400, message: adjResult.error };
            }
          }
        }

        const priceChanges: string[] = [];
        if (prevCost !== prod.purchaseCostTzs) {
          priceChanges.push(`Cost ${formatTzs(prevCost)} → ${formatTzs(prod.purchaseCostTzs)}`);
        }
        if (prevSell !== prod.sellingPriceTzs) {
          priceChanges.push(`Retail ${formatTzs(prevSell)} → ${formatTzs(prod.sellingPriceTzs)}`);
        }
        if (prevWholesale !== prod.wholesalePriceTzs) {
          priceChanges.push(`Wholesale ${formatTzs(prevWholesale)} → ${formatTzs(prod.wholesalePriceTzs)}`);
        }
        if (prevUom !== prod.unitOfMeasure) {
          priceChanges.push(`Unit ${prevUom} → ${prod.unitOfMeasure}`);
        }

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: prod.businessId,
          branchId: 'ALL',
          deviceId: user.deviceId,
          action: 'PRODUCT_UPDATED',
          summary: `Updated product ${prod.name} (${prod.sku})${
            priceChanges.length > 0 ? ` · ${priceChanges.join(', ')}` : ''
          }${prod.archived ? ' [Archived]' : ''}`,
          severity: priceChanges.length > 0 ? 'WARNING' : 'INFO',
        });

        saveBusinessState(state);
        return prod;
      });
      res.json({ product: updated });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Failed to update product.' });
    }
  });

  // Per-branch / location price override (quick market price adjustment with audit log)
  app.put('/api/business/products/:id/branch-price', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageProducts')) {
      res.status(403).json({ error: 'Permission denied: cannot update branch prices.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      branchId?: unknown;
      purchaseCostTzs?: unknown;
      sellingPriceTzs?: unknown;
      wholesalePriceTzs?: unknown;
      reset?: unknown;
    };
    const branchId = asStr(body.branchId).trim();
    if (!branchId) {
      res.status(400).json({ error: 'Branch/location is required.' });
      return;
    }
    try {
      const updated = withDbTransaction(() => {
        const state = getBusinessState();
        const prod = state.products.find((p) => p.id === req.params.id);
        if (!prod) throw { status: 404, message: 'Product not found.' };
        if (!canAccessBranch(user, state, prod.businessId, branchId)) {
          logBizDenied(
            state,
            user,
            prod.businessId,
            branchId,
            `Attempted branch price override without access to branch ${branchId}`
          );
          saveBusinessState(state);
          throw { status: 403, message: 'Access denied for this branch/location.' };
        }
        const branch = state.branches.find(
          (b) => b.id === branchId && b.businessId === prod.businessId
        );
        if (!branch) throw { status: 404, message: 'Branch not found in this business.' };

        const currentMap: Record<string, BranchPriceOverride> = {
          ...(prod.branchPrices || {}),
        };
        const prev = currentMap[branchId];
        const prevSell = prev?.sellingPriceTzs ?? prod.sellingPriceTzs;
        const prevWholesale = prev?.wholesalePriceTzs ?? prod.wholesalePriceTzs;
        const prevCost = prev?.purchaseCostTzs ?? prod.purchaseCostTzs;
        const now = new Date().toISOString();

        if (body.reset === true) {
          delete currentMap[branchId];
          prod.branchPrices = Object.keys(currentMap).length > 0 ? currentMap : undefined;
          prod.updatedAt = now;
          appendBizAudit(state, {
            userId: user.id,
            userName: user.name,
            userRole: user.role,
            businessId: prod.businessId,
            branchId,
            deviceId: user.deviceId,
            action: 'PRODUCT_UPDATED',
            summary: `Reset branch price for ${prod.name} (${prod.sku}) at ${branch.name} back to default (${formatTzs(prod.sellingPriceTzs)} retail / ${formatTzs(prod.wholesalePriceTzs)} wholesale)`,
            severity: 'INFO',
          });
          saveBusinessState(state);
          return prod;
        }

        const nextOverride: BranchPriceOverride = {
          updatedAt: now,
          updatedByName: user.name,
        };
        if (body.sellingPriceTzs !== undefined && body.sellingPriceTzs !== null && body.sellingPriceTzs !== '') {
          const v = Number(body.sellingPriceTzs);
          if (!Number.isFinite(v) || v < 0) throw { status: 400, message: 'Invalid branch retail price.' };
          nextOverride.sellingPriceTzs = Math.round(v);
        }
        if (body.wholesalePriceTzs !== undefined && body.wholesalePriceTzs !== null && body.wholesalePriceTzs !== '') {
          const v = Number(body.wholesalePriceTzs);
          if (!Number.isFinite(v) || v < 0) throw { status: 400, message: 'Invalid branch wholesale price.' };
          nextOverride.wholesalePriceTzs = Math.round(v);
        }
        if (body.purchaseCostTzs !== undefined && body.purchaseCostTzs !== null && body.purchaseCostTzs !== '') {
          const v = Number(body.purchaseCostTzs);
          if (!Number.isFinite(v) || v < 0) throw { status: 400, message: 'Invalid branch purchase cost.' };
          nextOverride.purchaseCostTzs = Math.round(v);
        }

        if (
          nextOverride.sellingPriceTzs === undefined &&
          nextOverride.wholesalePriceTzs === undefined &&
          nextOverride.purchaseCostTzs === undefined
        ) {
          delete currentMap[branchId];
        } else {
          currentMap[branchId] = nextOverride;
        }
        prod.branchPrices = Object.keys(currentMap).length > 0 ? currentMap : undefined;
        prod.updatedAt = now;

        const nextSell = nextOverride.sellingPriceTzs ?? prod.sellingPriceTzs;
        const nextWholesale = nextOverride.wholesalePriceTzs ?? prod.wholesalePriceTzs;
        const nextCost = nextOverride.purchaseCostTzs ?? prod.purchaseCostTzs;
        const changes: string[] = [];
        if (prevCost !== nextCost) changes.push(`Cost ${formatTzs(prevCost)} → ${formatTzs(nextCost)}`);
        if (prevSell !== nextSell) changes.push(`Retail ${formatTzs(prevSell)} → ${formatTzs(nextSell)}`);
        if (prevWholesale !== nextWholesale) {
          changes.push(`Wholesale ${formatTzs(prevWholesale)} → ${formatTzs(nextWholesale)}`);
        }
        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: prod.businessId,
          branchId,
          deviceId: user.deviceId,
          action: 'PRODUCT_UPDATED',
          summary: `Branch price override for ${prod.name} (${prod.sku}) at ${branch.name}${
            changes.length > 0 ? ` · ${changes.join(', ')}` : ''
          }`,
          severity: 'WARNING',
        });

        saveBusinessState(state);
        return prod;
      });
      res.json({ product: updated });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Failed to update branch price.' });
    }
  });

  app.delete('/api/business/products/:id', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta bidhaa.' });
      return;
    }
    try {
      const deleted = withDbTransaction(() => {
        const state = getBusinessState();
        const prod = state.products.find((p) => p.id === req.params.id);
        if (!prod) throw { status: 404, message: 'Product not found.' };
        if (!canAccessBusiness(user, prod.businessId)) {
          throw { status: 403, message: 'Cannot delete product of another business.' };
        }
        state.products = state.products.filter((p) => p.id !== prod.id);
        state.inventory = state.inventory.filter((inv) => inv.productId !== prod.id);
        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: prod.businessId,
          branchId: 'ALL',
          deviceId: user.deviceId,
          action: 'PRODUCT_UPDATED',
          summary: `Deleted product ${prod.name} (${prod.sku})`,
          severity: 'INFO',
        });
        saveBusinessState(state);
        return prod;
      });
      res.json({ ok: true, deletedProductId: deleted.id });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Failed to delete product.' });
    }
  });

  app.post('/api/business/products/bulk-delete', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta bidhaa kwa jumla.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      businessId?: unknown;
      productIds?: unknown;
    };
    const businessId = typeof body.businessId === 'string' ? body.businessId.trim() : '';
    if (!businessId || !canAccessBusiness(user, businessId)) {
      res.status(403).json({ error: 'Cross-business bulk delete denied.' });
      return;
    }
    const ids = new Set(
      (Array.isArray(body.productIds) ? body.productIds : [])
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0 && x.length <= 120)
        .map((x) => x.trim())
        .slice(0, 500)
    );
    if (ids.size === 0) {
      res.status(400).json({ error: 'Chagua angalau bidhaa moja ya kufuta.' });
      return;
    }

    const result = withDbTransaction(() => {
      const state = getBusinessState();
      const targets = state.products.filter((p) => p.businessId === businessId && ids.has(p.id));
      if (targets.length === 0) {
        return { deletedIds: [] as string[] };
      }
      const removeSet = new Set(targets.map((p) => p.id));
      state.products = state.products.filter((p) => !removeSet.has(p.id));
      state.inventory = state.inventory.filter((inv) => !removeSet.has(inv.productId));
      const sampleNames = targets.slice(0, 5).map((p) => p.name).join(', ');
      appendBizAudit(state, {
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        businessId,
        branchId: 'ALL',
        deviceId: user.deviceId,
        action: 'PRODUCT_UPDATED',
        summary: `Owner bulk-deleted ${targets.length} product(s): ${sampleNames}${targets.length > 5 ? ', ...' : ''}`,
        severity: 'WARNING',
      });
      saveBusinessState(state);
      return { deletedIds: targets.map((p) => p.id) };
    });

    res.json({ ok: true, deletedCount: result.deletedIds.length, deletedIds: result.deletedIds });
  });

  app.post('/api/business/products/bulk', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageProducts')) {
      res.status(403).json({ error: 'Permission denied: cannot bulk edit products.' });
      return;
    }
    const body = req.body as {
      businessId?: string;
      productIds?: string[];
      priceAdjustmentPct?: number;
      minStockLevel?: number;
      archived?: boolean;
      categoryId?: string;
    };
    const businessId = user.role === 'OWNER' ? body.businessId || '' : user.businessId || '';
    if (!canAccessBusiness(user, businessId)) {
      res.status(403).json({ error: 'Cross-business bulk edit denied.' });
      return;
    }
    const ids = new Set(Array.isArray(body.productIds) ? body.productIds : []);
    if (ids.size === 0) {
      res.status(400).json({ error: 'Select at least one product to bulk edit.' });
      return;
    }

    const updatedCount = withDbTransaction(() => {
      const state = getBusinessState();
      const validBulkCategoryId =
        typeof body.categoryId === 'string' &&
        body.categoryId.trim() &&
        state.categories.some((c) => c.id === body.categoryId && c.businessId === businessId)
          ? body.categoryId
          : null;
      let count = 0;
      const now = new Date().toISOString();
      for (const p of state.products) {
        if (p.businessId === businessId && ids.has(p.id)) {
          if (body.priceAdjustmentPct !== undefined && Number.isFinite(Number(body.priceAdjustmentPct))) {
            const factor = Math.max(0, 1 + Number(body.priceAdjustmentPct) / 100);
            p.sellingPriceTzs = Math.max(0, Math.round(p.sellingPriceTzs * factor));
            p.wholesalePriceTzs = Math.max(0, Math.round(p.wholesalePriceTzs * factor));
          }
          if (body.minStockLevel !== undefined) {
            const parsedMin = Number(body.minStockLevel);
            if (Number.isFinite(parsedMin) && parsedMin >= 0) {
              p.minStockLevel = Math.round(parsedMin);
            }
          }
          if (typeof body.archived === 'boolean') p.archived = body.archived;
          if (validBulkCategoryId) p.categoryId = validBulkCategoryId;
          p.updatedAt = now;
          count += 1;
        }
      }
      if (count > 0) {
        const pctNote =
          body.priceAdjustmentPct !== undefined && Number.isFinite(Number(body.priceAdjustmentPct))
            ? ` · Price adj ${Number(body.priceAdjustmentPct) >= 0 ? '+' : ''}${Number(body.priceAdjustmentPct)}%`
            : '';
        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId,
          branchId: 'ALL',
          deviceId: user.deviceId,
          action: 'PRODUCT_BULK_UPDATED',
          summary: `Bulk updated ${count} product(s)${pctNote}`,
          severity: pctNote ? 'WARNING' : 'INFO',
        });
        saveBusinessState(state);
      }
      return count;
    });

    res.json({ updatedCount });
  });

  app.post('/api/business/products/import-csv', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageProducts')) {
      res.status(403).json({ error: 'Permission denied: cannot import products.' });
      return;
    }
    const body = req.body as {
      businessId?: string;
      branchId?: string;
      rows?: Array<{
        name: string;
        sku: string;
        barcode?: string;
        category?: string;
        purchaseCostTzs?: number;
        sellingPriceTzs: number;
        wholesalePriceTzs?: number;
        unitOfMeasure?: string;
        minStockLevel?: number;
        openingQty?: number;
      }>;
    };
    const businessId = user.role === 'OWNER' ? body.businessId || '' : user.businessId || '';
    if (!canAccessBusiness(user, businessId)) {
      res.status(403).json({ error: 'Cross-business import denied.' });
      return;
    }
    const rows = Array.isArray(body.rows) ? body.rows : [];
    if (rows.length === 0) {
      res.status(400).json({ error: 'No product rows provided for import.' });
      return;
    }

    try {
      const importedCount = withDbTransaction(() => {
        const state = getBusinessState();
        const biz = state.businesses.find((b) => b.id === businessId);
        if (!biz) return 0;
        if (body.branchId && !canAccessBranch(user, state, businessId, body.branchId)) {
          throw { status: 403, message: 'Access denied for target import branch.' };
        }
        const now = new Date().toISOString();
        let imported = 0;

        for (const r of rows) {
          if (!r || typeof r !== 'object') continue;
          const name = asStr(r.name).trim();
          const sku = normCode(r.sku);
          if (!name || !sku) continue;
          if (state.products.some((p) => p.businessId === businessId && normCode(p.sku) === sku)) {
            continue;
          }
          const rawPrice = Number(r.sellingPriceTzs ?? 0);
          const rawCost = Number(r.purchaseCostTzs ?? 0);
          const rawWholesale = Number(r.wholesalePriceTzs ?? rawPrice);
          const rawMin = Number(r.minStockLevel ?? 5);
          const rawOpen = Number(r.openingQty ?? 0);
          if (
            !Number.isFinite(rawPrice) ||
            !Number.isFinite(rawCost) ||
            !Number.isFinite(rawWholesale) ||
            !Number.isFinite(rawMin) ||
            !Number.isFinite(rawOpen) ||
            rawPrice < 0 ||
            rawCost < 0 ||
            rawWholesale < 0 ||
            rawMin < 0 ||
            rawOpen < 0
          ) {
            continue;
          }

          const catName = (asStr(r.category) || 'General Stock').trim();
          let cat = state.categories.find(
            (c) => c.businessId === businessId && c.name.toLowerCase() === catName.toLowerCase()
          );
          if (!cat) {
            cat = {
              id: makeId('cat'),
              businessId,
              name: catName,
              parentCategoryId: null,
              colorHex: '#1849ab',
              archived: false,
            };
            state.categories.push(cat);
          }

          const price = Math.round(rawPrice);
          const cost = Math.round(rawCost);
          const rawExpStr = asStr((r as { expiryDate?: unknown }).expiryDate).trim().slice(0, 10);
          const safeExpiry = /^\d{4}-\d{2}-\d{2}$/.test(rawExpStr) ? rawExpStr : null;
          const prod: Product = {
            id: makeId('prd'),
            businessId,
            categoryId: cat.id,
            subcategory: '',
            name,
            sku,
            barcode: (asStr(r.barcode) || sku).trim(),
            imageUrl: '',
            purchaseCostTzs: cost,
            sellingPriceTzs: price,
            wholesalePriceTzs: Math.round(rawWholesale),
            unitOfMeasure: (asStr(r.unitOfMeasure) || 'Unit').trim(),
            variants: [],
            modifiers: [],
            taxable: biz.defaultTaxRatePct > 0,
            taxRatePct: biz.defaultTaxRatePct,
            trackStock: true,
            minStockLevel: Math.round(rawMin),
            preferredSupplierId: null,
            expiryDate: safeExpiry,
            expiryAlertDays: 30,
            archived: false,
            createdAt: now,
            updatedAt: now,
          };
          state.products.push(prod);

          if (body.branchId && rawOpen > 0) {
            adjustBranchStock(state, {
              businessId,
              branchId: body.branchId,
              productId: prod.id,
              variantId: null,
              productName: prod.name,
              sku: prod.sku,
              delta: rawOpen,
              unitCostTzs: cost,
              type: 'OPENING_STOCK',
              referenceId: prod.id,
              referenceCode: prod.sku,
              reason: 'CSV import opening stock',
              user,
              allowNegativeStock: biz.allowNegativeStock,
            });
          }
          imported += 1;
        }

        if (imported > 0) {
          appendBizAudit(state, {
            userId: user.id,
            userName: user.name,
            userRole: user.role,
            businessId,
            branchId: body.branchId || 'ALL',
            deviceId: user.deviceId,
            action: 'PRODUCT_CSV_IMPORTED',
            summary: `Imported ${imported} product(s) via CSV`,
            severity: 'INFO',
          });
          saveBusinessState(state);
        }
        return imported;
      });

      res.status(201).json({ importedCount });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'CSV import failed.' });
    }
  });

  function matchCatalogSector(rawText: string): 'PHARMACY' | 'ELECTRICAL' | 'HARDWARE' | 'STATIONERY' | 'SALON' | null {
    const text = (rawText || '').toUpperCase();
    if (!text.trim()) return null;
    if (
      text.includes('PHARMACY') ||
      text.includes('DLDM') ||
      text.includes('DAWA') ||
      text.includes('MEDICAL') ||
      text.includes('DISPENSARY') ||
      text.includes('HOSPITAL') ||
      text.includes('AFYA') ||
      text.includes('CLINIC') ||
      text.includes('DRUG')
    ) {
      return 'PHARMACY';
    }
    if (
      text.includes('ELECTRICAL') ||
      text.includes('UMEME') ||
      text.includes('ELECTRIC') ||
      text.includes('CABLE') ||
      text.includes('WIRING') ||
      text.includes('SOLAR')
    ) {
      return 'ELECTRICAL';
    }
    if (
      text.includes('HARDWARE') ||
      text.includes('UJENZI') ||
      text.includes('VYUMA') ||
      text.includes('MABOMBA') ||
      text.includes('BUILDING')
    ) {
      return 'HARDWARE';
    }
    if (
      text.includes('STATIONERY') ||
      text.includes('VITABU') ||
      text.includes('KALAMU') ||
      text.includes('OFISI') ||
      text.includes('PRINTING')
    ) {
      return 'STATIONERY';
    }
    if (
      text.includes('SALON') ||
      text.includes('SALUNI') ||
      text.includes('NYWELE') ||
      text.includes('VIPODOZI') ||
      text.includes('COSMETICS') ||
      text.includes('BEAUTY')
    ) {
      return 'SALON';
    }
    return null;
  }

  function getTanzanianPresetCatalog(industry: string, businessName: string, customTopic?: string) {
    // Prioritize explicit customTopic so a user prompt overrides a mismatched store name/industry,
    // and fall back to the store's own industry/name when customTopic is blank or generic.
    const sector =
      matchCatalogSector(customTopic || '') ||
      matchCatalogSector(`${industry || ''} ${businessName || ''}`);
    if (sector === 'PHARMACY') {
      return {
        categories: [
          { name: 'Dawa za Maumivu, Homa & Misuli (Pain & Fever)', colorHex: '#dc2626' },
          { name: 'Dawa za Mseto za Malaria (Antimalarials / ALU)', colorHex: '#d97706' },
          { name: 'Antibiotics & Viua Vijasumu (Antibiotics)', colorHex: '#0284c7' },
          { name: 'Tumbo, Minyoo & Usagaji (Gastro & Deworming)', colorHex: '#059669' },
          { name: 'Kifua, Mafua & Mzio (Cough, Cold & Allergy)', colorHex: '#7c3aed' },
          { name: 'Vitamini & Virutubisho (Vitamins & Supplements)', colorHex: '#ca8a04' },
          { name: 'Vifaa Tiba, Kidonda & Huduma ya Kwanza (First Aid & Supplies)', colorHex: '#0d9488' },
        ],
        products: [
          // 1. Pain & Fever
          { name: 'Paracetamol 500mg Tablets (Tin of 1000)', sku: 'MED-PARA-1000', categoryName: 'Dawa za Maumivu, Homa & Misuli (Pain & Fever)', purchaseCostTzs: 12000, sellingPriceTzs: 18000, wholesalePriceTzs: 15000, unitOfMeasure: 'Tin', minStockLevel: 5, openingQty: 25 },
          { name: 'Paracetamol 500mg Blister (Strip of 10x10)', sku: 'MED-PARA-BLIS', categoryName: 'Dawa za Maumivu, Homa & Misuli (Pain & Fever)', purchaseCostTzs: 2500, sellingPriceTzs: 4500, wholesalePriceTzs: 3500, unitOfMeasure: 'Pack', minStockLevel: 10, openingQty: 50 },
          { name: 'Panadol Extra Tablets (Box of 100)', sku: 'MED-PAND-100', categoryName: 'Dawa za Maumivu, Homa & Misuli (Pain & Fever)', purchaseCostTzs: 15000, sellingPriceTzs: 22000, wholesalePriceTzs: 18500, unitOfMeasure: 'Box', minStockLevel: 8, openingQty: 30 },
          { name: 'Cold-Cap Capsules (Box of 200)', sku: 'MED-CLDC-200', categoryName: 'Dawa za Maumivu, Homa & Misuli (Pain & Fever)', purchaseCostTzs: 14000, sellingPriceTzs: 20000, wholesalePriceTzs: 17000, unitOfMeasure: 'Box', minStockLevel: 8, openingQty: 35 },
          { name: 'Hedex Extra Strong Tablets (Box of 100)', sku: 'MED-HDX-100', categoryName: 'Dawa za Maumivu, Homa & Misuli (Pain & Fever)', purchaseCostTzs: 9000, sellingPriceTzs: 15000, wholesalePriceTzs: 12000, unitOfMeasure: 'Box', minStockLevel: 6, openingQty: 25 },
          { name: 'Flucold Tablets (Box of 100)', sku: 'MED-FLUC-100', categoryName: 'Dawa za Maumivu, Homa & Misuli (Pain & Fever)', purchaseCostTzs: 8500, sellingPriceTzs: 13000, wholesalePriceTzs: 11000, unitOfMeasure: 'Box', minStockLevel: 6, openingQty: 30 },
          { name: 'Diclofenac Potassium 50mg (Box of 100)', sku: 'MED-DICL-50', categoryName: 'Dawa za Maumivu, Homa & Misuli (Pain & Fever)', purchaseCostTzs: 4000, sellingPriceTzs: 7000, wholesalePriceTzs: 5500, unitOfMeasure: 'Box', minStockLevel: 10, openingQty: 40 },
          { name: 'Ibuprofen 400mg Tablets (Box of 100)', sku: 'MED-IBUP-400', categoryName: 'Dawa za Maumivu, Homa & Misuli (Pain & Fever)', purchaseCostTzs: 4500, sellingPriceTzs: 7500, wholesalePriceTzs: 6000, unitOfMeasure: 'Box', minStockLevel: 10, openingQty: 40 },
          { name: 'Indocid / Indomethacin 25mg (Box of 100)', sku: 'MED-INDO-25', categoryName: 'Dawa za Maumivu, Homa & Misuli (Pain & Fever)', purchaseCostTzs: 3500, sellingPriceTzs: 6000, wholesalePriceTzs: 5000, unitOfMeasure: 'Box', minStockLevel: 8, openingQty: 30 },
          { name: 'Diclopar Tablets (Diclofenac + Paracetamol 100s)', sku: 'MED-DICP-100', categoryName: 'Dawa za Maumivu, Homa & Misuli (Pain & Fever)', purchaseCostTzs: 6000, sellingPriceTzs: 9500, wholesalePriceTzs: 8000, unitOfMeasure: 'Box', minStockLevel: 6, openingQty: 25 },

          // 2. Malaria
          { name: 'ALU (Artemether Lumefantrine 20/120) Watu Wazima 24 Tabs', sku: 'MED-ALU-ADLT', categoryName: 'Dawa za Mseto za Malaria (Antimalarials / ALU)', purchaseCostTzs: 2500, sellingPriceTzs: 4500, wholesalePriceTzs: 3500, unitOfMeasure: 'Pack', minStockLevel: 15, openingQty: 60 },
          { name: 'ALU (Artemether Lumefantrine 20/120) Watoto 9-14 Yrs 18 Tabs', sku: 'MED-ALU-18T', categoryName: 'Dawa za Mseto za Malaria (Antimalarials / ALU)', purchaseCostTzs: 2200, sellingPriceTzs: 4000, wholesalePriceTzs: 3000, unitOfMeasure: 'Pack', minStockLevel: 10, openingQty: 40 },
          { name: 'ALU (Artemether Lumefantrine 20/120) Watoto 3-8 Yrs 12 Tabs', sku: 'MED-ALU-12T', categoryName: 'Dawa za Mseto za Malaria (Antimalarials / ALU)', purchaseCostTzs: 1800, sellingPriceTzs: 3500, wholesalePriceTzs: 2500, unitOfMeasure: 'Pack', minStockLevel: 10, openingQty: 40 },
          { name: 'ALU (Artemether Lumefantrine 20/120) Watoto Chini ya 3 Yrs 6 Tabs', sku: 'MED-ALU-6T', categoryName: 'Dawa za Mseto za Malaria (Antimalarials / ALU)', purchaseCostTzs: 1500, sellingPriceTzs: 3000, wholesalePriceTzs: 2200, unitOfMeasure: 'Pack', minStockLevel: 10, openingQty: 35 },
          { name: 'P-Alaxin Tablets (Dihydroartemisinin + Piperaquine Adult)', sku: 'MED-PALX-ADT', categoryName: 'Dawa za Mseto za Malaria (Antimalarials / ALU)', purchaseCostTzs: 6500, sellingPriceTzs: 9500, wholesalePriceTzs: 8000, unitOfMeasure: 'Pack', minStockLevel: 8, openingQty: 30 },
          { name: 'Malafin / Fansidar SP Tablets (3 Tabs Pack)', sku: 'MED-SP-FANS', categoryName: 'Dawa za Mseto za Malaria (Antimalarials / ALU)', purchaseCostTzs: 1500, sellingPriceTzs: 3000, wholesalePriceTzs: 2200, unitOfMeasure: 'Pack', minStockLevel: 10, openingQty: 40 },
          { name: 'Quinine Sulphate 300mg Tablets (Tin of 1000)', sku: 'MED-QUIN-300', categoryName: 'Dawa za Mseto za Malaria (Antimalarials / ALU)', purchaseCostTzs: 38000, sellingPriceTzs: 55000, wholesalePriceTzs: 48000, unitOfMeasure: 'Tin', minStockLevel: 2, openingQty: 8 },

          // 3. Antibiotics
          { name: 'Amoxicillin 250mg Capsules (Box of 100)', sku: 'MED-AMOX-250', categoryName: 'Antibiotics & Viua Vijasumu (Antibiotics)', purchaseCostTzs: 4500, sellingPriceTzs: 7000, wholesalePriceTzs: 6000, unitOfMeasure: 'Box', minStockLevel: 12, openingQty: 50 },
          { name: 'Amoxicillin 500mg Capsules (Box of 100)', sku: 'MED-AMOX-500', categoryName: 'Antibiotics & Viua Vijasumu (Antibiotics)', purchaseCostTzs: 7500, sellingPriceTzs: 12000, wholesalePriceTzs: 10000, unitOfMeasure: 'Box', minStockLevel: 12, openingQty: 50 },
          { name: 'Ampiclox 250mg Capsules (Box of 100)', sku: 'MED-AMPX-250', categoryName: 'Antibiotics & Viua Vijasumu (Antibiotics)', purchaseCostTzs: 6000, sellingPriceTzs: 9500, wholesalePriceTzs: 8000, unitOfMeasure: 'Box', minStockLevel: 10, openingQty: 40 },
          { name: 'Ciprofloxacin 500mg Tablets (Box of 100)', sku: 'MED-CIPR-500', categoryName: 'Antibiotics & Viua Vijasumu (Antibiotics)', purchaseCostTzs: 6500, sellingPriceTzs: 10500, wholesalePriceTzs: 8500, unitOfMeasure: 'Box', minStockLevel: 10, openingQty: 40 },
          { name: 'Metronidazole / Flagyl 200mg (Tin of 1000)', sku: 'MED-METR-200', categoryName: 'Antibiotics & Viua Vijasumu (Antibiotics)', purchaseCostTzs: 14000, sellingPriceTzs: 22000, wholesalePriceTzs: 18000, unitOfMeasure: 'Tin', minStockLevel: 4, openingQty: 15 },
          { name: 'Metronidazole / Flagyl 400mg (Box of 100)', sku: 'MED-METR-400', categoryName: 'Antibiotics & Viua Vijasumu (Antibiotics)', purchaseCostTzs: 4000, sellingPriceTzs: 6500, wholesalePriceTzs: 5200, unitOfMeasure: 'Box', minStockLevel: 10, openingQty: 40 },
          { name: 'Erythromycin 250mg Tablets (Box of 100)', sku: 'MED-ERYT-250', categoryName: 'Antibiotics & Viua Vijasumu (Antibiotics)', purchaseCostTzs: 6500, sellingPriceTzs: 10000, wholesalePriceTzs: 8000, unitOfMeasure: 'Box', minStockLevel: 8, openingQty: 30 },
          { name: 'Cotrimoxazole / Septrin 480mg (Box of 100)', sku: 'MED-SEPT-480', categoryName: 'Antibiotics & Viua Vijasumu (Antibiotics)', purchaseCostTzs: 4500, sellingPriceTzs: 7000, wholesalePriceTzs: 5800, unitOfMeasure: 'Box', minStockLevel: 10, openingQty: 40 },
          { name: 'Doxycycline 100mg Capsules (Box of 100)', sku: 'MED-DOXY-100', categoryName: 'Antibiotics & Viua Vijasumu (Antibiotics)', purchaseCostTzs: 4500, sellingPriceTzs: 7500, wholesalePriceTzs: 6000, unitOfMeasure: 'Box', minStockLevel: 8, openingQty: 30 },
          { name: 'Azithromycin 500mg Tablets (Pack of 3 Tabs)', sku: 'MED-AZIT-500', categoryName: 'Antibiotics & Viua Vijasumu (Antibiotics)', purchaseCostTzs: 3500, sellingPriceTzs: 6000, wholesalePriceTzs: 4800, unitOfMeasure: 'Pack', minStockLevel: 10, openingQty: 35 },

          // 4. Gastrointestinal & Deworming
          { name: 'Albendazole 400mg Chewable (Dawa ya Minyoo - Box of 50)', sku: 'MED-ALBN-400', categoryName: 'Tumbo, Minyoo & Usagaji (Gastro & Deworming)', purchaseCostTzs: 6000, sellingPriceTzs: 10000, wholesalePriceTzs: 8000, unitOfMeasure: 'Box', minStockLevel: 10, openingQty: 45 },
          { name: 'Mebendazole 100mg Tablets (Tin of 1000)', sku: 'MED-MEBN-100', categoryName: 'Tumbo, Minyoo & Usagaji (Gastro & Deworming)', purchaseCostTzs: 15000, sellingPriceTzs: 24000, wholesalePriceTzs: 20000, unitOfMeasure: 'Tin', minStockLevel: 4, openingQty: 15 },
          { name: 'ORS (Oral Rehydration Salts) Sachets (Box of 50)', sku: 'MED-ORS-50S', categoryName: 'Tumbo, Minyoo & Usagaji (Gastro & Deworming)', purchaseCostTzs: 12500, sellingPriceTzs: 20000, wholesalePriceTzs: 16000, unitOfMeasure: 'Box', minStockLevel: 10, openingQty: 40 },
          { name: 'Zinc Sulfate 20mg Dispersible (Box of 100)', sku: 'MED-ZINC-20', categoryName: 'Tumbo, Minyoo & Usagaji (Gastro & Deworming)', purchaseCostTzs: 2500, sellingPriceTzs: 4500, wholesalePriceTzs: 3500, unitOfMeasure: 'Box', minStockLevel: 12, openingQty: 50 },
          { name: 'Omeprazole 20mg Capsules (Box of 100)', sku: 'MED-OMEP-20', categoryName: 'Tumbo, Minyoo & Usagaji (Gastro & Deworming)', purchaseCostTzs: 5500, sellingPriceTzs: 9000, wholesalePriceTzs: 7500, unitOfMeasure: 'Box', minStockLevel: 10, openingQty: 40 },
          { name: 'Magnesium Trisilicate Antacid (Tin of 1000)', sku: 'MED-MGTR-1000', categoryName: 'Tumbo, Minyoo & Usagaji (Gastro & Deworming)', purchaseCostTzs: 13000, sellingPriceTzs: 20000, wholesalePriceTzs: 16500, unitOfMeasure: 'Tin', minStockLevel: 5, openingQty: 20 },
          { name: 'Actal / Gestid Antacid Chewable (Box of 100)', sku: 'MED-GEST-100', categoryName: 'Tumbo, Minyoo & Usagaji (Gastro & Deworming)', purchaseCostTzs: 5000, sellingPriceTzs: 8500, wholesalePriceTzs: 7000, unitOfMeasure: 'Box', minStockLevel: 8, openingQty: 30 },
          { name: 'Loperamide 2mg Capsules (Box of 100)', sku: 'MED-LOPR-2MG', categoryName: 'Tumbo, Minyoo & Usagaji (Gastro & Deworming)', purchaseCostTzs: 4000, sellingPriceTzs: 6500, wholesalePriceTzs: 5200, unitOfMeasure: 'Box', minStockLevel: 6, openingQty: 25 },
          { name: 'Buscopan / Hyoscine Butylbromide 10mg (Box of 100)', sku: 'MED-BUSC-10', categoryName: 'Tumbo, Minyoo & Usagaji (Gastro & Deworming)', purchaseCostTzs: 8000, sellingPriceTzs: 13000, wholesalePriceTzs: 10500, unitOfMeasure: 'Box', minStockLevel: 6, openingQty: 25 },

          // 5. Cough, Cold & Allergy
          { name: 'Cetirizine 10mg Tablets (Box of 100)', sku: 'MED-CETR-10', categoryName: 'Kifua, Mafua & Mzio (Cough, Cold & Allergy)', purchaseCostTzs: 4000, sellingPriceTzs: 6500, wholesalePriceTzs: 5200, unitOfMeasure: 'Box', minStockLevel: 10, openingQty: 40 },
          { name: 'Chlorpheniramine / Piriton 4mg (Tin of 1000)', sku: 'MED-PIRT-4MG', categoryName: 'Kifua, Mafua & Mzio (Cough, Cold & Allergy)', purchaseCostTzs: 9000, sellingPriceTzs: 15000, wholesalePriceTzs: 12000, unitOfMeasure: 'Tin', minStockLevel: 5, openingQty: 20 },
          { name: 'Salbutamol 4mg Tablets (Tin of 1000)', sku: 'MED-SALB-4MG', categoryName: 'Kifua, Mafua & Mzio (Cough, Cold & Allergy)', purchaseCostTzs: 11000, sellingPriceTzs: 18000, wholesalePriceTzs: 14000, unitOfMeasure: 'Tin', minStockLevel: 4, openingQty: 15 },
          { name: 'Benylin / Broncholyte Cough Syrup 100ml', sku: 'MED-COUF-100', categoryName: 'Kifua, Mafua & Mzio (Cough, Cold & Allergy)', purchaseCostTzs: 3500, sellingPriceTzs: 5500, wholesalePriceTzs: 4500, unitOfMeasure: 'Bottle', minStockLevel: 8, openingQty: 30 },
          { name: 'Salbutamol Inhaler 100mcg (Ventolin Inhaler)', sku: 'MED-VENT-INH', categoryName: 'Kifua, Mafua & Mzio (Cough, Cold & Allergy)', purchaseCostTzs: 7500, sellingPriceTzs: 12000, wholesalePriceTzs: 9500, unitOfMeasure: 'Piece', minStockLevel: 6, openingQty: 20 },
          { name: 'Vicks VapoRub / Inhaler Menthol Balm', sku: 'MED-VCKS-BLM', categoryName: 'Kifua, Mafua & Mzio (Cough, Cold & Allergy)', purchaseCostTzs: 2500, sellingPriceTzs: 4000, wholesalePriceTzs: 3200, unitOfMeasure: 'Piece', minStockLevel: 10, openingQty: 35 },

          // 6. Vitamins & Supplements
          { name: 'Multivitamin Tablets (Tin of 1000)', sku: 'MED-MVIT-1000', categoryName: 'Vitamini & Virutubisho (Vitamins & Supplements)', purchaseCostTzs: 14000, sellingPriceTzs: 22000, wholesalePriceTzs: 18000, unitOfMeasure: 'Tin', minStockLevel: 5, openingQty: 20 },
          { name: 'Vitamin C 100mg Chewable (Tin of 1000)', sku: 'MED-VITC-100', categoryName: 'Vitamini & Virutubisho (Vitamins & Supplements)', purchaseCostTzs: 12000, sellingPriceTzs: 18000, wholesalePriceTzs: 15000, unitOfMeasure: 'Tin', minStockLevel: 6, openingQty: 25 },
          { name: 'Vitamin C 500mg Effervescent (Tube of 20)', sku: 'MED-VITC-EFF', categoryName: 'Vitamini & Virutubisho (Vitamins & Supplements)', purchaseCostTzs: 4500, sellingPriceTzs: 7500, wholesalePriceTzs: 6000, unitOfMeasure: 'Tube', minStockLevel: 8, openingQty: 30 },
          { name: 'Fefol (Iron + Folic Acid) Spansules (Box of 100)', sku: 'MED-FEFL-100', categoryName: 'Vitamini & Virutubisho (Vitamins & Supplements)', purchaseCostTzs: 6500, sellingPriceTzs: 10500, wholesalePriceTzs: 8500, unitOfMeasure: 'Box', minStockLevel: 8, openingQty: 30 },
          { name: 'Vitamin B-Complex Tablets (Tin of 1000)', sku: 'MED-BCOM-1000', categoryName: 'Vitamini & Virutubisho (Vitamins & Supplements)', purchaseCostTzs: 13000, sellingPriceTzs: 20000, wholesalePriceTzs: 16500, unitOfMeasure: 'Tin', minStockLevel: 5, openingQty: 20 },

          // 7. First Aid & Supplies
          { name: 'Methylated Spirit 100ml (Chupa ya Usafi)', sku: 'MED-SPRT-100', categoryName: 'Vifaa Tiba, Kidonda & Huduma ya Kwanza (First Aid & Supplies)', purchaseCostTzs: 1500, sellingPriceTzs: 2500, wholesalePriceTzs: 2000, unitOfMeasure: 'Bottle', minStockLevel: 15, openingQty: 50 },
          { name: 'Povidone Iodine 10% Solution 100ml (Betadine)', sku: 'MED-IODN-100', categoryName: 'Vifaa Tiba, Kidonda & Huduma ya Kwanza (First Aid & Supplies)', purchaseCostTzs: 2500, sellingPriceTzs: 4000, wholesalePriceTzs: 3200, unitOfMeasure: 'Bottle', minStockLevel: 10, openingQty: 40 },
          { name: 'Hydrogen Peroxide 6% 100ml', sku: 'MED-PERX-100', categoryName: 'Vifaa Tiba, Kidonda & Huduma ya Kwanza (First Aid & Supplies)', purchaseCostTzs: 1800, sellingPriceTzs: 3000, wholesalePriceTzs: 2400, unitOfMeasure: 'Bottle', minStockLevel: 8, openingQty: 30 },
          { name: 'Cotton Wool / Pamba Safi ya Hospitali 100g Roll', sku: 'MED-COTT-100', categoryName: 'Vifaa Tiba, Kidonda & Huduma ya Kwanza (First Aid & Supplies)', purchaseCostTzs: 2000, sellingPriceTzs: 3500, wholesalePriceTzs: 2800, unitOfMeasure: 'Roll', minStockLevel: 12, openingQty: 45 },
          { name: 'Crepe Bandage 3 inch (Kitita cha 12)', sku: 'MED-BAND-3IN', categoryName: 'Vifaa Tiba, Kidonda & Huduma ya Kwanza (First Aid & Supplies)', purchaseCostTzs: 9000, sellingPriceTzs: 15000, wholesalePriceTzs: 12000, unitOfMeasure: 'Pack', minStockLevel: 6, openingQty: 25 },
          { name: 'Plasters Adhesive Strips (Box of 100)', sku: 'MED-PLAS-100', categoryName: 'Vifaa Tiba, Kidonda & Huduma ya Kwanza (First Aid & Supplies)', purchaseCostTzs: 3500, sellingPriceTzs: 6000, wholesalePriceTzs: 4800, unitOfMeasure: 'Box', minStockLevel: 10, openingQty: 40 },
          { name: 'Disposable Surgical Gloves Latex (Box of 100)', sku: 'MED-GLOV-100', categoryName: 'Vifaa Tiba, Kidonda & Huduma ya Kwanza (First Aid & Supplies)', purchaseCostTzs: 10000, sellingPriceTzs: 16000, wholesalePriceTzs: 13000, unitOfMeasure: 'Box', minStockLevel: 8, openingQty: 30 },
          { name: 'Disposable Syringes 2ml with Needle (Box of 100)', sku: 'MED-SYRN-2ML', categoryName: 'Vifaa Tiba, Kidonda & Huduma ya Kwanza (First Aid & Supplies)', purchaseCostTzs: 12000, sellingPriceTzs: 18000, wholesalePriceTzs: 15000, unitOfMeasure: 'Box', minStockLevel: 6, openingQty: 25 },
          { name: 'Disposable Syringes 5ml with Needle (Box of 100)', sku: 'MED-SYRN-5ML', categoryName: 'Vifaa Tiba, Kidonda & Huduma ya Kwanza (First Aid & Supplies)', purchaseCostTzs: 14000, sellingPriceTzs: 20000, wholesalePriceTzs: 17000, unitOfMeasure: 'Box', minStockLevel: 6, openingQty: 25 },
          { name: 'Digital Clinical Thermometer', sku: 'MED-THERM-DIG', categoryName: 'Vifaa Tiba, Kidonda & Huduma ya Kwanza (First Aid & Supplies)', purchaseCostTzs: 4500, sellingPriceTzs: 8000, wholesalePriceTzs: 6500, unitOfMeasure: 'Piece', minStockLevel: 5, openingQty: 20 },
          { name: 'HCG Pregnancy Test Strips (Box of 50)', sku: 'MED-PREG-50S', categoryName: 'Vifaa Tiba, Kidonda & Huduma ya Kwanza (First Aid & Supplies)', purchaseCostTzs: 10000, sellingPriceTzs: 18000, wholesalePriceTzs: 14000, unitOfMeasure: 'Box', minStockLevel: 8, openingQty: 30 },
          { name: 'Condoms Dume / Salama (Box of 3x12)', sku: 'MED-COND-DUM', categoryName: 'Vifaa Tiba, Kidonda & Huduma ya Kwanza (First Aid & Supplies)', purchaseCostTzs: 8000, sellingPriceTzs: 14000, wholesalePriceTzs: 11000, unitOfMeasure: 'Box', minStockLevel: 10, openingQty: 35 },
        ]
      };
    }
    if (sector === 'ELECTRICAL') {
      return {
        categories: [
          { name: 'Nyaya & Cables (Wire)', colorHex: '#1849ab' },
          { name: 'Swichi & Soketi (Switches & Sockets)', colorHex: '#0d9488' },
          { name: 'Breakers, Main Switch & DB', colorHex: '#d97706' },
          { name: 'Taa & Balbu (LED Lighting)', colorHex: '#059669' },
          { name: 'Conduit, PVC & Zana za Umeme', colorHex: '#475569' },
        ],
        products: [
          { name: 'Waya wa Single Core 1.5mm (Kwa Mita)', sku: 'ELC-WIRE-1.5M', categoryName: 'Nyaya & Cables (Wire)', purchaseCostTzs: 500, sellingPriceTzs: 800, wholesalePriceTzs: 650, unitOfMeasure: 'Meter', minStockLevel: 50, openingQty: 200 },
          { name: 'Waya wa Single Core 1.5mm (Roll 100m)', sku: 'ELC-WIRE-1.5R', categoryName: 'Nyaya & Cables (Wire)', purchaseCostTzs: 38000, sellingPriceTzs: 48000, wholesalePriceTzs: 43000, unitOfMeasure: 'Roll', minStockLevel: 4, openingQty: 20 },
          { name: 'Waya wa Single Core 2.5mm (Roll 100m)', sku: 'ELC-WIRE-2.5R', categoryName: 'Nyaya & Cables (Wire)', purchaseCostTzs: 62000, sellingPriceTzs: 78000, wholesalePriceTzs: 72000, unitOfMeasure: 'Roll', minStockLevel: 3, openingQty: 15 },
          { name: 'Twin & Earth Cable 2.5mm (Roll 100m)', sku: 'ELC-TE-2.5', categoryName: 'Nyaya & Cables (Wire)', purchaseCostTzs: 95000, sellingPriceTzs: 120000, wholesalePriceTzs: 110000, unitOfMeasure: 'Roll', minStockLevel: 2, openingQty: 10 },
          { name: 'Twin & Earth Cable 4.0mm (Roll 100m)', sku: 'ELC-TE-4.0', categoryName: 'Nyaya & Cables (Wire)', purchaseCostTzs: 135000, sellingPriceTzs: 165000, wholesalePriceTzs: 152000, unitOfMeasure: 'Roll', minStockLevel: 2, openingQty: 8 },
          { name: 'Double Switched Socket 13A (DP)', sku: 'ELC-SOK-13A2', categoryName: 'Swichi & Soketi (Switches & Sockets)', purchaseCostTzs: 4500, sellingPriceTzs: 7000, wholesalePriceTzs: 6000, unitOfMeasure: 'Piece', minStockLevel: 10, openingQty: 40 },
          { name: 'Single Switched Socket 13A (SP)', sku: 'ELC-SOK-13A1', categoryName: 'Swichi & Soketi (Switches & Sockets)', purchaseCostTzs: 3000, sellingPriceTzs: 5000, wholesalePriceTzs: 4200, unitOfMeasure: 'Piece', minStockLevel: 10, openingQty: 35 },
          { name: '1-Gang 1-Way Light Switch', sku: 'ELC-SW-1G1W', categoryName: 'Swichi & Soketi (Switches & Sockets)', purchaseCostTzs: 2000, sellingPriceTzs: 3500, wholesalePriceTzs: 2800, unitOfMeasure: 'Piece', minStockLevel: 15, openingQty: 60 },
          { name: '2-Gang 1-Way Light Switch', sku: 'ELC-SW-2G1W', categoryName: 'Swichi & Soketi (Switches & Sockets)', purchaseCostTzs: 2800, sellingPriceTzs: 4500, wholesalePriceTzs: 3800, unitOfMeasure: 'Piece', minStockLevel: 12, openingQty: 50 },
          { name: '3-Gang 1-Way Light Switch', sku: 'ELC-SW-3G1W', categoryName: 'Swichi & Soketi (Switches & Sockets)', purchaseCostTzs: 3500, sellingPriceTzs: 5500, wholesalePriceTzs: 4500, unitOfMeasure: 'Piece', minStockLevel: 10, openingQty: 40 },
          { name: 'Circuit Breaker (MCB) 10A / 16A Single Pole', sku: 'ELC-MCB-16SP', categoryName: 'Breakers, Main Switch & DB', purchaseCostTzs: 5500, sellingPriceTzs: 8500, wholesalePriceTzs: 7000, unitOfMeasure: 'Piece', minStockLevel: 8, openingQty: 30 },
          { name: 'Circuit Breaker (MCB) 32A Single Pole', sku: 'ELC-MCB-32SP', categoryName: 'Breakers, Main Switch & DB', purchaseCostTzs: 6500, sellingPriceTzs: 10000, wholesalePriceTzs: 8500, unitOfMeasure: 'Piece', minStockLevel: 8, openingQty: 25 },
          { name: 'Main Switch Double Pole 63A', sku: 'ELC-MS-63DP', categoryName: 'Breakers, Main Switch & DB', purchaseCostTzs: 14000, sellingPriceTzs: 22000, wholesalePriceTzs: 18000, unitOfMeasure: 'Piece', minStockLevel: 4, openingQty: 15 },
          { name: 'Consumer Unit / DB Box 6-Way Metal Clad', sku: 'ELC-DB-6W', categoryName: 'Breakers, Main Switch & DB', purchaseCostTzs: 28000, sellingPriceTzs: 40000, wholesalePriceTzs: 35000, unitOfMeasure: 'Piece', minStockLevel: 3, openingQty: 10 },
          { name: 'Changeover Switch 63A 2-Pole (Manual)', sku: 'ELC-CHNG-63', categoryName: 'Breakers, Main Switch & DB', purchaseCostTzs: 22000, sellingPriceTzs: 32000, wholesalePriceTzs: 27000, unitOfMeasure: 'Piece', minStockLevel: 3, openingQty: 8 },
          { name: 'LED Bulb 9W Pin / Screw (B22/E27)', sku: 'ELC-LED-9W', categoryName: 'Taa & Balbu (LED Lighting)', purchaseCostTzs: 1800, sellingPriceTzs: 3000, wholesalePriceTzs: 2400, unitOfMeasure: 'Piece', minStockLevel: 20, openingQty: 80 },
          { name: 'LED Bulb 15W Pin / Screw', sku: 'ELC-LED-15W', categoryName: 'Taa & Balbu (LED Lighting)', purchaseCostTzs: 2500, sellingPriceTzs: 4000, wholesalePriceTzs: 3300, unitOfMeasure: 'Piece', minStockLevel: 15, openingQty: 60 },
          { name: 'LED Panel Light 18W Round / Square Ceiling', sku: 'ELC-PAN-18W', categoryName: 'Taa & Balbu (LED Lighting)', purchaseCostTzs: 6000, sellingPriceTzs: 9500, wholesalePriceTzs: 8000, unitOfMeasure: 'Piece', minStockLevel: 8, openingQty: 30 },
          { name: 'LED Floodlight 50W Outdoor IP66', sku: 'ELC-FLD-50W', categoryName: 'Taa & Balbu (LED Lighting)', purchaseCostTzs: 18000, sellingPriceTzs: 28000, wholesalePriceTzs: 24000, unitOfMeasure: 'Piece', minStockLevel: 4, openingQty: 15 },
          { name: 'Conduit Pipe PVC 20mm (3m)', sku: 'ELC-COND-20', categoryName: 'Conduit, PVC & Zana za Umeme', purchaseCostTzs: 2200, sellingPriceTzs: 3500, wholesalePriceTzs: 3000, unitOfMeasure: 'Piece', minStockLevel: 20, openingQty: 80 },
          { name: 'Conduit Pipe PVC 25mm (3m)', sku: 'ELC-COND-25', categoryName: 'Conduit, PVC & Zana za Umeme', purchaseCostTzs: 2800, sellingPriceTzs: 4500, wholesalePriceTzs: 3800, unitOfMeasure: 'Piece', minStockLevel: 15, openingQty: 60 },
          { name: 'Insulation Tape 3M Black / Red / Blue', sku: 'ELC-TAPE-3M', categoryName: 'Conduit, PVC & Zana za Umeme', purchaseCostTzs: 800, sellingPriceTzs: 1500, wholesalePriceTzs: 1200, unitOfMeasure: 'Roll', minStockLevel: 20, openingQty: 80 },
          { name: 'Extension Cable 4-Way 3M with Surge Protection', sku: 'ELC-EXT-4W', categoryName: 'Conduit, PVC & Zana za Umeme', purchaseCostTzs: 8500, sellingPriceTzs: 13000, wholesalePriceTzs: 11000, unitOfMeasure: 'Piece', minStockLevel: 6, openingQty: 25 },
          { name: 'Digital Clamp Meter / Multimeter Tester', sku: 'ELC-TOOL-CLMP', categoryName: 'Conduit, PVC & Zana za Umeme', purchaseCostTzs: 28000, sellingPriceTzs: 42000, wholesalePriceTzs: 36000, unitOfMeasure: 'Piece', minStockLevel: 2, openingQty: 6 },
          { name: 'Screwdriver Set Electrical Insulated 1000V', sku: 'ELC-TOOL-SCREW', categoryName: 'Conduit, PVC & Zana za Umeme', purchaseCostTzs: 12000, sellingPriceTzs: 18000, wholesalePriceTzs: 15000, unitOfMeasure: 'Set', minStockLevel: 3, openingQty: 10 },
        ]
      };
    }
    if (sector === 'HARDWARE') {
      return {
        categories: [
          { name: 'Vifaa vya Ujenzi & Nondo (Building & Steel)', colorHex: '#1849ab' },
          { name: 'Mabomba & Viungio (Plumbing & PPR/PVC)', colorHex: '#0284c7' },
          { name: 'Rangi, Brashi & Tiner (Paints & Finishing)', colorHex: '#059669' },
          { name: 'Makufuli, Misumari & Zana (Hardware & Tools)', colorHex: '#d97706' },
        ],
        products: [
          { name: 'Cement Twiga Extra 42.5N (Mfuko 50kg)', sku: 'HDW-CMT-TWG', categoryName: 'Vifaa vya Ujenzi & Nondo (Building & Steel)', purchaseCostTzs: 17500, sellingPriceTzs: 21000, wholesalePriceTzs: 19500, unitOfMeasure: 'Bag', minStockLevel: 20, openingQty: 100 },
          { name: 'Cement Simba Portland 32.5R (Mfuko 50kg)', sku: 'HDW-CMT-SMB', categoryName: 'Vifaa vya Ujenzi & Nondo (Building & Steel)', purchaseCostTzs: 16500, sellingPriceTzs: 19500, wholesalePriceTzs: 18200, unitOfMeasure: 'Bag', minStockLevel: 20, openingQty: 100 },
          { name: 'Nondo Y10 (High Tensile Ribbed 10mm)', sku: 'HDW-STEEL-Y10', categoryName: 'Vifaa vya Ujenzi & Nondo (Building & Steel)', purchaseCostTzs: 17000, sellingPriceTzs: 21500, wholesalePriceTzs: 19800, unitOfMeasure: 'Piece', minStockLevel: 15, openingQty: 60 },
          { name: 'Nondo Y12 (High Tensile Ribbed 12mm)', sku: 'HDW-STEEL-Y12', categoryName: 'Vifaa vya Ujenzi & Nondo (Building & Steel)', purchaseCostTzs: 24000, sellingPriceTzs: 29500, wholesalePriceTzs: 27500, unitOfMeasure: 'Piece', minStockLevel: 15, openingQty: 50 },
          { name: 'Binding Wire / Waya wa Kufungia Nondo (Roll 25kg)', sku: 'HDW-BWIRE-25', categoryName: 'Vifaa vya Ujenzi & Nondo (Building & Steel)', purchaseCostTzs: 65000, sellingPriceTzs: 82000, wholesalePriceTzs: 74000, unitOfMeasure: 'Roll', minStockLevel: 3, openingQty: 12 },
          { name: 'Mabati ya Rangi Geji 28 (Mita 3)', sku: 'HDW-IRON-G28', categoryName: 'Vifaa vya Ujenzi & Nondo (Building & Steel)', purchaseCostTzs: 28000, sellingPriceTzs: 35000, wholesalePriceTzs: 32000, unitOfMeasure: 'Piece', minStockLevel: 10, openingQty: 40 },
          { name: 'PPR Water Pipe 20mm (4m PN20)', sku: 'HDW-PPR-20', categoryName: 'Mabomba & Viungio (Plumbing & PPR/PVC)', purchaseCostTzs: 5000, sellingPriceTzs: 7500, wholesalePriceTzs: 6500, unitOfMeasure: 'Piece', minStockLevel: 15, openingQty: 60 },
          { name: 'PPR Water Pipe 25mm (4m PN20)', sku: 'HDW-PPR-25', categoryName: 'Mabomba & Viungio (Plumbing & PPR/PVC)', purchaseCostTzs: 7500, sellingPriceTzs: 11000, wholesalePriceTzs: 9500, unitOfMeasure: 'Piece', minStockLevel: 12, openingQty: 40 },
          { name: 'PVC Waste Pipe 4 inch (110mm 4m)', sku: 'HDW-PVC-4IN', categoryName: 'Mabomba & Viungio (Plumbing & PPR/PVC)', purchaseCostTzs: 16000, sellingPriceTzs: 23000, wholesalePriceTzs: 20000, unitOfMeasure: 'Piece', minStockLevel: 8, openingQty: 30 },
          { name: 'PVC Water Pipe 1 inch (Class C 6m)', sku: 'HDW-PVC-1IN', categoryName: 'Mabomba & Viungio (Plumbing & PPR/PVC)', purchaseCostTzs: 6500, sellingPriceTzs: 9500, wholesalePriceTzs: 8200, unitOfMeasure: 'Piece', minStockLevel: 10, openingQty: 40 },
          { name: 'Gate Valve Brass 1/2" / 3/4"', sku: 'HDW-VALV-BRS', categoryName: 'Mabomba & Viungio (Plumbing & PPR/PVC)', purchaseCostTzs: 5500, sellingPriceTzs: 8500, wholesalePriceTzs: 7200, unitOfMeasure: 'Piece', minStockLevel: 8, openingQty: 25 },
          { name: 'Thread Tape / Tepu ya Maji (Box of 10)', sku: 'HDW-TAPE-THRD', categoryName: 'Mabomba & Viungio (Plumbing & PPR/PVC)', purchaseCostTzs: 4000, sellingPriceTzs: 7000, wholesalePriceTzs: 5500, unitOfMeasure: 'Box', minStockLevel: 10, openingQty: 30 },
          { name: 'Rangi ya Weather Guard Emulsion 20L (Crown / Coral)', sku: 'HDW-PNT-WG20', categoryName: 'Rangi, Brashi & Tiner (Paints & Finishing)', purchaseCostTzs: 75000, sellingPriceTzs: 95000, wholesalePriceTzs: 87000, unitOfMeasure: 'Tin', minStockLevel: 4, openingQty: 15 },
          { name: 'Rangi ya Mafuta Gloss Paint 4L', sku: 'HDW-PNT-GLS4', categoryName: 'Rangi, Brashi & Tiner (Paints & Finishing)', purchaseCostTzs: 28000, sellingPriceTzs: 38000, wholesalePriceTzs: 34000, unitOfMeasure: 'Tin', minStockLevel: 6, openingQty: 20 },
          { name: 'Tiner ya Rangi (Thinner 5L Gallon)', sku: 'HDW-THIN-5L', categoryName: 'Rangi, Brashi & Tiner (Paints & Finishing)', purchaseCostTzs: 16000, sellingPriceTzs: 22000, wholesalePriceTzs: 19000, unitOfMeasure: 'Gallon', minStockLevel: 6, openingQty: 20 },
          { name: 'Paint Brush 3 inch (Brashi ya Rangi)', sku: 'HDW-BRSH-3IN', categoryName: 'Rangi, Brashi & Tiner (Paints & Finishing)', purchaseCostTzs: 2000, sellingPriceTzs: 3500, wholesalePriceTzs: 2800, unitOfMeasure: 'Piece', minStockLevel: 15, openingQty: 50 },
          { name: 'Paint Roller with Handle 9 inch', sku: 'HDW-ROLL-9IN', categoryName: 'Rangi, Brashi & Tiner (Paints & Finishing)', purchaseCostTzs: 4500, sellingPriceTzs: 7000, wholesalePriceTzs: 6000, unitOfMeasure: 'Piece', minStockLevel: 10, openingQty: 30 },
          { name: 'Misumari ya 3 inch (Nails 3" - Kg)', sku: 'HDW-NAIL-3IN', categoryName: 'Makufuli, Misumari & Zana (Hardware & Tools)', purchaseCostTzs: 3500, sellingPriceTzs: 4800, wholesalePriceTzs: 4200, unitOfMeasure: 'Kg', minStockLevel: 25, openingQty: 100 },
          { name: 'Misumari ya Mabati / Roofing Nails with Washer (Kg)', sku: 'HDW-NAIL-ROOF', categoryName: 'Makufuli, Misumari & Zana (Hardware & Tools)', purchaseCostTzs: 4200, sellingPriceTzs: 5800, wholesalePriceTzs: 5000, unitOfMeasure: 'Kg', minStockLevel: 20, openingQty: 80 },
          { name: 'Kufuli Tri-Circle Brass 50mm Heavy Duty', sku: 'HDW-LOCK-50TC', categoryName: 'Makufuli, Misumari & Zana (Hardware & Tools)', purchaseCostTzs: 7500, sellingPriceTzs: 11000, wholesalePriceTzs: 9500, unitOfMeasure: 'Piece', minStockLevel: 8, openingQty: 30 },
          { name: 'Mortise Lock / Kifuli cha Mlango cha Chuma (Handle & Cylinder)', sku: 'HDW-LOCK-MORT', categoryName: 'Makufuli, Misumari & Zana (Hardware & Tools)', purchaseCostTzs: 18000, sellingPriceTzs: 26000, wholesalePriceTzs: 22000, unitOfMeasure: 'Set', minStockLevel: 5, openingQty: 15 },
          { name: 'Nyundo ya Chuma (Claw Hammer Steel Handle)', sku: 'HDW-TOOL-HAMR', categoryName: 'Makufuli, Misumari & Zana (Hardware & Tools)', purchaseCostTzs: 7000, sellingPriceTzs: 11000, wholesalePriceTzs: 9000, unitOfMeasure: 'Piece', minStockLevel: 6, openingQty: 20 },
          { name: 'Measuring Tape 5m / Futa ya Mita 5', sku: 'HDW-TOOL-TAPE', categoryName: 'Makufuli, Misumari & Zana (Hardware & Tools)', purchaseCostTzs: 3000, sellingPriceTzs: 5000, wholesalePriceTzs: 4000, unitOfMeasure: 'Piece', minStockLevel: 10, openingQty: 35 },
          { name: 'Gypsum Powder 25kg (Mfuko)', sku: 'HDW-GYP-25KG', categoryName: 'Vifaa vya Ujenzi & Nondo (Building & Steel)', purchaseCostTzs: 14000, sellingPriceTzs: 18500, wholesalePriceTzs: 16500, unitOfMeasure: 'Bag', minStockLevel: 8, openingQty: 30 },
          { name: 'Gypsum Screws Box of 1000 (Black 1 inch)', sku: 'HDW-GYP-SCRW', categoryName: 'Makufuli, Misumari & Zana (Hardware & Tools)', purchaseCostTzs: 6500, sellingPriceTzs: 10000, wholesalePriceTzs: 8500, unitOfMeasure: 'Box', minStockLevel: 6, openingQty: 25 },
        ]
      };
    }
    if (sector === 'STATIONERY') {
      return {
        categories: [
          { name: 'Kalamu & Karatasi (Pens & Paper)', colorHex: '#1849ab' },
          { name: 'Daftari & Vitabu (Notebooks & Registers)', colorHex: '#0d9488' },
          { name: 'Vifaa vya Ofisi (Office Supplies)', colorHex: '#d97706' },
        ],
        products: [
          { name: 'A4 Photocopy Paper Ream (Double A / Rotatrim 75gsm)', sku: 'STAT-A4-REAM', categoryName: 'Kalamu & Karatasi (Pens & Paper)', purchaseCostTzs: 9500, sellingPriceTzs: 13500, wholesalePriceTzs: 11800, unitOfMeasure: 'Ream', minStockLevel: 10, openingQty: 50 },
          { name: 'BIC Blue Ballpoint Pens (Box of 50)', sku: 'STAT-BIC-BLU', categoryName: 'Kalamu & Karatasi (Pens & Paper)', purchaseCostTzs: 6500, sellingPriceTzs: 9500, wholesalePriceTzs: 8200, unitOfMeasure: 'Box', minStockLevel: 10, openingQty: 40 },
          { name: 'BIC Black Ballpoint Pens (Box of 50)', sku: 'STAT-BIC-BLK', categoryName: 'Kalamu & Karatasi (Pens & Paper)', purchaseCostTzs: 6500, sellingPriceTzs: 9500, wholesalePriceTzs: 8200, unitOfMeasure: 'Box', minStockLevel: 8, openingQty: 30 },
          { name: 'BIC Red Ballpoint Pens (Box of 50)', sku: 'STAT-BIC-RED', categoryName: 'Kalamu & Karatasi (Pens & Paper)', purchaseCostTzs: 6500, sellingPriceTzs: 9500, wholesalePriceTzs: 8200, unitOfMeasure: 'Box', minStockLevel: 6, openingQty: 20 },
          { name: 'Counter Book 2-Quire (192 Pages Hardcover)', sku: 'STAT-CB-2Q', categoryName: 'Daftari & Vitabu (Notebooks & Registers)', purchaseCostTzs: 2400, sellingPriceTzs: 3500, wholesalePriceTzs: 3000, unitOfMeasure: 'Piece', minStockLevel: 15, openingQty: 60 },
          { name: 'Counter Book 3-Quire (288 Pages Hardcover)', sku: 'STAT-CB-3Q', categoryName: 'Daftari & Vitabu (Notebooks & Registers)', purchaseCostTzs: 3200, sellingPriceTzs: 4800, wholesalePriceTzs: 4000, unitOfMeasure: 'Piece', minStockLevel: 12, openingQty: 50 },
          { name: 'Counter Book 4-Quire (384 Pages Hardcover)', sku: 'STAT-CB-4Q', categoryName: 'Daftari & Vitabu (Notebooks & Registers)', purchaseCostTzs: 4000, sellingPriceTzs: 6000, wholesalePriceTzs: 5000, unitOfMeasure: 'Piece', minStockLevel: 10, openingQty: 40 },
          { name: 'Daftari ya Mazoezi A4 (Exercise Book 120 Pages)', sku: 'STAT-EXB-A4', categoryName: 'Daftari & Vitabu (Notebooks & Registers)', purchaseCostTzs: 1200, sellingPriceTzs: 2000, wholesalePriceTzs: 1600, unitOfMeasure: 'Piece', minStockLevel: 25, openingQty: 100 },
          { name: 'HB Pencils (Box of 12)', sku: 'STAT-PENC-12', categoryName: 'Kalamu & Karatasi (Pens & Paper)', purchaseCostTzs: 1800, sellingPriceTzs: 3000, wholesalePriceTzs: 2400, unitOfMeasure: 'Box', minStockLevel: 10, openingQty: 40 },
          { name: 'Ruler 30cm Plastic / Rula (Dozen)', sku: 'STAT-RULR-12', categoryName: 'Kalamu & Karatasi (Pens & Paper)', purchaseCostTzs: 2500, sellingPriceTzs: 4500, wholesalePriceTzs: 3600, unitOfMeasure: 'Pack', minStockLevel: 8, openingQty: 30 },
          { name: 'Stapler Kangaro Heavy Duty (No. 24/6 - 26/6)', sku: 'STAT-STAP-HD', categoryName: 'Vifaa vya Ofisi (Office Supplies)', purchaseCostTzs: 4500, sellingPriceTzs: 7500, wholesalePriceTzs: 6200, unitOfMeasure: 'Piece', minStockLevel: 5, openingQty: 20 },
          { name: 'Staple Pins Kangaro 24/6 (Box of 1000)', sku: 'STAT-PINS-24', categoryName: 'Vifaa vya Ofisi (Office Supplies)', purchaseCostTzs: 600, sellingPriceTzs: 1200, wholesalePriceTzs: 900, unitOfMeasure: 'Box', minStockLevel: 20, openingQty: 80 },
          { name: 'Paper Punch Heavy Duty 2-Hole (Kangaro DP-600)', sku: 'STAT-PNCH-2H', categoryName: 'Vifaa vya Ofisi (Office Supplies)', purchaseCostTzs: 6000, sellingPriceTzs: 9500, wholesalePriceTzs: 8000, unitOfMeasure: 'Piece', minStockLevel: 4, openingQty: 15 },
          { name: 'Lever Arch Box File (Faili Kubwa la Chuma)', sku: 'STAT-FILE-BOX', categoryName: 'Vifaa vya Ofisi (Office Supplies)', purchaseCostTzs: 3500, sellingPriceTzs: 5500, wholesalePriceTzs: 4500, unitOfMeasure: 'Piece', minStockLevel: 10, openingQty: 40 },
          { name: 'Spring File Paper (Pakiti ya 10)', sku: 'STAT-FILE-SPR', categoryName: 'Vifaa vya Ofisi (Office Supplies)', purchaseCostTzs: 4000, sellingPriceTzs: 6500, wholesalePriceTzs: 5200, unitOfMeasure: 'Pack', minStockLevel: 8, openingQty: 30 },
          { name: 'Manila Cardboard Folders A4 (Pack of 25)', sku: 'STAT-MAN-25', categoryName: 'Vifaa vya Ofisi (Office Supplies)', purchaseCostTzs: 4500, sellingPriceTzs: 7500, wholesalePriceTzs: 6000, unitOfMeasure: 'Pack', minStockLevel: 8, openingQty: 30 },
          { name: 'Sticky Notes 3x3 Yellow (Padi)', sku: 'STAT-STCK-3X', categoryName: 'Vifaa vya Ofisi (Office Supplies)', purchaseCostTzs: 1200, sellingPriceTzs: 2500, wholesalePriceTzs: 1800, unitOfMeasure: 'Piece', minStockLevel: 10, openingQty: 40 },
          { name: 'Whiteboard Marker Pens (Set of 4 Colors)', sku: 'STAT-MARK-4C', categoryName: 'Kalamu & Karatasi (Pens & Paper)', purchaseCostTzs: 3000, sellingPriceTzs: 5000, wholesalePriceTzs: 4000, unitOfMeasure: 'Set', minStockLevel: 8, openingQty: 30 },
          { name: 'Laminating Pouches A4 100 Micron (Pack of 100)', sku: 'STAT-LAM-A4', categoryName: 'Vifaa vya Ofisi (Office Supplies)', purchaseCostTzs: 15000, sellingPriceTzs: 24000, wholesalePriceTzs: 19500, unitOfMeasure: 'Pack', minStockLevel: 3, openingQty: 12 },
          { name: 'Stamp Pad Ink Blue / Black 30ml', sku: 'STAT-INK-30M', categoryName: 'Vifaa vya Ofisi (Office Supplies)', purchaseCostTzs: 1500, sellingPriceTzs: 2500, wholesalePriceTzs: 2000, unitOfMeasure: 'Bottle', minStockLevel: 8, openingQty: 25 },
        ]
      };
    }
    if (sector === 'SALON') {
      return {
        categories: [
          { name: 'Dawa & Matibabu ya Nywele (Hair Relaxers & Treatments)', colorHex: '#db2777' },
          { name: 'Mafuta, Shampoos & Sprays (Oils & Shampoos)', colorHex: '#7c3aed' },
          { name: 'Vipodozi, Mafuta ya Ngozi & Manukato (Skincare & Perfumes)', colorHex: '#ea580c' },
          { name: 'Zana za Saluni & Vinyozi (Tools & Accessories)', colorHex: '#475569' },
        ],
        products: [
          { name: 'Dark and Lovely Moisture Plus Relaxer Regular', sku: 'SLN-DN-REG', categoryName: 'Dawa & Matibabu ya Nywele (Hair Relaxers & Treatments)', purchaseCostTzs: 6500, sellingPriceTzs: 10500, wholesalePriceTzs: 8800, unitOfMeasure: 'Piece', minStockLevel: 10, openingQty: 35 },
          { name: 'Dark and Lovely Relaxer Super Kit', sku: 'SLN-DN-SUP', categoryName: 'Dawa & Matibabu ya Nywele (Hair Relaxers & Treatments)', purchaseCostTzs: 7000, sellingPriceTzs: 11000, wholesalePriceTzs: 9200, unitOfMeasure: 'Piece', minStockLevel: 10, openingQty: 35 },
          { name: 'Mega Growth Deep Strengthening Treatment 250g', sku: 'SLN-MG-TRT', categoryName: 'Dawa & Matibabu ya Nywele (Hair Relaxers & Treatments)', purchaseCostTzs: 5500, sellingPriceTzs: 9000, wholesalePriceTzs: 7500, unitOfMeasure: 'Container', minStockLevel: 8, openingQty: 25 },
          { name: 'Olive Oil Neutralizing Shampoo 1 Litre', sku: 'SLN-SHAM-1L', categoryName: 'Mafuta, Shampoos & Sprays (Oils & Shampoos)', purchaseCostTzs: 12000, sellingPriceTzs: 18000, wholesalePriceTzs: 15000, unitOfMeasure: 'Bottle', minStockLevel: 6, openingQty: 20 },
          { name: 'Olive Oil Hair Sheen Spray 472ml', sku: 'SLN-SPRY-OOS', categoryName: 'Mafuta, Shampoos & Sprays (Oils & Shampoos)', purchaseCostTzs: 7500, sellingPriceTzs: 12000, wholesalePriceTzs: 10000, unitOfMeasure: 'Bottle', minStockLevel: 8, openingQty: 25 },
          { name: 'Castor Oil Black Jamaican 100ml', sku: 'SLN-OIL-CST', categoryName: 'Mafuta, Shampoos & Sprays (Oils & Shampoos)', purchaseCostTzs: 5000, sellingPriceTzs: 8500, wholesalePriceTzs: 7000, unitOfMeasure: 'Bottle', minStockLevel: 10, openingQty: 30 },
          { name: 'Weave Oil Spray Condition & Sheen 250ml', sku: 'SLN-WV-SPRY', categoryName: 'Mafuta, Shampoos & Sprays (Oils & Shampoos)', purchaseCostTzs: 4500, sellingPriceTzs: 7500, wholesalePriceTzs: 6200, unitOfMeasure: 'Bottle', minStockLevel: 8, openingQty: 25 },
          { name: 'Nivea Nourishing Body Lotion 400ml', sku: 'SLN-NIV-400', categoryName: 'Vipodozi, Mafuta ya Ngozi & Manukato (Skincare & Perfumes)', purchaseCostTzs: 9500, sellingPriceTzs: 15000, wholesalePriceTzs: 12500, unitOfMeasure: 'Bottle', minStockLevel: 8, openingQty: 25 },
          { name: 'Cocoa Butter Petroleum Jelly 250ml (Vaseline)', sku: 'SLN-VAS-250', categoryName: 'Vipodozi, Mafuta ya Ngozi & Manukato (Skincare & Perfumes)', purchaseCostTzs: 3500, sellingPriceTzs: 6000, wholesalePriceTzs: 4800, unitOfMeasure: 'Container', minStockLevel: 10, openingQty: 35 },
          { name: 'Fair & White Gold Body Milk 500ml', sku: 'SLN-FW-GOLD', categoryName: 'Vipodozi, Mafuta ya Ngozi & Manukato (Skincare & Perfumes)', purchaseCostTzs: 24000, sellingPriceTzs: 35000, wholesalePriceTzs: 30000, unitOfMeasure: 'Bottle', minStockLevel: 4, openingQty: 12 },
          { name: 'Smart Collection Perfumes 15ml (Pocket)', sku: 'SLN-PERF-15M', categoryName: 'Vipodozi, Mafuta ya Ngozi & Manukato (Skincare & Perfumes)', purchaseCostTzs: 2500, sellingPriceTzs: 5000, wholesalePriceTzs: 3800, unitOfMeasure: 'Piece', minStockLevel: 15, openingQty: 50 },
          { name: 'Hair Dryer Salon Heavy Duty 2200W', sku: 'SLN-DRY-2200', categoryName: 'Zana za Saluni & Vinyozi (Tools & Accessories)', purchaseCostTzs: 35000, sellingPriceTzs: 55000, wholesalePriceTzs: 46000, unitOfMeasure: 'Piece', minStockLevel: 2, openingQty: 6 },
          { name: 'Kinyozi Clipper Wahl Super Taper Pro', sku: 'SLN-CLIP-WAHL', categoryName: 'Zana za Saluni & Vinyozi (Tools & Accessories)', purchaseCostTzs: 45000, sellingPriceTzs: 70000, wholesalePriceTzs: 60000, unitOfMeasure: 'Piece', minStockLevel: 2, openingQty: 6 },
          { name: 'Dingling RF-609 Cordless Hair Clipper', sku: 'SLN-CLIP-DING', categoryName: 'Zana za Saluni & Vinyozi (Tools & Accessories)', purchaseCostTzs: 18000, sellingPriceTzs: 28000, wholesalePriceTzs: 23500, unitOfMeasure: 'Piece', minStockLevel: 3, openingQty: 10 },
          { name: 'Hair Pins Black Bob Pins (Pakiti ya 100)', sku: 'SLN-PIN-100', categoryName: 'Zana za Saluni & Vinyozi (Tools & Accessories)', purchaseCostTzs: 1500, sellingPriceTzs: 3000, wholesalePriceTzs: 2200, unitOfMeasure: 'Pack', minStockLevel: 15, openingQty: 40 },
          { name: 'After Shave Cologne Splash 400ml', sku: 'SLN-AFTR-400', categoryName: 'Zana za Saluni & Vinyozi (Tools & Accessories)', purchaseCostTzs: 4500, sellingPriceTzs: 8000, wholesalePriceTzs: 6500, unitOfMeasure: 'Bottle', minStockLevel: 6, openingQty: 20 },
        ]
      };
    }
    // Default: FMCG, Groceries, Mini-Supermarket
    return {
      categories: [
        { name: 'Vyakula Vikuu & Nafaka (Staples & Grains)', colorHex: '#1849ab' },
        { name: 'Mafuta, Sukari & Viungo (Oils, Sugar & Spices)', colorHex: '#d97706' },
        { name: 'Sabuni & Usafi wa Nyumbani (Detergents & Cleaners)', colorHex: '#059669' },
        { name: 'Vinywaji & Maji (Beverages & Soft Drinks)', colorHex: '#0284c7' },
      ],
      products: [
        { name: 'Mchele Supa Kyela / Mbeya (Mfuko 25kg)', sku: 'GROC-RICE-25K', categoryName: 'Vyakula Vikuu & Nafaka (Staples & Grains)', purchaseCostTzs: 52000, sellingPriceTzs: 65000, wholesalePriceTzs: 59000, unitOfMeasure: 'Bag', minStockLevel: 8, openingQty: 30 },
        { name: 'Mchele Supa Grade 1 (Kilo 1)', sku: 'GROC-RICE-1KG', categoryName: 'Vyakula Vikuu & Nafaka (Staples & Grains)', purchaseCostTzs: 2200, sellingPriceTzs: 2800, wholesalePriceTzs: 2500, unitOfMeasure: 'Kg', minStockLevel: 25, openingQty: 100 },
        { name: 'Unga wa Sembe Azam / Pembe (Mfuko 25kg)', sku: 'GROC-SMB-25K', categoryName: 'Vyakula Vikuu & Nafaka (Staples & Grains)', purchaseCostTzs: 26000, sellingPriceTzs: 32000, wholesalePriceTzs: 29500, unitOfMeasure: 'Bag', minStockLevel: 8, openingQty: 30 },
        { name: 'Unga wa Ngano Azam White Flour (Bale 12x2kg)', sku: 'GROC-WHT-12X2', categoryName: 'Vyakula Vikuu & Nafaka (Staples & Grains)', purchaseCostTzs: 38000, sellingPriceTzs: 46000, wholesalePriceTzs: 42000, unitOfMeasure: 'Bale', minStockLevel: 5, openingQty: 20 },
        { name: 'Sukari ya Kilombero / TPC (Mfuko 50kg)', sku: 'GROC-SUG-50K', categoryName: 'Mafuta, Sukari & Viungo (Oils, Sugar & Spices)', purchaseCostTzs: 130000, sellingPriceTzs: 155000, wholesalePriceTzs: 142000, unitOfMeasure: 'Bag', minStockLevel: 4, openingQty: 15 },
        { name: 'Sukari Nyeupe (Kilo 1)', sku: 'GROC-SUG-1KG', categoryName: 'Mafuta, Sukari & Viungo (Oils, Sugar & Spices)', purchaseCostTzs: 2700, sellingPriceTzs: 3400, wholesalePriceTzs: 3000, unitOfMeasure: 'Kg', minStockLevel: 20, openingQty: 80 },
        { name: 'Mafuta ya Kula Korie / Safi (Dumu 20L)', sku: 'GROC-OIL-20L', categoryName: 'Mafuta, Sukari & Viungo (Oils, Sugar & Spices)', purchaseCostTzs: 64000, sellingPriceTzs: 76000, wholesalePriceTzs: 70000, unitOfMeasure: 'Container', minStockLevel: 5, openingQty: 20 },
        { name: 'Mafuta ya Kula Korie (Chupa 1L)', sku: 'GROC-OIL-1L', categoryName: 'Mafuta, Sukari & Viungo (Oils, Sugar & Spices)', purchaseCostTzs: 3800, sellingPriceTzs: 4800, wholesalePriceTzs: 4300, unitOfMeasure: 'Bottle', minStockLevel: 15, openingQty: 50 },
        { name: 'Chai Bora Green Label Majani (Box of 50 Sachets)', sku: 'GROC-TEA-50S', categoryName: 'Mafuta, Sukari & Viungo (Oils, Sugar & Spices)', purchaseCostTzs: 3500, sellingPriceTzs: 5000, wholesalePriceTzs: 4200, unitOfMeasure: 'Box', minStockLevel: 10, openingQty: 40 },
        { name: 'Sabuni ya Unga Omo / Ariel 1kg', sku: 'GROC-OMO-1KG', categoryName: 'Sabuni & Usafi wa Nyumbani (Detergents & Cleaners)', purchaseCostTzs: 4000, sellingPriceTzs: 5500, wholesalePriceTzs: 4800, unitOfMeasure: 'Pack', minStockLevel: 12, openingQty: 40 },
        { name: 'Sabuni ya Kipande Mbuni / Jamaa (Box of 20 Bars)', sku: 'GROC-SOAP-BX20', categoryName: 'Sabuni & Usafi wa Nyumbani (Detergents & Cleaners)', purchaseCostTzs: 24000, sellingPriceTzs: 32000, wholesalePriceTzs: 28000, unitOfMeasure: 'Box', minStockLevel: 5, openingQty: 20 },
        { name: 'Maji ya Kilimanjaro / Uhai 1.5L (Carton ya 6)', sku: 'GROC-WTR-1.5L', categoryName: 'Vinywaji & Maji (Beverages & Soft Drinks)', purchaseCostTzs: 4500, sellingPriceTzs: 6500, wholesalePriceTzs: 5500, unitOfMeasure: 'Carton', minStockLevel: 10, openingQty: 40 },
        { name: 'Maji ya Kunywa 500ml (Carton ya 12)', sku: 'GROC-WTR-500M', categoryName: 'Vinywaji & Maji (Beverages & Soft Drinks)', purchaseCostTzs: 4000, sellingPriceTzs: 6000, wholesalePriceTzs: 5000, unitOfMeasure: 'Carton', minStockLevel: 12, openingQty: 50 },
        { name: 'Coca-Cola / Fanta 350ml Plastic (Crate ya 24)', sku: 'GROC-SODA-24', categoryName: 'Vinywaji & Maji (Beverages & Soft Drinks)', purchaseCostTzs: 12000, sellingPriceTzs: 16800, wholesalePriceTzs: 14400, unitOfMeasure: 'Crate', minStockLevel: 6, openingQty: 25 },
        { name: 'Azam Energy Drink / Malti 330ml Can (Carton ya 24)', sku: 'GROC-ENRG-24', categoryName: 'Vinywaji & Maji (Beverages & Soft Drinks)', purchaseCostTzs: 14000, sellingPriceTzs: 20000, wholesalePriceTzs: 17000, unitOfMeasure: 'Carton', minStockLevel: 6, openingQty: 25 },
      ]
    };
  }

  type CatalogMode = 'RETAIL' | 'WHOLESALE' | 'BOTH';

  function roundTzsPractical(raw: number): number {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    if (raw < 500) return Math.max(50, Math.round(raw / 50) * 50);
    if (raw < 5000) return Math.round(raw / 100) * 100;
    return Math.round(raw / 500) * 500;
  }

  function adaptPresetItemForCatalogMode(
    item: {
      name: string;
      sku: string;
      categoryName: string;
      purchaseCostTzs: number;
      sellingPriceTzs: number;
      wholesalePriceTzs: number;
      unitOfMeasure: string;
      minStockLevel: number;
      openingQty: number;
      minWholesaleQty?: number;
      variants?: ProductVariant[];
    },
    mode: CatalogMode
  ) {
    if (mode === 'WHOLESALE') {
      return { ...item, minWholesaleQty: item.minWholesaleQty ?? 1, variants: item.variants || [] };
    }

    const name = item.name;
    let divisor = 1;
    let retailUnit = item.unitOfMeasure;
    let bulkLabel = '';
    let minWsQty = 5;

    const matchRules: Array<{
      re: RegExp;
      divisor: number;
      unit: string;
      bulkLabel: string;
      minWs: number;
    }> = [
      { re: /\(Tin of 1000\)/i, divisor: 100, unit: 'Strip (Vidonge 10)', bulkLabel: 'Tin (Vidonge 1000)', minWs: 10 },
      { re: /\(Strip of 10x10\)/i, divisor: 10, unit: 'Strip (Vidonge 10)', bulkLabel: 'Box (10 Strips)', minWs: 5 },
      { re: /\(Box of 3x12\)/i, divisor: 12, unit: 'Pakiti (3)', bulkLabel: 'Box (12×3)', minWs: 4 },
      { re: /\(Box of 200\)/i, divisor: 20, unit: 'Strip (Vidonge 10)', bulkLabel: 'Box (200)', minWs: 5 },
      { re: /\(Box of 1000\)/i, divisor: 10, unit: 'Pakiti (100)', bulkLabel: 'Box (1000)', minWs: 5 },
      { re: /\(Box of 100\)|\(100s\)/i, divisor: /Plaster|Syringe|Glove/i.test(name) ? 50 : 10, unit: /Glove/i.test(name) ? 'Pair (Jozi)' : /Plaster/i.test(name) ? 'Set (2 Strips)' : /Syringe/i.test(name) ? 'Set (2 pcs)' : 'Strip (Vidonge 10)', bulkLabel: 'Box (100)', minWs: 5 },
      { re: /\(Box of 50\)/i, divisor: /BIC|Pen|Kalamu/i.test(name) ? 50 : 50, unit: /BIC|Pen|Kalamu/i.test(name) ? 'Kalamu 1 (Piece)' : /ORS|Sachet/i.test(name) ? 'Sachet' : /Chai|Tea/i.test(name) ? 'Pack (50)' : 'Piece', bulkLabel: 'Box (50)', minWs: 10 },
      { re: /\(Box of 50 Sachets\)/i, divisor: 1, unit: 'Box (50 Sachets)', bulkLabel: '', minWs: 5 },
      { re: /\(Box of 20 Bars\)/i, divisor: 20, unit: 'Kipande (Bar)', bulkLabel: 'Box (20 Bars)', minWs: 5 },
      { re: /\(Box of 12\)/i, divisor: 12, unit: 'Piece', bulkLabel: 'Box (12)', minWs: 6 },
      { re: /\(Box of 10\)/i, divisor: 10, unit: 'Roll', bulkLabel: 'Box (10)', minWs: 5 },
      { re: /\(Dozen\)/i, divisor: 12, unit: 'Piece', bulkLabel: 'Dozen (12)', minWs: 6 },
      { re: /\(Kitita cha 12\)/i, divisor: 12, unit: 'Roll', bulkLabel: 'Kitita (12)', minWs: 6 },
      { re: /\(Pakiti ya 100\)/i, divisor: 10, unit: 'Fungu (10)', bulkLabel: 'Pakiti (100)', minWs: 5 },
      { re: /\(Pakiti ya 10\)/i, divisor: 10, unit: 'Piece', bulkLabel: 'Pakiti (10)', minWs: 5 },
      { re: /\(Pack of 100\)/i, divisor: 100, unit: 'Sheet', bulkLabel: 'Pack (100)', minWs: 20 },
      { re: /\(Pack of 25\)/i, divisor: 25, unit: 'Piece', bulkLabel: 'Pack (25)', minWs: 5 },
      { re: /\(Roll 100m\)/i, divisor: 100, unit: 'Mita (1m)', bulkLabel: 'Roll (100m)', minWs: 10 },
      { re: /\(Roll 25kg\)/i, divisor: 25, unit: 'Kg', bulkLabel: 'Roll (25kg)', minWs: 5 },
      { re: /\(Mfuko 50kg\)/i, divisor: /Cement|Saruji/i.test(name) ? 1 : 50, unit: /Cement|Saruji/i.test(name) ? 'Bag (50kg)' : 'Kg', bulkLabel: /Cement|Saruji/i.test(name) ? '' : 'Mfuko (50kg)', minWs: 5 },
      { re: /\(Mfuko 25kg\)/i, divisor: /Gypsum/i.test(name) ? 1 : 25, unit: /Gypsum/i.test(name) ? 'Bag (25kg)' : 'Kg', bulkLabel: /Gypsum/i.test(name) ? '' : 'Mfuko (25kg)', minWs: 5 },
      { re: /\(Bale 12x2kg\)/i, divisor: 12, unit: 'Pakiti (2kg)', bulkLabel: 'Bale (12×2kg)', minWs: 4 },
      { re: /\(Dumu 20L\)/i, divisor: 20, unit: 'Lita (1L)', bulkLabel: 'Dumu (20L)', minWs: 5 },
      { re: /\(Crate ya 24\)|\(Carton ya 24\)/i, divisor: 24, unit: 'Chupa / Piece', bulkLabel: 'Crate/Carton (24)', minWs: 12 },
      { re: /\(Carton ya 12\)/i, divisor: 12, unit: 'Chupa', bulkLabel: 'Carton (12)', minWs: 6 },
      { re: /\(Carton ya 6\)/i, divisor: 6, unit: 'Chupa', bulkLabel: 'Carton (6)', minWs: 6 },
    ];

    for (const rule of matchRules) {
      if (rule.re.test(name) && rule.divisor > 1) {
        divisor = rule.divisor;
        retailUnit = rule.unit;
        bulkLabel = rule.bulkLabel;
        minWsQty = rule.minWs;
        break;
      }
    }

    if (divisor <= 1) {
      return { ...item, minWholesaleQty: mode === 'BOTH' ? 5 : undefined, variants: item.variants || [] };
    }

    const cleanName = name
      .replace(/\s*\((Tin of 1000|Strip of 10x10|Box of 3x12|Box of 200|Box of 1000|Box of 100|100s|Box of 50|Box of 20 Bars|Box of 12|Box of 10|Dozen|Kitita cha 12|Pakiti ya 100|Pakiti ya 10|Pack of 100|Pack of 25|Roll 100m|Roll 25kg|Mfuko 50kg|Mfuko 25kg|Bale 12x2kg|Dumu 20L|Crate ya 24|Carton ya 24|Carton ya 12|Carton ya 6)\)/gi, '')
      .trim();

    const unitCost = roundTzsPractical(item.purchaseCostTzs / divisor);
    // Retail markup per single unit is slightly higher than bulk-per-unit to reflect real Tanzanian market practice
    const unitRetail = Math.max(unitCost + 50, roundTzsPractical((item.sellingPriceTzs / divisor) * 1.18));
    const unitWholesale = Math.max(
      unitCost,
      Math.min(unitRetail, roundTzsPractical(item.wholesalePriceTzs / divisor))
    );

    const variants: ProductVariant[] =
      mode === 'BOTH' && bulkLabel
        ? [
            {
              id: makeId('var'),
              name: retailUnit,
              sku: `${item.sku}-RTL`,
              barcode: `${item.sku}-RTL`,
              costTzs: unitCost,
              priceTzs: unitRetail,
              wholesalePriceTzs: unitWholesale,
            },
            {
              id: makeId('var'),
              name: bulkLabel,
              sku: `${item.sku}-BLK`,
              barcode: `${item.sku}-BLK`,
              costTzs: Math.round(item.purchaseCostTzs),
              priceTzs: Math.round(item.sellingPriceTzs),
              wholesalePriceTzs: Math.round(item.wholesalePriceTzs),
            },
          ]
        : [];

    return {
      ...item,
      name: cleanName || name,
      purchaseCostTzs: unitCost,
      sellingPriceTzs: unitRetail,
      wholesalePriceTzs: unitWholesale,
      unitOfMeasure: retailUnit,
      minStockLevel: Math.max(item.minStockLevel, Math.min(30, divisor)),
      openingQty: Math.max(item.openingQty, Math.min(100, divisor * 2)),
      minWholesaleQty: mode === 'BOTH' ? minWsQty : undefined,
      variants,
    };
  }

  // AI Auto-Catalog Generator (Google Search Grounding with Tanzanian Presets Fallback)
  app.post('/api/business/ai-auto-catalog', requireAuth, async (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageProducts')) {
      res.status(403).json({ error: 'Permission denied: cannot generate AI catalog.' });
      return;
    }
    const body = req.body as {
      businessId?: unknown;
      branchId?: unknown;
      customTopic?: unknown;
      prompt?: unknown;
      catalogMode?: unknown;
    };
    const rawMode = asStr(body.catalogMode).trim().toUpperCase();
    const catalogMode: CatalogMode =
      rawMode === 'RETAIL' ? 'RETAIL' : rawMode === 'WHOLESALE' ? 'WHOLESALE' : 'BOTH';
    const businessId = user.role === 'OWNER' ? asStr(body.businessId) : user.businessId || '';
    if (!canAccessBusiness(user, businessId)) {
      res.status(403).json({ error: 'Cross-business catalog generation denied.' });
      return;
    }

    try {
      const state = getBusinessState();
      const biz = state.businesses.find((b) => b.id === businessId);
      if (!biz) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }

      const customTopic = asStr(body.customTopic || body.prompt).trim();

      let catalogData: {
        categories?: Array<{ name: string; colorHex?: string }>;
        products?: Array<{
          name: string;
          sku: string;
          categoryName: string;
          purchaseCostTzs?: number;
          sellingPriceTzs: number;
          wholesalePriceTzs?: number;
          unitOfMeasure?: string;
          minStockLevel?: number;
          openingQty?: number;
          minWholesaleQty?: number;
          variants?: ProductVariant[];
        }>;
      } | null = null;

      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      if (apiKey) {
        try {
          const ai = new GoogleGenAI({
            apiKey,
            httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
          });

          const topicDirective = customTopic
            ? `Special Target Focus: "${customTopic}". Ensure products are tailored directly to this specification.`
            : `Industry Focus: "${biz.industry}".`;

          const modeDirective =
            catalogMode === 'RETAIL'
              ? 'SELLING MODE: RETAIL ONLY (Rejareja). Every product MUST use small single/customer-facing retail units (e.g. "Piece", "Strip (Vidonge 10)", "Bottle", "Kg", "Meter (1m)", "Kalamu 1", "Sachet") — DO NOT use bulk tins of 1000, boxes of 50/100, bales, or 25kg/50kg sacks as the main unit!'
              : catalogMode === 'WHOLESALE'
              ? 'SELLING MODE: WHOLESALE ONLY (Jumla). Use standard Tanzanian bulk wholesale units (e.g. "Box", "Tin", "Bale", "Roll 100m", "Bag 25kg/50kg", "Carton", "Crate").'
              : 'SELLING MODE: RETAIL & WHOLESALE (Rejareja & Jumla). The MAIN unit (sellingPriceTzs) MUST be the everyday RETAIL unit (e.g. single Pen, Strip of 10 tabs, 1 Kg, 1 Meter, 1 Bottle) with a discounted wholesalePriceTzs for volume buyers (set minWholesaleQty e.g. 5 or 10). Only use large sacks (like Cement 50kg) when items are normally sold whole.';

          const prompt = `You are an expert Tanzanian commerce and pharmacy specialist. Search the web for popular real-world Tanzanian products, medicines, hardware, or goods for:
Business Name: "${biz.name}"
${topicDirective}
${modeDirective}
Market / Location: Tanzania (Dar es Salaam, Mwanza, Arusha, Mbeya, Dodoma).
Currency: Tanzanian Shillings (TZS).

CRITICAL REQUIREMENTS:
1. Generate an EXTENSIVE, DEEP CATALOG OF AT LEAST 35 TO 50 REALISTIC PRODUCTS. Do not generate only 3 to 5 items!
2. Group them into 5 to 7 logical categories with vibrant colorHex codes (e.g. #dc2626, #1849ab, #059669, #0d9488, #d97706, #7c3aed, #475569).
3. If this relates to DLDM (Duka la Dawa Muhimu / Part II Poisons), Pharmacy, Dispensary, or Medical goods:
   - Include genuine, TMDA-registered medicines sold widely in Tanzania (ALU 20/120, P-Alaxin, Malafin/SP, Paracetamol 500mg, Panadol Extra, Cold-Cap, Hedex, Diclofenac, Ibuprofen, Amoxicillin 250/500mg, Ampiclox, Ciprofloxacin, Metronidazole/Flagyl, Septrin, Doxycycline, Azithromycin, Albendazole, Mebendazole, ORS, Zinc, Omeprazole, Antacid, Cetirizine, Piriton, Salbutamol, Cough Syrup, Multivitamin, Vitamin C, Fefol, Spirit, Iodine, Cotton Wool, Bandage, Plasters, Gloves, Syringes, Thermometer, Pregnancy Test).
   - Follow the SELLING MODE above strictly for packaging & prices (for RETAIL/BOTH, price per Strip/Dozi/Bottle/Pack — NOT Tin of 1000!).
4. For Hardware, Electrical, Stationery, Salon, or Groceries: Provide deep, authentic 35-50 Tanzanian branded items with realistic buying prices (purchaseCostTzs), retail selling prices (sellingPriceTzs), and wholesale prices (wholesalePriceTzs) in TZS.
5. Provide clear units of measure matching the SELLING MODE above.

Return STRICTLY valid JSON conforming to the schema.`;

          const interaction = await Promise.race([
            ai.interactions.create({
              model: 'gemini-4-hydrogen',
              input: prompt,
              tools: [{ type: 'google_search' }],
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: {
                  type: 'object',
                  properties: {
                    categories: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          name: { type: 'string' },
                          colorHex: { type: 'string' },
                        },
                        required: ['name', 'colorHex'],
                      },
                    },
                    products: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          name: { type: 'string' },
                          sku: { type: 'string' },
                          categoryName: { type: 'string' },
                          purchaseCostTzs: { type: 'number' },
                          sellingPriceTzs: { type: 'number' },
                          wholesalePriceTzs: { type: 'number' },
                          unitOfMeasure: { type: 'string' },
                          minStockLevel: { type: 'number' },
                          openingQty: { type: 'number' },
                        },
                        required: ['name', 'sku', 'categoryName', 'sellingPriceTzs'],
                      },
                    },
                  },
                  required: ['categories', 'products'],
                },
              },
              store: false,
            }),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('AI catalog lookup timed out')), 35000)
            ),
          ]);

          const jsonText = interaction.output_text?.trim();
          if (jsonText) {
            catalogData = JSON.parse(jsonText);
          }
        } catch {
          catalogData = null;
        }
      }

      const rawPresetData = getTanzanianPresetCatalog(biz.industry, biz.name, customTopic);
      const presetData = {
        categories: rawPresetData.categories,
        products: rawPresetData.products.map((item) =>
          adaptPresetItemForCatalogMode(item, catalogMode)
        ),
      };

      // If AI didn't return or returned a small list (< 20 products), enrich with preset catalog
      if (!catalogData || !Array.isArray(catalogData.products) || catalogData.products.length === 0) {
        catalogData = presetData;
      } else if (catalogData.products.length < 25) {
        // AI returned too few products: merge preset items to ensure a rich, deep catalog
        const existingNames = new Set(catalogData.products.map((p) => p.name.trim().toLowerCase()));
        const existingSkus = new Set(catalogData.products.map((p) => normCode(p.sku)));

        const mergedCats = [...(catalogData.categories || [])];
        const existingCatNames = new Set(mergedCats.map((c) => c.name.trim().toLowerCase()));
        for (const cat of presetData.categories) {
          if (!existingCatNames.has(cat.name.trim().toLowerCase())) {
            mergedCats.push(cat);
            existingCatNames.add(cat.name.trim().toLowerCase());
          }
        }
        catalogData.categories = mergedCats;

        for (const item of presetData.products) {
          const lower = item.name.trim().toLowerCase();
          const sku = normCode(item.sku);
          if (!existingNames.has(lower) && !existingSkus.has(sku)) {
            catalogData.products.push(item);
            existingNames.add(lower);
            existingSkus.add(sku);
          }
        }
      }

      const requestedBranchId = asStr(body.branchId).trim();
      const bizBranchIds = state.branches
        .filter((b) => b.businessId === businessId)
        .map((b) => b.id);
      const targetBranchIds =
        requestedBranchId === 'ALL_BRANCHES'
          ? bizBranchIds
          : requestedBranchId && bizBranchIds.includes(requestedBranchId)
          ? [requestedBranchId]
          : bizBranchIds[0]
          ? [bizBranchIds[0]]
          : [];
      const branchId = requestedBranchId === 'ALL_BRANCHES' ? 'ALL' : targetBranchIds[0] || '';
      const now = new Date().toISOString();

      const resultStats = withDbTransaction(() => {
        const freshState = getBusinessState();
        let addedCategories = 0;
        let addedProducts = 0;

        const categoryNameToId = new Map<string, string>();
        for (const cat of freshState.categories) {
          if (cat.businessId === businessId) {
            categoryNameToId.set(cat.name.toLowerCase(), cat.id);
          }
        }

        if (Array.isArray(catalogData.categories)) {
          for (const c of catalogData.categories) {
            const cName = asStr(c.name).trim();
            if (!cName) continue;
            const lowerKey = cName.toLowerCase();
            if (!categoryNameToId.has(lowerKey)) {
              const newCatId = `cat-${crypto.randomUUID()}`;
              freshState.categories.push({
                id: newCatId,
                businessId,
                name: cName,
                parentCategoryId: null,
                colorHex: asStr(c.colorHex).trim() || '#1849ab',
                archived: false,
              });
              categoryNameToId.set(lowerKey, newCatId);
              addedCategories += 1;
            }
          }
        }

        const fallbackCatId =
          Array.from(categoryNameToId.values())[0] ||
          (() => {
            const cid = `cat-${crypto.randomUUID()}`;
            freshState.categories.push({
              id: cid,
              businessId,
              name: 'General Items',
              parentCategoryId: null,
              colorHex: '#1849ab',
              archived: false,
            });
            categoryNameToId.set('general items', cid);
            addedCategories += 1;
            return cid;
          })();

        if (Array.isArray(catalogData.products)) {
          for (const p of catalogData.products) {
            const pName = asStr(p.name).trim();
            const sku = normCode(p.sku || `AI-${Math.floor(10000 + Math.random() * 90000)}`);
            if (!pName || !sku) continue;
            if (freshState.products.some((prod) => prod.businessId === businessId && normCode(prod.sku) === sku)) {
              continue;
            }

            const catKey = asStr(p.categoryName).trim().toLowerCase();
            const categoryId = categoryNameToId.get(catKey) || fallbackCatId;

            const rawCost = Number(p.purchaseCostTzs ?? 0);
            const rawPrice = Number(p.sellingPriceTzs ?? 0);
            const price = Number.isFinite(rawPrice) && rawPrice >= 0 ? rawPrice : 0;
            const cost = Number.isFinite(rawCost) && rawCost >= 0 ? rawCost : 0;
            const rawWholesale = Number(p.wholesalePriceTzs ?? price);
            const wholesale = Number.isFinite(rawWholesale) && rawWholesale >= 0 ? rawWholesale : price;
            const rawMinStock = Number(p.minStockLevel ?? 5);
            const minStock = Number.isFinite(rawMinStock) && rawMinStock >= 0 ? rawMinStock : 5;
            const rawOpenQty = Number(p.openingQty ?? 20);
            const openQty = Number.isFinite(rawOpenQty) && rawOpenQty >= 0 ? rawOpenQty : 0;

            const rawMinWholesale = Number(p.minWholesaleQty ?? 0);
            const minWholesaleQty =
              Number.isFinite(rawMinWholesale) && rawMinWholesale > 0
                ? Math.round(rawMinWholesale)
                : undefined;
            const variants = Array.isArray(p.variants)
              ? sanitizeProductVariants(
                  p.variants,
                  Math.max(0, Math.round(cost)),
                  Math.max(0, Math.round(price)),
                  Math.max(0, Math.round(wholesale))
                )
              : [];

            const productId = `prod-${crypto.randomUUID()}`;
            const newProd: Product = {
              id: productId,
              businessId,
              categoryId,
              subcategory: '',
              name: pName,
              sku,
              barcode: sku,
              imageUrl: '',
              purchaseCostTzs: Math.max(0, Math.round(cost)),
              sellingPriceTzs: Math.max(0, Math.round(price)),
              wholesalePriceTzs: Math.max(0, Math.round(wholesale)),
              ...(minWholesaleQty ? { minWholesaleQty } : {}),
              unitOfMeasure: asStr(p.unitOfMeasure).trim() || 'Unit',
              variants,
              modifiers: [],
              taxable: biz.defaultTaxRatePct > 0,
              taxRatePct: biz.defaultTaxRatePct,
              trackStock: true,
              minStockLevel: Math.max(0, Math.round(minStock)),
              preferredSupplierId: null,
              archived: false,
              createdAt: now,
              updatedAt: now,
            };
            freshState.products.push(newProd);

            if (targetBranchIds.length > 0 && openQty > 0) {
              const openingVariantId = variants[0]?.id || null;
              for (const tBranchId of targetBranchIds) {
                adjustBranchStock(freshState, {
                  businessId,
                  branchId: tBranchId,
                  productId,
                  variantId: openingVariantId,
                  productName: pName,
                  sku,
                  delta: openQty,
                  unitCostTzs: Math.max(0, Math.round(cost)),
                  type: 'OPENING_STOCK',
                  referenceId: productId,
                  referenceCode: sku,
                  reason: 'AI Google Search Auto-Catalog opening stock',
                  user,
                  allowNegativeStock: biz.allowNegativeStock,
                });
              }
            }
            addedProducts += 1;
          }
        }

        appendBizAudit(freshState, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId,
          branchId: branchId || 'ALL',
          deviceId: user.deviceId,
          action: 'PRODUCT_CSV_IMPORTED',
          summary: `AI Auto-Catalog (${catalogMode}) added ${addedCategories} categories and ${addedProducts} products for ${biz.name}`,
          severity: 'INFO',
        });

        saveBusinessState(freshState);
        return { addedCategories, addedProducts };
      });

      res.json({ ok: true, businessId, businessName: biz.name, ...resultStats });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 502).json({ error: e.message || 'AI Auto-Catalog generation failed.' });
    }
  });

  // 7. Inventory Adjustment (mandatory reason)
  app.post('/api/business/inventory/adjust', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canAdjustStock')) {
      res.status(403).json({ error: 'Permission denied: cannot adjust stock.' });
      return;
    }
    const body = req.body as {
      businessId?: string;
      branchId?: string;
      productId?: string;
      variantId?: string | null;
      delta?: number;
      reason?: string;
    };
    const reason = asStr(body.reason).trim();
    if (reason.length < 5) {
      res.status(400).json({ error: 'A stock adjustment explanation (at least 5 characters) is required.' });
      return;
    }
    const delta = Number(body.delta);
    if (!Number.isFinite(delta) || delta === 0) {
      res.status(400).json({ error: 'Adjustment quantity delta must be non-zero.' });
      return;
    }

    try {
      const outcome = withDbTransaction(() => {
        const state = getBusinessState();
        const prod = state.products.find((p) => p.id === body.productId);
        if (!prod) throw { status: 404, message: 'Product not found.' };
        const biz = state.businesses.find((b) => b.id === prod.businessId);
        if (!biz) throw { status: 404, message: 'Business not found.' };
        const branchId = asStr(body.branchId) || user.branchId || '';
        if (!canAccessBranch(user, state, biz.id, branchId)) {
          logBizDenied(state, user, biz.id, branchId, `Cross-branch stock adjust on ${prod.sku}`);
          saveBusinessState(state);
          return { ok: false as const, status: 403, error: 'Access denied for selected branch.' };
        }
        const variant = body.variantId
          ? prod.variants.find((v) => v.id === body.variantId)
          : undefined;
        const adj = adjustBranchStock(state, {
          businessId: biz.id,
          branchId,
          productId: prod.id,
          variantId: variant ? variant.id : null,
          productName: variant ? `${prod.name} · ${variant.name}` : prod.name,
          sku: variant ? variant.sku : prod.sku,
          delta,
          unitCostTzs: variant ? variant.costTzs : prod.purchaseCostTzs,
          type: 'ADJUSTMENT',
          referenceId: makeId('adj-ref'),
          referenceCode: `ADJ-${Date.now().toString().slice(-5)}`,
          reason,
          user,
          allowNegativeStock: biz.allowNegativeStock,
        });
        if (!adj.ok) {
          throw { status: 400, message: adj.error };
        }

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: biz.id,
          branchId,
          deviceId: user.deviceId,
          action: 'STOCK_ADJUSTED',
          summary: `Adjusted ${prod.sku} by ${delta > 0 ? `+${delta}` : delta} (Balance: ${adj.balanceAfter}) · ${reason}`,
          severity: delta < 0 ? 'WARNING' : 'INFO',
        });

        saveBusinessState(state);
        return { ok: true as const, adj };
      });
      if (!outcome.ok) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }
      res.status(201).json(outcome.adj);
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Stock adjustment failed.' });
    }
  });

  // 8. Physical Stock Counts (Full & Partial)
  app.post('/api/business/stock-counts', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canAdjustStock')) {
      res.status(403).json({ error: 'Permission denied: cannot submit stock counts.' });
      return;
    }
    const body = req.body as {
      businessId?: string;
      branchId?: string;
      scope?: 'FULL' | 'PARTIAL';
      notes?: string;
      items?: Array<{
        productId: string;
        variantId?: string | null;
        countedQty: number;
        note?: string;
      }>;
    };
    const items = Array.isArray(body.items) ? body.items : [];
    if (items.length === 0) {
      res.status(400).json({ error: 'Stock count requires at least one counted product line.' });
      return;
    }

    try {
      const countRecord = withDbTransaction(() => {
        const state = getBusinessState();
        const businessId = user.role === 'OWNER' ? body.businessId || '' : user.businessId || '';
        const branchId = body.branchId || user.branchId || '';
        if (!canAccessBranch(user, state, businessId, branchId)) {
          throw { status: 403, message: 'Access denied for branch stock count.' };
        }
        const biz = state.businesses.find((b) => b.id === businessId)!;
        const now = new Date().toISOString();
        const countNumber = `CNT-${String(state.stockCounts.length + 101)}`;
        const countItems: StockCount['items'] = [];

        for (const row of items) {
          const prod = state.products.find(
            (p) => p.id === row.productId && p.businessId === businessId
          );
          if (!prod) throw { status: 404, message: 'Product not found in business.' };
          const variantId = row.variantId || null;
          const variant = variantId ? prod.variants.find((v) => v.id === variantId) : undefined;
          const inv = getStockRecord(state, branchId, prod.id, variantId);
          const expectedQty = inv ? inv.quantityOnHand : 0;
          const countedQty = Math.max(0, Number(row.countedQty));
          if (!Number.isFinite(countedQty)) throw { status: 400, message: 'Invalid counted quantity.' };
          const varianceQty = Number((countedQty - expectedQty).toFixed(4));
          const label = variant ? `${prod.name} · ${variant.name}` : prod.name;
          const sku = variant ? variant.sku : prod.sku;
          const unitCostTzs = variant ? variant.costTzs : prod.purchaseCostTzs;

          if (varianceQty !== 0) {
            adjustBranchStock(state, {
              businessId,
              branchId,
              productId: prod.id,
              variantId,
              productName: label,
              sku,
              delta: varianceQty,
              unitCostTzs,
              type: 'STOCK_COUNT_VARIANCE',
              referenceId: countNumber,
              referenceCode: countNumber,
              reason: row.note || `Physical stock count (${body.scope || 'PARTIAL'})`,
              user,
              allowNegativeStock: true,
            });
          }

          countItems.push({
            productId: prod.id,
            variantId,
            productName: label,
            sku,
            expectedQty,
            countedQty,
            varianceQty,
            unitCostTzs,
            note: row.note,
          });
        }

        const record: StockCount = {
          id: makeId('cnt'),
          countNumber,
          businessId,
          branchId,
          scope: body.scope === 'FULL' ? 'FULL' : 'PARTIAL',
          status: 'CONFIRMED',
          items: countItems,
          notes: (body.notes || '').trim(),
          performedByUserId: user.id,
          performedByName: user.name,
          confirmedByName: user.name,
          createdAt: now,
          confirmedAt: now,
        };
        state.stockCounts.unshift(record);

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId,
          branchId,
          deviceId: user.deviceId,
          action: 'STOCK_COUNT_CONFIRMED',
          summary: `Confirmed ${record.scope} stock count ${countNumber} (${countItems.length} item(s))`,
          severity: countItems.some((i) => i.varianceQty !== 0) ? 'WARNING' : 'INFO',
        });

        saveBusinessState(state);
        return record;
      });
      res.status(201).json({ stockCount: countRecord });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Stock count failed.' });
    }
  });

  // 9. Same-Business Stock Transfers (strictly prevents cross-business mixing!)
  app.post('/api/business/transfers', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canApproveTransfers')) {
      res.status(403).json({ error: 'Permission denied: cannot initiate stock transfers.' });
      return;
    }
    const body = req.body as {
      businessId?: string;
      fromBranchId?: string;
      toBranchId?: string;
      notes?: string;
      dispatchImmediately?: boolean;
      items?: Array<{ productId: string; variantId?: string | null; quantity: number }>;
    };

    try {
      const outcome = withDbTransaction(() => {
        const state = getBusinessState();
        const fromBr = state.branches.find((b) => b.id === body.fromBranchId);
        const toBr = state.branches.find((b) => b.id === body.toBranchId);
        if (!fromBr || !toBr) throw { status: 404, message: 'Source or destination store not found.' };

        // CRITICAL BUSINESS ISOLATION RULE
        if (fromBr.businessId !== toBr.businessId) {
          logBizDenied(
            state,
            user,
            fromBr.businessId,
            fromBr.id,
            `Cross-business stock transfer blocked (${fromBr.name} -> ${toBr.name})`
          );
          saveBusinessState(state);
          return {
            ok: false as const,
            status: 403,
            error:
              'Stock transfers are strictly restricted to stores within the SAME business.',
          };
        }
        if (fromBr.id === toBr.id) {
          throw { status: 400, message: 'Source and destination stores must be different.' };
        }
        if (!canAccessBranch(user, state, fromBr.businessId, fromBr.id)) {
          throw { status: 403, message: 'No access to source store for transfer.' };
        }

        const biz = state.businesses.find((b) => b.id === fromBr.businessId)!;
        const rawItems = Array.isArray(body.items) ? body.items : [];
        if (rawItems.length === 0) throw { status: 400, message: 'Transfer must include at least one item.' };

        const now = new Date().toISOString();
        const trfNum = `TRF-${biz.code.replace('BIZ-', '')}-${String(state.stockTransfers.length + 101)}`;
        const trfItems: StockTransfer['items'] = [];

        for (const ri of rawItems) {
          const prod = state.products.find(
            (p) => p.id === ri.productId && p.businessId === biz.id
          );
          if (!prod) throw { status: 403, message: 'Product does not belong to this business.' };
          const qty = Number(ri.quantity);
          if (!Number.isFinite(qty) || qty <= 0) throw { status: 400, message: 'Invalid transfer quantity.' };
          const variant = ri.variantId ? prod.variants.find((v) => v.id === ri.variantId) : undefined;
          const label = variant ? `${prod.name} · ${variant.name}` : prod.name;
          const sku = variant ? variant.sku : prod.sku;
          const unitCostTzs = variant ? variant.costTzs : prod.purchaseCostTzs;

          trfItems.push({
            productId: prod.id,
            variantId: variant ? variant.id : null,
            productName: label,
            sku,
            quantity: qty,
            unitCostTzs,
          });
        }

        const status: StockTransfer['status'] = body.dispatchImmediately ? 'IN_TRANSIT' : 'PENDING';
        if (status === 'IN_TRANSIT') {
          for (const item of trfItems) {
            const adj = adjustBranchStock(state, {
              businessId: biz.id,
              branchId: fromBr.id,
              productId: item.productId,
              variantId: item.variantId,
              productName: item.productName,
              sku: item.sku,
              delta: -item.quantity,
              unitCostTzs: item.unitCostTzs,
              type: 'TRANSFER_OUT',
              referenceId: trfNum,
              referenceCode: trfNum,
              reason: `Dispatched transfer to ${toBr.name}`,
              user,
              allowNegativeStock: biz.allowNegativeStock,
            });
            if (!adj.ok) throw { status: 400, message: adj.error };
          }
        }

        const trf: StockTransfer = {
          id: makeId('trf'),
          transferNumber: trfNum,
          businessId: biz.id,
          fromBranchId: fromBr.id,
          toBranchId: toBr.id,
          status,
          items: trfItems,
          notes: asStr(body.notes).trim(),
          createdByUserId: user.id,
          createdByName: user.name,
          dispatchedByName: status === 'IN_TRANSIT' ? user.name : undefined,
          createdAt: now,
          dispatchedAt: status === 'IN_TRANSIT' ? now : undefined,
        };
        state.stockTransfers.unshift(trf);

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: biz.id,
          branchId: fromBr.id,
          deviceId: user.deviceId,
          action: status === 'IN_TRANSIT' ? 'STOCK_TRANSFER_DISPATCHED' : 'STOCK_TRANSFER_CREATED',
          summary: `${status === 'IN_TRANSIT' ? 'Dispatched' : 'Created'} transfer ${trfNum}: ${fromBr.name} → ${toBr.name}`,
          severity: 'INFO',
        });

        saveBusinessState(state);
        return { ok: true as const, trf };
      });
      if (!outcome.ok) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }
      res.status(201).json({ transfer: outcome.trf });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Transfer creation failed.' });
    }
  });

  app.post('/api/business/transfers/:id/status', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canApproveTransfers')) {
      res.status(403).json({ error: 'Permission denied: cannot transition stock transfers.' });
      return;
    }
    const nextStatus = (req.body as { status?: StockTransfer['status'] }).status;

    try {
      const transfer = withDbTransaction(() => {
        const state = getBusinessState();
        const trf = state.stockTransfers.find((t) => t.id === req.params.id);
        if (!trf) throw { status: 404, message: 'Transfer not found.' };
        if (!canAccessBusiness(user, trf.businessId)) {
          throw { status: 403, message: 'Cross-business transfer action denied.' };
        }
        const biz = state.businesses.find((b) => b.id === trf.businessId)!;
        const fromBr = state.branches.find((b) => b.id === trf.fromBranchId)!;
        const toBr = state.branches.find((b) => b.id === trf.toBranchId)!;
        const now = new Date().toISOString();

        if (trf.status === 'PENDING' && nextStatus === 'IN_TRANSIT') {
          if (!canAccessBranch(user, state, biz.id, trf.fromBranchId)) {
            throw { status: 403, message: 'No access to dispatch from source store.' };
          }
          for (const item of trf.items) {
            const adj = adjustBranchStock(state, {
              businessId: biz.id,
              branchId: trf.fromBranchId,
              productId: item.productId,
              variantId: item.variantId,
              productName: item.productName,
              sku: item.sku,
              delta: -item.quantity,
              unitCostTzs: item.unitCostTzs,
              type: 'TRANSFER_OUT',
              referenceId: trf.id,
              referenceCode: trf.transferNumber,
              reason: `Dispatched transfer to ${toBr.name}`,
              user,
              allowNegativeStock: biz.allowNegativeStock,
            });
            if (!adj.ok) throw { status: 400, message: adj.error };
          }
          trf.status = 'IN_TRANSIT';
          trf.dispatchedByName = user.name;
          trf.dispatchedAt = now;
          appendBizAudit(state, {
            userId: user.id,
            userName: user.name,
            userRole: user.role,
            businessId: biz.id,
            branchId: fromBr.id,
            deviceId: user.deviceId,
            action: 'STOCK_TRANSFER_DISPATCHED',
            summary: `Dispatched ${trf.transferNumber} from ${fromBr.name} to ${toBr.name}`,
            severity: 'INFO',
          });
        } else if (trf.status === 'IN_TRANSIT' && nextStatus === 'RECEIVED') {
          if (!canAccessBranch(user, state, biz.id, trf.toBranchId)) {
            throw { status: 403, message: 'Destination store confirmation requires destination branch access.' };
          }
          for (const item of trf.items) {
            adjustBranchStock(state, {
              businessId: biz.id,
              branchId: trf.toBranchId,
              productId: item.productId,
              variantId: item.variantId,
              productName: item.productName,
              sku: item.sku,
              delta: item.quantity,
              unitCostTzs: item.unitCostTzs,
              type: 'TRANSFER_IN',
              referenceId: trf.id,
              referenceCode: trf.transferNumber,
              reason: `Confirmed receipt from ${fromBr.name}`,
              user,
              allowNegativeStock: true,
            });
          }
          trf.status = 'RECEIVED';
          trf.receivedByName = user.name;
          trf.receivedAt = now;
          appendBizAudit(state, {
            userId: user.id,
            userName: user.name,
            userRole: user.role,
            businessId: biz.id,
            branchId: toBr.id,
            deviceId: user.deviceId,
            action: 'STOCK_TRANSFER_RECEIVED',
            summary: `Confirmed receipt of ${trf.transferNumber} at ${toBr.name}`,
            severity: 'INFO',
          });
        } else if (trf.status === 'PENDING' && nextStatus === 'CANCELLED') {
          trf.status = 'CANCELLED';
        } else {
          throw {
            status: 400,
            message: `Invalid transfer transition from ${trf.status} to ${String(nextStatus)}.`,
          };
        }

        saveBusinessState(state);
        return trf;
      });
      res.json({ transfer });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Transfer update failed.' });
    }
  });

  // 10. Suppliers, Purchase Orders, Receiving & Supplier Payments
  app.post('/api/business/suppliers', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManagePurchases')) {
      res.status(403).json({ error: 'Permission denied: cannot manage suppliers.' });
      return;
    }
    const body = req.body as Partial<Supplier>;
    const businessId = user.role === 'OWNER' ? body.businessId || '' : user.businessId || '';
    if (!canAccessBusiness(user, businessId)) {
      res.status(403).json({ error: 'Cross-business supplier creation denied.' });
      return;
    }
    const name = (body.name || '').trim();
    if (!name) {
      res.status(400).json({ error: 'Supplier name is required.' });
      return;
    }

    const supplier = withDbTransaction(() => {
      const state = getBusinessState();
      const created: Supplier = {
        id: makeId('sup'),
        businessId,
        name,
        contactPerson: (body.contactPerson || '').trim(),
        phone: (body.phone || '').trim(),
        email: (body.email || '').trim(),
        address: (body.address || '').trim(),
        notes: (body.notes || '').trim(),
        balanceOwedTzs: 0,
        active: true,
        createdAt: new Date().toISOString(),
      };
      state.suppliers.push(created);
      saveBusinessState(state);
      return created;
    });
    res.status(201).json({ supplier });
  });

  app.post('/api/business/purchase-orders', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManagePurchases')) {
      res.status(403).json({ error: 'Permission denied: cannot create purchase orders.' });
      return;
    }
    const body = req.body as {
      businessId?: string;
      branchId?: string;
      supplierId?: string;
      supplierInvoiceRef?: string;
      notes?: string;
      items?: Array<{
        productId: string;
        variantId?: string | null;
        orderedQty: number;
        unitCostTzs: number;
      }>;
    };

    try {
      const po = withDbTransaction(() => {
        const state = getBusinessState();
        const businessId = user.role === 'OWNER' ? body.businessId || '' : user.businessId || '';
        const branchId = body.branchId || user.branchId || '';
        if (!canAccessBranch(user, state, businessId, branchId)) {
          throw { status: 403, message: 'Access denied for branch purchase order.' };
        }
        const supplier = state.suppliers.find(
          (s) => s.id === body.supplierId && s.businessId === businessId
        );
        if (!supplier) throw { status: 404, message: 'Supplier not found in this business.' };
        const rawItems = Array.isArray(body.items) ? body.items : [];
        if (rawItems.length === 0) throw { status: 400, message: 'Purchase order requires at least one item.' };

        const poItems: PurchaseOrder['items'] = [];
        let totalCostTzs = 0;

        for (const row of rawItems) {
          const prod = state.products.find(
            (p) => p.id === row.productId && p.businessId === businessId
          );
          if (!prod) throw { status: 403, message: 'Product does not belong to this business.' };
          const orderedQty = Math.round(Number(row.orderedQty));
          const unitCostTzs = Math.round(Number(row.unitCostTzs));
          if (!Number.isFinite(orderedQty) || orderedQty <= 0 || !Number.isFinite(unitCostTzs) || unitCostTzs < 0) {
            throw { status: 400, message: `Invalid quantity or cost for ${prod.name}.` };
          }
          const variant = row.variantId ? prod.variants.find((v) => v.id === row.variantId) : undefined;
          poItems.push({
            id: makeId('poi'),
            productId: prod.id,
            variantId: variant ? variant.id : null,
            productName: variant ? `${prod.name} · ${variant.name}` : prod.name,
            sku: variant ? variant.sku : prod.sku,
            orderedQty,
            receivedQty: 0,
            unitCostTzs,
          });
          totalCostTzs += orderedQty * unitCostTzs;
        }

        const poNum = `PO-${String(state.purchaseOrders.length + 101).padStart(5, '0')}`;
        const created: PurchaseOrder = {
          id: makeId('po'),
          poNumber: poNum,
          businessId,
          branchId,
          supplierId: supplier.id,
          supplierName: supplier.name,
          status: 'ORDERED',
          supplierInvoiceRef: (body.supplierInvoiceRef || '').trim(),
          items: poItems,
          totalCostTzs,
          receivedValueTzs: 0,
          paidTzs: 0,
          notes: (body.notes || '').trim(),
          createdByName: user.name,
          createdAt: new Date().toISOString(),
        };
        state.purchaseOrders.unshift(created);

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId,
          branchId,
          deviceId: user.deviceId,
          action: 'PO_CREATED',
          summary: `Created PO ${poNum} with ${supplier.name} (${formatTzs(totalCostTzs)}) — stock unchanged until received`,
          severity: 'INFO',
        });

        saveBusinessState(state);
        return created;
      });
      res.status(201).json({ purchaseOrder: po });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Purchase order creation failed.' });
    }
  });

  app.post('/api/business/purchase-orders/:id/receive', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManagePurchases')) {
      res.status(403).json({ error: 'Permission denied: cannot receive purchase orders.' });
      return;
    }
    const body = req.body as {
      supplierInvoiceRef?: string;
      items?: Array<{ poItemId: string; receiveQty: number; unitCostTzs?: number }>;
    };

    try {
      const po = withDbTransaction(() => {
        const state = getBusinessState();
        const found = state.purchaseOrders.find((p) => p.id === req.params.id);
        if (!found) throw { status: 404, message: 'Purchase order not found.' };
        if (!canAccessBranch(user, state, found.businessId, found.branchId)) {
          throw { status: 403, message: 'Access denied to receive this purchase order.' };
        }
        if (found.status === 'RECEIVED' || found.status === 'CANCELLED') {
          throw { status: 400, message: `Purchase order is already ${found.status}.` };
        }

        const receiveList = Array.isArray(body.items) ? body.items : [];
        if (receiveList.length === 0) throw { status: 400, message: 'Provide quantities to receive.' };

        let batchValue = 0;
        let receivedAny = false;
        const now = new Date().toISOString();

        for (const r of receiveList) {
          const line = found.items.find((li) => li.id === r.poItemId);
          if (!line) continue;
          const remaining = line.orderedQty - line.receivedQty;
          const qty = Math.round(Number(r.receiveQty));
          if (!Number.isFinite(qty) || qty <= 0) continue;
          if (qty > remaining) {
            throw {
              status: 400,
              message: `Cannot receive ${qty} of ${line.productName}; only ${remaining} remaining on PO.`,
            };
          }
          if (r.unitCostTzs !== undefined) {
            const uc = Number(r.unitCostTzs);
            if (!Number.isFinite(uc) || uc < 0) {
              throw { status: 400, message: `Invalid unit cost for ${line.productName}.` };
            }
            line.unitCostTzs = Math.round(uc);
          }
          line.receivedQty += qty;
          batchValue += qty * line.unitCostTzs;
          receivedAny = true;

          adjustBranchStock(state, {
            businessId: found.businessId,
            branchId: found.branchId,
            productId: line.productId,
            variantId: line.variantId,
            productName: line.productName,
            sku: line.sku,
            delta: qty,
            unitCostTzs: line.unitCostTzs,
            type: 'PO_RECEIPT',
            referenceId: found.id,
            referenceCode: found.poNumber,
            reason: `Confirmed PO receipt (${body.supplierInvoiceRef || found.supplierInvoiceRef || found.poNumber})`,
            user,
            allowNegativeStock: true,
          });
        }

        if (!receivedAny) throw { status: 400, message: 'No positive quantities were received.' };

        if (body.supplierInvoiceRef) {
          found.supplierInvoiceRef = body.supplierInvoiceRef.trim();
        }
        found.receivedValueTzs += batchValue;
        found.totalCostTzs = found.items.reduce(
          (acc, it) => acc + it.orderedQty * it.unitCostTzs,
          0
        );
        found.receivedByName = user.name;
        found.receivedAt = now;
        const allDone = found.items.every((it) => it.receivedQty >= it.orderedQty);
        found.status = allDone ? 'RECEIVED' : 'PARTIAL';

        const supplier = state.suppliers.find((s) => s.id === found.supplierId);
        if (supplier) {
          supplier.balanceOwedTzs += batchValue;
        }

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: found.businessId,
          branchId: found.branchId,
          deviceId: user.deviceId,
          action: 'PO_RECEIVED',
          summary: `Received ${found.status} stock for ${found.poNumber} (${formatTzs(batchValue)})`,
          severity: 'INFO',
        });

        saveBusinessState(state);
        return found;
      });
      res.json({ purchaseOrder: po });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'PO receiving failed.' });
    }
  });

  app.post('/api/business/supplier-payments', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManagePurchases')) {
      res.status(403).json({ error: 'Permission denied: cannot record supplier payments.' });
      return;
    }
    const body = req.body as {
      businessId?: string;
      branchId?: string;
      supplierId?: string;
      purchaseOrderId?: string;
      amountTzs?: number;
      method?: 'CASH' | 'BANK' | 'MOBILE_MONEY';
      reference?: string;
      notes?: string;
    };
    const amountTzs = Math.round(Number(body.amountTzs));
    if (!Number.isFinite(amountTzs) || amountTzs <= 0) {
      res.status(400).json({ error: 'Supplier payment amount must exceed TZS 0.' });
      return;
    }

    const payMethod = body.method || 'BANK';
    if (payMethod !== 'CASH' && payMethod !== 'BANK' && payMethod !== 'MOBILE_MONEY') {
      res.status(400).json({ error: 'Invalid supplier payment method.' });
      return;
    }

    try {
      const payment = withDbTransaction(() => {
        const state = getBusinessState();
        const supplier = state.suppliers.find((s) => s.id === body.supplierId);
        if (!supplier) throw { status: 404, message: 'Supplier not found.' };
        if (!canAccessBusiness(user, supplier.businessId)) {
          throw { status: 403, message: 'Cross-business supplier payment denied.' };
        }
        const branchId =
          asStr(body.branchId) ||
          user.branchId ||
          state.branches.find((b) => b.businessId === supplier.businessId)?.id ||
          '';
        if (!canAccessBranch(user, state, supplier.businessId, branchId)) {
          throw { status: 403, message: 'Access denied for selected branch supplier payment.' };
        }
        const pay: SupplierPayment = {
          id: makeId('spay'),
          businessId: supplier.businessId,
          branchId,
          supplierId: supplier.id,
          supplierName: supplier.name,
          purchaseOrderId: body.purchaseOrderId,
          amountTzs,
          method: payMethod,
          reference: (asStr(body.reference) || `SPAY-${Date.now().toString().slice(-5)}`).trim(),
          notes: asStr(body.notes).trim(),
          recordedByName: user.name,
          createdAt: new Date().toISOString(),
        };
        state.supplierPayments.unshift(pay);
        supplier.balanceOwedTzs = Math.max(0, supplier.balanceOwedTzs - amountTzs);
        if (body.purchaseOrderId) {
          const po = state.purchaseOrders.find(
            (p) => p.id === body.purchaseOrderId && p.businessId === supplier.businessId
          );
          if (po) po.paidTzs += amountTzs;
        }

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: supplier.businessId,
          branchId,
          deviceId: user.deviceId,
          action: 'SUPPLIER_PAYMENT_RECORDED',
          summary: `Recorded ${pay.method} payment of ${formatTzs(amountTzs)} to ${supplier.name}`,
          severity: 'INFO',
        });

        saveBusinessState(state);
        return pay;
      });
      res.status(201).json({ payment });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Supplier payment failed.' });
    }
  });

  // 11. Customers & Credit Repayment
  app.post('/api/business/customers', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageCustomers')) {
      res.status(403).json({ error: 'Permission denied: cannot manage customers.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Partial<Customer>;
    const businessId = user.role === 'OWNER' ? asStr(body.businessId) : user.businessId || '';
    if (!canAccessBusiness(user, businessId)) {
      res.status(403).json({ error: 'Cross-business customer access denied.' });
      return;
    }
    const name = asStr(body.name).trim();
    if (!name) {
      res.status(400).json({ error: 'Customer name is required.' });
      return;
    }
    const rawLimit = Number(body.creditLimitTzs ?? 0);
    const rawDisc = Number(body.discountPct ?? 0);
    if (!Number.isFinite(rawLimit) || rawLimit < 0 || !Number.isFinite(rawDisc) || rawDisc < 0 || rawDisc > 50) {
      res.status(400).json({ error: 'Credit limit (>= 0) and discount (0%–50%) must be valid numbers.' });
      return;
    }
    const canAuthorizeCredit =
      user.role === 'OWNER' || user.role === 'BUSINESS_MANAGER' || user.role === 'MANAGER';

    let creditDueDate: string | null = null;
    try {
      creditDueDate = normalizeOptionalIsoDate(body.creditDueDate);
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Invalid credit due date.' });
      return;
    }

    const customer = withDbTransaction(() => {
      const state = getBusinessState();
      const created: Customer = {
        id: makeId('cust'),
        businessId,
        name,
        phone: asStr(body.phone).trim(),
        email: asStr(body.email).trim(),
        notes: asStr(body.notes).trim(),
        loyaltyPoints: 0,
        totalSpentTzs: 0,
        visitCount: 0,
        allowCreditSales: canAuthorizeCredit ? Boolean(body.allowCreditSales) : false,
        creditLimitTzs: canAuthorizeCredit ? Math.round(rawLimit) : 0,
        creditBalanceTzs: 0,
        creditDueDate: canAuthorizeCredit && body.allowCreditSales ? creditDueDate : null,
        lastCreditReminderAt: null,
        discountPct: rawDisc,
        createdAt: new Date().toISOString(),
      };
      state.customers.push(created);

      appendBizAudit(state, {
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        businessId,
        branchId: user.branchId || 'ALL',
        deviceId: user.deviceId,
        action: 'CUSTOMER_CREATED',
        summary: `Registered customer ${created.name}${created.allowCreditSales ? ' (Credit Authorized)' : ''}`,
        severity: 'INFO',
      });

      saveBusinessState(state);
      return created;
    });
    res.status(201).json({ customer });
  });

  app.patch('/api/business/customers/:id', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageCustomers')) {
      res.status(403).json({ error: 'Permission denied: cannot edit customers.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Partial<Customer>;
    const canAuthorizeCredit =
      user.role === 'OWNER' || user.role === 'BUSINESS_MANAGER' || user.role === 'MANAGER';
    try {
      const customer = withDbTransaction(() => {
        const state = getBusinessState();
        const found = state.customers.find((c) => c.id === req.params.id);
        if (!found) throw { status: 404, message: 'Customer not found.' };
        if (!canAccessBusiness(user, found.businessId)) {
          throw { status: 403, message: 'Cross-business customer access denied.' };
        }
        if (typeof body.name === 'string' && body.name.trim()) found.name = body.name.trim();
        if (typeof body.phone === 'string') found.phone = body.phone.trim();
        if (typeof body.email === 'string') found.email = body.email.trim();
        if (typeof body.notes === 'string') found.notes = body.notes.trim();
        if (body.discountPct !== undefined) {
          const d = Number(body.discountPct);
          if (!Number.isFinite(d) || d < 0 || d > 50) {
            throw { status: 400, message: 'Discount must be 0%–50%.' };
          }
          found.discountPct = d;
        }
        if (body.creditDueDate !== undefined) {
          found.creditDueDate = normalizeOptionalIsoDate(body.creditDueDate);
        }
        if (canAuthorizeCredit) {
          if (typeof body.allowCreditSales === 'boolean') {
            found.allowCreditSales = body.allowCreditSales;
          }
          if (body.creditLimitTzs !== undefined) {
            const lim = Number(body.creditLimitTzs);
            if (!Number.isFinite(lim) || lim < 0) {
              throw { status: 400, message: 'Credit limit must be >= 0.' };
            }
            found.creditLimitTzs = Math.round(lim);
          }
        }
        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: found.businessId,
          branchId: user.branchId || 'ALL',
          deviceId: user.deviceId,
          action: 'CUSTOMER_UPDATED',
          summary: `Updated customer ${found.name}${found.creditDueDate ? ` (Due: ${found.creditDueDate})` : ''}`,
          severity: 'INFO',
        });
        saveBusinessState(state);
        return found;
      });
      res.json({ customer });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Could not update customer.' });
    }
  });

  app.post('/api/business/customers/:id/credit-repay', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageCustomers')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      amountTzs?: number;
      method?: unknown;
      reference?: unknown;
      notes?: unknown;
      branchId?: unknown;
      shiftId?: unknown;
    };
    const amountTzs = Math.round(Number(body.amountTzs));
    if (!Number.isFinite(amountTzs) || amountTzs <= 0) {
      res.status(400).json({ error: 'Repayment amount must be positive.' });
      return;
    }
    const rawMethod = asStr(body.method).trim().toUpperCase();
    const method: CustomerCreditRepayment['method'] =
      rawMethod === 'BANK' || rawMethod === 'MOBILE_MONEY' ? rawMethod : 'CASH';
    const reference = asStr(body.reference).trim();
    const notes = asStr(body.notes).trim();
    const requestedBranchId = asStr(body.branchId).trim();
    const requestedShiftId = asStr(body.shiftId).trim();

    try {
      const { customer, repayment, businessName, linkedShiftId, linkedShiftUpdated } = withDbTransaction(() => {
        const state = getBusinessState();
        const found = state.customers.find((c) => c.id === req.params.id);
        if (!found) throw { status: 404, message: 'Customer not found.' };
        if (!canAccessBusiness(user, found.businessId)) throw { status: 403, message: 'Cross-business access denied.' };
        if (found.creditBalanceTzs <= 0) {
          throw { status: 400, message: 'Mteja huyu hana deni linalodaiwa.' };
        }
        const bizName = state.businesses.find((b) => b.id === found.businessId)?.name || 'AVALON';
        const balanceBeforeTzs = found.creditBalanceTzs;
        const appliedAmountTzs = Math.min(amountTzs, balanceBeforeTzs);
        const balanceAfterTzs = Math.max(0, balanceBeforeTzs - appliedAmountTzs);
        const paidInFull = balanceAfterTzs === 0;
        found.creditBalanceTzs = balanceAfterTzs;
        if (paidInFull) {
          found.creditDueDate = null;
        }
        const nowIso = new Date().toISOString();
        const repaymentRecord: CustomerCreditRepayment = {
          id: `crep-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          businessId: found.businessId,
          customerId: found.id,
          customerName: found.name,
          amountTzs: appliedAmountTzs,
          balanceBeforeTzs,
          balanceAfterTzs,
          method,
          reference,
          notes,
          paidInFull,
          recordedByUserId: user.id,
          recordedByName: user.name,
          createdAt: nowIso,
        };
        state.creditRepayments = [repaymentRecord, ...(state.creditRepayments || [])].slice(0, 500);

        let updatedShiftId: string | null = null;
        if (method === 'CASH') {
          const openBizShifts = state.shifts.filter(
            (s) => s.businessId === found.businessId && s.status === 'OPEN'
          );
          let targetShift = requestedShiftId
            ? openBizShifts.find((s) => s.id === requestedShiftId)
            : undefined;
          if (!targetShift && requestedBranchId && requestedBranchId !== 'ALL') {
            targetShift =
              openBizShifts.find(
                (s) => s.branchId === requestedBranchId && s.openedByUserId === user.id
              ) || openBizShifts.find((s) => s.branchId === requestedBranchId);
          }
          if (!targetShift && user.branchId && user.branchId !== 'ALL') {
            targetShift =
              openBizShifts.find(
                (s) => s.branchId === user.branchId && s.openedByUserId === user.id
              ) || openBizShifts.find((s) => s.branchId === user.branchId);
          }
          if (!targetShift) {
            targetShift =
              openBizShifts.find((s) => s.openedByUserId === user.id) ||
              (openBizShifts.length === 1 ? openBizShifts[0] : undefined);
          }

          if (targetShift) {
            targetShift.movements.unshift({
              id: makeId('smv'),
              type: 'CASH_IN',
              amountTzs: appliedAmountTzs,
              reason: `Malipo ya Deni: ${found.name}${paidInFull ? ' (Kamili)' : ''}`,
              recordedByName: user.name,
              createdAt: nowIso,
            });
            targetShift.cashInTotalTzs += appliedAmountTzs;
            targetShift.expectedCashTzs =
              targetShift.openingCashTzs +
              targetShift.cashInTotalTzs -
              targetShift.cashOutTotalTzs +
              targetShift.cashSalesTzs -
              targetShift.cashRefundsTzs;
            updatedShiftId = targetShift.id;
          }
        }

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: found.businessId,
          branchId: user.branchId || 'ALL',
          deviceId: user.deviceId,
          action: 'CUSTOMER_CREDIT_REPAID',
          summary: `Credit repayment ${formatTzs(appliedAmountTzs)} (${method}${reference ? ` · ${reference}` : ''}) by ${found.name} — ${paidInFull ? 'PAID IN FULL' : `Remaining: ${formatTzs(balanceAfterTzs)}`}${updatedShiftId ? ' · Synced to POS cash drawer' : ''}`,
          severity: 'INFO',
        });
        saveBusinessState(state);
        return {
          customer: found,
          repayment: repaymentRecord,
          businessName: bizName,
          linkedShiftId: updatedShiftId,
          linkedShiftUpdated: Boolean(updatedShiftId),
        };
      });

      const settings = getMessagingSettingsRow();
      if (settings.autoSendPosReceiptEnabled && customer.phone && customer.phone.replace(/\D+/g, '').length >= 9) {
        const channels: Array<'WHATSAPP' | 'SMS'> =
          settings.autoReceiptChannel === 'BOTH'
            ? ['WHATSAPP', 'SMS']
            : settings.autoReceiptChannel === 'SMS'
            ? ['SMS']
            : ['WHATSAPP'];
        const statusTail = repayment.paidInFull
          ? 'Deni lote LIMEKAMILIKA (Salio: TZS 0).'
          : `Salio lililobaki: ${formatTzs(customer.creditBalanceTzs)}.`;
        const msgText = `Asante ${customer.name}! Malipo yako ya mkopo wa ${formatTzs(repayment.amountTzs)} katika ${businessName} yamepokelewa. ${statusTail}`;
        void (async () => {
          for (const ch of channels) {
            const queued = enqueueOutboxMessage({
              channel: ch,
              recipient: customer.phone,
              subject: `Risiti ya Malipo ya Deni · ${businessName}`,
              body: msgText,
              relatedEntityType: 'CUSTOMER_CREDIT_REPAY',
              relatedEntityId: customer.id,
              messageKind: 'RECEIPT',
              branchId: user.branchId || null,
              createdByUserId: user.id,
              createdByName: user.name,
            });
            await dispatchOutboxItem(queued);
          }
        })().catch(() => {});
      }

      res.json({
        customer,
        repayment,
        paidInFull: repayment.paidInFull,
        linkedShiftId,
        linkedShiftUpdated,
      });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Credit repayment failed.' });
    }
  });

  app.post('/api/business/customers/:id/credit-reminder', requireAuth, async (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageCustomers')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      channel?: unknown;
      customMessage?: unknown;
    };
    const chRaw = asStr(body.channel).trim().toUpperCase();
    const channel: 'WHATSAPP' | 'SMS' = chRaw === 'SMS' ? 'SMS' : 'WHATSAPP';
    try {
      const { customer, businessName } = withDbTransaction(() => {
        const state = getBusinessState();
        const found = state.customers.find((c) => c.id === req.params.id);
        if (!found) throw { status: 404, message: 'Customer not found.' };
        if (!canAccessBusiness(user, found.businessId)) throw { status: 403, message: 'Cross-business access denied.' };
        if (found.creditBalanceTzs <= 0) throw { status: 400, message: 'Mteja huyu hana deni linalodaiwa.' };
        if (!found.phone || found.phone.replace(/\D+/g, '').length < 9) {
          throw { status: 400, message: 'Mteja hana namba sahihi ya simu.' };
        }
        const bizName = state.businesses.find((b) => b.id === found.businessId)?.name || 'AVALON';
        found.lastCreditReminderAt = new Date().toISOString();
        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: found.businessId,
          branchId: user.branchId || 'ALL',
          deviceId: user.deviceId,
          action: 'CUSTOMER_CREDIT_REMINDER_SENT',
          summary: `Sent ${channel} debt reminder to ${found.name} (${formatTzs(found.creditBalanceTzs)})`,
          severity: 'INFO',
        });
        saveBusinessState(state);
        return { customer: found, businessName: bizName };
      });

      const settings = getMessagingSettingsRow();
      const dueNote = customer.creditDueDate ? ` (ahadi: ${customer.creditDueDate})` : '';
      const text =
        asStr(body.customMessage).trim() ||
        `Habari ${customer.name}, huu ni ukumbusho wa kirafiki kutoka ${businessName}: una salio la deni la ${formatTzs(customer.creditBalanceTzs)}${dueNote}. Tafadhali wasiliana nasi kupitia ${settings.businessPhone} kukamilisha malipo. Asante!`;
      const queued = enqueueOutboxMessage({
        channel,
        recipient: customer.phone,
        subject: `Ukumbusho wa Deni · ${businessName}`,
        body: text,
        relatedEntityType: 'CUSTOMER_CREDIT',
        relatedEntityId: customer.id,
        messageKind: 'GENERAL',
        branchId: user.branchId || null,
        createdByUserId: user.id,
        createdByName: user.name,
      });
      const dispatched = await dispatchOutboxItem(queued);
      res.json({ ok: true, customer, message: dispatched });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Could not send credit reminder.' });
    }
  });

  app.post('/api/business/customers/credit-reminders/bulk', requireAuth, async (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER' && user.role !== 'BUSINESS_MANAGER' && user.role !== 'MANAGER') {
      res.status(403).json({ error: 'Only Owner or Manager can send bulk debt reminders.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      businessId?: unknown;
      channel?: unknown;
      overdueOnly?: unknown;
    };
    const businessId = user.role === 'OWNER' ? asStr(body.businessId).trim() : user.businessId || '';
    if (!businessId || !canAccessBusiness(user, businessId)) {
      res.status(403).json({ error: 'Business access denied.' });
      return;
    }
    const chRaw = asStr(body.channel).trim().toUpperCase();
    const channel: 'WHATSAPP' | 'SMS' = chRaw === 'SMS' ? 'SMS' : 'WHATSAPP';
    const overdueOnly = body.overdueOnly !== false;
    const todayEat = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const settings = getMessagingSettingsRow();

    const targets = withDbTransaction(() => {
      const state = getBusinessState();
      const bizName = state.businesses.find((b) => b.id === businessId)?.name || 'AVALON';
      const nowIso = new Date().toISOString();
      const picked: Array<{ customer: Customer; bizName: string }> = [];
      for (const c of state.customers) {
        if (c.businessId !== businessId || c.creditBalanceTzs <= 0) continue;
        if (!c.phone || c.phone.replace(/\D+/g, '').length < 9) continue;
        if (overdueOnly && (!c.creditDueDate || c.creditDueDate > todayEat)) continue;
        if (picked.length >= 25) break;
        c.lastCreditReminderAt = nowIso;
        picked.push({ customer: { ...c }, bizName });
      }
      if (picked.length > 0) {
        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId,
          branchId: user.branchId || 'ALL',
          deviceId: user.deviceId,
          action: 'CUSTOMER_CREDIT_REMINDER_SENT',
          summary: `Sent bulk ${channel} debt reminders to ${picked.length} customer(s)`,
          severity: 'INFO',
        });
        saveBusinessState(state);
      }
      return picked;
    });

    let sentCount = 0;
    for (const item of targets) {
      const dueNote = item.customer.creditDueDate ? ` (ahadi: ${item.customer.creditDueDate})` : '';
      const text = `Habari ${item.customer.name}, ukumbusho kutoka ${item.bizName}: deni lako ni ${formatTzs(item.customer.creditBalanceTzs)}${dueNote}. Wasiliana nasi ${settings.businessPhone} kukamilisha malipo. Asante!`;
      const queued = enqueueOutboxMessage({
        channel,
        recipient: item.customer.phone,
        subject: `Ukumbusho wa Deni · ${item.bizName}`,
        body: text,
        relatedEntityType: 'CUSTOMER_CREDIT',
        relatedEntityId: item.customer.id,
        messageKind: 'GENERAL',
        branchId: user.branchId || null,
        createdByUserId: user.id,
        createdByName: user.name,
      });
      const dispatched = await dispatchOutboxItem(queued);
      if (dispatched.status === 'SENT' || dispatched.status === 'QUEUED') {
        sentCount += 1;
      }
    }

    res.json({ ok: true, count: targets.length, dispatchedCount: sentCount });
  });

  // 12. POS Cash Shifts (Strictly separated from Money Services vault/floats!)
  app.post('/api/business/shifts/open', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageShifts')) {
      res.status(403).json({ error: 'Permission denied: cannot open cash shift.' });
      return;
    }
    const body = req.body as {
      businessId?: string;
      branchId?: string;
      terminalId?: string;
      openingCashTzs?: number;
    };
    const openingCashTzs = Math.round(Number(body.openingCashTzs ?? 0));
    if (!Number.isFinite(openingCashTzs) || openingCashTzs < 0) {
      res.status(400).json({ error: 'Opening cash must be non-negative.' });
      return;
    }

    try {
      const shift = withDbTransaction(() => {
        const state = getBusinessState();
        const businessId = user.role === 'OWNER' ? body.businessId || '' : user.businessId || '';
        const branchId = body.branchId || user.branchId || '';
        if (!canAccessBranch(user, state, businessId, branchId)) {
          throw { status: 403, message: 'Access denied for branch shift.' };
        }
        const terminal = body.terminalId
          ? state.terminals.find((t) => t.id === body.terminalId && t.branchId === branchId)
          : undefined;

        if (terminal) {
          if (state.shifts.some((s) => s.terminalId === terminal.id && s.status === 'OPEN')) {
            throw { status: 409, message: `A POS cash shift is already open on terminal ${terminal.name}.` };
          }
        } else {
          if (state.shifts.some((s) => s.branchId === branchId && !s.terminalId && s.status === 'OPEN')) {
            throw { status: 409, message: 'A POS cash shift is already open for this store.' };
          }
        }
        const created: PosShift = {
          id: makeId('shf'),
          businessId,
          branchId,
          terminalId: terminal?.id || null,
          terminalName: terminal?.name || undefined,
          openedByUserId: user.id,
          openedByName: user.name,
          status: 'OPEN',
          openingCashTzs,
          cashInTotalTzs: 0,
          cashOutTotalTzs: 0,
          cashSalesTzs: 0,
          cashRefundsTzs: 0,
          otherPaymentsTotalTzs: 0,
          expectedCashTzs: openingCashTzs,
          movements: [],
          openedAt: new Date().toISOString(),
        };
        state.shifts.unshift(created);

        if (terminal) {
          terminal.currentShiftId = created.id;
          terminal.assignedCashierUserId = user.id;
          terminal.assignedCashierName = user.name;
          terminal.updatedAt = new Date().toISOString();
        }

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId,
          branchId,
          deviceId: user.deviceId,
          action: 'POS_SHIFT_OPENED',
          summary: `Opened POS cash drawer shift with ${formatTzs(openingCashTzs)}`,
          severity: 'INFO',
        });

        saveBusinessState(state);
        return created;
      });
      res.status(201).json({ shift });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Failed to open shift.' });
    }
  });

  app.post('/api/business/shifts/:id/movement', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageShifts')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const body = req.body as {
      type?: 'CASH_IN' | 'CASH_OUT';
      amountTzs?: number;
      reason?: string;
    };
    const amountTzs = Math.round(Number(body.amountTzs));
    const reason = (body.reason || '').trim();
    if ((body.type !== 'CASH_IN' && body.type !== 'CASH_OUT') || !Number.isFinite(amountTzs) || amountTzs <= 0) {
      res.status(400).json({ error: 'Valid movement type and positive amount are required.' });
      return;
    }
    const moveType: 'CASH_IN' | 'CASH_OUT' = body.type;
    if (reason.length < 4) {
      res.status(400).json({ error: 'Reason for POS cash drawer movement is required.' });
      return;
    }

    try {
      const shift = withDbTransaction(() => {
        const state = getBusinessState();
        const found = state.shifts.find((s) => s.id === req.params.id);
        if (!found) throw { status: 404, message: 'Shift not found.' };
        if (!canAccessBranch(user, state, found.businessId, found.branchId)) {
          throw { status: 403, message: 'Access denied.' };
        }
        if (found.status !== 'OPEN') throw { status: 400, message: 'Shift is already closed.' };

        if (moveType === 'CASH_OUT' && found.expectedCashTzs - amountTzs < 0) {
          throw { status: 400, message: 'Insufficient expected cash in POS drawer for cash out.' };
        }

        found.movements.unshift({
          id: makeId('smv'),
          type: moveType,
          amountTzs,
          reason,
          recordedByName: user.name,
          createdAt: new Date().toISOString(),
        });
        if (body.type === 'CASH_IN') {
          found.cashInTotalTzs += amountTzs;
        } else {
          found.cashOutTotalTzs += amountTzs;
        }
        found.expectedCashTzs =
          found.openingCashTzs +
          found.cashInTotalTzs -
          found.cashOutTotalTzs +
          found.cashSalesTzs -
          found.cashRefundsTzs;

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: found.businessId,
          branchId: found.branchId,
          deviceId: user.deviceId,
          action: 'POS_SHIFT_MOVEMENT',
          summary: `POS Drawer ${body.type}: ${formatTzs(amountTzs)} · ${reason}`,
          severity: 'INFO',
        });

        saveBusinessState(state);
        return found;
      });
      res.json({ shift });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Shift movement failed.' });
    }
  });

  app.post('/api/business/shifts/:id/close', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageShifts')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const body = req.body as {
      actualCountedCashTzs?: number;
      varianceExplanation?: string;
    };
    const actualCountedCashTzs = Math.round(Number(body.actualCountedCashTzs));
    if (!Number.isFinite(actualCountedCashTzs) || actualCountedCashTzs < 0) {
      res.status(400).json({ error: 'Actual counted cash must be a non-negative number.' });
      return;
    }

    try {
      const shift = withDbTransaction(() => {
        const state = getBusinessState();
        const found = state.shifts.find((s) => s.id === req.params.id);
        if (!found) throw { status: 404, message: 'Shift not found.' };
        if (!canAccessBranch(user, state, found.businessId, found.branchId)) {
          throw { status: 403, message: 'Access denied.' };
        }
        if (found.status !== 'OPEN') throw { status: 400, message: 'Shift is already closed.' };

        const varianceTzs = actualCountedCashTzs - found.expectedCashTzs;
        const explanation = (body.varianceExplanation || '').trim();
        if (varianceTzs !== 0 && explanation.length < 6) {
          throw {
            status: 400,
            message: 'An explanation (at least 6 characters) is required when counted cash differs from expected cash.',
          };
        }

        found.status = 'CLOSED';
        found.actualCountedCashTzs = actualCountedCashTzs;
        found.varianceTzs = varianceTzs;
        found.varianceExplanation = explanation || 'Balanced shift close';
        found.closedAt = new Date().toISOString();
        found.closedByName = user.name;

        if (found.terminalId) {
          const terminal = state.terminals.find((t) => t.id === found.terminalId);
          if (terminal) {
            terminal.currentShiftId = null;
            terminal.updatedAt = new Date().toISOString();
          }
        }

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: found.businessId,
          branchId: found.branchId,
          deviceId: user.deviceId,
          action: 'POS_SHIFT_CLOSED',
          summary: `Closed POS shift (Expected: ${formatTzs(found.expectedCashTzs)}, Counted: ${formatTzs(actualCountedCashTzs)}, Variance: ${formatTzs(varianceTzs)})`,
          severity: varianceTzs === 0 ? 'INFO' : 'WARNING',
        });

        saveBusinessState(state);
        return found;
      });
      res.json({ shift });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Failed to close shift.' });
    }
  });

  // 13. Employee Clock-in / Clock-out, Employee Management & Permissions
  app.post('/api/business/attendance/clock', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are read-only.' });
      return;
    }
    const body = req.body as {
      action?: 'CLOCK_IN' | 'CLOCK_OUT';
      businessId?: string;
      branchId?: string;
      shiftLabel?: string;
      notes?: string;
    };

    try {
      const record = withDbTransaction(() => {
        const state = getBusinessState();
        const businessId = user.role === 'OWNER' ? body.businessId || '' : user.businessId || '';
        const branchId = body.branchId || user.branchId || '';
        if (!canAccessBranch(user, state, businessId, branchId)) {
          throw { status: 403, message: 'Access denied for branch clock event.' };
        }
        const now = new Date().toISOString();

        if (body.action === 'CLOCK_OUT') {
          const openAtt = state.attendance.find(
            (a) => a.userId === user.id && !a.clockOutAt
          );
          if (!openAtt) throw { status: 400, message: 'No active clock-in session found.' };
          openAtt.clockOutAt = now;
          const hrs =
            (Date.parse(now) - Date.parse(openAtt.clockInAt)) / (1000 * 60 * 60);
          openAtt.hoursWorked = Number(Math.max(0.01, hrs).toFixed(2));
          if (body.notes) openAtt.notes = body.notes.trim();

          appendBizAudit(state, {
            userId: user.id,
            userName: user.name,
            userRole: user.role,
            businessId: openAtt.businessId,
            branchId: openAtt.branchId,
            deviceId: user.deviceId,
            action: 'EMPLOYEE_CLOCK_EVENT',
            summary: `${user.name} clocked out (${openAtt.hoursWorked} hrs)`,
            severity: 'INFO',
          });
          saveBusinessState(state);
          return openAtt;
        }

        const existingOpen = state.attendance.find(
          (a) => a.userId === user.id && !a.clockOutAt
        );
        if (existingOpen) throw { status: 409, message: 'Already clocked in.' };

        const att: EmployeeAttendance = {
          id: makeId('att'),
          businessId,
          branchId,
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          shiftLabel: (body.shiftLabel || 'Store Shift').trim(),
          clockInAt: now,
          notes: (body.notes || '').trim(),
        };
        state.attendance.unshift(att);
        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId,
          branchId,
          deviceId: user.deviceId,
          action: 'EMPLOYEE_CLOCK_EVENT',
          summary: `${user.name} clocked in (${att.shiftLabel})`,
          severity: 'INFO',
        });
        saveBusinessState(state);
        return att;
      });
      res.status(201).json({ attendance: record });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Clock action failed.' });
    }
  });

  app.post('/api/business/employees', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageEmployees')) {
      res.status(403).json({ error: 'Only Owner or authorized Business Manager can create employees.' });
      return;
    }
    const body = req.body as {
      name?: string;
      email?: string;
      phone?: string;
      idType?: string;
      idNumber?: string;
      address?: string;
      region?: string;
      dob?: string;
      guarantorName?: string;
      guarantorPhone?: string;
      role?: UserRole;
      businessId?: string;
      branchId?: string;
      assignedBranchIds?: string[];
      accessCode?: string;
      title?: string;
      permissions?: Partial<BusinessPermissionSet>;
    };

    const businessId = user.role === 'OWNER' ? body.businessId || '' : user.businessId || '';
    if (!canAccessBusiness(user, businessId)) {
      res.status(403).json({ error: 'Cannot create employee outside your business.' });
      return;
    }
    const role: UserRole =
      body.role && ['BUSINESS_MANAGER', 'MANAGER', 'CASHIER', 'AUDITOR'].includes(body.role)
        ? body.role
        : 'CASHIER';
    if (user.role !== 'OWNER' && role === 'BUSINESS_MANAGER') {
      res.status(403).json({ error: 'Only Owner can assign Business Manager role.' });
      return;
    }

    const name = asStr(body.name).trim();
    const email = asStr(body.email).trim().toLowerCase();
    const accessCode = asStr(body.accessCode).trim();
    if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || accessCode.length < 8) {
      res.status(400).json({ error: 'Valid name, email, and access code (>= 8 chars) required.' });
      return;
    }

    try {
      const created = withDbTransaction(() => {
        const state = getBusinessState();
        const biz = state.businesses.find((b) => b.id === businessId);
        if (!biz) throw { status: 404, message: 'Business not found.' };
        const allUsers = getStoredUsers();
        if (
          state.employees.some((e) => e.email.toLowerCase() === email) ||
          allUsers.some((u) => u.profile.email.toLowerCase() === email)
        ) {
          throw { status: 409, message: `Email ${email} already exists.` };
        }
        const bizBranchIds = new Set(
          state.branches.filter((b) => b.businessId === businessId).map((b) => b.id)
        );
        const br = state.branches.find(
          (b) => b.id === body.branchId && b.businessId === businessId
        ) || state.branches.find((b) => b.businessId === businessId);
        if (!br) throw { status: 400, message: 'Create at least one store branch first.' };

        let assigned: string[] = [br.id];
        if (Array.isArray(body.assignedBranchIds) && body.assignedBranchIds.length > 0) {
          const validIds = body.assignedBranchIds.filter((id) => bizBranchIds.has(id));
          if (validIds.length !== body.assignedBranchIds.length) {
            throw { status: 400, message: 'Assigned store branches must belong to this business.' };
          }
          assigned = validIds;
        }

        const basePerms = getDefaultPermissionsForRole(role);
        const mergedPerms: BusinessPermissionSet = {
          ...basePerms,
          ...sanitizeBizPermOverrides(body.permissions),
        };

        const rawIdType = asStr(body.idType).trim().toUpperCase();
        const safeIdType =
          rawIdType === 'NIDA' ||
          rawIdType === 'VOTER_ID' ||
          rawIdType === 'DRIVING_LICENSE' ||
          rawIdType === 'PASSPORT' ||
          rawIdType === 'ZANZIBAR_ID'
            ? rawIdType
            : undefined;
        const phone = asStr(body.phone).trim().slice(0, 40) || undefined;
        const idNumber = asStr(body.idNumber).trim().slice(0, 60) || undefined;
        const address = asStr(body.address).trim().slice(0, 180) || undefined;
        const region = asStr(body.region).trim().slice(0, 80) || undefined;
        const dob = asStr(body.dob).trim().slice(0, 30) || undefined;
        const guarantorName = asStr(body.guarantorName).trim().slice(0, 120) || undefined;
        const guarantorPhone = asStr(body.guarantorPhone).trim().slice(0, 40) || undefined;

        const profile: UserAccount = {
          id: makeId('usr-biz'),
          name,
          email,
          ...(phone ? { phone } : {}),
          ...(dob ? { dob } : {}),
          ...(safeIdType ? { idType: safeIdType } : {}),
          ...(idNumber ? { idNumber } : {}),
          ...(address ? { address } : {}),
          ...(region ? { region } : {}),
          ...(guarantorName ? { guarantorName } : {}),
          ...(guarantorPhone ? { guarantorPhone } : {}),
          role,
          branchId: br.id,
          branchName: role === 'BUSINESS_MANAGER' ? `${biz.name} (All Stores)` : br.name,
          deviceId: `POS-${role.slice(0, 3)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
          title: (asStr(body.title) || `${role.replace('_', ' ')} · ${biz.name}`).trim(),
          moduleAccess: 'BUSINESS',
          businessId: biz.id,
          businessName: biz.name,
          assignedBranchIds: assigned,
          permissions: mergedPerms,
          active: true,
        };

        const saved = upsertStoredUser(profile, accessCode, {
          isDemoAccount: false,
          createdBy: user.id,
        });
        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: biz.id,
          branchId: br.id,
          deviceId: user.deviceId,
          action: 'EMPLOYEE_CREATED',
          summary: `Created ${role} account ${name} (${email}) for ${biz.name}`,
          severity: 'INFO',
        });
        saveBusinessState(state);
        return saved;
      });
      res.status(201).json({ employee: created });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Employee creation failed.' });
    }
  });

  app.patch('/api/business/employees/:id/permissions', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canManageEmployees')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      permissions?: Partial<BusinessPermissionSet>;
      assignedBranchIds?: string[];
      active?: boolean;
    };

    try {
      const updated = withDbTransaction(() => {
        const stored = findStoredUserById(req.params.id);
        if (!stored) throw { status: 404, message: 'Employee not found.' };
        if (stored.profile.role === 'OWNER') {
          throw { status: 403, message: 'Owner permissions cannot be modified here.' };
        }
        if (
          user.role !== 'OWNER' &&
          (!user.businessId ||
            stored.profile.businessId !== user.businessId ||
            stored.profile.role === 'BUSINESS_MANAGER' ||
            stored.profile.role === 'AUDITOR')
        ) {
          throw { status: 403, message: 'Cannot modify permissions for this account.' };
        }
        if (stored.profile.id === user.id && body.active === false) {
          throw { status: 400, message: 'You cannot deactivate your own active account.' };
        }
        const state = getBusinessState();
        let nextAssigned = stored.profile.assignedBranchIds;
        if (Array.isArray(body.assignedBranchIds)) {
          const targetBizId = stored.profile.businessId || '';
          const bizBranchIds = new Set(
            state.branches.filter((b) => b.businessId === targetBizId).map((b) => b.id)
          );
          const validIds = body.assignedBranchIds.filter((id) => bizBranchIds.has(id));
          if (validIds.length !== body.assignedBranchIds.length) {
            throw { status: 400, message: 'Assigned branches must belong to the employee business.' };
          }
          nextAssigned = validIds;
        }
        const nextActive = typeof body.active === 'boolean' ? body.active : stored.profile.active;
        const nextProfile: UserAccount = {
          ...stored.profile,
          permissions: {
            ...(stored.profile.permissions || getDefaultPermissionsForRole(stored.profile.role)),
            ...sanitizeBizPermOverrides(body.permissions),
          },
          assignedBranchIds: nextAssigned,
          active: nextActive,
        };
        const saved = upsertStoredUser(nextProfile);
        if (nextActive === false) {
          revokeAllUserSessions(saved.id, 'STAFF_DEACTIVATED');
        }
        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: saved.businessId || 'ALL',
          branchId: saved.branchId || 'ALL',
          deviceId: user.deviceId,
          action: 'EMPLOYEE_PERMISSIONS_UPDATED',
          summary: `Updated permissions for ${saved.name} (${saved.role})`,
          severity: 'INFO',
        });
        saveBusinessState(state);
        return saved;
      });
      res.json({ employee: updated });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Permission update failed.' });
    }
  });

  // 14. Business Expenses
  app.post('/api/business/expenses', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are read-only.' });
      return;
    }
    const body = req.body as {
      businessId?: string;
      branchId?: string;
      category?: string;
      description?: string;
      amountTzs?: number;
      paymentMethod?: 'CASH' | 'BANK' | 'MOBILE_MONEY';
      reference?: string;
      expenseDate?: string;
    };
    const amountTzs = Math.round(Number(body.amountTzs));
    if (!Number.isFinite(amountTzs) || amountTzs <= 0) {
      res.status(400).json({ error: 'Expense amount must exceed TZS 0.' });
      return;
    }
    const desc = asStr(body.description).trim();
    if (!desc) {
      res.status(400).json({ error: 'Expense description is required.' });
      return;
    }
    const expMethod = body.paymentMethod || 'CASH';
    if (expMethod !== 'CASH' && expMethod !== 'BANK' && expMethod !== 'MOBILE_MONEY') {
      res.status(400).json({ error: 'Invalid expense payment method.' });
      return;
    }

    try {
      const expense = withDbTransaction(() => {
        const state = getBusinessState();
        const businessId = user.role === 'OWNER' ? asStr(body.businessId) : user.businessId || '';
        const branchId = asStr(body.branchId) || user.branchId || '';
        if (!canAccessBranch(user, state, businessId, branchId)) {
          throw { status: 403, message: 'Access denied for branch expense.' };
        }
        const exp: BusinessExpense = {
          id: makeId('exp'),
          businessId,
          branchId,
          category: (asStr(body.category) || 'Operating Expense').trim(),
          description: desc,
          amountTzs,
          paymentMethod: expMethod,
          reference: (asStr(body.reference) || `EXP-${Date.now().toString().slice(-5)}`).trim(),
          recordedByName: user.name,
          expenseDate: asStr(body.expenseDate) || new Date().toISOString().slice(0, 10),
          createdAt: new Date().toISOString(),
        };
        state.expenses.unshift(exp);

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId,
          branchId,
          deviceId: user.deviceId,
          action: 'EXPENSE_RECORDED',
          summary: `Recorded ${exp.category} expense of ${formatTzs(amountTzs)}: ${desc}`,
          severity: 'INFO',
        });

        saveBusinessState(state);
        return exp;
      });
      res.status(201).json({ expense });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Failed to record expense.' });
    }
  });

  // 14b. Bounded / Paginated POS Sales Query
  app.get('/api/business/sales', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!isBusinessUserAllowed(user)) {
      res.status(403).json({ error: 'Access denied: Business module permission required.' });
      return;
    }
    const state = getBusinessState();
    const scoped = filterBusinessStateForUser(user, state);
    const qBiz = typeof req.query.businessId === 'string' ? req.query.businessId.trim() : '';
    const qBranch = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';

    let filtered = scoped.sales;
    if (qBiz) {
      filtered = filtered.filter((s) => s.businessId === qBiz);
    }
    if (qBranch) {
      filtered = filtered.filter((s) => s.branchId === qBranch);
    }

    const rawLimit = Number(req.query.limit);
    const rawOffset = Number(req.query.offset);
    const limit = Math.min(Math.max(Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 50, 1), 200);
    const offset = Math.max(Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0, 0);

    const totalCount = filtered.length;
    const paged = filtered.slice(offset, offset + limit);
    const hasMore = offset + limit < totalCount;

    res.json({
      sales: paged,
      totalCount,
      limit,
      offset,
      hasMore,
    });
  });

  // 15. POS Sales (Complete or Hold)
  app.post('/api/business/sales', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canProcessPosSales')) {
      res.status(403).json({ error: 'Permission denied: cannot process POS sales.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      mode?: 'COMPLETE' | 'HOLD';
      heldSaleId?: string;
      idempotencyKey?: string;
      businessId?: string;
      branchId?: string;
      terminalId?: string | null;
      shiftId?: string | null;
      customerId?: string | null;
      ticketName?: string;
      priceTier?: PriceTier;
      items?: Array<{
        productId: string;
        variantId?: string | null;
        quantity: number;
        modifiers?: Array<{ id: string; name: string; priceDeltaTzs: number }>;
        discountType?: 'NONE' | 'PERCENT' | 'FIXED';
        discountValue?: number;
        priceTier?: PriceTier;
        serviceStaffUserId?: string | null;
        staffCommissionPct?: number;
      }>;
      receiptDiscountType?: 'NONE' | 'PERCENT' | 'FIXED';
      receiptDiscountValue?: number;
      payments?: PosPaymentSplit[];
      notes?: string;
      customerPhone?: string;
      deferAutoWhatsappToClient?: boolean;
    };

    const businessId = user.role === 'OWNER' ? asStr(body.businessId) : user.businessId || '';
    const branchId = asStr(body.branchId) || user.branchId || '';
    const walkInPhone = asStr(body.customerPhone).trim();

    try {
      const outcome = withDbTransaction(() => {
        const state = getBusinessState();
        if (!canAccessBranch(user, state, businessId, branchId)) {
          logBizDenied(state, user, businessId, branchId, `Attempted POS sale in unauthorized branch ${branchId}`);
          saveBusinessState(state);
          return { ok: false as const, status: 403, error: 'Access denied for this store.' };
        }
        const result = processPosSaleCore(state, user, {
          mode: body.mode === 'HOLD' ? 'HOLD' : 'COMPLETE',
          heldSaleId: body.heldSaleId,
          idempotencyKey: body.idempotencyKey,
          businessId,
          branchId,
          terminalId: body.terminalId,
          shiftId: body.shiftId,
          customerId: body.customerId,
          ticketName: body.ticketName,
          priceTier: body.priceTier === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL',
          items: body.items || [],
          receiptDiscountType: body.receiptDiscountType,
          receiptDiscountValue: body.receiptDiscountValue,
          payments: body.payments,
          notes: body.notes,
        });
        if (!result.ok) {
          if (result.status === 409) {
            saveBusinessState(state);
          }
          return { ok: false as const, status: result.status, error: result.error };
        }
        saveBusinessState(state);
        const custPhone =
          walkInPhone ||
          (result.sale.customerId
            ? state.customers.find((c) => c.id === result.sale.customerId)?.phone || ''
            : '');
        const bizName = state.businesses.find((b) => b.id === businessId)?.name || 'AVALON';
        const branchName = state.branches.find((b) => b.id === branchId)?.name || '';
        return { ok: true as const, sale: result.sale, customerPhone: custPhone, bizName, branchName };
      });
      if (!outcome.ok) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }

      const promoSpinToken =
        outcome.sale.status === 'COMPLETED' && outcome.customerPhone
          ? issuePromoSpinToken({
              sourceType: 'POS_SALE',
              sourceRef: outcome.sale.receiptNumber,
              customerName: outcome.sale.customerName || 'Mteja wa Duka',
              customerPhone: outcome.customerPhone,
              purchaseAmountTzs: outcome.sale.totalTzs,
              issuedByName: user.name,
            })
          : null;

      if (promoSpinToken) {
        appendMoneyAuditDirect({
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          branchId: branchId || 'ALL',
          deviceId: user.deviceId,
          action: 'PROMO_SPIN_TOKEN_ISSUED',
          summary: `Issued Promo Spin Token ${promoSpinToken.promoCode} (TZS ${promoSpinToken.tokenAmountTzs}) for POS Receipt ${outcome.sale.receiptNumber} (${outcome.customerPhone})`,
          severity: 'INFO',
        });
      }

      const msgSettings = getMessagingSettingsRow();
      const autoReceiptWillSend = Boolean(
        outcome.sale.status === 'COMPLETED' &&
          outcome.customerPhone &&
          outcome.customerPhone.replace(/\D+/g, '').length >= 9 &&
          msgSettings.autoSendPosReceiptEnabled
      );
      const deferWa = Boolean(body.deferAutoWhatsappToClient);
      const serverChannels: Array<'WHATSAPP' | 'SMS'> =
        msgSettings.autoReceiptChannel === 'BOTH'
          ? deferWa
            ? ['SMS']
            : ['WHATSAPP', 'SMS']
          : msgSettings.autoReceiptChannel === 'SMS'
          ? ['SMS']
          : deferWa
          ? []
          : ['WHATSAPP'];
      const autoWhatsappPending = Boolean(
        autoReceiptWillSend &&
          deferWa &&
          (msgSettings.autoReceiptChannel === 'WHATSAPP' ||
            msgSettings.autoReceiptChannel === 'BOTH')
      );

      res.status(201).json({
        sale: outcome.sale,
        promoSpinToken,
        autoReceiptQueued: autoReceiptWillSend,
        autoReceiptChannel: autoReceiptWillSend ? msgSettings.autoReceiptChannel : null,
        autoWhatsappPending,
      });

      if (autoReceiptWillSend && serverChannels.length > 0) {
        const s = outcome.sale;
        const phone = outcome.customerPhone;
        const channels = serverChannels;
        const itemSummary = s.items
          .slice(0, 8)
          .map((i) => `- ${i.productName} x${i.quantity}: ${formatTzs(i.lineTotalTzs)}`)
          .join('\n');
        const receiptBody = [
          `RISITI YA AVALON · ${outcome.bizName}${outcome.branchName ? ` (${outcome.branchName})` : ''}`,
          `Risiti: ${s.receiptNumber}`,
          itemSummary,
          s.items.length > 8 ? `...na bidhaa nyingine ${s.items.length - 8}` : '',
          `Jumla: ${formatTzs(s.totalTzs)}`,
          promoSpinToken
            ? `Zawadi ya Spin: Tumia kodi ${promoSpinToken.promoCode} (thamani ${formatTzs(promoSpinToken.tokenAmountTzs)})`
            : '',
          msgSettings.autoThankYouEnabled
            ? msgSettings.thankYouTemplate
                .replace(/\{customer\}/gi, s.customerName || 'Mteja Mpendwa')
                .replace(/\{ref\}/gi, s.receiptNumber)
                .replace(/\{amount\}/gi, formatTzs(s.totalTzs))
            : '',
        ]
          .filter(Boolean)
          .join('\n');

        void (async () => {
          for (const ch of channels) {
            const queued = enqueueOutboxMessage({
              channel: ch,
              recipient: phone,
              subject: `Risiti ${s.receiptNumber} · ${outcome.bizName}`,
              body: receiptBody,
              relatedEntityType: 'POS_SALE',
              relatedEntityId: s.id,
              messageKind: 'RECEIPT',
              branchId: branchId || null,
              createdByUserId: user.id,
              createdByName: user.name,
            });
            await dispatchOutboxItem(queued);
          }
        })().catch(() => {});
      }
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'POS sale failed.' });
    }
  });

  // Cancel a HELD open ticket (completed sales cannot be cancelled; must be refunded)
  app.post('/api/business/sales/:id/cancel', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canProcessPosSales')) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const reason = ((req.body as { reason?: string }).reason || '').trim();
    if (reason.length < 4) {
      res.status(400).json({ error: 'A cancellation reason is required.' });
      return;
    }

    try {
      const sale = withDbTransaction(() => {
        const state = getBusinessState();
        const found = state.sales.find((s) => s.id === req.params.id);
        if (!found) throw { status: 404, message: 'Ticket not found.' };
        if (!canAccessBranch(user, state, found.businessId, found.branchId)) {
          throw { status: 403, message: 'Access denied.' };
        }
        if (found.status !== 'HELD') {
          throw { status: 400, message: 'Only open HELD tickets can be cancelled. Use Refund for completed sales.' };
        }
        found.status = 'CANCELLED';
        found.cancelReason = reason;

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: found.businessId,
          branchId: found.branchId,
          deviceId: user.deviceId,
          action: 'POS_TICKET_CANCELLED',
          summary: `Cancelled held ticket ${found.ticketName} · Reason: ${reason}`,
          severity: 'WARNING',
        });
        saveBusinessState(state);
        return found;
      });
      res.json({ sale });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Cancel ticket failed.' });
    }
  });

  // Item-level or full receipt refund (requires reason + restores inventory if restockItems)
  app.post('/api/business/sales/:id/refund', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canProcessRefunds')) {
      res.status(403).json({ error: 'Permission denied: role cannot issue POS refunds.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      reason?: string;
      restockItems?: boolean;
      refundMethod?: 'CASH' | 'BANK' | 'MOBILE_MONEY' | 'CREDIT';
      items?: Array<{ lineItemId: string; quantity: number }>;
    };
    const reason = asStr(body.reason).trim();
    if (reason.length < 5) {
      res.status(400).json({ error: 'A refund explanation (at least 5 characters) is required.' });
      return;
    }
    const refundMethod = body.refundMethod || 'CASH';
    if (
      refundMethod !== 'CASH' &&
      refundMethod !== 'BANK' &&
      refundMethod !== 'MOBILE_MONEY' &&
      refundMethod !== 'CREDIT'
    ) {
      res.status(400).json({ error: 'Invalid refund method.' });
      return;
    }

    try {
      const sale = withDbTransaction(() => {
        const state = getBusinessState();
        const found = state.sales.find((s) => s.id === req.params.id);
        if (!found) throw { status: 404, message: 'Receipt not found.' };
        if (!canAccessBranch(user, state, found.businessId, found.branchId)) {
          throw { status: 403, message: 'Access denied.' };
        }
        if (found.status !== 'COMPLETED' && found.status !== 'PARTIAL_REFUND') {
          throw { status: 400, message: `Receipt ${found.receiptNumber} cannot be refunded (status: ${found.status}).` };
        }

        const restock = body.restockItems !== false;
        const requestedLines =
          Array.isArray(body.items) && body.items.length > 0
            ? body.items
            : found.items.map((li) => ({
                lineItemId: li.id,
                quantity: li.quantity - li.refundedQty,
              }));

        const refundLines: Array<{
          lineItemId: string;
          productId: string;
          variantId: string | null;
          productName: string;
          quantity: number;
          amountTzs: number;
        }> = [];
        let totalRefundAmount = 0;

        for (const reqLine of requestedLines) {
          const line = found.items.find((i) => i.id === reqLine.lineItemId);
          if (!line) continue;
          const remaining = line.quantity - line.refundedQty;
          const qty = Number(reqLine.quantity);
          if (!Number.isFinite(qty) || qty <= 0) continue;
          if (qty > remaining) {
            throw {
              status: 400,
              message: `Cannot refund ${qty} of ${line.productName}; only ${remaining} refundable.`,
            };
          }

          const preReceiptTotal = found.items.reduce((acc, li) => acc + li.lineTotalTzs, 0);
          const proportionOfReceipt =
            preReceiptTotal > 0
              ? (line.lineTotalTzs / preReceiptTotal) * found.totalTzs
              : line.lineTotalTzs;
          const lineRefundTzs = Math.round((proportionOfReceipt / line.quantity) * qty);

          line.refundedQty += qty;
          totalRefundAmount += lineRefundTzs;
          refundLines.push({
            lineItemId: line.id,
            productId: line.productId,
            variantId: line.variantId,
            productName: line.productName,
            quantity: qty,
            amountTzs: lineRefundTzs,
          });

          if (restock) {
            const prod = state.products.find((p) => p.id === line.productId);
            if (prod && prod.trackStock) {
              adjustBranchStock(state, {
                businessId: found.businessId,
                branchId: found.branchId,
                productId: line.productId,
                variantId: line.variantId,
                productName: line.productName,
                sku: line.sku,
                delta: qty,
                unitCostTzs: line.unitCostTzs,
                type: 'REFUND_RESTOCK',
                referenceId: found.id,
                referenceCode: found.receiptNumber,
                reason: `Refund restock (${found.receiptNumber}): ${reason}`,
                user,
                allowNegativeStock: true,
              });
            }
          }
        }

        if (refundLines.length === 0) {
          throw { status: 400, message: 'No refundable items specified.' };
        }

        const refundNum = `REF-${found.receiptNumber}-${found.refunds.length + 1}`;
        found.refunds.push({
          id: makeId('ref'),
          refundNumber: refundNum,
          refundedAt: new Date().toISOString(),
          refundedByUserId: user.id,
          refundedByName: user.name,
          reason,
          restockItems: restock,
          refundAmountTzs: totalRefundAmount,
          refundMethod,
          items: refundLines,
        });

        const fullyRefunded = found.items.every((i) => i.refundedQty >= i.quantity);
        found.status = fullyRefunded ? 'REFUNDED' : 'PARTIAL_REFUND';

        if (refundMethod === 'CASH') {
          const openShift = state.shifts.find(
            (s) => s.branchId === found.branchId && s.status === 'OPEN'
          );
          if (openShift) {
            openShift.cashRefundsTzs += totalRefundAmount;
            openShift.expectedCashTzs =
              openShift.openingCashTzs +
              openShift.cashInTotalTzs -
              openShift.cashOutTotalTzs +
              openShift.cashSalesTzs -
              openShift.cashRefundsTzs;
          }
        }

        if (found.customerId) {
          const cust = state.customers.find((c) => c.id === found.customerId);
          if (cust) {
            cust.totalSpentTzs = Math.max(0, cust.totalSpentTzs - totalRefundAmount);
            if (refundMethod === 'CREDIT') {
              cust.creditBalanceTzs = Math.max(0, cust.creditBalanceTzs - totalRefundAmount);
            }
          }
        }

        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: found.businessId,
          branchId: found.branchId,
          deviceId: user.deviceId,
          action: 'POS_SALE_REFUNDED',
          summary: `Issued ${refundNum} on ${found.receiptNumber} for ${formatTzs(totalRefundAmount)} (${refundMethod}) · ${reason}`,
          severity: 'WARNING',
        });

        saveBusinessState(state);
        return found;
      });
      res.json({ sale });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Refund failed.' });
    }
  });

  // Permanent POS sale deletion (strictly Owner only; restores unrefunded stock & credit, audited)
  app.delete('/api/business/sales/:id', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      withDbTransaction(() => {
        const state = getBusinessState();
        logBizDenied(
          state,
          user,
          user.businessId || 'ALL',
          user.branchId || 'ALL',
          `Attempted permanent deletion of POS sale ${req.params.id}`
        );
        saveBusinessState(state);
      });
      res.status(403).json({
        error: 'Ni Owner pekee anayeweza kufuta mauzo. Wafanyakazi watumie Refund ikihitajika.',
      });
      return;
    }

    const saleId = asStr(req.params.id).trim();
    try {
      const deleted = withDbTransaction(() => {
        const state = getBusinessState();
        const sale = state.sales.find((s) => s.id === saleId);
        if (!sale) throw { status: 404, message: 'Sale not found.' };

        const now = new Date().toISOString();
        // Restore unrefunded stock for posted sales
        if (sale.status === 'COMPLETED' || sale.status === 'PARTIAL_REFUND') {
          for (const li of sale.items) {
            const unrefundedQty = Math.max(0, li.quantity - (li.refundedQty || 0));
            if (unrefundedQty <= 0) continue;
            const prod = state.products.find((p) => p.id === li.productId);
            if (prod && !prod.trackStock) continue;
            const inv = state.inventory.find(
              (i) =>
                i.branchId === sale.branchId &&
                i.productId === li.productId &&
                (i.variantId || null) === (li.variantId || null)
            );
            if (inv) {
              inv.quantityOnHand += unrefundedQty;
              inv.updatedAt = now;
            }
          }
          // Reverse credit balance owed if sale used CUSTOMER_CREDIT
          if (sale.customerId) {
            const creditPaid = (sale.payments || [])
              .filter((p) => p.method === 'CREDIT')
              .reduce((acc, p) => acc + p.amountTzs, 0);
            if (creditPaid > 0) {
              const cust = state.customers.find((c) => c.id === sale.customerId);
              if (cust) {
                cust.creditBalanceTzs = Math.max(0, cust.creditBalanceTzs - creditPaid);
              }
            }
          }
        }

        state.sales = state.sales.filter((s) => s.id !== saleId);
        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: sale.businessId,
          branchId: sale.branchId,
          deviceId: user.deviceId,
          action: 'POS_SALE_REFUNDED',
          summary: `Owner permanently deleted POS sale ${sale.receiptNumber} (${formatTzs(sale.totalTzs)})`,
          severity: 'WARNING',
        });
        saveBusinessState(state);
        return sale;
      });
      res.json({ ok: true, deletedId: deleted.id });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Failed to delete sale.' });
    }
  });

  // Owner-only delete endpoints for all remaining business entities
  app.delete('/api/business/suppliers/:id', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta msambazaji.' });
      return;
    }
    const id = asStr(req.params.id).trim();
    try {
      withDbTransaction(() => {
        const state = getBusinessState();
        const target = state.suppliers.find((x) => x.id === id);
        if (!target) throw { status: 404, message: 'Supplier not found.' };
        state.suppliers = state.suppliers.filter((x) => x.id !== id);
        appendBizAudit(state, {
          userId: user.id, userName: user.name, userRole: user.role,
          businessId: target.businessId, branchId: 'ALL', deviceId: user.deviceId,
          action: 'BUSINESS_UPDATED', summary: `Owner deleted supplier ${target.name}`, severity: 'WARNING',
        });
        saveBusinessState(state);
      });
      res.json({ ok: true, deletedId: id });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Delete failed.' });
    }
  });

  app.delete('/api/business/purchase-orders/:id', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta oda ya manunuzi (PO).' });
      return;
    }
    const id = asStr(req.params.id).trim();
    try {
      withDbTransaction(() => {
        const state = getBusinessState();
        const target = state.purchaseOrders.find((x) => x.id === id);
        if (!target) throw { status: 404, message: 'Purchase order not found.' };
        state.purchaseOrders = state.purchaseOrders.filter((x) => x.id !== id);
        appendBizAudit(state, {
          userId: user.id, userName: user.name, userRole: user.role,
          businessId: target.businessId, branchId: target.branchId, deviceId: user.deviceId,
          action: 'PO_CREATED', summary: `Owner deleted purchase order ${target.poNumber}`, severity: 'WARNING',
        });
        saveBusinessState(state);
      });
      res.json({ ok: true, deletedId: id });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Delete failed.' });
    }
  });

  app.delete('/api/business/supplier-payments/:id', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta malipo ya msambazaji.' });
      return;
    }
    const id = asStr(req.params.id).trim();
    try {
      withDbTransaction(() => {
        const state = getBusinessState();
        const target = state.supplierPayments.find((x) => x.id === id);
        if (!target) throw { status: 404, message: 'Supplier payment not found.' };
        state.supplierPayments = state.supplierPayments.filter((x) => x.id !== id);
        appendBizAudit(state, {
          userId: user.id, userName: user.name, userRole: user.role,
          businessId: target.businessId, branchId: 'ALL', deviceId: user.deviceId,
          action: 'SUPPLIER_PAYMENT_RECORDED', summary: `Owner deleted supplier payment ${target.id} (${formatTzs(target.amountTzs)})`, severity: 'WARNING',
        });
        saveBusinessState(state);
      });
      res.json({ ok: true, deletedId: id });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Delete failed.' });
    }
  });

  app.delete('/api/business/customers/:id', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta mteja.' });
      return;
    }
    const id = asStr(req.params.id).trim();
    try {
      withDbTransaction(() => {
        const state = getBusinessState();
        const target = state.customers.find((x) => x.id === id);
        if (!target) throw { status: 404, message: 'Customer not found.' };
        state.customers = state.customers.filter((x) => x.id !== id);
        appendBizAudit(state, {
          userId: user.id, userName: user.name, userRole: user.role,
          businessId: target.businessId, branchId: 'ALL', deviceId: user.deviceId,
          action: 'CUSTOMER_CREATED', summary: `Owner deleted customer ${target.name}`, severity: 'WARNING',
        });
        saveBusinessState(state);
      });
      res.json({ ok: true, deletedId: id });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Delete failed.' });
    }
  });

  app.delete('/api/business/expenses/:id', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta rekodi ya matumizi.' });
      return;
    }
    const id = asStr(req.params.id).trim();
    try {
      withDbTransaction(() => {
        const state = getBusinessState();
        const target = state.expenses.find((x) => x.id === id);
        if (!target) throw { status: 404, message: 'Expense not found.' };
        state.expenses = state.expenses.filter((x) => x.id !== id);
        appendBizAudit(state, {
          userId: user.id, userName: user.name, userRole: user.role,
          businessId: target.businessId, branchId: target.branchId, deviceId: user.deviceId,
          action: 'EXPENSE_RECORDED', summary: `Owner deleted expense ${target.category} (${formatTzs(target.amountTzs)})`, severity: 'WARNING',
        });
        saveBusinessState(state);
      });
      res.json({ ok: true, deletedId: id });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Delete failed.' });
    }
  });

  app.delete('/api/business/shifts/:id', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta rekodi ya zamu.' });
      return;
    }
    const id = asStr(req.params.id).trim();
    try {
      withDbTransaction(() => {
        const state = getBusinessState();
        const target = state.shifts.find((x) => x.id === id);
        if (!target) throw { status: 404, message: 'Shift not found.' };
        state.shifts = state.shifts.filter((x) => x.id !== id);
        appendBizAudit(state, {
          userId: user.id, userName: user.name, userRole: user.role,
          businessId: target.businessId, branchId: target.branchId, deviceId: user.deviceId,
          action: 'POS_SHIFT_CLOSED', summary: `Owner deleted shift ${target.id} (${target.openedByName})`, severity: 'WARNING',
        });
        saveBusinessState(state);
      });
      res.json({ ok: true, deletedId: id });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Delete failed.' });
    }
  });

  app.delete('/api/business/employees/:id', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta mfanyakazi.' });
      return;
    }
    const id = asStr(req.params.id).trim();
    try {
      withDbTransaction(() => {
        const state = getBusinessState();
        const target = state.employees.find((x) => x.id === id);
        if (!target) throw { status: 404, message: 'Employee not found.' };
        state.employees = state.employees.filter((x) => x.id !== id);
        appendBizAudit(state, {
          userId: user.id, userName: user.name, userRole: user.role,
          businessId: target.businessId || 'ALL', branchId: target.branchId || 'ALL', deviceId: user.deviceId,
          action: 'EMPLOYEE_PERMISSIONS_UPDATED', summary: `Owner removed employee ${target.name} from business roster`, severity: 'WARNING',
        });
        saveBusinessState(state);
      });
      res.json({ ok: true, deletedId: id });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Delete failed.' });
    }
  });

  app.delete('/api/business/transfers/:id', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta rekodi ya uhamisho wa stoo.' });
      return;
    }
    const id = asStr(req.params.id).trim();
    try {
      withDbTransaction(() => {
        const state = getBusinessState();
        const target = state.stockTransfers.find((x) => x.id === id);
        if (!target) throw { status: 404, message: 'Transfer not found.' };
        state.stockTransfers = state.stockTransfers.filter((x) => x.id !== id);
        appendBizAudit(state, {
          userId: user.id, userName: user.name, userRole: user.role,
          businessId: target.businessId, branchId: target.fromBranchId, deviceId: user.deviceId,
          action: 'STOCK_ADJUSTED', summary: `Owner deleted stock transfer ${target.transferNumber}`, severity: 'WARNING',
        });
        saveBusinessState(state);
      });
      res.json({ ok: true, deletedId: id });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Delete failed.' });
    }
  });

  app.delete('/api/business/stock-counts/:id', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta rekodi ya kuhesabu stoo.' });
      return;
    }
    const id = asStr(req.params.id).trim();
    try {
      withDbTransaction(() => {
        const state = getBusinessState();
        const target = state.stockCounts.find((x) => x.id === id);
        if (!target) throw { status: 404, message: 'Stock count not found.' };
        state.stockCounts = state.stockCounts.filter((x) => x.id !== id);
        appendBizAudit(state, {
          userId: user.id, userName: user.name, userRole: user.role,
          businessId: target.businessId, branchId: target.branchId, deviceId: user.deviceId,
          action: 'STOCK_COUNT_CONFIRMED', summary: `Owner deleted stock count ${target.countNumber}`, severity: 'WARNING',
        });
        saveBusinessState(state);
      });
      res.json({ ok: true, deletedId: id });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Delete failed.' });
    }
  });

  // 16. POS Offline Sync Endpoint (deduplication, atomic stock deduction, anti-spoofing)
  app.post('/api/business/sync', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!hasBizPerm(user, 'canProcessPosSales')) {
      res.status(403).json({ error: 'Role cannot sync POS sales.' });
      return;
    }

    const queue = Array.isArray((req.body as { queue?: QueuedPosSalePayload[] }).queue)
      ? (req.body as { queue: QueuedPosSalePayload[] }).queue
      : [];

    const output = withDbTransaction(() => {
      const state = getBusinessState();
      const results: Array<{
        id: string;
        idempotencyKey: string;
        outcome: 'SYNCED' | 'ALREADY_SYNCED' | 'SYNC_FAILED';
        error?: string;
        sale?: PosSale;
      }> = [];

      for (const item of queue) {
        if (!item || typeof item !== 'object') continue;
        const idemKey = asStr(item.idempotencyKey).trim();
        if (!idemKey) {
          results.push({
            id: asStr(item.id) || makeId('sync'),
            idempotencyKey: '',
            outcome: 'SYNC_FAILED',
            error: 'Missing idempotencyKey in queued POS sale.',
          });
          continue;
        }

        const existing = state.sales.find((s) => s.idempotencyKey === idemKey);
        if (existing) {
          results.push({
            id: item.id,
            idempotencyKey: idemKey,
            outcome: 'ALREADY_SYNCED',
            sale: existing,
          });
          continue;
        }

        const enforcedBizId = user.role === 'OWNER' ? asStr(item.businessId) : user.businessId || '';
        const enforcedBrId = asStr(item.branchId);
        if (!canAccessBranch(user, state, enforcedBizId, enforcedBrId)) {
          results.push({
            id: item.id,
            idempotencyKey: idemKey,
            outcome: 'SYNC_FAILED',
            error: 'Branch/business permission mismatch during POS sync.',
          });
          continue;
        }

        if (user.role === 'CASHIER' && item.cashierUserId && item.cashierUserId !== user.id) {
          results.push({
            id: item.id,
            idempotencyKey: idemKey,
            outcome: 'SYNC_FAILED',
            error: 'Cashier can only sync POS sales created by their own account.',
          });
          continue;
        }

        const candidateCreator = item.cashierUserId
          ? findStoredUserById(item.cashierUserId)?.profile
          : undefined;
        const verifiedCreator =
          candidateCreator &&
          (candidateCreator.role === 'OWNER' || candidateCreator.businessId === enforcedBizId)
            ? candidateCreator
            : user;

        const core = processPosSaleCore(state, user, {
          mode: 'COMPLETE',
          idempotencyKey: idemKey,
          businessId: enforcedBizId,
          branchId: enforcedBrId,
          shiftId: item.shiftId,
          customerId: item.customerId,
          ticketName: item.ticketName,
          priceTier: item.priceTier === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL',
          items: item.items,
          receiptDiscountType: item.receiptDiscountType,
          receiptDiscountValue: item.receiptDiscountValue,
          payments: item.payments,
          notes: item.notes,
          createdAt: item.createdAt,
          cashierUser: verifiedCreator,
        });

        if (!core.ok) {
          results.push({
            id: item.id,
            idempotencyKey: idemKey,
            outcome: 'SYNC_FAILED',
            error: core.error,
          });
          continue;
        }

        results.push({
          id: item.id,
          idempotencyKey: idemKey,
          outcome: 'SYNCED',
          sale: core.sale,
        });
      }

      const now = new Date().toISOString();
      state.lastPosSyncAt = now;
      if (queue.length > 0) {
        const syncedCount = results.filter((r) => r.outcome === 'SYNCED').length;
        const failedCount = results.filter((r) => r.outcome === 'SYNC_FAILED').length;
        appendBizAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          businessId: user.businessId || 'ALL',
          branchId: user.branchId || 'ALL',
          deviceId: user.deviceId,
          action: 'POS_OFFLINE_SYNC',
          summary: `POS offline sync: ${syncedCount} synced, ${failedCount} failed`,
          severity: failedCount > 0 ? 'WARNING' : 'INFO',
        });
      }
      saveBusinessState(state);

      return {
        results,
        state: filterBusinessStateForUser(user, state),
      };
    });

    res.json(output);
  });

  // 17. Business report export audit
  app.post('/api/business/audit/export', requireAuth, (req: AuthedBizRequest, res) => {
    const user = req.authUser!;
    if (!isBusinessUserAllowed(user)) {
      res.status(403).json({ error: 'Access denied: Business module permission required.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      businessId?: string;
      reportType?: string;
      count?: number;
    };
    const requestedBizId = asStr(body.businessId).trim();
    if (requestedBizId && user.role !== 'OWNER' && user.role !== 'AUDITOR' && !canAccessBusiness(user, requestedBizId)) {
      res.status(403).json({ error: 'Cross-business export audit denied.' });
      return;
    }
    withDbTransaction(() => {
      const state = getBusinessState();
      appendBizAudit(state, {
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        businessId: requestedBizId || user.businessId || 'ALL',
        branchId: user.branchId || 'ALL',
        deviceId: user.deviceId,
        action: 'POS_OFFLINE_SYNC',
        summary: `Exported Business Report (${asStr(body.reportType).trim() || 'CSV'}, ${Math.max(0, Math.round(Number(body.count) || 0))} rows)`,
        severity: 'INFO',
      });
      saveBusinessState(state);
    });
    res.json({ ok: true });
  });
}
