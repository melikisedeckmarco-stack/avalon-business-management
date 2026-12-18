import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  KeyRound,
  Plus,
  PowerOff,
  RefreshCw,
  Router,
  Send,
  Settings2,
  ShieldAlert,
  Timer,
  Wifi,
} from 'lucide-react';
import type {
  HotspotPlan,
  HotspotRouter,
  HotspotRouterType,
  HotspotSession,
} from '../hotspotAndMessagingTypes.ts';
import type { Branch, UserAccount } from '../types.ts';
import { formatDateTime, formatTzs } from '../utils/formatters.ts';
import { sendDirectMessage } from '../utils/messagingClient.ts';

interface HotspotViewProps {
  user: UserAccount;
  branches: Branch[];
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
  isOffline: boolean;
  onOutboxUpdated?: () => void;
}

function formatCountdown(expiresAtIso: string, nowMs: number): {
  label: string;
  remainingMs: number;
  isExpiringSoon: boolean;
} {
  const targetMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(targetMs)) {
    return { label: '00:00:00', remainingMs: 0, isExpiringSoon: false };
  }
  const diff = Math.max(0, targetMs - nowMs);
  const totalSec = Math.floor(diff / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    label: `${pad(hrs)}:${pad(mins)}:${pad(secs)}`,
    remainingMs: diff,
    isExpiringSoon: diff > 0 && diff <= 15 * 60_000,
  };
}

