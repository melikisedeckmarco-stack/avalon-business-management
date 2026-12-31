import React from 'react';
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Building2,
  Coins,
  Mail,
  MessageCircle,
  PlusCircle,
  Smartphone,
  Wallet,
} from 'lucide-react';
import { PROVIDERS } from '../data/demoData';
import { getTxTypeLabel, useLanguage } from '../i18n';
import type {
  AppRoute,
  Branch,
  BranchCalculatedBalances,
  ProviderId,
  ReconciliationRecord,
  Transaction,
  TransactionType,
  UserAccount,
} from '../types';
import { EveningClosingCheckBox } from './EveningClosingCheckBox';
import { SeasonalHolidayBanner } from './SeasonalHolidayBanner';
import {
  BANK_AGENCY_PROVIDERS,
  formatTimeShort,
  formatTzs,
  MOBILE_MONEY_PROVIDERS,
  PROVIDER_NAMES,
  SYNC_STATUS_LABELS,
  TRANSACTION_TYPE_LABELS,
} from '../utils/formatters';
import type {
  DirectMessagePayload,
  DirectMessageResult,
} from '../utils/messagingClient';

interface DashboardViewProps {
  user: UserAccount;
  branches: Branch[];
  balancesByBranch: Record<string, BranchCalculatedBalances>;
  selectedBranchId: string;
  onSelectBranch: (id: string) => void;
  transactions: Transaction[];
  reconciliations?: ReconciliationRecord[];
  onSubmitReconciliation?: (payload: {
    branchId: string;
    actualCashTzs: number;
    actualChannels: Record<ProviderId, number>;
    explanation: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onNavigate: (route: AppRoute) => void;
  onQuickStartTx: (type: TransactionType) => void;
  onSendDirectMessage?: (payload: DirectMessagePayload) => Promise<DirectMessageResult>;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  branches,
  balancesByBranch,
  selectedBranchId,
  onSelectBranch,
  transactions,
  reconciliations = [],
  onSubmitReconciliation,
  onNavigate,
  onQuickStartTx,
  onSendDirectMessage,
}) => {
  const [digestSending, setDigestSending] = React.useState<string | null>(null);
  const [digestNotice, setDigestNotice] = React.useState<{
    type: 'ok' | 'err';
    msg: string;
  } | null>(null);
  const { lang, t } = useLanguage();
  const isOwnerOrAuditor = user.role === 'OWNER' || user.role === 'AUDITOR';
  const canRecord = user.role !== 'AUDITOR';

  const scopedBranches = isOwnerOrAuditor
    ? selectedBranchId === 'ALL'
      ? branches
      : branches.filter((b) => b.id === selectedBranchId)
    : branches.filter((b) => b.id === user.branchId);

  const scopedTransactions = transactions.filter((tx) => {
    if (user.role === 'CASHIER') {
      return tx.branchId === user.branchId && tx.userId === user.id;
    }
    if (user.role === 'MANAGER') {
      return tx.branchId === user.branchId;
    }
    return selectedBranchId === 'ALL' ? true : tx.branchId === selectedBranchId;
  });

  const activeConfirmedTx = scopedTransactions.filter(
    (tx) => tx.status === 'CONFIRMED' && tx.type !== 'REVERSAL'
  );
  const pendingScopedCount = scopedTransactions.filter(
    (tx) => tx.status === 'PENDING'
  ).length;
  const failedScopedCount = scopedTransactions.filter(
    (tx) => tx.status === 'FAILED'
  ).length;

  const branchTransactionsForVolume = transactions.filter((tx) => {
    if (tx.status !== 'CONFIRMED' || tx.type === 'REVERSAL') return false;
    if (isOwnerOrAuditor) {
      return selectedBranchId === 'ALL' ? true : tx.branchId === selectedBranchId;
    }
    return tx.branchId === user.branchId;
  });

  const totalCash = scopedBranches.reduce(
    (acc, b) => acc + (balancesByBranch[b.id]?.currentCashTzs ?? 0),
    0
  );
  const totalMobileFloat = scopedBranches.reduce(
    (acc, b) => acc + (balancesByBranch[b.id]?.totalMobileFloatTzs ?? 0),
    0
  );
  const totalBankBalance = scopedBranches.reduce(
    (acc, b) => acc + (balancesByBranch[b.id]?.totalBankBalanceTzs ?? 0),
    0
  );
  const totalFloat = totalMobileFloat + totalBankBalance;

  const confirmedVolume = activeConfirmedTx.reduce(
    (acc, tx) => acc + tx.amountTzs,
    0
  );
  const estimatedCommission = activeConfirmedTx.reduce(
    (acc, tx) => acc + tx.estimatedCommissionTzs,
    0
  );
  const confirmedProfit = activeConfirmedTx.reduce(
    (acc, tx) => acc + (tx.confirmedProfitTzs ?? 0),
    0
  );

  const providerFloatTotals: Record<ProviderId, number> = {
    M_PESA: 0,
    AIRTEL_MONEY: 0,
    YAS_TIGO_PESA: 0,
    HALOPESA: 0,
    CRDB: 0,
    NMB: 0,
  };
  scopedBranches.forEach((b) => {
    const bal = balancesByBranch[b.id];
    if (!bal) return;
    (Object.keys(providerFloatTotals) as ProviderId[]).forEach((pid) => {
      providerFloatTotals[pid] += bal.providers[pid].currentBalanceTzs;
    });
  });

  const recentTx = scopedTransactions.slice(0, 6);
  const branchNameMap = Object.fromEntries(branches.map((b) => [b.id, b.name]));

  const reportPhone = (user.phone || '').trim() || '0613601119';
  const reportEmail = (user.email || '').trim();
  const scopeTitle =
    selectedBranchId === 'ALL' && isOwnerOrAuditor
      ? `Matawi Yote (${branches.length})`
      : scopedBranches[0]?.name || 'Tawi';
  const digestText = [
    `AVALON MONEY SERVICES · MUHTASARI WA SIKU`,
    `Eneo: ${scopeTitle}`,
    `Jumla ya Mtaji (Liquidity): ${formatTzs(totalCash + totalFloat)}`,
    `Fedha Taslimu (Cash): ${formatTzs(totalCash)}`,
    `Float ya Simu: ${formatTzs(totalMobileFloat)}`,
    `Salio la Benki: ${formatTzs(totalBankBalance)}`,
    `Miamala Iliyothibitishwa: ${activeConfirmedTx.length} (${formatTzs(confirmedVolume)})`,
    `Kamisheni Kadiriwa: ${formatTzs(estimatedCommission)}`,
    `Faida Iliyothibitishwa: ${formatTzs(confirmedProfit)}`,
  ].join('\n');

  return (
    <div className="space-y-6">
      <SeasonalHolidayBanner compact showScheduleDrawer />
      {/* Executive Royal Gold Summary Banner */}
      <section className="rounded-3xl bg-gradient-to-br from-[#06183e] via-[#092257] to-[#040e26] border border-amber-400/35 text-white p-6 sm:p-8 shadow-xl relative overflow-hidden">
        {/* Subtle Gold Shimmer Top Line */}
        <div className="absolute top-0 inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-amber-400 to-transparent opacity-80" />

        <div className="flex flex-col md:flex-row md:items-end justify-between gap-5 relative z-10">
          <div>
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-amber-400/15 border border-amber-400/30 text-amber-300 text-[11px] font-bold tracking-wide uppercase">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
              <span>
                {user.role === 'OWNER'
                  ? 'Owner Executive Overview'
                  : user.role === 'AUDITOR'
                  ? 'Auditor Read-Only Oversight'
                  : user.role === 'MANAGER'
                  ? 'Branch Manager Overview'
                  : 'Cashier Teller Shift'}
                {' · '}
                {selectedBranchId === 'ALL' && isOwnerOrAuditor
                  ? `All ${branches.length} Tanzania Branches`
                  : scopedBranches[0]?.name}
              </span>
            </div>
            <h1 className="mt-3 font-display text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-white tabular-nums drop-shadow-sm">
              {formatTzs(totalCash + totalFloat)}
            </h1>
            <p className="mt-1.5 text-xs sm:text-sm text-blue-100/85 max-w-2xl leading-relaxed">
              {t(
                'Mtaji Wote Uliopo (Fedha Taslimu + Float ya Simu na Benki · Bila Kamisheni Kadiriwa)',
                'Available Liquidity (Derived from Opening Balances + Confirmed Transactions · Excludes Estimated Commissions)'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {canRecord && (
              <button
                type="button"
                onClick={() => onNavigate('RECORD')}
                className="min-h-[46px] px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-400 via-amber-300 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-royal-950 font-extrabold text-sm flex items-center gap-2 shadow-lg shadow-amber-400/25 transition-all cursor-pointer whitespace-nowrap active:scale-98"
              >
                <PlusCircle className="w-4 h-4" />
                <span>{t('Rekodi Muamala', 'Record Transaction')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('REPORTS')}
              className="min-h-[46px] px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white font-semibold text-sm flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap"
            >
              <span>{t('Ripoti & Hesabu', 'Reports & Recon')}</span>
              <ArrowRight className="w-4 h-4 text-amber-300" />
            </button>
            {(
              [
                { ch: 'WHATSAPP' as const, label: 'WhatsApp', Icon: MessageCircle, cls: 'bg-emerald-600 hover:bg-emerald-500 text-white' },
                { ch: 'SMS' as const, label: 'SMS', Icon: Smartphone, cls: 'bg-white/10 hover:bg-white/20 text-white' },
                { ch: 'EMAIL' as const, label: 'Email', Icon: Mail, cls: 'bg-white/10 hover:bg-white/20 text-white' },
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
                      subject: `AVALON Money Summary · ${scopeTitle}`,
                      body: digestText,
                      messageKind: 'REPORT',
                    });
                    setDigestSending(null);
                    setDigestNotice({ type: res.ok ? 'ok' : 'err', msg: res.notice });
                  }}
                  className={`min-h-[44px] px-3.5 py-2.5 rounded-xl font-semibold text-xs flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60 ${btn.cls}`}
                >
                  <Icon className="w-4 h-4 text-amber-300" />
                  <span>{digestSending === btn.ch ? 'Inatuma...' : btn.label}</span>
                </button>
              );
            })}
          </div>
        </div>
        {digestNotice && (
          <div
            className={`mt-3 rounded-xl px-3.5 py-2 text-xs font-medium ${
              digestNotice.type === 'ok'
                ? 'bg-emerald-500/20 border border-emerald-300/40 text-emerald-100'
                : 'bg-red-500/20 border border-red-300/40 text-red-100'
            }`}
          >
            {digestNotice.msg}
          </div>
        )}

        {/* 5-Column KPI Strip */}
        <div className="mt-6 pt-5 border-t border-white/10 grid grid-cols-2 lg:grid-cols-5 gap-4 sm:gap-5">
          <div>
            <div className="text-xs text-blue-200/80">
              {t('Fedha Taslimu (Physical Cash)', 'Physical Cash')}
            </div>
            <div className="mt-1 font-display text-lg sm:text-xl font-bold text-white tabular-nums">
              {formatTzs(totalCash, true)}
            </div>
            <div className="text-[11px] font-mono text-blue-200/70 tabular-nums mt-0.5">
              {formatTzs(totalCash)}
            </div>
          </div>

          <div>
            <div className="text-xs text-blue-200/80">
              {t('Float ya Simu (Mitandao 4)', 'Mobile Money Float')}
            </div>
            <div className="mt-1 font-display text-lg sm:text-xl font-bold text-white tabular-nums">
              {formatTzs(totalMobileFloat, true)}
            </div>
            <div className="text-[11px] font-mono text-blue-200/70 tabular-nums mt-0.5">
              {t('M-Pesa, Airtel, Yas/Tigo, HaloPesa', '4 mobile channels')}
            </div>
          </div>

          <div>
            <div className="text-xs text-blue-200/80">
              {t('Salio la Benki (Wakala)', 'Bank Agency Balance')}
            </div>
            <div className="mt-1 font-display text-lg sm:text-xl font-bold text-white tabular-nums">
              {formatTzs(totalBankBalance, true)}
            </div>
            <div className="text-[11px] font-mono text-blue-200/70 tabular-nums mt-0.5">
              CRDB &amp; NMB
            </div>
          </div>

          <div>
            <div className="text-xs text-blue-200/80">
              {t('Miamala Iliyothibitishwa', 'Confirmed Volume')}
            </div>
            <div className="mt-1 font-display text-lg sm:text-xl font-bold text-white tabular-nums">
              {formatTzs(confirmedVolume, true)}
            </div>
            <div className="text-[11px] font-mono text-blue-200/70 tabular-nums mt-0.5">
              {activeConfirmedTx.length} confirmed · {pendingScopedCount} pending ·{' '}
              {failedScopedCount} failed
            </div>
          </div>

          <div className="col-span-2 lg:col-span-1">
            <div className="text-xs text-blue-200/80">
              {t('Faida Halisi / Kamisheni', 'Confirmed Profit / Est. Comm')}
            </div>
            <div className="mt-1 font-display text-lg sm:text-xl font-bold text-emerald-300 tabular-nums">
              {formatTzs(confirmedProfit)}
            </div>
            <div className="text-[11px] font-mono text-amber-300 tabular-nums mt-0.5">
              {t('Kadiriwa', 'Est.')}: {formatTzs(estimatedCommission)}
            </div>
          </div>
        </div>
      </section>

      {/* Daily Shift Closing Check Box (Saa 2:00 - 4:00 Usiku / 20:00 - 22:00) */}
      <EveningClosingCheckBox
        user={user}
        branches={branches}
        balancesByBranch={balancesByBranch}
        selectedBranchId={selectedBranchId}
        transactions={transactions}
        reconciliations={reconciliations}
        onSubmitReconciliation={onSubmitReconciliation}
      />

      {/* Cashier Quick-Action Bar */}
      {user.role === 'CASHIER' && (
        <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-base font-bold text-royal-950">
              {t('Kuingiza Muamala Haraka', 'Quick Teller Entry')}
            </h2>
            <span className="text-xs text-slate-500">
              {t('Gusa aina ya muamala kuanza', 'Tap transaction type to start')}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5">
            {(
              [
                'CASH_IN',
                'CASH_OUT',
                'LIPA_CASHOUT',
                'MONEY_TRANSFER',
                'BANK_DEPOSIT',
                'BANK_WITHDRAWAL',
                'FLOAT_TRANSFER',
              ] as TransactionType[]
            ).map((txType) => (
              <button
                key={txType}
                type="button"
                onClick={() => onQuickStartTx(txType)}
                className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  txType === 'LIPA_CASHOUT'
                    ? 'border-amber-300 bg-amber-50/70 hover:bg-amber-100/70'
                    : 'border-slate-200 hover:border-royal-700 hover:bg-blue-50/60'
                }`}
              >
                <div className="text-xs font-semibold text-royal-950">
                  {getTxTypeLabel(txType, lang)}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {txType === 'FLOAT_TRANSFER'
                    ? 'Mobile ↔ Bank'
                    : txType === 'LIPA_CASHOUT'
                    ? 'Maokoto / 5%'
                    : txType.startsWith('BANK')
                    ? 'CRDB / NMB'
                    : 'Mobile Money'}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Main Two-Column Content Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-6">
          <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <h2 className="font-display text-base font-bold text-royal-950">
                  {t('Cash & Salio la Kila Mtandao / Benki', 'Physical Cash & Provider/Bank Balances')}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t(
                    'Inakokotolewa moja kwa moja kutoka salio la mwanzo na miamala iliyothibitishwa',
                    'Derived automatically from opening balances and confirmed entries'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('FLOATS')}
                className="text-xs font-semibold text-royal-800 hover:text-royal-950 whitespace-nowrap cursor-pointer min-h-[36px] px-2"
              >
                {t('Mgawanyo wa Matawi', 'Branch Breakdown & Audit')}
              </button>
            </div>

            <div className="space-y-3">
              <div className="p-4 rounded-2xl border border-amber-300/80 bg-gradient-to-r from-amber-50/95 via-amber-100/50 to-amber-50/95 shadow-xs flex items-center justify-between gap-3 transition-all hover:border-amber-400">
                <div>
                  <span className="text-xs font-bold text-royal-950 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-500" />
                    <span>{t('Fedha Taslimu Mkononi (Physical Cash)', 'Physical Cash on Hand')}</span>
                  </span>
                  <div className="text-[11px] text-slate-600 mt-0.5">
                    {t('Droo ya fedha taslimu tawi husika', 'Branch physical cash drawer')}
                  </div>
                </div>
                <div className="font-mono text-lg font-extrabold text-royal-950 tabular-nums">
                  {formatTzs(totalCash)}
                </div>
              </div>

              <div className="text-xs font-semibold text-slate-500">
                {t('Float za Mitandao ya Simu', 'Mobile Money Floats')} ({formatTzs(totalMobileFloat)})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {MOBILE_MONEY_PROVIDERS.map((pid) => {
                  const provider = PROVIDERS.find((p) => p.id === pid)!;
                  const balance = providerFloatTotals[pid];
                  return (
                    <div
                      key={pid}
                      className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <span
                          className={`text-xs font-bold px-2 py-0.5 rounded ${provider.accentBg} ${provider.accentText}`}
                        >
                          {provider.name}
                        </span>
                        <div className="mt-2 font-mono text-sm font-bold text-slate-900 tabular-nums">
                          {formatTzs(balance)}
                        </div>
                      </div>
                      <div className="text-[11px] text-slate-500 text-right shrink-0">
                        {provider.operatorLabel}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="pt-2 text-xs font-semibold text-slate-500">
                Bank Agency Balances ({formatTzs(totalBankBalance)})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {BANK_AGENCY_PROVIDERS.map((pid) => {
                  const provider = PROVIDERS.find((p) => p.id === pid)!;
                  const balance = providerFloatTotals[pid];
                  return (
                    <div
                      key={pid}
                      className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <span
                          className={`text-xs font-bold px-2 py-0.5 rounded ${provider.accentBg} ${provider.accentText}`}
                        >
                          {provider.name}
                        </span>
                        <div className="mt-2 font-mono text-sm font-bold text-slate-900 tabular-nums">
                          {formatTzs(balance)}
                        </div>
                      </div>
                      <div className="text-[11px] text-slate-500 text-right shrink-0">
                        {provider.operatorLabel}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Owner & Auditor Multi-Branch Performance */}
          {isOwnerOrAuditor && (
            <section className="bg-white border border-slate-200 rounded-2xl p-5">
              <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-100">
                <div>
                  <h2 className="font-display text-base font-bold text-royal-950">
                    Branch Performance
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Tap any branch to filter dashboard &amp; ledger
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('BRANCHES')}
                  className="text-xs font-semibold text-royal-800 hover:text-royal-950 cursor-pointer whitespace-nowrap"
                >
                  All Branches
                </button>
              </div>

              <div className="mt-4 space-y-3">
                {branches.map((branch) => {
                  const bal = balancesByBranch[branch.id];
                  const brConfirmedTx = transactions.filter(
                    (t) =>
                      t.branchId === branch.id &&
                      t.status === 'CONFIRMED' &&
                      t.type !== 'REVERSAL'
                  );
                  const brVol = brConfirmedTx.reduce(
                    (a, t) => a + t.amountTzs,
                    0
                  );
                  const brEstComm = brConfirmedTx.reduce(
                    (a, t) => a + t.estimatedCommissionTzs,
                    0
                  );
                  const targetPct = Math.min(
                    100,
                    Math.round((brVol / Math.max(1, branch.dailyTargetTzs)) * 100)
                  );
                  const isSelected = selectedBranchId === branch.id;

                  return (
                    <button
                      key={branch.id}
                      type="button"
                      onClick={() =>
                        onSelectBranch(isSelected ? 'ALL' : branch.id)
                      }
                      className={`w-full text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-royal-700 bg-blue-50/50'
                          : 'border-slate-200 hover:border-slate-300 bg-white'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Building2 className="w-4 h-4 text-royal-800 shrink-0" />
                          <span className="font-display font-bold text-sm text-royal-950 truncate">
                            {branch.name}
                          </span>
                          <span className="text-xs font-mono text-slate-500">
                            {branch.code}
                          </span>
                        </div>
                        <span className="text-xs font-medium text-amber-800 font-mono tabular-nums">
                          Est. Comm: {formatTzs(brEstComm)}
                        </span>
                      </div>

                      <div className="mt-3 grid grid-cols-4 gap-2 text-xs">
                        <div>
                          <div className="text-slate-500">Cash</div>
                          <div className="font-mono font-semibold text-slate-900 tabular-nums">
                            {formatTzs(bal?.currentCashTzs ?? 0, true)}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500">Mobile Float</div>
                          <div className="font-mono font-semibold text-slate-900 tabular-nums">
                            {formatTzs(bal?.totalMobileFloatTzs ?? 0, true)}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500">Bank Bal</div>
                          <div className="font-mono font-semibold text-slate-900 tabular-nums">
                            {formatTzs(bal?.totalBankBalanceTzs ?? 0, true)}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500">Confirmed Vol</div>
                          <div className="font-mono font-semibold text-royal-900 tabular-nums">
                            {formatTzs(brVol, true)}
                          </div>
                        </div>
                      </div>

                      <div className="mt-3">
                        <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                          <span>Manager: {branch.managerName}</span>
                          <span className="font-mono tabular-nums">
                            {targetPct}% of{' '}
                            {formatTzs(branch.dailyTargetTzs, true)} target
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-royal-800 rounded-full"
                            style={{ width: `${targetPct}%` }}
                          />
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Manager / Cashier Branch Summary */}
          {!isOwnerOrAuditor && scopedBranches[0] && (
            <section className="bg-white border border-slate-200 rounded-2xl p-5">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h2 className="font-display text-base font-bold text-royal-950">
                  Assigned Branch Summary
                </h2>
                <span className="text-xs font-mono text-slate-500">
                  {scopedBranches[0].code}
                </span>
              </div>
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <Wallet className="w-4 h-4 text-royal-800" />
                    <span>Opening Cash</span>
                  </div>
                  <div className="mt-1.5 font-mono font-bold text-slate-900 tabular-nums">
                    {formatTzs(scopedBranches[0].openingCashTzs)}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <Coins className="w-4 h-4 text-amber-600" />
                    <span>
                      {user.role === 'CASHIER'
                        ? 'My Confirmed Vol'
                        : 'Branch Confirmed Vol'}
                    </span>
                  </div>
                  <div className="mt-1.5 font-mono font-bold text-slate-900 tabular-nums">
                    {formatTzs(
                      branchTransactionsForVolume.reduce(
                        (acc, tx) => acc + tx.amountTzs,
                        0
                      )
                    )}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <Smartphone className="w-4 h-4 text-royal-800" />
                    <span>Your Device ID</span>
                  </div>
                  <div className="mt-1.5 font-mono font-bold text-slate-900 text-xs">
                    {user.deviceId}
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>

        {/* Right Column: Recent Transactions Feed */}
        <div className="lg:col-span-5">
          <section className="bg-white border border-slate-200 rounded-2xl p-5">
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-100">
              <div>
                <h2 className="font-display text-base font-bold text-royal-950">
                  {user.role === 'CASHIER'
                    ? 'My Shift Transactions'
                    : 'Recent Transactions'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Confirmed entries update balances; Pending/Failed do not
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('LEDGER')}
                className="text-xs font-semibold text-royal-800 hover:text-royal-950 cursor-pointer whitespace-nowrap"
              >
                View All
              </button>
            </div>

            {recentTx.length === 0 ? (
              <div className="py-10 text-center space-y-3">
                <p className="text-sm text-slate-600">
                  No transactions recorded in this view yet.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {recentTx.map((tx) => {
                  const isIncomingCash =
                    tx.type === 'CASH_IN' ||
                    tx.type === 'BANK_DEPOSIT' ||
                    tx.type === 'MONEY_TRANSFER';
                  return (
                    <div
                      key={tx.id}
                      className="py-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                            tx.status === 'FAILED' || tx.status === 'REVERSED'
                              ? 'bg-red-50 text-red-700'
                              : tx.status === 'PENDING'
                              ? 'bg-amber-50 text-amber-700'
                              : isIncomingCash
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-blue-50 text-royal-800'
                          }`}
                        >
                          {isIncomingCash ? (
                            <ArrowDownLeft className="w-4 h-4" />
                          ) : (
                            <ArrowUpRight className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 truncate">
                            {PROVIDER_NAMES[tx.provider]}
                            {tx.destinationProvider
                              ? ` → ${PROVIDER_NAMES[tx.destinationProvider]}`
                              : ''}{' '}
                            · {TRANSACTION_TYPE_LABELS[tx.type]}
                          </div>
                          <div className="text-xs text-slate-500 truncate mt-0.5">
                            <span className="font-mono">{tx.reference}</span>
                            {' · '}
                            <span>{tx.userName}</span>
                            {isOwnerOrAuditor && (
                              <>
                                {' · '}
                                <span>{branchNameMap[tx.branchId]}</span>
                              </>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {formatTimeShort(tx.createdAt)} ·{' '}
                            <span
                              className={
                                tx.status === 'CONFIRMED'
                                  ? 'text-emerald-700 font-semibold'
                                  : tx.status === 'PENDING'
                                  ? 'text-amber-700 font-semibold'
                                  : 'text-red-700 font-semibold'
                              }
                            >
                              {tx.status}
                            </span>
                            {' · '}
                            <span
                              className={
                                tx.syncStatus === 'SYNC_FAILED'
                                  ? 'text-red-700 font-semibold'
                                  : tx.syncStatus === 'PENDING_SYNC'
                                  ? 'text-amber-700 font-semibold'
                                  : 'text-slate-500'
                              }
                            >
                              {SYNC_STATUS_LABELS[tx.syncStatus]}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div
                          className={`font-mono text-sm font-bold tabular-nums ${
                            tx.status === 'FAILED' || tx.status === 'REVERSED'
                              ? 'line-through text-slate-400'
                              : 'text-slate-900'
                          }`}
                        >
                          {formatTzs(tx.amountTzs)}
                        </div>
                        {tx.type === 'LIPA_CASHOUT' && tx.payoutCashTzs !== undefined ? (
                          <div className="font-mono text-[11px] text-emerald-700 font-semibold tabular-nums">
                            {t('Cash', 'Paid')}: {formatTzs(tx.payoutCashTzs, true)} · +{formatTzs(tx.confirmedProfitTzs ?? tx.estimatedCommissionTzs)}
                          </div>
                        ) : (
                          <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                            Est: {formatTzs(tx.estimatedCommissionTzs)}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
