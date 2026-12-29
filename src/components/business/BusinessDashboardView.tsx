import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Mail,
  MessageCircle,
  Package,
  Plus,
  Printer,
  Receipt,
  ShoppingCart,
  Smartphone,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import type { Business, BusinessAppState, BusinessRoute } from '../../businessTypes.ts';
import { useLanguage } from '../../i18n.tsx';
import type { UserAccount } from '../../types.ts';
import { formatTzs } from '../../utils/formatters.ts';
import type {
  DirectMessagePayload,
  DirectMessageResult,
} from '../../utils/messagingClient.ts';
import {
  computeBusinessMetrics,
  getDateRangeBounds,
  getSaleRefundedTotal,
  isPostedPosSale,
} from '../../utils/posStorage.ts';
import { saveUiSubState } from '../../utils/storage.ts';

interface BusinessDashboardViewProps {
  user: UserAccount;
  business: Business;
  state: BusinessAppState;
  selectedBranchId: string;
  onSelectBranch: (id: string) => void;
  onNavigate: (route: BusinessRoute) => void;
  demoModeAllowed?: boolean;
  onSendDirectMessage?: (payload: DirectMessagePayload) => Promise<DirectMessageResult>;
}

export const BusinessDashboardView: React.FC<BusinessDashboardViewProps> = ({
  user,
  business,
  state,
  selectedBranchId,
  onSelectBranch,
  onNavigate,
  demoModeAllowed = true,
  onSendDirectMessage,
}) => {
  const { lang, t } = useLanguage();
  const [preset, setPreset] = useState<'TODAY' | '7D' | '30D' | 'CUSTOM'>('TODAY');
  const [digestSending, setDigestSending] = useState<string | null>(null);
  const [digestNotice, setDigestNotice] = useState<{
    type: 'ok' | 'err';
    msg: string;
  } | null>(null);
  const [customFrom, setCustomFrom] = useState(
    new Date(Date.now() - 6 * 86400_000).toISOString().slice(0, 10)
  );
  const [customTo, setCustomTo] = useState(new Date().toISOString().slice(0, 10));

  const canViewCost =
    user.role === 'OWNER' ||
    user.role === 'AUDITOR' ||
    user.role === 'BUSINESS_MANAGER' ||
    Boolean(user.permissions?.canViewCostAndProfit);

  const bizBranches = useMemo(
    () => state.branches.filter((b) => b.businessId === business.id),
    [state.branches, business.id]
  );

  const bounds = useMemo(
    () => getDateRangeBounds(preset, customFrom, customTo),
    [preset, customFrom, customTo]
  );

  const metrics = useMemo(
    () => computeBusinessMetrics(state, business.id, selectedBranchId, bounds),
    [state, business.id, selectedBranchId, bounds]
  );

  const filteredSales = useMemo(() => {
    return state.sales.filter((s) => {
      if (!isPostedPosSale(s)) return false;
      if (s.businessId !== business.id) return false;
      if (selectedBranchId !== 'ALL' && s.branchId !== selectedBranchId) return false;
      const ts = Date.parse(s.completedAt || s.createdAt);
      return ts >= bounds.startMs && ts <= bounds.endMs;
    });
  }, [state.sales, business.id, selectedBranchId, bounds]);

  // 7-day trend buckets
  const trendBars = useMemo(() => {
    const days: Array<{ label: string; isoDate: string; totalTzs: number }> = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const iso = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString(lang === 'sw' ? 'sw-TZ' : 'en-GB', { weekday: 'short' });
      days.push({ label, isoDate: iso, totalTzs: 0 });
    }
    for (const s of state.sales) {
      if (!isPostedPosSale(s) || s.businessId !== business.id) continue;
      if (selectedBranchId !== 'ALL' && s.branchId !== selectedBranchId) continue;
      const dayKey = (s.completedAt || s.createdAt).slice(0, 10);
      const match = days.find((d) => d.isoDate === dayKey);
      if (match) {
        match.totalTzs += Math.max(0, s.totalTzs - getSaleRefundedTotal(s));
      }
    }
    return days;
  }, [state.sales, business.id, selectedBranchId, lang]);

  const maxTrend = Math.max(1, ...trendBars.map((b) => b.totalTzs));

  // Best-selling products
  const topProducts = useMemo(() => {
    const map = new Map<string, { name: string; qty: number; revenueTzs: number }>();
    for (const s of filteredSales) {
      for (const li of s.items) {
        const netQty = Math.max(0, li.quantity - li.refundedQty);
        if (netQty <= 0) continue;
        const rev = Math.round((li.lineTotalTzs / li.quantity) * netQty);
        const prev = map.get(li.productId);
        if (prev) {
          prev.qty += netQty;
          prev.revenueTzs += rev;
        } else {
          map.set(li.productId, { name: li.productName, qty: netQty, revenueTzs: rev });
        }
      }
    }
    return [...map.values()].sort((a, b) => b.revenueTzs - a.revenueTzs).slice(0, 5);
  }, [filteredSales]);

  // Sales by category
  const salesByCategory = useMemo(() => {
    const prodCatMap = new Map<string, string>();
    for (const p of state.products) {
      if (p.businessId === business.id) prodCatMap.set(p.id, p.categoryId);
    }
    const catNameMap = new Map<string, string>();
    for (const c of state.categories) {
      if (c.businessId === business.id) catNameMap.set(c.id, c.name);
    }
    const agg = new Map<string, number>();
    for (const s of filteredSales) {
      for (const li of s.items) {
        const netQty = Math.max(0, li.quantity - li.refundedQty);
        if (netQty <= 0) continue;
        const catId = prodCatMap.get(li.productId) || 'uncat';
        const catName = catNameMap.get(catId) || 'General';
        const rev = Math.round((li.lineTotalTzs / li.quantity) * netQty);
        agg.set(catName, (agg.get(catName) || 0) + rev);
      }
    }
    return [...agg.entries()]
      .map(([name, totalTzs]) => ({ name, totalTzs }))
      .sort((a, b) => b.totalTzs - a.totalTzs);
  }, [filteredSales, state.products, state.categories, business.id]);

  // Sales by employee
  const salesByEmployee = useMemo(() => {
    const agg = new Map<string, { name: string; count: number; totalTzs: number }>();
    for (const s of filteredSales) {
      const net = Math.max(0, s.totalTzs - getSaleRefundedTotal(s));
      const prev = agg.get(s.cashierUserId);
      if (prev) {
        prev.count += 1;
        prev.totalTzs += net;
      } else {
        agg.set(s.cashierUserId, { name: s.cashierName, count: 1, totalTzs: net });
      }
    }
    return [...agg.values()].sort((a, b) => b.totalTzs - a.totalTzs);
  }, [filteredSales]);

  // Sales by store
  const salesByStore = useMemo(() => {
    return bizBranches.map((br) => {
      const brSales = filteredSales.filter((s) => s.branchId === br.id);
      const netTzs = brSales.reduce(
        (acc, s) => acc + Math.max(0, s.totalTzs - getSaleRefundedTotal(s)),
        0
      );
      return {
        branch: br,
        receipts: brSales.length,
        netTzs,
      };
    });
  }, [bizBranches, filteredSales]);

  const expiryAndCreditAlerts = useMemo(() => {
    const todayEatIso = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
    let expiringOrExpiredCount = 0;
    for (const p of state.products) {
      if (p.businessId !== business.id || p.archived || !p.expiryDate) continue;
      const expMs = Date.parse(`${p.expiryDate}T23:59:59Z`);
      if (!Number.isFinite(expMs)) continue;
      const daysLeft = Math.ceil((expMs - Date.now()) / 86400_000);
      if (daysLeft <= (p.expiryAlertDays ?? 30)) {
        expiringOrExpiredCount += 1;
      }
    }
    const overdueDebtors = state.customers.filter(
      (c) =>
        c.businessId === business.id &&
        c.creditBalanceTzs > 0 &&
        Boolean(c.creditDueDate && c.creditDueDate < todayEatIso)
    );
    const totalCreditReceivable = state.customers
      .filter((c) => c.businessId === business.id && c.creditBalanceTzs > 0)
      .reduce((sum, c) => sum + c.creditBalanceTzs, 0);
    return {
      expiringOrExpiredCount,
      overdueDebtorsCount: overdueDebtors.length,
      totalCreditReceivable,
    };
  }, [state.products, state.customers, business.id]);

  const reportPhone = (user.phone || '').trim() || '0613601119';
  const reportEmail = (user.email || '').trim();
  const bizDigestText = [
    `AVALON POS · ${business.name} (${preset})`,
    `Mauzo Halisi (Net Sales): ${formatTzs(metrics.netSalesTzs)}`,
    `Risiti: ${metrics.receiptCount} · Wastani: ${formatTzs(metrics.avgTicketTzs)}`,
    ...(canViewCost
      ? [
          `Faida Ghafi: ${formatTzs(metrics.grossProfitTzs)}`,
          `Matumizi: ${formatTzs(metrics.expensesTotalTzs)}`,
          ...(metrics.staffCommissionsTotalTzs > 0
            ? [`Mgao Wasusi/Wafanyakazi: ${formatTzs(metrics.staffCommissionsTotalTzs)}`]
            : []),
          `Faida Halisi (Est.): ${formatTzs(metrics.estimatedNetProfitTzs)}`,
        ]
      : [`Fedha za Shift Wazi: ${formatTzs(metrics.openPosCashTzs)}`]),
    `Tahadhari za Stoo: ${metrics.outOfStockCount} Zimeisha · ${metrics.lowStockCount} Chini`,
    ...(expiryAndCreditAlerts.expiringOrExpiredCount > 0
      ? [`Bidhaa Zinazokaribia Ku-Expire: ${expiryAndCreditAlerts.expiringOrExpiredCount}`]
      : []),
    ...(expiryAndCreditAlerts.totalCreditReceivable > 0
      ? [`Madeni ya Wateja: ${formatTzs(expiryAndCreditAlerts.totalCreditReceivable)}`]
      : []),
  ].join('\n');

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-amber-700">
            {business.code} · {business.industry.replace('_', ' ')}
            {demoModeAllowed ? t(' · DATA YA MAJARIBIO', ' · DEMO DATA') : ''}
          </p>
          <h1 className="font-display text-2xl font-bold text-royal-950 mt-0.5">
            {t(`Dashibodi ya ${business.name}`, `${business.name} Dashboard`)}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">{business.description}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
            {(['TODAY', '7D', '30D', 'CUSTOM'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPreset(p)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  preset === p ? 'bg-royal-900 text-white' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                {p === 'TODAY'
                  ? t('Leo', 'Today')
                  : p === '7D'
                  ? t('Wiki', 'Weekly')
                  : p === '30D'
                  ? t('Mwezi', 'Monthly')
                  : t('Maalum', 'Custom')}
              </button>
            ))}
          </div>

          {(
            [
              { ch: 'WHATSAPP' as const, label: 'WhatsApp', Icon: MessageCircle, cls: 'bg-emerald-600 hover:bg-emerald-700 text-white' },
              { ch: 'SMS' as const, label: 'SMS', Icon: Smartphone, cls: 'border border-slate-200 bg-white hover:bg-slate-50 text-royal-950' },
              { ch: 'EMAIL' as const, label: t('Barua pepe', 'Email'), Icon: Mail, cls: 'border border-blue-200 bg-blue-50 hover:bg-blue-100 text-royal-950' },
            ]
          ).map((btn) => {
            const Icon = btn.Icon;
            return (
              <button
                key={btn.ch}
                type="button"
                disabled={digestSending !== null}
                onClick={async () => {
                  if (!onSendDirectMessage) return;
                  setDigestSending(btn.ch);
                  setDigestNotice(null);
                  const res = await onSendDirectMessage({
                    channel: btn.ch,
                    recipient: btn.ch === 'EMAIL' ? reportEmail : reportPhone,
                    subject: `AVALON POS · ${business.name} (${preset})`,
                    body: bizDigestText,
                    messageKind: 'REPORT',
                  });
                  setDigestSending(null);
                  setDigestNotice({ type: res.ok ? 'ok' : 'err', msg: res.notice });
                }}
                className={`min-h-[42px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60 ${btn.cls}`}
              >
                <Icon className="w-4 h-4" />
                <span>{digestSending === btn.ch ? t('Inatuma...', 'Sending...') : btn.label}</span>
              </button>
            );
          })}

          {canViewCost && business.industry === 'STATIONERY' && (
            <button
              type="button"
              onClick={() => {
                saveUiSubState(`biz_reports_ui:${user.id}:${business.id}`, {
                  reportTab: 'PRINT_WATCHER',
                });
                onNavigate('BIZ_REPORTS');
              }}
              className="min-h-[42px] px-3.5 rounded-xl bg-[#071942] hover:bg-[#0e2a66] text-amber-300 text-xs font-bold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              <span>{t('Print Watcher (PC)', 'Print Watcher (PC)')}</span>
            </button>
          )}

          {user.role !== 'AUDITOR' && (
            <button
              type="button"
              onClick={() => onNavigate('POS')}
              className="min-h-[42px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-bold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <ShoppingCart className="w-4 h-4" />
              <span>{t('Fungua Rejista ya POS', 'Open POS Register')}</span>
            </button>
          )}
        </div>
      </div>

      {digestNotice && (
        <div
          className={`rounded-xl px-4 py-2.5 text-xs font-medium border ${
            digestNotice.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {digestNotice.msg}
        </div>
      )}

      {preset === 'CUSTOM' && (
        <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-2 font-medium text-slate-700">
            <span>{t('Kuanzia', 'From')}</span>
            <input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="h-9 px-2.5 rounded-lg border border-slate-200"
            />
          </label>
          <label className="flex items-center gap-2 font-medium text-slate-700">
            <span>{t('Hadi', 'To')}</span>
            <input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="h-9 px-2.5 rounded-lg border border-slate-200"
            />
          </label>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{t('Mauzo Halisi', 'Net Sales')}</span>
            <TrendingUp className="w-4 h-4 text-royal-800" />
          </div>
          <div className="mt-2 font-mono text-xl font-bold text-royal-950 tabular-nums">
            {formatTzs(metrics.netSalesTzs)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {metrics.receiptCount} {t('risiti', 'receipts')} · {t('Wastani', 'Avg')} {formatTzs(metrics.avgTicketTzs)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{canViewCost ? t('Faida Ghafi / Halisi', 'Gross Profit / Est. Net') : t('Kodi Iliyokusanywa', 'Tax Collected')}</span>
            <BarChart3 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 font-mono text-xl font-bold text-emerald-700 tabular-nums">
            {canViewCost ? formatTzs(metrics.grossProfitTzs) : formatTzs(metrics.taxCollectedTzs)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {canViewCost
              ? `${t('Halisi', 'Est. Net')}: ${formatTzs(metrics.estimatedNetProfitTzs)}${
                  metrics.staffCommissionsTotalTzs > 0
                    ? ` · ${t('Mgao Wasusi', 'Comm.')}: ${formatTzs(metrics.staffCommissionsTotalTzs)}`
                    : ''
                }`
              : `${t('Punguzo lililotolewa', 'Discounts granted')}: ${formatTzs(metrics.discountsTotalTzs)}`}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{t('Bidhaa & Tahadhari za Stoo', 'Catalog & Stock Alerts')}</span>
            <Package className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-2 font-mono text-xl font-bold text-royal-950 tabular-nums">
            {metrics.totalProducts} {t('bidhaa', 'SKUs')}
          </div>
          <div className="mt-1 text-[11px] font-medium tabular-nums">
            <span className={metrics.lowStockCount > 0 ? 'text-amber-700' : 'text-slate-500'}>
              {metrics.lowStockCount} {t('chini', 'low stock')}
            </span>
            {' · '}
            <span className={metrics.outOfStockCount > 0 ? 'text-red-600' : 'text-slate-500'}>
              {metrics.outOfStockCount} {t('zimeisha', 'out of stock')}
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{canViewCost ? t('Thamani ya Stoo & Matumizi', 'Stock Valuation & Expenses') : t('Taslimu Droo ya POS', 'POS Drawer Cash')}</span>
            <Wallet className="w-4 h-4 text-royal-800" />
          </div>
          <div className="mt-2 font-mono text-xl font-bold text-royal-950 tabular-nums">
            {canViewCost
              ? formatTzs(metrics.stockValuationCostTzs, true)
              : formatTzs(metrics.openPosCashTzs)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {canViewCost
              ? `${t('Matumizi', 'Expenses')}: ${formatTzs(metrics.expensesTotalTzs)}`
              : t('Taslimu inayotarajiwa kwenye zamu zilizo wazi', 'Expected cash across open POS shifts')}
          </div>
        </div>
      </div>

      {/* Quick Alerts */}
      {(metrics.lowStockCount > 0 ||
        metrics.outOfStockCount > 0 ||
        expiryAndCreditAlerts.expiringOrExpiredCount > 0 ||
        expiryAndCreditAlerts.overdueDebtorsCount > 0) && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              <strong>{t('Tahadhari za Biashara:', 'Operational Alerts:')}</strong>{' '}
              {(metrics.lowStockCount > 0 || metrics.outOfStockCount > 0) &&
                t(
                  `Bidhaa ${metrics.outOfStockCount} zimeisha na ${metrics.lowStockCount} ziko chini.`,
                  `${metrics.outOfStockCount} out-of-stock and ${metrics.lowStockCount} low-stock SKU(s).`
                )}
              {expiryAndCreditAlerts.expiringOrExpiredCount > 0 &&
                ` · ${t(
                  `Bidhaa ${expiryAndCreditAlerts.expiringOrExpiredCount} zinakaribia/zimepita muda wa matumizi (Expire).`,
                  `${expiryAndCreditAlerts.expiringOrExpiredCount} product(s) expiring or expired.`
                )}`}
              {expiryAndCreditAlerts.overdueDebtorsCount > 0 &&
                ` · ${t(
                  `Wadaiwa ${expiryAndCreditAlerts.overdueDebtorsCount} wamechelewa kulipa (${formatTzs(expiryAndCreditAlerts.totalCreditReceivable)} jumla).`,
                  `${expiryAndCreditAlerts.overdueDebtorsCount} overdue credit customer(s) (${formatTzs(expiryAndCreditAlerts.totalCreditReceivable)} total receivable).`
                )}`}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {(metrics.lowStockCount > 0 ||
              metrics.outOfStockCount > 0 ||
              expiryAndCreditAlerts.expiringOrExpiredCount > 0) && (
              <button
                type="button"
                onClick={() => onNavigate('INVENTORY')}
                className="font-semibold text-royal-900 underline cursor-pointer whitespace-nowrap"
              >
                {t('Kagua Stoo & Expire →', 'Review Stock & Expiry →')}
              </button>
            )}
            {expiryAndCreditAlerts.overdueDebtorsCount > 0 && (
              <button
                type="button"
                onClick={() => onNavigate('CUSTOMERS')}
                className="font-semibold text-amber-900 underline cursor-pointer whitespace-nowrap"
              >
                {t('Daftari la Madeni →', 'Open Credit Book →')}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Sales Trend + Best-Selling Products */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-display font-bold text-base text-royal-950">
                {t('Mwenendo wa Mauzo (Siku 7)', '7-Day Net Sales Trend')}
              </h2>
              <p className="text-xs text-slate-500">
                {t('Risiti za kila siku baada ya marejesho', 'Daily POS receipts net of refunds')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('BIZ_REPORTS')}
              className="text-xs font-semibold text-royal-800 hover:underline cursor-pointer"
            >
              {t('Ripoti Kamili →', 'Full Analytics →')}
            </button>
          </div>

          <div className="grid grid-cols-7 gap-2 items-end h-44 pt-4">
            {trendBars.map((bar) => {
              const pct = Math.max(4, Math.round((bar.totalTzs / maxTrend) * 100));
              return (
                <div key={bar.isoDate} className="flex flex-col items-center gap-1.5 h-full justify-end">
                  <div className="text-[10px] font-mono text-slate-500 tabular-nums text-center">
                    {bar.totalTzs > 0 ? formatTzs(bar.totalTzs, true).replace('TZS ', '') : '0'}
                  </div>
                  <div className="w-full max-w-[36px] bg-slate-100 rounded-t-lg h-28 flex items-end overflow-hidden">
                    <div
                      className="w-full bg-royal-800 rounded-t-lg transition-all"
                      style={{ height: `${bar.totalTzs > 0 ? pct : 3}%` }}
                    />
                  </div>
                  <div className="text-[11px] font-medium text-slate-600">{bar.label}</div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5">
          <h2 className="font-display font-bold text-base text-royal-950 mb-3">
            {t('Bidhaa Zinazouzwa Zaidi', 'Best-Selling Products')}
          </h2>
          {topProducts.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              {t('Hakuna mauzo yaliyokamilika kwa tarehe hizi.', 'No completed sales in this date filter.')}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {topProducts.map((tp, idx) => (
                <div key={tp.name} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">
                      {idx + 1}. {tp.name}
                    </div>
                    <div className="text-slate-500 tabular-nums">
                      {t('Idadi iliyouzwa', 'Sold qty')}: {tp.qty}
                    </div>
                  </div>
                  <div className="font-mono font-bold text-royal-950 tabular-nums shrink-0">
                    {formatTzs(tp.revenueTzs)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Category, Employee & Store Breakdowns */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <section className="bg-white border border-slate-200 rounded-2xl p-5">
          <h3 className="font-display font-bold text-sm text-royal-950 mb-3">
            {t('Mauzo kwa Kategoria', 'Sales by Category')}
          </h3>
          {salesByCategory.length === 0 ? (
            <p className="text-xs text-slate-500">{t('Hakuna mauzo ya kategoria bado.', 'No category sales yet.')}</p>
          ) : (
            <div className="space-y-2.5 text-xs">
              {salesByCategory.map((c) => (
                <div key={c.name} className="flex items-center justify-between gap-2">
                  <span className="text-slate-700 truncate">{c.name}</span>
                  <span className="font-mono font-semibold text-royal-950 tabular-nums">
                    {formatTzs(c.totalTzs)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-2xl p-5">
          <h3 className="font-display font-bold text-sm text-royal-950 mb-3">
            {t('Mauzo kwa Mfanyakazi', 'Sales by Employee')}
          </h3>
          {salesByEmployee.length === 0 ? (
            <p className="text-xs text-slate-500">{t('Hakuna mauzo ya mfanyakazi katika kipindi hiki.', 'No employee sales in range.')}</p>
          ) : (
            <div className="space-y-2.5 text-xs">
              {salesByEmployee.map((e) => (
                <div key={e.name} className="flex items-center justify-between gap-2">
                  <span className="text-slate-700 truncate">
                    {e.name} ({e.count})
                  </span>
                  <span className="font-mono font-semibold text-royal-950 tabular-nums">
                    {formatTzs(e.totalTzs)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-2xl p-5">
          <h3 className="font-display font-bold text-sm text-royal-950 mb-3">
            {t('Mauzo kwa Duka / Tawi', 'Sales by Store / Branch')}
          </h3>
          <div className="space-y-2.5 text-xs">
            {salesByStore.map((st) => (
              <button
                key={st.branch.id}
                type="button"
                onClick={() => onSelectBranch(st.branch.id)}
                className="w-full flex items-center justify-between gap-2 text-left hover:bg-slate-50 p-1.5 rounded-lg cursor-pointer"
              >
                <span className="text-slate-700 truncate">
                  {st.branch.name} ({st.receipts})
                </span>
                <span className="font-mono font-semibold text-royal-950 tabular-nums">
                  {formatTzs(st.netTzs)}
                </span>
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Quick Actions Footer */}
      {user.role !== 'AUDITOR' && (
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('PRODUCTS')}
            className="min-h-[42px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-royal-950 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4 text-royal-700" />
            <span>{t('Simamia Bidhaa', 'Manage Products')}</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('STAFF_SHIFTS')}
            className="min-h-[42px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-royal-950 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Receipt className="w-4 h-4 text-amber-600" />
            <span>{t('Fungua/Funga Zamu & Matumizi', 'Open/Close Cash Shift & Expenses')}</span>
          </button>
        </div>
      )}
    </div>
  );
};
