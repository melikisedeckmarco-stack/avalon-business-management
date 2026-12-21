import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FlaskConical,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi,
} from 'lucide-react';
import type {
  Branch,
  ProviderId,
  UserAccount,
  WakalaSimRoute,
  WakalaSmsInboxItem,
} from '../types.ts';
import {
  ALL_PROVIDER_IDS,
  formatDateTime,
  formatTzs,
  PROVIDER_NAMES,
} from '../utils/formatters.ts';
import { getTxTypeLabel, useLanguage } from '../i18n.tsx';

interface ChannelReadinessItem {
  providerId: ProviderId;
  name: string;
  configuredSimsCount: number;
  activeSimsCount: number;
  lastSeenAt: string | null;
  totalCaptured: number;
  pendingCount: number;
}

interface WakalaBridgeHubCardProps {
  user: UserAccount;
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
  isOffline: boolean;
  branches: Branch[];
  revealedBridgeToken: string | null;
  originUrl: string;
  onDataChanged?: () => void;
}

const SAMPLE_WAKALA_SMS: Record<ProviderId, (refSuffix: string) => string> = {
  M_PESA: (s) =>
    `From: M-PESA\nMP${s} Imethibitishwa. Umemwekea mteja 0754123456 TZS 150,000.00. Kamisheni yako ni Tsh 650. Salio jipya la wakala ni TZS 2,450,000.00.`,
  HALOPESA: (s) =>
    `From: HaloPesa\nRef: HP${s} Imethibitishwa. Mteja 0622334455 ametoa pesa TZS 85,000.00 kwa wakala. Kamisheni: Tsh 520. Salio lako ni TZS 1,800,000.00.`,
  YAS_TIGO_PESA: (s) =>
    `From: Mixx by Yas\nKumbukumbu Na: ${s}12345. Umemwekea mteja 0713987654 kiasi cha TZS 200,000.00. Kamisheni yako ni Tsh 850. Salio jipya TZS 3,100,000.`,
  AIRTEL_MONEY: (s) =>
    `From: AirtelMoney\nTxn ID: CO261221.1420.H${s}. Umemtolea mteja 0784556677 kiasi cha TZS 120,000.00. Commission: Tsh 700. Available balance TZS 1,640,000.`,
  NMB: (s) =>
    `From: NMB WAKALA\nNMB WAKALA: Cash Deposit of TZS 350,000.00 to Account 3031007XXXX confirmed. Ref: FT2612${s}. Commission: TZS 1,400. Balance: TZS 4,900,000.`,
  CRDB: (s) =>
    `From: CRDB WAKALA\nCRDB FahariHuduma: Customer Withdrawal of TZS 250,000.00 confirmed. RRN: CR${s}99. Commission earned: TZS 1,250. Float balance: TZS 5,200,000.`,
};

