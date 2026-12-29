import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  KeyRound,
  Monitor,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { Business, BusinessBranch } from '../../businessTypes.ts';
import { useLanguage } from '../../i18n.tsx';
import type {
  PrintWatcherDevice,
  PrintWatcherJob,
  PrintWatcherJobStatus,
  PrintWatcherStateResponse,
} from '../../printWatcherTypes.ts';
import type { UserAccount } from '../../types.ts';
import { formatDateTime, formatTzs } from '../../utils/formatters.ts';
import { downloadWindowsPrintWatcherBundle } from '../../utils/printWatcherScript.ts';

interface PrintWatcherPanelProps {
  user: UserAccount;
  business: Business;
  branches: BusinessBranch[];
  authFetch?: (url: string, options?: RequestInit) => Promise<Response>;
}

function describeOnlineStatus(
  lastSeenAt: string | null,
  t: (sw: string, en: string) => string
): { isOnline: boolean; label: string } {
  if (!lastSeenAt) {
    return {
      isOnline: false,
      label: t('Haijaunganishwa bado', 'Not connected yet'),
    };
  }
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(lastSeenAt)) / 1000));
  if (diffSec <= 240) {
    return {
      isOnline: true,
      label:
        diffSec < 60
          ? t('Online sasa hivi', 'Online just now')
          : t(`Online · dak ${Math.floor(diffSec / 60)} zilizopita`, `Online · ${Math.floor(diffSec / 60)}m ago`),
    };
  }
  if (diffSec < 3600) {
    return {
      isOnline: false,
      label: t(`Kimya · dak ${Math.floor(diffSec / 60)}`, `Silent · ${Math.floor(diffSec / 60)}m`),
    };
  }
  return {
    isOnline: false,
    label: t(`Nje ya mtandao · saa ${Math.floor(diffSec / 3600)}`, `Offline · ${Math.floor(diffSec / 3600)}h`),
  };
}

