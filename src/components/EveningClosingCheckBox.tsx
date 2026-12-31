import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Lock,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { PROVIDERS } from '../data/demoData';
import { useLanguage } from '../i18n';
import type {
  Branch,
  BranchCalculatedBalances,
  ProviderId,
  ReconciliationRecord,
  Transaction,
  UserAccount,
} from '../types';
import {
  ALL_PROVIDER_IDS,
  formatDateTime,
  formatTzs,
} from '../utils/formatters';
import { CashDenominationCalculator } from './CashDenominationCalculator';

interface EveningClosingCheckBoxProps {
  user: UserAccount;
  branches: Branch[];
  balancesByBranch: Record<string, BranchCalculatedBalances>;
  selectedBranchId: string;
  transactions: Transaction[];
  reconciliations: ReconciliationRecord[];
  onSubmitReconciliation?: (payload: {
    branchId: string;
    actualCashTzs: number;
    actualChannels: Record<ProviderId, number>;
    explanation: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  defaultExpanded?: boolean;
}

function isSameLocalDay(iso: string, refDate: Date): boolean {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  return (
    d.getFullYear() === refDate.getFullYear() &&
    d.getMonth() === refDate.getMonth() &&
    d.getDate() === refDate.getDate()
  );
}

export const EveningClosingCheckBox: React.FC<EveningClosingCheckBoxProps> = ({
  user,
  branches,
  balancesByBranch,
  selectedBranchId,
  transactions,
  reconciliations,
  onSubmitReconciliation,
  defaultExpanded,
}) => {
  const { t } = useLanguage();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const hour = now.getHours();
  // Saa 2:00 Usiku (20:00) hadi Saa 4:00 Usiku (22:00)
  const inClosingWindow = hour >= 20 && hour < 22;
  const afterClosingWindow = hour >= 22;

  const isOwnerOrAuditor = user.role === 'OWNER' || user.role === 'AUDITOR';
  const canSubmit =
    Boolean(onSubmitReconciliation) &&
    (user.role === 'OWNER' || user.role === 'MANAGER' || user.role === 'CASHIER');

  const scopedBranches = useMemo(
    () =>
      isOwnerOrAuditor
        ? selectedBranchId === 'ALL'
          ? branches
          : branches.filter((b) => b.id === selectedBranchId)
        : branches.filter((b) => b.id === user.branchId),
    [branches, isOwnerOrAuditor, selectedBranchId, user.branchId]
  );

  const [targetBranchId, setTargetBranchId] = useState<string>(
    scopedBranches[0]?.id || branches[0]?.id || ''
  );

  useEffect(() => {
    if (!scopedBranches.some((b) => b.id === targetBranchId)) {
      setTargetBranchId(scopedBranches[0]?.id || branches[0]?.id || '');
    }
  }, [scopedBranches, targetBranchId, branches]);

  const activeBranch =
    scopedBranches.find((b) => b.id === targetBranchId) ||
    scopedBranches[0] ||
    branches[0];
  const branchBal = activeBranch ? balancesByBranch[activeBranch.id] : undefined;

  const todayClosingForBranch = useMemo(() => {
    if (!activeBranch) return null;
    return (
      reconciliations.find(
        (r) => r.branchId === activeBranch.id && isSameLocalDay(r.createdAt, now)
      ) || null
    );
  }, [reconciliations, activeBranch, now]);

  const [expanded, setExpanded] = useState<boolean>(() => {
    if (typeof defaultExpanded === 'boolean') return defaultExpanded;
    return inClosingWindow || afterClosingWindow;
  });

  const [actualCashInput, setActualCashInput] = useState<string>('');
  const [showCashCounter, setShowCashCounter] = useState(false);
  const [channelInputs, setChannelInputs] = useState<
    Partial<Record<ProviderId, string>>
  >({});
  const [explanation, setExplanation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    msg: string;
  } | null>(null);

  useEffect(() => {
    setActualCashInput('');
    setChannelInputs({});
    setExplanation('');
    setFeedback(null);
  }, [activeBranch?.id]);

  // Summarize today's transactions for this branch
  const todayStats = useMemo(() => {
    if (!activeBranch) {
      return { count: 0, volumeTzs: 0, lipaCount: 0, lipaProfitTzs: 0, activeProviders: new Set<ProviderId>() };
    }
    let count = 0;
    let volumeTzs = 0;
    let lipaCount = 0;
    let lipaProfitTzs = 0;
    const activeProviders = new Set<ProviderId>();
    for (const tx of transactions) {
      if (tx.branchId !== activeBranch.id) continue;
      if (tx.status !== 'CONFIRMED' || tx.type === 'REVERSAL') continue;
      if (!isSameLocalDay(tx.createdAt, now)) continue;
      count += 1;
      volumeTzs += tx.amountTzs;
      activeProviders.add(tx.provider);
      if (tx.destinationProvider) activeProviders.add(tx.destinationProvider);
      if (tx.type === 'LIPA_CASHOUT') {
        lipaCount += 1;
        lipaProfitTzs += tx.confirmedProfitTzs ?? tx.estimatedCommissionTzs;
      }
    }
    return { count, volumeTzs, lipaCount, lipaProfitTzs, activeProviders };
  }, [activeBranch, transactions, now]);

  if (!activeBranch || !branchBal) return null;

  const expectedCash = branchBal.currentCashTzs;
  const cashEntered = actualCashInput.trim() !== '';
  const actualCash = cashEntered ? Math.max(0, Math.round(Number(actualCashInput) || 0)) : 0;
  const cashDiff = cashEntered ? actualCash - expectedCash : 0;

  const channelAssessments = ALL_PROVIDER_IDS.map((pid) => {
    const pMeta = PROVIDERS.find((p) => p.id === pid)!;
    const expected = branchBal.providers[pid]?.currentBalanceTzs ?? 0;
    const raw = channelInputs[pid];
    const hasActivityOrBalance = expected !== 0 || todayStats.activeProviders.has(pid);
    const entered = raw !== undefined && raw.trim() !== '';
    const actual = entered
      ? Math.max(0, Math.round(Number(raw) || 0))
      : hasActivityOrBalance
      ? null
      : 0;
    const diff = actual !== null ? actual - expected : 0;
    return {
      pid,
      pMeta,
      expected,
      hasActivityOrBalance,
      entered,
      actual,
      diff,
    };
  });

  const missingActiveChannels = channelAssessments.filter(
    (c) => c.hasActivityOrBalance && !c.entered
  );
  const allReady = cashEntered && missingActiveChannels.length === 0;

  const totalExpected = expectedCash + branchBal.totalChannelFloatTzs;
  const totalActualEntered =
    (cashEntered ? actualCash : 0) +
    channelAssessments.reduce((acc, c) => acc + (c.actual ?? 0), 0);
  const totalDiff = allReady
    ? cashDiff + channelAssessments.reduce((acc, c) => acc + c.diff, 0)
    : 0;

  const handleCloseDay = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!onSubmitReconciliation || !canSubmit) return;

    if (!cashEntered) {
      setFeedback({
        type: 'err',
        msg: t(
          'Andika kwanza jumla ya Cash in Hand uliyohesabu mkononi/drooni.',
          'Please enter the total physical Cash in Hand you counted.'
        ),
      });
      return;
    }

    if (missingActiveChannels.length > 0) {
      setFeedback({
        type: 'err',
        msg: t(
          `Andika salio la Float uliloona kwenye: ${missingActiveChannels.map((m) => m.pMeta.name).join(', ')}.`,
          `Enter the actual Float balance seen on: ${missingActiveChannels.map((m) => m.pMeta.name).join(', ')}.`
        ),
      });
      return;
    }

    if (totalDiff !== 0 && explanation.trim().length < 6) {
      setFeedback({
        type: 'err',
        msg: t(
          'Pesa haijabalance — andika maelezo mafupi (angalau herufi 6) kueleza sababu ya upungufu au ziada.',
          'There is a variance — please write a short note (min 6 characters) explaining why.'
        ),
      });
      return;
    }

    const actualChannelsMap = {} as Record<ProviderId, number>;
    for (const c of channelAssessments) {
      actualChannelsMap[c.pid] = c.actual ?? 0;
    }

    const windowTag = inClosingWindow
      ? '[Funga Siku 2:00-4:00 Usiku]'
      : '[Kufunga Hesabu ya Siku]';
    const finalNote = explanation.trim()
      ? `${windowTag} ${explanation.trim()}`
      : `${windowTag} Cash & Mitandao yote imebalance (TZS 0).`;

    setSubmitting(true);
    const res = await onSubmitReconciliation({
      branchId: activeBranch.id,
      actualCashTzs: actualCash,
      actualChannels: actualChannelsMap,
      explanation: finalNote,
    });
    setSubmitting(false);

    if (!res.ok) {
      setFeedback({
        type: 'err',
        msg: res.error || t('Imeshindikana kuhifadhi ripoti ya kufunga siku.', 'Could not save daily closing report.'),
      });
      return;
    }

    setFeedback({
      type: 'ok',
      msg:
        totalDiff === 0
          ? t(
              `Ripoti ya kufunga siku ya ${activeBranch.name} imehifadhiwa: PESA IMEBALANCE (TZS 0)!`,
              `Daily closing report saved for ${activeBranch.name}: BALANCED (TZS 0)!`
            )
          : totalDiff < 0
          ? t(
              `Ripoti imehifadhiwa kwa ${activeBranch.name}: PESA IMEPUNGUA kwa ${formatTzs(Math.abs(totalDiff))}.`,
              `Closing report saved for ${activeBranch.name}: SHORTAGE of ${formatTzs(Math.abs(totalDiff))}.`
            )
          : t(
              `Ripoti imehifadhiwa kwa ${activeBranch.name}: PESA IMEONGEZEKA kwa +${formatTzs(totalDiff)}.`,
              `Closing report saved for ${activeBranch.name}: EXCESS of +${formatTzs(totalDiff)}.`
            ),
    });
    setActualCashInput('');
    setChannelInputs({});
    setExplanation('');
  };

