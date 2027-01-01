import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Edit3,
  Landmark,
  Layers,
  Mail,
  MessageCircle,
  Printer,
  ShieldCheck,
  Smartphone,
  Store,
  Users,
} from 'lucide-react';
import type { BusinessAppState, BusinessRoute } from '../../businessTypes.ts';
import type {
  CompliancePermitRecord,
  OwnerContractsStateResponse,
} from '../../contractTypes.ts';
import type { LaunchReadinessReport } from '../../launchReadinessTypes.ts';
import type {
  PrintWatcherBusinessSummary,
  PrintWatcherOverviewResponse,
} from '../../printWatcherTypes.ts';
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
  getMonthToDateBounds,
  getSaleRefundedTotal,
  isPostedPosSale,
} from '../../utils/posStorage.ts';
import { saveUiSubState } from '../../utils/storage.ts';

const MONTHLY_TARGET_STORAGE_KEY = 'avalon_owner_monthly_target_tzs';
const DEFAULT_MONTHLY_TARGET_TZS = 350_000;

function loadMonthlyTargetTzs(): number {
  try {
    const raw = window.localStorage.getItem(MONTHLY_TARGET_STORAGE_KEY);
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 10_000) return Math.round(parsed);
  } catch {
    // Ignore storage issues
  }
  return DEFAULT_MONTHLY_TARGET_TZS;
}

