import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Building2,
  Coins,
  Landmark,
  Layers,
  Mail,
  MessageCircle,
  ShieldCheck,
  Smartphone,
  Store,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import type { BusinessAppState, BusinessRoute } from '../../businessTypes.ts';
import { useLanguage } from '../../i18n.tsx';
import type { AppModule, AppRoute, AvalonAppState, UserAccount } from '../../types.ts';
import { formatTzs } from '../../utils/formatters.ts';
import type {
  DirectMessagePayload,
  DirectMessageResult,
} from '../../utils/messagingClient.ts';
import {
  computeConsolidatedOverview,
  getDateRangeBounds,
  getSaleRefundedTotal,
  isPostedPosSale,
} from '../../utils/posStorage.ts';

interface OwnerConsolidatedViewProps {
  user: UserAccount;
  moneyState: AvalonAppState;
  businessState: BusinessAppState;
  onSwitchToMoney: (route?: AppRoute) => void;
  onSwitchToBusiness: (businessId: string, route?: BusinessRoute) => void;
  onSetModule: (mod: AppModule) => void;
  demoModeAllowed?: boolean;
  onSendDirectMessage?: (payload: DirectMessagePayload) => Promise<DirectMessageResult>;
}

export const OwnerConsolidatedView: React.FC<OwnerConsolidatedViewProps> = ({
  user,
  moneyState,
  businessState,
  onSwitchToMoney,
  onSwitchToBusiness,
  onSetModule,
  demoModeAllowed = true,
  onSendDirectMessage,
}) => {
  const { t } = useLanguage();
  const [datePreset, setDatePreset] = useState<'TODAY' | '7D' | '30D' | 'ALL'>('30D');
  const [digestSending, setDigestSending] = useState<string | null>(null);
  const [digestNotice, setDigestNotice] = useState<{
    type: 'ok' | 'err';
    msg: string;
  } | null>(null);

  const bounds = useMemo(() => getDateRangeBounds(datePreset), [datePreset]);
  const overview = useMemo(
    () => computeConsolidatedOverview(moneyState, businessState, bounds),
    [moneyState, businessState, bounds]
  );

  // Employee performance across all businesses
  const employeeLeaderboard = useMemo(() => {
    const map = new Map<
      string,
      { name: string; businessName: string; receipts: number; netSalesTzs: number }
    >();
    for (const s of businessState.sales) {
      if (!isPostedPosSale(s)) continue;
      const ts = Date.parse(s.completedAt || s.createdAt);
      if (ts < bounds.startMs || ts > bounds.endMs) continue;
      const bizName =
        businessState.businesses.find((b) => b.id === s.businessId)?.name || s.businessId;
      const net = s.totalTzs - getSaleRefundedTotal(s);
      const prev = map.get(s.cashierUserId);
      if (prev) {
        prev.receipts += 1;
        prev.netSalesTzs += net;
      } else {
        map.set(s.cashierUserId, {
          name: s.cashierName,
          businessName: bizName,
          receipts: 1,
          netSalesTzs: net,
        });
      }
    }
    return [...map.values()].sort((a, b) => b.netSalesTzs - a.netSalesTzs).slice(0, 6);
  }, [businessState, bounds]);

  const reportPhone = (user.phone || '').trim() || '0613601119';
  const reportEmail = (user.email || '').trim();
  const consolidatedDigestText = [
    `AVALON INVESTMENT · RIPOTI KUU (${datePreset})`,
    `-- MONEY SERVICES (${moneyState.branches.length} Matawi) --`,
    `Cash Vault: ${formatTzs(overview.moneyServices.totalCashTzs)}`,
    `Mobile Float: ${formatTzs(overview.moneyServices.totalMobileFloatTzs)}`,
    `Bank Float: ${formatTzs(overview.moneyServices.totalBankBalanceTzs)}`,
    `Kamisheni Iliyothibitishwa: ${formatTzs(overview.moneyServices.confirmedCommissionTzs)}`,
    `-- BIASHARA & POS (${businessState.businesses.length}) --`,
    `Mauzo Halisi (Net Sales): ${formatTzs(overview.totals.posNetSalesTzs)}`,
    `Faida Ghafi (Gross Profit): ${formatTzs(overview.totals.posGrossProfitTzs)}`,
    `Matumizi: ${formatTzs(overview.totals.posExpensesTzs)}`,
    `Cash Shift Wazi: ${formatTzs(overview.totals.posOpenCashTzs)}`,
  ].join('\n');

  return (
    <div className="space-y-6">
      {/* Executive Header + Date Filter */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-800 text-xs font-bold uppercase tracking-wider">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
            <span>
              {t(
                'AVALON INVESTMENT · Muhtasari Mkuu wa Kundi la Biashara',
                'AVALON INVESTMENT · Group Consolidated Executive Overview'
              )}
              {demoModeAllowed ? t(' (MAJARIBIO)', ' (DEMO)') : ''}
            </span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-royal-950 mt-2 tracking-tight">
            {t(
              'Kituo Kikuu: Huduma za Fedha + Biashara Zote',
              'Money Services + Multi-Business Command Center'
            )}
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl leading-relaxed">
            {t(
              'Usimamizi wa pamoja wa mawakala wa fedha na kila biashara huru ya rejareja au huduma.',
              'Unified oversight across agency float operations and every independent retail/service business.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-xs">
            {(['TODAY', '7D', '30D', 'ALL'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setDatePreset(p)}
                className={`min-h-[38px] px-3.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                  datePreset === p
                    ? 'bg-gradient-to-r from-royal-950 to-royal-900 text-amber-300 shadow-sm border border-amber-400/30'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                {p === 'TODAY'
                  ? t('Leo', 'Today')
                  : p === '7D'
                  ? t('Siku 7', '7 Days')
                  : p === '30D'
                  ? t('Siku 30', '30 Days')
                  : t('Yote', 'All Time')}
              </button>
            ))}
          </div>

          {(
            [
              { ch: 'WHATSAPP' as const, label: t('Ripoti Kuu WhatsApp', 'Group Report WhatsApp'), Icon: MessageCircle, cls: 'bg-emerald-600 hover:bg-emerald-700 text-white' },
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
                    subject: `AVALON Group Executive Report (${datePreset})`,
                    body: consolidatedDigestText,
                    messageKind: 'REPORT',
                  });
                  setDigestSending(null);
                  setDigestNotice({ type: res.ok ? 'ok' : 'err', msg: res.notice });
                }}
                className={`min-h-[42px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60 shadow-xs ${btn.cls}`}
              >
                <Icon className="w-4 h-4 text-amber-400" />
                <span>{digestSending === btn.ch ? t('Inatuma...', 'Sending...') : btn.label}</span>
              </button>
            );
          })}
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

      {/* Financial Isolation Notice (Luxury Royal Navy & Gold Card) */}
      <div className="rounded-3xl bg-gradient-to-br from-[#06183e] via-[#092257] to-[#040e26] border border-amber-400/35 text-white p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 shadow-xl relative overflow-hidden">
        <div className="absolute top-0 inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-amber-400 to-transparent opacity-80" />
        <div className="flex items-start gap-3 relative z-10">
          <ShieldCheck className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs sm:text-sm text-blue-100 leading-relaxed">
            <strong className="text-white">{t('Mgawanyo Madhubuti wa Hesabu:', 'Strict Ledger Separation Enforced:')}</strong>{' '}
            {t(
              'Fedha za mawakala na float zimetengwa kabisa na droo za POS, mauzo ya duka na thamani ya stoo. Makadirio ya kamisheni ambayo hayajathibitishwa hayachanganywi na faida ghafi ya POS.',
              'Money Services agent cash & mobile floats are isolated from POS store cash drawers, retail sales, and inventory valuations. Unconfirmed agent commission estimates are never mixed into POS gross profit.'
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0 relative z-10">
          <button
            type="button"
            onClick={() => onSwitchToMoney('DASHBOARD')}
            className="min-h-[40px] px-3.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white whitespace-nowrap cursor-pointer transition-all"
          >
            {t('Huduma za Fedha', 'Money Services')}
          </button>
          {businessState.businesses[0] && (
            <button
              type="button"
              onClick={() =>
                onSwitchToBusiness(businessState.businesses[0].id, 'POS')
              }
              className="min-h-[40px] px-3.5 rounded-xl bg-gradient-to-r from-amber-400 via-amber-300 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-xs font-bold text-royal-950 whitespace-nowrap cursor-pointer shadow-md shadow-amber-500/20 transition-all"
            >
              {t('Biashara POS', 'Business POS')}
            </button>
          )}
          <button
            type="button"
            onClick={() => onSetModule('HOTSPOT_WIFI')}
            className="min-h-[40px] px-3.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white whitespace-nowrap cursor-pointer transition-all"
          >
            Wi-Fi Hotspot
          </button>
          <button
            type="button"
            onClick={() => onSetModule('MESSAGING_CENTER')}
            className="min-h-[40px] px-3.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white whitespace-nowrap cursor-pointer transition-all"
          >
            {t('Ujumbe & Outbox', 'Messaging & Outbox')}
          </button>
          {user.role === 'OWNER' && (
            <button
              type="button"
              onClick={() => onSetModule('EMPLOYMENT_CONTRACTS')}
              className="min-h-[40px] px-3.5 rounded-xl bg-white/10 hover:bg-white/20 border border-amber-400/45 text-xs font-bold text-amber-200 whitespace-nowrap cursor-pointer transition-all"
            >
              {t('Mikataba ya Ajira', 'Staff Contracts')}
            </button>
          )}
        </div>
      </div>

      {/* Group Top Metrics */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Module 1: Money Services Summary Card */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-royal-900 text-amber-400 flex items-center justify-center shrink-0">
                <Landmark className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display font-bold text-base text-royal-950">
                  {t('Moduli 1 · Mtandao wa Huduma za Fedha', 'Module 1 · Money Services Network')}
                </h2>
                <p className="text-xs text-slate-500">
                  {moneyState.branches.length} {t('matawi ya uwakala', 'agency branches')} ·{' '}
                  {overview.moneyServices.confirmedTxCount} {t('miamala iliyothibitishwa', 'confirmed tx')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onSwitchToMoney('DASHBOARD')}
              className="text-xs font-semibold text-royal-800 hover:text-royal-950 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>{t('Simamia', 'Manage')}</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-1">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-[11px] font-medium text-slate-500">{t('Kasha la Taslimu', 'Agency Cash Vault')}</div>
              <div className="mt-1 font-mono font-bold text-sm text-royal-950 tabular-nums">
                {formatTzs(overview.moneyServices.totalCashTzs, true)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-[11px] font-medium text-slate-500">{t('Float ya Simu', 'Mobile Money Float')}</div>
              <div className="mt-1 font-mono font-bold text-sm text-royal-950 tabular-nums">
                {formatTzs(overview.moneyServices.totalMobileFloatTzs, true)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-[11px] font-medium text-slate-500">{t('Float ya Benki', 'Bank Agency Float')}</div>
              <div className="mt-1 font-mono font-bold text-sm text-royal-950 tabular-nums">
                {formatTzs(overview.moneyServices.totalBankBalanceTzs, true)}
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div>
              <span className="text-slate-500">{t('Kamisheni Zilizothibitishwa: ', 'Confirmed Commissions: ')}</span>
              <span className="font-mono font-bold text-emerald-700 tabular-nums">
                {formatTzs(overview.moneyServices.confirmedCommissionTzs)}
              </span>
            </div>
            <div>
              <span className="text-slate-500">{t('Kadiriwa Zinasubiri: ', 'Est. Pending Settlement: ')}</span>
              <span className="font-mono font-semibold text-amber-700 tabular-nums">
                {formatTzs(overview.moneyServices.unconfirmedEstimatedCommissionTzs)}
              </span>
            </div>
          </div>
        </section>

        {/* Module 2: All Independent Businesses Summary Card */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-amber-400 text-royal-950 flex items-center justify-center shrink-0">
                <Store className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display font-bold text-base text-royal-950">
                  {t('Moduli 2 · Kundi la Biashara & POS', 'Module 2 · Business Management Group')}
                </h2>
                <p className="text-xs text-slate-500">
                  {businessState.businesses.length} {t('biashara huru', 'independent businesses')} ·{' '}
                  {businessState.branches.length} {t('maduka', 'stores')}
                </p>
              </div>
            </div>
            {businessState.businesses[0] && (
              <button
                type="button"
                onClick={() =>
                  onSwitchToBusiness(businessState.businesses[0].id, 'BIZ_DASHBOARD')
                }
                className="text-xs font-semibold text-royal-800 hover:text-royal-950 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <span>{t('Fungua POS', 'Open POS')}</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-1">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-[11px] font-medium text-slate-500">{t('Jumla ya Mauzo Halisi', 'Total POS Net Sales')}</div>
              <div className="mt-1 font-mono font-bold text-sm text-royal-950 tabular-nums">
                {formatTzs(overview.totals.posNetSalesTzs)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-[11px] font-medium text-slate-500">{t('Faida Ghafi (Bila Kodi)', 'Gross Profit (Ex-Tax)')}</div>
              <div className="mt-1 font-mono font-bold text-sm text-emerald-700 tabular-nums">
                {formatTzs(overview.totals.posGrossProfitTzs)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-[11px] font-medium text-slate-500">{t('Thamani ya Stoo', 'Inventory Valuation')}</div>
              <div className="mt-1 font-mono font-bold text-sm text-royal-950 tabular-nums">
                {formatTzs(overview.totals.posStockValuationTzs, true)}
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div>
              <span className="text-slate-500">{t('Matumizi ya Duka: ', 'Store Expenses: ')}</span>
              <span className="font-mono font-semibold text-rose-700 tabular-nums">
                {formatTzs(overview.totals.posExpensesTzs)}
              </span>
            </div>
            <div>
              <span className="text-slate-500">{t('Taslimu Droo za POS Wazi: ', 'Open POS Drawer Cash: ')}</span>
              <span className="font-mono font-bold text-royal-900 tabular-nums">
                {formatTzs(overview.totals.posOpenCashTzs)}
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* Per-Business Breakdown Cards */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-royal-950 flex items-center gap-2">
            <Layers className="w-4 h-4 text-amber-600" />
            <span>{t('Utendaji wa Kila Biashara Huru', 'Independent Business Performance')}</span>
          </h2>
          <span className="text-xs text-slate-500">
            {t(
              'Kila biashara ina stoo, bei, zamu na daftari lake linalojitegemea',
              'Each business maintains isolated inventory, pricing, shifts, and ledgers'
            )}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {overview.businesses.map(({ business, metrics, branchCount, supplierOwedTzs }) => (
            <div
              key={business.id}
              className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-royal-700 transition-colors"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-[11px] font-mono font-semibold text-amber-700 uppercase">
                    {business.code} · {business.industry.replace('_', ' ')} · {branchCount} {t(branchCount === 1 ? 'duka' : 'maduka', branchCount === 1 ? 'store' : 'stores')}
                  </div>
                  <h3 className="font-display font-bold text-lg text-royal-950 mt-0.5">
                    {business.name}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">{business.description}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onSwitchToBusiness(business.id, 'POS')}
                  className="min-h-[40px] px-3 rounded-xl bg-royal-900 hover:bg-royal-800 text-white text-xs font-semibold whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5"
                >
                  <span>{t('Fungua POS', 'Open POS')}</span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-amber-400" />
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">{t('Mauzo Halisi', 'Net Sales')}</div>
                  <div className="font-mono font-bold text-royal-950 tabular-nums mt-0.5">
                    {formatTzs(metrics.netSalesTzs)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{t('Faida Ghafi', 'Gross Profit')}</div>
                  <div className="font-mono font-bold text-emerald-700 tabular-nums mt-0.5">
                    {formatTzs(metrics.grossProfitTzs)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{t('Thamani ya Stoo', 'Stock Value')}</div>
                  <div className="font-mono font-semibold text-slate-800 tabular-nums mt-0.5">
                    {formatTzs(metrics.stockValuationCostTzs, true)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{t('Tahadhari', 'Alerts')}</div>
                  <div className="font-mono font-semibold tabular-nums mt-0.5">
                    <span className={metrics.outOfStockCount > 0 ? 'text-red-600' : 'text-slate-700'}>
                      {metrics.outOfStockCount} {t('Imeisha', 'OOS')}
                    </span>
                    {' · '}
                    <span className={metrics.lowStockCount > 0 ? 'text-amber-700' : 'text-slate-700'}>
                      {metrics.lowStockCount} {t('Chini', 'Low')}
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-4 text-slate-600 tabular-nums">
                  <span>{t('Risiti', 'Receipts')}: <strong>{metrics.receiptCount}</strong></span>
                  <span>{t('Matumizi', 'Expenses')}: <strong>{formatTzs(metrics.expensesTotalTzs)}</strong></span>
                  <span>{t('Deni la Wasambazaji', 'Supplier Owed')}: <strong>{formatTzs(supplierOwedTzs)}</strong></span>
                </div>
                <button
                  type="button"
                  onClick={() => onSwitchToBusiness(business.id, 'BIZ_DASHBOARD')}
                  className="font-semibold text-royal-800 hover:underline cursor-pointer whitespace-nowrap"
                >
                  {t('Dashibodi ya Biashara →', 'Back Office Dashboard →')}
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Branch & Employee Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="bg-white border border-slate-200 rounded-2xl p-5">
          <h3 className="font-display font-bold text-base text-royal-950 flex items-center gap-2 mb-3">
            <Building2 className="w-4 h-4 text-royal-800" />
            <span>{t('Matawi Bora ya Huduma za Fedha', 'Top Money Services Branches')}</span>
          </h3>
          <div className="divide-y divide-slate-100 text-xs">
            {moneyState.branches.map((br) => {
              const brTxs = moneyState.transactions.filter(
                (t) => t.branchId === br.id && t.status === 'CONFIRMED' && t.type !== 'REVERSAL'
              );
              const vol = brTxs.reduce((acc, t) => acc + t.amountTzs, 0);
              return (
                <div key={br.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">{br.name}</div>
                    <div className="text-slate-500">
                      {br.code} · {br.region} · {brTxs.length} {t('miamala', 'tx')}
                    </div>
                  </div>
                  <div className="font-mono font-bold text-royal-950 tabular-nums">
                    {formatTzs(vol)}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-2xl p-5">
          <h3 className="font-display font-bold text-base text-royal-950 flex items-center gap-2 mb-3">
            <Users className="w-4 h-4 text-amber-600" />
            <span>{t('Wafanyakazi Bora wa POS', 'Top Business POS Staff')}</span>
          </h3>
          {employeeLeaderboard.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">
              {t('Hakuna risiti za POS zilizokamilika katika kipindi hiki.', 'No completed POS receipts in the selected period.')}
            </p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {employeeLeaderboard.map((emp) => (
                <div key={emp.name} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">{emp.name}</div>
                    <div className="text-slate-500">
                      {emp.businessName} · {emp.receipts} {t('risiti', emp.receipts === 1 ? 'receipt' : 'receipts')}
                    </div>
                  </div>
                  <div className="font-mono font-bold text-emerald-700 tabular-nums">
                    {formatTzs(emp.netSalesTzs)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