export const PrintWatcherPanel: React.FC<PrintWatcherPanelProps> = ({
  user,
  business,
  branches,
  authFetch,
}) => {
  const { t } = useLanguage();
  const canManage =
    user.role === 'OWNER' ||
    (user.role === 'BUSINESS_MANAGER' && (!user.businessId || user.businessId === business.id));
  const isOwner = user.role === 'OWNER';

  const doFetch = useCallback(
    (url: string, opts?: RequestInit) => {
      if (authFetch) return authFetch(url, opts);
      return fetch(url, {
        ...opts,
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(opts?.headers || {}),
        },
      });
    },
    [authFetch]
  );

  const [state, setState] = useState<PrintWatcherStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ALL' | PrintWatcherJobStatus>('ALL');

  // Register PC Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [pcName, setPcName] = useState(`${business.name} PC #1`);
  const [pcBranchId, setPcBranchId] = useState<string>(branches[0]?.id || 'ALL');
  const [printerFilter, setPrinterFilter] = useState('Epson');
  const [bwPrice, setBwPrice] = useState('300');
  const [colorPrice, setColorPrice] = useState('500');

  // One-time revealed token & setup download modal
  const [revealedSetup, setRevealedSetup] = useState<{
    device: PrintWatcherDevice;
    plainToken: string;
  } | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const res = await doFetch(
        `/api/print-watcher/state?businessId=${encodeURIComponent(business.id)}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({
          type: 'err',
          text: data.error || t('Imeshindwa kupakia Print Watcher.', 'Failed to load Print Watcher.'),
        });
      } else {
        setState(data as PrintWatcherStateResponse);
      }
    } catch {
      setNotice({
        type: 'err',
        text: t('Hitilafu ya mtandao kupakia Print Watcher.', 'Network error loading Print Watcher.'),
      });
    } finally {
      setLoading(false);
    }
  }, [business.id, doFetch, t]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const handleRegisterDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pcName.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await doFetch('/api/print-watcher/devices', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          branchId: pcBranchId || 'ALL',
          name: pcName.trim(),
          printerFilter: printerFilter.trim(),
          pricePerBwPageTzs: Math.max(50, Number(bwPrice) || 300),
          pricePerColorPageTzs: Math.max(50, Number(colorPrice) || 500),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ type: 'err', text: data.error || t('Imeshindwa kusajili.', 'Registration failed.') });
      } else {
        setShowAddModal(false);
        setRevealedSetup({ device: data.device, plainToken: data.plainToken });
        setNotice({
          type: 'ok',
          text: t(
            `Kompyuta "${data.device.name}" imesajiliwa. Pakua mafaili ya PC hapa chini.`,
            `PC "${data.device.name}" registered. Download the Windows setup files below.`
          ),
        });
        await loadState();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRotateToken = async (device: PrintWatcherDevice) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await doFetch(`/api/print-watcher/devices/${device.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ rotateToken: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ type: 'err', text: data.error || t('Imeshindwa kubadili token.', 'Failed to rotate token.') });
      } else {
        setRevealedSetup({ device: data.device, plainToken: data.plainToken });
        await loadState();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleToggleDeviceActive = async (device: PrintWatcherDevice) => {
    setBusy(true);
    try {
      const res = await doFetch(`/api/print-watcher/devices/${device.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !device.active }),
      });
      if (res.ok) await loadState();
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDevice = async (device: PrintWatcherDevice) => {
    setBusy(true);
    try {
      const res = await doFetch(`/api/print-watcher/devices/${device.id}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setNotice({
          type: 'ok',
          text: t(`"${device.name}" imeondolewa.`, `"${device.name}" removed.`),
        });
        await loadState();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateJobStatus = async (job: PrintWatcherJob, status: PrintWatcherJobStatus) => {
    setBusy(true);
    try {
      const res = await doFetch(`/api/print-watcher/jobs/${job.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          notes:
            status === 'WAIVED'
              ? t('Karatasi mbovu / Test print', 'Spoiled / test print')
              : status === 'BILLED'
              ? t('Imethibitishwa na mmiliki', 'Verified billed by owner')
              : '',
        }),
      });
      if (res.ok) await loadState();
    } finally {
      setBusy(false);
    }
  };

  const handleBulkReconcileUnbilled = async () => {
    if (!state) return;
    const unbilledIds = state.jobs.filter((j) => j.status === 'UNBILLED').map((j) => j.id);
    if (unbilledIds.length === 0) return;
    setBusy(true);
    try {
      const res = await doFetch('/api/print-watcher/jobs/mark-reconciled', {
        method: 'POST',
        body: JSON.stringify({
          businessId: business.id,
          jobIds: unbilledIds,
          note: t('Imehakikiwa jioni na Owner', 'Evening owner reconciliation'),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setNotice({
          type: 'ok',
          text: t(
            `Kazi ${data.updatedCount || 0} za print zimethibitishwa.`,
            `Marked ${data.updatedCount || 0} print jobs as billed.`
          ),
        });
        await loadState();
      }
    } finally {
      setBusy(false);
    }
  };

  const filteredJobs = useMemo(() => {
    const all = state?.jobs || [];
    if (statusFilter === 'ALL') return all;
    return all.filter((j) => j.status === statusFilter);
  }, [state?.jobs, statusFilter]);

  const recon = state?.reconciliation;
  const serverOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <div className="space-y-5">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-royal-950 flex items-center gap-2">
            <Printer className="w-5 h-5 text-royal-900" />
            <span>{t('AVALON Print Watcher · Ufuatiliaji wa PC & Epson', 'AVALON Print Watcher · Windows PC & Epson Audit')}</span>
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            {t(
              'Kila kazi ya Print (TZS 300–500/ukurasa) kutoka Windows PC inarekodiwa moja kwa moja hapa na kulinganishwa na POS.',
              'Every Windows PC Print job (TZS 300–500/page) logs automatically here and reconciles against POS printing sales.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loading || busy}
            onClick={() => void loadState()}
            className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t('Sasisha', 'Refresh')}</span>
          </button>
          {canManage && (
            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="min-h-[38px] px-3.5 rounded-lg bg-[#071942] hover:bg-[#0d2763] text-amber-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{t('Sajili Kompyuta (PC)', 'Add Windows PC')}</span>
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div
          role={notice.type === 'err' ? 'alert' : 'status'}
          className={`rounded-xl px-4 py-2.5 text-xs font-medium border flex items-center justify-between gap-2 ${
            notice.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label={t('Funga taarifa', 'Dismiss')}
            className="p-1 rounded hover:bg-black/5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Daily Reconciliation 4-Card Strip */}
      {recon && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">{t('Kurasa za Print Leo (PC)', 'PC Pages Printed Today')}</div>
            <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
              {recon.totalPagesToday}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
              {recon.bwPagesToday} B&W · {recon.colorPagesToday} {t('Rangi', 'Color')} · {recon.totalJobsToday} {t('kazi', 'jobs')}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">{t('Pesa Tarajiwa Kutoka PC', 'Expected PC Print Revenue')}</div>
            <div className="mt-1.5 font-mono text-xl font-bold text-royal-950 tabular-nums">
              {formatTzs(recon.expectedPrintRevenueTodayTzs)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
              {recon.unbilledPagesToday} {t('kurasa bado hazijathibitishwa', 'pages unbilled')}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">{t('Print Iliyorekodiwa POS Leo', 'POS Print Sales Today')}</div>
            <div className="mt-1.5 font-mono text-xl font-bold text-emerald-700 tabular-nums">
              {formatTzs(recon.posPrintSalesTodayTzs)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
              {recon.posPrintUnitsToday} {t('kurasa/huduma kwenye risiti', 'units on POS receipts')}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">{t('Pengo (Hazijaingia POS)', 'Unrecorded Gap Today')}</div>
            <div
              className={`mt-1.5 font-mono text-xl font-bold tabular-nums ${
                recon.unrecordedGapTzs > 0 ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              {formatTzs(recon.unrecordedGapTzs)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 flex items-center gap-1">
              {recon.unrecordedGapTzs > 0 ? (
                <>
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                  <span>{t('Kuna kurasa hazijawekwa POS', 'Check unbilled print jobs')}</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>{t('Mahesabu ya print yako sawa', 'PC prints match POS')}</span>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Registered PC Agents List */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="text-xs font-bold text-royal-950 flex items-center gap-2">
            <Monitor className="w-4 h-4 text-royal-800" />
            <span>{t('Kompyuta Zilizounganishwa na Printer', 'Connected Stationery PCs')}</span>
          </div>
          <span className="text-[11px] text-slate-500 font-mono tabular-nums">
            {state?.devices.length || 0} PC
          </span>
        </div>

        {!state || state.devices.length === 0 ? (
          <div className="p-6 text-center space-y-2">
            <p className="text-xs text-slate-600">
              {t(
                'Bado hujasajili kompyuta ya stationery. Bofya "Sajili Kompyuta (PC)" kupata script ya kuweka kwenye Windows PC yenye Epson.',
                'No stationery PC registered yet. Click "Add Windows PC" to generate the Windows agent script for your Epson PC.'
              )}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {state.devices.map((dev) => {
              const online = describeOnlineStatus(dev.lastSeenAt, t);
              const brName =
                dev.branchId === 'ALL'
                  ? t('Matawi Yote', 'All Stores')
                  : branches.find((b) => b.id === dev.branchId)?.name || dev.branchId;
              return (
                <div
                  key={dev.id}
                  className="px-4 py-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900">{dev.name}</span>
                      <span className="text-slate-400">·</span>
                      <span className={online.isOnline ? 'font-semibold text-emerald-700' : 'text-slate-500'}>
                        {online.label}
                      </span>
                      {!dev.active && (
                        <>
                          <span className="text-slate-400">·</span>
                          <span className="font-semibold text-rose-700">{t('Imesitishwa', 'Paused')}</span>
                        </>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      {brName} · {t('Printer:', 'Filter:')} {dev.printerFilter || t('Zote halisi', 'All physical')} · B&W{' '}
                      {formatTzs(dev.pricePerBwPageTzs)} · {t('Rangi', 'Color')} {formatTzs(dev.pricePerColorPageTzs)} · Token {dev.tokenPrefix}…
                      {dev.lastHostname ? ` · ${dev.lastHostname}` : ''}
                    </div>
                  </div>

                  {canManage && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRotateToken(dev)}
                        className="min-h-[34px] px-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-royal-950 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>{t('Pakua Script / Token Mpya', 'New Token & Script')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleDeviceActive(dev)}
                        className="min-h-[34px] px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer whitespace-nowrap"
                      >
                        {dev.active ? t('Simamisha', 'Pause') : t('Washa', 'Activate')}
                      </button>
                      {isOwner && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteDevice(dev)}
                          aria-label={t('Futa kompyuta', 'Delete PC')}
                          className="min-h-[34px] px-2.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Print Jobs Ledger */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 text-xs">
            {(
              [
                { id: 'ALL', label: t('Zote', 'All') },
                { id: 'UNBILLED', label: t('Hazijaingia POS', 'Unbilled') },
                { id: 'BILLED', label: t('Zimethibitishwa', 'Billed') },
                { id: 'WAIVED', label: t('Zimefutwa / Test', 'Waived') },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                  statusFilter === tab.id
                    ? 'bg-white text-royal-950 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {canManage && (recon?.unbilledPagesToday || 0) > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleBulkReconcileUnbilled()}
              className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{t('Thibitisha Zote Zinazolingana', 'Mark All Reconciled')}</span>
            </button>
          )}
        </div>

        {filteredJobs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            {t(
              'Hakuna kazi za print katika kichujio hiki bado. Ukishaweka script kwenye Windows PC, kila Print itaonekana hapa papo hapo.',
              'No print jobs logged in this filter yet. Once the Windows script runs on the shop PC, every print job appears here automatically.'
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-4">{t('Muda', 'Time')}</th>
                  <th className="py-2.5 px-3">{t('Faili & Printer', 'Document & Printer')}</th>
                  <th className="py-2.5 px-3">{t('PC / Mtumiaji', 'PC User')}</th>
                  <th className="py-2.5 px-3 text-right">{t('Kurasa', 'Pages')}</th>
                  <th className="py-2.5 px-3">{t('Aina', 'Type')}</th>
                  <th className="py-2.5 px-3 text-right">{t('Thamani', 'Expected')}</th>
                  <th className="py-2.5 px-3">{t('Hali', 'Status')}</th>
                  {canManage && <th className="py-2.5 px-4 text-right">{t('Hatua', 'Action')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredJobs.map((job) => (
                  <tr key={job.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap tabular-nums">
                      {formatDateTime(job.printedAt)}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-slate-900 truncate max-w-[220px]">
                        {job.documentName}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {job.printerName}
                        {job.notes ? ` · ${job.notes}` : ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">
                      <div>{job.pcUser}</div>
                      <div className="text-[11px] text-slate-400">{job.deviceName}</div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                      {job.totalPages}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap text-slate-700">
                      {job.isColor ? t('Rangi', 'Color') : t('Nyeusi (B&W)', 'B&W')} · {formatTzs(job.unitPriceTzs)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-royal-950 tabular-nums">
                      {formatTzs(job.expectedRevenueTzs)}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap font-semibold">
                      {job.status === 'BILLED' ? (
                        <span className="text-emerald-700">{t('Imethibitishwa', 'Billed')}</span>
                      ) : job.status === 'WAIVED' ? (
                        <span className="text-slate-500">{t('Imefutwa / Test', 'Waived')}</span>
                      ) : (
                        <span className="text-amber-700">{t('Bado POS', 'Unbilled')}</span>
                      )}
                    </td>
                    {canManage && (
                      <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-2">
                        {job.status !== 'BILLED' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleUpdateJobStatus(job, 'BILLED')}
                            className="text-emerald-700 font-semibold hover:underline cursor-pointer"
                          >
                            {t('Thibitisha', 'Bill')}
                          </button>
                        )}
                        {job.status !== 'WAIVED' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleUpdateJobStatus(job, 'WAIVED')}
                            className="text-slate-500 font-semibold hover:underline cursor-pointer"
                          >
                            {t('Haribika/Test', 'Waive')}
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Register PC Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-royal-950">
                {t('Sajili Kompyuta ya Stationery (Print Watcher)', 'Register Stationery PC (Print Watcher)')}
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleRegisterDevice} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {t('Jina la Kompyuta / Meza', 'PC / Desk Name')}
                </label>
                <input
                  type="text"
                  required
                  value={pcName}
                  onChange={(e) => setPcName(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300"
                />
              </div>

              {branches.length > 0 && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {t('Tawi / Duka', 'Store / Branch')}
                  </label>
                  <select
                    value={pcBranchId}
                    onChange={(e) => setPcBranchId(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="ALL">{t('Maduka Yote', 'All Stores')}</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {t('Chuja Majina ya Printer (tenganisha kwa mkato)', 'Printer Name Filter (comma-separated, optional)')}
                </label>
                <input
                  type="text"
                  placeholder="Epson, L3250"
                  value={printerFilter}
                  onChange={(e) => setPrinterFilter(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {t('Bei Print Nyeusi / ukurasa (TZS)', 'B&W Price / page (TZS)')}
                  </label>
                  <input
                    type="number"
                    min={50}
                    required
                    value={bwPrice}
                    onChange={(e) => setBwPrice(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {t('Bei Print Rangi / ukurasa (TZS)', 'Color Price / page (TZS)')}
                  </label>
                  <input
                    type="number"
                    min={50}
                    required
                    value={colorPrice}
                    onChange={(e) => setColorPrice(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="min-h-[38px] px-4 rounded-lg border border-slate-200 text-slate-700 font-semibold cursor-pointer"
                >
                  {t('Ghairi', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[38px] px-4 rounded-lg bg-[#071942] text-amber-300 font-bold cursor-pointer disabled:opacity-50"
                >
                  {busy ? t('Inasajili...', 'Saving...') : t('Sajili & Tengeneza Script', 'Register & Generate Script')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* One-Time Token & Windows Setup Download Modal */}
      {revealedSetup && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-royal-950">
                {t('Weka Agent Kwenye Windows PC ya Duka', 'Install Agent on Stationery Windows PC')}
              </h3>
              <button
                type="button"
                onClick={() => setRevealedSetup(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-950 space-y-1">
              <div className="font-bold">
                {t('Ufunguo wa Usalama (unaonekana mara moja tu):', 'Agent Secret Token (shown once only):')}
              </div>
              <div className="flex items-center justify-between gap-2 bg-white border border-amber-200 rounded-lg px-2.5 py-2">
                <code className="font-mono text-[11px] break-all text-slate-900">
                  {revealedSetup.plainToken}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(revealedSetup.plainToken);
                    setCopiedToken(true);
                    window.setTimeout(() => setCopiedToken(false), 2000);
                  }}
                  className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Copy className="w-3 h-3" />
                  <span>{copiedToken ? t('Imenakiliwa', 'Copied') : t('Nakili', 'Copy')}</span>
                </button>
              </div>
            </div>

            <ol className="list-decimal list-inside space-y-1.5 text-xs text-slate-700 leading-relaxed">
              <li>
                {t(
                  'Bofya kitufe hapa chini kupakua mafaili mawili (avalon-print-watcher.ps1 na START_AVALON_PRINT_WATCHER.bat).',
                  'Click below to download both files (avalon-print-watcher.ps1 and START_AVALON_PRINT_WATCHER.bat).'
                )}
              </li>
              <li>
                {t(
                  'Yahamishe mafaili yote mawili kwenye folder moja kwenye kompyuta ya duka (mfano C:\\AvalonPrintWatcher).',
                  'Move both files into one folder on the stationery PC (e.g. C:\\AvalonPrintWatcher).'
                )}
              </li>
              <li>
                {t(
                  'Bofya mara mbili START_AVALON_PRINT_WATCHER.bat (au weka shortcut yake ndani ya shell:startup ili iwake yenyewe kila PC inapowashwa).',
                  'Double-click START_AVALON_PRINT_WATCHER.bat (and place a shortcut in shell:startup so it auto-starts with Windows).'
                )}
              </li>
            </ol>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRevealedSetup(null)}
                className="min-h-[40px] px-4 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                {t('Funga', 'Close')}
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadWindowsPrintWatcherBundle({
                    serverBaseUrl: serverOrigin,
                    agentToken: revealedSetup.plainToken,
                    deviceName: revealedSetup.device.name,
                    printerFilter: revealedSetup.device.printerFilter,
                  })
                }
                className="min-h-[40px] px-4 rounded-lg bg-[#071942] hover:bg-[#0e2a66] text-amber-300 text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>{t('Pakua Script za Windows PC (.ps1 + .bat)', 'Download Windows PC Bundle')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