export const HotspotView: React.FC<HotspotViewProps> = ({
  user,
  branches,
  authFetch,
  isOffline,
  onOutboxUpdated,
}) => {
  const [subTab, setSubTab] = useState<'SESSIONS' | 'SETUP'>('SESSIONS');
  const [routers, setRouters] = useState<HotspotRouter[]>([]);
  const [plans, setPlans] = useState<HotspotPlan[]>([]);
  const [sessions, setSessions] = useState<HotspotSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(
    null
  );

  // Issue voucher form state
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [selectedRouterId, setSelectedRouterId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerMac, setCustomerMac] = useState('');
  const [paymentMethod, setPaymentMethod] =
    useState<HotspotSession['paymentMethod']>('CASH');
  const [sendVoucherSms, setSendVoucherSms] = useState(true);
  const [issuing, setIssuing] = useState(false);

  // Filter sessions
  const [statusFilter, setStatusFilter] = useState<
    'ALL' | 'ACTIVE' | 'EXPIRED' | 'REVOKED'
  >('ALL');

  // Plan editor
  const [planName, setPlanName] = useState('');
  const [planMinutes, setPlanMinutes] = useState('120');
  const [planPrice, setPlanPrice] = useState('500');
  const [planSpeedMbps, setPlanSpeedMbps] = useState('3');
  const [savingPlan, setSavingPlan] = useState(false);

  // Router editor
  const [routerName, setRouterName] = useState('');
  const [routerType, setRouterType] = useState<HotspotRouterType>('HALOTEL_ROUTER');
  const [routerSsid, setRouterSsid] = useState('');
  const [routerIp, setRouterIp] = useState('192.168.1.1');
  const [routerBranchId, setRouterBranchId] = useState(user.branchId || '');
  const [routerNotes, setRouterNotes] = useState('');
  const [savingRouter, setSavingRouter] = useState(false);
  const [revealedRouterToken, setRevealedRouterToken] = useState<{
    routerId: string;
    routerName: string;
    token: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const canConfigure = user.role === 'OWNER' || user.role === 'MANAGER';
  const canTransact = user.role !== 'AUDITOR';

  const loadState = useCallback(async () => {
    if (isOffline) {
      setLoading(false);
      return;
    }
    try {
      const res = await authFetch('/api/hotspot/state');
      if (res.ok) {
        const data = (await res.json()) as {
          routers?: HotspotRouter[];
          plans?: HotspotPlan[];
          sessions?: HotspotSession[];
        };
        const rList = data.routers || [];
        const pList = data.plans || [];
        setRouters(rList);
        setPlans(pList);
        setSessions(data.sessions || []);
        setSelectedPlanId((prev) => prev || pList.find((p) => p.active)?.id || '');
        setSelectedRouterId((prev) => prev || rList.find((r) => r.active)?.id || '');
      }
    } catch {
      // Keep last known state
    } finally {
      setLoading(false);
    }
  }, [authFetch, isOffline]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  // 1-second live timer tick for countdowns + 15-second server expiry refresh
  useEffect(() => {
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    const poll = window.setInterval(() => {
      if (!isOffline && document.visibilityState === 'visible') {
        void loadState();
      }
    }, 15_000);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(poll);
    };
  }, [isOffline, loadState]);

  const activeSessions = useMemo(
    () =>
      sessions.filter(
        (s) => s.status === 'ACTIVE' && Date.parse(s.expiresAt) > nowMs
      ),
    [sessions, nowMs]
  );

  const dueToDisconnect = useMemo(
    () =>
      sessions.filter(
        (s) =>
          (s.status === 'EXPIRED' ||
            s.status === 'REVOKED' ||
            (s.status === 'ACTIVE' && Date.parse(s.expiresAt) <= nowMs)) &&
          !s.routerDisconnectSynced
      ),
    [sessions, nowMs]
  );

  const todayRevenueTzs = useMemo(() => {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    return sessions
      .filter((s) => s.startedAt.startsWith(todayPrefix))
      .reduce((acc, s) => acc + s.amountTzs, 0);
  }, [sessions]);

  const visibleSessions = useMemo(() => {
    return sessions.filter((s) => {
      const effectiveStatus =
        s.status === 'ACTIVE' && Date.parse(s.expiresAt) <= nowMs
          ? 'EXPIRED'
          : s.status;
      if (statusFilter === 'ALL') return true;
      return effectiveStatus === statusFilter;
    });
  }, [sessions, statusFilter, nowMs]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleIssueSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canTransact || isOffline) return;
    setFeedback(null);
    setIssuing(true);
    try {
      const res = await authFetch('/api/hotspot/sessions', {
        method: 'POST',
        body: JSON.stringify({
          planId: selectedPlanId,
          routerId: selectedRouterId || undefined,
          customerName: customerName.trim() || 'Mteja wa Wi-Fi',
          customerPhone: customerPhone.trim(),
          customerMac: customerMac.trim(),
          paymentMethod,
          sendVoucherSms: Boolean(sendVoucherSms && customerPhone.trim()),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        session?: HotspotSession;
        error?: string;
      };
      if (!res.ok || !data.session) {
        setFeedback({
          type: 'err',
          msg: data.error || 'Imeshindikana kutoa voucher ya Wi-Fi.',
        });
        return;
      }
      setSessions((prev) => [data.session!, ...prev]);
      setCustomerName('');
      setCustomerPhone('');
      setCustomerMac('');
      setFeedback({
        type: 'ok',
        msg: `Voucher ${data.session.voucherCode} (${data.session.planName}) imetolewa! Muda unaanza kuhesabu mara moja.`,
      });
      onOutboxUpdated?.();
    } catch {
      setFeedback({ type: 'err', msg: 'Hitilafu ya mtandao kuwasiliana na server.' });
    } finally {
      setIssuing(false);
    }
  };

  const handleExtendSession = async (session: HotspotSession) => {
    if (!canTransact || isOffline) return;
    const res = await authFetch(`/api/hotspot/sessions/${session.id}/extend`, {
      method: 'POST',
      body: JSON.stringify({ addMinutes: 120, addAmountTzs: 500 }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      session?: HotspotSession;
      error?: string;
    };
    if (!res.ok || !data.session) {
      setFeedback({
        type: 'err',
        msg: data.error || 'Imeshindwa kuongeza muda wa kifurushi.',
      });
      return;
    }
    setSessions((prev) =>
      prev.map((s) => (s.id === session.id ? data.session! : s))
    );
    setFeedback({
      type: 'ok',
      msg: `Masaa 2 (+TZS 500) yameongezwa kwa voucher ${session.voucherCode}.`,
    });
  };

  const handleRevokeSession = async (session: HotspotSession) => {
    if (!canTransact || isOffline) return;
    const res = await authFetch(`/api/hotspot/sessions/${session.id}/revoke`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Imekatwa na mhudumu kwenye AVALON Hotspot' }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      session?: HotspotSession;
      error?: string;
    };
    if (!res.ok || !data.session) {
      setFeedback({
        type: 'err',
        msg: data.error || 'Imeshindwa kukata kifurushi.',
      });
      return;
    }
    setSessions((prev) =>
      prev.map((s) => (s.id === session.id ? data.session! : s))
    );
    setFeedback({
      type: 'ok',
      msg: `Kifurushi ${session.voucherCode} kimekatwa rasmi (${data.session.customerMac || data.session.customerName}).`,
    });
  };

  const handleSendSessionMessage = async (
    session: HotspotSession,
    channel: 'SMS' | 'WHATSAPP'
  ) => {
    if (!session.customerPhone) {
      setFeedback({
        type: 'err',
        msg: 'Mteja huyu hana namba ya simu iliyojazwa.',
      });
      return;
    }
    const expStr = new Date(session.expiresAt).toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const result = await sendDirectMessage(authFetch, isOffline, {
      channel,
      recipient: session.customerPhone,
      subject: `AVALON Wi-Fi Voucher ${session.voucherCode}`,
      body:
        `AVALON WI-FI HOTSPOT\n` +
        `Voucher: ${session.voucherCode}\n` +
        `Kifurushi: ${session.planName} (${formatTzs(session.amountTzs)})\n` +
        `Muda unaisha: ${expStr}\n` +
        `Asante kwa kuchagua AVALON!`,
      relatedEntityType: 'HOTSPOT_SESSION',
      relatedEntityId: session.id,
      messageKind: 'HOTSPOT_VOUCHER',
    });
    setFeedback({ type: result.ok ? 'ok' : 'err', msg: result.notice });
    onOutboxUpdated?.();
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canConfigure || isOffline) return;
    setSavingPlan(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/hotspot/plans', {
        method: 'POST',
        body: JSON.stringify({
          name: planName.trim(),
          durationMinutes: Number(planMinutes),
          priceTzs: Number(planPrice),
          speedLimitMbps: Number(planSpeedMbps),
          active: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        plan?: HotspotPlan;
        error?: string;
      };
      if (!res.ok || !data.plan) {
        setFeedback({ type: 'err', msg: data.error || 'Imeshindwa kuhifadhi kifurushi.' });
        return;
      }
      setPlans((prev) => [...prev.filter((p) => p.id !== data.plan!.id), data.plan!]);
      setPlanName('');
      setFeedback({ type: 'ok', msg: `Kifurushi "${data.plan.name}" kimehifadhiwa.` });
    } finally {
      setSavingPlan(false);
    }
  };

  const handleSaveRouter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canConfigure || isOffline) return;
    setSavingRouter(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/hotspot/routers', {
        method: 'POST',
        body: JSON.stringify({
          name: routerName.trim(),
          routerType,
          ssid: routerSsid.trim(),
          branchId: routerBranchId || null,
          ipOrHost: routerIp.trim(),
          notes: routerNotes.trim(),
          rotateToken: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        router?: HotspotRouter;
        plainBridgeToken?: string | null;
        error?: string;
      };
      if (!res.ok || !data.router) {
        setFeedback({ type: 'err', msg: data.error || 'Imeshindwa kuongeza router.' });
        return;
      }
      setRouters((prev) => [data.router!, ...prev.filter((r) => r.id !== data.router!.id)]);
      setRouterName('');
      setRouterSsid('');
      setRouterNotes('');
      if (data.plainBridgeToken) {
        setRevealedRouterToken({
          routerId: data.router.id,
          routerName: data.router.name,
          token: data.plainBridgeToken,
        });
      }
      setFeedback({ type: 'ok', msg: `Router "${data.router.name}" imesajiliwa.` });
    } finally {
      setSavingRouter(false);
    }
  };

  const handleRotateRouterToken = async (router: HotspotRouter) => {
    if (!canConfigure || isOffline) return;
    const res = await authFetch('/api/hotspot/routers', {
      method: 'POST',
      body: JSON.stringify({
        id: router.id,
        name: router.name,
        routerType: router.routerType,
        ssid: router.ssid,
        branchId: router.branchId,
        ipOrHost: router.ipOrHost,
        notes: router.notes,
        active: router.active,
        rotateToken: true,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      router?: HotspotRouter;
      plainBridgeToken?: string | null;
    };
    if (res.ok && data.plainBridgeToken) {
      setRevealedRouterToken({
        routerId: router.id,
        routerName: router.name,
        token: data.plainBridgeToken,
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-amber-700">
            AVALON WI-FI HOTSPOT · HALOTEL ROUTER BILLING
          </p>
          <h1 className="font-display text-2xl font-bold text-royal-950 mt-0.5">
            Usimamizi wa Internet Hotspot &amp; Vifurushi
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            Uza vifurushi vya Wi-Fi (mfano Masaa 2 @ 500 TZS), fuatilia muda uliobaki sekunde kwa sekunde, na kata wanaomaliza muda.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
            <button
              type="button"
              onClick={() => setSubTab('SESSIONS')}
              className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold cursor-pointer ${
                subTab === 'SESSIONS'
                  ? 'bg-royal-900 text-white'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              Vifurushi Hai ({activeSessions.length})
            </button>
            {canConfigure && (
              <button
                type="button"
                onClick={() => setSubTab('SETUP')}
                className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  subTab === 'SETUP'
                    ? 'bg-royal-900 text-white'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                Router &amp; Bei
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => void loadState()}
            className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-royal-950 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Wateja Waliounganishwa</span>
            <Wifi className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-royal-950 tabular-nums">
            {activeSessions.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Active sessions sasa</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Mapato ya Leo (Hotspot)</span>
            <Timer className="w-4 h-4 text-royal-800" />
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-royal-950 tabular-nums">
            {formatTzs(todayRevenueTzs)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Mauzo ya voucher leo</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Muda Umeisha (Kata)</span>
            <AlertTriangle
              className={`w-4 h-4 ${
                dueToDisconnect.length > 0 ? 'text-red-600' : 'text-slate-400'
              }`}
            />
          </div>
          <div
            className={`mt-1.5 font-display text-2xl font-bold tabular-nums ${
              dueToDisconnect.length > 0 ? 'text-red-700' : 'text-royal-950'
            }`}
          >
            {dueToDisconnect.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Wanaosubiri kukatiwa mtandao
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Routers Zilizosajiliwa</span>
            <Router className="w-4 h-4 text-royal-800" />
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-royal-950 tabular-nums">
            {routers.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Halotel / Gateway nodes</div>
        </div>
      </div>

      {dueToDisconnect.length > 0 && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-red-900">
            <ShieldAlert className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <div>
              <strong>Tahadhari ya Kukata Internet:</strong> Wateja{' '}
              <strong>{dueToDisconnect.length}</strong> muda wao umekwisha! Kama unatumia
              Halotel SIM Router bila OpenWrt/MikroTik bridge, kata MAC/Device yao kwenye
              admin page ya Halotel Router (<span className="font-mono">192.168.1.1</span>)
              au tumia Auto-Sync script kwenye Router.
            </div>
          </div>
        </div>
      )}

      {feedback && (
        <div
          className={`rounded-xl px-4 py-3 text-xs font-medium border ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {subTab === 'SESSIONS' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Issue New Voucher / Connection */}
          {canTransact && (
            <form
              onSubmit={handleIssueSession}
              className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-5 space-y-4 self-start"
            >
              <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
                <Plus className="w-4 h-4 text-royal-900" />
                <h2 className="font-display text-base font-bold text-royal-950">
                  Unganisha Mteja / Uza Voucher
                </h2>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Chagua Kifurushi *
                </label>
                <div className="grid grid-cols-1 gap-2">
                  {plans
                    .filter((p) => p.active)
                    .map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSelectedPlanId(p.id)}
                        className={`min-h-[46px] px-3.5 py-2 rounded-xl border text-left flex items-center justify-between cursor-pointer transition-colors ${
                          selectedPlanId === p.id
                            ? 'bg-royal-900 border-royal-900 text-white'
                            : 'bg-white border-slate-200 text-royal-950 hover:border-royal-600'
                        }`}
                      >
                        <div>
                          <div className="text-xs font-bold">{p.name}</div>
                          <div
                            className={`text-[11px] ${
                              selectedPlanId === p.id ? 'text-blue-200' : 'text-slate-500'
                            }`}
                          >
                            Dakika {p.durationMinutes} · Hadi {p.speedLimitMbps} Mbps
                          </div>
                        </div>
                        <span className="font-mono text-xs font-bold tabular-nums">
                          {formatTzs(p.priceTzs)}
                        </span>
                      </button>
                    ))}
                </div>
              </div>

              {routers.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Router ya Wi-Fi
                  </label>
                  <select
                    value={selectedRouterId}
                    onChange={(e) => setSelectedRouterId(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs font-medium"
                  >
                    {routers.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} (SSID: {r.ssid})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Jina / Kifaa cha Mteja
                  </label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Mfano: Juma (Techno Camon)"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Namba ya Simu ya Mteja (hiari)
                  </label>
                  <input
                    type="tel"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="07XXXXXXXX"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    MAC Address ya Kifaa (hiari — kwa Auto-Cut)
                  </label>
                  <input
                    type="text"
                    value={customerMac}
                    onChange={(e) => setCustomerMac(e.target.value)}
                    placeholder="AA:BB:CC:11:22:33"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs uppercase"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Njia ya Malipo
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(['CASH', 'HALOPESA', 'MOBILE_MONEY', 'FREE'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPaymentMethod(m)}
                      className={`min-h-[38px] px-2.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                        paymentMethod === m
                          ? 'bg-amber-400 border-amber-400 text-royal-950'
                          : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      {m === 'CASH'
                        ? 'Cash'
                        : m === 'HALOPESA'
                        ? 'HaloPesa'
                        : m === 'MOBILE_MONEY'
                        ? 'M-Pesa / Mixx'
                        : 'Bure (Promo)'}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendVoucherSms}
                  onChange={(e) => setSendVoucherSms(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Tuma Voucher kwa SMS kupitia 0613601119</span>
              </label>

              <button
                type="submit"
                disabled={issuing || !selectedPlanId || isOffline}
                className="w-full min-h-[46px] px-4 rounded-xl bg-royal-900 hover:bg-royal-800 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Wifi className="w-4 h-4 text-amber-400" />
                <span>
                  {issuing ? 'Inafungua Kifurushi...' : 'Anzisha Muda & Toa Voucher'}
                </span>
              </button>
            </form>
          )}

          {/* Active & Expired Sessions Table */}
          <section
            className={`${
              canTransact ? 'lg:col-span-8' : 'lg:col-span-12'
            } bg-white border border-slate-200 rounded-2xl p-5 space-y-4`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <h2 className="font-display text-base font-bold text-royal-950">
                Wateja wa Hotspot &amp; Countdown Timer
              </h2>
              <div className="flex flex-wrap gap-1.5">
                {(['ALL', 'ACTIVE', 'EXPIRED', 'REVOKED'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      statusFilter === st
                        ? 'bg-royal-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {st === 'ALL'
                      ? 'Zote'
                      : st === 'ACTIVE'
                      ? 'Hai'
                      : st === 'EXPIRED'
                      ? 'Zimeisha'
                      : 'Zimekatwa'}
                  </button>
                ))}
              </div>
            </div>

            {visibleSessions.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                Hakuna wateja wa Hotspot katika kundi hili bado. Toa voucher ya kwanza upande wa kushoto.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleSessions.map((s) => {
                  const cd = formatCountdown(s.expiresAt, nowMs);
                  const isExpiredNow = s.status !== 'ACTIVE' || cd.remainingMs <= 0;
                  return (
                    <div
                      key={s.id}
                      className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-royal-950 bg-amber-100 border border-amber-300 px-2 py-0.5 rounded">
                            {s.voucherCode}
                          </span>
                          <span className="font-semibold text-sm text-royal-950 truncate">
                            {s.customerName}
                          </span>
                          <span
                            className={`text-[11px] font-bold px-2 py-0.5 rounded ${
                              s.status === 'REVOKED'
                                ? 'bg-slate-100 text-slate-700'
                                : isExpiredNow
                                ? 'bg-red-100 text-red-800'
                                : cd.isExpiringSoon
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {s.status === 'REVOKED'
                              ? 'IMEKATWA'
                              : isExpiredNow
                              ? 'MUDA UMEISHA'
                              : 'INAFANYA KAZI'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5">
                          <span>
                            {s.planName} · <strong>{formatTzs(s.amountTzs)}</strong> ({s.paymentMethod})
                          </span>
                          {s.customerPhone && (
                            <span className="font-mono">{s.customerPhone}</span>
                          )}
                          {s.customerMac && (
                            <span className="font-mono text-slate-500">
                              MAC: {s.customerMac}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          Imeanza: {formatDateTime(s.startedAt)} · Inaisha:{' '}
                          {formatDateTime(s.expiresAt)}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <div
                          className={`min-w-[92px] px-2.5 py-1.5 rounded-lg border text-center font-mono text-xs font-bold tabular-nums ${
                            isExpiredNow
                              ? 'bg-red-50 border-red-200 text-red-700'
                              : cd.isExpiringSoon
                              ? 'bg-amber-50 border-amber-300 text-amber-900'
                              : 'bg-slate-50 border-slate-200 text-royal-950'
                          }`}
                        >
                          <div className="text-[9px] font-sans font-normal uppercase text-slate-500">
                            Muda Baki
                          </div>
                          {isExpiredNow ? '00:00:00' : cd.label}
                        </div>

                        {canTransact && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleExtendSession(s)}
                              className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-royal-950 cursor-pointer"
                            >
                              +2h
                            </button>
                            {s.status === 'ACTIVE' && (
                              <button
                                type="button"
                                onClick={() => void handleRevokeSession(s)}
                                className="min-h-[38px] px-2.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-red-700 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <PowerOff className="w-3.5 h-3.5" />
                                <span>Kata</span>
                              </button>
                            )}
                            {s.customerPhone && (
                              <button
                                type="button"
                                onClick={() => void handleSendSessionMessage(s, 'SMS')}
                                title="Tuma Voucher kwa SMS moja kwa moja"
                                className="min-h-[38px] px-2.5 rounded-lg bg-royal-900 hover:bg-royal-800 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Send className="w-3 h-3 text-amber-300" />
                                <span>SMS</span>
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {subTab === 'SETUP' && canConfigure && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Plans Configuration */}
          <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <Clock className="w-4 h-4 text-royal-900" />
              <h2 className="font-display text-base font-bold text-royal-950">
                Vifurushi vya Hotspot (Packages)
              </h2>
            </div>

            <div className="divide-y divide-slate-100">
              {plans.map((p) => (
                <div key={p.id} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-bold text-royal-950">{p.name}</div>
                    <div className="text-slate-500">
                      Dakika {p.durationMinutes} · Kasi {p.speedLimitMbps} Mbps
                    </div>
                  </div>
                  <div className="font-mono font-bold text-royal-950 tabular-nums">
                    {formatTzs(p.priceTzs)}
                  </div>
                </div>
              ))}
            </div>

            <form onSubmit={handleSavePlan} className="pt-3 border-t border-slate-100 space-y-3">
              <div className="text-xs font-bold text-royal-950">Ongeza Kifurushi Kipya</div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  value={planName}
                  onChange={(e) => setPlanName(e.target.value)}
                  placeholder="Mfano: Masaa 2 Express"
                  className="col-span-2 h-10 px-3 rounded-xl border border-slate-300 text-xs"
                />
                <div>
                  <label className="block text-[11px] text-slate-600 mb-0.5">
                    Muda (Dakika)
                  </label>
                  <input
                    type="number"
                    min={5}
                    required
                    value={planMinutes}
                    onChange={(e) => setPlanMinutes(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-0.5">
                    Bei (TZS)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={planPrice}
                    onChange={(e) => setPlanPrice(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-0.5">
                    Kasi (Mbps)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={planSpeedMbps}
                    onChange={(e) => setPlanSpeedMbps(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={savingPlan}
                    className="w-full h-10 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-bold cursor-pointer"
                  >
                    {savingPlan ? 'Inahifadhi...' : '+ Hifadhi Kifurushi'}
                  </button>
                </div>
              </div>
            </form>
          </section>

          {/* Routers & Hardware Integration */}
          <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <Settings2 className="w-4 h-4 text-royal-900" />
              <h2 className="font-display text-base font-bold text-royal-950">
                Usajili wa Halotel Router &amp; Auto-Disconnect Bridge
              </h2>
            </div>

            <div className="rounded-xl bg-blue-50 border border-blue-200 p-3.5 text-xs text-royal-950 space-y-1.5 leading-relaxed">
              <div className="font-bold">Jinsi ya Kukata Internet Kiotomatiki Masaa 2 Yakiisha:</div>
              <p>
                1. <strong>Halotel SIM Router pekee:</strong> AVALON inahesabu muda na kutoa
                onyo hapa mara moja sekunde zinapoisha ili mhudumu akate MAC kwenye{' '}
                <span className="font-mono">192.168.1.1</span>.
              </p>
              <p>
                2. <strong>Kukata Kiotomatiki (Zero-Touch):</strong> Unganisha Halotel SIM
                Router kwenye <strong>MikroTik / OpenWrt Router</strong> (au PC ndogo ya
                dukani) inayovuta{' '}
                <span className="font-mono bg-white px-1 rounded">
                  POST /api/hotspot/router-sync
                </span>{' '}
                kila sekunde 15 — muda ukiisha inamkata mteja kiotomatiki bila kugusa simu.
              </p>
            </div>

            {revealedRouterToken && (
              <div className="rounded-xl bg-amber-50 border border-amber-300 p-3.5 space-y-2 text-xs">
                <div className="font-bold text-amber-950">
                  Bridge Token kwa Router &quot;{revealedRouterToken.routerName}&quot; (Hifadhi sasa):
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 bg-white border border-amber-200 px-2.5 py-1.5 rounded font-mono text-[11px] break-all">
                    {revealedRouterToken.token}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyText('rtok', revealedRouterToken.token)}
                    className="min-h-[34px] px-2.5 rounded-lg bg-royal-900 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedKey === 'rtok' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>Copy</span>
                  </button>
                </div>
                <div className="text-[11px] font-mono text-slate-700 bg-white/70 p-2 rounded">
                  POST {typeof window !== 'undefined' ? window.location.origin : ''}/api/hotspot/router-sync
                  <br />
                  Header: Authorization: Bearer {revealedRouterToken.token}
                  <br />
                  Body: {'{"routerId":"'}{revealedRouterToken.routerId}{'"}'}
                </div>
              </div>
            )}

            <div className="divide-y divide-slate-100">
              {routers.map((r) => (
                <div key={r.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-bold text-royal-950">
                      {r.name} · <span className="font-mono">{r.ssid}</span>
                    </div>
                    <div className="text-slate-500">
                      {r.routerType.replace('_', ' ')} · {r.ipOrHost || '192.168.1.1'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRotateRouterToken(r)}
                    className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-royal-900 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Sync Token</span>
                  </button>
                </div>
              ))}
            </div>

            <form onSubmit={handleSaveRouter} className="pt-3 border-t border-slate-100 space-y-3">
              <div className="text-xs font-bold text-royal-950">Ongeza Halotel / Hotspot Router</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  value={routerName}
                  onChange={(e) => setRouterName(e.target.value)}
                  placeholder="Jina la Router (mf. Halotel Duka Kuu)"
                  className="h-10 px-3 rounded-xl border border-slate-300 text-xs"
                />
                <input
                  type="text"
                  required
                  value={routerSsid}
                  onChange={(e) => setRouterSsid(e.target.value)}
                  placeholder="Wi-Fi SSID (mf. AVALON-WIFI)"
                  className="h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                />
                <select
                  value={routerType}
                  onChange={(e) => setRouterType(e.target.value as HotspotRouterType)}
                  className="h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs"
                >
                  <option value="HALOTEL_ROUTER">Halotel 4G/Pocket Router</option>
                  <option value="OPENWRT">OpenWrt Auto-Disconnect Gateway</option>
                  <option value="MIKROTIK">MikroTik RouterOS Hotspot</option>
                  <option value="MANUAL_GATEWAY">Manual / Local Bridge</option>
                </select>
                <input
                  type="text"
                  value={routerIp}
                  onChange={(e) => setRouterIp(e.target.value)}
                  placeholder="IP ya Router (192.168.1.1)"
                  className="h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                />
                {branches.length > 0 && (
                  <select
                    value={routerBranchId}
                    onChange={(e) => setRouterBranchId(e.target.value)}
                    className="sm:col-span-2 h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs"
                  >
                    <option value="">Tawi Lolote</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.code})
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <button
                type="submit"
                disabled={savingRouter}
                className="w-full h-10 rounded-xl bg-royal-900 hover:bg-royal-800 text-white text-xs font-bold cursor-pointer"
              >
                {savingRouter ? 'Inasajili...' : '+ Sajili Router'}
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
};
