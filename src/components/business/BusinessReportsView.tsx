import React, { useEffect, useMemo, useState } from 'react';
import { Download, MessageCircle, Printer, TrendingUp } from 'lucide-react';
import type { Business, BusinessAppState, BusinessBranch } from '../../businessTypes.ts';
import { useLanguage } from '../../i18n.tsx';
import type { UserAccount } from '../../types.ts';
import { formatDateTime, formatPhoneForWhatsApp, formatTzs } from '../../utils/formatters.ts';
import {
  computeBusinessMetrics,
  getDateRangeBounds,
  getSaleRefundedTotal,
  isPostedPosSale,
} from '../../utils/posStorage.ts';
import { exportGenericCsv, loadUiSubState, saveUiSubState } from '../../utils/storage.ts';
import type { DirectMessagePayload, DirectMessageResult } from '../../utils/messagingClient.ts';
import { PrintWatcherPanel } from './PrintWatcherPanel.tsx';

interface BusinessReportsViewProps {
  user: UserAccount;
  business: Business;
  branches: BusinessBranch[];
  selectedBranchId: string;
  onSelectBranch: (id: string) => void;
  state: BusinessAppState;
  onExportAudit: (businessId: string, reportType: string, count: number) => void;
  onSendDirectMessage?: (payload: DirectMessagePayload) => Promise<DirectMessageResult>;
  authFetch?: (url: string, options?: RequestInit) => Promise<Response>;
}

type ReportTab =
  | 'SUMMARY'
  | 'BY_PRODUCT'
  | 'BY_CATEGORY'
  | 'BY_EMPLOYEE'
  | 'BY_STORE'
  | 'BY_PAYMENT'
  | 'TAX_REFUNDS'
  | 'PROFIT_COGS'
  | 'INVENTORY'
  | 'STOCK_VELOCITY'
  | 'OPERATIONS'
  | 'PRINT_WATCHER';

