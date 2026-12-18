import React, { useEffect, useMemo, useState } from 'react';
import { Calculator, CheckCircle2, Download, Mail, MessageCircle, Printer, Smartphone } from 'lucide-react';
import { PROVIDERS } from '../data/demoData';
import type {
  Branch,
  BranchCalculatedBalances,
  FloatAdjustment,
  ProviderId,
  ReconciliationRecord,
  Transaction,
  TransactionType,
  UserAccount,
} from '../types';
import {
  ALL_PROVIDER_IDS,
  formatDateTime,
  formatTzs,
  PROVIDER_NAMES,
  TRANSACTION_TYPE_LABELS,
} from '../utils/formatters';
import type {
  DirectMessagePayload,
  DirectMessageResult,
} from '../utils/messagingClient';
import { exportGenericCsv, exportTransactionsCsv } from '../utils/storage';
import { CashDenominationCalculator } from './CashDenominationCalculator';

type ReportPeriod = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'ALL';
type ReportTab = 'RECONCILIATION' | 'MOVEMENTS' | 'COMMISSIONS' | 'BRANCHES';

interface ReportsViewProps {
  user: UserAccount;
  branches: Branch[];
  balancesByBranch: Record<string, BranchCalculatedBalances>;
  selectedBranchId: string;
  transactions: Transaction[];
  adjustments: FloatAdjustment[];
  reconciliations: ReconciliationRecord[];
  onSubmitReconciliation: (payload: {
    branchId: string;
    actualCashTzs: number;
    actualChannels: Record<ProviderId, number>;
    explanation: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onReconcileCommissions: (branchScope: string) => Promise<{
    ok: boolean;
    settledCount?: number;
    settledTotalTzs?: number;
    error?: string;
  }>;
  onExportAudit: (count: number, reportType: string) => void;
  onSendDirectMessage?: (payload: DirectMessagePayload) => Promise<DirectMessageResult>;
}

function isWithinPeriod(iso: string, period: ReportPeriod): boolean {
  if (period === 'ALL') return true;
  const created = new Date(iso).getTime();
  const now = Date.now();
  const days =
    period === 'DAILY' ? 1 : period === 'WEEKLY' ? 7 : 30;
  return now - created <= days * 24 * 60 * 60 * 1000;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  user,
  branches,
  balancesByBranch,
  selectedBranchId,
  transactions,
  adjustments,
  reconciliations,
  onSubmitReconciliation,
  onReconcileCommissions,
  onExportAudit,
  onSendDirectMessage,
}) => {
  const [period, setPeriod] = useState<ReportPeriod>('DAILY');
  const [activeTab, setActiveTab] = useState<ReportTab>('RECONCILIATION');
  const [digestFeedback, setDigestFeedback] = useState<{
    type: 'ok' | 'err';
    msg: string;
  } | null>(null);
  const [sendingDigest, setSendingDigest] = useState<string | null>(null);

  // Commission filters
  const [commProviderFilter, setCommProviderFilter] = useState<
    'ALL' | ProviderId
  >('ALL');
  const [commEmployeeFilter, setCommEmployeeFilter] = useState<string>('ALL');
  const [commFeedback, setCommFeedback] = useState<string | null>(null);

  const isOwnerOrAuditor = user.role === 'OWNER' || user.role === 'AUDITOR';
  const canEditRecon = user.role === 'OWNER' || user.role === 'MANAGER';

  const scopedBranches = isOwnerOrAuditor
    ? selectedBranchId === 'ALL'
      ? branches
      : branches.filter((b) => b.id === selectedBranchId)
    : branches.filter((b) => b.id === user.branchId);

  const [reconBranchId, setReconBranchId] = useState<string>(
    scopedBranches[0]?.id || branches[0]?.id || ''
  );
  const reconBranch =
    scopedBranches.find((b) => b.id === reconBranchId) ||
    scopedBranches[0] ||
    branches[0];
  const reconBal = reconBranch ? balancesByBranch[reconBranch.id] : undefined;

  const [actualCashInput, setActualCashInput] = useState<string>('');
  const [showCashCounter, setShowCashCounter] = useState(false);
  const [actualChannelInputs, setActualChannelInputs] = useState<
    Partial<Record<ProviderId, string>>
  >({});
  const [reconExplanation, setReconExplanation] = useState('');
  const [reconFeedback, setReconFeedback] = useState<{
    type: 'ok' | 'err';
    msg: string;
  } | null>(null);

  const handleSelectReconBranch = (nextId: string) => {
    setReconBranchId(nextId);
    setActualCashInput('');
    setActualChannelInputs({});
    setReconExplanation('');
    setReconFeedback(null);
  };

  useEffect(() => {
    setActualCashInput('');
    setActualChannelInputs({});
    setReconExplanation('');
    setReconFeedback(null);
  }, [reconBranch?.id]);

  const branchNameMap = useMemo(
    () => Object.fromEntries(branches.map((b) => [b.id, b.name])),
    [branches]
  );

  const scopedTransactions = useMemo(() => {
    return transactions.filter((tx) => {
      if (!isWithinPeriod(tx.createdAt, period)) return false;
      if (user.role === 'CASHIER') {
        return tx.branchId === user.branchId && tx.userId === user.id;
      }
      if (user.role === 'MANAGER') {
        return tx.branchId === user.branchId;
      }
      return selectedBranchId === 'ALL' ? true : tx.branchId === selectedBranchId;
    });
  }, [transactions, user, selectedBranchId, period]);

  const activeConfirmedTx = scopedTransactions.filter(
    (tx) => tx.status === 'CONFIRMED' && tx.type !== 'REVERSAL'
  );

  // Reconciliation calculations for selected reconBranch
  const expectedCash = reconBal?.currentCashTzs ?? 0;
  const actualCash =
    actualCashInput.trim() === ''
      ? expectedCash
      : Math.max(0, Number(actualCashInput) || 0);
  const cashDiff = actualCash - expectedCash;

  const actualChannels = {} as Record<ProviderId, number>;
  let totalChannelDiff = 0;
  for (const pid of ALL_PROVIDER_IDS) {
    const exp = reconBal?.providers[pid].currentBalanceTzs ?? 0;
    const raw = actualChannelInputs[pid];
    const act =
      raw === undefined || raw.trim() === ''
        ? exp
        : Math.max(0, Number(raw) || 0);
    actualChannels[pid] = act;
    totalChannelDiff += act - exp;
  }
  const totalReconDiff = cashDiff + totalChannelDiff;

  const handleSaveReconciliation = async (e: React.FormEvent) => {
    e.preventDefault();
    setReconFeedback(null);
    if (!reconBranch) return;
    if (totalReconDiff !== 0 && reconExplanation.trim().length < 6) {
      setReconFeedback({
        type: 'err',
        msg: 'An explanation (min 6 characters) is required whenever there is a shortage or excess.',
      });
      return;
    }
    const res = await onSubmitReconciliation({
      branchId: reconBranch.id,
      actualCashTzs: actualCash,
      actualChannels,
      explanation: reconExplanation.trim(),
    });
    if (!res.ok) {
      setReconFeedback({
        type: 'err',
        msg: res.error || 'Could not save reconciliation.',
      });
      return;
    }
    setReconFeedback({
      type: 'ok',
      msg: `Reconciliation saved for ${reconBranch.name}.`,
    });
    setActualCashInput('');
    setActualChannelInputs({});
    setReconExplanation('');
  };

  // Commission report filtering
  const employeeNames = useMemo(() => {
    const set = new Set<string>();
    activeConfirmedTx.forEach((tx) => set.add(tx.userName));
    return Array.from(set);
  }, [activeConfirmedTx]);

  const commissionTx = activeConfirmedTx.filter((tx) => {
    if (commProviderFilter !== 'ALL' && tx.provider !== commProviderFilter) {
      return false;
    }
    if (commEmployeeFilter !== 'ALL' && tx.userName !== commEmployeeFilter) {
      return false;
    }
    return true;
  });

  const totalEstCommission = commissionTx.reduce(
    (a, t) => a + t.estimatedCommissionTzs,
    0
  );
  const totalConfCommission = commissionTx.reduce(
    (a, t) => a + (t.confirmedProfitTzs ?? 0),
    0
  );
  const unsettledCount = commissionTx.filter(
    (t) => t.confirmedProfitTzs === null && t.estimatedCommissionTzs > 0
  ).length;

  const byType = (Object.keys(TRANSACTION_TYPE_LABELS) as TransactionType[]).map(
    (t) => {
      const items = activeConfirmedTx.filter((tx) => tx.type === t);
      return {
        type: t,
        label: TRANSACTION_TYPE_LABELS[t],
        count: items.length,
        volume: items.reduce((a, x) => a + x.amountTzs, 0),
      };
    }
  );

  const byProvider = PROVIDERS.map((p) => {
    const items = commissionTx.filter((tx) => tx.provider === p.id);
    return {
      id: p.id,
      name: p.name,
      count: items.length,
      volume: items.reduce((a, x) => a + x.amountTzs, 0),
      estComm: items.reduce((a, x) => a + x.estimatedCommissionTzs, 0),
      confProfit: items.reduce((a, x) => a + (x.confirmedProfitTzs ?? 0), 0),
    };
  });

  const scopedAdjustments = adjustments.filter((adj) => {
    if (!isWithinPeriod(adj.createdAt, period)) return false;
    if (isOwnerOrAuditor) {
      return selectedBranchId === 'ALL'
        ? true
        : adj.branchId === selectedBranchId;
    }
    return adj.branchId === user.branchId;
  });

  const handleExportActiveReport = () => {
    if (activeTab === 'MOVEMENTS') {
      exportTransactionsCsv(
        scopedTransactions,
        branchNameMap,
        `avalon-money-${period.toLowerCase()}-transactions`
      );
      onExportAudit(scopedTransactions.length, `${period} Transactions`);
      return;
    }
    if (activeTab === 'COMMISSIONS') {
      exportGenericCsv(
        [
          'Date',
          'Branch',
          'Employee',
          'Provider',
          'Reference',
          'Amount (TZS)',
          'Estimated Commission - Unconfirmed (TZS)',
          'Confirmed Profit (TZS)',
        ],
        commissionTx.map((tx) => [
          tx.createdAt,
          branchNameMap[tx.branchId] || tx.branchId,
          tx.userName,
          PROVIDER_NAMES[tx.provider],
          tx.reference,
          tx.amountTzs,
          tx.estimatedCommissionTzs,
          tx.confirmedProfitTzs ?? 0,
        ]),
        `avalon-money-${period.toLowerCase()}-commissions`
      );
      onExportAudit(commissionTx.length, `${period} Commissions`);
      return;
    }
    if (activeTab === 'BRANCHES') {
      exportGenericCsv(
        [
          'Branch Code',
          'Branch Name',
          'Physical Cash (TZS)',
          'Mobile Float (TZS)',
          'Bank Agency (TZS)',
          'Confirmed Volume (TZS)',
          'Estimated Commission (TZS)',
          'Confirmed Profit (TZS)',
        ],
        scopedBranches.map((b) => {
          const bal = balancesByBranch[b.id];
          const brTx = activeConfirmedTx.filter((t) => t.branchId === b.id);
          return [
            b.code,
            b.name,
            bal?.currentCashTzs ?? 0,
            bal?.totalMobileFloatTzs ?? 0,
            bal?.totalBankBalanceTzs ?? 0,
            brTx.reduce((a, t) => a + t.amountTzs, 0),
            brTx.reduce((a, t) => a + t.estimatedCommissionTzs, 0),
            brTx.reduce((a, t) => a + (t.confirmedProfitTzs ?? 0), 0),
          ];
        }),
        `avalon-money-${period.toLowerCase()}-branch-performance`
      );
      onExportAudit(scopedBranches.length, `${period} Branch Performance`);
      return;
    }

    exportGenericCsv(
      [
        'Timestamp',
        'Branch',
        'Status',
        'Expected Cash',
        'Actual Cash',
        'Cash Diff',
        'Expected Mobile Float',
        'Actual Mobile Float',
        'Expected Bank Balance',
        'Actual Bank Balance',
        'Total Diff',
        'Recorded By',
        'Explanation',
      ],
      reconciliations.map((r) => [
        r.createdAt,
        branchNameMap[r.branchId] || r.branchId,
        r.status,
        r.expectedClosingCashTzs,
        r.actualCashTzs,
        r.cashDifferenceTzs,
        r.expectedMobileFloatTzs,
        r.actualMobileFloatTzs,
        r.expectedBankBalanceTzs,
        r.actualBankBalanceTzs,
        r.totalDifferenceTzs,
        r.recordedBy,
        r.explanation,
      ]),
      'avalon-money-reconciliation-history'
    );
    onExportAudit(reconciliations.length, 'Reconciliation History');
  };

  const reportRecipientPhone = (user.phone || '').trim() || '0613601119';
  const reportRecipientEmail = (user.email || '').trim();
  const reportSummaryText = useMemo(() => {
    const scopeLabel = reconBranch ? reconBranch.name : 'All Branches';
    const totalVol = activeConfirmedTx.reduce((a, t) => a + t.amountTzs, 0);
    const totalCashScope = scopedBranches.reduce(
      (a, b) => a + (balancesByBranch[b.id]?.currentCashTzs ?? 0),
      0
    );
    const totalFloatScope = scopedBranches.reduce(
      (a, b) =>
        a +
        (balancesByBranch[b.id]?.totalMobileFloatTzs ?? 0) +
        (balancesByBranch[b.id]?.totalBankBalanceTzs ?? 0),
      0
    );
    return [
      `AVALON MONEY SERVICES · RIPOTI (${period})`,
      `Tawi: ${scopeLabel}`,
      `Miamala Iliyothibitishwa: ${activeConfirmedTx.length}`,
      `Jumla ya Miamala (Volume): ${formatTzs(totalVol)}`,
      `Fedha Taslimu (Cash): ${formatTzs(totalCashScope)}`,
      `Float & Benki: ${formatTzs(totalFloatScope)}`,
      `Kamisheni Kadiriwa: ${formatTzs(totalEstCommission)}`,
      `Faida Iliyothibitishwa: ${formatTzs(totalConfCommission)}`,
      ...(reconBranch
        ? [
            `Recon Diff (${reconBranch.code}): ${
              totalReconDiff === 0 ? 'BALANCED (0)' : formatTzs(totalReconDiff)
            }`,
          ]
        : []),
    ].join('\n');
  }, [
    reconBranch,
    period,
    activeConfirmedTx,
    scopedBranches,
    balancesByBranch,
    totalEstCommission,
    totalConfCommission,
    totalReconDiff,
  ]);

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-royal-950">
            Reports &amp; Reconciliation
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            Daily, weekly &amp; monthly reports, multi-channel reconciliation,
            and separated estimated vs confirmed commissions
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          {(
            [
              { ch: 'WHATSAPP' as const, label: 'Tuma WhatsApp', Icon: MessageCircle, cls: 'bg-emerald-600 hover:bg-emerald-700 text-white' },
              { ch: 'SMS' as const, label: 'Tuma SMS', Icon: Smartphone, cls: 'border border-slate-200 bg-white hover:bg-slate-50 text-royal-950' },
              { ch: 'EMAIL' as const, label: 'Tuma Email', Icon: Mail, cls: 'border border-blue-200 bg-blue-50 hover:bg-blue-100 text-royal-950' },
            ]
          ).map((btn) => {
            const Icon = btn.Icon;
            return (
              <button
                key={btn.ch}
                type="button"
                disabled={sendingDigest !== null}
                onClick={async () => {
                  if (!onSendDirectMessage) return;
                  const recipient =
                    btn.ch === 'EMAIL' ? reportRecipientEmail : reportRecipientPhone;
                  setSendingDigest(btn.ch);
                  setDigestFeedback(null);
                  const res = await onSendDirectMessage({
                    channel: btn.ch,
                    recipient,
                    subject: `AVALON Money Report (${period})`,
                    body: reportSummaryText,
                    messageKind: 'REPORT',
                  });
                  setSendingDigest(null);
                  setDigestFeedback({ type: res.ok ? 'ok' : 'err', msg: res.notice });
                }}
                className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ${btn.cls}`}
              >
                <Icon className="w-4 h-4" />
                <span>{sendingDigest === btn.ch ? 'Inatuma...' : btn.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>Print</span>
          </button>
          <button
            type="button"
            onClick={handleExportActiveReport}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-royal-900 hover:bg-royal-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4 text-amber-400" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>
      {digestFeedback && (
        <div
          className={`rounded-xl px-4 py-2.5 text-xs font-medium border no-print ${
            digestFeedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {digestFeedback.msg}
        </div>
      )}

      {/* Period Filter + Report Tabs */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 no-print">
        <div className="flex flex-wrap gap-1.5 p-1 bg-slate-200/70 rounded-xl">
          {(
            [
              { id: 'RECONCILIATION', label: 'Reconciliation' },
              { id: 'MOVEMENTS', label: 'Tx & Cash/Float' },
              { id: 'COMMISSIONS', label: 'Commissions' },
              { id: 'BRANCHES', label: 'Branch Performance' },
            ] as Array<{ id: ReportTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === tab.id
                  ? 'bg-royal-900 text-white shadow-xs'
                  : 'text-slate-700 hover:text-royal-950'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 p-1 bg-white border border-slate-200 rounded-xl">
          {(
            [
              { id: 'DAILY', label: 'Daily' },
              { id: 'WEEKLY', label: 'Weekly' },
              { id: 'MONTHLY', label: 'Monthly' },
              { id: 'ALL', label: 'All' },
            ] as Array<{ id: ReportPeriod; label: string }>
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPeriod(p.id)}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                period === p.id
                  ? 'bg-amber-400 text-royal-950'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: RECONCILIATION */}
      {activeTab === 'RECONCILIATION' && (
        <div className="space-y-6">
          {!reconBranch ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center text-sm text-slate-600">
              No agency branches configured yet. Create a branch in the Branches section first.
            </div>
          ) : (
          <form
            onSubmit={handleSaveReconciliation}
            className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-100">
              <div>
                <h2 className="font-display text-base font-bold text-royal-950">
                  Cash, Mobile Float &amp; Bank Reconciliation ({reconBranch.name})
                </h2>
                <p className="text-xs text-slate-500">
                  Compare expected closing balances against physical cash and
                  live provider app/bank balances
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isOwnerOrAuditor && scopedBranches.length > 1 && (
                  <select
                    aria-label="Select branch to reconcile"
                    value={reconBranch.id}
                    onChange={(e) => handleSelectReconBranch(e.target.value)}
                    className="h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-royal-950"
                  >
                    {scopedBranches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.code})
                      </option>
                    ))}
                  </select>
                )}
                <span
                  className={`text-xs font-mono font-bold px-2.5 py-1 rounded-lg ${
                    totalReconDiff === 0
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : totalReconDiff < 0
                      ? 'bg-red-50 text-red-800 border border-red-200'
                      : 'bg-amber-50 text-amber-900 border border-amber-200'
                  }`}
                >
                  {totalReconDiff === 0
                    ? 'BALANCED (TZS 0)'
                    : totalReconDiff < 0
                    ? `SHORTAGE: ${formatTzs(totalReconDiff)}`
                    : `EXCESS: +${formatTzs(totalReconDiff)}`}
                </span>
              </div>
            </div>

            {/* Physical Cash Line */}
            <div className="p-4 rounded-xl bg-blue-50/50 border border-blue-200/80 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-center">
                <div>
                  <div className="text-xs font-bold text-royal-950">
                    Physical Cash Drawer
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 mt-0.5 tabular-nums">
                    Opening: {formatTzs(reconBal?.openingCashTzs ?? 0)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">
                    Expected Closing
                  </div>
                  <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                    {formatTzs(expectedCash)}
                  </div>
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-[11px] text-slate-600">
                      Actual Counted Cash (TZS)
                    </label>
                    {canEditRecon && (
                      <button
                        type="button"
                        onClick={() => setShowCashCounter((prev) => !prev)}
                        className="text-[11px] font-bold text-royal-900 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Calculator className="w-3 h-3" />
                        <span>{showCashCounter ? 'Funga Kikokotoo' : 'Kokotoa Noti'}</span>
                      </button>
                    )}
                  </div>
                  <input
                    type="number"
                    disabled={!canEditRecon}
                    value={actualCashInput}
                    onChange={(e) => setActualCashInput(e.target.value)}
                    placeholder={String(expectedCash)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white font-mono text-xs font-bold tabular-nums"
                  />
                </div>
                <div className="text-right font-mono text-xs font-bold tabular-nums">
                  <div className="text-slate-500 font-sans font-normal text-[11px]">
                    Difference
                  </div>
                  <span
                    className={
                      cashDiff === 0
                        ? 'text-emerald-700'
                        : cashDiff < 0
                        ? 'text-red-700'
                        : 'text-amber-800'
                    }
                  >
                    {cashDiff > 0 ? '+' : ''}
                    {formatTzs(cashDiff)}
                  </span>
                </div>
              </div>

              {showCashCounter && canEditRecon && (
                <CashDenominationCalculator
                  expectedCashTzs={expectedCash}
                  onApplyTotal={(totalTzs, breakdown) => {
                    setActualCashInput(String(totalTzs));
                    if (breakdown && !reconExplanation.trim()) {
                      setReconExplanation(`Noti zilizohisabiwa: ${breakdown}`);
                    }
                    setShowCashCounter(false);
                  }}
                />
              )}
            </div>

            {/* Mobile & Bank Channels Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {PROVIDERS.map((p) => {
                const exp = reconBal?.providers[p.id].currentBalanceTzs ?? 0;
                const act = actualChannels[p.id];
                const diff = act - exp;
                return (
                  <div
                    key={p.id}
                    className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-royal-950">
                        {p.name} ({p.category === 'BANK_AGENCY' ? 'Bank' : 'Mobile'})
                      </span>
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          diff === 0
                            ? 'text-emerald-700'
                            : diff < 0
                            ? 'text-red-700'
                            : 'text-amber-800'
                        }`}
                      >
                        {diff === 0
                          ? 'Balanced'
                          : `${diff > 0 ? '+' : ''}${formatTzs(diff)}`}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 items-center text-xs">
                      <div>
                        <div className="text-[11px] text-slate-500">Expected</div>
                        <div className="font-mono font-semibold text-slate-900 tabular-nums">
                          {formatTzs(exp)}
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-0.5">
                          Actual Balance
                        </label>
                        <input
                          type="number"
                          disabled={!canEditRecon}
                          value={actualChannelInputs[p.id] ?? ''}
                          onChange={(e) =>
                            setActualChannelInputs((prev) => ({
                              ...prev,
                              [p.id]: e.target.value,
                            }))
                          }
                          placeholder={String(exp)}
                          className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white font-mono text-xs font-bold tabular-nums"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {canEditRecon && (
              <div className="pt-3 border-t border-slate-100 space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Reconciliation Explanation{' '}
                    {totalReconDiff !== 0 ? '(Required for Shortage/Excess)' : '(Optional)'}
                  </label>
                  <input
                    type="text"
                    value={reconExplanation}
                    onChange={(e) => setReconExplanation(e.target.value)}
                    placeholder="Explain any shortage, excess, or unposted bank/mobile fee..."
                    className="w-full h-10 px-3.5 rounded-xl border border-slate-300 text-sm"
                  />
                </div>

                {reconFeedback && (
                  <div
                    className={`text-xs rounded-xl px-3.5 py-2.5 border ${
                      reconFeedback.type === 'ok'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-red-50 border-red-200 text-red-800'
                    }`}
                  >
                    {reconFeedback.msg}
                  </div>
                )}

                <button
                  type="submit"
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-bold cursor-pointer"
                >
                  Save Reconciliation Snapshot
                </button>
              </div>
            )}
          </form>
          )}

          {/* Preserved Reconciliation History */}
          <section className="bg-white border border-slate-200 rounded-2xl p-5">
            <h2 className="font-display text-base font-bold text-royal-950 pb-3 border-b border-slate-100">
              Reconciliation History
            </h2>
            <div className="divide-y divide-slate-100">
              {reconciliations
                .filter((r) =>
                  isOwnerOrAuditor
                    ? selectedBranchId === 'ALL' || r.branchId === selectedBranchId
                    : r.branchId === user.branchId
                )
                .map((rec) => (
                  <div
                    key={rec.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-royal-950">
                        {branchNameMap[rec.branchId]} ·{' '}
                        <span
                          className={
                            rec.status === 'BALANCED'
                              ? 'text-emerald-700'
                              : rec.status === 'SHORTAGE'
                              ? 'text-red-700'
                              : 'text-amber-800'
                          }
                        >
                          {rec.status} ({formatTzs(rec.totalDifferenceTzs)})
                        </span>
                      </div>
                      <div className="text-slate-600 mt-0.5">
                        {rec.explanation}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        By {rec.recordedBy} ({rec.userRole}) ·{' '}
                        {formatDateTime(rec.createdAt)}
                      </div>
                    </div>
                    <div className="font-mono text-[11px] text-slate-600 sm:text-right tabular-nums shrink-0">
                      <div>Cash: {formatTzs(rec.actualCashTzs, true)}</div>
                      <div>
                        Float: {formatTzs(rec.actualMobileFloatTzs, true)} ·
                        Bank: {formatTzs(rec.actualBankBalanceTzs, true)}
                      </div>
                    </div>
                  </div>
                ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: TRANSACTIONS & CASH/FLOAT MOVEMENTS */}
      {activeTab === 'MOVEMENTS' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-white border border-slate-200 rounded-2xl p-5">
            <h2 className="font-display text-base font-bold text-royal-950 pb-3 border-b border-slate-100">
              {period} Transaction Summary by Type
            </h2>
            <div className="divide-y divide-slate-100">
              {byType.map((row) => (
                <div
                  key={row.type}
                  className="py-3 flex items-center justify-between text-sm"
                >
                  <div>
                    <div className="font-semibold text-slate-900">
                      {row.label}
                    </div>
                    <div className="text-xs text-slate-500">
                      {row.count} confirmed
                    </div>
                  </div>
                  <div className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                    {formatTzs(row.volume)}
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-2xl p-5">
            <h2 className="font-display text-base font-bold text-royal-950 pb-3 border-b border-slate-100">
              {period} Cash &amp; Float Replenishment Movements
            </h2>
            {scopedAdjustments.length === 0 ? (
              <p className="py-6 text-xs text-slate-500">
                No vault or float adjustments in this period.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {scopedAdjustments.map((adj) => (
                  <div
                    key={adj.id}
                    className="py-3 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-slate-900">
                        {adj.direction === 'TOP_UP' ? 'Top Up' : 'Sweep'} ·{' '}
                        {adj.target === 'CASH_VAULT'
                          ? 'Physical Cash'
                          : PROVIDER_NAMES[adj.target]}
                      </div>
                      <div className="text-slate-500">
                        {branchNameMap[adj.branchId]} · {adj.reference} ·{' '}
                        {adj.recordedBy}
                      </div>
                    </div>
                    <div
                      className={`font-mono font-bold tabular-nums ${
                        adj.direction === 'TOP_UP'
                          ? 'text-emerald-700'
                          : 'text-amber-800'
                      }`}
                    >
                      {adj.direction === 'TOP_UP' ? '+' : '-'}
                      {formatTzs(adj.amountTzs)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: COMMISSION REPORTS */}
      {activeTab === 'COMMISSIONS' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-royal-950">
                  Commission Report ({period})
                </h2>
                <p className="text-xs text-slate-500">
                  Estimated commissions are unconfirmed estimates and are never
                  counted as earned profit until settled.
                </p>
              </div>
              {canEditRecon && (
                <button
                  type="button"
                  disabled={unsettledCount === 0}
                  onClick={async () => {
                    setCommFeedback(null);
                    const res = await onReconcileCommissions(
                      user.role === 'OWNER'
                        ? selectedBranchId
                        : user.branchId || 'ALL'
                    );
                    if (!res.ok) {
                      setCommFeedback(res.error || 'Commission settlement failed.');
                    } else if ((res.settledCount ?? 0) > 0) {
                      setCommFeedback(
                        `Confirmed statement profit for ${res.settledCount} transaction(s): ${formatTzs(
                          res.settledTotalTzs ?? 0
                        )}`
                      );
                    }
                  }}
                  className="min-h-[40px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-45 text-royal-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Confirm Settled Profit ({unsettledCount})</span>
                </button>
              )}
            </div>

            {commFeedback && (
              <div className="text-xs rounded-xl px-3.5 py-2.5 border bg-emerald-50 border-emerald-200 text-emerald-800">
                {commFeedback}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <select
                aria-label="Filter commission by provider"
                value={commProviderFilter}
                onChange={(e) =>
                  setCommProviderFilter(e.target.value as 'ALL' | ProviderId)
                }
                className="h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm"
              >
                <option value="ALL">All Providers</option>
                {PROVIDERS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter commission by employee"
                value={commEmployeeFilter}
                onChange={(e) => setCommEmployeeFilter(e.target.value)}
                className="h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm"
              >
                <option value="ALL">All Employees</option>
                {employeeNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200">
                <div className="text-xs text-amber-900">
                  Estimated Commission (Unconfirmed · Excluded from Profit)
                </div>
                <div className="mt-1 font-mono text-lg font-bold text-amber-950 tabular-nums">
                  {formatTzs(totalEstCommission)}
                </div>
              </div>
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200">
                <div className="text-xs text-emerald-900">
                  Confirmed Commission Profit (Settled)
                </div>
                <div className="mt-1 font-mono text-lg font-bold text-emerald-950 tabular-nums">
                  {formatTzs(totalConfCommission)}
                </div>
              </div>
            </div>
          </div>

          <section className="bg-white border border-slate-200 rounded-2xl p-5">
            <h3 className="font-display text-sm font-bold text-royal-950 pb-3 border-b border-slate-100">
              Breakdown by Provider
            </h3>
            <div className="divide-y divide-slate-100">
              {byProvider.map((row) => (
                <div
                  key={row.id}
                  className="py-3 flex items-center justify-between text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-900">
                      {row.name}
                    </div>
                    <div className="text-slate-500">
                      {row.count} tx · Vol {formatTzs(row.volume, true)}
                    </div>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <div className="text-amber-800">
                      Est: {formatTzs(row.estComm)}
                    </div>
                    <div className="font-bold text-emerald-700">
                      Confirmed: {formatTzs(row.confProfit)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 4: BRANCH PERFORMANCE REPORT */}
      {activeTab === 'BRANCHES' && (
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100">
            <h2 className="font-display text-base font-bold text-royal-950">
              Branch Performance Report ({period})
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Branch</th>
                  <th className="py-3 px-4 text-right">Cash Drawer</th>
                  <th className="py-3 px-4 text-right">Mobile Float</th>
                  <th className="py-3 px-4 text-right">Bank Agency</th>
                  <th className="py-3 px-4 text-right">Confirmed Vol</th>
                  <th className="py-3 px-4 text-right">Est. Comm</th>
                  <th className="py-3 px-4 text-right">Confirmed Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs font-mono tabular-nums">
                {scopedBranches.map((b) => {
                  const bal = balancesByBranch[b.id];
                  const brTx = activeConfirmedTx.filter(
                    (t) => t.branchId === b.id
                  );
                  return (
                    <tr key={b.id}>
                      <td className="py-3 px-4 font-sans font-semibold text-royal-950 whitespace-nowrap">
                        {b.name} ({b.code})
                      </td>
                      <td className="py-3 px-4 text-right">
                        {formatTzs(bal?.currentCashTzs ?? 0)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {formatTzs(bal?.totalMobileFloatTzs ?? 0)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {formatTzs(bal?.totalBankBalanceTzs ?? 0)}
                      </td>
                      <td className="py-3 px-4 text-right font-bold text-royal-900">
                        {formatTzs(brTx.reduce((a, t) => a + t.amountTzs, 0))}
                      </td>
                      <td className="py-3 px-4 text-right text-amber-800">
                        {formatTzs(
                          brTx.reduce(
                            (a, t) => a + t.estimatedCommissionTzs,
                            0
                          )
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-bold text-emerald-700">
                        {formatTzs(
                          brTx.reduce(
                            (a, t) => a + (t.confirmedProfitTzs ?? 0),
                            0
                          )
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
