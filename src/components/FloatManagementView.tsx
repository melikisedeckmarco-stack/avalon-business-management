import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Building2,
  History,
  Landmark,
  Plus,
  Smartphone,
  Wallet,
} from 'lucide-react';
import { PROVIDERS } from '../data/demoData';
import { useLanguage } from '../i18n';
import type {
  BalanceAuditRecord,
  Branch,
  BranchCalculatedBalances,
  FloatAdjustment,
  ProviderId,
  Transaction,
  UserAccount,
} from '../types';
import { buildBalanceAuditTrail } from '../utils/balanceEngine';
import {
  BANK_AGENCY_PROVIDERS,
  formatDateTime,
  formatTzs,
  MOBILE_MONEY_PROVIDERS,
  PROVIDER_NAMES,
} from '../utils/formatters';
import { SuccessNoticeBanner } from './SuccessNoticeBanner';

interface FloatManagementViewProps {
  user: UserAccount;
  branches: Branch[];
  balancesByBranch: Record<string, BranchCalculatedBalances>;
  selectedBranchId: string;
  transactions: Transaction[];
  adjustments: FloatAdjustment[];
  onAdjustFloat: (payload: {
    branchId: string;
    target: ProviderId | 'CASH_VAULT';
    direction: 'TOP_UP' | 'REDUCE';
    amountTzs: number;
    reference: string;
    notes: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}

export const FloatManagementView: React.FC<FloatManagementViewProps> = ({
  user,
  branches,
  balancesByBranch,
  selectedBranchId,
  transactions,
  adjustments,
  onAdjustFloat,
}) => {
  const { t } = useLanguage();
  const canEditFloat = user.role === 'OWNER' || user.role === 'MANAGER';
  const isOwnerOrAuditor = user.role === 'OWNER' || user.role === 'AUDITOR';

  const visibleBranches = useMemo(
    () =>
      isOwnerOrAuditor
        ? selectedBranchId === 'ALL'
          ? branches
          : branches.filter((b) => b.id === selectedBranchId)
        : branches.filter((b) => b.id === user.branchId),
    [isOwnerOrAuditor, selectedBranchId, branches, user.branchId]
  );

  const [formBranchId, setFormBranchId] = useState(
    () => visibleBranches[0]?.id || branches[0]?.id || ''
  );

  useEffect(() => {
    if (isOwnerOrAuditor && selectedBranchId && selectedBranchId !== 'ALL') {
      if (branches.some((b) => b.id === selectedBranchId)) {
        setFormBranchId(selectedBranchId);
      }
    }
  }, [isOwnerOrAuditor, selectedBranchId, branches]);

  useEffect(() => {
    setFormBranchId((prev) =>
      visibleBranches.some((b) => b.id === prev)
        ? prev
        : visibleBranches[0]?.id || ''
    );
  }, [visibleBranches]);

  const effectiveFormBranchId = visibleBranches.some((b) => b.id === formBranchId)
    ? formBranchId
    : visibleBranches[0]?.id || '';
  const effectiveFormBranch =
    visibleBranches.find((b) => b.id === effectiveFormBranchId) || null;
  const effectiveFormBal = effectiveFormBranchId
    ? balancesByBranch[effectiveFormBranchId]
    : undefined;

  const [target, setTarget] = useState<ProviderId | 'CASH_VAULT'>('M_PESA');
  const [direction, setDirection] = useState<'TOP_UP' | 'REDUCE'>('TOP_UP');
  const [amountInput, setAmountInput] = useState('');
  const [refInput, setRefInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [auditChannelFilter, setAuditChannelFilter] = useState<
    'ALL' | 'CASH_VAULT' | ProviderId
  >('ALL');
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    msg: string;
  } | null>(null);
  const [successAdjustment, setSuccessAdjustment] = useState<{
    branchName: string;
    target: string;
    direction: string;
    amountTzs: number;
    reference: string;
  } | null>(null);

  const branchNameMap = useMemo(
    () => Object.fromEntries(branches.map((b) => [b.id, b.name])),
    [branches]
  );

  const balanceAuditRecords = useMemo(() => {
    const all: BalanceAuditRecord[] = [];
    for (const branch of visibleBranches) {
      all.push(...buildBalanceAuditTrail(branch, transactions, adjustments));
    }
    all.sort(
      (a, b) =>
        new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
    if (auditChannelFilter === 'ALL') return all;
    return all.filter((r) => r.channel === auditChannelFilter);
  }, [visibleBranches, transactions, adjustments, auditChannelFilter]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const branchToUse = effectiveFormBranchId;
    if (!branchToUse) {
      setFeedback({ type: 'err', msg: t('Unda tawi la uwakala kwanza.', 'Create an agency branch first.') });
      return;
    }
    const amount = Math.max(0, Number(amountInput) || 0);
    if (amount <= 0) {
      setFeedback({ type: 'err', msg: t('Weka kiasi kikubwa kuliko TZS 0.', 'Enter an amount greater than 0 TZS.') });
      return;
    }
    const refUsed =
      refInput.trim().toUpperCase() ||
      `ADJ-${Math.floor(1000 + Math.random() * 8999)}`;
    const res = await onAdjustFloat({
      branchId: branchToUse,
      target,
      direction,
      amountTzs: amount,
      reference: refUsed,
      notes: notesInput.trim() || t('Usawazishaji wa wakala mkuu', 'Super-agent rebalance'),
    });
    if (!res.ok) {
      setFeedback({ type: 'err', msg: res.error || t('Marekebisho yameshindikana.', 'Adjustment failed.') });
      setSuccessAdjustment(null);
      return;
    }
    const targetBranchName = branchNameMap[branchToUse] || branchToUse;
    setSuccessAdjustment({
      branchName: targetBranchName,
      target: target === 'CASH_VAULT' ? t('Fedha Taslimu', 'Physical Cash') : PROVIDER_NAMES[target],
      direction: direction === 'TOP_UP' ? t('Ongeza (+)', 'Top Up (+)') : t('Punguza (-)', 'Reduce (-)'),
      amountTzs: amount,
      reference: refUsed,
    });
    setFeedback({
      type: 'ok',
      msg: t(
        `Salio la ${targetBranchName} limesasishwa kwa mafanikio.`,
        `Updated ${targetBranchName} balance successfully.`
      ),
    });
    setAmountInput('');
    setRefInput('');
    setNotesInput('');
  };

  const currentChannelBalanceTzs = effectiveFormBal
    ? target === 'CASH_VAULT'
      ? effectiveFormBal.currentCashTzs
      : effectiveFormBal.providers[target]?.currentBalanceTzs ?? 0
    : 0;
  const draftAmountTzs = Math.max(0, Number(amountInput) || 0);
  const projectedChannelBalanceTzs =
    direction === 'TOP_UP'
      ? currentChannelBalanceTzs + draftAmountTzs
      : currentChannelBalanceTzs - draftAmountTzs;

  return (
    <div className="space-y-6">
      {successAdjustment && (
        <SuccessNoticeBanner
          title={t('IMEFANIKIWA', 'SUCCESSFUL')}
          subtitle={`${successAdjustment.branchName} · ${successAdjustment.target} · ${successAdjustment.direction} (${successAdjustment.reference})`}
          message={t(
            `Marekebisho ya ${formatTzs(successAdjustment.amountTzs)} yamehifadhiwa kwenye "${successAdjustment.branchName}".`,
            `Adjustment of ${formatTzs(successAdjustment.amountTzs)} saved cleanly to "${successAdjustment.branchName}".`
          )}
          onDismiss={() => setSuccessAdjustment(null)}
        />
      )}

      {feedback && feedback.type === 'err' && (
        <div
          role="alert"
          className="rounded-2xl border-2 border-red-500 bg-red-50 p-4 text-xs sm:text-sm text-red-950 flex items-start gap-3 shadow-sm"
        >
          <div className="font-display font-extrabold text-red-700 uppercase tracking-wide">
            {t('IMESHINDIKANA', 'FAILED')}
          </div>
          <p className="font-semibold leading-relaxed flex-1">{feedback.msg}</p>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-semibold text-red-700 hover:underline cursor-pointer"
          >
            {t('Funga', 'Close')}
          </button>
        </div>
      )}

      <div>
        <h1 className="font-display text-xl sm:text-2xl font-bold text-royal-950">
          {t('Mfumo wa Float, Benki & Salio la Taslimu', 'Float, Bank & Cash Balance Engine')}
        </h1>
        <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
          {t(
            'Salio lote huhesabiwa kiotomatiki kutokana na salio la kufungulia, marekebisho yaliyothibitishwa, miamala iliyothibitishwa na marejesho. Miamala inayosubiri au iliyoshindikana haibadilishi salio lililopo.',
            'All balances are calculated automatically from opening balances, verified adjustments, confirmed transactions, and reversals. Pending and failed transactions do not alter available balances.'
          )}
        </p>
      </div>

      {/* Owner & Auditor Multi-Branch × Provider Matrix */}
      {isOwnerOrAuditor && visibleBranches.length > 1 && (
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-royal-950">
                {t('Jedwali la Salio: Tawi × Mtandao', 'Branch × Provider Balance Matrix')}
              </h2>
              <p className="text-xs text-slate-500">
                {t('Salio lililopo kwa kila tawi na kila njia ya malipo', 'Separate current available balances for every branch and channel')}
              </p>
            </div>
            <span className="text-[11px] font-mono text-slate-500">
              {t('Kiasi chote kwa TZS', 'All values in TZS')}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">{t('Tawi', 'Branch')}</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">
                    {t('Droo ya Taslimu', 'Cash Drawer')}
                  </th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">
                    M-Pesa
                  </th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">
                    Airtel
                  </th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">
                    Yas/Tigo
                  </th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">
                    HaloPesa
                  </th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">
                    {t('Benki ya CRDB', 'CRDB Bank')}
                  </th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">
                    {t('Benki ya NMB', 'NMB Bank')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs font-mono tabular-nums">
                {visibleBranches.map((branch) => {
                  const bal = balancesByBranch[branch.id];
                  if (!bal) return null;
                  return (
                    <tr key={branch.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-sans font-semibold text-royal-950 whitespace-nowrap">
                        {branch.name}{' '}
                        <span className="font-mono text-[11px] text-slate-400">
                          {branch.code}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-slate-900 whitespace-nowrap">
                        {formatTzs(bal.currentCashTzs, true)}
                      </td>
                      {PROVIDERS.map((p) => (
                        <td
                          key={p.id}
                          className="py-3 px-3 text-right text-slate-800 whitespace-nowrap"
                        >
                          {formatTzs(
                            bal.providers[p.id].currentBalanceTzs,
                            true
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Detailed Per-Branch Opening -> Confirmed -> Current Breakdown */}
      <div className="space-y-5">
        {visibleBranches.map((branch) => {
          const bal = balancesByBranch[branch.id];
          if (!bal) return null;

          return (
            <section
              key={branch.id}
              className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                <div className="flex items-center gap-2.5">
                  <Building2 className="w-5 h-5 text-royal-800" />
                  <div>
                    <h2 className="font-display text-base font-bold text-royal-950">
                      {branch.name} ({branch.code})
                    </h2>
                    <p className="text-xs text-slate-500">
                      {branch.address} · {t('Meneja', 'Manager')}: {branch.managerName}
                      {bal.pendingTransactionsCount > 0 && (
                        <span className="text-amber-700 font-semibold">
                          {' · '}
                          {bal.pendingTransactionsCount} {t('inayosubiri (haijahesabiwa)', 'pending excluded')}
                        </span>
                      )}
                      {bal.failedTransactionsCount > 0 && (
                        <span className="text-slate-500">
                          {' · '}
                          {bal.failedTransactionsCount} {t('iliyoshindikana (haijahesabiwa)', 'failed excluded')}
                        </span>
                      )}
                      {bal.reversedTransactionsCount > 0 && (
                        <span className="text-slate-500">
                          {' · '}
                          {bal.reversedTransactionsCount} {t('imerejeshwa', 'reversed')}
                        </span>
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs sm:text-right">
                  <div>
                    <div className="text-slate-500">{t('Fedha Taslimu', 'Physical Cash')}</div>
                    <div className="font-mono font-bold text-sm text-royal-950 tabular-nums">
                      {formatTzs(bal.currentCashTzs)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">{t('Float ya Simu', 'Mobile Float')}</div>
                    <div className="font-mono font-bold text-sm text-slate-900 tabular-nums">
                      {formatTzs(bal.totalMobileFloatTzs)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">{t('Uwaki wa Benki', 'Bank Agency')}</div>
                    <div className="font-mono font-bold text-sm text-amber-800 tabular-nums">
                      {formatTzs(bal.totalBankBalanceTzs)}
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-blue-50/50 border border-blue-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <Wallet className="w-4 h-4 text-royal-800 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs font-bold text-royal-950">
                      {t('Hesabu ya Droo ya Fedha Taslimu', 'Physical Cash Drawer Calculation')}
                    </div>
                    <div className="text-[11px] font-mono text-slate-600 mt-1 tabular-nums">
                      {t('Kufungulia', 'Opening')} {formatTzs(bal.openingCashTzs)} · {t('Neti Iliyothibitishwa', 'Confirmed Net')}{' '}
                      {bal.confirmedCashDeltaTzs >= 0 ? '+' : ''}
                      {formatTzs(bal.confirmedCashDeltaTzs)} · {t('Marekebisho', 'Vault Adj')}{' '}
                      {bal.cashAdjustmentDeltaTzs >= 0 ? '+' : ''}
                      {formatTzs(bal.cashAdjustmentDeltaTzs)}
                    </div>
                  </div>
                </div>
                <div className="font-mono text-base font-bold text-royal-950 tabular-nums shrink-0">
                  {formatTzs(bal.currentCashTzs)}
                </div>
              </div>

              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-2.5">
                  <Smartphone className="w-3.5 h-3.5 text-royal-800" />
                  <span>{t('Float za Mawakala wa Simu', 'Mobile Money Agent Floats')}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {MOBILE_MONEY_PROVIDERS.map((pid) => {
                    const pMeta = PROVIDERS.find((x) => x.id === pid)!;
                    const pBal = bal.providers[pid];
                    const lowFloat = pBal.currentBalanceTzs < 2_500_000;
                    return (
                      <div
                        key={pid}
                        className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-xs font-bold px-2 py-0.5 rounded ${pMeta.accentBg} ${pMeta.accentText}`}
                          >
                            {pMeta.name}
                          </span>
                          {lowFloat && (
                            <span className="text-[10px] font-semibold text-amber-700">
                              {t('Float ndogo', 'Low float')}
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                          {formatTzs(pBal.currentBalanceTzs)}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 space-y-0.5 tabular-nums">
                          <div>{t('Kufungulia', 'Open')}: {formatTzs(pBal.openingTzs, true)}</div>
                          <div>
                            {t('Imethibitishwa', 'Confirmed')}:{' '}
                            {pBal.confirmedTxDeltaTzs >= 0 ? '+' : ''}
                            {formatTzs(pBal.confirmedTxDeltaTzs, true)}
                          </div>
                          {pBal.adjustmentDeltaTzs !== 0 && (
                            <div>
                              {t('Marekebisho', 'Adj')}: {pBal.adjustmentDeltaTzs >= 0 ? '+' : ''}
                              {formatTzs(pBal.adjustmentDeltaTzs, true)}
                            </div>
                          )}
                          {pBal.pendingAmountTzs > 0 && (
                            <div className="text-amber-700">
                              {t('Inasubiri (nje)', 'Pending (excl.)')}:{' '}
                              {formatTzs(pBal.pendingAmountTzs, true)}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-2.5">
                  <Landmark className="w-3.5 h-3.5 text-royal-800" />
                  <span>{t('Salio la Uwakala wa Benki (CRDB & NMB Wakala)', 'Bank Agency Balances (CRDB & NMB Wakala)')}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {BANK_AGENCY_PROVIDERS.map((pid) => {
                    const pMeta = PROVIDERS.find((x) => x.id === pid)!;
                    const pBal = bal.providers[pid];
                    return (
                      <div
                        key={pid}
                        className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-xs font-bold px-2 py-0.5 rounded ${pMeta.accentBg} ${pMeta.accentText}`}
                            >
                              {pMeta.name}
                            </span>
                            <span className="text-[11px] text-slate-500">
                              {pMeta.operatorLabel}
                            </span>
                          </div>
                          <div className="mt-1.5 text-[11px] font-mono text-slate-500 tabular-nums">
                            {t('Kufungulia', 'Open')} {formatTzs(pBal.openingTzs, true)} · {t('Imethibitishwa', 'Confirmed')}{' '}
                            {pBal.confirmedTxDeltaTzs >= 0 ? '+' : ''}
                            {formatTzs(pBal.confirmedTxDeltaTzs, true)}
                            {pBal.adjustmentDeltaTzs !== 0
                              ? ` · ${t('Marekebisho', 'Adj')} ${
                                  pBal.adjustmentDeltaTzs >= 0 ? '+' : ''
                                }${formatTzs(pBal.adjustmentDeltaTzs, true)}`
                              : ''}
                          </div>
                        </div>
                        <div className="text-right font-mono text-sm font-bold text-slate-900 tabular-nums shrink-0">
                          {formatTzs(pBal.currentBalanceTzs)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {/* Float Adjustment Panel + Balance Audit Trail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {canEditFloat ? (
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <ArrowUpDown className="w-4 h-4 text-royal-800" />
              <h2 className="font-display text-base font-bold text-royal-950">
                {t('Rekodi Kuongeza au Kupunguza Fedha / Float', 'Record Cash / Float Replenishment')}
              </h2>
            </div>

            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t('Tawi', 'Branch')}
                  </label>
                  <select
                    value={effectiveFormBranchId}
                    onChange={(e) => setFormBranchId(e.target.value)}
                    disabled={user.role !== 'OWNER'}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-royal-950"
                  >
                    {visibleBranches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t('Njia / Kasha', 'Channel / Vault')}
                  </label>
                  <select
                    value={target}
                    onChange={(e) =>
                      setTarget(e.target.value as ProviderId | 'CASH_VAULT')
                    }
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm"
                  >
                    <option value="CASH_VAULT">{t('Kasha la Fedha Taslimu', 'Physical Cash Vault')}</option>
                    {PROVIDERS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {t(`Salio la ${p.name}`, `${p.name} Balance`)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {effectiveFormBranch && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                  <div className="min-w-0">
                    <span className="text-slate-500">{t('Cash Point Lengwa:', 'Target Cash Point:')}</span>{' '}
                    <strong className="text-royal-950">{effectiveFormBranch.name}</strong>
                    <span className="text-slate-400"> · </span>
                    <span className="text-slate-600">
                      {target === 'CASH_VAULT' ? t('Fedha Taslimu', 'Physical Cash') : PROVIDER_NAMES[target]}
                    </span>
                  </div>
                  <div className="font-mono font-bold text-royal-950">
                    <span>{formatTzs(currentChannelBalanceTzs)}</span>
                    {draftAmountTzs > 0 && (
                      <span
                        className={
                          projectedChannelBalanceTzs < 0
                            ? 'text-red-700'
                            : direction === 'TOP_UP'
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                        }
                      >
                        {' '}→ {formatTzs(projectedChannelBalanceTzs)}
                      </span>
                    )}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setDirection('TOP_UP')}
                  className={`min-h-[42px] rounded-xl border text-xs font-semibold cursor-pointer ${
                    direction === 'TOP_UP'
                      ? 'bg-royal-900 border-royal-900 text-white'
                      : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  {t('+ Ongeza / Weka', '+ Top Up / Add')}
                </button>
                <button
                  type="button"
                  onClick={() => setDirection('REDUCE')}
                  className={`min-h-[42px] rounded-xl border text-xs font-semibold cursor-pointer ${
                    direction === 'REDUCE'
                      ? 'bg-royal-900 border-royal-900 text-white'
                      : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  {t('- Punguza / Hamisha', '- Cash Sweep / Reduce')}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t('Kiasi (TZS)', 'Amount (TZS)')}
                  </label>
                  <input
                    type="number"
                    min="1000"
                    placeholder={t('Weka kiasi (mf. 200000)', 'Enter amount (e.g. 200000)')}
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-sm font-bold"
                  />
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {[50_000, 100_000, 200_000, 500_000, 1_000_000].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setAmountInput(String(amt))}
                        className="px-2 py-0.5 text-[10px] font-mono font-medium rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                      >
                        {formatTzs(amt, true)}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t('Namba ya Kumbukumbu', 'Adjustment Reference')}
                  </label>
                  <input
                    type="text"
                    value={refInput}
                    onChange={(e) => setRefInput(e.target.value)}
                    placeholder={t('mf. FLT-KRK-092', 'e.g. FLT-KRK-092')}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-sm uppercase"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Maelezo', 'Notes')}
                </label>
                <input
                  type="text"
                  value={notesInput}
                  onChange={(e) => setNotesInput(e.target.value)}
                  placeholder={t('Uhamisho wa benki / hesabu ya kasha', 'Super-agent bank transfer / vault count')}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm"
                />
              </div>

              {feedback && (
                <div
                  className={`text-xs rounded-xl px-3 py-2 border ${
                    feedback.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {feedback.msg}
                </div>
              )}

              <button
                type="submit"
                className="w-full min-h-[44px] rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{t('Tekeleza Marekebisho ya Salio', 'Apply Balance Adjustment')}</span>
              </button>
            </form>
          </section>
        ) : (
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 flex items-center gap-3 text-sm text-slate-600">
            <Wallet className="w-5 h-5 text-royal-800 shrink-0" />
            <div>
              <div className="font-semibold text-royal-950">
                {t(`Ruhusa ya Kuona Tu (${user.role})`, `View-Only Float Permissions (${user.role})`)}
              </div>
              <p className="text-xs mt-1">
                {user.role === 'AUDITOR'
                  ? t(
                      'Wakaguzi wana ruhusa ya kuona matawi yote, mitandao na historia ya mabadiliko ya salio tu.',
                      'Auditors have read-only inspection across all branches, channels, and balance audit trails.'
                    )
                  : t(
                      'Wahudumu wanaweza kuona salio la float na benki la tawi kabla ya kufanya miamala. Ni Meneja na Mmiliki pekee wanaoweza kurekebisha float.',
                      'Cashiers can inspect branch float & bank availability before processing requests. Only Managers and the Owner can adjust vault floats.'
                    )}
              </p>
            </div>
          </section>
        )}

        {/* Running Balance Change Audit Trail */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-royal-800" />
              <h2 className="font-display text-base font-bold text-royal-950">
                {t('Historia ya Mabadiliko ya Salio', 'Balance Change Audit Trail')}
              </h2>
            </div>

            <select
              aria-label={t('Chuja historia kwa njia', 'Filter balance audit trail by channel')}
              value={auditChannelFilter}
              onChange={(e) =>
                setAuditChannelFilter(
                  e.target.value as 'ALL' | 'CASH_VAULT' | ProviderId
                )
              }
              className="h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-800"
            >
              <option value="ALL">{t('Njia Zote & Taslimu', 'All Channels & Cash')}</option>
              <option value="CASH_VAULT">{t('Fedha Taslimu Pekee', 'Physical Cash Only')}</option>
              {PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {t(`${p.name} Pekee`, `${p.name} Only`)}
                </option>
              ))}
            </select>
          </div>

          <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto pr-1">
            {balanceAuditRecords.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                {t('Hakuna mabadiliko ya salio kwa kichujio hiki.', 'No balance changes recorded for this filter.')}
              </p>
            ) : (
              balanceAuditRecords.map((rec) => (
                <div
                  key={rec.id}
                  className="py-3 flex items-start justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">
                      {rec.channel === 'CASH_VAULT'
                        ? t('Fedha Taslimu', 'Physical Cash')
                        : PROVIDER_NAMES[rec.channel]}{' '}
                      · {rec.description}
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      {branchNameMap[rec.branchId]} ·{' '}
                      <span className="font-mono">{rec.reference}</span> ·{' '}
                      {rec.actor} ({rec.deviceId})
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                      {formatDateTime(rec.timestamp)}
                    </div>
                  </div>
                  <div className="text-right font-mono tabular-nums shrink-0">
                    <div
                      className={`font-bold ${
                        rec.deltaTzs >= 0
                          ? 'text-emerald-700'
                          : 'text-red-700'
                      }`}
                    >
                      {rec.deltaTzs >= 0 ? '+' : ''}
                      {formatTzs(rec.deltaTzs)}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {t('Salio', 'Bal')}: {formatTzs(rec.balanceAfterTzs)}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
