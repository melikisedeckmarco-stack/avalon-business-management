import type {
  Business,
  BusinessAppState,
  PosSale,
  QueuedPosSalePayload,
} from '../businessTypes.ts';
import type { AvalonAppState, BranchCalculatedBalances } from '../types.ts';
import { computeBranchBalances } from './balanceEngine.ts';
import { MOBILE_MONEY_PROVIDERS, BANK_AGENCY_PROVIDERS } from './formatters.ts';

const POS_OFFLINE_QUEUE_KEY = 'avalon_pos_offline_queue_v1';

export function loadPosOfflineQueue(): QueuedPosSalePayload[] {
  try {
    const raw = window.localStorage.getItem(POS_OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedPosSalePayload[]) : [];
  } catch {
    return [];
  }
}

export function savePosOfflineQueue(queue: QueuedPosSalePayload[]): void {
  try {
    window.localStorage.setItem(POS_OFFLINE_QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // Ignore storage quota errors
  }
}

export function getDateRangeBounds(
  preset: 'TODAY' | '7D' | '30D' | 'ALL' | 'CUSTOM',
  customFrom?: string,
  customTo?: string
): { startMs: number; endMs: number } {
  const now = new Date();
  const endOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    23,
    59,
    59,
    999
  ).getTime();

  if (preset === 'TODAY') {
    const start = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      0,
      0,
      0,
      0
    ).getTime();
    return { startMs: start, endMs: endOfToday };
  }
  if (preset === '7D') {
    const d = new Date(now);
    d.setDate(d.getDate() - 6);
    d.setHours(0, 0, 0, 0);
    return { startMs: d.getTime(), endMs: endOfToday };
  }
  if (preset === '30D') {
    const d = new Date(now);
    d.setDate(d.getDate() - 29);
    d.setHours(0, 0, 0, 0);
    return { startMs: d.getTime(), endMs: endOfToday };
  }
  if (preset === 'CUSTOM' && (customFrom || customTo)) {
    const startMs = customFrom
      ? new Date(`${customFrom}T00:00:00`).getTime()
      : 0;
    const endMs = customTo
      ? new Date(`${customTo}T23:59:59.999`).getTime()
      : endOfToday;
    return {
      startMs: Number.isFinite(startMs) ? startMs : 0,
      endMs: Number.isFinite(endMs) ? endMs : endOfToday,
    };
  }
  return { startMs: 0, endMs: Number.MAX_SAFE_INTEGER };
}

export function getMonthToDateBounds(): { startMs: number; endMs: number } {
  const now = new Date();
  const startMs = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0).getTime();
  const endMs = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    23,
    59,
    59,
    999
  ).getTime();
  return { startMs, endMs };
}

export function getSaleRefundedTotal(sale: PosSale): number {
  return sale.refunds.reduce((sum, r) => sum + r.refundAmountTzs, 0);
}

export function isPostedPosSale(sale: PosSale): boolean {
  return (
    sale.status === 'COMPLETED' ||
    sale.status === 'PARTIAL_REFUND' ||
    sale.status === 'REFUNDED'
  );
}

export interface BusinessMetricsSummary {
  grossSalesTzs: number;
  refundsTotalTzs: number;
  netSalesTzs: number;
  taxCollectedTzs: number;
  discountsTotalTzs: number;
  cogsTzs: number;
  grossProfitTzs: number;
  expensesTotalTzs: number;
  estimatedNetProfitTzs: number;
  receiptCount: number;
  avgTicketTzs: number;
  totalProducts: number;
  lowStockCount: number;
  outOfStockCount: number;
  stockValuationCostTzs: number;
  stockRetailValueTzs: number;
  openPosCashTzs: number;
}