export const WakalaBridgeHubCard: React.FC<WakalaBridgeHubCardProps> = ({
  user,
  authFetch,
  isOffline,
  branches,
  revealedBridgeToken,
  originUrl,
  onDataChanged,
}) => {
  const { lang, t } = useLanguage();
  const [loading, setLoading] = useState(true);
  const [simRoutes, setSimRoutes] = useState<WakalaSimRoute[]>([]);
  const [inbox, setInbox] = useState<WakalaSmsInboxItem[]>([]);
  const [readiness, setReadiness] = useState<ChannelReadinessItem[]>([]);
  const [availableBranches, setAvailableBranches] = useState<
    Array<{ id: string; name: string; code?: string }>
  >([]);

  // New SIM Route form
  const [simPhone, setSimPhone] = useState('');
  const [simLabel, setSimLabel] = useState('');
  const [simProvider, setSimProvider] = useState<ProviderId>('M_PESA');
  const [simBranchId, setSimBranchId] = useState(
    user.branchId || branches[0]?.id || 'br-kariakoo'
  );
  const [simAutoPost, setSimAutoPost] = useState(false);
  const [savingSim, setSavingSim] = useState(false);

  // Simulator / feedback
  const [testingProvider, setTestingProvider] = useState<ProviderId | null>(null);
  const [customTestSms, setCustomTestSms] = useState('');
  const [customTestSim, setCustomTestSim] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(
    null
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showTechGuide, setShowTechGuide] = useState(true);

  const canManage = user.role === 'OWNER' || user.role === 'MANAGER';

  const loadStatus = useCallback(async () => {
    if (isOffline) {
      setLoading(false);
      return;
    }
    try {
      const res = await authFetch('/api/wakala/bridge-status');
      if (res.ok) {
        const data = (await res.json()) as {
          simRoutes?: WakalaSimRoute[];
          inbox?: WakalaSmsInboxItem[];
          channelReadiness?: ChannelReadinessItem[];
          branches?: Array<{ id: string; name: string; code?: string }>;
        };
        setSimRoutes(data.simRoutes || []);
        setInbox(data.inbox || []);
        setReadiness(data.channelReadiness || []);
        if (data.branches && data.branches.length > 0) {
          setAvailableBranches(data.branches);
          setSimBranchId((prev) =>
            data.branches!.some((b) => b.id === prev) ? prev : data.branches![0].id
          );
        }
      }
    } catch {
      // ignore transient error
    } finally {
      setLoading(false);
    }
  }, [authFetch, isOffline]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // ignore
    }
  };

  const handleSaveSimRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || isOffline) return;
    setSavingSim(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/wakala/sim-routes', {
        method: 'POST',
        body: JSON.stringify({
          simPhone: simPhone.trim(),
          label: simLabel.trim(),
          defaultProvider: simProvider,
          branchId: simBranchId,
          autoPost: simAutoPost,
          active: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        route?: WakalaSimRoute;
        error?: string;
      };
      if (!res.ok || !data.route) {
        setFeedback({
          type: 'err',
          msg: data.error || t('Imeshindwa kusajili laini.', 'Failed to register SIM route.'),
        });
        return;
      }
      setSimPhone('');
      setSimLabel('');
      setFeedback({
        type: 'ok',
        msg: t(
          `Laini ${data.route.simPhone} (${PROVIDER_NAMES[data.route.defaultProvider]}) imesajiliwa tayari kuunganishwa!`,
          `SIM ${data.route.simPhone} (${PROVIDER_NAMES[data.route.defaultProvider]}) registered and ready!`
        ),
      });
      await loadStatus();
    } finally {
      setSavingSim(false);
    }
  };

  const handleToggleAutoPost = async (route: WakalaSimRoute) => {
    if (!canManage || isOffline) return;
    const res = await authFetch('/api/wakala/sim-routes', {
      method: 'POST',
      body: JSON.stringify({
        id: route.id,
        simPhone: route.simPhone,
        label: route.label,
        defaultProvider: route.defaultProvider,
        branchId: route.branchId,
        autoPost: !route.autoPost,
        active: route.active,
      }),
    });
    if (res.ok) {
      await loadStatus();
    }
  };

  const handleDeleteRoute = async (id: string) => {
    if (!canManage || isOffline) return;
    const res = await authFetch(`/api/wakala/sim-routes/${id}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      await loadStatus();
    }
  };

  const handleRunTestSms = async (providerId: ProviderId, overrideRawText?: string) => {
    if (!canManage || isOffline) return;
    setTestingProvider(providerId);
    setFeedback(null);
    const suffix = String(Math.floor(1000 + Math.random() * 8999));
    const rawText = overrideRawText?.trim() || SAMPLE_WAKALA_SMS[providerId](suffix);
    try {
      const res = await authFetch('/api/wakala/test-parse', {
        method: 'POST',
        body: JSON.stringify({
          rawText,
          provider: overrideRawText ? undefined : providerId,
          receivedLine: customTestSim.trim() || undefined,
          branchId: simBranchId,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ignored?: boolean;
        duplicate?: boolean;
        autoPosted?: boolean;
        reason?: string;
        item?: WakalaSmsInboxItem;
        error?: string;
      };
      if (!res.ok) {
        setFeedback({ type: 'err', msg: data.error || t('Jaribio limeshindwa.', 'Test failed.') });
        return;
      }
      if (data.ignored) {
        setFeedback({ type: 'err', msg: data.reason || 'Ignored' });
        return;
      }
      if (data.duplicate) {
        setFeedback({
          type: 'ok',
          msg: t(
            'Kumbukumbu tayari ilikuwepo — mfumo umezuiwa kurekodi mara mbili (Anti-Duplicate imefanya kazi!).',
            'Duplicate prevented — idempotency check blocked double-recording!'
          ),
        });
        return;
      }
      setFeedback({
        type: 'ok',
        msg: data.autoPosted
          ? t(
              `Jaribio limefaulu (${PROVIDER_NAMES[data.item!.provider]}) na likarekodiwa moja kwa moja kwenye Ledger (${formatTzs(data.item!.amountTzs)})!`,
              `Test succeeded (${PROVIDER_NAMES[data.item!.provider]}) and auto-posted to Ledger (${formatTzs(data.item!.amountTzs)})!`
            )
          : t(
              `Jaribio limefaulu! SMS imetambuliwa (${PROVIDER_NAMES[data.item!.provider]} · ${formatTzs(data.item!.amountTzs)} · Ref ${data.item!.reference}) na kuingia kwenye Inbox ya Wakala.`,
              `Test succeeded! Parsed (${PROVIDER_NAMES[data.item!.provider]} · ${formatTzs(data.item!.amountTzs)} · Ref ${data.item!.reference}) into Wakala Inbox.`
            ),
      });
      await loadStatus();
      onDataChanged?.();
    } finally {
      setTestingProvider(null);
    }
  };

  const handleQuickPostInbox = async (item: WakalaSmsInboxItem) => {
    if (isOffline) return;
    setFeedback(null);
    const res = await authFetch(`/api/wakala/sms-inbox/${item.id}/post`, {
      method: 'POST',
      body: JSON.stringify({ branchId: item.branchId }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setFeedback({ type: 'err', msg: data.error || t('Imeshindwa kurekodi.', 'Failed to post.') });
      return;
    }
    setFeedback({
      type: 'ok',
      msg: t(
        `Muamala ${item.reference} (${formatTzs(item.amountTzs)}) umeingizwa kwenye Ledger!`,
        `Transaction ${item.reference} (${formatTzs(item.amountTzs)}) posted to Ledger!`
      ),
    });
    await loadStatus();
    onDataChanged?.();
  };

  const handleDismissInbox = async (id: string) => {
    if (isOffline) return;
    const res = await authFetch(`/api/wakala/sms-inbox/${id}/dismiss`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    if (res.ok) {
      await loadStatus();
    }
  };

  if (!canManage) return null;

  const wakalaEndpoint = `${originUrl}/api/public/payments/wakala-bridge`;
  const tokenPlaceholder = revealedBridgeToken || '<WEKA_BRIDGE_TOKEN_YAKO_HAPA>';
  const macroBodyTemplate = JSON.stringify(
    {
      rawText: '[sms_message]',
      senderLabel: '[sms_number]',
      receivedLine: '07XXXXXXXX',
      channelRole: 'WAKALA',
    },
    null,
    2
  );

  const branchNameById = new Map<string, string>();
  for (const b of availableBranches) branchNameById.set(b.id, b.name);
  for (const b of branches) branchNameById.set(b.id, b.name);

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-royal-900 text-amber-400 flex items-center justify-center shrink-0">
            <Wifi className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-base sm:text-lg font-bold text-royal-950">
              {t(
                'Maandalizi ya Laini 6 za Uwakala (M-Pesa, HaloPesa, Tigo/Mixx, Airtel, NMB & CRDB)',
                '6-Channel Wakala SIM & Bank Bridge Readiness'
              )}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              {t(
                'Server iko tayari kupokea SMS za miamala yote ya uwakala kwa usalama (Zero-PIN + Anti-Duplicate) muda wowote utakapounganisha simu zako.',
                'The server is pre-configured to ingest all 6 Wakala channels safely (Zero-PIN + Anti-Duplicate) as soon as your phones connect.'
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadStatus()}
          className="min-h-[38px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-royal-950 inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t('Sasisha Hali', 'Refresh Status')}</span>
        </button>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <span>{feedback.msg}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[11px] underline shrink-0 cursor-pointer"
          >
            {t('Funga', 'Close')}
          </button>
        </div>
      )}

      {/* 6-Channel Readiness Matrix */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {ALL_PROVIDER_IDS.map((pid) => {
          const r = readiness.find((x) => x.providerId === pid);
          const hasSim = (r?.activeSimsCount || 0) > 0;
          const hasEvents = (r?.totalCaptured || 0) > 0;
          return (
            <div
              key={pid}
              className={`rounded-xl border p-3 text-xs space-y-1.5 ${
                hasEvents
                  ? 'bg-emerald-50/70 border-emerald-200'
                  : hasSim
                  ? 'bg-blue-50/70 border-blue-200'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-bold text-royal-950 truncate">{PROVIDER_NAMES[pid]}</span>
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 ${
                    hasEvents
                      ? 'text-emerald-600'
                      : hasSim
                      ? 'text-blue-600'
                      : 'text-slate-400'
                  }`}
                />
              </div>
              <div className="text-[11px] text-slate-600">
                {t('Laini:', 'SIMs:')}{' '}
                <strong className="text-royal-950">{r?.activeSimsCount ?? 0}</strong> ·{' '}
                {t('SMS:', 'SMS:')}{' '}
                <strong className="text-royal-950">{r?.totalCaptured ?? 0}</strong>
              </div>
              <div className="text-[10px] font-semibold">
                {hasEvents ? (
                  <span className="text-emerald-700">{t('Server Imepokea ✓', 'Server Tested ✓')}</span>
                ) : hasSim ? (
                  <span className="text-blue-700">{t('Laini Imesajiliwa', 'SIM Pre-Registered')}</span>
                ) : (
                  <span className="text-slate-500">{t('Parser Iko Tayari', 'Parser Ready')}</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Register SIM Route + Endpoint Guide */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <form
          onSubmit={handleSaveSimRoute}
          className="lg:col-span-5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
        >
          <div className="flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-royal-900" />
            <h3 className="font-display text-sm font-bold text-royal-950">
              {t('Sajili Laini / Simu ya Uwakala', 'Pre-Register Agent SIM / Bank Phone')}
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {t('Namba ya Laini / Simu *', 'SIM / Device Number *')}
              </label>
              <input
                type="text"
                required
                value={simPhone}
                onChange={(e) => setSimPhone(e.target.value)}
                placeholder="0754XXXXXX"
                className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white font-mono"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {t('Mtandao / Benki *', 'Network / Bank *')}
              </label>
              <select
                value={simProvider}
                onChange={(e) => setSimProvider(e.target.value as ProviderId)}
                className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white"
              >
                {ALL_PROVIDER_IDS.map((pid) => (
                  <option key={pid} value={pid}>
                    {PROVIDER_NAMES[pid]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {t('Jina la Kutambulisha', 'Friendly Label')}
              </label>
              <input
                type="text"
                value={simLabel}
                onChange={(e) => setSimLabel(e.target.value)}
                placeholder={t('mfano: Simu ya Wakala #1', 'e.g. Wakala Phone #1')}
                className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {t('Tawi Linalopokea', 'Assigned Branch')}
              </label>
              <select
                value={simBranchId}
                onChange={(e) => setSimBranchId(e.target.value)}
                disabled={user.role !== 'OWNER'}
                className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white disabled:opacity-60"
              >
                {(availableBranches.length > 0 ? availableBranches : branches).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label className="flex items-start gap-2 text-[11px] text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={simAutoPost}
              onChange={(e) => setSimAutoPost(e.target.checked)}
              className="mt-0.5 rounded border-slate-300"
            />
            <span>
              {t(
                'Auto-Post moja kwa moja kwenye Ledger ikiwa SMS ina uhakika wa HIGH (ukizima, itaingia kwenye Inbox ya Cashier athibitishe kwa 1-click).',
                'Auto-Post directly to Ledger when confidence is HIGH (if off, SMS enters Cashier Inbox for 1-click review).'
              )}
            </span>
          </label>

          <button
            type="submit"
            disabled={savingSim}
            className="w-full min-h-[40px] rounded-xl bg-royal-900 hover:bg-royal-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4 text-amber-400" />
            <span>{savingSim ? t('Inahifadhi...', 'Saving...') : t('Hifadhi Laini ya Wakala', 'Save Wakala SIM')}</span>
          </button>

          {simRoutes.length > 0 && (
            <div className="pt-2 border-t border-slate-200 space-y-2">
              <div className="text-[11px] font-bold text-slate-600 uppercase">
                {t(`Laini Zilizosajiliwa (${simRoutes.length})`, `Registered SIMs (${simRoutes.length})`)}
              </div>
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {simRoutes.map((route) => (
                  <div
                    key={route.id}
                    className="rounded-lg bg-white border border-slate-200 px-2.5 py-2 text-[11px] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-royal-950 truncate">
                        {route.label} · <span className="font-mono">{route.simPhone}</span>
                      </div>
                      <div className="text-slate-500 truncate">
                        {PROVIDER_NAMES[route.defaultProvider]} ·{' '}
                        {branchNameById.get(route.branchId) || route.branchId} ·{' '}
                        {route.totalEvents} SMS
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleToggleAutoPost(route)}
                        className={`px-2 py-1 rounded text-[10px] font-bold cursor-pointer ${
                          route.autoPost
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {route.autoPost ? 'AUTO-POST' : 'REVIEW'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteRoute(route.id)}
                        className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                        title={t('Futa laini', 'Remove SIM')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </form>

        {/* MacroDroid Setup & Live 6-Channel Simulator */}
        <div className="lg:col-span-7 space-y-4">
          <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 space-y-2.5 text-xs">
            <div className="flex items-center gap-2 font-bold text-royal-950">
              <ShieldCheck className="w-4 h-4 text-royal-800" />
              <span>
                {t(
                  'Jinsi ya Kuunganisha Simu Zako za Uwakala (M-Pesa, HaloPesa, Tigo, Airtel, NMB & CRDB)',
                  'How to Connect Your Wakala Android Phones (MacroDroid Webhook)'
                )}
              </span>
            </div>
            <p className="text-[11px] text-slate-700 leading-relaxed">
              {t(
                'Kwenye simu yako ya uwakala (ambayo pia ina app za NMB Wakala & CRDB Wakala zinazopokea SMS Alerts), weka MacroDroid yenye Trigger: SMS Received (kutoka M-PESA, HaloPesa, Mixx/Tigo, AirtelMoney, NMB, CRDB) -> Action: HTTP Request (POST):',
                'On your Wakala phone (which also receives NMB & CRDB Wakala SMS alerts), configure MacroDroid Trigger: SMS Received -> Action: HTTP POST:'
              )}
            </p>

            <div className="space-y-1.5 bg-white rounded-lg border border-blue-200 p-2.5 font-mono text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-royal-950">
                  <strong>URL:</strong> {wakalaEndpoint}
                </span>
                <button
                  type="button"
                  onClick={() => void copyText('wakalaUrl', wakalaEndpoint)}
                  className="px-2 py-1 rounded bg-royal-900 text-white font-sans text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  {copiedKey === 'wakalaUrl' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{t('Nakili', 'Copy')}</span>
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                <span className="truncate text-slate-700">
                  <strong>Header:</strong> x-avalon-bridge-token: {tokenPlaceholder}
                </span>
                {revealedBridgeToken && (
                  <button
                    type="button"
                    onClick={() => void copyText('wakalaTok', revealedBridgeToken)}
                    className="px-2 py-1 rounded bg-slate-800 text-white font-sans text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    {copiedKey === 'wakalaTok' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>Token</span>
                  </button>
                )}
              </div>
              <div className="pt-1 border-t border-slate-100">
                <div className="flex items-center justify-between mb-1">
                  <strong className="font-sans text-slate-700">Body (application/json):</strong>
                  <button
                    type="button"
                    onClick={() => void copyText('wakalaBody', macroBodyTemplate)}
                    className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 font-sans text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedKey === 'wakalaBody' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>JSON</span>
                  </button>
                </div>
                <pre className="text-[10px] text-slate-600 overflow-x-auto">{macroBodyTemplate}</pre>
              </div>
            </div>

            {/* Technical Guide Toggle Header */}
            <div className="pt-2 border-t border-blue-200/80">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowTechGuide((prev) => !prev)}
                  className="min-h-[34px] px-3 rounded-lg bg-royal-900 hover:bg-royal-800 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5 text-amber-400" />
                  <span>
                    {t(
                      'Mwongozo Kamili wa Kiufundi (Usalama & Usahihi wa 100%)',
                      'Full Technical Setup Guide (Security & 100% Accounting Accuracy)'
                    )}
                  </span>
                  {showTechGuide ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() =>
                    void copyText(
                      'techChecklist',
                      [
                        'AVALON WAKALA SMS BRIDGE - TECHNICAL SETUP CHECKLIST',
                        `Endpoint (HTTPS POST): ${wakalaEndpoint}`,
                        `Header: x-avalon-bridge-token: ${tokenPlaceholder}`,
                        `Header: Content-Type: application/json`,
                        `Body: ${JSON.stringify({ rawText: '[sms_message]', senderLabel: '[sms_number]', receivedLine: '07XXXXXXXX', channelRole: 'WAKALA' })}`,
                        '',
                        'OFFICIAL SENDER IDs WHITELIST:',
                        '- M-Pesa: M-PESA, VODACOM',
                        '- HaloPesa: HaloPesa, HALOTEL',
                        '- Mixx / Tigo Pesa: Mixx by Yas, TigoPesa, YAS',
                        '- Airtel Money: AirtelMoney, AIRTEL',
                        '- NMB Wakala: NMB, NMB WAKALA, NMB Mkononi',
                        '- CRDB Wakala: CRDB, CRDB WAKALA, FahariHuduma, SimBanking',
                        '',
                        'ANDROID RULES:',
                        '1. Whitelist ONLY official Sender IDs above in MacroDroid (never All SMS).',
                        '2. Exclude OTP / PIN / Password / Secret SMS at phone level too.',
                        '3. Disable Battery Optimization for MacroDroid (Unrestricted) + Lock in Recents.',
                        '4. Start each SIM in REVIEW mode for 2-3 days; verify Deposit/Withdraw before enabling AUTO-POST.',
                      ].join('\n')
                    )
                  }
                  className="min-h-[32px] px-2.5 rounded-lg bg-white border border-blue-200 hover:bg-blue-50 text-royal-950 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === 'techChecklist' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{t('Nakili Checklist', 'Copy Checklist')}</span>
                </button>
              </div>

              {showTechGuide && (
                <div className="mt-3 space-y-2.5 text-[11px] text-slate-700 bg-white rounded-xl border border-blue-200 p-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 space-y-1">
                      <div className="font-bold text-royal-950 flex items-center gap-1.5">
                        <Smartphone className="w-3.5 h-3.5 text-royal-800 shrink-0" />
                        <span>
                          {t(
                            '1. Tenga Simu za Kazi + Washa Bank SMS Alerts',
                            '1. Isolate Work Phones + Enable Bank SMS Alerts'
                          )}
                        </span>
                      </div>
                      <p className="leading-relaxed text-slate-600">
                        {t(
                          'Tumia Android 10+ (Dual-SIM inatosha kushika laini 2 kwa pamoja). Kwenye app za NMB Wakala & CRDB Wakala hakikisha SMS Transaction Alerts zimewashwa kwenda namba ya SIM iliyoko kwenye simu hiyo, kisha isajili kila namba hapa kushoto na tawi lake.',
                          'Use Android 10+ (Dual-SIM handles 2 lines cleanly). Inside NMB & CRDB Wakala apps, ensure SMS Transaction Alerts go to the SIM inside that phone, then register each SIM on the left.'
                        )}
                      </p>
                    </div>

                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 space-y-1">
                      <div className="font-bold text-royal-950 flex items-center gap-1.5">
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>
                          {t(
                            '2. Chuja Watumaji (Sender Whitelist) & Zero-PIN',
                            '2. Strict Sender ID Whitelist & Zero-PIN Filter'
                          )}
                        </span>
                      </div>
                      <p className="leading-relaxed text-slate-600">
                        {t(
                          'Kwenye MacroDroid usichague "All SMS"! Chagua Trigger -> SMS Received -> From Specific Senders (weka majina rasmi pekee yaliyo hapa chini). Pia weka Constraint kuzuia SMS zenye neno OTP, PIN au kifurushi — na server yetu inazizuia mara ya pili.',
                          'Never select "All SMS" in MacroDroid! Trigger only on official Sender IDs listed below, and exclude SMS containing OTP, PIN, or promo bundles — our server also enforces a second Zero-PIN block.'
                        )}
                      </p>
                    </div>

                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 space-y-1">
                      <div className="font-bold text-royal-950 flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        <span>
                          {t(
                            '3. Usalama wa HTTPS, Token & Dual-SIM Tagging',
                            '3. HTTPS Header Auth & Dual-SIM Tagging'
                          )}
                        </span>
                      </div>
                      <p className="leading-relaxed text-slate-600">
                        {t(
                          'Tumia kiungo cha HTTPS pekee na weka x-avalon-bridge-token ndani ya HTTP Headers (siyo kwenye URL). Kama simu ina laini 2, tengeneza Macro 2 tofauti (moja kwa kila mtandao) na uandike receivedLine halisi ya kila SIM ili tawi lisichanganyike. Badili Token mara moja simu ikipotea.',
                          'Always use HTTPS and put x-avalon-bridge-token inside HTTP Headers. On Dual-SIM phones, create 2 separate Macros filtered by network Sender ID and hardcode each SIM number in receivedLine. Rotate token immediately if a phone is lost.'
                        )}
                      </p>
                    </div>

                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 space-y-1">
                      <div className="font-bold text-royal-950 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                        <span>
                          {t(
                            '4. Always-On Android & Itifaki ya REVIEW -> AUTO-POST',
                            '4. Always-On Android & REVIEW -> AUTO-POST Rollout'
                          )}
                        </span>
                      </div>
                      <p className="leading-relaxed text-slate-600">
                        {t(
                          'Zima Battery Optimization kwa MacroDroid (Unrestricted) na uilock kwenye Recent Apps ili isizimwe na Android. Anza na REVIEW mode kwa siku 2–3 kashia akibonyeza "Kubali & Rekodi" (usahihi 100%). Washa AUTO-POST baada ya kujihakikishia SMS zote za kuweka, kutoa na float zinasomwa sawa.',
                          'Set MacroDroid Battery usage to Unrestricted and lock it in Recent Apps. Run REVIEW mode for 2-3 days (cashier taps Approve & Post for 100% ledger certainty) before toggling AUTO-POST per SIM.'
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Official 6-Channel Sender IDs */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-royal-950">
                        {t(
                          'Orodha ya Majina Rasmi ya Kuweka Kwenye MacroDroid (Sender Whitelist):',
                          'Official MacroDroid Sender ID Whitelist (6 Channels):'
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void copyText(
                            'senderIds',
                            'M-PESA, VODACOM, HaloPesa, HALOTEL, Mixx by Yas, TigoPesa, YAS, AirtelMoney, AIRTEL, NMB, NMB WAKALA, CRDB, CRDB WAKALA, FahariHuduma'
                          )
                        }
                        className="px-2 py-0.5 rounded bg-royal-900 text-white text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedKey === 'senderIds' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        <span>{t('Nakili Zote', 'Copy All')}</span>
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 font-mono text-[10px]">
                      <div className="bg-white px-2 py-1 rounded border border-slate-200">
                        <strong className="font-sans text-red-700">M-Pesa:</strong> M-PESA, VODACOM
                      </div>
                      <div className="bg-white px-2 py-1 rounded border border-slate-200">
                        <strong className="font-sans text-orange-700">HaloPesa:</strong> HaloPesa, HALOTEL
                      </div>
                      <div className="bg-white px-2 py-1 rounded border border-slate-200">
                        <strong className="font-sans text-blue-700">Tigo/Mixx:</strong> Mixx by Yas, TigoPesa, YAS
                      </div>
                      <div className="bg-white px-2 py-1 rounded border border-slate-200">
                        <strong className="font-sans text-red-600">Airtel:</strong> AirtelMoney, AIRTEL
                      </div>
                      <div className="bg-white px-2 py-1 rounded border border-slate-200">
                        <strong className="font-sans text-amber-800">NMB:</strong> NMB, NMB WAKALA, NMB Mkononi
                      </div>
                      <div className="bg-white px-2 py-1 rounded border border-slate-200">
                        <strong className="font-sans text-emerald-700">CRDB:</strong> CRDB, CRDB WAKALA, FahariHuduma
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Live 6-Channel Server Test Simulator */}
          <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-royal-950">
                <FlaskConical className="w-4 h-4 text-amber-600" />
                <span>
                  {t(
                    'Jaribu Utambuzi wa Server Sasa (Simulizi ya Laini Zote 6)',
                    'Test Server Readiness Now (All 6 Channels Simulator)'
                  )}
                </span>
              </div>
              <span className="text-[10px] font-semibold text-amber-900">
                {t('Bonyeza mtandao wowote kupima', 'Click any network to test')}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {ALL_PROVIDER_IDS.map((pid) => (
                <button
                  key={pid}
                  type="button"
                  disabled={testingProvider !== null || isOffline}
                  onClick={() => void handleRunTestSms(pid)}
                  className="min-h-[34px] px-3 rounded-lg bg-white hover:bg-royal-900 hover:text-white border border-amber-300 text-royal-950 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                >
                  {testingProvider === pid
                    ? t('Inapima...', 'Testing...')
                    : `+ Jaribu ${PROVIDER_NAMES[pid]}`}
                </button>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={customTestSim}
                onChange={(e) => setCustomTestSim(e.target.value)}
                placeholder={t('Namba ya SIM (hiari, mfano 0754...)', 'SIM number (optional)')}
                className="sm:w-44 h-9 px-2.5 rounded-lg border border-amber-200 bg-white text-xs font-mono"
              />
              <input
                type="text"
                value={customTestSms}
                onChange={(e) => setCustomTestSms(e.target.value)}
                placeholder={t(
                  'Au bandika SMS halisi yoyote hapa kuipima kwenye server...',
                  'Or paste any real SMS here to test server ingestion...'
                )}
                className="flex-1 h-9 px-2.5 rounded-lg border border-amber-200 bg-white text-xs"
              />
              <button
                type="button"
                disabled={!customTestSms.trim() || testingProvider !== null || isOffline}
                onClick={() => void handleRunTestSms('M_PESA', customTestSms)}
                className="min-h-[36px] px-3 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-royal-950 text-xs font-bold cursor-pointer shrink-0"
              >
                {t('Pima SMS', 'Test SMS')}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Live Wakala SMS Inbox Preview */}
      <div className="rounded-xl border border-slate-200 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-royal-900" />
            <h3 className="font-display text-sm font-bold text-royal-950">
              {t(
                `Foleni ya SMS za Wakala Zilizopokelewa (${inbox.length})`,
                `Captured Wakala SMS Queue (${inbox.length})`
              )}
            </h3>
          </div>
          <span className="text-[11px] text-slate-500">
            {t(
              'Pia inaonekana moja kwa moja kwenye Record Transaction kwa makashia',
              'Also visible to tellers in Record Transaction'
            )}
          </span>
        </div>

        {inbox.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500">
            {t(
              'Bado hakuna SMS ya Wakala iliyopokelewa. Bonyeza kitufe chochote cha "Jaribu" hapo juu kupima server.',
              'No Wakala SMS captured yet. Click any "Test" button above to verify the server pipeline.'
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto pr-1">
            {inbox.slice(0, 20).map((item) => (
              <div key={item.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-royal-950">
                      {PROVIDER_NAMES[item.provider]}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-semibold text-slate-700">
                      {getTxTypeLabel(item.txType, lang)}
                    </span>
                    <span className="font-mono font-bold text-royal-900">
                      {formatTzs(item.amountTzs)}
                    </span>
                    {item.reference && (
                      <span className="font-mono text-[11px] text-slate-600">
                        Ref: {item.reference}
                      </span>
                    )}
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        item.status === 'POSTED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : item.status === 'IGNORED'
                          ? 'bg-slate-100 text-slate-600'
                          : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {item.status}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {item.receivedLine ? `SIM ${item.receivedLine} · ` : ''}
                    {branchNameById.get(item.branchId) || item.branchId} ·{' '}
                    {formatDateTime(item.createdAt)}
                    {item.errorNote ? ` · ${item.errorNote}` : ''}
                  </div>
                </div>

                {item.status === 'PENDING_REVIEW' && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleQuickPostInbox(item)}
                      className="min-h-[32px] px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                    >
                      {t('Kubali & Rekodi', 'Approve & Post')}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDismissInbox(item.id)}
                      className="min-h-[32px] px-2 rounded-lg border border-slate-200 text-slate-600 text-[11px] font-semibold cursor-pointer"
                    >
                      {t('Puuza', 'Ignore')}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
