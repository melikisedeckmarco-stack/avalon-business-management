import React, { useMemo, useState } from 'react';
import {
  Check,
  Download,
  Pencil,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { PROVIDERS } from '../data/demoData';
import { getTxTypeLabel, useLanguage } from '../i18n';
import type {
  Branch,
  ProviderId,
  SyncStatus,
  Transaction,
  TransactionStatus,
  TransactionType,
  UserAccount,
} from '../types';
import {
  formatDateTime,
  formatTzs,
  PROVIDER_NAMES,
  SYNC_STATUS_LABELS,
  TRANSACTION_STATUS_LABELS,
  TRANSACTION_TYPE_LABELS,
} from '../utils/formatters';
import { exportTransactionsCsv } from '../utils/storage';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

interface LedgerViewProps {
  user: UserAccount;
  branches: Branch[];
  selectedBranchId: string;
  transactions: Transaction[];
  isOffline: boolean;
  onUpdateStatus: (
    txId: string,
    nextStatus: 'CONFIRMED' | 'FAILED'
  ) => Promise<{ ok: boolean; error?: string }>;
  onEditNote: (
    txId: string,
    notes: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onReverseTransaction: (
    txId: string,
    reason: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onDeleteTransaction?: (txId: string) => Promise<{ ok: boolean; error?: string }>;
  onBulkDeleteTransactions?: (
    txIds: string[]
  ) => Promise<{ ok: boolean; deletedCount?: number; error?: string }>;
  onRetrySyncFailed: (txId: string) => Promise<{ ok: boolean; error?: string }>;
  onExportAudit: (count: number) => void;
}

export const LedgerView: React.FC<LedgerViewProps> = ({
  user,
  branches,
  selectedBranchId,
  transactions,
  isOffline,
  onUpdateStatus,
  onEditNote,
  onReverseTransaction,
  onDeleteTransaction,
  onBulkDeleteTransactions,
  onRetrySyncFailed,
  onExportAudit,
}) => {
  const { lang, t } = useLanguage();
  const [search, setSearch] = useState('');

  const getStatusLabel = (status: TransactionStatus) => {
    switch (status) {
      case 'CONFIRMED':
        return t('Imethibitishwa', 'Confirmed');
      case 'PENDING':
        return t('Inasubiri', 'Pending');
      case 'FAILED':
        return t('Imeshindikana', 'Failed');
      case 'REVERSED':
        return t('Imerejeshwa', 'Reversed');
    }
  };

  const getSyncLabel = (sync: SyncStatus) => {
    switch (sync) {
      case 'SYNCED':
        return t('Imesawazishwa', 'Synced');
      case 'PENDING_SYNC':
        return t('Inasubiri Usawazishaji', 'Pending Sync');
      case 'SYNC_FAILED':
        return t('Usawazishaji Umeshindikana', 'Sync Failed');
    }
  };
  const [providerFilter, setProviderFilter] = useState<'ALL' | ProviderId>('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | TransactionType>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TransactionStatus>('ALL');
  const [syncFilter, setSyncFilter] = useState<'ALL' | SyncStatus>('ALL');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [editingNoteTxId, setEditingNoteTxId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  const [reversingTxId, setReversingTxId] = useState<string | null>(null);
  const [reversalReason, setReversalReason] = useState('');
  const [pendingDeleteTx, setPendingDeleteTx] = useState<Transaction | null>(null);
  const [deletingTx, setDeletingTx] = useState(false);
  const [selectedTxIds, setSelectedTxIds] = useState<string[]>([]);
  const [confirmBulkDeleteTx, setConfirmBulkDeleteTx] = useState(false);

  const isOwner = user.role === 'OWNER';
  const isManagerOrOwner = user.role === 'OWNER' || user.role === 'MANAGER';
  const canBulkDeleteLedger = isOwner && Boolean(onBulkDeleteTransactions) && !isOffline;

  const handleConfirmDeleteTx = async () => {
    if (!isOwner || !onDeleteTransaction || !pendingDeleteTx) return;
    setDeletingTx(true);
    try {
      const res = await onDeleteTransaction(pendingDeleteTx.id);
      if (res.ok) {
        setActionSuccess(t(`Muamala ${pendingDeleteTx.reference} imefutwa kabisa.`, `Transaction ${pendingDeleteTx.reference} deleted.`));
        setActionError(null);
        setPendingDeleteTx(null);
      } else {
        setActionError(res.error || t('Imeshindikana kufuta muamala.', 'Could not delete transaction.'));
      }
    } finally {
      setDeletingTx(false);
    }
  };
  const canEditNote = (tx: Transaction) => {
    if (user.role === 'AUDITOR') return false;
    if (isManagerOrOwner) return true;
    return user.role === 'CASHIER' && tx.userId === user.id && tx.status === 'PENDING';
  };

  const branchNameMap = useMemo(
    () => Object.fromEntries(branches.map((b) => [b.id, b.name])),
    [branches]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (user.role === 'CASHIER') {
        if (tx.branchId !== user.branchId || tx.userId !== user.id) return false;
      } else if (user.role === 'MANAGER') {
        if (tx.branchId !== user.branchId) return false;
      } else if (selectedBranchId !== 'ALL' && tx.branchId !== selectedBranchId) {
        return false;
      }

      if (
        providerFilter !== 'ALL' &&
        tx.provider !== providerFilter &&
        tx.destinationProvider !== providerFilter
      ) {
        return false;
      }
      if (typeFilter !== 'ALL' && tx.type !== typeFilter) {
        return false;
      }
      if (statusFilter !== 'ALL' && tx.status !== statusFilter) {
        return false;
      }
      if (syncFilter !== 'ALL' && tx.syncStatus !== syncFilter) {
        return false;
      }
      if (q) {
        const hay = `${tx.reference} ${tx.userName} ${tx.customerIdentifier} ${
          PROVIDER_NAMES[tx.provider]
        } ${tx.destinationProvider ? PROVIDER_NAMES[tx.destinationProvider] : ''} ${
          tx.notes
        }`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    transactions,
    user,
    selectedBranchId,
    providerFilter,
    typeFilter,
    statusFilter,
    syncFilter,
    search,
  ]);

  const activeConfirmed = filtered.filter(
    (tx) => tx.status === 'CONFIRMED' && tx.type !== 'REVERSAL'
  );
  const confirmedAmount = activeConfirmed.reduce(
    (acc, tx) => acc + tx.amountTzs,
    0
  );
  const estimatedCommission = activeConfirmed.reduce(
    (acc, tx) => acc + tx.estimatedCommissionTzs,
    0
  );
  const confirmedProfit = activeConfirmed.reduce(
    (acc, tx) => acc + (tx.confirmedProfitTzs ?? 0),
    0
  );

  const deletableFilteredTxIds = useMemo(
    () =>
      canBulkDeleteLedger
        ? filtered.filter((tx) => tx.syncStatus === 'SYNCED').map((tx) => tx.id)
        : [],
    [canBulkDeleteLedger, filtered]
  );

  const selectedVisibleTxIds = useMemo(() => {
    const allowed = new Set(deletableFilteredTxIds);
    return selectedTxIds.filter((id) => allowed.has(id));
  }, [deletableFilteredTxIds, selectedTxIds]);

  const allDeletableTxSelected =
    deletableFilteredTxIds.length > 0 &&
    selectedVisibleTxIds.length === deletableFilteredTxIds.length;

  const toggleTxSelected = (txId: string) => {
    setSelectedTxIds((prev) =>
      prev.includes(txId) ? prev.filter((id) => id !== txId) : [...prev, txId]
    );
  };

  const handleConfirmBulkDeleteTx = async () => {
    if (!canBulkDeleteLedger || !onBulkDeleteTransactions || selectedVisibleTxIds.length === 0) {
      return;
    }
    setDeletingTx(true);
    try {
      const res = await onBulkDeleteTransactions(selectedVisibleTxIds);
      if (res.ok) {
        const count = res.deletedCount ?? selectedVisibleTxIds.length;
        setSelectedTxIds((prev) => prev.filter((id) => !selectedVisibleTxIds.includes(id)));
        setConfirmBulkDeleteTx(false);
        setActionSuccess(
          t(
            `Miamala ${count} imefutwa kabisa kwa pamoja.`,
            `Deleted ${count} selected transaction(s).`
          )
        );
        setActionError(null);
      } else {
        setActionError(
          res.error || t('Imeshindikana kufuta miamala iliyochaguliwa.', 'Could not delete selected transactions.')
        );
      }
    } finally {
      setDeletingTx(false);
    }
  };

  const handleExport = () => {
    exportTransactionsCsv(filtered, branchNameMap, 'avalon-money-ledger');
    onExportAudit(filtered.length);
  };

  const handleStatusClick = async (
    txId: string,
    nextStatus: 'CONFIRMED' | 'FAILED'
  ) => {
    setActionError(null);
    setActionSuccess(null);
    const res = await onUpdateStatus(txId, nextStatus);
    if (!res.ok) {
      setActionError(res.error || t('Imeshindikana kusasisha hali ya muamala.', 'Could not update transaction status.'));
    } else {
      setActionSuccess(
        t(
          `Muamala umewekwa kama ${getStatusLabel(nextStatus)}.`,
          `Transaction marked ${nextStatus}.`
        )
      );
    }
  };

  const handleSaveNote = async (txId: string) => {
    setActionError(null);
    setActionSuccess(null);
    const res = await onEditNote(txId, noteDraft);
    if (!res.ok) {
      setActionError(res.error || t('Imeshindikana kusasisha maelezo.', 'Could not update note.'));
      return;
    }
    setEditingNoteTxId(null);
    setNoteDraft('');
    setActionSuccess(t('Maelezo ya muamala yamesasishwa na kurekodiwa.', 'Transaction note updated and audited.'));
  };

  const handleConfirmReversal = async (txId: string) => {
    setActionError(null);
    setActionSuccess(null);
    if (reversalReason.trim().length < 5) {
      setActionError(t('Weka sababu ya kurejesha (angalau herufi 5).', 'Enter a reversal reason (at least 5 characters).'));
      return;
    }
    const res = await onReverseTransaction(txId, reversalReason.trim());
    if (!res.ok) {
      setActionError(res.error || t('Kurejesha muamala kumeshindikana.', 'Reversal failed.'));
      return;
    }
    setReversingTxId(null);
    setReversalReason('');
    setActionSuccess(
      t(
        'Rekodi ya kurejesha muamala imeundwa na salio limerudishwa.',
        'Immutable Reversal Entry created and balances restored.'
      )
    );
  };

  const handleRetrySync = async (txId: string) => {
    setActionError(null);
    setActionSuccess(null);
    const res = await onRetrySyncFailed(txId);
    if (!res.ok) {
      setActionError(res.error || t('Jaribio la kusawazisha limeshindikana.', 'Retry sync failed.'));
    } else {
      setActionSuccess(t('Imesawazishwa kwa mafanikio.', 'Synchronized successfully.'));
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-royal-950">
            {t('Daftari la Miamala', 'Transaction Ledger')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            {t(
              'Miamala iliyothibitishwa haiwezi kufutwa — marekebisho hufanyika kwa kurejesha muamala (Reversal). Miamala inayosubiri na iliyoshindikana kusawazishwa hubaki ikionekana.',
              'Confirmed transactions cannot be deleted — corrections use linked Reversal Entries. Pending & Sync Failed items remain visible.'
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={handleExport}
          disabled={filtered.length === 0}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-royal-900 hover:bg-royal-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
        >
          <Download className="w-4 h-4 text-amber-400" />
          <span>{t('Pakua CSV', 'Export CSV')} ({filtered.length})</span>
        </button>
      </div>

      {actionError && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 font-medium"
        >
          {actionError}
        </div>
      )}
      {actionSuccess && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 font-medium"
        >
          {actionSuccess}
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('Tafuta kumbukumbu, mfanyakazi, maelezo...', 'Search ref, staff, notes...')}
              className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-royal-700"
            />
          </div>

          <select
            aria-label={t('Chuja kwa mtandao', 'Filter by provider')}
            value={providerFilter}
            onChange={(e) =>
              setProviderFilter(e.target.value as 'ALL' | ProviderId)
            }
            className="h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-800"
          >
            <option value="ALL">{t('Njia Zote (6)', 'All Channels (6)')}</option>
            {PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            aria-label={t('Chuja kwa aina ya muamala', 'Filter by transaction type')}
            value={typeFilter}
            onChange={(e) =>
              setTypeFilter(e.target.value as 'ALL' | TransactionType)
            }
            className="h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-800"
          >
            <option value="ALL">{t('Aina Zote', 'All Types')}</option>
            {(Object.keys(TRANSACTION_TYPE_LABELS) as TransactionType[]).map(
              (key) => (
                <option key={key} value={key}>
                  {getTxTypeLabel(key, lang)}
                </option>
              )
            )}
          </select>

          <select
            aria-label={t('Chuja kwa hali', 'Filter by status')}
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'ALL' | TransactionStatus)
            }
            className="h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-800"
          >
            <option value="ALL">{t('Hali Zote', 'All Statuses')}</option>
            {(Object.keys(TRANSACTION_STATUS_LABELS) as TransactionStatus[]).map(
              (key) => (
                <option key={key} value={key}>
                  {getStatusLabel(key)}
                </option>
              )
            )}
          </select>

          <select
            aria-label={t('Chuja kwa hali ya usawazishaji', 'Filter by sync status')}
            value={syncFilter}
            onChange={(e) =>
              setSyncFilter(e.target.value as 'ALL' | SyncStatus)
            }
            className="h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm text-slate-800"
          >
            <option value="ALL">{t('Usawazishaji Wote', 'All Sync States')}</option>
            {(Object.keys(SYNC_STATUS_LABELS) as SyncStatus[]).map((key) => (
              <option key={key} value={key}>
                {getSyncLabel(key)}
              </option>
            ))}
          </select>
        </div>

        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span>
            {t('Rekodi', 'Entries')}:{' '}
            <strong className="font-mono text-slate-900">
              {filtered.length}
            </strong>{' '}
            ({activeConfirmed.length} {t('zilizothibitishwa hai', 'active confirmed')})
          </span>
          <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
            <span>
              {t('Kiasi Kilichothibitishwa', 'Confirmed Vol')}:{' '}
              <strong className="text-royal-950">
                {formatTzs(confirmedAmount)}
              </strong>
            </span>
            <span>
              {t('Faida Iliyothibitishwa', 'Confirmed Profit')}:{' '}
              <strong className="text-emerald-700">
                {formatTzs(confirmedProfit)}
              </strong>
            </span>
            <span>
              {t('Kamisheni Kadiriwa', 'Est. Comm (Unconfirmed)')}:{' '}
              <strong className="text-amber-800">
                {formatTzs(estimatedCommission)}
              </strong>
            </span>
          </div>
        </div>
      </div>

      {/* Reversal Modal / Inline Prompt */}
      {reversingTxId && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 space-y-3">
          <div className="text-sm font-bold text-royal-950">
            {t('Toa Rekodi ya Kurejesha Muamala (Marekebisho ya Ukaguzi)', 'Issue Reversal Entry (Immutable Audit Correction)')}
          </div>
          <p className="text-xs text-amber-950">
            {t(
              'Hii itaweka muamala wa awali kama UMEREJESHWA na kuunda rekodi ya kurejesha inayorudisha salio la taslimu na mitandao.',
              'This will mark the original transaction REVERSED and create a linked Reversal Entry restoring cash & channel balances.'
            )}
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={reversalReason}
              onChange={(e) => setReversalReason(e.target.value)}
              placeholder={t('Weka sababu ya kurejesha (mf. Kiasi kiliingizwa kimakosa)', 'Enter mandatory reversal reason (e.g. Wrong amount entered)')}
              className="flex-1 h-10 px-3 rounded-xl border border-amber-300 bg-white text-sm"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleConfirmReversal(reversingTxId)}
                className="min-h-[40px] px-4 rounded-xl bg-red-700 hover:bg-red-800 text-white text-xs font-semibold cursor-pointer"
              >
                {t('Thibitisha Kurejesha', 'Confirm Reversal')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setReversingTxId(null);
                  setReversalReason('');
                }}
                className="min-h-[40px] px-3 rounded-xl border border-slate-300 bg-white text-xs font-semibold cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Note Inline Panel */}
      {editingNoteTxId && (
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 space-y-3">
          <div className="text-sm font-bold text-royal-950">
            {t('Hariri Maelezo ya Muamala (Hukaguliwa)', 'Edit Transaction Note (Audited)')}
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder={t('Sasisha maelezo ya mhudumu au meneja (bila PIN/OTP)', 'Update teller or manager note (no PINs/OTPs)')}
              className="flex-1 h-10 px-3 rounded-xl border border-blue-200 bg-white text-sm"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleSaveNote(editingNoteTxId)}
                className="min-h-[40px] px-4 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer"
              >
                {t('Hifadhi Maelezo', 'Save Note')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingNoteTxId(null);
                  setNoteDraft('');
                }}
                className="min-h-[40px] px-3 rounded-xl border border-slate-300 bg-white text-xs font-semibold cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Cards + Desktop Table */}
      {canBulkDeleteLedger && deletableFilteredTxIds.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="inline-flex items-center gap-2 font-bold text-royal-950 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={allDeletableTxSelected}
              onChange={() =>
                setSelectedTxIds(allDeletableTxSelected ? [] : deletableFilteredTxIds)
              }
              className="w-4 h-4 accent-royal-900 rounded cursor-pointer"
            />
            <span>
              {allDeletableTxSelected
                ? t(`Ondoa Alama Zote (${deletableFilteredTxIds.length})`, `Unmark All (${deletableFilteredTxIds.length})`)
                : t(`Mark Zote (${deletableFilteredTxIds.length})`, `Mark All (${deletableFilteredTxIds.length})`)}
            </span>
          </label>
          {selectedVisibleTxIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-amber-900 bg-amber-100 px-2 py-0.5 rounded-md tabular-nums">
                {t(`Zimechaguliwa: ${selectedVisibleTxIds.length}`, `Selected: ${selectedVisibleTxIds.length}`)}
              </span>
              <button
                type="button"
                onClick={() => setSelectedTxIds([])}
                className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-semibold cursor-pointer"
              >
                {t('Ondoa Alama', 'Clear')}
              </button>
              <button
                type="button"
                onClick={() => setConfirmBulkDeleteTx(true)}
                className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {t(
                    `Futa Zilizochaguliwa (${selectedVisibleTxIds.length})`,
                    `Delete Selected (${selectedVisibleTxIds.length})`
                  )}
                </span>
              </button>
            </div>
          )}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-600">
          {t('Hakuna miamala inayolingana na vichujio vya sasa.', 'No matching transactions found for the current filters.')}
        </div>
      ) : (
        <>
          <div className="lg:hidden space-y-2.5">
            {filtered.map((tx) => {
              const canMarkTx = canBulkDeleteLedger && tx.syncStatus === 'SYNCED';
              const isTxSelected = selectedVisibleTxIds.includes(tx.id);
              return (
              <div
                key={tx.id}
                className={`border rounded-2xl p-4 space-y-2 transition-colors ${
                  isTxSelected
                    ? 'bg-amber-50/70 border-amber-300'
                    : 'bg-white border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5">
                    {canMarkTx && (
                      <input
                        type="checkbox"
                        aria-label={`Mark ${tx.reference}`}
                        checked={isTxSelected}
                        onChange={() => toggleTxSelected(tx.id)}
                        className="mt-1 w-4 h-4 accent-royal-900 rounded cursor-pointer shrink-0"
                      />
                    )}
                    <div>
                      <div className="text-sm font-bold text-royal-950">
                      {PROVIDER_NAMES[tx.provider]}
                      {tx.destinationProvider
                        ? ` → ${PROVIDER_NAMES[tx.destinationProvider]}`
                        : ''}{' '}
                      · {getTxTypeLabel(tx.type, lang)}
                    </div>
                    <div className="text-xs font-mono text-slate-500 mt-0.5">
                      {t('Kumb', 'Ref')}: {tx.reference} ·{' '}
                      <span
                        className={
                          tx.status === 'CONFIRMED'
                            ? 'text-emerald-700 font-semibold'
                            : tx.status === 'PENDING'
                            ? 'text-amber-700 font-semibold'
                            : 'text-red-700 font-semibold'
                        }
                      >
                        {getStatusLabel(tx.status)}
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
                        {getSyncLabel(tx.syncStatus)}
                      </span>
                    </div>
                  </div>
                  </div>
                  <div className="text-right">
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
                        {t('Cash', 'Paid')}: {formatTzs(tx.payoutCashTzs, true)} ·{' '}
                        {t('Faida', 'Profit')}: +{formatTzs(tx.confirmedProfitTzs ?? tx.estimatedCommissionTzs)}
                      </div>
                    ) : (
                      <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {t('Kad', 'Est')}: {formatTzs(tx.estimatedCommissionTzs)}
                      </div>
                    )}
                  </div>
                </div>

                {tx.syncError && (
                  <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                    {t('Hitilafu ya Usawazishaji', 'Sync Error')}: {tx.syncError}
                  </div>
                )}

                {tx.notes && (
                  <div className="text-xs text-slate-600">{tx.notes}</div>
                )}

                <div className="pt-2 flex flex-wrap items-center gap-2">
                  {tx.syncStatus === 'SYNC_FAILED' && !isOffline && (
                    <button
                      type="button"
                      onClick={() => void handleRetrySync(tx.id)}
                      className="min-h-[36px] px-3 rounded-lg bg-amber-400 text-royal-950 text-xs font-semibold cursor-pointer"
                    >
                      {t('Jaribu Tena', 'Retry Sync')}
                    </button>
                  )}
                  {tx.status === 'PENDING' &&
                    tx.syncStatus === 'SYNCED' &&
                    isManagerOrOwner && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleStatusClick(tx.id, 'CONFIRMED')}
                          className="min-h-[36px] px-3 rounded-lg bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                        >
                          {t('Thibitisha', 'Confirm')}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleStatusClick(tx.id, 'FAILED')}
                          className="min-h-[36px] px-3 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-semibold cursor-pointer"
                        >
                          {t('Imeshindikana', 'Fail')}
                        </button>
                      </>
                    )}
                  {tx.status === 'CONFIRMED' &&
                    tx.type !== 'REVERSAL' &&
                    isManagerOrOwner && (
                      <button
                        type="button"
                        onClick={() => {
                          setReversingTxId(tx.id);
                          setReversalReason('');
                        }}
                        className="min-h-[36px] px-3 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-semibold cursor-pointer"
                      >
                        {t('Rejesha', 'Reverse')}
                      </button>
                    )}
                  {canEditNote(tx) && tx.syncStatus === 'SYNCED' && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingNoteTxId(tx.id);
                        setNoteDraft(tx.notes);
                      }}
                      className="min-h-[36px] px-3 rounded-lg border border-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                    >
                      {t('Hariri Maelezo', 'Edit Note')}
                    </button>
                  )}
                  {isOwner && onDeleteTransaction && tx.syncStatus === 'SYNCED' && !isOffline && (
                    <button
                      type="button"
                      onClick={() => setPendingDeleteTx(tx)}
                      className="min-h-[36px] px-3 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-red-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t('Futa', 'Delete')}</span>
                    </button>
                  )}
                </div>

                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span>
                    {tx.userName} · {branchNameMap[tx.branchId]}
                  </span>
                  <span>{formatDateTime(tx.createdAt)}</span>
                </div>
              </div>
              );
            })}
          </div>

          <div className="hidden lg:block bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    {canBulkDeleteLedger && (
                      <th className="py-3 px-3 w-10">
                        <input
                          type="checkbox"
                          aria-label={t('Mark miamala yote', 'Mark all transactions')}
                          checked={allDeletableTxSelected}
                          onChange={() =>
                            setSelectedTxIds(
                              allDeletableTxSelected ? [] : deletableFilteredTxIds
                            )
                          }
                          className="w-4 h-4 accent-royal-900 rounded cursor-pointer"
                        />
                      </th>
                    )}
                    <th className="py-3 px-4">{t('Muda', 'Time')}</th>
                    <th className="py-3 px-4">{t('Kumbukumbu', 'Reference')}</th>
                    <th className="py-3 px-4">{t('Tawi', 'Branch')}</th>
                    <th className="py-3 px-4">{t('Njia', 'Channel(s)')}</th>
                    <th className="py-3 px-4">{t('Aina', 'Type')}</th>
                    <th className="py-3 px-4">{t('Hali / Usawazishaji', 'Status / Sync')}</th>
                    <th className="py-3 px-4 text-right">{t('Kiasi (TZS)', 'Amount (TZS)')}</th>
                    <th className="py-3 px-4 text-right">{t('Kam. Kadiriwa', 'Est. Comm')}</th>
                    <th className="py-3 px-4 text-right">{t('Vitendo', 'Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filtered.map((tx) => {
                    const canMarkTx = canBulkDeleteLedger && tx.syncStatus === 'SYNCED';
                    const isTxSelected = selectedVisibleTxIds.includes(tx.id);
                    return (
                    <tr
                      key={tx.id}
                      className={isTxSelected ? 'bg-amber-50/70' : 'hover:bg-slate-50/70'}
                    >
                      {canBulkDeleteLedger && (
                        <td className="py-3 px-3">
                          {canMarkTx && (
                            <input
                              type="checkbox"
                              aria-label={`Mark ${tx.reference}`}
                              checked={isTxSelected}
                              onChange={() => toggleTxSelected(tx.id)}
                              className="w-4 h-4 accent-royal-900 rounded cursor-pointer"
                            />
                          )}
                        </td>
                      )}
                      <td className="py-3 px-4 text-xs text-slate-500 whitespace-nowrap font-mono tabular-nums">
                        {formatDateTime(tx.createdAt)}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-royal-950 whitespace-nowrap">
                        <div>{tx.reference}</div>
                        <div className="text-[10px] font-sans font-normal text-slate-500">
                          {t('Na', 'By')} {tx.userName}
                          {tx.editedBy ? ` · ${t('Har', 'Ed')}: ${tx.editedBy}` : ''}
                          {tx.reversedBy ? ` · ${t('Rej', 'Rev')}: ${tx.reversedBy}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {branchNameMap[tx.branchId]}
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold text-slate-900 whitespace-nowrap">
                        {PROVIDER_NAMES[tx.provider]}
                        {tx.destinationProvider
                          ? ` → ${PROVIDER_NAMES[tx.destinationProvider]}`
                          : ''}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {getTxTypeLabel(tx.type, lang)}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <div
                          className={
                            tx.status === 'CONFIRMED'
                              ? 'text-emerald-700 font-semibold'
                              : tx.status === 'PENDING'
                              ? 'text-amber-700 font-semibold'
                              : 'text-red-700 font-semibold'
                          }
                        >
                          {getStatusLabel(tx.status)}
                        </div>
                        <div
                          className={`text-[11px] ${
                            tx.syncStatus === 'SYNC_FAILED'
                              ? 'text-red-700 font-semibold'
                              : tx.syncStatus === 'PENDING_SYNC'
                              ? 'text-amber-700'
                              : 'text-slate-400'
                          }`}
                          title={tx.syncError || ''}
                        >
                          {getSyncLabel(tx.syncStatus)}
                        </div>
                      </td>
                      <td
                        className={`py-3 px-4 font-mono text-xs font-bold text-right tabular-nums whitespace-nowrap ${
                          tx.status === 'FAILED' || tx.status === 'REVERSED'
                            ? 'line-through text-slate-400'
                            : 'text-slate-900'
                        }`}
                      >
                        {formatTzs(tx.amountTzs)}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 text-right tabular-nums whitespace-nowrap">
                        {formatTzs(tx.estimatedCommissionTzs)}
                        {tx.confirmedProfitTzs !== null && (
                          <div className="text-[10px] text-emerald-700 font-semibold">
                            {t('Faida', 'Profit')}: {formatTzs(tx.confirmedProfitTzs)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {tx.syncStatus === 'SYNC_FAILED' && !isOffline && (
                            <button
                              type="button"
                              onClick={() => void handleRetrySync(tx.id)}
                              title={t('Jaribu kusawazisha tena', 'Retry synchronization')}
                              className="p-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 cursor-pointer"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {tx.status === 'PENDING' &&
                            tx.syncStatus === 'SYNCED' &&
                            isManagerOrOwner && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleStatusClick(tx.id, 'CONFIRMED')
                                  }
                                  title={t('Thibitisha muamala', 'Confirm transaction')}
                                  className="p-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 cursor-pointer"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleStatusClick(tx.id, 'FAILED')
                                  }
                                  title={t('Weka imeshindikana', 'Mark failed')}
                                  className="p-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          {canEditNote(tx) && tx.syncStatus === 'SYNCED' && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingNoteTxId(tx.id);
                                setNoteDraft(tx.notes);
                              }}
                              title={t('Hariri maelezo (hukaguliwa)', 'Edit note (audited)')}
                              className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {tx.status === 'CONFIRMED' &&
                            tx.type !== 'REVERSAL' &&
                            isManagerOrOwner && (
                              <button
                                type="button"
                                onClick={() => {
                                  setReversingTxId(tx.id);
                                  setReversalReason('');
                                }}
                                title={t('Rejesha muamala', 'Reverse transaction (immutable entry)')}
                                className="p-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            )}
                          {isOwner && onDeleteTransaction && tx.syncStatus === 'SYNCED' && !isOffline && (
                            <button
                              type="button"
                              onClick={() => setPendingDeleteTx(tx)}
                              title={t('Futa kabisa muamala (Owner pekee)', 'Delete transaction permanently (Owner only)')}
                              className="p-1.5 rounded-lg bg-white border border-slate-200 hover:bg-red-50 hover:border-red-200 text-slate-400 hover:text-red-700 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
      <ConfirmDeleteModal
        isOpen={Boolean(pendingDeleteTx) || confirmBulkDeleteTx}
        itemLabel={
          confirmBulkDeleteTx
            ? t(
                `Miamala ${selectedVisibleTxIds.length} iliyochaguliwa`,
                `${selectedVisibleTxIds.length} selected transaction(s)`
              )
            : pendingDeleteTx
            ? `${pendingDeleteTx.reference} (${formatTzs(pendingDeleteTx.amountTzs)})`
            : ''
        }
        isDeleting={deletingTx}
        onCancel={() => {
          setPendingDeleteTx(null);
          setConfirmBulkDeleteTx(false);
        }}
        onConfirm={() => {
          if (confirmBulkDeleteTx) {
            void handleConfirmBulkDeleteTx();
          } else {
            void handleConfirmDeleteTx();
          }
        }}
      />
    </div>
  );
};