export const BusinessReportsView: React.FC<BusinessReportsViewProps> = ({
  user,
  business,
  branches,
  selectedBranchId,
  onSelectBranch,
  state,
  onExportAudit,
  onSendDirectMessage,
  authFetch,
}) => {
  const { t } = useLanguage();
  const canExport =
    user.role === 'OWNER' ||
    user.role === 'AUDITOR' ||
    user.role === 'BUSINESS_MANAGER' ||
    Boolean(user.permissions?.canExportReports);
  const canViewCost =
    user.role === 'OWNER' ||
    user.role === 'AUDITOR' ||
    user.role === 'BUSINESS_MANAGER' ||
    Boolean(user.permissions?.canViewCostAndProfit);

  const bizRepUiKey = `biz_reports_ui:${user.id}:${business.id}`;
  const [reportTab, setReportTab] = useState<ReportTab>(() => {
    const saved = loadUiSubState<{ reportTab?: ReportTab }>(bizRepUiKey, {});
    return saved.reportTab || 'SUMMARY';
  });
  useEffect(() => {
    saveUiSubState(bizRepUiKey, { reportTab });
  }, [bizRepUiKey, reportTab]);
  const [preset, setPreset] = useState<'TODAY' | '7D' | '30D' | 'ALL' | 'CUSTOM'>('30D');
  const [profitGranularity, setProfitGranularity] = useState<'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'>('DAILY');
  const [velocityFilter, setVelocityFilter] = useState<'ALL' | 'FAST' | 'SLOW_30' | 'DEAD_60'>('ALL');
  const [sendingZReport, setSendingZReport] = useState(false);
  const [zReportNotice, setZReportNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
    fallbackUrl?: string;
  } | null>(null);
  const [customFrom, setCustomFrom] = useState(
    new Date(Date.now() - 29 * 86400_000).toISOString().slice(0, 10)
  );
  const [customTo, setCustomTo] = useState(new Date().toISOString().slice(0, 10));

  const bounds = useMemo(
    () => getDateRangeBounds(preset, customFrom, customTo),
    [preset, customFrom, customTo]
  );

  const metrics = useMemo(
    () => computeBusinessMetrics(state, business.id, selectedBranchId, bounds),
    [state, business.id, selectedBranchId, bounds]
  );

  const salesInScope = useMemo(() => {
    return state.sales.filter((s) => {
      if (!isPostedPosSale(s)) return false;
      if (s.businessId !== business.id) return false;
      if (selectedBranchId !== 'ALL' && s.branchId !== selectedBranchId) return false;
      const ts = Date.parse(s.completedAt || s.createdAt);
      return ts >= bounds.startMs && ts <= bounds.endMs;
    });
  }, [state.sales, business.id, selectedBranchId, bounds]);

  const branchNameMap = useMemo(
    () => new Map(branches.map((b) => [b.id, b.name])),
    [branches]
  );

  // All posted sales & expenses in business/branch scope (for Daily/Weekly/Monthly/Yearly profit summaries)
  const allSalesInScope = useMemo(() => {
    return state.sales.filter((s) => {
      if (!isPostedPosSale(s)) return false;
      if (s.businessId !== business.id) return false;
      if (selectedBranchId !== 'ALL' && s.branchId !== selectedBranchId) return false;
      return true;
    });
  }, [state.sales, business.id, selectedBranchId]);

  const allExpensesInScope = useMemo(() => {
    return state.expenses.filter((e) => {
      if (e.businessId !== business.id) return false;
      if (selectedBranchId !== 'ALL' && e.branchId !== selectedBranchId) return false;
      return true;
    });
  }, [state.expenses, business.id, selectedBranchId]);

  // Quick KPI summaries: Today, This Week, This Month, This Year
  const periodQuickTotals = useMemo(() => {
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const dayOfWeek = (now.getDay() + 6) % 7; // Monday = 0
    const startOfWeek = startOfDay - dayOfWeek * 86_400_000;
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const startOfYear = new Date(now.getFullYear(), 0, 1).getTime();
    const endNow = Date.now() + 86_400_000;

    return {
      today: computeBusinessMetrics(state, business.id, selectedBranchId, { startMs: startOfDay, endMs: endNow }),
      week: computeBusinessMetrics(state, business.id, selectedBranchId, { startMs: startOfWeek, endMs: endNow }),
      month: computeBusinessMetrics(state, business.id, selectedBranchId, { startMs: startOfMonth, endMs: endNow }),
      year: computeBusinessMetrics(state, business.id, selectedBranchId, { startMs: startOfYear, endMs: endNow }),
    };
  }, [state, business.id, selectedBranchId]);

  // Profit trend rows grouped by Daily / Weekly / Monthly / Yearly
  const periodTrendRows = useMemo(() => {
    const bucketKey = (iso: string): { key: string; label: string } => {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return { key: 'unknown', label: 'Unknown' };
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      if (profitGranularity === 'YEARLY') {
        return { key: `${y}`, label: `${y}` };
      }
      if (profitGranularity === 'MONTHLY') {
        const monthName = d.toLocaleString('en-GB', { month: 'short', year: 'numeric' });
        return { key: `${y}-${m}`, label: monthName };
      }
      if (profitGranularity === 'WEEKLY') {
        const start = new Date(y, d.getMonth(), d.getDate());
        const offset = (start.getDay() + 6) % 7;
        start.setDate(start.getDate() - offset);
        const wy = start.getFullYear();
        const wm = String(start.getMonth() + 1).padStart(2, '0');
        const wd = String(start.getDate()).padStart(2, '0');
        return { key: `${wy}-${wm}-${wd}`, label: `Wiki ${wd}/${wm}/${wy}` };
      }
      return { key: `${y}-${m}-${day}`, label: `${day}/${m}/${y}` };
    };

    const map = new Map<
      string,
      { key: string; label: string; receipts: number; netSales: number; tax: number; cogs: number; expenses: number; commissions: number }
    >();

    for (const s of allSalesInScope) {
      const { key, label } = bucketKey(s.completedAt || s.createdAt);
      const refundedAmt = getSaleRefundedTotal(s);
      const keptRatio = s.totalTzs > 0 ? Math.max(0, s.totalTzs - refundedAmt) / s.totalTzs : 1;
      const netSale = Math.max(0, s.totalTzs - refundedAmt);
      const tax = Math.round(s.taxTotalTzs * keptRatio);
      const cogs = s.items.reduce((acc, li) => acc + Math.round(li.unitCostTzs * Math.max(0, li.quantity - li.refundedQty)), 0);
      const commissions = Math.round((s.totalStaffCommissionTzs || 0) * keptRatio);
      const prev = map.get(key) || { key, label, receipts: 0, netSales: 0, tax: 0, cogs: 0, expenses: 0, commissions: 0 };
      prev.receipts += 1;
      prev.netSales += netSale;
      prev.tax += tax;
      prev.cogs += cogs;
      prev.commissions += commissions;
      map.set(key, prev);
    }

    for (const e of allExpensesInScope) {
      const { key, label } = bucketKey(e.createdAt);
      const prev = map.get(key) || { key, label, receipts: 0, netSales: 0, tax: 0, cogs: 0, expenses: 0, commissions: 0 };
      prev.expenses += e.amountTzs;
      map.set(key, prev);
    }

    const rows = [...map.values()]
      .sort((a, b) => b.key.localeCompare(a.key))
      .map((r) => {
        const netExTax = Math.max(0, r.netSales - r.tax);
        const grossProfit = netExTax - r.cogs;
        const netProfit = grossProfit - r.expenses - r.commissions;
        const marginPct = netExTax > 0 ? Math.round((grossProfit / netExTax) * 1000) / 10 : 0;
        return { ...r, grossProfit, netProfit, marginPct };
      });
    const maxItems = profitGranularity === 'DAILY' ? 31 : profitGranularity === 'WEEKLY' ? 16 : profitGranularity === 'MONTHLY' ? 24 : 10;
    return rows.slice(0, maxItems);
  }, [allSalesInScope, allExpensesInScope, profitGranularity]);

  // Sales & Profit by Product (including unit cost, unit selling price, profit per unit, margin %)
  const byProductRows = useMemo(() => {
    const map = new Map<
      string,
      { productId: string; name: string; sku: string; qty: number; netRevenue: number; cogs: number }
    >();
    for (const s of salesInScope) {
      for (const li of s.items) {
        const netQty = Math.max(0, li.quantity - li.refundedQty);
        if (netQty <= 0) continue;
        const rev = Math.round((li.lineTotalTzs / li.quantity) * netQty);
        const cost = Math.round(li.unitCostTzs * netQty);
        const prev = map.get(li.productId);
        if (prev) {
          prev.qty += netQty;
          prev.netRevenue += rev;
          prev.cogs += cost;
        } else {
          map.set(li.productId, {
            productId: li.productId,
            name: li.productName,
            sku: li.sku,
            qty: netQty,
            netRevenue: rev,
            cogs: cost,
          });
        }
      }
    }
    return [...map.values()]
      .map((r) => {
        const profit = r.netRevenue - r.cogs;
        const avgSell = r.qty > 0 ? Math.round(r.netRevenue / r.qty) : 0;
        const avgCost = r.qty > 0 ? Math.round(r.cogs / r.qty) : 0;
        const profitPerUnit = avgSell - avgCost;
        const marginPct = r.netRevenue > 0 ? Math.round((profit / r.netRevenue) * 1000) / 10 : 0;
        return { ...r, profit, avgSell, avgCost, profitPerUnit, marginPct };
      })
      .sort((a, b) => b.profit - a.profit);
  }, [salesInScope]);

  // Sales by Category
  const byCategoryRows = useMemo(() => {
    const pCat = new Map(
      state.products.filter((p) => p.businessId === business.id).map((p) => [p.id, p.categoryId])
    );
    const cName = new Map(
      state.categories.filter((c) => c.businessId === business.id).map((c) => [c.id, c.name])
    );
    const map = new Map<string, { category: string; units: number; netRevenue: number }>();
    for (const s of salesInScope) {
      for (const li of s.items) {
        const netQty = Math.max(0, li.quantity - li.refundedQty);
        if (netQty <= 0) continue;
        const cat = cName.get(pCat.get(li.productId) || '') || 'General';
        const rev = Math.round((li.lineTotalTzs / li.quantity) * netQty);
        const prev = map.get(cat);
        if (prev) {
          prev.units += netQty;
          prev.netRevenue += rev;
        } else {
          map.set(cat, { category: cat, units: netQty, netRevenue: rev });
        }
      }
    }
    return [...map.values()].sort((a, b) => b.netRevenue - a.netRevenue);
  }, [salesInScope, state.products, state.categories, business.id]);

  // Sales by Employee
  const byEmployeeRows = useMemo(() => {
    const map = new Map<
      string,
      { name: string; receipts: number; netSales: number; refunds: number }
    >();
    for (const s of salesInScope) {
      const ref = getSaleRefundedTotal(s);
      const net = Math.max(0, s.totalTzs - ref);
      const prev = map.get(s.cashierUserId);
      if (prev) {
        prev.receipts += 1;
        prev.netSales += net;
        prev.refunds += ref;
      } else {
        map.set(s.cashierUserId, {
          name: s.cashierName,
          receipts: 1,
          netSales: net,
          refunds: ref,
        });
      }
    }
    return [...map.values()].sort((a, b) => b.netSales - a.netSales);
  }, [salesInScope]);

  // Stylist / Service Staff Commissions Breakdown
  const staffCommissionRows = useMemo(() => {
    const map = new Map<
      string,
      { staffName: string; servicesCount: number; grossServiceSalesTzs: number; commissionTzs: number; ownerRetainedTzs: number }
    >();
    for (const s of salesInScope) {
      const refundedAmt = getSaleRefundedTotal(s);
      const saleKeptRatio = s.totalTzs > 0 ? Math.max(0, s.totalTzs - refundedAmt) / s.totalTzs : 1;
      for (const li of s.items) {
        const netQty = Math.max(0, li.quantity - li.refundedQty);
        if (netQty <= 0) continue;
        const lineComm = Math.round((li.staffCommissionTzs || 0) * (li.quantity > 0 ? netQty / li.quantity : 1) * saleKeptRatio);
        if (lineComm <= 0 && !li.serviceStaffUserId && !li.serviceStaffName) continue;
        const key = li.serviceStaffUserId || li.serviceStaffName || 'unassigned';
        const staffName = li.serviceStaffName || t('Mhudumu (Hajatajwa)', 'Unassigned Staff');
        const lineRev = Math.round((li.lineTotalTzs / (li.quantity || 1)) * netQty * saleKeptRatio);
        const ownerPortion = Math.max(0, lineRev - lineComm);
        const prev = map.get(key) || {
          staffName,
          servicesCount: 0,
          grossServiceSalesTzs: 0,
          commissionTzs: 0,
          ownerRetainedTzs: 0,
        };
        prev.servicesCount += netQty;
        prev.grossServiceSalesTzs += lineRev;
        prev.commissionTzs += lineComm;
        prev.ownerRetainedTzs += ownerPortion;
        map.set(key, prev);
      }
    }
    return [...map.values()].sort((a, b) => b.commissionTzs - a.commissionTzs);
  }, [salesInScope, t]);

  // Sales by Store
  const byStoreRows = useMemo(() => {
    return branches.map((b) => {
      const m = computeBusinessMetrics(state, business.id, b.id, bounds);
      return { branch: b, metrics: m };
    });
  }, [branches, state, business.id, bounds]);

  // Sales by Payment Method
  const byPaymentRows = useMemo(() => {
    const map = new Map<string, { method: string; count: number; totalTzs: number }>();
    for (const s of salesInScope) {
      for (const pay of s.payments) {
        const prev = map.get(pay.method);
        if (prev) {
          prev.count += 1;
          prev.totalTzs += pay.amountTzs;
        } else {
          map.set(pay.method, { method: pay.method, count: 1, totalTzs: pay.amountTzs });
        }
      }
    }
    return [...map.values()].sort((a, b) => b.totalTzs - a.totalTzs);
  }, [salesInScope]);

  // Fast-Moving vs Slow-Moving / Dead Stock (30 & 60 days)
  const stockVelocityRows = useMemo(() => {
    const nowMs = Date.now();
    const cut30Ms = nowMs - 30 * 86_400_000;
    const cut60Ms = nowMs - 60 * 86_400_000;

    const invByProduct = new Map<string, number>();
    for (const inv of state.inventory) {
      if (inv.businessId !== business.id) continue;
      if (selectedBranchId !== 'ALL' && inv.branchId !== selectedBranchId) continue;
      invByProduct.set(
        inv.productId,
        (invByProduct.get(inv.productId) || 0) + Number(inv.quantityOnHand || 0)
      );
    }

    const salesStats = new Map<
      string,
      { sold30d: number; sold60d: number; rev30d: number; cogs30d: number; lastSaleMs: number | null }
    >();
    for (const s of allSalesInScope) {
      const ts = Date.parse(s.completedAt || s.createdAt);
      if (!Number.isFinite(ts)) continue;
      for (const li of s.items) {
        const netQty = Math.max(0, li.quantity - li.refundedQty);
        if (netQty <= 0) continue;
        const prev = salesStats.get(li.productId) || {
          sold30d: 0,
          sold60d: 0,
          rev30d: 0,
          cogs30d: 0,
          lastSaleMs: null,
        };
        if (prev.lastSaleMs === null || ts > prev.lastSaleMs) {
          prev.lastSaleMs = ts;
        }
        if (ts >= cut60Ms) {
          prev.sold60d += netQty;
        }
        if (ts >= cut30Ms) {
          prev.sold30d += netQty;
          prev.rev30d += Math.round((li.lineTotalTzs / li.quantity) * netQty);
          prev.cogs30d += Math.round(li.unitCostTzs * netQty);
        }
        salesStats.set(li.productId, prev);
      }
    }

    return state.products
      .filter((p) => p.businessId === business.id && !p.archived)
      .map((p) => {
        const onHandQty = invByProduct.get(p.id) || 0;
        const st = salesStats.get(p.id) || {
          sold30d: 0,
          sold60d: 0,
          rev30d: 0,
          cogs30d: 0,
          lastSaleMs: null,
        };
        const profit30d = st.rev30d - st.cogs30d;
        const lockedCapitalTzs = Math.round(Math.max(0, onHandQty) * p.purchaseCostTzs);
        const daysSinceLastSale =
          st.lastSaleMs !== null ? Math.max(0, Math.floor((nowMs - st.lastSaleMs) / 86_400_000)) : null;

        let velocityStatus: 'FAST' | 'NORMAL' | 'SLOW_30' | 'DEAD_60' = 'NORMAL';
        if (st.sold30d >= 5) {
          velocityStatus = 'FAST';
        } else if (onHandQty > 0 && st.sold60d === 0) {
          velocityStatus = 'DEAD_60';
        } else if (onHandQty > 0 && st.sold30d === 0) {
          velocityStatus = 'SLOW_30';
        } else if (st.sold30d > 0) {
          velocityStatus = 'FAST';
        }

        return {
          productId: p.id,
          name: p.name,
          sku: p.sku,
          uom: p.unitOfMeasure,
          onHandQty,
          sold30d: st.sold30d,
          sold60d: st.sold60d,
          rev30d: st.rev30d,
          profit30d,
          lockedCapitalTzs,
          daysSinceLastSale,
          velocityStatus,
        };
      });
  }, [state.products, state.inventory, allSalesInScope, business.id, selectedBranchId]);

  const velocitySummary = useMemo(() => {
    const fastRows = stockVelocityRows.filter((r) => r.sold30d > 0);
    const slow30Rows = stockVelocityRows.filter((r) => r.onHandQty > 0 && r.sold30d === 0 && r.sold60d > 0);
    const dead60Rows = stockVelocityRows.filter((r) => r.onHandQty > 0 && r.sold60d === 0);
    return {
      fastCount: fastRows.length,
      fastRev30d: fastRows.reduce((s, r) => s + r.rev30d, 0),
      slow30Count: slow30Rows.length,
      slow30Capital: slow30Rows.reduce((s, r) => s + r.lockedCapitalTzs, 0),
      dead60Count: dead60Rows.length,
      dead60Capital: dead60Rows.reduce((s, r) => s + r.lockedCapitalTzs, 0),
    };
  }, [stockVelocityRows]);

  const visibleVelocityRows = useMemo(() => {
    const filtered = stockVelocityRows.filter((r) => {
      if (velocityFilter === 'FAST') return r.sold30d > 0;
      if (velocityFilter === 'SLOW_30') return r.onHandQty > 0 && r.sold30d === 0;
      if (velocityFilter === 'DEAD_60') return r.onHandQty > 0 && r.sold60d === 0;
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (velocityFilter === 'SLOW_30' || velocityFilter === 'DEAD_60') {
        return b.lockedCapitalTzs - a.lockedCapitalTzs;
      }
      if (b.sold30d !== a.sold30d) return b.sold30d - a.sold30d;
      return b.lockedCapitalTzs - a.lockedCapitalTzs;
    });
  }, [stockVelocityRows, velocityFilter]);

  const handleExportCurrentCsv = () => {
    if (!canExport) return;
    let headers: string[] = [];
    let rows: Array<Array<string | number>> = [];

    if (reportTab === 'BY_PRODUCT' || reportTab === 'PROFIT_COGS') {
      headers = [
        'SKU',
        'Product',
        'Units Sold',
        'Net Revenue (TZS)',
        ...(canViewCost ? ['Avg Cost/Unit', 'Avg Price/Unit', 'Profit/Unit', 'COGS (TZS)', 'Total Profit (TZS)', 'Margin %'] : []),
      ];
      rows = byProductRows.map((r) => [
        r.sku,
        r.name,
        r.qty,
        r.netRevenue,
        ...(canViewCost ? [r.avgCost, r.avgSell, r.profitPerUnit, r.cogs, r.profit, r.marginPct] : []),
      ]);
    } else if (reportTab === 'BY_CATEGORY') {
      headers = ['Category', 'Units', 'Net Revenue (TZS)'];
      rows = byCategoryRows.map((r) => [r.category, r.units, r.netRevenue]);
    } else if (reportTab === 'BY_EMPLOYEE') {
      headers = ['Employee', 'Receipts', 'Refunds (TZS)', 'Net Sales (TZS)'];
      rows = byEmployeeRows.map((r) => [r.name, r.receipts, r.refunds, r.netSales]);
    } else if (reportTab === 'BY_STORE') {
      headers = [
        'Store',
        'Receipts',
        'Net Sales (TZS)',
        ...(canViewCost ? ['Gross Profit (TZS)', 'Est. Net Profit (TZS)'] : []),
      ];
      rows = byStoreRows.map((r) => [
        r.branch.name,
        r.metrics.receiptCount,
        r.metrics.netSalesTzs,
        ...(canViewCost ? [r.metrics.grossProfitTzs, r.metrics.estimatedNetProfitTzs] : []),
      ]);
    } else if (reportTab === 'BY_PAYMENT') {
      headers = ['Payment Method', 'Entries', 'Amount Tendered (TZS)'];
      rows = byPaymentRows.map((r) => [r.method, r.count, r.totalTzs]);
    } else if (reportTab === 'STOCK_VELOCITY') {
      headers = [
        'SKU',
        'Bidhaa',
        'Stoo Iliyopo',
        'Iliuzwa (30d)',
        'Iliuzwa (60d)',
        'Mapato (30d)',
        ...(canViewCost ? ['Faida (30d)', 'Mtaji Uliolala (TZS)'] : []),
        'Siku Bila Mauzo',
        'Hali ya Mzunguko',
      ];
      rows = visibleVelocityRows.map((r) => [
        r.sku,
        r.name,
        r.onHandQty,
        r.sold30d,
        r.sold60d,
        r.rev30d,
        ...(canViewCost ? [r.profit30d, r.lockedCapitalTzs] : []),
        r.daysSinceLastSale !== null ? r.daysSinceLastSale : 'Haijauzwa',
        r.velocityStatus,
      ]);
    } else {
      headers = [
        'Receipt #',
        'Date',
        'Store',
        'Cashier',
        'Status',
        'Discounts (TZS)',
        'Tax (TZS)',
        'Total (TZS)',
        'Refunded (TZS)',
      ];
      rows = salesInScope.map((s) => [
        s.receiptNumber,
        s.completedAt || s.createdAt,
        branchNameMap.get(s.branchId) || s.branchId,
        s.cashierName,
        s.status,
        s.itemDiscountsTzs + s.receiptDiscountTzs,
        s.taxTotalTzs,
        s.totalTzs,
        getSaleRefundedTotal(s),
      ]);
    }

    exportGenericCsv(headers, rows, `${business.code.toLowerCase()}-${reportTab.toLowerCase()}`);
    onExportAudit(business.id, reportTab, rows.length);
  };

  const handleExportPeriodProfitCsv = () => {
    if (!canExport || !canViewCost) return;
    const headers = ['Period', 'Receipts', 'Net Sales (TZS)', 'COGS (TZS)', 'Gross Profit (TZS)', 'Expenses (TZS)', 'Staff Commissions (TZS)', 'Net Profit (TZS)', 'Margin %'];
    const rows = periodTrendRows.map((r) => [
      r.label, r.receipts, r.netSales, r.cogs, r.grossProfit, r.expenses, r.commissions, r.netProfit, r.marginPct,
    ]);
    exportGenericCsv(headers, rows, `${business.code.toLowerCase()}-profit-${profitGranularity.toLowerCase()}`);
    onExportAudit(business.id, `PROFIT_${profitGranularity}`, rows.length);
  };

  const handleSendDailyWhatsAppReport = async () => {
    const todayM = periodQuickTotals.today;
    const weekM = periodQuickTotals.week;
    const monthM = periodQuickTotals.month;
    const ownerPhone = user.phone || '0613601119';
    const body = [
      `AVALON RIPOTI YA FAIDA (${business.name})`,
      `Tarehe: ${new Date().toLocaleDateString('en-GB')}`,
      `--- LEO ---`,
      `Risiti: ${todayM.receiptCount}`,
      `Mauzo Halisi: ${formatTzs(todayM.netSalesTzs)}`,
      `Gharama (COGS): ${formatTzs(todayM.cogsTzs)}`,
      `Faida Ghafi: ${formatTzs(todayM.grossProfitTzs)}`,
      `Matumizi: ${formatTzs(todayM.expensesTotalTzs)}`,
      ...(todayM.staffCommissionsTotalTzs > 0
        ? [`Mgao Wasusi/Wafanyakazi: ${formatTzs(todayM.staffCommissionsTotalTzs)}`]
        : []),
      `FAIDA HALISI LEO: ${formatTzs(todayM.estimatedNetProfitTzs)}`,
      `--- MUHTASARI ---`,
      `Faida Wiki Hii: ${formatTzs(weekM.estimatedNetProfitTzs)}`,
      `Faida Mwezi Huu: ${formatTzs(monthM.estimatedNetProfitTzs)}`,
    ].join('\n');

    setSendingZReport(true);
    setZReportNotice(null);
    try {
      if (onSendDirectMessage) {
        const res = await onSendDirectMessage({
          channel: 'WHATSAPP',
          recipient: ownerPhone,
          subject: `Ripoti ya Faida ${business.name}`,
          body,
        });
        if (res.ok) {
          setZReportNotice({
            type: 'ok',
            text:
              res.mode === 'SENT'
                ? t('Ripoti ya faida ya leo imetumwa WhatsApp moja kwa moja!', 'Daily profit report sent via WhatsApp!')
                : t('Ripoti imewekwa kwenye foleni ya WhatsApp (Outbox).', 'Daily profit report queued in WhatsApp outbox.'),
          });
          return;
        }
      }
      const waUrl = `https://wa.me/${formatPhoneForWhatsApp(ownerPhone)}?text=${encodeURIComponent(body)}`;
      setZReportNotice({
        type: 'ok',
        text: t('Bonyeza kiungo hapa chini kufungua WhatsApp na ripoti yako ya faida.', 'Click the link below to open WhatsApp with your profit report.'),
        fallbackUrl: waUrl,
      });
    } finally {
      setSendingZReport(false);
    }
  };

  const REPORT_TABS: Array<{ id: ReportTab; label: string; hide?: boolean }> = [
    { id: 'SUMMARY', label: t('1. Muhtasari wa Mauzo', '1. Sales Summary') },
    { id: 'BY_PRODUCT', label: t('2. Kwa Bidhaa', '2. By Product') },
    { id: 'BY_CATEGORY', label: t('3. Kwa Kategoria', '3. By Category') },
    { id: 'BY_EMPLOYEE', label: t('4. Kwa Mfanyakazi', '4. By Employee') },
    { id: 'BY_STORE', label: t('5. Kwa Duka', '5. By Store') },
    { id: 'BY_PAYMENT', label: t('6. Njia za Malipo', '6. Payment Methods') },
    { id: 'TAX_REFUNDS', label: t('7. Punguzo/Kodi/Marejesho', '7. Discounts/Tax/Refunds') },
    { id: 'PROFIT_COGS', label: t('8. Faida Ghafi & Gharama', '8. Gross Profit & COGS'), hide: !canViewCost },
    { id: 'INVENTORY', label: t('9. Thamani ya Stoo', '9. Inventory Valuation') },
    { id: 'STOCK_VELOCITY', label: t('10. Mzunguko (Fast vs Slow)', '10. Fast vs Slow Stock') },
    { id: 'OPERATIONS', label: t('11. PO, Wateja & Zamu', '11. POs, Customers & Shifts') },
    { id: 'PRINT_WATCHER', label: t('12. Print Watcher (PC)', '12. Print Watcher (PC)'), hide: !canViewCost },
  ];

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 no-print">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-royal-950">
            {t('Ripoti za Biashara', 'Business Reports')} · {business.name}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            {t(
              'Ripoti zilizotengwa za mauzo, gharama ya bidhaa (COGS), kodi, stoo na uendeshaji.',
              'Isolated business sales, COGS, tax, inventory, and operational reporting.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t('Chuja tawi la ripoti', 'Filter report branch')}
            value={selectedBranchId}
            onChange={(e) => onSelectBranch(e.target.value)}
            className="h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold"
          >
            <option value="ALL">{t(`Maduka Yote (${branches.length})`, `All Stores (${branches.length})`)}</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          <select
            aria-label={t('Kipindi cha tarehe', 'Date preset')}
            value={preset}
            onChange={(e) =>
              setPreset(e.target.value as 'TODAY' | '7D' | '30D' | 'ALL' | 'CUSTOM')
            }
            className="h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold"
          >
            <option value="TODAY">{t('Leo', 'Today')}</option>
            <option value="7D">{t('Siku 7 Zilizopita', 'Last 7 Days')}</option>
            <option value="30D">{t('Siku 30 Zilizopita', 'Last 30 Days')}</option>
            <option value="ALL">{t('Muda Wote', 'All Time')}</option>
            <option value="CUSTOM">{t('Tarehe Maalum', 'Custom Range')}</option>
          </select>

          {canExport && (
            <button
              type="button"
              onClick={handleExportCurrentCsv}
              className="min-h-[40px] px-3.5 rounded-xl bg-royal-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-amber-400" />
              <span>{t('Pakua CSV', 'Export CSV')}</span>
            </button>
          )}
          {canViewCost && (
            <button
              type="button"
              disabled={sendingZReport}
              onClick={() => void handleSendDailyWhatsAppReport()}
              className="min-h-[40px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>{sendingZReport ? t('Inatuma...', 'Sending...') : t('Tuma Faida WhatsApp', 'WhatsApp Z-Report')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{t('Chapisha', 'Print')}</span>
          </button>
        </div>
      </div>

      {zReportNotice && (
        <div
          className={`rounded-xl px-4 py-2.5 text-xs font-semibold flex flex-wrap items-center justify-between gap-2 no-print ${
            zReportNotice.type === 'ok'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : 'bg-red-50 border border-red-200 text-red-800'
          }`}
        >
          <span>{zReportNotice.text}</span>
          {zReportNotice.fallbackUrl && (
            <a
              href={zReportNotice.fallbackUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1 rounded-lg bg-emerald-600 text-white font-bold hover:bg-emerald-700"
            >
              {t('Fungua WhatsApp', 'Open WhatsApp')}
            </a>
          )}
        </div>
      )}

      {preset === 'CUSTOM' && (
        <div className="flex flex-wrap gap-3 bg-white border border-slate-200 rounded-xl p-3 text-xs no-print">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-600">{t('Kuanzia:', 'From:')}</span>
            <input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="h-9 px-2 rounded-lg border border-slate-200"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-600">{t('Hadi:', 'To:')}</span>
            <input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="h-9 px-2 rounded-lg border border-slate-200"
            />
          </div>
        </div>
      )}

      {/* 10 Report Switcher */}
      <div className="flex flex-wrap gap-1.5 no-print">
        {REPORT_TABS.filter((tab) => !tab.hide).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setReportTab(tab.id)}
            className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
              reportTab === tab.id
                ? 'bg-amber-400 text-royal-950'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Report Body */}
      {reportTab === 'SUMMARY' && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500">{t('Mauzo Ghafi', 'Gross Sales')}</div>
            <div className="mt-1 font-display text-xl font-bold text-royal-950 tabular-nums">
              {formatTzs(metrics.grossSalesTzs)}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500">{t('Marejesho', 'Refunds')}</div>
            <div className="mt-1 font-display text-xl font-bold text-red-700 tabular-nums">
              {formatTzs(metrics.refundsTotalTzs)}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500">{t('Mauzo Halisi', 'Net Sales')}</div>
            <div className="mt-1 font-display text-xl font-bold text-emerald-700 tabular-nums">
              {formatTzs(metrics.netSalesTzs)}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500">{t('Risiti & Wastani wa Risiti', 'Receipts & Avg Ticket')}</div>
            <div className="mt-1 font-display text-lg font-bold text-royal-950 tabular-nums">
              {metrics.receiptCount} · {formatTzs(metrics.avgTicketTzs)}
            </div>
          </div>
        </div>
      )}

      {reportTab === 'BY_PRODUCT' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                  <th className="py-3 px-4">{t('Bidhaa', 'Product')}</th>
                  <th className="py-3 px-4 text-right">{t('Idadi', 'Units')}</th>
                  {canViewCost && <th className="py-3 px-4 text-right">{t('Bei Kununua/1', 'Avg Cost/1')}</th>}
                  <th className="py-3 px-4 text-right">{t('Bei Kuuzia/1', 'Avg Sell/1')}</th>
                  {canViewCost && <th className="py-3 px-4 text-right">{t('Faida/1', 'Profit/1')}</th>}
                  <th className="py-3 px-4 text-right">{t('Mapato Halisi', 'Net Revenue')}</th>
                  {canViewCost && <th className="py-3 px-4 text-right">{t('Faida Jumla', 'Total Profit')}</th>}
                  {canViewCost && <th className="py-3 px-4 text-right">{t('Margin', 'Margin')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {byProductRows.map((r) => (
                  <tr key={r.productId}>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-royal-950">{r.name}</div>
                      <div className="text-[11px] font-mono text-slate-500">{r.sku}</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{r.qty}</td>
                    {canViewCost && (
                      <td className="py-3 px-4 text-right font-mono text-slate-600 tabular-nums">
                        {formatTzs(r.avgCost)}
                      </td>
                    )}
                    <td className="py-3 px-4 text-right font-mono text-slate-800 tabular-nums">
                      {formatTzs(r.avgSell)}
                    </td>
                    {canViewCost && (
                      <td className="py-3 px-4 text-right font-mono font-semibold text-emerald-700 tabular-nums">
                        {formatTzs(r.profitPerUnit)}
                      </td>
                    )}
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">
                      {formatTzs(r.netRevenue)}
                    </td>
                    {canViewCost && (
                      <td className="py-3 px-4 text-right font-mono font-bold text-emerald-700 tabular-nums">
                        {formatTzs(r.profit)}
                      </td>
                    )}
                    {canViewCost && (
                      <td className="py-3 px-4 text-right font-mono font-semibold text-royal-900 tabular-nums">
                        {r.marginPct}%
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {reportTab === 'BY_CATEGORY' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                  <th className="py-3 px-4">{t('Kategoria', 'Category')}</th>
                  <th className="py-3 px-4 text-right">{t('Idadi', 'Units')}</th>
                  <th className="py-3 px-4 text-right">{t('Mapato Halisi', 'Net Revenue')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {byCategoryRows.map((r) => (
                  <tr key={r.category}>
                    <td className="py-3 px-4 font-semibold text-royal-950">{r.category}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{r.units}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">
                      {formatTzs(r.netRevenue)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {reportTab === 'BY_EMPLOYEE' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                    <th className="py-3 px-4">{t('Mfanyakazi (Keshia)', 'Employee (Cashier)')}</th>
                    <th className="py-3 px-4 text-right">{t('Risiti', 'Receipts')}</th>
                    <th className="py-3 px-4 text-right">{t('Marejesho', 'Refunds')}</th>
                    <th className="py-3 px-4 text-right">{t('Mauzo Halisi', 'Net Sales')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {byEmployeeRows.map((r) => (
                    <tr key={r.name}>
                      <td className="py-3 px-4 font-semibold text-royal-950">{r.name}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">{r.receipts}</td>
                      <td className="py-3 px-4 text-right font-mono text-red-700 tabular-nums">
                        {formatTzs(r.refunds)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">
                        {formatTzs(r.netSales)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {(staffCommissionRows.length > 0 || business.industry === 'SALON') && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-royal-950">
                    {t('Mgao wa Kamisheni za Wasusi / Watoa Huduma', 'Stylist / Service Staff Commission Split')}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {t(
                      'Mgawanyo wa mapato ya huduma kati ya msusi/mhudumu na sehemu inayobaki kwa mmiliki.',
                      'Breakdown of service revenue between assigned staff commissions and owner share.'
                    )}
                  </p>
                </div>
                <div className="text-right font-mono text-xs font-bold text-amber-800 tabular-nums">
                  {t('Jumla ya Mgao:', 'Total Comm.:')} {formatTzs(metrics.staffCommissionsTotalTzs)}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs tabular-nums">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                      <th className="py-3 px-4">{t('Msusi / Mhudumu', 'Stylist / Staff')}</th>
                      <th className="py-3 px-4 text-right">{t('Huduma', 'Services')}</th>
                      <th className="py-3 px-4 text-right">{t('Mauzo ya Huduma', 'Service Sales')}</th>
                      <th className="py-3 px-4 text-right">{t('Mgao wa Mfanyakazi', 'Staff Commission')}</th>
                      <th className="py-3 px-4 text-right">{t('Baki ya Mmiliki', 'Owner Share')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {staffCommissionRows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          {t('Hakuna mgao wa kamisheni uliorekodiwa kwenye kipindi hiki.', 'No staff service commissions recorded in this period.')}
                        </td>
                      </tr>
                    ) : (
                      staffCommissionRows.map((row) => (
                        <tr key={row.staffName}>
                          <td className="py-2.5 px-4 font-semibold text-royal-950">{row.staffName}</td>
                          <td className="py-2.5 px-4 text-right font-mono">{row.servicesCount}</td>
                          <td className="py-2.5 px-4 text-right font-mono">{formatTzs(row.grossServiceSalesTzs)}</td>
                          <td className="py-2.5 px-4 text-right font-mono font-bold text-amber-800">{formatTzs(row.commissionTzs)}</td>
                          <td className="py-2.5 px-4 text-right font-mono font-bold text-emerald-700">{formatTzs(row.ownerRetainedTzs)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {reportTab === 'BY_STORE' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                  <th className="py-3 px-4">{t('Duka', 'Store')}</th>
                  <th className="py-3 px-4 text-right">{t('Risiti', 'Receipts')}</th>
                  <th className="py-3 px-4 text-right">{t('Mauzo Halisi', 'Net Sales')}</th>
                  {canViewCost && <th className="py-3 px-4 text-right">{t('Faida Ghafi', 'Gross Profit')}</th>}
                  {canViewCost && <th className="py-3 px-4 text-right">{t('Matumizi', 'Expenses')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {byStoreRows.map((r) => (
                  <tr key={r.branch.id}>
                    <td className="py-3 px-4 font-semibold text-royal-950">
                      {r.branch.name} ({r.branch.code})
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {r.metrics.receiptCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">
                      {formatTzs(r.metrics.netSalesTzs)}
                    </td>
                    {canViewCost && (
                      <td className="py-3 px-4 text-right font-mono text-emerald-700 tabular-nums">
                        {formatTzs(r.metrics.grossProfitTzs)}
                      </td>
                    )}
                    {canViewCost && (
                      <td className="py-3 px-4 text-right font-mono text-red-700 tabular-nums">
                        {formatTzs(r.metrics.expensesTotalTzs)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {reportTab === 'BY_PAYMENT' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                  <th className="py-3 px-4">{t('Njia ya Malipo', 'Payment Method')}</th>
                  <th className="py-3 px-4 text-right">{t('Idadi ya Malipo', 'Payment Splits')}</th>
                  <th className="py-3 px-4 text-right">{t('Jumla Iliyolipwa', 'Total Tendered')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {byPaymentRows.map((r) => (
                  <tr key={r.method}>
                    <td className="py-3 px-4 font-semibold text-royal-950">{r.method}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{r.count}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">
                      {formatTzs(r.totalTzs)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {reportTab === 'TAX_REFUNDS' && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500">{t('Punguzo Lililotolewa', 'Discounts Granted')}</div>
            <div className="mt-1 font-display text-xl font-bold text-amber-800 tabular-nums">
              {formatTzs(metrics.discountsTotalTzs)}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500">{t('Kodi Iliyokusanywa', 'Tax Collected')}</div>
            <div className="mt-1 font-display text-xl font-bold text-royal-950 tabular-nums">
              {formatTzs(metrics.taxCollectedTzs)}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-4">
            <div className="text-xs text-slate-500">{t('Jumla ya Marejesho', 'Total Refunds Issued')}</div>
            <div className="mt-1 font-display text-xl font-bold text-red-700 tabular-nums">
              {formatTzs(metrics.refundsTotalTzs)}
            </div>
          </div>
        </div>
      )}

      {reportTab === 'PROFIT_COGS' && canViewCost && (
        <div className="space-y-5">
          {/* Quick Period Profit Cards: Today, Week, Month, Year */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs tabular-nums">
            {[
              { label: t('Faida ya Leo', 'Today Profit'), data: periodQuickTotals.today, accent: 'border-t-emerald-500' },
              { label: t('Faida Wiki Hii', 'This Week Profit'), data: periodQuickTotals.week, accent: 'border-t-blue-500' },
              { label: t('Faida Mwezi Huu', 'This Month Profit'), data: periodQuickTotals.month, accent: 'border-t-amber-500' },
              { label: t('Faida Mwaka Huu', 'This Year Profit'), data: periodQuickTotals.year, accent: 'border-t-royal-900' },
            ].map((card) => (
              <div key={card.label} className={`bg-white border border-slate-200 border-t-4 ${card.accent} rounded-2xl p-4 space-y-1.5`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-royal-950">{card.label}</span>
                  <TrendingUp className="w-4 h-4 text-emerald-600" />
                </div>
                <div className="font-display text-xl font-extrabold text-emerald-700">
                  {formatTzs(card.data.estimatedNetProfitTzs)}
                </div>
                <div className="text-[11px] text-slate-600 space-y-0.5 pt-1 border-t border-slate-100">
                  <div className="flex justify-between"><span>{t('Mauzo:', 'Sales:')}</span><span className="font-mono font-semibold">{formatTzs(card.data.netSalesTzs)}</span></div>
                  <div className="flex justify-between"><span>{t('COGS:', 'COGS:')}</span><span className="font-mono">{formatTzs(card.data.cogsTzs)}</span></div>
                  <div className="flex justify-between"><span>{t('Faida Ghafi:', 'Gross:')}</span><span className="font-mono font-semibold text-emerald-700">{formatTzs(card.data.grossProfitTzs)}</span></div>
                  <div className="flex justify-between"><span>{t('Matumizi:', 'Expenses:')}</span><span className="font-mono text-red-700">{formatTzs(card.data.expensesTotalTzs)}</span></div>
                  {card.data.staffCommissionsTotalTzs > 0 && (
                    <div className="flex justify-between"><span>{t('Mgao Wasusi:', 'Commissions:')}</span><span className="font-mono text-amber-800">{formatTzs(card.data.staffCommissionsTotalTzs)}</span></div>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Selected Date Range Summary */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 grid grid-cols-2 lg:grid-cols-6 gap-3 text-xs tabular-nums">
            <div className="bg-slate-50 rounded-xl p-3">
              <div className="text-slate-500">{t('Mauzo Halisi (na kodi)', 'Net Sales (incl. tax)')}</div>
              <div className="font-mono font-bold text-base text-royal-950 mt-1">
                {formatTzs(metrics.netSalesTzs)}
              </div>
            </div>
            <div className="bg-slate-50 rounded-xl p-3">
              <div className="text-slate-500">{t('Gharama ya Bidhaa (COGS)', 'Cost of Goods Sold')}</div>
              <div className="font-mono font-bold text-base text-slate-800 mt-1">
                {formatTzs(metrics.cogsTzs)}
              </div>
            </div>
            <div className="bg-slate-50 rounded-xl p-3">
              <div className="text-slate-500">{t('Faida Ghafi (bila kodi)', 'Gross Profit (ex. tax)')}</div>
              <div className="font-mono font-bold text-base text-emerald-700 mt-1">
                {formatTzs(metrics.grossProfitTzs)}
              </div>
            </div>
            <div className="bg-slate-50 rounded-xl p-3">
              <div className="text-slate-500">{t('Matumizi ya Biashara', 'Business Expenses')}</div>
              <div className="font-mono font-bold text-base text-red-700 mt-1">
                {formatTzs(metrics.expensesTotalTzs)}
              </div>
            </div>
            <div className="bg-slate-50 rounded-xl p-3">
              <div className="text-slate-500">{t('Mgao Wasusi / Wafanyakazi', 'Staff Commissions')}</div>
              <div className="font-mono font-bold text-base text-amber-800 mt-1">
                {formatTzs(metrics.staffCommissionsTotalTzs)}
              </div>
            </div>
            <div className="bg-royal-950 text-white rounded-xl p-3">
              <div className="text-blue-200">{t('Faida Halisi (Kipindi)', 'Estimated Net Profit')}</div>
              <div className="font-mono font-bold text-base text-amber-300 mt-1">
                {formatTzs(metrics.estimatedNetProfitTzs)}
              </div>
            </div>
          </div>

          {/* Daily / Weekly / Monthly / Yearly Profit Trend Table */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-bold text-royal-950">
                {t('Faida ya Jumla ya Mauzo kwa Kipindi', 'Total Sales Profit by Period')}
              </h3>
              <div className="flex flex-wrap items-center gap-1.5 no-print">
                {([
                  ['DAILY', t('Kila Siku', 'Daily')],
                  ['WEEKLY', t('Kila Wiki', 'Weekly')],
                  ['MONTHLY', t('Kila Mwezi', 'Monthly')],
                  ['YEARLY', t('Kila Mwaka', 'Yearly')],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setProfitGranularity(key)}
                    className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      profitGranularity === key
                        ? 'bg-royal-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
                {canExport && (
                  <button
                    type="button"
                    onClick={handleExportPeriodProfitCsv}
                    className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 bg-white text-royal-950 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>CSV</span>
                  </button>
                )}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                    <th className="py-3 px-4">{t('Kipindi', 'Period')}</th>
                    <th className="py-3 px-4 text-right">{t('Risiti', 'Receipts')}</th>
                    <th className="py-3 px-4 text-right">{t('Mauzo Halisi', 'Net Sales')}</th>
                    <th className="py-3 px-4 text-right">{t('Gharama (COGS)', 'COGS')}</th>
                    <th className="py-3 px-4 text-right">{t('Faida Ghafi', 'Gross Profit')}</th>
                    <th className="py-3 px-4 text-right">{t('Matumizi', 'Expenses')}</th>
                    <th className="py-3 px-4 text-right">{t('Mgao Wasusi', 'Comm.')}</th>
                    <th className="py-3 px-4 text-right">{t('Faida Halisi', 'Net Profit')}</th>
                    <th className="py-3 px-4 text-right">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {periodTrendRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-slate-500">
                        {t('Hakuna mauzo bado.', 'No sales data yet.')}
                      </td>
                    </tr>
                  ) : (
                    periodTrendRows.map((r) => (
                      <tr key={r.key} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-semibold text-royal-950 whitespace-nowrap">{r.label}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">{r.receipts}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">{formatTzs(r.netSales)}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-600 tabular-nums">{formatTzs(r.cogs)}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold text-emerald-700 tabular-nums">{formatTzs(r.grossProfit)}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-red-700 tabular-nums">{formatTzs(r.expenses)}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-amber-800 tabular-nums">{formatTzs(r.commissions)}</td>
                        <td className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums ${r.netProfit >= 0 ? 'text-emerald-800' : 'text-red-700'}`}>
                          {formatTzs(r.netProfit)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-royal-900 tabular-nums">{r.marginPct}%</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Per-Product Profit Table */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 font-display text-sm font-bold text-royal-950">
              {t('Faida Iliyopatikana kwa Kila Bidhaa', 'Profit Earned Per Product')}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                    <th className="py-3 px-4">{t('Bidhaa', 'Product')}</th>
                    <th className="py-3 px-4 text-right">{t('Idadi', 'Units')}</th>
                    <th className="py-3 px-4 text-right">{t('Bei Kununua/1', 'Avg Cost/1')}</th>
                    <th className="py-3 px-4 text-right">{t('Bei Kuuzia/1', 'Avg Sell/1')}</th>
                    <th className="py-3 px-4 text-right">{t('Faida/1', 'Profit/1')}</th>
                    <th className="py-3 px-4 text-right">{t('Jumla COGS', 'Total COGS')}</th>
                    <th className="py-3 px-4 text-right">{t('Faida Jumla', 'Total Profit')}</th>
                    <th className="py-3 px-4 text-right">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {byProductRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        {t('Hakuna mauzo ya bidhaa kwenye kipindi hiki.', 'No product sales in this date range.')}
                      </td>
                    </tr>
                  ) : (
                    byProductRows.map((r) => (
                      <tr key={r.productId}>
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-royal-950">{r.name}</div>
                          <div className="text-[11px] font-mono text-slate-500">{r.sku}</div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">{r.qty}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-600 tabular-nums">{formatTzs(r.avgCost)}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-800 tabular-nums">{formatTzs(r.avgSell)}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold text-emerald-700 tabular-nums">{formatTzs(r.profitPerUnit)}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-600 tabular-nums">{formatTzs(r.cogs)}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold text-emerald-700 tabular-nums">{formatTzs(r.profit)}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold text-royal-900 tabular-nums">{r.marginPct}%</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {reportTab === 'INVENTORY' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500">{t('Tahadhari za Stoo Chini / Zimeisha', 'Low / Out Stock Alerts')}</div>
              <div className="mt-1 font-display text-lg font-bold text-amber-800 tabular-nums">
                {metrics.lowStockCount} {t('Chini', 'Low')} · {metrics.outOfStockCount} {t('Zimeisha', 'Out')}
              </div>
            </div>
            {canViewCost && (
              <div className="bg-white border border-slate-200 rounded-2xl p-4">
                <div className="text-xs text-slate-500">{t('Thamani ya Stoo (Gharama)', 'Stock Valuation (Cost)')}</div>
                <div className="mt-1 font-display text-lg font-bold text-royal-950 tabular-nums">
                  {formatTzs(metrics.stockValuationCostTzs)}
                </div>
              </div>
            )}
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500">{t('Thamani ya Mauzo ya Stoo', 'Retail Stock Value')}</div>
              <div className="mt-1 font-display text-lg font-bold text-royal-950 tabular-nums">
                {formatTzs(metrics.stockRetailValueTzs)}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 font-bold text-xs text-royal-950">
              {t('Mienendo ya Hivi Karibuni ya Stoo', 'Recent Stock Movements')}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <th className="py-2.5 px-4">{t('Muda', 'Time')}</th>
                    <th className="py-2.5 px-4">{t('Bidhaa', 'Product')}</th>
                    <th className="py-2.5 px-4">{t('Aina', 'Type')}</th>
                    <th className="py-2.5 px-4 text-right">{t('Tofauti', 'Delta')}</th>
                    <th className="py-2.5 px-4 text-right">{t('Salio', 'Balance')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {state.stockMovements
                    .filter((m) => m.businessId === business.id)
                    .slice(0, 30)
                    .map((m) => (
                      <tr key={m.id}>
                        <td className="py-2 px-4 text-slate-500">{formatDateTime(m.createdAt)}</td>
                        <td className="py-2 px-4 font-semibold text-royal-950">{m.productName}</td>
                        <td className="py-2 px-4 font-mono">{m.type}</td>
                        <td className="py-2 px-4 text-right font-mono font-bold">
                          {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                        </td>
                        <td className="py-2 px-4 text-right font-mono">{m.balanceAfter}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {reportTab === 'STOCK_VELOCITY' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 tabular-nums">
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500">
                {t('Zinazokimbia Sana (Siku 30)', 'Fast-Moving (Last 30d)')}
              </div>
              <div className="mt-1 font-display text-lg font-bold text-emerald-700">
                {velocitySummary.fastCount} {t('bidhaa', 'items')} · {formatTzs(velocitySummary.fastRev30d)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500">
                {t('Zilizosimama Siku 30–60', 'Slow Stock (30–60d Unsold)')}
              </div>
              <div className="mt-1 font-display text-lg font-bold text-amber-800">
                {velocitySummary.slow30Count} {t('bidhaa', 'items')}
                {canViewCost ? ` · ${formatTzs(velocitySummary.slow30Capital)}` : ''}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500">
                {t('Mtaji Uliolala (60+ Siku / Haijauzwa)', 'Dead Stock (60+ Days Unsold)')}
              </div>
              <div className="mt-1 font-display text-lg font-bold text-red-700">
                {velocitySummary.dead60Count} {t('bidhaa', 'items')}
                {canViewCost ? ` · ${formatTzs(velocitySummary.dead60Capital)}` : ''}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-xl w-fit no-print">
            {([
              ['ALL', t(`Bidhaa Zote (${stockVelocityRows.length})`, `All (${stockVelocityRows.length})`)],
              ['FAST', t(`Zinazokimbia (${velocitySummary.fastCount})`, `Fast-Moving (${velocitySummary.fastCount})`)],
              ['SLOW_30', t('Hazijauzwa 30+ Siku', 'Unsold 30+ Days')],
              ['DEAD_60', t(`Mtaji Uliolala 60+ (${velocitySummary.dead60Count})`, `Dead Stock 60+ (${velocitySummary.dead60Count})`)],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setVelocityFilter(key)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                  velocityFilter === key ? 'bg-white text-royal-950 shadow-xs' : 'text-slate-600'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <th className="py-3 px-4">{t('Bidhaa', 'Product')}</th>
                    <th className="py-3 px-4 text-right">{t('Stoo', 'On Hand')}</th>
                    <th className="py-3 px-4 text-right">{t('Iliuzwa (30d)', 'Sold 30d')}</th>
                    <th className="py-3 px-4 text-right">{t('Iliuzwa (60d)', 'Sold 60d')}</th>
                    <th className="py-3 px-4 text-right">{t('Mapato (30d)', 'Revenue 30d')}</th>
                    {canViewCost && <th className="py-3 px-4 text-right">{t('Faida (30d)', 'Profit 30d')}</th>}
                    {canViewCost && <th className="py-3 px-4 text-right">{t('Mtaji Uliolala', 'Locked Capital')}</th>}
                    <th className="py-3 px-4">{t('Mzunguko', 'Velocity')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleVelocityRows.length === 0 ? (
                    <tr>
                      <td colSpan={canViewCost ? 8 : 6} className="py-8 text-center text-slate-500">
                        {t('Hakuna bidhaa zinazolingana na kichujio hiki.', 'No products match this velocity filter.')}
                      </td>
                    </tr>
                  ) : (
                    visibleVelocityRows.slice(0, 120).map((r) => (
                      <tr key={r.productId} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-royal-950">{r.name}</div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {r.sku} ·{' '}
                            {r.daysSinceLastSale !== null
                              ? t(`Imepita siku ${r.daysSinceLastSale}`, `${r.daysSinceLastSale}d since sale`)
                              : t('Haijauzwa bado', 'Never sold')}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono">
                          {r.onHandQty} {r.uom}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold text-emerald-700">
                          {r.sold30d}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-600">{r.sold60d}</td>
                        <td className="py-2.5 px-4 text-right font-mono">{formatTzs(r.rev30d)}</td>
                        {canViewCost && (
                          <td className="py-2.5 px-4 text-right font-mono font-semibold text-emerald-700">
                            {formatTzs(r.profit30d)}
                          </td>
                        )}
                        {canViewCost && (
                          <td className="py-2.5 px-4 text-right font-mono font-semibold text-amber-800">
                            {formatTzs(r.lockedCapitalTzs)}
                          </td>
                        )}
                        <td className="py-2.5 px-4 whitespace-nowrap font-bold text-[11px]">
                          {r.velocityStatus === 'DEAD_60' ? (
                            <span className="text-red-700">{t('DEAD STOCK (60d+)', 'DEAD STOCK (60d+)')}</span>
                          ) : r.velocityStatus === 'SLOW_30' ? (
                            <span className="text-amber-800">{t('INAKAA SANA (30d+)', 'SLOW (30d+)')}</span>
                          ) : r.velocityStatus === 'FAST' ? (
                            <span className="text-emerald-700">{t('INAKIMBIA SANA', 'FAST-MOVING')}</span>
                          ) : (
                            <span className="text-slate-500">{t('KAWAIDA', 'NORMAL')}</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {reportTab === 'OPERATIONS' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2">
            <h3 className="font-display font-bold text-sm text-royal-950">{t('Wasambazaji & Oda (PO)', 'Suppliers & POs')}</h3>
            <div>
              {t('Oda za Manunuzi:', 'Purchase Orders:')}{' '}
              <strong>
                {state.purchaseOrders.filter((po) => po.businessId === business.id).length}
              </strong>
            </div>
            <div>
              {t('Madeni Tunayodaiwa:', 'Payables Owed:')}{' '}
              <strong className="font-mono text-amber-800">
                {formatTzs(
                  state.suppliers
                    .filter((s) => s.businessId === business.id)
                    .reduce((acc, s) => acc + s.balanceOwedTzs, 0)
                )}
              </strong>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2">
            <h3 className="font-display font-bold text-sm text-royal-950">{t('Wateja & Mikopo', 'Customers & Credit')}</h3>
            <div>
              {t('Wateja Waliosajiliwa:', 'Registered Customers:')}{' '}
              <strong>
                {state.customers.filter((c) => c.businessId === business.id).length}
              </strong>
            </div>
            <div>
              {t('Madeni Tunayodai:', 'Credit Receivables:')}{' '}
              <strong className="font-mono text-amber-800">
                {formatTzs(
                  state.customers
                    .filter((c) => c.businessId === business.id)
                    .reduce((acc, c) => acc + c.creditBalanceTzs, 0)
                )}
              </strong>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2">
            <h3 className="font-display font-bold text-sm text-royal-950">{t('Zamu za Taslimu za POS', 'POS Cash Shifts')}</h3>
            <div>
              {t('Taslimu Kwenye Droo Wazi:', 'Open Drawer Cash:')}{' '}
              <strong className="font-mono text-emerald-700">
                {formatTzs(metrics.openPosCashTzs)}
              </strong>
            </div>
            <div>
              {t('Jumla ya Zamu Zilizorekodiwa:', 'Total Shifts Recorded:')}{' '}
              <strong>{state.shifts.filter((s) => s.businessId === business.id).length}</strong>
            </div>
          </div>
        </div>
      )}

      {reportTab === 'PRINT_WATCHER' && canViewCost && (
        <PrintWatcherPanel
          user={user}
          business={business}
          branches={branches}
          authFetch={authFetch}
        />
      )}
    </div>
  );
};