export function computeBusinessMetrics(
  state: BusinessAppState,
  businessId: string | 'ALL',
  branchId: string | 'ALL',
  bounds: { startMs: number; endMs: number }
): BusinessMetricsSummary {
  const scopeProducts = state.products.filter(
    (p) => !p.archived && (businessId === 'ALL' || p.businessId === businessId)
  );
  const scopeBranches = state.branches.filter(
    (b) =>
      (businessId === 'ALL' || b.businessId === businessId) &&
      (branchId === 'ALL' || b.id === branchId)
  );
  const scopeBranchIds = new Set(scopeBranches.map((b) => b.id));

  const salesInScope = state.sales.filter((s) => {
    if (!isPostedPosSale(s)) return false;
    if (businessId !== 'ALL' && s.businessId !== businessId) return false;
    if (branchId !== 'ALL' && s.branchId !== branchId) return false;
    const ts = Date.parse(s.completedAt || s.createdAt);
    return ts >= bounds.startMs && ts <= bounds.endMs;
  });

  let grossSalesTzs = 0;
  let refundsTotalTzs = 0;
  let taxCollectedTzs = 0;
  let discountsTotalTzs = 0;
  let cogsTzs = 0;

  for (const s of salesInScope) {
    grossSalesTzs += s.totalTzs;
    const refundedAmt = getSaleRefundedTotal(s);
    refundsTotalTzs += refundedAmt;
    const keptRatio =
      s.totalTzs > 0 ? Math.max(0, s.totalTzs - refundedAmt) / s.totalTzs : 1;
    taxCollectedTzs += Math.round(s.taxTotalTzs * keptRatio);
    discountsTotalTzs += s.itemDiscountsTzs + s.receiptDiscountTzs;
    // Proportional COGS net of refunded quantities
    const activeCost = s.items.reduce((acc, li) => {
      const keptQty = Math.max(0, li.quantity - li.refundedQty);
      return acc + Math.round(li.unitCostTzs * keptQty);
    }, 0);
    cogsTzs += activeCost;
  }

  const netSalesTzs = Math.max(0, grossSalesTzs - refundsTotalTzs);
  const netExTax = Math.max(0, netSalesTzs - taxCollectedTzs);
  const grossProfitTzs = netExTax - cogsTzs;

  const expensesInScope = state.expenses.filter((e) => {
    if (businessId !== 'ALL' && e.businessId !== businessId) return false;
    if (branchId !== 'ALL' && e.branchId !== branchId) return false;
    const ts = Date.parse(e.createdAt);
    return ts >= bounds.startMs && ts <= bounds.endMs;
  });
  const expensesTotalTzs = expensesInScope.reduce((acc, e) => acc + e.amountTzs, 0);

  let lowStockCount = 0;
  let outOfStockCount = 0;
  let stockValuationCostTzs = 0;
  let stockRetailValueTzs = 0;

  for (const prod of scopeProducts) {
    if (!prod.trackStock) continue;
    const variantsOrDefault =
      prod.variants.length > 0
        ? prod.variants.map((v) => ({
            variantId: v.id as string | null,
            cost: v.costTzs,
            price: v.priceTzs,
          }))
        : [
            {
              variantId: null as string | null,
              cost: prod.purchaseCostTzs,
              price: prod.sellingPriceTzs,
            },
          ];

    for (const brId of scopeBranchIds) {
      for (const vd of variantsOrDefault) {
        const inv = state.inventory.find(
          (i) =>
            i.branchId === brId &&
            i.productId === prod.id &&
            (i.variantId || null) === vd.variantId
        );
        const qty = inv ? inv.quantityOnHand : 0;
        if (qty <= 0) {
          outOfStockCount += 1;
        } else if (qty <= prod.minStockLevel) {
          lowStockCount += 1;
        }
        if (qty > 0) {
          stockValuationCostTzs += Math.round(qty * vd.cost);
          stockRetailValueTzs += Math.round(qty * vd.price);
        }
      }
    }
  }

  const openPosCashTzs = state.shifts
    .filter(
      (sh) =>
        sh.status === 'OPEN' &&
        (businessId === 'ALL' || sh.businessId === businessId) &&
        (branchId === 'ALL' || sh.branchId === branchId)
    )
    .reduce((acc, sh) => acc + sh.expectedCashTzs, 0);

  return {
    grossSalesTzs,
    refundsTotalTzs,
    netSalesTzs,
    taxCollectedTzs,
    discountsTotalTzs,
    cogsTzs,
    grossProfitTzs,
    expensesTotalTzs,
    estimatedNetProfitTzs: grossProfitTzs - expensesTotalTzs,
    receiptCount: salesInScope.length,
    avgTicketTzs:
      salesInScope.length > 0 ? Math.round(netSalesTzs / salesInScope.length) : 0,
    totalProducts: scopeProducts.length,
    lowStockCount,
    outOfStockCount,
    stockValuationCostTzs,
    stockRetailValueTzs,
    openPosCashTzs,
  };
}