function formatTimeShort(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-GB', {
    timeZone: 'Africa/Dar_es_Salaam',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

interface OwnerConsolidatedViewProps {
  user: UserAccount;
  moneyState: AvalonAppState;
  businessState: BusinessAppState;
  onSwitchToMoney: (route?: AppRoute) => void;
  onSwitchToBusiness: (businessId: string, route?: BusinessRoute) => void;
  onSetModule: (mod: AppModule) => void;
  demoModeAllowed?: boolean;
  onSendDirectMessage?: (payload: DirectMessagePayload) => Promise<DirectMessageResult>;
  authFetch?: (url: string, options?: RequestInit) => Promise<Response>;
  onOpenLaunchChecklist?: () => void;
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
  authFetch,
  onOpenLaunchChecklist,
}) => {
  const { t, lang } = useLanguage();
  const [datePreset, setDatePreset] = useState<'TODAY' | '7D' | '30D' | 'ALL'>('TODAY');
  const [digestSending, setDigestSending] = useState<string | null>(null);
  const [digestNotice, setDigestNotice] = useState<{
    type: 'ok' | 'err';
    msg: string;
  } | null>(null);
  const [monthlyTargetTzs, setMonthlyTargetTzs] = useState<number>(loadMonthlyTargetTzs);
  const [editingTarget, setEditingTarget] = useState(false);
  const [targetInput, setTargetInput] = useState<string>(() => String(loadMonthlyTargetTzs()));
  const [printWatcherOverview, setPrintWatcherOverview] =
    useState<PrintWatcherOverviewResponse | null>(null);
  const [launchReadiness, setLaunchReadiness] = useState<LaunchReadinessReport | null>(null);
  const [hideLaunchStrip, setHideLaunchStrip] = useState(false);
  const [activeMonthlyPayrollTzs, setActiveMonthlyPayrollTzs] = useState(0);
  const [activeContractsCount, setActiveContractsCount] = useState(0);
  const [compliancePermits, setCompliancePermits] = useState<CompliancePermitRecord[]>([]);

  useEffect(() => {
    let active = true;
    const loadPwOverview = async () => {
      try {
        const fetcher = authFetch || ((u: string, opts?: RequestInit) => fetch(u, { ...opts, credentials: 'include' }));
        const res = await fetcher('/api/print-watcher/overview-summary');
        if (!res.ok) return;
        const data = (await res.json()) as PrintWatcherOverviewResponse;
        if (active && data && Array.isArray(data.summaries)) {
          setPrintWatcherOverview(data);
        }
      } catch {
        // Ignore transient network errors for background summary widget
      }
    };
    void loadPwOverview();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadPwOverview();
      }
    }, 90_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [authFetch, businessState.lastPosSyncAt, businessState.sales.length]);

  useEffect(() => {
    if (user.role !== 'OWNER') return;
    let active = true;
    const loadReadiness = async () => {
      try {
        const fetcher =
          authFetch || ((u: string, opts?: RequestInit) => fetch(u, { ...opts, credentials: 'include' }));
        const res = await fetcher('/api/admin/launch-readiness');
        if (!res.ok) return;
        const data = (await res.json()) as LaunchReadinessReport;
        if (active && data && Array.isArray(data.checks)) {
          setLaunchReadiness(data);
        }
      } catch {
        // Ignore transient offline error
      }
    };
    void loadReadiness();
    return () => {
      active = false;
    };
  }, [
    authFetch,
    user.role,
    demoModeAllowed,
    businessState.businesses.length,
    moneyState.branches.length,
  ]);

  useEffect(() => {
    if (user.role !== 'OWNER') return;
    let active = true;
    const loadOwnerContractsAndPermits = async () => {
      try {
        const fetcher =
          authFetch ||
          ((u: string, opts?: RequestInit) => fetch(u, { ...opts, credentials: 'include' }));
        const res = await fetcher('/api/owner/contracts/state');
        if (!res.ok) return;
        const data = (await res.json()) as OwnerContractsStateResponse;
        if (!active || !data) return;
        const activeContracts = (data.contracts || []).filter((c) => c.status === 'ACTIVE');
        const payrollSum = activeContracts.reduce(
          (sum, c) => sum + Number(c.monthlySalaryTzs || 0),
          0
        );
        setActiveContractsCount(activeContracts.length);
        setActiveMonthlyPayrollTzs(payrollSum);
        setCompliancePermits(data.permits || []);
      } catch {
        // Ignore transient offline error
      }
    };
    void loadOwnerContractsAndPermits();
    return () => {
      active = false;
    };
  }, [authFetch, user.role]);

  const printWatcherByBizId = useMemo(() => {
    const map = new Map<string, PrintWatcherBusinessSummary>();
    for (const row of printWatcherOverview?.summaries || []) {
      map.set(row.businessId, row);
    }
    return map;
  }, [printWatcherOverview]);

  const todayBounds = useMemo(() => getDateRangeBounds('TODAY'), []);
  const monthBounds = useMemo(() => getMonthToDateBounds(), []);
  const bounds = useMemo(() => getDateRangeBounds(datePreset), [datePreset]);

  const todayOverview = useMemo(
    () => computeConsolidatedOverview(moneyState, businessState, todayBounds),
    [moneyState, businessState, todayBounds]
  );

  const monthOverview = useMemo(
    () => computeConsolidatedOverview(moneyState, businessState, monthBounds),
    [moneyState, businessState, monthBounds]
  );

  const overview = useMemo(
    () => computeConsolidatedOverview(moneyState, businessState, bounds),
    [moneyState, businessState, bounds]
  );

  // Today combined headline figures (always computed for Today regardless of period filter below)
  const todayPosNetProfitTzs = todayOverview.totals.posNetProfitTzs;
  const todayMoneyConfirmedTzs = todayOverview.moneyServices.confirmedCommissionTzs;
  const todayMoneyPendingTzs = todayOverview.moneyServices.unconfirmedEstimatedCommissionTzs;
  const todayCombinedNetProfitTzs = todayPosNetProfitTzs + todayMoneyConfirmedTzs;
  const todayCombinedRevenueTzs =
    todayOverview.totals.posNetSalesTzs + todayOverview.moneyServices.totalVolumeTzs;

  // Month-to-date combined net profit vs salary target
  const monthCombinedNetProfitTzs =
    monthOverview.totals.posNetProfitTzs + monthOverview.moneyServices.confirmedCommissionTzs;
  const monthTargetProgressPct =
    monthlyTargetTzs > 0
      ? Math.max(0, Math.min(100, Math.round((monthCombinedNetProfitTzs / monthlyTargetTzs) * 100)))
      : 0;
  const monthTargetDeltaTzs = monthCombinedNetProfitTzs - monthlyTargetTzs;
  const monthNetAfterPayrollTzs = monthCombinedNetProfitTzs - activeMonthlyPayrollTzs;

  const urgentComplianceAlerts = useMemo(() => {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    return compliancePermits
      .map((p) => {
        const expMs = Date.parse(`${p.expiryDate}T23:59:59`);
        const daysRemaining = Number.isFinite(expMs)
          ? Math.ceil((expMs - todayStart.getTime()) / 86_400_000)
          : 0;
        const status: 'EXPIRED' | 'EXPIRING_SOON' | 'ACTIVE' =
          daysRemaining <= 0
            ? 'EXPIRED'
            : daysRemaining <= Math.max(1, p.alertDaysBefore || 30)
            ? 'EXPIRING_SOON'
            : 'ACTIVE';
        return { permit: p, daysRemaining, status };
      })
      .filter((x) => x.status !== 'ACTIVE')
      .sort((a, b) => a.daysRemaining - b.daysRemaining);
  }, [compliancePermits]);

  // Per-unit evening closing status for Today (Every Business + Every Cash Point Branch)
  const eveningUnitRows = useMemo(() => {
    const shopRows = todayOverview.businesses.map(({ business, metrics, branchCount }) => {
      const todaySales = businessState.sales
        .filter((s) => {
          if (s.businessId !== business.id || !isPostedPosSale(s)) return false;
          const ts = Date.parse(s.completedAt || s.createdAt);
          return ts >= todayBounds.startMs && ts <= todayBounds.endMs;
        })
        .sort(
          (a, b) =>
            Date.parse(b.completedAt || b.createdAt) - Date.parse(a.completedAt || a.createdAt)
        );
      const latestSale = todaySales[0];
      const todayExpenses = businessState.expenses
        .filter((e) => {
          if (e.businessId !== business.id) return false;
          const ts = Date.parse(e.createdAt);
          return ts >= todayBounds.startMs && ts <= todayBounds.endMs;
        })
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      const latestExpense = todayExpenses[0];

      const latestIso =
        latestSale && latestExpense
          ? Date.parse(latestSale.completedAt || latestSale.createdAt) >=
            Date.parse(latestExpense.createdAt)
            ? latestSale.completedAt || latestSale.createdAt
            : latestExpense.createdAt
          : latestSale?.completedAt || latestSale?.createdAt || latestExpense?.createdAt || null;

      const latestStaff =
        latestSale?.cashierName || latestExpense?.recordedByName || '—';

      const openShiftsCount = businessState.shifts.filter(
        (sh) => sh.businessId === business.id && sh.status === 'OPEN'
      ).length;
      const closedTodayCount = businessState.shifts.filter((sh) => {
        if (sh.businessId !== business.id || sh.status !== 'CLOSED' || !sh.closedAt) return false;
        const ts = Date.parse(sh.closedAt);
        return ts >= todayBounds.startMs && ts <= todayBounds.endMs;
      }).length;

      const hasRecordsToday = metrics.receiptCount > 0 || todayExpenses.length > 0;

      return {
        key: `biz-${business.id}`,
        kind: 'BUSINESS' as const,
        businessId: business.id,
        name: business.name,
        subLabel: `${business.code} · ${branchCount} ${t(
          branchCount === 1 ? 'duka' : 'maduka',
          branchCount === 1 ? 'store' : 'stores'
        )}`,
        lastActivityTime: formatTimeShort(latestIso),
        lastStaffName: latestStaff,
        activityCount: metrics.receiptCount,
        activityUnit: t('risiti', 'receipts'),
        turnoverTzs: metrics.netSalesTzs,
        expensesTzs: metrics.expensesTotalTzs,
        netProfitTzs: metrics.estimatedNetProfitTzs,
        pendingEstTzs: 0,
        hasRecordsToday,
        shiftSummary:
          closedTodayCount > 0
            ? t(`Zamu ${closedTodayCount} imefungwa`, `${closedTodayCount} shift closed`)
            : openShiftsCount > 0
            ? t(`Zamu ${openShiftsCount} ipo wazi`, `${openShiftsCount} shift open`)
            : t('Hakuna zamu leo', 'No shift today'),
      };
    });

    const cashPointRows = moneyState.branches.map((br) => {
      const brTxsToday = moneyState.transactions
        .filter((tx) => {
          if (tx.branchId !== br.id || tx.status !== 'CONFIRMED' || tx.type === 'REVERSAL') {
            return false;
          }
          const ts = Date.parse(tx.createdAt);
          return ts >= todayBounds.startMs && ts <= todayBounds.endMs;
        })
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

      const volumeTzs = brTxsToday.reduce((sum, tx) => sum + tx.amountTzs, 0);
      const confirmedProfitTzs = brTxsToday.reduce(
        (sum, tx) => sum + (tx.confirmedProfitTzs ?? 0),
        0
      );
      const pendingEstTzs = brTxsToday.reduce(
        (sum, tx) => sum + (tx.confirmedProfitTzs === null ? tx.estimatedCommissionTzs : 0),
        0
      );
      const latestTx = brTxsToday[0];

      return {
        key: `cp-${br.id}`,
        kind: 'CASH_POINT' as const,
        businessId: br.id,
        name: `${br.name} (Cash Point)`,
        subLabel: `${br.code} · ${br.region}`,
        lastActivityTime: formatTimeShort(latestTx?.createdAt || null),
        lastStaffName: latestTx?.userName || '—',
        activityCount: brTxsToday.length,
        activityUnit: t('miamala', 'tx'),
        turnoverTzs: volumeTzs,
        expensesTzs: 0,
        netProfitTzs: confirmedProfitTzs,
        pendingEstTzs,
        hasRecordsToday: brTxsToday.length > 0,
        shiftSummary:
          pendingEstTzs > 0
            ? t(
                `Est. +${formatTzs(pendingEstTzs)} inasubiri`,
                `Est. +${formatTzs(pendingEstTzs)} pending`
              )
            : t('Cash Point / Wakala', 'Agency Float'),
      };
    });

    return [...shopRows, ...cashPointRows];
  }, [todayOverview.businesses, businessState, moneyState.branches, moneyState.transactions, todayBounds, t]);

  const recordedUnitsCount = eveningUnitRows.filter((r) => r.hasRecordsToday).length;

  // Employee performance across all businesses for selected period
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

  const todayFormatted = useMemo(
    () =>
      new Date().toLocaleDateString(lang === 'sw' ? 'sw-TZ' : 'en-US', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }),
    [lang]
  );

  const reportPhone = (user.phone || '').trim() || '0613601119';
  const reportEmail = (user.email || '').trim();
  const pwBusinesses = printWatcherOverview?.summaries || [];
  const expiryAffectedBusinesses = useMemo(
    () =>
      todayOverview.businesses.filter(
        ({ metrics }) => metrics.expiredCount > 0 || metrics.expiringSoonCount > 0
      ),
    [todayOverview.businesses]
  );

  const consolidatedDigestText = [
    `AVALON INVESTMENT · RIPOTI YA JIONI (${todayFormatted})`,
    `FAIDA HALISI LEO (MADUKA + CASH POINTS): ${formatTzs(todayCombinedNetProfitTzs)}`,
    `- Faida Halisi ya Maduka (POS): ${formatTzs(todayPosNetProfitTzs)} (Mauzo: ${formatTzs(todayOverview.totals.posNetSalesTzs)}, Matumizi: ${formatTzs(todayOverview.totals.posExpensesTzs)}${todayOverview.totals.posStaffCommissionsTzs > 0 ? `, Mgao Wasusi: ${formatTzs(todayOverview.totals.posStaffCommissionsTzs)}` : ''})`,
    `- Kamisheni Cash Points (Confirmed): ${formatTzs(todayMoneyConfirmedTzs)}${todayMoneyPendingTzs > 0 ? ` | Est. Pending: ${formatTzs(todayMoneyPendingTzs)}` : ''}`,
    `Mwezi Huu Hadi Leo: ${formatTzs(monthCombinedNetProfitTzs)} / Lengo ${formatTzs(monthlyTargetTzs)} (${monthTargetProgressPct}%)`,
    `-- REKODI ZA KILA DUKA / TAWI LEO --`,
    ...eveningUnitRows.map(
      (r) =>
        `• ${r.name}: Mauzo ${formatTzs(r.turnoverTzs)} | Faida ${formatTzs(r.netProfitTzs)} (${r.hasRecordsToday ? `${r.activityCount} ${r.activityUnit}` : 'Hakuna rekodi'})`
    ),
    ...(pwBusinesses.length > 0
      ? [
          `-- PRINT WATCHER (STATIONERY PC) --`,
          ...pwBusinesses.map(
            (pw) =>
              `• ${pw.businessName}: PC ${pw.onlineDevices}/${pw.activeDevices} Online | Kurasa leo: ${pw.totalPagesToday} | Mauzo POS: ${formatTzs(pw.posPrintSalesTodayTzs)} | Pengo: ${formatTzs(pw.unrecordedGapTzs)}`
          ),
        ]
      : []),
    ...(todayOverview.totals.totalExpiredCount + todayOverview.totals.totalExpiringSoonCount > 0
      ? [
          `-- TAHADHARI YA EXPIRE (DLDM / BIDHAA) --`,
          `Zimekwisha Muda: ${todayOverview.totals.totalExpiredCount} | Zinakaribia Ku-Expire: ${todayOverview.totals.totalExpiringSoonCount}`,
        ]
      : []),
    `-- MALI & FLOAT SASA --`,
    `Cash Vault Wakala: ${formatTzs(overview.moneyServices.totalCashTzs)} | Float Simu+Benki: ${formatTzs(overview.moneyServices.totalMobileFloatTzs + overview.moneyServices.totalBankBalanceTzs)}`,
    `Droo za POS Wazi: ${formatTzs(overview.totals.posOpenCashTzs)}`,
  ].join('\n');

  const handleSaveTarget = () => {
    const parsed = Number(targetInput.replace(/[^\d]/g, ''));
    if (Number.isFinite(parsed) && parsed >= 10_000) {
      const rounded = Math.round(parsed);
      setMonthlyTargetTzs(rounded);
      setTargetInput(String(rounded));
      try {
        window.localStorage.setItem(MONTHLY_TARGET_STORAGE_KEY, String(rounded));
      } catch {
        // Ignore storage error
      }
    }
    setEditingTarget(false);
  };

  return (
    <div className="space-y-6">
      {/* Executive Header + Period Filter + Evening Dispatch */}
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-slate-500">
            {t('AVALON INVESTMENT', 'AVALON INVESTMENT')}
            <span aria-hidden="true"> · </span>
            <span>{todayFormatted}</span>
            {demoModeAllowed && (
              <>
                <span aria-hidden="true"> · </span>
                <span className="text-amber-700 font-semibold">{t('Majaribio', 'Demo')}</span>
              </>
            )}
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-royal-950 mt-1 tracking-tight">
            {t(
              'Muhtasari Mkuu & Faida ya Kila Siku',
              'Executive Overview & Daily Profit'
            )}
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl leading-relaxed">
            {t(
              'Muhtasari wa moja kwa moja wa faida halisi ya siku kutoka kwenye rekodi zote za maduka na Cash Points.',
              'Automatic daily net profit summary rolled up from every store receipt, expense, and Cash Point record.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
            {(['TODAY', '7D', '30D', 'ALL'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setDatePreset(p)}
                className={`min-h-[38px] px-3.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  datePreset === p
                    ? 'bg-[#071942] text-amber-300'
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
              {
                ch: 'WHATSAPP' as const,
                label: t('Ripoti ya Jioni WhatsApp', 'Evening WhatsApp'),
                Icon: MessageCircle,
                cls: 'bg-emerald-600 hover:bg-emerald-700 text-white',
              },
              {
                ch: 'SMS' as const,
                label: 'SMS',
                Icon: Smartphone,
                cls: 'border border-slate-200 bg-white hover:bg-slate-50 text-royal-950',
              },
              {
                ch: 'EMAIL' as const,
                label: t('Barua pepe', 'Email'),
                Icon: Mail,
                cls: 'border border-slate-200 bg-white hover:bg-slate-50 text-royal-950',
              },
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
                    subject: `AVALON Ripoti ya Jioni (${todayFormatted})`,
                    body: consolidatedDigestText,
                    messageKind: 'REPORT',
                  });
                  setDigestSending(null);
                  setDigestNotice({ type: res.ok ? 'ok' : 'err', msg: res.notice });
                }}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 transition-colors ${btn.cls}`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{digestSending === btn.ch ? t('Inatuma...', 'Sending...') : btn.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {digestNotice && (
        <div
          role={digestNotice.type === 'err' ? 'alert' : 'status'}
          className={`rounded-xl px-4 py-2.5 text-xs font-medium border ${
            digestNotice.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {digestNotice.msg}
        </div>
      )}

      {/* FOCAL ANCHOR: Today's Total Combined Daily Net Profit + Monthly Target */}
      <section className="rounded-2xl bg-[#071942] border border-amber-400/30 text-white p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-amber-300">
              {t('Faida Halisi ya Siku ya Leo · Maduka Yote & Cash Points', 'Today’s Combined Net Profit · All Shops & Cash Points')}
            </div>
            <div className="mt-1.5 flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <div className="font-mono text-3xl sm:text-4xl font-extrabold text-white tabular-nums tracking-tight">
                {formatTzs(todayCombinedNetProfitTzs)}
              </div>
              <div className="text-xs text-blue-200 tabular-nums">
                {recordedUnitsCount}/{eveningUnitRows.length}{' '}
                {t('sehemu zimerekodi leo', 'units recorded today')}
                {todayMoneyPendingTzs > 0 && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span className="text-amber-300">
                      +{formatTzs(todayMoneyPendingTzs)} {t('kamisheni zinasubiri uthibitisho', 'est. pending commission')}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onSwitchToMoney('DASHBOARD')}
              className="min-h-[40px] px-3.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              {t('Huduma za Fedha', 'Money Services')}
            </button>
            {businessState.businesses[0] && (
              <button
                type="button"
                onClick={() => onSwitchToBusiness(businessState.businesses[0].id, 'POS')}
                className="min-h-[40px] px-3.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-xs font-bold text-[#071942] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                {t('Biashara POS', 'Business POS')}
              </button>
            )}
            <button
              type="button"
              onClick={() => onSetModule('HOTSPOT_WIFI')}
              className="min-h-[40px] px-3.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              Wi-Fi Hotspot
            </button>
            <button
              type="button"
              onClick={() => onSetModule('MESSAGING_CENTER')}
              className="min-h-[40px] px-3.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              {t('Ujumbe & Outbox', 'Messaging & Outbox')}
            </button>
            {user.role === 'OWNER' && (
              <button
                type="button"
                onClick={() => onSetModule('EMPLOYMENT_CONTRACTS')}
                className="min-h-[40px] px-3.5 rounded-xl bg-white/10 hover:bg-white/20 border border-amber-400/45 text-xs font-bold text-amber-200 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                {t('Mikataba ya Ajira', 'Staff Contracts')}
              </button>
            )}
          </div>
        </div>

        {/* 4-Column Clean Hairline Grid inside Hero */}
        <div className="pt-4 border-t border-white/15 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
          <div>
            <div className="text-xs text-blue-200">
              {t('Faida Halisi ya Maduka Leo', 'Today POS Net Profit')}
            </div>
            <div
              className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                todayPosNetProfitTzs >= 0 ? 'text-emerald-300' : 'text-rose-300'
              }`}
            >
              {formatTzs(todayPosNetProfitTzs)}
            </div>
            <div className="mt-0.5 text-[11px] text-blue-300 tabular-nums">
              {t('Ghafi', 'Gross')} {formatTzs(todayOverview.totals.posGrossProfitTzs, true)} − {t('Matumizi', 'Exp')} {formatTzs(todayOverview.totals.posExpensesTzs, true)}
              {todayOverview.totals.posStaffCommissionsTzs > 0
                ? ` − ${t('Wasusi', 'Comm')} ${formatTzs(todayOverview.totals.posStaffCommissionsTzs, true)}`
                : ''}
            </div>
          </div>

          <div>
            <div className="text-xs text-blue-200">
              {t('Kamisheni za Cash Points Leo', 'Today Cash Point Profit')}
            </div>
            <div className="mt-1 font-mono text-xl font-bold text-amber-300 tabular-nums">
              {formatTzs(todayMoneyConfirmedTzs)}
            </div>
            <div className="mt-0.5 text-[11px] text-blue-300 tabular-nums">
              {todayOverview.moneyServices.confirmedTxCount} {t('miamala leo', 'tx today')}
              {todayMoneyPendingTzs > 0 ? ` · +${formatTzs(todayMoneyPendingTzs, true)} est.` : ''}
            </div>
          </div>

          <div>
            <div className="text-xs text-blue-200">
              {t('Mauzo & Mzunguko wa Leo', 'Today Sales & Float Volume')}
            </div>
            <div className="mt-1 font-mono text-xl font-bold text-white tabular-nums">
              {formatTzs(todayCombinedRevenueTzs, true)}
            </div>
            <div className="mt-0.5 text-[11px] text-blue-300 tabular-nums">
              POS {formatTzs(todayOverview.totals.posNetSalesTzs, true)} · Wakala {formatTzs(todayOverview.moneyServices.totalVolumeTzs, true)}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 text-xs text-blue-200">
              <span>{t('Faida Mwezi Huu vs Lengo', 'Month-to-Date vs Target')}</span>
              {!editingTarget ? (
                <button
                  type="button"
                  onClick={() => {
                    setTargetInput(String(monthlyTargetTzs));
                    setEditingTarget(true);
                  }}
                  className="text-[11px] font-semibold text-amber-300 hover:text-amber-200 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <Edit3 className="w-3 h-3" />
                  <span>{t('Badili', 'Edit')}</span>
                </button>
              ) : (
                <div className="inline-flex items-center gap-1">
                  <input
                    type="number"
                    min={10000}
                    step={10000}
                    value={targetInput}
                    onChange={(e) => setTargetInput(e.target.value)}
                    aria-label={t('Lengo la mwezi', 'Monthly target')}
                    className="w-24 px-2 py-0.5 rounded bg-white text-slate-900 font-mono text-xs tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={handleSaveTarget}
                    aria-label={t('Hifadhi lengo', 'Save target')}
                    className="p-1 rounded bg-amber-400 text-[#071942] cursor-pointer"
                  >
                    <Check className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>
            <div className="mt-1 font-mono text-xl font-bold text-white tabular-nums">
              {formatTzs(monthCombinedNetProfitTzs, true)}
              <span className="text-xs font-normal text-blue-200">
                {' '}/ {formatTzs(monthlyTargetTzs, true)}
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full rounded-full bg-white/15 overflow-hidden">
              <div
                className={`h-full transition-all duration-200 ${
                  monthTargetDeltaTzs >= 0 ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
                style={{ width: `${monthTargetProgressPct}%` }}
              />
            </div>
            <div className="mt-1 text-[11px] text-blue-200 tabular-nums">
              {monthTargetDeltaTzs >= 0
                ? t(
                    `Lengo limevukwa kwa +${formatTzs(monthTargetDeltaTzs)}`,
                    `Target exceeded by +${formatTzs(monthTargetDeltaTzs)}`
                  )
                : t(
                    `Bado ${formatTzs(Math.abs(monthTargetDeltaTzs))} kufikia lengo (${monthTargetProgressPct}%)`,
                    `${formatTzs(Math.abs(monthTargetDeltaTzs))} left to reach target (${monthTargetProgressPct}%)`
                  )}
            </div>
            {activeContractsCount > 0 && (
              <div className="mt-1 text-[11px] tabular-nums flex flex-wrap items-center gap-x-1.5">
                <span className="text-blue-300">
                  {t(`Mishahara (${activeContractsCount}):`, `Payroll (${activeContractsCount}):`)}{' '}
                  {formatTzs(activeMonthlyPayrollTzs, true)} ·
                </span>
                <span
                  className={
                    monthNetAfterPayrollTzs >= 0
                      ? 'font-bold text-emerald-300'
                      : 'font-bold text-rose-300'
                  }
                >
                  {t('Baki halisi:', 'After payroll:')}{' '}
                  {formatTzs(monthNetAfterPayrollTzs, true)}
                </span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* PRE-LAUNCH READINESS STRIP (Auto-hides once all 7 production checks pass & demo purged) */}
      {!hideLaunchStrip &&
        user.role === 'OWNER' &&
        launchReadiness &&
        (launchReadiness.demoModeActive ||
          launchReadiness.readyCount < launchReadiness.totalChecks) && (
          <section className="rounded-2xl bg-white border border-slate-200 px-5 py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-medium text-slate-500 tabular-nums">
                {t('Maandalizi ya Uzinduzi Rasmi (Januari / Februari)', 'Official Go-Live Preparation (Jan / Feb)')}
                <span aria-hidden="true"> · </span>
                <span className="font-semibold text-royal-900">
                  {launchReadiness.readyCount}/{launchReadiness.totalChecks}{' '}
                  {t('hatua ziko tayari', 'checks ready')}
                </span>
              </div>
              <div className="text-sm font-display font-bold text-royal-950">
                {launchReadiness.checks
                  .filter((c) => c.status !== 'READY')
                  .slice(0, 2)
                  .map((c) => (lang === 'sw' ? c.titleSw : c.titleEn))
                  .join(' · ') ||
                  t('Kagua hatua za mwisho kabla ya kuanza kazi rasmi.', 'Review final cutover steps before opening day.')}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onOpenLaunchChecklist && (
                <button
                  type="button"
                  onClick={onOpenLaunchChecklist}
                  className="min-h-[38px] px-4 rounded-xl bg-[#071942] hover:bg-royal-900 text-xs font-bold text-amber-300 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  {t('Kagua Orodha ya Uzinduzi →', 'Open Go-Live Checklist →')}
                </button>
              )}
              <button
                type="button"
                onClick={() => setHideLaunchStrip(true)}
                className="min-h-[38px] px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-600 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {t('Ficha kwa sasa', 'Dismiss')}
              </button>
            </div>
          </section>
        )}

      {/* EVENING CLOSING LEDGER: Daily Record Breakdown per Shop & Cash Point */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="font-display font-bold text-base text-royal-950">
              {t('Daftari la Jioni · Rekodi za Kila Duka na Cash Point (Leo)', 'Evening Closing Ledger · Today’s Store & Cash Point Records')}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t(
                'Kila muamala, risiti na matumizi yakirekodiwa na wafanyakazi yanaonekana hapa na kuongezeka kwenye jumla ya siku.',
                'Every receipt, expense, and agency transaction logged by staff appears here and rolls directly into today’s total profit.'
              )}
            </p>
          </div>
          <div className="text-xs text-slate-600 font-medium tabular-nums shrink-0">
            {t('Zimefanya rekodi leo:', 'Recorded today:')}{' '}
            <strong className="font-mono text-royal-950">
              {recordedUnitsCount} / {eveningUnitRows.length}
            </strong>
          </div>
        </div>

        {eveningUnitRows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            {t(
              'Hakuna maduka au matawi yaliyosajiliwa bado.',
              'No stores or agency branches registered yet.'
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-4">{t('Duka / Cash Point', 'Shop / Cash Point')}</th>
                  <th className="py-2.5 px-3">{t('Rekodi ya Mwisho', 'Last Record')}</th>
                  <th className="py-2.5 px-3 text-right">{t('Mauzo / Mzunguko', 'Sales / Volume')}</th>
                  <th className="py-2.5 px-3 text-right">{t('Matumizi Leo', 'Expenses')}</th>
                  <th className="py-2.5 px-3 text-right">{t('Faida Halisi Leo', 'Net Profit Today')}</th>
                  <th className="py-2.5 px-3">{t('Hali ya Rekodi', 'Status')}</th>
                  <th className="py-2.5 px-4 text-right">{t('Fungua', 'Open')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {eveningUnitRows.map((row) => {
                  const pwSummary =
                    row.kind === 'BUSINESS' ? printWatcherByBizId.get(row.businessId) : undefined;
                  return (
                  <tr key={row.key} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{row.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {row.subLabel} · {row.shiftSummary}
                      </div>
                      {pwSummary && pwSummary.activeDevices > 0 && (
                        <div className="mt-0.5 text-[11px] font-mono tabular-nums flex flex-wrap items-center gap-x-2">
                          <span className="inline-flex items-center gap-1 text-slate-700 font-semibold">
                            <Printer className="w-3 h-3 text-royal-800 shrink-0" />
                            <span>
                              PC {pwSummary.onlineDevices}/{pwSummary.activeDevices} Online ·{' '}
                              {pwSummary.totalPagesToday} {t('kurasa', 'pgs')} (POS {formatTzs(pwSummary.posPrintSalesTodayTzs, true)})
                            </span>
                          </span>
                          <span
                            className={
                              pwSummary.unrecordedGapTzs > 0
                                ? 'font-bold text-red-700'
                                : pwSummary.onlineDevices < pwSummary.activeDevices
                                ? 'font-semibold text-amber-700'
                                : 'font-semibold text-emerald-700'
                            }
                          >
                            {pwSummary.unrecordedGapTzs > 0
                              ? `· ${t('Pengo:', 'Gap:')} ${formatTzs(pwSummary.unrecordedGapTzs)}`
                              : `· ${t('Sawa · Hakuna pengo', 'OK · Matched')}`}
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-mono text-slate-800 tabular-nums">
                        {row.lastActivityTime}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate max-w-[140px]">
                        {row.lastStaffName}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                      {formatTzs(row.turnoverTzs)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-600 tabular-nums">
                      {row.kind === 'BUSINESS' ? formatTzs(row.expensesTzs) : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-bold tabular-nums">
                      <span
                        className={
                          row.netProfitTzs > 0
                            ? 'text-emerald-700'
                            : row.netProfitTzs < 0
                            ? 'text-rose-700'
                            : 'text-slate-500'
                        }
                      >
                        {formatTzs(row.netProfitTzs)}
                      </span>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      {row.hasRecordsToday ? (
                        <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {row.activityCount} {row.activityUnit}
                          </span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 font-medium text-amber-700">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>{t('Bado leo', 'Pending today')}</span>
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          row.kind === 'BUSINESS'
                            ? onSwitchToBusiness(row.businessId, 'BIZ_DASHBOARD')
                            : onSwitchToMoney('DASHBOARD')
                        }
                        className="text-xs font-semibold text-royal-800 hover:text-royal-950 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>{t('Kagua', 'Inspect')}</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                  <td className="py-3 px-4" colSpan={2}>
                    {t('JUMLA YA LEO (MADUKA YOTE + CASH POINTS)', 'TODAY TOTAL (ALL SHOPS + CASH POINTS)')}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums">
                    {formatTzs(todayCombinedRevenueTzs)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-rose-700 tabular-nums">
                    {formatTzs(todayOverview.totals.posExpensesTzs)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-emerald-700 tabular-nums">
                    {formatTzs(todayCombinedNetProfitTzs)}
                  </td>
                  <td className="py-3 px-3 text-[11px] text-slate-500" colSpan={2}>
                    {t('Kiwango cha leo', 'Auto-summed from live records')}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      {/* Operational Alerts Strip: Print Watcher Gap + DLDM Expiry + Compliance Permits + Staff Commissions */}
      {(pwBusinesses.some((pw) => pw.unrecordedGapTzs > 0 || pw.onlineDevices < pw.activeDevices) ||
        todayOverview.totals.totalExpiredCount > 0 ||
        todayOverview.totals.totalExpiringSoonCount > 0 ||
        urgentComplianceAlerts.length > 0 ||
        todayOverview.totals.posStaffCommissionsTzs > 0) && (
        <section className="rounded-2xl bg-amber-50/80 border border-amber-200 px-5 py-4 space-y-2.5 text-xs">
          <div className="flex items-center gap-2 font-display font-bold text-sm text-royal-950">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>{t('Tahadhari za Uendeshaji (Leo)', 'Operational Alerts (Today)')}</span>
          </div>
          <div className="space-y-2">
            {urgentComplianceAlerts.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-amber-200/80 rounded-xl px-3.5 py-2.5">
                <div className="text-slate-800">
                  <strong>{t('Vibali, Leseni & Pango:', 'Permits & Leases:')}</strong>{' '}
                  {urgentComplianceAlerts
                    .slice(0, 2)
                    .map(({ permit, daysRemaining, status }) =>
                      status === 'EXPIRED'
                        ? `${permit.title} (${permit.businessOrBranchName}) — ${t('IMEKWISHA MUDA', 'EXPIRED')}`
                        : `${permit.title} (${permit.businessOrBranchName}) — ${t(
                            `zimebaki siku ${daysRemaining}`,
                            `${daysRemaining}d left`
                          )}`
                    )
                    .join(' · ')}
                  {urgentComplianceAlerts.length > 2 &&
                    ` · +${urgentComplianceAlerts.length - 2} ${t('nyingine', 'more')}`}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    saveUiSubState(`contracts_ui:${user.id}`, { activeTab: 'PERMITS' });
                    onSetModule('EMPLOYMENT_CONTRACTS');
                  }}
                  className="font-semibold text-royal-900 hover:underline cursor-pointer whitespace-nowrap"
                >
                  {t('Simamia Vibali & Pango →', 'Manage Permits & Leases →')}
                </button>
              </div>
            )}

            {pwBusinesses
              .filter((pw) => pw.unrecordedGapTzs > 0 || pw.onlineDevices < pw.activeDevices)
              .map((pw) => (
                <div
                  key={`pw-alert-${pw.businessId}`}
                  className="flex flex-wrap items-center justify-between gap-2 bg-white border border-amber-200/80 rounded-xl px-3.5 py-2.5"
                >
                  <div className="flex items-center gap-2 text-slate-800">
                    <Printer className="w-4 h-4 text-red-600 shrink-0" />
                    <span>
                      <strong>{pw.businessName}:</strong>{' '}
                      {pw.unrecordedGapTzs > 0
                        ? t(
                            `Kuna pengo la kazi ${pw.unbilledJobsToday} zilizoprintwa PC bila risiti POS (${formatTzs(pw.unrecordedGapTzs)}).`,
                            `${pw.unbilledJobsToday} PC print job(s) without POS receipt (${formatTzs(pw.unrecordedGapTzs)} gap).`
                          )
                        : t(
                            `Print Watcher PC iko offline (${pw.onlineDevices}/${pw.activeDevices} online).`,
                            `Print Watcher PC offline (${pw.onlineDevices}/${pw.activeDevices} online).`
                          )}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      saveUiSubState(`biz_reports_ui:${user.id}:${pw.businessId}`, {
                        reportTab: 'PRINT_WATCHER',
                      });
                      onSwitchToBusiness(pw.businessId, 'BIZ_REPORTS');
                    }}
                    className="font-semibold text-royal-900 hover:underline cursor-pointer whitespace-nowrap"
                  >
                    {t('Kagua Print Watcher →', 'Inspect Print Watcher →')}
                  </button>
                </div>
              ))}

            {expiryAffectedBusinesses.map(({ business, metrics }) => (
              <div
                key={`exp-alert-${business.id}`}
                className="flex flex-wrap items-center justify-between gap-2 bg-white border border-amber-200/80 rounded-xl px-3.5 py-2.5"
              >
                <div className="text-slate-800">
                  <strong>{business.name}:</strong>{' '}
                  {metrics.expiredCount > 0 && (
                    <span className="font-bold text-red-700">
                      {metrics.expiredCount}{' '}
                      {t('zimekwisha muda (EXPIRED — zimezuiwa POS)', 'expired (blocked at POS)')}
                    </span>
                  )}
                  {metrics.expiredCount > 0 && metrics.expiringSoonCount > 0 && ' · '}
                  {metrics.expiringSoonCount > 0 && (
                    <span className="font-semibold text-amber-800">
                      {metrics.expiringSoonCount}{' '}
                      {t('zinakaribia ku-expire', 'expiring soon')}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onSwitchToBusiness(business.id, 'INVENTORY')}
                  className="font-semibold text-royal-900 hover:underline cursor-pointer whitespace-nowrap"
                >
                  {t('Kagua Expire →', 'Review Expiry →')}
                </button>
              </div>
            ))}

            {todayOverview.totals.posStaffCommissionsTzs > 0 && (
              <div className="text-slate-700 px-1">
                <strong>{t('Mgao wa Wasusi / Wafanyakazi Leo:', 'Staff Commissions Today:')}</strong>{' '}
                <span className="font-mono font-bold text-amber-900 tabular-nums">
                  {formatTzs(todayOverview.totals.posStaffCommissionsTzs)}
                </span>{' '}
                {t(
                  '(tayari imetolewa kwenye Faida Halisi ya Maduka Leo).',
                  '(already deducted from Today POS Net Profit).'
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Quiet Ledger Separation Reminder */}
      <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-3 flex items-start gap-2.5 text-xs text-slate-700">
        <ShieldCheck className="w-4 h-4 text-royal-800 shrink-0 mt-0.5" />
        <div>
          <strong className="text-slate-900">
            {t('Mgawanyo Madhubuti wa Hesabu:', 'Strict Ledger Separation:')}
          </strong>{' '}
          {t(
            'Fedha za mawakala na float zimetengwa na droo za POS na thamani ya stoo; kamisheni zinazojumlishwa kwenye faida ya leo ni zile zilizothibitishwa pekee.',
            'Money Services agent floats remain isolated from POS cash drawers and inventory; only confirmed agency commissions are added to daily profit.'
          )}
        </div>
      </div>

      {/* Period Summary Cards (Follows datePreset: Today / 7D / 30D / All) */}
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
              <div className="text-[11px] font-medium text-slate-500">{t('Faida Halisi (Baada ya Matumizi)', 'POS Net Profit')}</div>
              <div
                className={`mt-1 font-mono font-bold text-sm tabular-nums ${
                  overview.totals.posNetProfitTzs >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {formatTzs(overview.totals.posNetProfitTzs)}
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
              <span className="text-slate-500">{t('Faida Ghafi: ', 'Gross Profit: ')}</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {formatTzs(overview.totals.posGrossProfitTzs)}
              </span>
              <span className="text-slate-400"> · </span>
              <span className="text-slate-500">{t('Matumizi: ', 'Expenses: ')}</span>
              <span className="font-mono font-semibold text-rose-700 tabular-nums">
                {formatTzs(overview.totals.posExpensesTzs)}
              </span>
              {overview.totals.posStaffCommissionsTzs > 0 && (
                <>
                  <span className="text-slate-400"> · </span>
                  <span className="text-slate-500">{t('Mgao Wasusi: ', 'Staff Comm.: ')}</span>
                  <span className="font-mono font-semibold text-amber-800 tabular-nums">
                    {formatTzs(overview.totals.posStaffCommissionsTzs)}
                  </span>
                </>
              )}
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
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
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
                    {business.code} · {business.industry.replace('_', ' ')} · {branchCount}{' '}
                    {t(branchCount === 1 ? 'duka' : 'maduka', branchCount === 1 ? 'store' : 'stores')}
                  </div>
                  <h3 className="font-display font-bold text-lg text-royal-950 mt-0.5">
                    {business.name}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">{business.description}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onSwitchToBusiness(business.id, 'POS')}
                  className="min-h-[40px] px-3 rounded-xl bg-royal-900 hover:bg-royal-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5"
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
                  <div className="text-slate-500">{t('Faida Halisi', 'Net Profit')}</div>
                  <div
                    className={`font-mono font-bold tabular-nums mt-0.5 ${
                      metrics.estimatedNetProfitTzs >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {formatTzs(metrics.estimatedNetProfitTzs)}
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
                    {(metrics.expiredCount > 0 || metrics.expiringSoonCount > 0) && (
                      <>
                        {' · '}
                        <span className={metrics.expiredCount > 0 ? 'text-red-700 font-bold' : 'text-amber-700'}>
                          {metrics.expiredCount + metrics.expiringSoonCount} {t('Expire', 'Exp')}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-4 text-slate-600 tabular-nums">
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
                (tx) =>
                  tx.branchId === br.id &&
                  tx.status === 'CONFIRMED' &&
                  tx.type !== 'REVERSAL' &&
                  Date.parse(tx.createdAt) >= bounds.startMs &&
                  Date.parse(tx.createdAt) <= bounds.endMs
              );
              const vol = brTxs.reduce((acc, tx) => acc + tx.amountTzs, 0);
              const comm = brTxs.reduce((acc, tx) => acc + (tx.confirmedProfitTzs ?? 0), 0);
              return (
                <div key={br.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">{br.name}</div>
                    <div className="text-slate-500">
                      {br.code} · {br.region} · {brTxs.length} {t('miamala', 'tx')}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono font-bold text-royal-950 tabular-nums">
                      {formatTzs(vol)}
                    </div>
                    <div className="font-mono text-[11px] text-emerald-700 tabular-nums">
                      {t('Faida', 'Profit')}: {formatTzs(comm)}
                    </div>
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
                      {emp.businessName} · {emp.receipts}{' '}
                      {t('risiti', emp.receipts === 1 ? 'receipt' : 'receipts')}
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