  return (
    <section
      className={`rounded-2xl border overflow-hidden shadow-sm transition-colors ${
        todayClosingForBranch
          ? 'border-emerald-300 bg-white'
          : inClosingWindow || afterClosingWindow
          ? 'border-amber-400 bg-white ring-2 ring-amber-300/40'
          : 'border-slate-200 bg-white'
      }`}
    >
      {/* Header Banner */}
      <div
        className={`px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 ${
          todayClosingForBranch
            ? 'bg-emerald-50 border-b border-emerald-200'
            : inClosingWindow
            ? 'bg-gradient-to-r from-royal-950 via-royal-900 to-royal-950 text-white'
            : 'bg-slate-50 border-b border-slate-200'
        }`}
      >
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              todayClosingForBranch
                ? 'bg-emerald-600 text-white'
                : inClosingWindow
                ? 'bg-amber-400 text-royal-950'
                : 'bg-royal-900 text-amber-300'
            }`}
          >
            {todayClosingForBranch ? (
              <CheckCircle2 className="w-5 h-5" />
            ) : (
              <Clock className="w-5 h-5" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                className={`font-display text-sm sm:text-base font-bold ${
                  inClosingWindow && !todayClosingForBranch
                    ? 'text-white'
                    : 'text-royal-950'
                }`}
              >
                {t(
                  'Funga Hesabu ya Siku (Saa 2:00 – 4:00 Usiku)',
                  'Daily Shift Closing Check (8:00 – 10:00 PM)'
                )}
              </h2>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-md uppercase tracking-wide ${
                  todayClosingForBranch
                    ? 'bg-emerald-600 text-white'
                    : inClosingWindow
                    ? 'bg-amber-400 text-royal-950 animate-pulse'
                    : afterClosingWindow
                    ? 'bg-red-100 text-red-800 border border-red-200'
                    : 'bg-blue-100 text-royal-900'
                }`}
              >
                {todayClosingForBranch
                  ? t('Imefungwa Leo ✓', 'Closed Today ✓')
                  : inClosingWindow
                  ? t('Muda wa Kufunga Uko Wazi', 'Closing Window Open')
                  : afterClosingWindow
                  ? t('Haijafungwa Leo', 'Not Closed Today')
                  : t('Dirisha: 20:00 – 22:00', 'Window: 20:00 – 22:00')}
              </span>
            </div>
            <p
              className={`text-xs mt-0.5 ${
                inClosingWindow && !todayClosingForBranch
                  ? 'text-blue-100/85'
                  : 'text-slate-600'
              }`}
            >
              {todayClosingForBranch
                ? t(
                    `Imefungwa na ${todayClosingForBranch.recordedBy} (${formatDateTime(
                      todayClosingForBranch.createdAt
                    )}) · Hali: ${
                      todayClosingForBranch.totalDifferenceTzs === 0
                        ? 'IMEBALANCE (TZS 0)'
                        : todayClosingForBranch.totalDifferenceTzs < 0
                        ? `IMEPUNGUA (${formatTzs(todayClosingForBranch.totalDifferenceTzs)})`
                        : `IMEONGEZEKA (+${formatTzs(todayClosingForBranch.totalDifferenceTzs)})`
                    }`,
                    `Closed by ${todayClosingForBranch.recordedBy} (${formatDateTime(
                      todayClosingForBranch.createdAt
                    )}) · Status: ${todayClosingForBranch.status}`
                  )
                : t(
                    'Mhudumu anaandika Cash in Hand na Float ya kila mtandao kuona kama pesa imebalance, imepungua au imeongezeka.',
                    'Attendant enters Cash in Hand and each network Float to check if balances match, are short, or in excess.'
                  )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isOwnerOrAuditor && scopedBranches.length > 1 && (
            <select
              aria-label={t('Chagua tawi', 'Select branch')}
              value={activeBranch.id}
              onChange={(e) => setTargetBranchId(e.target.value)}
              className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-royal-950 text-xs font-semibold"
            >
              {scopedBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className={`min-h-[38px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              inClosingWindow && !todayClosingForBranch
                ? 'bg-amber-400 hover:bg-amber-300 text-royal-950'
                : 'bg-royal-900 hover:bg-royal-800 text-white'
            }`}
          >
            <span>
              {expanded
                ? t('Kunja Box', 'Collapse')
                : todayClosingForBranch
                ? t('Kagua / Funga Tena', 'Review / Re-check')
                : t('Anza Kufunga Hesabu', 'Start Closing Check')}
            </span>
            {expanded ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {expanded && (
        <form onSubmit={handleCloseDay} className="p-4 sm:p-5 space-y-5">
          {/* Today's Transaction Snapshot */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[11px] text-slate-500">
                {t('Miamala Iliyothibitishwa Leo', 'Confirmed Transactions Today')}
              </div>
              <div className="mt-0.5 font-mono text-sm font-bold text-royal-950 tabular-nums">
                {todayStats.count} {t('miamala', 'tx')} · {formatTzs(todayStats.volumeTzs, true)}
              </div>
              {todayStats.lipaCount > 0 && (
                <div className="text-[10px] font-semibold text-emerald-700 mt-0.5">
                  {t('Lipa Cash-Out:', 'Lipa Cash-Out:')} {todayStats.lipaCount} ·{' '}
                  {t('Maokoto:', 'Profit:')} {formatTzs(todayStats.lipaProfitTzs)}
                </div>
              )}
            </div>

            <div className="p-3 rounded-xl bg-blue-50/60 border border-blue-200">
              <div className="text-[11px] text-slate-600">
                {t('Cash in Hand Inayotarajiwa', 'Expected Cash in Hand')}
              </div>
              <div className="mt-0.5 font-mono text-sm font-bold text-royal-950 tabular-nums">
                {formatTzs(expectedCash)}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {t('Kufungulia + Cash In - Cash Out', 'Opening + Cash In - Cash Out')}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200">
              <div className="text-[11px] text-slate-600">
                {t('Jumla ya Float Inayotarajiwa', 'Total Expected Float')}
              </div>
              <div className="mt-0.5 font-mono text-sm font-bold text-royal-950 tabular-nums">
                {formatTzs(branchBal.totalChannelFloatTzs)}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {t('Simu + Benki (CRDB & NMB)', 'Mobile + Bank (CRDB & NMB)')}
              </div>
            </div>
          </div>

          {/* 1. Physical Cash Count Input */}
          <div className="p-4 rounded-2xl bg-blue-50/40 border border-blue-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wallet className="w-4 h-4 text-royal-800" />
                <span className="text-xs sm:text-sm font-bold text-royal-950">
                  1. {t('Cash in Hand Total (Hesabu Pesa Taslimu Mkononi / Drooni)', 'Physical Cash in Hand Total')}
                </span>
              </div>
              {canSubmit && (
                <button
                  type="button"
                  onClick={() => setShowCashCounter((prev) => !prev)}
                  className="text-xs font-bold text-royal-900 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Calculator className="w-3.5 h-3.5" />
                  <span>
                    {showCashCounter
                      ? t('Funga Kikokotoo cha Noti', 'Hide Note Counter')
                      : t('Kokotoa Noti', 'Count Notes')}
                  </span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-center">
              <div>
                <div className="text-[11px] text-slate-500">
                  {t('Mfumo Unatarajia', 'System Expects')}
                </div>
                <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {formatTzs(expectedCash)}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {t('Andika Cash Uliyohesabu (TZS) *', 'Enter Counted Cash (TZS) *')}
                </label>
                <input
                  type="number"
                  min="0"
                  inputMode="numeric"
                  disabled={!canSubmit}
                  value={actualCashInput}
                  onChange={(e) => setActualCashInput(e.target.value)}
                  placeholder={t('Andika kiasi ulichohesabu...', 'Enter counted cash...')}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white font-mono text-sm font-bold text-royal-950 tabular-nums focus:outline-none focus:ring-2 focus:ring-royal-700"
                />
              </div>

              <div className="md:text-right">
                <div className="text-[11px] text-slate-500">
                  {t('Hali ya Cash', 'Cash Status')}
                </div>
                {!cashEntered ? (
                  <span className="text-xs font-medium text-slate-400">
                    {t('Inasubiri uandike...', 'Waiting for count...')}
                  </span>
                ) : (
                  <span
                    className={`font-mono text-xs sm:text-sm font-bold tabular-nums ${
                      cashDiff === 0
                        ? 'text-emerald-700'
                        : cashDiff < 0
                        ? 'text-red-700'
                        : 'text-amber-800'
                    }`}
                  >
                    {cashDiff === 0
                      ? t('Imebalance ✓ (0)', 'Balanced ✓ (0)')
                      : cashDiff < 0
                      ? `${t('Imepungua', 'Short')}: ${formatTzs(cashDiff)}`
                      : `${t('Imeongezeka', 'Excess')}: +${formatTzs(cashDiff)}`}
                  </span>
                )}
              </div>
            </div>

            {showCashCounter && canSubmit && (
              <CashDenominationCalculator
                expectedCashTzs={expectedCash}
                onApplyTotal={(totalTzs, breakdown) => {
                  setActualCashInput(String(totalTzs));
                  if (breakdown && !explanation.trim()) {
                    setExplanation(`${t('Noti', 'Notes')}: ${breakdown}`);
                  }
                  setShowCashCounter(false);
                }}
              />
            )}
          </div>

          {/* 2. Each Network / Bank Float Check */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs sm:text-sm font-bold text-royal-950">
                2. {t('Float ya Kila Mtandao (Angalia Kwenye Simu/Mashine Kisha Andika)', 'Each Network Float (Check Phone/App & Enter)')}
              </span>
              <span className="text-[11px] text-slate-500">
                {t(
                  'Kama mtandao una Lipa Namba + Wakala SIM, jumlisha zote mbili kwenye mtandao huo.',
                  'If a network has both Wakala SIM & Lipa Namba, enter their combined balance.'
                )}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {channelAssessments.map((ch) => (
                <div
                  key={ch.pid}
                  className={`p-3 rounded-xl border space-y-2 ${
                    ch.entered
                      ? ch.diff === 0
                        ? 'border-emerald-300 bg-emerald-50/40'
                        : ch.diff < 0
                        ? 'border-red-300 bg-red-50/40'
                        : 'border-amber-300 bg-amber-50/40'
                      : 'border-slate-200 bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-xs font-bold px-2 py-0.5 rounded ${ch.pMeta.accentBg} ${ch.pMeta.accentText}`}
                    >
                      {ch.pMeta.name}
                    </span>
                    {ch.entered ? (
                      <span
                        className={`font-mono text-[11px] font-bold tabular-nums ${
                          ch.diff === 0
                            ? 'text-emerald-700'
                            : ch.diff < 0
                            ? 'text-red-700'
                            : 'text-amber-800'
                        }`}
                      >
                        {ch.diff === 0
                          ? t('Imebalance ✓', 'Balanced ✓')
                          : ch.diff < 0
                          ? formatTzs(ch.diff)
                          : `+${formatTzs(ch.diff)}`}
                      </span>
                    ) : !ch.hasActivityOrBalance ? (
                      <span className="text-[10px] text-slate-400">
                        {t('Haijatumika (0)', 'Unused (0)')}
                      </span>
                    ) : null}
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-slate-600">
                    <span>{t('Inayotarajiwa:', 'Expected:')}</span>
                    <span className="font-mono font-semibold text-slate-900 tabular-nums">
                      {formatTzs(ch.expected)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min="0"
                      inputMode="numeric"
                      disabled={!canSubmit}
                      value={channelInputs[ch.pid] ?? ''}
                      onChange={(e) =>
                        setChannelInputs((prev) => ({
                          ...prev,
                          [ch.pid]: e.target.value,
                        }))
                      }
                      placeholder={
                        ch.hasActivityOrBalance
                          ? t('Salio halisi...', 'Actual balance...')
                          : '0'
                      }
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white font-mono text-xs font-bold text-royal-950 tabular-nums focus:outline-none focus:ring-2 focus:ring-royal-700"
                    />
                    {canSubmit && ch.expected === 0 && (channelInputs[ch.pid] ?? '') === '' && (
                      <button
                        type="button"
                        onClick={() =>
                          setChannelInputs((prev) => ({ ...prev, [ch.pid]: '0' }))
                        }
                        className="h-9 px-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[10px] font-bold text-slate-600 shrink-0 cursor-pointer"
                      >
                        0
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 3. Live System Comparison Verdict Banner */}
          <div
            className={`rounded-2xl p-4 border-2 space-y-2 ${
              !allReady
                ? 'border-slate-200 bg-slate-50 text-slate-700'
                : totalDiff === 0
                ? 'border-emerald-500 bg-emerald-50 text-emerald-950'
                : totalDiff < 0
                ? 'border-red-500 bg-red-50 text-red-950'
                : 'border-amber-500 bg-amber-50 text-amber-950'
            }`}
          >
            {!allReady ? (
              <div className="flex items-center gap-2.5 text-xs">
                <Lock className="w-4 h-4 text-slate-500 shrink-0" />
                <span>
                  {t(
                    'Jaza Cash in Hand na salio la kila mtandao unaotumika ili mfumo ukuonyeshe moja kwa moja kama pesa IMEBALANCE, IMEPUNGUA, au IMEONGEZEKA.',
                    'Enter Cash in Hand and every active network balance so the system can compare and show if funds are BALANCED, SHORT, or in EXCESS.'
                  )}
                </span>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  {totalDiff === 0 ? (
                    <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
                  ) : totalDiff < 0 ? (
                    <AlertTriangle className="w-6 h-6 text-red-600 shrink-0 mt-0.5" />
                  ) : (
                    <TrendingUp className="w-6 h-6 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="font-display text-sm sm:text-base font-extrabold uppercase tracking-wide">
                      {totalDiff === 0
                        ? t('PESA IMEBALANCE SAWA (TZS 0)', 'BALANCED EXACTLY (TZS 0)')
                        : totalDiff < 0
                        ? t(
                            `PESA IMEPUNGUA: ${formatTzs(totalDiff)}`,
                            `SHORTAGE DETECTED: ${formatTzs(totalDiff)}`
                          )
                        : t(
                            `PESA IMEONGEZEKA: +${formatTzs(totalDiff)}`,
                            `EXCESS DETECTED: +${formatTzs(totalDiff)}`
                          )}
                    </div>
                    <p className="text-xs mt-0.5 leading-relaxed">
                      {totalDiff === 0
                        ? t(
                            'Hongera! Cash mkononi na float za mitandao zote zinalingana na miamala yote iliyofanywa.',
                            'Great job! Counted physical cash and all network floats match recorded transactions.'
                          )
                        : totalDiff < 0
                        ? t(
                            `Jumla halisi (${formatTzs(totalActualEntered)}) ipo chini ya miamala ya mfumo (${formatTzs(totalExpected)}). Kagua kama kuna muamala haujaingizwa au pesa imepotea.`,
                            `Counted total (${formatTzs(totalActualEntered)}) is below expected (${formatTzs(totalExpected)}). Check for missing transactions or cash loss.`
                          )
                        : t(
                            `Jumla halisi (${formatTzs(totalActualEntered)}) ipo juu ya mfumo (${formatTzs(totalExpected)}). Kagua kama kuna muamala wa Cash In / Lipa Namba ambao haujarekodiwa.`,
                            `Counted total (${formatTzs(totalActualEntered)}) is above expected (${formatTzs(totalExpected)}). Check for unrecorded Cash In / Lipa Namba fees.`
                          )}
                    </p>
                  </div>
                </div>
                <div className="font-mono text-xs sm:text-right tabular-nums shrink-0">
                  <div>{t('Mfumo', 'Expected')}: {formatTzs(totalExpected)}</div>
                  <div className="font-bold">
                    {t('Ulichohesabu', 'Counted')}: {formatTzs(totalActualEntered)}
                  </div>
                </div>
              </div>
            )}
          </div>

          {canSubmit && (
            <div className="space-y-3 pt-1">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Maelezo ya Kufunga Siku', 'Closing Notes')}{' '}
                  {allReady && totalDiff !== 0
                    ? t('(Lazima ueleze tofauti)', '(Required for variance)')
                    : t('(Hiari)', '(Optional)')}
                </label>
                <input
                  type="text"
                  value={explanation}
                  onChange={(e) => setExplanation(e.target.value)}
                  placeholder={t(
                    'mf. Hesabu ya saa 3 usiku imefungwa salama / Muamala wa Yas bado unasubiri...',
                    'e.g. Evening 9pm shift closed cleanly / Pending Yas transaction...'
                  )}
                  className="w-full h-10 px-3.5 rounded-xl border border-slate-300 text-sm"
                />
              </div>

              {feedback && (
                <div
                  className={`rounded-xl px-3.5 py-2.5 text-xs font-semibold border ${
                    feedback.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-900'
                  }`}
                >
                  {feedback.msg}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full sm:w-auto min-h-[44px] px-6 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-royal-950 font-bold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {submitting
                    ? t('Inahifadhi Ripoti...', 'Saving Report...')
                    : t('Funga & Hifadhi Ripoti ya Siku', 'Close & Save Daily Report')}
                </span>
              </button>
            </div>
          )}
        </form>
      )}
    </section>
  );
};