export interface ConsolidatedOverview {
  moneyServices: {
    totalCashTzs: number;
    totalMobileFloatTzs: number;
    totalBankBalanceTzs: number;
    confirmedCommissionTzs: number;
    unconfirmedEstimatedCommissionTzs: number;
    confirmedTxCount: number;
    totalVolumeTzs: number;
  };
  businesses: Array<{
    business: Business;
    metrics: BusinessMetricsSummary;
    branchCount: number;
    supplierOwedTzs: number;
  }>;
  totals: {
    posNetSalesTzs: number;
    posGrossProfitTzs: number;
    posExpensesTzs: number;
    posNetProfitTzs: number;
    posStockValuationTzs: number;
    posOpenCashTzs: number;
  };
}

export function computeConsolidatedOverview(
  moneyState: AvalonAppState,
  bizState: BusinessAppState,
  bounds: { startMs: number; endMs: number }
): ConsolidatedOverview {
  const balances: BranchCalculatedBalances[] = moneyState.branches.map((b) =>
    computeBranchBalances(b, moneyState.transactions, moneyState.floatAdjustments)
  );

  let totalCashTzs = 0;
  let totalMobileFloatTzs = 0;
  let totalBankBalanceTzs = 0;
  for (const b of balances) {
    totalCashTzs += b.currentCashTzs;
    for (const m of MOBILE_MONEY_PROVIDERS) {
      totalMobileFloatTzs += b.providers[m].currentBalanceTzs;
    }
    for (const bk of BANK_AGENCY_PROVIDERS) {
      totalBankBalanceTzs += b.providers[bk].currentBalanceTzs;
    }
  }

  const confirmedMoneyTxs = moneyState.transactions.filter((tx) => {
    if (tx.status !== 'CONFIRMED' || tx.type === 'REVERSAL') return false;
    const ts = Date.parse(tx.createdAt);
    return ts >= bounds.startMs && ts <= bounds.endMs;
  });

  const confirmedCommissionTzs = confirmedMoneyTxs.reduce(
    (acc, t) => acc + (t.confirmedProfitTzs ?? 0),
    0
  );
  const unconfirmedEstimatedCommissionTzs = confirmedMoneyTxs.reduce(
    (acc, t) =>
      acc + (t.confirmedProfitTzs === null ? t.estimatedCommissionTzs : 0),
    0
  );
  const totalVolumeTzs = confirmedMoneyTxs.reduce(
    (acc, t) => acc + t.amountTzs,
    0
  );

  const perBiz = bizState.businesses.map((business) => {
    const metrics = computeBusinessMetrics(
      bizState,
      business.id,
      'ALL',
      bounds
    );
    const branchCount = bizState.branches.filter(
      (br) => br.businessId === business.id
    ).length;
    const supplierOwedTzs = bizState.suppliers
      .filter((s) => s.businessId === business.id)
      .reduce((acc, s) => acc + s.balanceOwedTzs, 0);
    return { business, metrics, branchCount, supplierOwedTzs };
  });

  const totals = perBiz.reduce(
    (acc, item) => ({
      posNetSalesTzs: acc.posNetSalesTzs + item.metrics.netSalesTzs,
      posGrossProfitTzs: acc.posGrossProfitTzs + item.metrics.grossProfitTzs,
      posExpensesTzs: acc.posExpensesTzs + item.metrics.expensesTotalTzs,
      posNetProfitTzs: acc.posNetProfitTzs + item.metrics.estimatedNetProfitTzs,
      posStockValuationTzs:
        acc.posStockValuationTzs + item.metrics.stockValuationCostTzs,
      posOpenCashTzs: acc.posOpenCashTzs + item.metrics.openPosCashTzs,
    }),
    {
      posNetSalesTzs: 0,
      posGrossProfitTzs: 0,
      posExpensesTzs: 0,
      posNetProfitTzs: 0,
      posStockValuationTzs: 0,
      posOpenCashTzs: 0,
    }
  );

  return {
    moneyServices: {
      totalCashTzs,
      totalMobileFloatTzs,
      totalBankBalanceTzs,
      confirmedCommissionTzs,
      unconfirmedEstimatedCommissionTzs,
      confirmedTxCount: confirmedMoneyTxs.length,
      totalVolumeTzs,
    },
    businesses: perBiz,
    totals,
  };
}
