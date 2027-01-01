import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  Clock,
  Copy,
  FileDown,
  KeyRound,
  Layers,
  Lock,
  Pencil,
  Plus,
  PowerOff,
  Printer,
  RefreshCw,
  Router,
  Search,
  Send,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Terminal,
  Ticket,
  Timer,
  Trash2,
  Unlink,
  UserCheck,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import type {
  HotspotPlan,
  HotspotRouter,
  HotspotRouterType,
  HotspotSecurityAlert,
  HotspotSecuritySettings,
  HotspotSession,
  HotspotVoucherApplication,
} from '../hotspotAndMessagingTypes.ts';
import type { Branch, UserAccount } from '../types.ts';
import { formatDateTime, formatTzs } from '../utils/formatters.ts';
import {
  HOTSPOT_BUDGET_SCENARIOS,
  HOTSPOT_SITE_KIT_ITEMS,
  downloadHotspotSiteKitPdf,
} from '../utils/hotspotSiteKitPdf.ts';
import { sendDirectMessage } from '../utils/messagingClient.ts';
import { generateHotspotVoucherReceiptMedia } from '../utils/receiptMedia.ts';
import { loadUiSubState, saveUiSubState } from '../utils/storage.ts';
import { useLanguage } from '../i18n.tsx';
import { ConfirmDeleteModal } from './ConfirmDeleteModal.tsx';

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

function buildMikrotikAutoSetupScript(params: {
  serverOrigin: string;
  routerId: string;
  ssid: string;
  token: string;
  syncIntervalSec?: number;
}): string {
  const cleanOrigin = params.serverOrigin.trim().replace(/\/+$/, '') || 'https://YOUR-AVALON-URL';
  let serverHost = 'YOUR-AVALON-URL';
  try {
    serverHost = new URL(cleanOrigin).hostname;
  } catch {
    serverHost = cleanOrigin.replace(/^https?:\/\//i, '').split('/')[0] || 'YOUR-AVALON-URL';
  }
  const safeSsid = params.ssid.replace(/"/g, '').trim() || 'AVALON-WIFI';
  const interval = Math.max(5, Math.min(300, params.syncIntervalSec || 15));
  const portalRedirectUrl = `${cleanOrigin}/wifi?router=${params.routerId}&mac=$(mac)&ip=$(ip)&ssid=${encodeURIComponent(safeSsid)}`;
  const syncUrl = `${cleanOrigin}/api/hotspot/mikrotik-sync?routerId=${params.routerId}`;
  const loginHtml = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=${portalRedirectUrl}"></head><body>Redirecting to Avalon Wi-Fi...</body></html>`;

  return [
    `# ====================================================================`,
    `# AVALON WI-FI · MIKROTIK ZERO-TOUCH SETUP SCRIPT (RouterOS v6 & v7)`,
    `# Router ID: ${params.routerId} | Wi-Fi SSID: ${safeSsid}`,
    `# Includes: Walled Garden + Captive Redirect + Speed Profiles + Auto-Cut`,
    `# ====================================================================`,
    ``,
    `# 1. Ruhusu wateja kufungua ukurasa wa Avalon (/wifi) kabla ya kulipa (Walled Garden)`,
    `:do { /ip hotspot walled-garden remove [find comment="avalon-portal"] } on-error={}`,
    `/ip hotspot walled-garden add dst-host="${serverHost}" action=allow comment="avalon-portal"`,
    `:do { /ip hotspot walled-garden ip remove [find comment="avalon-portal"] } on-error={}`,
    `/ip hotspot walled-garden ip add dst-host="${serverHost}" action=accept comment="avalon-portal"`,
    ``,
    `# 2. Elekeza mteja moja kwa moja kwenye /wifi akibonyeza Wi-Fi ya ${safeSsid}`,
    `:do { /file set "hotspot/login.html" contents="${loginHtml.replace(/"/g, '\\"')}" } on-error={}`,
    `:do { /file set "flash/hotspot/login.html" contents="${loginHtml.replace(/"/g, '\\"')}" } on-error={}`,
    ``,
    `# 3. Sensor ya kasi, vocha na kukata intaneti kila sekunde ${interval}`,
    `:do { /system script remove [find name="avalon-wifi-sync"] } on-error={}`,
    `/system script add name="avalon-wifi-sync" policy=read,write,test source=":local act [:len [/ip hotspot active find]]; :local up [/system resource get uptime]; :local mdl [/system resource get board-name]; :do { /tool fetch url=\\"${syncUrl}&activeCount=\$act&uptime=\$up&model=\$mdl\\" http-header-field=\\"Authorization: Bearer ${params.token}\\" dst-path=avalon-sync.rsc; /import file-name=avalon-sync.rsc } on-error={}"`,
    `:do { /system scheduler remove [find name="avalon-wifi-sync-${interval}s"] } on-error={}`,
    `/system scheduler add name="avalon-wifi-sync-${interval}s" interval=${interval}s on-event="/system script run avalon-wifi-sync"`,
    ``,
    `# 4. Jaribu kuwasiliana na Avalon server mara moja sasa`,
    `/system script run avalon-wifi-sync`,
    `:put "AVALON WI-FI SYNC TAYARI!"`,
  ].join('\n');
}

function buildOpenwrtAutoSetupScript(params: {
  serverOrigin: string;
  routerId: string;
  token: string;
}): string {
  const cleanOrigin = params.serverOrigin.trim().replace(/\/+$/, '') || 'https://YOUR-AVALON-URL';
  const syncEndpoint = `${cleanOrigin}/api/hotspot/router-sync`;
  return [
    `#!/bin/sh`,
    `# ====================================================================`,
    `# AVALON WI-FI · OPENWRT / OPENNDS / COOVACHILLI AUTO-SYNC AGENT`,
    `# Save as /usr/bin/avalon-sync.sh && chmod +x /usr/bin/avalon-sync.sh`,
    `# Cron: * * * * * /usr/bin/avalon-sync.sh (au every 15s loop)`,
    `# ====================================================================`,
    `SERVER_SYNC="${syncEndpoint}"`,
    `ROUTER_ID="${params.routerId}"`,
    `TOKEN="${params.token}"`,
    ``,
    `RESP=$(curl -sS -X POST "$SERVER_SYNC" \\`,
    `  -H "Authorization: Bearer $TOKEN" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d "{\\"routerId\\":\\"$ROUTER_ID\\",\\"uptime\\":\\"$(uptime | cut -d',' -f1)\\",\\"model\\":\\"$(cat /tmp/sysinfo/model 2>/dev/null || echo OpenWrt)\\"}")`,
    ``,
    `# Drop expired/revoked MACs from opennds / iptables`,
    `echo "$RESP" | grep -oE '([0-9A-F]{2}:){5}[0-9A-F]{2}' | while read -r MAC; do`,
    `  echo "$RESP" | grep -q "\\"disconnectList\\".*$MAC" && ndsctl deauth "$MAC" 2>/dev/null || true`,
    `done`,
    `echo "Synced with Avalon Wi-Fi at $(date)"`,
  ].join('\n');
}

function formatRouterTelemetryAge(lastSyncedAt: string | null | undefined, nowMs: number, intervalSec = 15): {
  status: 'ONLINE' | 'DELAYED' | 'OFFLINE' | 'NEVER';
  ageSec: number | null;
  labelSw: string;
  labelEn: string;
} {
  if (!lastSyncedAt) {
    return { status: 'NEVER', ageSec: null, labelSw: 'Haijaunganishwa bado', labelEn: 'Not synced yet' };
  }
  const ts = Date.parse(lastSyncedAt);
  if (!Number.isFinite(ts)) {
    return { status: 'NEVER', ageSec: null, labelSw: 'Haijaunganishwa bado', labelEn: 'Not synced yet' };
  }
  const ageSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  const ageText =
    ageSec < 60
      ? `${ageSec}s`
      : ageSec < 3600
      ? `${Math.floor(ageSec / 60)}m`
      : `${Math.floor(ageSec / 3600)}h`;
  if (ageSec <= Math.max(60, intervalSec * 3)) {
    return {
      status: 'ONLINE',
      ageSec,
      labelSw: `Imeunganishwa · ${ageText} zilizopita`,
      labelEn: `Online · ${ageText} ago`,
    };
  }
  if (ageSec <= 300) {
    return {
      status: 'DELAYED',
      ageSec,
      labelSw: `Imechelewa · ${ageText} zilizopita`,
      labelEn: `Delayed · ${ageText} ago`,
    };
  }
  return {
    status: 'OFFLINE',
    ageSec,
    labelSw: `Haipo hewani · ${ageText} zilizopita`,
    labelEn: `Offline · ${ageText} ago`,
  };
}

export const HotspotView: React.FC<HotspotViewProps> = ({
  user,
  branches,
  authFetch,
  isOffline,
  onOutboxUpdated,
}) => {
  const { lang, t } = useLanguage();
  const hotspotUiKey = `hotspot_ui:${user.id}`;
  const [subTab, setSubTab] = useState<'SESSIONS' | 'APPLIED' | 'SETUP'>(() => {
    const saved = loadUiSubState<{ subTab?: string }>(hotspotUiKey, {});
    return saved.subTab === 'APPLIED' || saved.subTab === 'SETUP' ? saved.subTab : 'SESSIONS';
  });
  const [kitSiteCount, setKitSiteCount] = useState<number>(1);
  const [kitIncludeUps, setKitIncludeUps] = useState<boolean>(true);
  const [routers, setRouters] = useState<HotspotRouter[]>([]);
  const [plans, setPlans] = useState<HotspotPlan[]>([]);
  const [sessions, setSessions] = useState<HotspotSession[]>([]);
  const [applications, setApplications] = useState<HotspotVoucherApplication[]>([]);
  const [appSearch, setAppSearch] = useState('');
  const [processingAppId, setProcessingAppId] = useState<string | null>(null);
  const [lastApprovedBanner, setLastApprovedBanner] = useState<{
    application: HotspotVoucherApplication;
    session: HotspotSession;
  } | null>(null);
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
  >(() => {
    const saved = loadUiSubState<{ statusFilter?: string }>(hotspotUiKey, {});
    return saved.statusFilter === 'ACTIVE' ||
      saved.statusFilter === 'EXPIRED' ||
      saved.statusFilter === 'REVOKED'
      ? saved.statusFilter
      : 'ALL';
  });

  useEffect(() => {
    saveUiSubState(hotspotUiKey, { subTab, statusFilter });
  }, [hotspotUiKey, subTab, statusFilter]);

  // Plan editor
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [planEditModalOpen, setPlanEditModalOpen] = useState(false);
  const [planName, setPlanName] = useState('');
  const [planMinutes, setPlanMinutes] = useState('120');
  const [planPrice, setPlanPrice] = useState('500');
  const [planSpeedMbps, setPlanSpeedMbps] = useState('3');
  const [planDataCapMb, setPlanDataCapMb] = useState('0');
  const [planActive, setPlanActive] = useState(true);
  const [savingPlan, setSavingPlan] = useState(false);

  // Router editor
  const [editingRouterId, setEditingRouterId] = useState<string | null>(null);
  const [routerName, setRouterName] = useState('');
  const [routerType, setRouterType] = useState<HotspotRouterType>('MIKROTIK');
  const [routerSsid, setRouterSsid] = useState('');
  const [routerIp, setRouterIp] = useState('192.168.1.1');
  const [routerControlUrl, setRouterControlUrl] = useState('');
  const [routerSyncInterval, setRouterSyncInterval] = useState('15');
  const [routerStrictMac, setRouterStrictMac] = useState(true);
  const [routerBranchId, setRouterBranchId] = useState(user.branchId || '');
  const [routerNotes, setRouterNotes] = useState('');
  const [savingRouter, setSavingRouter] = useState(false);
  const [testingRouterId, setTestingRouterId] = useState<string | null>(null);
  const [routerDiagnostics, setRouterDiagnostics] = useState<Record<string, {
    healthStatus: string;
    lastSyncedAt: string | null;
    secondsSinceLastSync: number | null;
    lastSyncIp: string | null;
    lastSyncSource: string | null;
    lastActiveCount: number;
    activeSessionsCount: number;
    pendingDisconnectsCount: number;
    webhookCheck: { attempted: boolean; ok: boolean; detail: string };
  }>>({});
  const [revealedRouterToken, setRevealedRouterToken] = useState<{
    routerId: string;
    routerName: string;
    ssid: string;
    token: string;
  } | null>(null);
  const [routerPlainTokens, setRouterPlainTokens] = useState<Record<string, string>>({});
  const [scriptModalRouter, setScriptModalRouter] = useState<HotspotRouter | null>(null);
  const [scriptTab, setScriptTab] = useState<'MIKROTIK' | 'OPENWRT' | 'OMADA_API'>('MIKROTIK');
  const [scriptServerOrigin, setScriptServerOrigin] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.origin : 'https://avalon.example.com'
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Batch voucher cards & session search
  const [sessionSearch, setSessionSearch] = useState('');
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchCount, setBatchCount] = useState('10');
  const [batchLabelPrefix, setBatchLabelPrefix] = useState('Avalon Card');
  const [batchPaymentMethod, setBatchPaymentMethod] = useState<HotspotSession['paymentMethod']>('CASH');
  const [creatingBatch, setCreatingBatch] = useState(false);
  const [printBatchSessions, setPrintBatchSessions] = useState<HotspotSession[] | null>(null);
  const [resettingMacId, setResettingMacId] = useState<string | null>(null);

  const canConfigure = user.role === 'OWNER' || user.role === 'MANAGER';
  const canTransact = user.role !== 'AUDITOR';
  const canDelete = user.role === 'OWNER';
  const [pendingDelete, setPendingDelete] = useState<{
    kind: 'SESSION' | 'PLAN' | 'ROUTER' | 'APPLICATION';
    id: string;
    label: string;
  } | null>(null);
  const [pendingBulkDelete, setPendingBulkDelete] = useState<{
    kind: 'SESSION' | 'PLAN' | 'APPLICATION';
    ids: string[];
    label: string;
  } | null>(null);
  const [selectedSessionIds, setSelectedSessionIds] = useState<string[]>([]);
  const [selectedAppIds, setSelectedAppIds] = useState<string[]>([]);
  const [selectedPlanIds, setSelectedPlanIds] = useState<string[]>([]);
  const [deletingItem, setDeletingItem] = useState(false);
  const [printVoucher, setPrintVoucher] = useState<HotspotSession | null>(null);
  const [securityAlerts, setSecurityAlerts] = useState<HotspotSecurityAlert[]>([]);
  const [securitySettings, setSecuritySettings] = useState<HotspotSecuritySettings | null>(null);
  const [savingSecSettings, setSavingSecSettings] = useState(false);
  const [resolvingAlertId, setResolvingAlertId] = useState<string | null>(null);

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
          applications?: HotspotVoucherApplication[];
          securityAlerts?: HotspotSecurityAlert[];
          securitySettings?: HotspotSecuritySettings;
        };
        const rList = data.routers || [];
        const pList = data.plans || [];
        setRouters(rList);
        setPlans(pList);
        setSessions(data.sessions || []);
        setApplications(data.applications || []);
        if (Array.isArray(data.securityAlerts)) setSecurityAlerts(data.securityAlerts);
        if (data.securitySettings) setSecuritySettings(data.securitySettings);
        setSelectedPlanId((prev) =>
          prev && pList.some((p) => p.id === prev)
            ? prev
            : pList.find((p) => p.active)?.id || ''
        );
        setSelectedRouterId((prev) =>
          prev && rList.some((r) => r.id === prev)
            ? prev
            : rList.find((r) => r.active)?.id || ''
        );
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

  useEffect(() => {
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    const poll = window.setInterval(() => {
      if (!isOffline && document.visibilityState === 'visible') {
        void loadState();
      }
    }, 45_000);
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
    const q = sessionSearch.trim().toLowerCase();
    return sessions.filter((s) => {
      const effectiveStatus =
        s.status === 'ACTIVE' && Date.parse(s.expiresAt) <= nowMs
          ? 'EXPIRED'
          : s.status;
      if (statusFilter !== 'ALL' && effectiveStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        s.voucherCode.toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q) ||
        s.customerPhone.toLowerCase().includes(q) ||
        s.customerMac.toLowerCase().includes(q) ||
        s.planName.toLowerCase().includes(q)
      );
    });
  }, [sessions, statusFilter, nowMs, sessionSearch]);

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
        promoSpinToken?: { promoCode: string; tokenAmountTzs: number } | null;
        error?: string;
      };
      if (!res.ok || !data.session) {
        setFeedback({
          type: 'err',
          msg: data.error || t('Imeshindikana kutoa voucher ya Wi-Fi.', 'Could not issue Wi-Fi voucher.'),
        });
        return;
      }
      setSessions((prev) => [data.session!, ...prev]);
      setCustomerName('');
      setCustomerPhone('');
      setCustomerMac('');
      const promoInfo = data.promoSpinToken
        ? ` | Promo Spin Token (BURE): ${data.promoSpinToken.promoCode} (${formatTzs(data.promoSpinToken.tokenAmountTzs)})`
        : '';
      setFeedback({
        type: 'ok',
        msg: t(
          `Voucher ${data.session.voucherCode} (${data.session.planName}) imetolewa! Muda unaanza kuhesabu mara moja.${promoInfo}`,
          `Voucher ${data.session.voucherCode} (${data.session.planName}) issued! Timer starts immediately.${promoInfo}`
        ),
      });
      onOutboxUpdated?.();
    } catch {
      setFeedback({ type: 'err', msg: t('Hitilafu ya mtandao kuwasiliana na server.', 'Network error reaching server.') });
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
        msg: data.error || t('Imeshindwa kuongeza muda wa kifurushi.', 'Could not extend session.'),
      });
      return;
    }
    setSessions((prev) =>
      prev.map((s) => (s.id === session.id ? data.session! : s))
    );
    setFeedback({
      type: 'ok',
      msg: t(
        `Masaa 2 (+TZS 500) yameongezwa kwa voucher ${session.voucherCode}.`,
        `Added 2 hours (+TZS 500) to voucher ${session.voucherCode}.`
      ),
    });
  };

  const handleRevokeSession = async (session: HotspotSession) => {
    if (!canTransact || isOffline) return;
    const res = await authFetch(`/api/hotspot/sessions/${session.id}/revoke`, {
      method: 'POST',
      body: JSON.stringify({ reason: t('Imekatwa na mhudumu kwenye AVALON Hotspot', 'Disconnected by operator on AVALON Hotspot') }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      session?: HotspotSession;
      error?: string;
    };
    if (!res.ok || !data.session) {
      setFeedback({
        type: 'err',
        msg: data.error || t('Imeshindwa kukata kifurushi.', 'Could not disconnect session.'),
      });
      return;
    }
    setSessions((prev) =>
      prev.map((s) => (s.id === session.id ? data.session! : s))
    );
    setFeedback({
      type: 'ok',
      msg: t(
        `Kifurushi ${session.voucherCode} kimekatwa rasmi (${data.session.customerMac || data.session.customerName}).`,
        `Voucher ${session.voucherCode} disconnected (${data.session.customerMac || data.session.customerName}).`
      ),
    });
  };

  const handleResetSessionMac = async (session: HotspotSession) => {
    if (!canConfigure || isOffline) return;
    setResettingMacId(session.id);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/hotspot/sessions/${session.id}/reset-mac`, {
        method: 'POST',
        body: JSON.stringify({
          reason: t('Kifaa kimebadilishwa na msimamizi', 'Device MAC unbound by supervisor'),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        session?: HotspotSession;
        previousMac?: string;
        error?: string;
      };
      if (!res.ok || !data.session) {
        setFeedback({
          type: 'err',
          msg: data.error || t('Imeshindwa kufungua MAC ya vocha.', 'Could not reset device MAC.'),
        });
        return;
      }
      setSessions((prev) => prev.map((s) => (s.id === session.id ? data.session! : s)));
      setFeedback({
        type: 'ok',
        msg: t(
          `MAC ${data.previousMac || ''} imeondolewa kwenye vocha ${session.voucherCode}. Kifaa kipya kinaweza kuunganishwa sasa.`,
          `MAC ${data.previousMac || ''} unbound from voucher ${session.voucherCode}. Ready for customer's new device.`
        ),
      });
    } finally {
      setResettingMacId(null);
    }
  };

  const handleCreateVoucherBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canTransact || isOffline || !selectedPlanId) return;
    setCreatingBatch(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/hotspot/sessions/batch', {
        method: 'POST',
        body: JSON.stringify({
          planId: selectedPlanId,
          routerId: selectedRouterId || undefined,
          count: Math.max(2, Math.min(50, Number(batchCount) || 10)),
          paymentMethod: batchPaymentMethod,
          labelPrefix: batchLabelPrefix.trim() || 'Avalon Card',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        batchId?: string;
        sessions?: HotspotSession[];
        error?: string;
      };
      if (!res.ok || !data.sessions) {
        setFeedback({
          type: 'err',
          msg: data.error || t('Imeshindwa kutengeneza batch ya vocha.', 'Could not create voucher batch.'),
        });
        return;
      }
      setSessions((prev) => [...data.sessions!, ...prev]);
      setPrintVoucher(null);
      setPrintBatchSessions(data.sessions);
      setBatchModalOpen(false);
      setFeedback({
        type: 'ok',
        msg: t(
          `Vocha ${data.sessions.length} zimetengenezwa (Batch ${data.batchId}). Bonyeza Print Cards kuchapisha kadi!`,
          `Generated ${data.sessions.length} voucher cards (Batch ${data.batchId}). Ready to print!`
        ),
      });
    } finally {
      setCreatingBatch(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!canDelete || isOffline || !pendingDelete) return;
    setDeletingItem(true);
    try {
      const endpoint =
        pendingDelete.kind === 'SESSION'
          ? `/api/hotspot/sessions/${pendingDelete.id}`
          : pendingDelete.kind === 'PLAN'
          ? `/api/hotspot/plans/${pendingDelete.id}`
          : pendingDelete.kind === 'APPLICATION'
          ? `/api/hotspot/applications/${pendingDelete.id}`
          : `/api/hotspot/routers/${pendingDelete.id}`;
      const res = await authFetch(endpoint, { method: 'DELETE' });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setFeedback({
          type: 'err',
          msg: data.error || t('Imeshindikana kufuta rekodi.', 'Could not delete record.'),
        });
        return;
      }
      if (pendingDelete.kind === 'SESSION') {
        setSessions((prev) => prev.filter((s) => s.id !== pendingDelete.id));
        setSelectedSessionIds((prev) => prev.filter((id) => id !== pendingDelete.id));
      } else if (pendingDelete.kind === 'PLAN') {
        setPlans((prev) => prev.filter((p) => p.id !== pendingDelete.id));
        setSelectedPlanIds((prev) => prev.filter((id) => id !== pendingDelete.id));
      } else if (pendingDelete.kind === 'APPLICATION') {
        setApplications((prev) => prev.filter((a) => a.id !== pendingDelete.id));
        setSelectedAppIds((prev) => prev.filter((id) => id !== pendingDelete.id));
      } else {
        setRouters((prev) => prev.filter((r) => r.id !== pendingDelete.id));
      }
      setFeedback({
        type: 'ok',
        msg: t(
          `"${pendingDelete.label}" imefutwa kabisa kwenye mfumo.`,
          `"${pendingDelete.label}" has been permanently deleted.`
        ),
      });
      setPendingDelete(null);
    } finally {
      setDeletingItem(false);
    }
  };

  const handleConfirmBulkDelete = async () => {
    if (!canDelete || isOffline || !pendingBulkDelete || pendingBulkDelete.ids.length === 0) return;
    setDeletingItem(true);
    try {
      const endpoint =
        pendingBulkDelete.kind === 'SESSION'
          ? '/api/hotspot/sessions/bulk-delete'
          : pendingBulkDelete.kind === 'APPLICATION'
          ? '/api/hotspot/applications/bulk-delete'
          : '/api/hotspot/plans/bulk-delete';
      const res = await authFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify({ ids: pendingBulkDelete.ids }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        deletedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setFeedback({
          type: 'err',
          msg: data.error || t('Imeshindikana kufuta rekodi zilizochaguliwa.', 'Could not delete selected records.'),
        });
        return;
      }
      const deletedSet = new Set(pendingBulkDelete.ids);
      if (pendingBulkDelete.kind === 'SESSION') {
        setSessions((prev) => prev.filter((s) => !deletedSet.has(s.id)));
        setSelectedSessionIds((prev) => prev.filter((id) => !deletedSet.has(id)));
      } else if (pendingBulkDelete.kind === 'APPLICATION') {
        setApplications((prev) => prev.filter((a) => !deletedSet.has(a.id)));
        setSelectedAppIds((prev) => prev.filter((id) => !deletedSet.has(id)));
      } else {
        setPlans((prev) => prev.filter((p) => !deletedSet.has(p.id)));
        setSelectedPlanIds((prev) => prev.filter((id) => !deletedSet.has(id)));
      }
      setFeedback({
        type: 'ok',
        msg: t(
          `Rekodi ${data.deletedCount ?? pendingBulkDelete.ids.length} zimefutwa kabisa kwa pamoja.`,
          `Permanently deleted ${data.deletedCount ?? pendingBulkDelete.ids.length} selected record(s).`
        ),
      });
      setPendingBulkDelete(null);
    } finally {
      setDeletingItem(false);
    }
  };

  const pendingApplications = useMemo(
    () => applications.filter((a) => a.status === 'PENDING'),
    [applications]
  );

  const filteredApplications = useMemo(() => {
    const q = appSearch.trim().toLowerCase();
    return applications.filter((a) => {
      if (!q) return true;
      return (
        a.customerName.toLowerCase().includes(q) ||
        a.customerPhone.toLowerCase().includes(q) ||
        a.applicationCode.toLowerCase().includes(q) ||
        a.deviceType.toLowerCase().includes(q) ||
        (a.voucherCodeIssued || '').toLowerCase().includes(q)
      );
    });
  }, [applications, appSearch]);

  const visibleAppIds = useMemo(() => filteredApplications.map((a) => a.id), [filteredApplications]);
  const selectedVisibleAppIds = useMemo(() => {
    const allowed = new Set(visibleAppIds);
    return selectedAppIds.filter((id) => allowed.has(id));
  }, [selectedAppIds, visibleAppIds]);
  const allAppsMarked =
    visibleAppIds.length > 0 && selectedVisibleAppIds.length === visibleAppIds.length;

  const visibleSessionIds = useMemo(() => visibleSessions.map((s) => s.id), [visibleSessions]);
  const selectedVisibleSessionIds = useMemo(() => {
    const allowed = new Set(visibleSessionIds);
    return selectedSessionIds.filter((id) => allowed.has(id));
  }, [selectedSessionIds, visibleSessionIds]);
  const allSessionsMarked =
    visibleSessionIds.length > 0 && selectedVisibleSessionIds.length === visibleSessionIds.length;
  const expiredOrRevokedSessionIds = useMemo(
    () =>
      visibleSessions
        .filter((s) => s.status !== 'ACTIVE' || Date.parse(s.expiresAt) <= nowMs)
        .map((s) => s.id),
    [visibleSessions, nowMs]
  );

  const visiblePlanIds = useMemo(() => plans.map((p) => p.id), [plans]);
  const selectedVisiblePlanIds = useMemo(() => {
    const allowed = new Set(visiblePlanIds);
    return selectedPlanIds.filter((id) => allowed.has(id));
  }, [plans, selectedPlanIds, visiblePlanIds]);
  const allPlansMarked =
    visiblePlanIds.length > 0 && selectedVisiblePlanIds.length === visiblePlanIds.length;

  const handleApproveApplication = async (appItem: HotspotVoucherApplication) => {
    if (!canTransact || isOffline) return;
    setProcessingAppId(appItem.id);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/hotspot/applications/${appItem.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({ routerId: selectedRouterId || appItem.routerId || undefined }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        application?: HotspotVoucherApplication;
        session?: HotspotSession;
        promoSpinToken?: { promoCode: string; tokenAmountTzs: number } | null;
        error?: string;
      };
      if (!res.ok || !data.application || !data.session) {
        setFeedback({
          type: 'err',
          msg: data.error || t('Imeshindwa kuthibitisha ombi.', 'Could not approve application.'),
        });
        return;
      }
      setApplications((prev) =>
        prev.map((a) => (a.id === data.application!.id ? data.application! : a))
      );
      setSessions((prev) => [data.session!, ...prev]);
      setLastApprovedBanner({ application: data.application, session: data.session });
      const promoText = data.promoSpinToken
        ? ` | Promo Spin Token: ${data.promoSpinToken.promoCode} (${formatTzs(data.promoSpinToken.tokenAmountTzs)})`
        : '';
      setFeedback({
        type: 'ok',
        msg: t(
          `Vocha ${data.session.voucherCode} imetolewa kwa ${appItem.customerName} na SMS imetumwa kwa ${appItem.customerPhone}!${promoText}`,
          `Voucher ${data.session.voucherCode} issued to ${appItem.customerName} and SMS dispatched to ${appItem.customerPhone}!${promoText}`
        ),
      });
      onOutboxUpdated?.();
    } finally {
      setProcessingAppId(null);
    }
  };

  const handleRejectApplication = async (appItem: HotspotVoucherApplication) => {
    if (!canTransact || isOffline) return;
    setProcessingAppId(appItem.id);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/hotspot/applications/${appItem.id}/reject`, {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as {
        application?: HotspotVoucherApplication;
        error?: string;
      };
      if (!res.ok || !data.application) {
        setFeedback({
          type: 'err',
          msg: data.error || t('Imeshindwa kukataa ombi.', 'Could not reject application.'),
        });
        return;
      }
      setApplications((prev) =>
        prev.map((a) => (a.id === data.application!.id ? data.application! : a))
      );
      setFeedback({
        type: 'ok',
        msg: t(`Ombi ${appItem.applicationCode} limekataliwa.`, `Request ${appItem.applicationCode} rejected.`),
      });
    } finally {
      setProcessingAppId(null);
    }
  };

  const handlePrintVoucher = (session: HotspotSession) => {
    setPrintBatchSessions(null);
    setPrintVoucher(session);
    window.setTimeout(() => {
      window.print();
    }, 120);
  };

  const handlePrintBatchCards = (cards: HotspotSession[]) => {
    setPrintVoucher(null);
    setPrintBatchSessions(cards);
    window.setTimeout(() => {
      window.print();
    }, 150);
  };

  const handleSendSessionMessage = async (
    session: HotspotSession,
    channel: 'SMS' | 'WHATSAPP' | 'EMAIL',
    emailOverride?: string
  ) => {
    const recipient =
      channel === 'EMAIL' ? (emailOverride || '').trim() : session.customerPhone;
    if (!recipient) {
      setFeedback({
        type: 'err',
        msg:
          channel === 'EMAIL'
            ? t('Weka email ya mteja kwanza.', 'Customer email is required.')
            : t('Mteja huyu hana namba ya simu iliyojazwa.', 'No phone number recorded for this customer.'),
      });
      return;
    }
    const expStr = new Date(session.expiresAt).toLocaleString('en-GB', {
      timeZone: 'Africa/Dar_es_Salaam',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    let mediaPayload:
      | {
          mediaBase64: string;
          mediaMimeType: 'image/png';
          mediaFileName: string;
        }
      | undefined;
    if (channel === 'WHATSAPP' || channel === 'EMAIL') {
      try {
        const media = await generateHotspotVoucherReceiptMedia({ session });
        mediaPayload = {
          mediaBase64: media.base64,
          mediaMimeType: media.mimeType,
          mediaFileName: media.fileName,
        };
      } catch {
        // Fallback to text if canvas rendering fails
      }
    }
    const result = await sendDirectMessage(authFetch, isOffline, {
      channel,
      recipient,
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
      ...mediaPayload,
    });
    setFeedback({ type: result.ok ? 'ok' : 'err', msg: result.notice });
    onOutboxUpdated?.();
  };

  const handleStartEditPlan = (p: HotspotPlan) => {
    setEditingPlanId(p.id);
    setPlanName(p.name);
    setPlanMinutes(String(p.durationMinutes));
    setPlanPrice(String(p.priceTzs));
    setPlanSpeedMbps(String(p.speedLimitMbps));
    setPlanDataCapMb(String(p.dataCapMb || 0));
    setPlanActive(p.active);
    setPlanEditModalOpen(true);
    setFeedback(null);
  };

  const handleCancelEditPlan = () => {
    setEditingPlanId(null);
    setPlanEditModalOpen(false);
    setPlanName('');
    setPlanMinutes('120');
    setPlanPrice('500');
    setPlanSpeedMbps('3');
    setPlanDataCapMb('0');
    setPlanActive(true);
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
          ...(editingPlanId ? { id: editingPlanId } : {}),
          name: planName.trim(),
          durationMinutes: Number(planMinutes),
          priceTzs: Number(planPrice),
          speedLimitMbps: Number(planSpeedMbps),
          dataCapMb: Math.max(0, Number(planDataCapMb) || 0),
          active: editingPlanId ? planActive : true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        plan?: HotspotPlan;
        error?: string;
      };
      if (!res.ok || !data.plan) {
        setFeedback({ type: 'err', msg: data.error || t('Imeshindwa kuhifadhi kifurushi.', 'Could not save plan.') });
        return;
      }
      setPlans((prev) => {
        const exists = prev.some((p) => p.id === data.plan!.id);
        return exists
          ? prev.map((p) => (p.id === data.plan!.id ? data.plan! : p))
          : [...prev, data.plan!];
      });
      handleCancelEditPlan();
      setFeedback({ type: 'ok', msg: t(`Kifurushi "${data.plan.name}" kimehifadhiwa.`, `Plan "${data.plan.name}" saved.`) });
    } finally {
      setSavingPlan(false);
    }
  };

  const handleTogglePlanActive = async (p: HotspotPlan) => {
    if (!canConfigure || isOffline) return;
    setSavingPlan(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/hotspot/plans', {
        method: 'POST',
        body: JSON.stringify({
          id: p.id,
          name: p.name,
          durationMinutes: p.durationMinutes,
          priceTzs: p.priceTzs,
          speedLimitMbps: p.speedLimitMbps,
          dataCapMb: p.dataCapMb || 0,
          active: !p.active,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        plan?: HotspotPlan;
        error?: string;
      };
      if (!res.ok || !data.plan) {
        setFeedback({ type: 'err', msg: data.error || t('Imeshindwa kubadili hali ya kifurushi.', 'Could not update plan status.') });
        return;
      }
      setPlans((prev) => prev.map((item) => (item.id === data.plan!.id ? data.plan! : item)));
      setFeedback({
        type: 'ok',
        msg: data.plan.active
          ? t(`Kifurushi "${data.plan.name}" kimewashwa.`, `Plan "${data.plan.name}" enabled.`)
          : t(`Kifurushi "${data.plan.name}" kimezimwa kwa muda.`, `Plan "${data.plan.name}" paused.`),
      });
    } finally {
      setSavingPlan(false);
    }
  };

  const handleStartEditRouter = (r: HotspotRouter) => {
    setEditingRouterId(r.id);
    setRouterName(r.name);
    setRouterType(r.routerType);
    setRouterSsid(r.ssid);
    setRouterIp(r.ipOrHost || '192.168.1.1');
    setRouterControlUrl(r.controlUrl || '');
    setRouterSyncInterval(String(r.syncIntervalSec || 15));
    setRouterStrictMac(r.strictMacBinding !== false);
    setRouterBranchId(r.branchId || '');
    setRouterNotes(r.notes || '');
    setFeedback(null);
  };

  const handleCancelEditRouter = () => {
    setEditingRouterId(null);
    setRouterName('');
    setRouterType('MIKROTIK');
    setRouterSsid('');
    setRouterIp('192.168.1.1');
    setRouterControlUrl('');
    setRouterSyncInterval('15');
    setRouterStrictMac(true);
    setRouterBranchId(user.branchId || '');
    setRouterNotes('');
  };

  const handleSaveRouter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canConfigure || isOffline) return;
    setSavingRouter(true);
    setFeedback(null);
    try {
      const isEditing = Boolean(editingRouterId);
      const res = await authFetch('/api/hotspot/routers', {
        method: 'POST',
        body: JSON.stringify({
          ...(editingRouterId ? { id: editingRouterId } : {}),
          name: routerName.trim(),
          routerType,
          ssid: routerSsid.trim(),
          branchId: routerBranchId || null,
          ipOrHost: routerIp.trim(),
          controlUrl: routerControlUrl.trim(),
          syncIntervalSec: Math.max(5, Math.min(300, Number(routerSyncInterval) || 15)),
          strictMacBinding: routerStrictMac,
          notes: routerNotes.trim(),
          rotateToken: !isEditing,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        router?: HotspotRouter;
        plainBridgeToken?: string | null;
        error?: string;
      };
      if (!res.ok || !data.router) {
        setFeedback({ type: 'err', msg: data.error || t('Imeshindwa kuongeza router.', 'Could not save router.') });
        return;
      }
      setRouters((prev) => [data.router!, ...prev.filter((r) => r.id !== data.router!.id)]);
      setSelectedRouterId(data.router.id);
      handleCancelEditRouter();
      if (data.plainBridgeToken) {
        setRouterPlainTokens((prev) => ({ ...prev, [data.router!.id]: data.plainBridgeToken! }));
        setRevealedRouterToken({
          routerId: data.router.id,
          routerName: data.router.name,
          ssid: data.router.ssid,
          token: data.plainBridgeToken,
        });
      }
      setFeedback({
        type: 'ok',
        msg: isEditing
          ? t(`Router "${data.router.name}" imesasishwa.`, `Router "${data.router.name}" updated.`)
          : t(`Router "${data.router.name}" imesajiliwa.`, `Router "${data.router.name}" registered.`),
      });
    } finally {
      setSavingRouter(false);
    }
  };

  const handleTestRouterSync = async (router: HotspotRouter) => {
    if (!canConfigure || isOffline) return;
    setTestingRouterId(router.id);
    try {
      const res = await authFetch(`/api/hotspot/routers/${router.id}/test-sync`, {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        healthStatus?: string;
        lastSyncedAt?: string | null;
        secondsSinceLastSync?: number | null;
        lastSyncIp?: string | null;
        lastSyncSource?: string | null;
        lastActiveCount?: number;
        activeSessionsCount?: number;
        pendingDisconnectsCount?: number;
        webhookCheck?: { attempted: boolean; ok: boolean; detail: string };
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setFeedback({ type: 'err', msg: data.error || t('Imeshindwa kupima muunganiko wa router.', 'Router diagnostic failed.') });
        return;
      }
      setRouterDiagnostics((prev) => ({
        ...prev,
        [router.id]: {
          healthStatus: data.healthStatus || 'NEVER_SYNCED',
          lastSyncedAt: data.lastSyncedAt || null,
          secondsSinceLastSync: data.secondsSinceLastSync ?? null,
          lastSyncIp: data.lastSyncIp || null,
          lastSyncSource: data.lastSyncSource || null,
          lastActiveCount: data.lastActiveCount || 0,
          activeSessionsCount: data.activeSessionsCount || 0,
          pendingDisconnectsCount: data.pendingDisconnectsCount || 0,
          webhookCheck: data.webhookCheck || { attempted: false, ok: false, detail: '' },
        },
      }));
    } finally {
      setTestingRouterId(null);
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
        controlUrl: router.controlUrl,
        syncIntervalSec: router.syncIntervalSec || 15,
        strictMacBinding: router.strictMacBinding !== false,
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
      setRouterPlainTokens((prev) => ({ ...prev, [router.id]: data.plainBridgeToken! }));
      setRevealedRouterToken({
        routerId: router.id,
        routerName: router.name,
        ssid: router.ssid,
        token: data.plainBridgeToken,
      });
    }
  };

  const handlePatchSecuritySettings = async (patch: Partial<HotspotSecuritySettings>) => {
    if (user.role !== 'OWNER' || isOffline) return;
    setSavingSecSettings(true);
    try {
      const res = await authFetch('/api/hotspot/security/settings', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      const data = (await res.json().catch(() => ({}))) as {
        securitySettings?: HotspotSecuritySettings;
        error?: string;
      };
      if (!res.ok || !data.securitySettings) {
        setFeedback({
          type: 'err',
          msg: data.error || t('Imeshindikana kuhifadhi mipangilio ya ulinzi.', 'Failed to save security settings.'),
        });
        return;
      }
      setSecuritySettings(data.securitySettings);
      setFeedback({
        type: 'ok',
        msg: t('Mipangilio ya ulinzi wa utapeli imesasishwa.', 'Anti-fraud protection settings updated.'),
      });
    } finally {
      setSavingSecSettings(false);
    }
  };

  const handleResolveSecurityAlert = async (alertId: string) => {
    if (user.role !== 'OWNER' || isOffline) return;
    setResolvingAlertId(alertId);
    try {
      const res = await authFetch(`/api/hotspot/security/alerts/${alertId}/resolve`, {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as {
        alert?: HotspotSecurityAlert;
        error?: string;
      };
      if (!res.ok || !data.alert) {
        setFeedback({
          type: 'err',
          msg: data.error || t('Imeshindwa kuthibitisha tahadhari.', 'Could not resolve alert.'),
        });
        return;
      }
      setSecurityAlerts((prev) =>
        prev.map((a) => (a.id === data.alert!.id ? data.alert! : a))
      );
      setFeedback({
        type: 'ok',
        msg: t('Tahadhari imefungwa na kizuizi kimeondolewa.', 'Security alert resolved.'),
      });
    } finally {
      setResolvingAlertId(null);
    }
  };

  const handleResolveAllSecurityAlerts = async () => {
    if (user.role !== 'OWNER' || isOffline) return;
    setSavingSecSettings(true);
    try {
      const res = await authFetch('/api/hotspot/security/alerts/resolve-all', {
        method: 'POST',
      });
      if (res.ok) {
        setSecurityAlerts((prev) =>
          prev.map((a) => ({ ...a, resolved: true, resolvedBy: user.name }))
        );
        setFeedback({
          type: 'ok',
          msg: t('Tahadhari zote za usalama zimefungwa.', 'All security alerts marked resolved.'),
        });
      }
    } finally {
      setSavingSecSettings(false);
    }
  };

  const unresolvedSecurityAlerts = useMemo(
    () => securityAlerts.filter((a) => !a.resolved),
    [securityAlerts]
  );

  return (
    <div className="space-y-6">
      {/* Header & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-amber-700">
            {t('AVALON WI-FI HOTSPOT · UTOZAJI WA ROUTER', 'AVALON WI-FI HOTSPOT · MULTI-ROUTER BILLING')}
          </p>
          <h1 className="font-display text-2xl font-bold text-royal-950 mt-0.5">
            {t('Usimamizi wa Internet Hotspot & Vifurushi', 'Internet Hotspot & Voucher Billing')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            {t(
              'Uza vifurushi vya Wi-Fi (mfano Masaa 2 @ 500 TZS), fuatilia muda uliobaki sekunde kwa sekunde, na kata wanaomaliza muda.',
              'Sell Wi-Fi packages (e.g. 2 Hours @ 500 TZS), track live countdown timers, and disconnect expired devices.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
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
              {t(`Vifurushi Hai (${activeSessions.length})`, `Active (${activeSessions.length})`)}
            </button>
            <button
              type="button"
              onClick={() => setSubTab('APPLIED')}
              className={`min-h-[38px] px-3.5 rounded-lg text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 ${
                subTab === 'APPLIED'
                  ? 'bg-royal-900 text-amber-400'
                  : pendingApplications.length > 0
                    ? 'bg-amber-50 text-amber-900 hover:bg-amber-100'
                    : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Ticket className="w-3.5 h-3.5" />
              <span>APPLIED VOUCHERS</span>
              {pendingApplications.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-royal-950 text-[10px] font-black">
                  {pendingApplications.length}
                </span>
              )}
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
                {t('Routers & Bei', 'Routers & Plans')}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() =>
              void copyText(
                'portal-url',
                `${typeof window !== 'undefined' ? window.location.origin : ''}/wifi`
              )
            }
            className="min-h-[40px] px-3 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-bold text-royal-950 inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copiedKey === 'portal-url' ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5 text-amber-700" />}
            <span>{copiedKey === 'portal-url' ? t('Link Imenakiliwa!', 'Link Copied!') : t('Link ya Wateja (/wifi)', 'Customer Wi-Fi Link')}</span>
          </button>
          <button
            type="button"
            onClick={() =>
              downloadHotspotSiteKitPdf({
                siteCount: kitSiteCount,
                lang,
                includeUps: kitIncludeUps,
              })
            }
            className="min-h-[40px] px-3 rounded-xl border border-royal-300 bg-royal-50 hover:bg-royal-100 text-xs font-bold text-royal-950 inline-flex items-center gap-1.5 cursor-pointer"
            title={t('Pakua PDF ya mahitaji ya vifaa & bajeti ya site', 'Download Site Kit & Budget PDF')}
          >
            <FileDown className="w-3.5 h-3.5 text-royal-800" />
            <span>{t('Vifaa & Bajeti (PDF)', 'Site Kit PDF')}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadState()}
            className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-royal-950 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t('Onyesha Upya', 'Refresh')}</span>
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{t('Wateja Waliounganishwa', 'Connected Users')}</span>
            <Wifi className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-royal-950 tabular-nums">
            {activeSessions.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">{t('Vifurushi hai sasa', 'Active sessions now')}</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{t('Mapato ya Leo (Hotspot)', 'Today Revenue (Hotspot)')}</span>
            <Timer className="w-4 h-4 text-royal-800" />
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-royal-950 tabular-nums">
            {formatTzs(todayRevenueTzs)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">{t('Mauzo ya voucher leo', 'Voucher sales today')}</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{t('Muda Umeisha (Kata)', 'Expired (Disconnect)')}</span>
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
            {t('Wanaosubiri kukatiwa mtandao', 'Pending router disconnect')}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{t('Routers Zilizosajiliwa', 'Registered Routers')}</span>
            <Router className="w-4 h-4 text-royal-800" />
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-royal-950 tabular-nums">
            {routers.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">{t('Router / Nodi zote za Wi-Fi', 'All Wi-Fi routers / nodes')}</div>
        </div>
      </div>

      {dueToDisconnect.length > 0 && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-red-900">
            <ShieldAlert className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <div>
              <strong>{t('Tahadhari ya Kukata Internet:', 'Disconnect Alert:')}</strong>{' '}
              {t(
                `Wateja ${dueToDisconnect.length} muda wao umekwisha! Kama unatumia Router ya kawaida bila MikroTik/OpenWrt Auto-Sync, kata MAC/Device yao kwenye admin page ya Router yako au tumia Auto-Sync script.`,
                `${dueToDisconnect.length} device(s) have expired! If using a standalone router without MikroTik/OpenWrt Auto-Sync, block their MAC on your router admin page or enable the Auto-Sync script.`
              )}
            </div>
          </div>
        </div>
      )}

      {securitySettings?.emergencyLockdown && (
        <div className="rounded-2xl border-2 border-red-500 bg-red-950 text-white p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
          <div className="flex items-start gap-2.5 text-xs">
            <Lock className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
            <div>
              <div className="font-extrabold text-amber-300 uppercase tracking-wide">
                {t('EMERGENCY LOCKDOWN IMEWASHWA', 'EMERGENCY VOUCHER LOCKDOWN ACTIVE')}
              </div>
              <p className="text-red-100 mt-0.5">
                {t(
                  'Utoaji wa vocha mpya na maombi ya umma (/wifi) umesimamishwa kwa muda na Owner kwa usalama.',
                  'Issuing new staff vouchers and public requests (/wifi) are paused by Owner.'
                )}
              </p>
            </div>
          </div>
          {user.role === 'OWNER' && (
            <button
              type="button"
              disabled={savingSecSettings}
              onClick={() => void handlePatchSecuritySettings({ emergencyLockdown: false })}
              className="min-h-[38px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-extrabold cursor-pointer shrink-0"
            >
              {t('Zima Lockdown (Ruhusu Vocha)', 'Disable Lockdown')}
            </button>
          )}
        </div>
      )}

      {user.role !== 'CASHIER' && unresolvedSecurityAlerts.length > 0 && (
        <div className="rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold text-amber-950">
              <ShieldAlert className="w-4 h-4 text-red-700 shrink-0" />
              <span>
                {t(
                  `Tahadhari za Usalama & Utapeli (${unresolvedSecurityAlerts.length})`,
                  `Hotspot Security & Anti-Fraud Alerts (${unresolvedSecurityAlerts.length})`
                )}
              </span>
            </div>
            {user.role === 'OWNER' && (
              <div className="flex flex-wrap gap-2">
                {!securitySettings?.emergencyLockdown && (
                  <button
                    type="button"
                    disabled={savingSecSettings}
                    onClick={() => void handlePatchSecuritySettings({ emergencyLockdown: true })}
                    className="min-h-[34px] px-3 rounded-lg bg-red-700 hover:bg-red-800 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>{t('Simamisha Vocha Zote', 'Lockdown All')}</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={savingSecSettings}
                  onClick={() => void handleResolveAllSecurityAlerts()}
                  className="min-h-[34px] px-3 rounded-lg border border-amber-400 bg-white hover:bg-amber-100 text-amber-950 text-[11px] font-bold cursor-pointer"
                >
                  {t('Safisha Zote', 'Resolve All')}
                </button>
              </div>
            )}
          </div>
          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
            {unresolvedSecurityAlerts.slice(0, 8).map((al) => (
              <div
                key={al.id}
                className="rounded-xl bg-white border border-amber-200 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                        al.severity === 'CRITICAL'
                          ? 'bg-red-100 text-red-800'
                          : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {al.alertType}
                    </span>
                    {al.blocked && (
                      <span className="px-2 py-0.5 rounded bg-royal-900 text-amber-300 font-bold text-[10px]">
                        {t('IMEZUIWA', 'BLOCKED')}
                      </span>
                    )}
                    <span className="text-[11px] text-slate-500">{formatDateTime(al.createdAt)}</span>
                  </div>
                  <div className="text-royal-950 font-semibold">{al.summary}</div>
                  <div className="text-[11px] text-slate-500 font-mono flex flex-wrap gap-3">
                    {al.actorName && <span>Staff: {al.actorName}</span>}
                    {al.targetMac && <span>MAC: {al.targetMac}</span>}
                    {al.targetPhone && <span>Simu: {al.targetPhone}</span>}
                    {al.voucherCode && <span>Vocha: {al.voucherCode}</span>}
                  </div>
                </div>
                {user.role === 'OWNER' && (
                  <button
                    type="button"
                    disabled={resolvingAlertId === al.id}
                    onClick={() => void handleResolveSecurityAlert(al.id)}
                    className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    {resolvingAlertId === al.id
                      ? t('Inathibitisha...', 'Resolving...')
                      : t('Ondoa Kizuizi / Thibitisha', 'Resolve & Unlock')}
                  </button>
                )}
              </div>
            ))}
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

      {subTab === 'APPLIED' && (
        <div className="space-y-5">
          {/* Customer Portal Link Banner */}
          <div className="rounded-2xl border border-royal-900/15 bg-gradient-to-r from-royal-950 to-royal-900 text-white p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                {t('LINK YA WATEJA WA WI-FI (BILA LOGIN YA WAFANYAKAZI)', 'CUSTOMER WI-FI SELF-SERVICE LINK (NO STAFF LOGIN)')}
              </div>
              <div className="font-mono text-xs sm:text-sm text-blue-100 break-all">
                {typeof window !== 'undefined' ? `${window.location.origin}/wifi` : '/wifi'}
              </div>
              <p className="text-[11px] text-blue-200">
                {t(
                  'Mpe mteja link hii au iweke kwenye Captive Portal Redirect ya Router. Akijaza jina, simu na aina ya simu, ombi linaingia hapa kwenye APPLIED VOUCHERS.',
                  'Share this link or set it as your Router Captive Portal Redirect URL. Customer requests appear here immediately.'
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                void copyText(
                  'applied-portal-url',
                  `${typeof window !== 'undefined' ? window.location.origin : ''}/wifi`
                )
              }
              className="min-h-[42px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer shrink-0"
            >
              {copiedKey === 'applied-portal-url' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>{copiedKey === 'applied-portal-url' ? t('Imenakiliwa!', 'Copied!') : t('Nakili Link ya Wateja', 'Copy Customer Link')}</span>
            </button>
          </div>

          {lastApprovedBanner && (
            <div className="rounded-2xl border-2 border-emerald-500 bg-emerald-50 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
              <div className="space-y-1">
                <div className="text-xs font-bold uppercase text-emerald-700">
                  {t('VOCHA IMETOLEWA & SMS IMETUMWA!', 'VOUCHER ISSUED & SMS DISPATCHED!')}
                </div>
                <div className="font-display text-lg font-extrabold text-royal-950">
                  {lastApprovedBanner.application.customerName} ({lastApprovedBanner.application.deviceType})
                </div>
                <div className="text-xs text-slate-700">
                  {t('Msomee mteja kodi hii au mwambie aangalie simu yake:', 'Read this voucher code to the customer or confirm SMS delivery:')}
                </div>
                <div className="font-mono text-2xl sm:text-3xl font-black text-emerald-700 tracking-widest">
                  {lastApprovedBanner.session.voucherCode}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handlePrintVoucher(lastApprovedBanner.session)}
                  className="min-h-[40px] px-3.5 rounded-xl bg-white border border-emerald-300 text-emerald-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>{t('Print Risiti', 'Print')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSendSessionMessage(lastApprovedBanner.session, 'WHATSAPP')}
                  className="min-h-[40px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  <span>{t('WhatsApp (Picha)', 'WhatsApp (Image)')}</span>
                </button>
              </div>
            </div>
          )}

          {/* Search & List */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-royal-950">
                  {t('APPLIED VOUCHERS — Maombi ya Wateja', 'APPLIED VOUCHERS — Customer Requests')}
                </h2>
                <p className="text-xs text-slate-500">
                  {t(
                    'Mteja akifika kulipa, muulize jina lake au kodi ya ombi (AVW-XXXX), kisha bonyeza Thibitisha & Tuma Vocha.',
                    'When a customer pays, ask their name or request code (AVW-XXXX), then click Confirm & Send Voucher.'
                  )}
                </p>
              </div>
              <input
                type="search"
                value={appSearch}
                onChange={(e) => setAppSearch(e.target.value)}
                placeholder={t('Tafuta jina, simu, kifaa au kodi...', 'Search name, phone, device or code...')}
                className="w-full sm:w-72 h-10 px-3.5 rounded-xl border border-slate-200 text-xs"
              />
            </div>

            {canDelete && !isOffline && filteredApplications.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <label className="inline-flex items-center gap-2 font-bold text-royal-950 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={allAppsMarked}
                    onChange={() =>
                      setSelectedAppIds(allAppsMarked ? [] : visibleAppIds)
                    }
                    className="w-4 h-4 accent-royal-900 rounded cursor-pointer"
                  />
                  <span>
                    {allAppsMarked
                      ? t(`Ondoa Alama Zote (${visibleAppIds.length})`, `Unmark All (${visibleAppIds.length})`)
                      : t(`Mark Maombi Yote (${visibleAppIds.length})`, `Mark All (${visibleAppIds.length})`)}
                  </span>
                </label>
                {selectedVisibleAppIds.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-amber-900 bg-amber-100 px-2 py-0.5 rounded-md tabular-nums">
                      {t(`Zimechaguliwa: ${selectedVisibleAppIds.length}`, `Selected: ${selectedVisibleAppIds.length}`)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedAppIds([])}
                      className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-semibold cursor-pointer"
                    >
                      {t('Ondoa Alama', 'Clear')}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingBulkDelete({
                          kind: 'APPLICATION',
                          ids: selectedVisibleAppIds,
                          label: t(
                            `Maombi ${selectedVisibleAppIds.length} ya vocha yaliyochaguliwa`,
                            `${selectedVisibleAppIds.length} selected voucher application(s)`
                          ),
                        })
                      }
                      className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t(`Futa Zilizochaguliwa (${selectedVisibleAppIds.length})`, `Delete Selected (${selectedVisibleAppIds.length})`)}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {filteredApplications.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                {t(
                  'Hakuna maombi ya vocha kutoka kwa wateja kwa sasa.',
                  'No customer voucher applications found yet.'
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {filteredApplications.map((appItem) => {
                  const isPending = appItem.status === 'PENDING';
                  const isAppSelected = selectedVisibleAppIds.includes(appItem.id);
                  return (
                    <div
                      key={appItem.id}
                      className={`rounded-2xl border p-4 space-y-3 transition-colors ${
                        isAppSelected
                          ? 'border-amber-400 bg-amber-50/90 shadow-xs'
                          : isPending
                          ? 'border-amber-300 bg-amber-50/60 shadow-xs'
                          : appItem.status === 'APPROVED'
                            ? 'border-emerald-200 bg-emerald-50/30'
                            : 'border-slate-200 bg-slate-50 opacity-75'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            {canDelete && !isOffline && (
                              <input
                                type="checkbox"
                                aria-label={`Mark ${appItem.applicationCode}`}
                                checked={isAppSelected}
                                onChange={() =>
                                  setSelectedAppIds((prev) =>
                                    prev.includes(appItem.id)
                                      ? prev.filter((id) => id !== appItem.id)
                                      : [...prev, appItem.id]
                                  )
                                }
                                className="w-4 h-4 accent-royal-900 rounded cursor-pointer shrink-0"
                              />
                            )}
                            <span className="font-mono text-xs font-extrabold px-2 py-0.5 rounded bg-royal-900 text-amber-400">
                              {appItem.applicationCode}
                            </span>
                            <span
                              className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full ${
                                isPending
                                  ? 'bg-amber-200 text-amber-950'
                                  : appItem.status === 'APPROVED'
                                    ? 'bg-emerald-200 text-emerald-950'
                                    : 'bg-slate-200 text-slate-700'
                              }`}
                            >
                              {appItem.status}
                            </span>
                          </div>
                          <h3 className="font-display text-base font-extrabold text-royal-950 mt-1.5">
                            {appItem.customerName}
                          </h3>
                          <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5">
                            <span className="font-mono font-semibold">{appItem.customerPhone}</span>
                            <span className="inline-flex items-center gap-1">
                              <Smartphone className="w-3 h-3" /> {appItem.deviceType}
                            </span>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-mono text-sm font-black text-royal-950">
                            {formatTzs(appItem.planPriceTzs)}
                          </div>
                          <div className="text-[11px] font-semibold text-slate-500">
                            {appItem.planName}
                          </div>
                        </div>
                      </div>

                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2">
                        <span>
                          {t('Malipo:', 'Pay:')} <strong>{appItem.paymentPreference.replace('_', ' ')}</strong>
                        </span>
                        <span>{formatDateTime(appItem.createdAt)}</span>
                      </div>

                      {appItem.status === 'APPROVED' && appItem.voucherCodeIssued && (
                        <div className="rounded-xl bg-white border border-emerald-200 px-3 py-2 flex items-center justify-between text-xs">
                          <span>
                            {t('Vocha:', 'Voucher:')}{' '}
                            <strong className="font-mono text-emerald-700 text-sm">
                              {appItem.voucherCodeIssued}
                            </strong>
                          </span>
                          <span className="text-[11px] text-slate-500">
                            {appItem.processedByName || ''}
                          </span>
                        </div>
                      )}

                      {isPending && canTransact && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={processingAppId === appItem.id}
                            onClick={() => void handleApproveApplication(appItem)}
                            className="flex-1 min-h-[40px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                          >
                            <UserCheck className="w-4 h-4" />
                            <span>
                              {processingAppId === appItem.id
                                ? t('Inathibitisha...', 'Confirming...')
                                : t('Thibitisha & Tuma SMS', 'Confirm & Send SMS')}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={processingAppId === appItem.id}
                            onClick={() => void handleRejectApplication(appItem)}
                            className="min-h-[40px] px-3 rounded-xl border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                          >
                            <XCircle className="w-4 h-4" />
                            <span>{t('Kataa', 'Reject')}</span>
                          </button>
                        </div>
                      )}

                      {canDelete && (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() =>
                              setPendingDelete({
                                kind: 'APPLICATION',
                                id: appItem.id,
                                label: `${appItem.applicationCode} (${appItem.customerName})`,
                              })
                            }
                            className="text-[11px] text-slate-400 hover:text-red-600 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>{t('Futa (Owner)', 'Delete')}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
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
                  {t('Unganisha Mteja / Uza Voucher', 'Connect User / Issue Voucher')}
                </h2>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    {t('Chagua Kifurushi *', 'Select Plan *')}
                  </label>
                  {canConfigure && (
                    <button
                      type="button"
                      onClick={() => setSubTab('SETUP')}
                      className="text-[11px] font-bold text-royal-800 hover:text-royal-950 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>{t('Simamia Vifurushi', 'Manage Plans')}</span>
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-2">
                  {plans
                    .filter((p) => p.active)
                    .map((p) => (
                      <div key={p.id} className="flex items-stretch gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedPlanId(p.id)}
                          className={`flex-1 min-h-[46px] px-3.5 py-2 rounded-xl border text-left flex items-center justify-between cursor-pointer transition-colors ${
                            selectedPlanId === p.id
                              ? 'bg-royal-900 border-royal-900 text-white'
                              : 'bg-white border-slate-200 text-royal-950 hover:border-royal-600'
                          }`}
                        >
                          <div className="min-w-0 pr-2">
                            <div className="text-xs font-bold truncate">{p.name}</div>
                            <div
                              className={`text-[11px] ${
                                selectedPlanId === p.id ? 'text-blue-200' : 'text-slate-500'
                              }`}
                            >
                              {t(
                                `Dakika ${p.durationMinutes} · ${p.speedLimitMbps} Mbps${p.dataCapMb > 0 ? ` · ${p.dataCapMb} MB` : ''}`,
                                `${p.durationMinutes} min · ${p.speedLimitMbps} Mbps${p.dataCapMb > 0 ? ` · ${p.dataCapMb} MB` : ''}`
                              )}
                            </div>
                          </div>
                          <span className="font-mono text-xs font-bold tabular-nums shrink-0">
                            {formatTzs(p.priceTzs)}
                          </span>
                        </button>
                        {canConfigure && !isOffline && (
                          <button
                            type="button"
                            onClick={() => handleStartEditPlan(p)}
                            title={t(`Hariri ${p.name}`, `Edit ${p.name}`)}
                            className="w-10 shrink-0 rounded-xl border border-slate-200 bg-white hover:bg-amber-50 hover:border-amber-300 text-slate-500 hover:text-royal-950 inline-flex items-center justify-center cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                </div>
              </div>

              {routers.length > 0 ? (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-slate-700">
                      {t('Router ya Wi-Fi', 'Wi-Fi Router')}
                    </label>
                    {canConfigure && (
                      <button
                        type="button"
                        onClick={() => setSubTab('SETUP')}
                        className="text-[11px] font-semibold text-royal-800 hover:underline cursor-pointer"
                      >
                        {t('Hariri / Ongeza Router →', 'Edit / Add Router →')}
                      </button>
                    )}
                  </div>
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
              ) : (
                canConfigure && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 flex items-center justify-between gap-2 text-xs">
                    <span className="text-amber-950 font-medium">
                      {t('Bado hujasajili Router yako ya Wi-Fi.', 'No Wi-Fi Router registered yet.')}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSubTab('SETUP')}
                      className="px-2.5 py-1.5 rounded-lg bg-royal-900 text-amber-300 font-bold text-[11px] shrink-0 cursor-pointer"
                    >
                      {t('+ Sajili Router', '+ Add Router')}
                    </button>
                  </div>
                )
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t('Jina / Kifaa cha Mteja', 'Customer Name / Device')}
                  </label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder={t('Mfano: Juma (Tecno Camon)', 'e.g., Juma (Tecno Camon)')}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t('Namba ya Simu ya Mteja (hiari)', 'Customer Phone (optional)')}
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
                    {t('MAC Address ya Kifaa (hiari — kwa Auto-Cut)', 'Device MAC Address (optional — for Auto-Cut)')}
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
                  {t('Njia ya Malipo', 'Payment Method')}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(['CASH', 'HALOPESA', 'MOBILE_MONEY', 'FREE'] as const).map((m) => {
                    const freeLockedForStaff =
                      m === 'FREE' &&
                      user.role !== 'OWNER' &&
                      Boolean(securitySettings?.blockFreeWithoutOwner);
                    return (
                      <button
                        key={m}
                        type="button"
                        disabled={freeLockedForStaff}
                        onClick={() => setPaymentMethod(m)}
                        title={
                          freeLockedForStaff
                            ? t('Vocha za bure zinaruhusiwa kwa Owner pekee', 'Owner-only approval required for FREE vouchers')
                            : undefined
                        }
                        className={`min-h-[38px] px-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1 ${
                          freeLockedForStaff
                            ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                            : paymentMethod === m
                            ? 'bg-amber-400 border-amber-400 text-royal-950 cursor-pointer'
                            : 'bg-white border-slate-200 text-slate-700 cursor-pointer'
                        }`}
                      >
                        {freeLockedForStaff && <Lock className="w-3 h-3 shrink-0" />}
                        <span>
                          {m === 'CASH'
                            ? t('Taslimu', 'Cash')
                            : m === 'HALOPESA'
                            ? 'HaloPesa'
                            : m === 'MOBILE_MONEY'
                            ? 'M-Pesa / Mixx'
                            : t('Bure (Owner)', 'Free (Owner)')}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendVoucherSms}
                  onChange={(e) => setSendVoucherSms(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>{t('Tuma Voucher kwa SMS kupitia 0613601119', 'Send voucher by SMS via 0613601119')}</span>
              </label>

              <button
                type="submit"
                disabled={issuing || !selectedPlanId || isOffline}
                className="w-full min-h-[46px] px-4 rounded-xl bg-royal-900 hover:bg-royal-800 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Wifi className="w-4 h-4 text-amber-400" />
                <span>
                  {issuing ? t('Inafungua Kifurushi...', 'Activating Plan...') : t('Anzisha Muda & Toa Voucher', 'Start Timer & Issue Voucher')}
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
            <div className="space-y-3 pb-3 border-b border-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-royal-950">
                  {t('Wateja wa Hotspot & Muda Uliobaki', 'Hotspot Users & Countdown Timer')}
                </h2>
                <div className="flex flex-wrap items-center gap-1.5">
                  {canTransact && !isOffline && (
                    <button
                      type="button"
                      onClick={() => setBatchModalOpen(true)}
                      className="min-h-[34px] px-3 rounded-lg bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>{t('Batch Cards (Print)', 'Batch Cards')}</span>
                    </button>
                  )}
                  {printBatchSessions && printBatchSessions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handlePrintBatchCards(printBatchSessions)}
                      className="min-h-[34px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-royal-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>{t(`Print Batch (${printBatchSessions.length})`, `Print Batch (${printBatchSessions.length})`)}</span>
                    </button>
                  )}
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
                        ? t('Zote', 'All')
                        : st === 'ACTIVE'
                        ? t('Hai', 'Active')
                        : st === 'EXPIRED'
                        ? t('Zimeisha', 'Expired')
                        : t('Zimekatwa', 'Revoked')}
                    </button>
                  ))}
                </div>
              </div>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={sessionSearch}
                  onChange={(e) => setSessionSearch(e.target.value)}
                  placeholder={t('Tafuta voucher, jina la mteja, simu, au MAC...', 'Search voucher, customer name, phone, or MAC...')}
                  className="w-full h-9 pl-9 pr-8 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-xs text-royal-950"
                />
                {sessionSearch && (
                  <button
                    type="button"
                    onClick={() => setSessionSearch('')}
                    aria-label={t('Futa utafutaji', 'Clear search')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {canDelete && !isOffline && visibleSessions.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-2 font-bold text-royal-950 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={allSessionsMarked}
                      onChange={() =>
                        setSelectedSessionIds(allSessionsMarked ? [] : visibleSessionIds)
                      }
                      className="w-4 h-4 accent-royal-900 rounded cursor-pointer"
                    />
                    <span>
                      {allSessionsMarked
                        ? t(`Ondoa Alama Zote (${visibleSessionIds.length})`, `Unmark All (${visibleSessionIds.length})`)
                        : t(`Mark Zote (${visibleSessionIds.length})`, `Mark All (${visibleSessionIds.length})`)}
                    </span>
                  </label>
                  {statusFilter === 'ALL' && expiredOrRevokedSessionIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedSessionIds(expiredOrRevokedSessionIds)}
                      className="px-2.5 py-1 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-bold cursor-pointer"
                    >
                      {t(
                        `Mark Zilizokwisha (${expiredOrRevokedSessionIds.length})`,
                        `Mark Expired/Revoked (${expiredOrRevokedSessionIds.length})`
                      )}
                    </button>
                  )}
                </div>
                {selectedVisibleSessionIds.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-amber-900 bg-amber-100 px-2 py-0.5 rounded-md tabular-nums">
                      {t(`Zimechaguliwa: ${selectedVisibleSessionIds.length}`, `Selected: ${selectedVisibleSessionIds.length}`)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedSessionIds([])}
                      className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-semibold cursor-pointer"
                    >
                      {t('Ondoa Alama', 'Clear')}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingBulkDelete({
                          kind: 'SESSION',
                          ids: selectedVisibleSessionIds,
                          label: t(
                            `Rekodi ${selectedVisibleSessionIds.length} za Hotspot zilizochaguliwa`,
                            `${selectedVisibleSessionIds.length} selected hotspot session(s)`
                          ),
                        })
                      }
                      className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t(`Futa Zilizochaguliwa (${selectedVisibleSessionIds.length})`, `Delete Selected (${selectedVisibleSessionIds.length})`)}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {visibleSessions.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                {t('Hakuna wateja wa Hotspot katika kundi hili bado. Toa voucher ya kwanza upande wa kushoto.', 'No Hotspot sessions in this filter yet. Issue your first voucher on the left.')}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleSessions.map((s) => {
                  const cd = formatCountdown(s.expiresAt, nowMs);
                  const isExpiredNow = s.status !== 'ACTIVE' || cd.remainingMs <= 0;
                  const isSessionSelected = selectedVisibleSessionIds.includes(s.id);
                  return (
                    <div
                      key={s.id}
                      className={`py-3.5 px-2 -mx-2 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                        isSessionSelected ? 'bg-amber-50/70' : ''
                      }`}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          {canDelete && !isOffline && (
                            <input
                              type="checkbox"
                              aria-label={`Mark ${s.voucherCode}`}
                              checked={isSessionSelected}
                              onChange={() =>
                                setSelectedSessionIds((prev) =>
                                  prev.includes(s.id)
                                    ? prev.filter((id) => id !== s.id)
                                    : [...prev, s.id]
                                )
                              }
                              className="w-4 h-4 accent-royal-900 rounded cursor-pointer shrink-0"
                            />
                          )}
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
                              ? t('IMEKATWA', 'REVOKED')
                              : isExpiredNow
                              ? t('MUDA UMEISHA', 'EXPIRED')
                              : t('INAFANYA KAZI', 'ACTIVE')}
                          </span>
                        </div>
                        <div className="text-xs text-slate-600 flex flex-wrap gap-x-2 gap-y-0.5 tabular-nums">
                          <span>
                            {s.planName} · {s.speedLimitMbps || 3} Mbps
                            {s.dataCapMb && s.dataCapMb > 0 ? ` · ${s.dataUsedMb || 0}/${s.dataCapMb} MB` : ''} ·{' '}
                            <strong>{formatTzs(s.amountTzs)}</strong> ({s.paymentMethod})
                          </span>
                          {s.customerPhone && (
                            <span className="font-mono">· {s.customerPhone}</span>
                          )}
                          <span className="font-mono text-slate-500">
                            · {s.customerMac ? `MAC: ${s.customerMac}` : t('Haijafungwa kifaa · Tayari', 'Unbound · Ready')}
                            {s.macResetCount && s.macResetCount > 0 ? ` (Reset x${s.macResetCount})` : ''}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 tabular-nums">
                          {t('Imeanza:', 'Started:')} {formatDateTime(s.startedAt)} · {t('Inaisha:', 'Expires:')}{' '}
                          {formatDateTime(s.expiresAt)}
                          {s.batchId ? ` · Batch: ${s.batchId}` : ''}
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
                            {t('Muda Baki', 'Time Left')}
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
                            {canConfigure && s.status === 'ACTIVE' && s.customerMac && (
                              <button
                                type="button"
                                disabled={resettingMacId === s.id || isOffline}
                                onClick={() => void handleResetSessionMac(s)}
                                title={t('Fungua kifungo cha MAC ili mteja aunganishe simu mpya', 'Unbind device MAC so customer can transfer voucher to another device')}
                                className="min-h-[38px] px-2.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-950 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <Unlink className="w-3.5 h-3.5" />
                                <span>{resettingMacId === s.id ? '...' : t('Reset MAC', 'Reset MAC')}</span>
                              </button>
                            )}
                            {s.status === 'ACTIVE' && (
                              <button
                                type="button"
                                onClick={() => void handleRevokeSession(s)}
                                className="min-h-[38px] px-2.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-red-700 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <PowerOff className="w-3.5 h-3.5" />
                                <span>{t('Kata', 'Cut')}</span>
                              </button>
                            )}
                            {s.customerPhone && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void handleSendSessionMessage(s, 'WHATSAPP')}
                                  title={t('Tuma Vocha ya Picha yenye Muhuri WhatsApp', 'Send stamped PNG voucher via WhatsApp')}
                                  className="min-h-[38px] px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Send className="w-3 h-3" />
                                  <span>WA Picha</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleSendSessionMessage(s, 'SMS')}
                                  title={t('Tuma Voucher kwa SMS moja kwa moja', 'Send Voucher by direct SMS')}
                                  className="min-h-[38px] px-2.5 rounded-lg bg-royal-900 hover:bg-royal-800 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Send className="w-3 h-3 text-amber-300" />
                                  <span>SMS</span>
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => handlePrintVoucher(s)}
                              title={t('Chapisha risiti ya voucher (Thermal 58mm)', 'Print voucher receipt (Thermal 58mm)')}
                              className="min-h-[38px] w-[38px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 inline-flex items-center justify-center cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingDelete({
                                    kind: 'SESSION',
                                    id: s.id,
                                    label: `Voucher ${s.voucherCode} (${s.customerName})`,
                                  })
                                }
                                title={t('Futa kabisa rekodi hii (Owner pekee)', 'Delete record permanently (Owner only)')}
                                className="min-h-[38px] w-[38px] rounded-lg border border-slate-200 bg-white hover:bg-red-50 hover:border-red-200 text-slate-400 hover:text-red-700 inline-flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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
                {t('Vifurushi vya Hotspot (Packages)', 'Hotspot Packages (Plans)')}
              </h2>
            </div>

            {canDelete && !isOffline && plans.length > 1 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <label className="inline-flex items-center gap-2 font-bold text-royal-950 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={allPlansMarked}
                    onChange={() => setSelectedPlanIds(allPlansMarked ? [] : visiblePlanIds)}
                    className="w-4 h-4 accent-royal-900 rounded cursor-pointer"
                  />
                  <span>
                    {allPlansMarked
                      ? t(`Ondoa Alama (${plans.length})`, `Unmark (${plans.length})`)
                      : t(`Mark Vifurushi (${plans.length})`, `Mark Plans (${plans.length})`)}
                  </span>
                </label>
                {selectedVisiblePlanIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setPendingBulkDelete({
                        kind: 'PLAN',
                        ids: selectedVisiblePlanIds,
                        label: t(
                          `Vifurushi ${selectedVisiblePlanIds.length} vya Hotspot vilivyochaguliwa`,
                          `${selectedVisiblePlanIds.length} selected hotspot plan(s)`
                        ),
                      })
                    }
                    className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{t(`Futa (${selectedVisiblePlanIds.length})`, `Delete (${selectedVisiblePlanIds.length})`)}</span>
                  </button>
                )}
              </div>
            )}

            <div className="divide-y divide-slate-100">
              {plans.map((p) => (
                <div key={p.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {canDelete && !isOffline && plans.length > 1 && (
                      <input
                        type="checkbox"
                        aria-label={`Mark ${p.name}`}
                        checked={selectedVisiblePlanIds.includes(p.id)}
                        onChange={() =>
                          setSelectedPlanIds((prev) =>
                            prev.includes(p.id)
                              ? prev.filter((id) => id !== p.id)
                              : [...prev, p.id]
                          )
                        }
                        className="w-4 h-4 accent-royal-900 rounded cursor-pointer shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`font-bold truncate ${p.active ? 'text-royal-950' : 'text-slate-400 line-through'}`}>
                          {p.name}
                        </span>
                        {!p.active && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-bold">
                            {t('Kimezimwa', 'Paused')}
                          </span>
                        )}
                      </div>
                      <div className="text-slate-500">
                        {t(
                          `Dakika ${p.durationMinutes} · Kasi ${p.speedLimitMbps} Mbps · ${p.dataCapMb > 0 ? `${p.dataCapMb} MB` : 'Bila Ukomo MB'}`,
                          `${p.durationMinutes} min · Speed ${p.speedLimitMbps} Mbps · ${p.dataCapMb > 0 ? `${p.dataCapMb} MB` : 'Unlimited MB'}`
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="font-mono font-bold text-royal-950 tabular-nums mr-1">
                      {formatTzs(p.priceTzs)}
                    </div>
                    <button
                      type="button"
                      disabled={savingPlan || isOffline}
                      onClick={() => void handleTogglePlanActive(p)}
                      title={p.active ? t('Zima kifurushi kwa muda', 'Pause plan') : t('Washa kifurushi', 'Activate plan')}
                      className={`h-8 px-2 rounded-lg border text-[10px] font-bold cursor-pointer ${
                        p.active
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {p.active ? t('Wazi', 'ON') : t('Zimwa', 'OFF')}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStartEditPlan(p)}
                      title={t('Hariri kifurushi hiki', 'Edit this plan')}
                      className="h-8 px-2.5 rounded-lg border border-royal-200 bg-blue-50/70 hover:bg-amber-100 hover:border-amber-300 text-royal-900 inline-flex items-center gap-1 text-[11px] font-bold cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>{t('Hariri', 'Edit')}</span>
                    </button>
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() =>
                          setPendingDelete({
                            kind: 'PLAN',
                            id: p.id,
                            label: `${p.name} (${formatTzs(p.priceTzs)})`,
                          })
                        }
                        title={t('Futa kifurushi (Owner pekee)', 'Delete plan (Owner only)')}
                        className="w-8 h-8 rounded-lg border border-slate-200 hover:bg-red-50 hover:border-red-200 text-slate-400 hover:text-red-700 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                if (editingPlanId && !planEditModalOpen) {
                  handleCancelEditPlan();
                }
                void handleSavePlan(e);
              }}
              className="pt-3 border-t border-slate-100 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-royal-950">
                  {t('Ongeza Kifurushi Kipya', 'Add New Plan')}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  value={planEditModalOpen ? '' : planName}
                  onChange={(e) => {
                    if (editingPlanId) setEditingPlanId(null);
                    setPlanName(e.target.value);
                  }}
                  placeholder={t('Mfano: Masaa 2 Express', 'e.g., 2 Hours Express')}
                  className="col-span-2 h-10 px-3 rounded-xl border border-slate-300 text-xs"
                />
                <div className="col-span-2 flex flex-wrap gap-1.5">
                  {[
                    { label: 'Dak 30', mins: '30' },
                    { label: 'Saa 1', mins: '60' },
                    { label: 'Masaa 2', mins: '120' },
                    { label: 'Masaa 6', mins: '360' },
                    { label: 'Siku 1', mins: '1440' },
                    { label: 'Wiki 1', mins: '10080' },
                    { label: 'Mwezi 1', mins: '43200' },
                  ].map((preset) => (
                    <button
                      key={preset.mins}
                      type="button"
                      onClick={() => setPlanMinutes(preset.mins)}
                      className={`px-2 py-1 rounded-lg border text-[10px] font-bold cursor-pointer ${
                        planMinutes === preset.mins && !planEditModalOpen
                          ? 'bg-royal-900 text-amber-300 border-royal-900'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-0.5">
                    {t('Muda (Dakika)', 'Duration (Minutes)')}
                  </label>
                  <input
                    type="number"
                    min={5}
                    required
                    value={planEditModalOpen ? '120' : planMinutes}
                    onChange={(e) => setPlanMinutes(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-0.5">
                    {t('Bei (TZS)', 'Price (TZS)')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={planEditModalOpen ? '500' : planPrice}
                    onChange={(e) => setPlanPrice(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-0.5">
                    {t('Kasi (Mbps)', 'Speed (Mbps)')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={planEditModalOpen ? '3' : planSpeedMbps}
                    onChange={(e) => setPlanSpeedMbps(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-0.5">
                    {t('Ukomo wa MB (0=Unlimited)', 'Data Cap MB (0=Unlim)')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={planEditModalOpen ? '0' : planDataCapMb}
                    onChange={(e) => setPlanDataCapMb(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                  />
                </div>
                <div className="col-span-2 flex items-end pt-1">
                  <button
                    type="submit"
                    disabled={savingPlan}
                    className="w-full h-10 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-bold cursor-pointer"
                  >
                    {savingPlan
                      ? t('Inahifadhi...', 'Saving...')
                      : t('+ Hifadhi Kifurushi Kipya', '+ Save New Plan')}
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
                {t('Usajili wa Router & Auto-Disconnect Bridge', 'Wi-Fi Router Registration & Auto-Disconnect Bridge')}
              </h2>
            </div>

            <div className="rounded-xl bg-blue-50 border border-blue-200 p-3.5 text-xs text-royal-950 space-y-1.5 leading-relaxed">
              <div className="font-bold">{t('Jinsi ya Kukata Internet Kiotomatiki Muda Ukiisha:', 'How to Disconnect Expired Devices Automatically:')}</div>
              <p>
                {t(
                  '1. Router ya kawaida (SIM / CPE): AVALON inahesabu muda na kutoa onyo hapa mara moja sekunde zinapoisha ili mhudumu akate kifaa husika kwenye Router admin.',
                  '1. Standalone SIM / CPE Router: AVALON tracks live time and alerts operators immediately upon expiry to disconnect the device in the router admin.'
                )}
              </p>
              <p>
                {t(
                  '2. Kukata Kiotomatiki (Zero-Touch): Unganisha intaneti yako kupitia MikroTik / OpenWrt Router inayovuta AVALON Auto-Sync kila sekunde 15 — muda ukiisha inamkata mteja kiotomatiki.',
                  '2. Zero-Touch Auto-Cut: Route your Wi-Fi through a MikroTik / OpenWrt router running AVALON Auto-Sync every 15 seconds to drop expired clients automatically.'
                )}
              </p>
            </div>

            {revealedRouterToken && (
              <div className="rounded-xl bg-amber-50 border border-amber-300 p-3.5 space-y-2 text-xs">
                <div className="font-bold text-amber-950">
                  {t(`Bridge Token kwa Router "${revealedRouterToken.routerName}" (Hifadhi sasa):`, `Bridge Token for Router "${revealedRouterToken.routerName}" (Save now):`)}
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
                    <span>{t('Nakili', 'Copy')}</span>
                  </button>
                </div>
                <div className="text-[11px] font-mono text-slate-700 bg-white/70 p-2 rounded space-y-1">
                  <div>
                    <strong>1. Sensor ya Kukata Muda (Auto-Sync every 15-30s):</strong>
                    <br />
                    POST {typeof window !== 'undefined' ? window.location.origin : ''}/api/hotspot/router-sync
                  </div>
                  <div>
                    <strong>2. Uhakiki wa Vocha wa Router (Captive Login Verify):</strong>
                    <br />
                    POST {typeof window !== 'undefined' ? window.location.origin : ''}/api/hotspot/router-verify-voucher
                  </div>
                  <div>
                    <strong>3. Customer Captive Portal Redirect URL:</strong>
                    <br />
                    {typeof window !== 'undefined' ? window.location.origin : ''}/wifi?router={revealedRouterToken.routerId}&amp;mac=$(mac)&amp;ip=$(ip)
                  </div>
                  <div>
                    Header: Authorization: Bearer {revealedRouterToken.token}
                  </div>
                </div>
              </div>
            )}

            {routers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-center text-xs text-slate-600">
                {t(
                  'Bado hujasajili router yako yoyote. Jaza fomu hapa chini kusajili router yako ya kwanza.',
                  'No routers registered yet. Use the form below to register your first router.'
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {routers.map((r) => {
                  const telemetry = formatRouterTelemetryAge(r.lastSyncedAt, nowMs, r.syncIntervalSec || 15);
                  const diag = routerDiagnostics[r.id];
                  return (
                    <div key={r.id} className="py-3 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-royal-950">
                            {r.name} · <span className="font-mono">{r.ssid}</span>
                          </div>
                          <div className="text-slate-500 tabular-nums">
                            {r.routerType.replace(/_/g, ' ')} · {r.ipOrHost || '192.168.1.1'} ·{' '}
                            {r.strictMacBinding !== false ? t('Strict MAC', 'Strict MAC') : t('Flexible MAC', 'Flexible MAC')} ·{' '}
                            {r.syncIntervalSec || 15}s
                          </div>
                          <div className="text-[11px] font-medium tabular-nums mt-0.5 flex flex-wrap items-center gap-x-2">
                            <span
                              className={
                                telemetry.status === 'ONLINE'
                                  ? 'text-emerald-700 font-bold'
                                  : telemetry.status === 'DELAYED'
                                  ? 'text-amber-700 font-bold'
                                  : telemetry.status === 'OFFLINE'
                                  ? 'text-red-700 font-bold'
                                  : 'text-slate-500'
                              }
                            >
                              {lang === 'sw' ? telemetry.labelSw : telemetry.labelEn}
                            </span>
                            {r.lastSyncIp && <span className="font-mono text-slate-500">· IP: {r.lastSyncIp}</span>}
                            {typeof r.lastActiveCount === 'number' && r.lastSyncedAt && (
                              <span className="text-slate-600">· {r.lastActiveCount} {t('hai', 'active')}</span>
                            )}
                            {r.routerModel && <span className="text-slate-500">· {r.routerModel}</span>}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleTestRouterSync(r)}
                            disabled={testingRouterId === r.id || isOffline}
                            title={t('Pima muunganiko na afya ya router', 'Test router bridge & diagnostics')}
                            className="min-h-[34px] px-2.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <Activity className="w-3.5 h-3.5" />
                            <span>{testingRouterId === r.id ? '...' : t('Pima', 'Test')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleStartEditRouter(r)}
                            title={t('Hariri router hii', 'Edit this router')}
                            className="w-[34px] h-[34px] rounded-lg border border-slate-200 hover:bg-blue-50 hover:border-royal-300 text-slate-500 hover:text-royal-900 inline-flex items-center justify-center cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setScriptTab(r.routerType === 'OPENWRT' ? 'OPENWRT' : r.routerType === 'TPLINK_OMADA' || r.routerType === 'HUAWEI_CPE' || r.routerType === 'ZTE_CPE' ? 'OMADA_API' : 'MIKROTIK');
                              setScriptModalRouter(r);
                            }}
                            className="min-h-[34px] px-2.5 rounded-lg bg-royal-900 hover:bg-royal-800 text-amber-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Terminal className="w-3.5 h-3.5" />
                            <span>{t('Setup Script', 'Setup Script')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void copyText(
                                `rlink-${r.id}`,
                                `${typeof window !== 'undefined' ? window.location.origin : ''}/wifi?router=${r.id}&ssid=${encodeURIComponent(r.ssid)}`
                              )
                            }
                            className="min-h-[34px] px-2.5 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-royal-950 inline-flex items-center gap-1 cursor-pointer"
                          >
                            {copiedKey === `rlink-${r.id}` ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5 text-amber-700" />}
                            <span>{copiedKey === `rlink-${r.id}` ? t('Imenakiliwa', 'Copied') : t('Link ya Wi-Fi', 'Portal Link')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRotateRouterToken(r)}
                            className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-royal-900 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>{t('Token', 'Token')}</span>
                          </button>
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() =>
                                setPendingDelete({
                                  kind: 'ROUTER',
                                  id: r.id,
                                  label: `${r.name} (${r.ssid})`,
                                })
                              }
                              title={t('Futa router (Owner pekee)', 'Delete router (Owner only)')}
                              className="w-[34px] h-[34px] rounded-lg border border-slate-200 hover:bg-red-50 hover:border-red-200 text-slate-400 hover:text-red-700 inline-flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      {diag && (
                        <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-700 flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
                          <span>
                            {t('Hali:', 'Status:')} <strong>{diag.healthStatus}</strong>
                          </span>
                          <span>
                            · {t('Wateja Hai:', 'Active:')} <strong>{diag.activeSessionsCount}</strong>
                          </span>
                          <span>
                            · {t('Wanasubiri Kukatwa:', 'Pending Cut:')} <strong>{diag.pendingDisconnectsCount}</strong>
                          </span>
                          {diag.webhookCheck.attempted && (
                            <span className={diag.webhookCheck.ok ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
                              · Webhook: {diag.webhookCheck.detail}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <form onSubmit={handleSaveRouter} className="pt-3 border-t border-slate-100 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-royal-950">
                  {editingRouterId
                    ? t('Hariri Router Iliyopo', 'Edit Existing Router')
                    : t('Sajili Router ya Aina Yoyote (Multi-Router Support)', 'Register Any Wi-Fi Router (Multi-Router)')}
                </div>
                {editingRouterId && (
                  <button
                    type="button"
                    onClick={handleCancelEditRouter}
                    className="text-[11px] font-semibold text-slate-600 hover:text-red-700 cursor-pointer"
                  >
                    {t('Ghairi Kuhariri', 'Cancel Edit')}
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  value={routerName}
                  onChange={(e) => setRouterName(e.target.value)}
                  placeholder={t('Jina la Router (Mf: MikroTik Main / Huawei 5G)', 'Router Name (e.g., Counter Wi-Fi)')}
                  className="sm:col-span-2 h-10 px-3 rounded-xl border border-slate-300 text-xs"
                />
                <select
                  value={routerType}
                  onChange={(e) => setRouterType(e.target.value as HotspotRouterType)}
                  className="h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs"
                >
                  <option value="MIKROTIK">MikroTik RouterOS (Captive + API)</option>
                  <option value="HUAWEI_CPE">Huawei 4G/5G CPE Router</option>
                  <option value="ZTE_CPE">ZTE 4G/5G CPE Router</option>
                  <option value="TPLINK_OMADA">TP-Link Omada / EAP Hotspot</option>
                  <option value="HALOTEL_ROUTER">Halotel SIM Router</option>
                  <option value="OPENWRT">OpenWrt / NoDogSplash / CoovaChilli</option>
                  <option value="GENERIC_PORTAL">Generic Captive Portal / Starlink</option>
                  <option value="MANUAL_GATEWAY">Manual Counter Gateway</option>
                </select>
                <input
                  type="text"
                  required
                  value={routerSsid}
                  onChange={(e) => setRouterSsid(e.target.value)}
                  placeholder="Wi-Fi SSID (mf: AVALON-WIFI)"
                  className="h-10 px-3 rounded-xl border border-slate-300 text-xs"
                />
                <input
                  type="text"
                  value={routerIp}
                  onChange={(e) => setRouterIp(e.target.value)}
                  placeholder="IP (mf: 192.168.1.1)"
                  className="h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                />
                <input
                  type="number"
                  min={5}
                  max={300}
                  value={routerSyncInterval}
                  onChange={(e) => setRouterSyncInterval(e.target.value)}
                  placeholder={t('Muda wa Sync (Sekunde, mf: 15)', 'Sync Interval (sec, e.g. 15)')}
                  className="h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                />
                <select
                  value={routerBranchId}
                  onChange={(e) => setRouterBranchId(e.target.value)}
                  className="sm:col-span-2 h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs"
                >
                  <option value="">{t('Tawi Lolote', 'Any Branch')}</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.code})
                    </option>
                    ))}
                </select>
                <input
                  type="url"
                  value={routerControlUrl}
                  onChange={(e) => setRouterControlUrl(e.target.value)}
                  placeholder={t('HTTPS Webhook URL ya hiari (mf: https://router-agent.example/hook)', 'Optional Public HTTPS Webhook URL')}
                  className="sm:col-span-2 h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                />
                <label className="sm:col-span-2 flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 cursor-pointer text-xs">
                  <div>
                    <div className="font-bold text-royal-950">
                      {t('Funga Vocha kwa Kifaa Kimoja (Strict MAC Binding)', 'Strict 1-Device MAC Binding')}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {t('Zuia mteja kugawa vocha moja kwenye simu zaidi ya moja.', 'Prevent sharing one voucher code across multiple phones.')}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={routerStrictMac}
                    onChange={(e) => setRouterStrictMac(e.target.checked)}
                    className="w-4 h-4 accent-royal-900 cursor-pointer shrink-0"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={savingRouter}
                className="w-full h-10 rounded-xl bg-royal-900 hover:bg-royal-800 text-white text-xs font-bold cursor-pointer"
              >
                {savingRouter
                  ? t('Inahifadhi...', 'Saving...')
                  : editingRouterId
                  ? t('Sasisha Router', 'Update Router')
                  : t('+ Sajili Router', '+ Register Router')}
              </button>
            </form>
          </section>

          {user.role === 'OWNER' && securitySettings && (
            <section className="lg:col-span-2 bg-white border-2 border-royal-900/15 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0" />
                  <div>
                    <h3 className="font-display font-bold text-base text-royal-950">
                      {t(
                        'Walinzi wa Utapeli wa Wi-Fi & Tahadhari za Owner',
                        'Hotspot Anti-Fraud Shield & Owner Alerts'
                      )}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {t(
                        'Zuia uzalishaji wa vocha na utume tahadhari ya WhatsApp/SMS kwa Owner papo hapo endapo mfumo utagundua mwenendo wa udanganyifu.',
                        'Automatically block suspicious voucher issuance and send instant WhatsApp/SMS alerts to Owner.'
                      )}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={savingSecSettings || isOffline}
                  onClick={() =>
                    void handlePatchSecuritySettings({
                      emergencyLockdown: !securitySettings.emergencyLockdown,
                    })
                  }
                  className={`min-h-[40px] px-4 rounded-xl text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer transition-colors ${
                    securitySettings.emergencyLockdown
                      ? 'bg-red-700 hover:bg-red-800 text-white'
                      : 'bg-slate-100 hover:bg-red-50 text-red-800 border border-red-200'
                  }`}
                >
                  <Lock className="w-4 h-4" />
                  <span>
                    {securitySettings.emergencyLockdown
                      ? t('Lockdown IMEWASHWA (Zima)', 'Lockdown ON (Click to Unlock)')
                      : t('Emergency Lockdown (Simamisha Vocha)', 'Emergency Lockdown')}
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                {[
                  {
                    key: 'antiFraudEnabled' as const,
                    label: t('Washa Ulinzi Mkuu wa Utapeli', 'Master Anti-Fraud Shield'),
                    val: securitySettings.antiFraudEnabled,
                  },
                  {
                    key: 'blockFreeWithoutOwner' as const,
                    label: t('Zuia Vocha za BURE kwa Staff', 'Block FREE Vouchers for Staff'),
                    val: securitySettings.blockFreeWithoutOwner,
                  },
                  {
                    key: 'autoLockSuspiciousVoucherIssue' as const,
                    label: t('Zuia Kiotomatiki Ikizidi Kikomo', 'Auto-Block on Fraud Trigger'),
                    val: securitySettings.autoLockSuspiciousVoucherIssue,
                  },
                  {
                    key: 'alertOwnerWhatsAppSms' as const,
                    label: t('Tuma Tahadhari WhatsApp/SMS kwa Owner', 'WhatsApp/SMS Owner Alerts'),
                    val: securitySettings.alertOwnerWhatsAppSms,
                  },
                ].map((item) => (
                  <label
                    key={item.key}
                    className={`rounded-xl border p-3 flex items-center justify-between gap-2 cursor-pointer ${
                      item.val
                        ? 'border-emerald-300 bg-emerald-50/70 text-royal-950'
                        : 'border-slate-200 bg-slate-50 text-slate-600'
                    }`}
                  >
                    <span className="font-semibold leading-snug">{item.label}</span>
                    <input
                      type="checkbox"
                      checked={item.val}
                      disabled={savingSecSettings || isOffline}
                      onChange={(e) =>
                        void handlePatchSecuritySettings({ [item.key]: e.target.checked })
                      }
                      className="w-4 h-4 accent-emerald-700 rounded cursor-pointer shrink-0"
                    />
                  </label>
                ))}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {t('Ukomo wa Vocha (Dakika 15)', 'Max Staff Vouchers / 15m')}
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={200}
                    value={securitySettings.maxVouchersPerStaff15Min}
                    onChange={(e) =>
                      setSecuritySettings((prev) =>
                        prev
                          ? { ...prev, maxVouchersPerStaff15Min: Number(e.target.value) || 12 }
                          : prev
                      )
                    }
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {t('Ukomo wa Kukata Vocha / Saa 1', 'Max Staff Revokes / 1h')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={securitySettings.maxRevokesPerStaffHour}
                    onChange={(e) =>
                      setSecuritySettings((prev) =>
                        prev
                          ? { ...prev, maxRevokesPerStaffHour: Number(e.target.value) || 3 }
                          : prev
                      )
                    }
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {t('Kikomo cha Kukosea Kodi', 'Max Wrong Voucher Guesses')}
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={50}
                    value={securitySettings.maxFailedVoucherAttempts15Min}
                    onChange={(e) =>
                      setSecuritySettings((prev) =>
                        prev
                          ? { ...prev, maxFailedVoucherAttempts15Min: Number(e.target.value) || 5 }
                          : prev
                      )
                    }
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="button"
                    disabled={savingSecSettings || isOffline}
                    onClick={() =>
                      void handlePatchSecuritySettings({
                        maxVouchersPerStaff15Min: securitySettings.maxVouchersPerStaff15Min,
                        maxRevokesPerStaffHour: securitySettings.maxRevokesPerStaffHour,
                        maxFailedVoucherAttempts15Min:
                          securitySettings.maxFailedVoucherAttempts15Min,
                      })
                    }
                    className="w-full h-10 rounded-xl bg-royal-900 hover:bg-royal-800 text-amber-300 text-xs font-extrabold cursor-pointer disabled:opacity-60"
                  >
                    {savingSecSettings
                      ? t('Inahifadhi...', 'Saving...')
                      : t('Hifadhi Vikomo', 'Save Limits')}
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* Site Hardware Checklist & Cost Estimate PDF Section */}
          <section className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-start gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-royal-900 text-amber-300 flex items-center justify-center shrink-0">
                  <FileDown className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="font-bold text-royal-950 text-sm sm:text-base">
                    {t(
                      'Mahitaji ya Kufunga Site ya Wi-Fi & Makadirio ya Gharama (PDF)',
                      'Wi-Fi Site Hardware Checklist & Cost Estimate (PDF)'
                    )}
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {t(
                      'Orodha kamili ya vifaa vya kununua dukani kwa kila site pamoja na makadirio ya gharama na mpango wa laini ya 100k.',
                      'Complete hardware shopping list per site with realistic TZS cost estimates and 100k SIM router setup.'
                    )}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
                  <label className="text-[11px] font-bold text-slate-600">
                    {t('Idadi ya Site:', 'Sites:')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={kitSiteCount}
                    onChange={(e) =>
                      setKitSiteCount(Math.max(1, Math.min(20, Number(e.target.value) || 1)))
                    }
                    className="w-12 h-7 px-1.5 text-center rounded-lg border border-slate-300 text-xs font-mono font-bold text-royal-950 bg-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setKitIncludeUps((v) => !v)}
                  className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold cursor-pointer ${
                    kitIncludeUps
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                      : 'border-slate-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  {kitIncludeUps
                    ? t('✓ Pamoja na Mini UPS', '✓ With Mini UPS')
                    : t('Bila Mini UPS', 'Without Mini UPS')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadHotspotSiteKitPdf({
                      siteCount: kitSiteCount,
                      lang,
                      includeUps: kitIncludeUps,
                    })
                  }
                  className="min-h-[40px] px-4 rounded-xl bg-royal-900 hover:bg-royal-800 text-amber-300 text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
                >
                  <FileDown className="w-4 h-4" />
                  <span>
                    {t(
                      `Pakua PDF (${kitSiteCount} Site)`,
                      `Download PDF (${kitSiteCount} Site${kitSiteCount > 1 ? 's' : ''})`
                    )}
                  </span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5 font-bold">#</th>
                    <th className="px-3 py-2.5 font-bold">
                      {t('Kifaa & Kazi Yake', 'Equipment & Purpose')}
                    </th>
                    <th className="px-3 py-2.5 font-bold text-right whitespace-nowrap">
                      {t(
                        `Makadirio (${kitSiteCount} Site)`,
                        `Est. Cost (${kitSiteCount} Site${kitSiteCount > 1 ? 's' : ''})`
                      )}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(kitIncludeUps
                    ? HOTSPOT_SITE_KIT_ITEMS
                    : HOTSPOT_SITE_KIT_ITEMS.filter((i) => i.required)
                  ).map((item) => {
                    const minTotal = item.minTzs * kitSiteCount;
                    const maxTotal = item.maxTzs * kitSiteCount;
                    return (
                      <tr key={item.code} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 font-mono font-bold text-royal-900 align-top">
                          {item.code}
                        </td>
                        <td className="px-3 py-2.5 align-top">
                          <div className="font-bold text-royal-950">
                            {lang === 'sw' ? item.nameSw : item.nameEn}
                          </div>
                          <div className="text-slate-600 mt-0.5">
                            {lang === 'sw' ? item.roleSw : item.roleEn}
                          </div>
                          <div className="text-[11px] text-amber-800 mt-0.5">
                            {lang === 'sw' ? item.noteSw : item.noteEn}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold text-emerald-700 whitespace-nowrap align-top">
                          {minTotal === maxTotal
                            ? formatTzs(minTotal)
                            : `${formatTzs(minTotal)} - ${Math.round(maxTotal).toLocaleString('en-US')}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {HOTSPOT_BUDGET_SCENARIOS.map((sc) => {
                const scMin = (sc.minTotalTzs + (kitIncludeUps ? 65_000 : 0)) * kitSiteCount;
                const scMax = (sc.maxTotalTzs + (kitIncludeUps ? 95_000 : 0)) * kitSiteCount;
                return (
                  <div
                    key={sc.titleEn}
                    className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 flex flex-col justify-between gap-2"
                  >
                    <div>
                      <div className="text-xs font-extrabold text-royal-950">
                        {lang === 'sw' ? sc.titleSw : sc.titleEn}
                      </div>
                      <p className="text-[11px] text-slate-600 mt-1">
                        {lang === 'sw' ? sc.descSw : sc.descEn}
                      </p>
                    </div>
                    <div className="pt-2 border-t border-amber-200/80 flex items-center justify-between">
                      <span className="text-[11px] font-bold text-amber-900">
                        {t('Makadirio ya Jumla:', 'Est. Total:')}
                      </span>
                      <span className="font-mono font-extrabold text-xs text-emerald-800">
                        {formatTzs(scMin)} - {Math.round(scMax).toLocaleString('en-US')}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {printVoucher && (
        <div className="hidden print:block thermal-receipt-print font-mono text-[11px] leading-snug text-black p-2 max-w-[300px] mx-auto">
          <div className="text-center border-b border-dashed border-black pb-2 mb-2">
            <div className="font-bold text-sm">AVALON WI-FI HOTSPOT</div>
            <div>0613 601 119 / 0747 401 119</div>
          </div>
          <div className="space-y-1">
            <div>Voucher: <strong>{printVoucher.voucherCode}</strong></div>
            <div>Mteja: {printVoucher.customerName}</div>
            {printVoucher.customerPhone && <div>Simu: {printVoucher.customerPhone}</div>}
            <div>Kifurushi: {printVoucher.planName} ({printVoucher.speedLimitMbps || 3} Mbps)</div>
            <div>Malipo: {formatTzs(printVoucher.amountTzs)} ({printVoucher.paymentMethod})</div>
            <div>Imeanza: {formatDateTime(printVoucher.startedAt)}</div>
            <div>Inaisha: {formatDateTime(printVoucher.expiresAt)}</div>
          </div>
          <div className="text-center border-t border-dashed border-black pt-2 mt-2 text-[10px]">
            Asante kwa kutumia AVALON Wi-Fi!
          </div>
        </div>
      )}

      {printBatchSessions && printBatchSessions.length > 0 && (
        <div className="hidden print:block p-4 bg-white text-black">
          <div className="text-center border-b border-black pb-2 mb-3">
            <div className="font-bold text-base">AVALON WI-FI · VOUCHER CARDS ({printBatchSessions.length})</div>
            <div className="text-xs">0613 601 119 · Unganisha Wi-Fi kisha ingiza kodi yako</div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {printBatchSessions.map((card) => (
              <div
                key={card.id}
                className="border border-dashed border-black rounded-lg p-3 font-mono text-xs break-inside-avoid space-y-1"
              >
                <div className="flex items-center justify-between font-bold text-[11px] border-b border-slate-300 pb-1">
                  <span>AVALON WI-FI</span>
                  <span>{formatTzs(card.amountTzs)}</span>
                </div>
                <div className="text-base font-black tracking-wider py-0.5 text-center bg-slate-100 rounded">
                  {card.voucherCode}
                </div>
                <div className="text-[10px] flex items-center justify-between">
                  <span>{card.planName}</span>
                  <span>{card.speedLimitMbps || 3} Mbps</span>
                </div>
                <div className="text-[9px] text-slate-600">
                  Exp: {formatDateTime(card.expiresAt)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        isOpen={Boolean(pendingDelete) || Boolean(pendingBulkDelete)}
        itemLabel={pendingBulkDelete?.label || pendingDelete?.label || ''}
        isDeleting={deletingItem}
        onCancel={() => {
          setPendingDelete(null);
          setPendingBulkDelete(null);
        }}
        onConfirm={() => {
          if (pendingBulkDelete) {
            void handleConfirmBulkDelete();
          } else {
            void handleConfirmDelete();
          }
        }}
      />

      {batchModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setBatchModalOpen(false)}
        >
          <form
            onSubmit={handleCreateVoucherBatch}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-royal-950 text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-amber-400" />
                <h3 className="font-bold text-sm">
                  {t('Zalisha Kadi za Vocha kwa Pamoja (Batch Cards)', 'Generate Batch Voucher Cards')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setBatchModalOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-white/10 inline-flex items-center justify-center text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3.5 text-xs">
              <p className="text-slate-600 leading-relaxed">
                {t(
                  'Tengeneza kadi 2 hadi 50 kwa mkupuo mmoja tayari kwa kuchapisha (A4 Grid) au kugawa kwa wateja wa kaunta.',
                  'Create 2 to 50 voucher cards in one batch ready for A4 grid printing or counter distribution.'
                )}
              </p>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {t('Kifurushi cha Wi-Fi *', 'Wi-Fi Package *')}
                </label>
                <select
                  value={selectedPlanId}
                  onChange={(e) => setSelectedPlanId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs font-semibold"
                >
                  {plans
                    .filter((p) => p.active)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.speedLimitMbps || 3} Mbps) — {formatTzs(p.priceTzs)}
                      </option>
                    ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {t('Idadi ya Kadi (2–50)', 'Card Count (2–50)')}
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={50}
                    required
                    value={batchCount}
                    onChange={(e) => setBatchCount(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {t('Njia ya Malipo', 'Payment Method')}
                  </label>
                  <select
                    value={batchPaymentMethod}
                    onChange={(e) =>
                      setBatchPaymentMethod(e.target.value as HotspotSession['paymentMethod'])
                    }
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs"
                  >
                    <option value="CASH">Cash</option>
                    <option value="MOBILE_MONEY">Mobile Money</option>
                    <option value="CARD">Card / Bank</option>
                    {user.role === 'OWNER' && <option value="FREE">Complimentary / Free</option>}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {t('Jina la Kundi / Kadi', 'Card Label Prefix')}
                </label>
                <input
                  type="text"
                  maxLength={32}
                  value={batchLabelPrefix}
                  onChange={(e) => setBatchLabelPrefix(e.target.value)}
                  placeholder="Avalon Card"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setBatchModalOpen(false)}
                className="h-9 px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={creatingBatch || !selectedPlanId}
                className="h-9 px-4 rounded-xl bg-royal-900 hover:bg-royal-800 text-amber-300 text-xs font-extrabold cursor-pointer disabled:opacity-60"
              >
                {creatingBatch ? t('Inazalisha...', 'Generating...') : t('Zalisha Kadi Sasa', 'Generate Cards')}
              </button>
            </div>
          </form>
        </div>
      )}

      {scriptModalRouter && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 bg-royal-950 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Terminal className="w-5 h-5 text-amber-400 shrink-0" />
                <div>
                  <h3 className="font-display font-bold text-sm sm:text-base">
                    {t(
                      `Muunganisho wa Router · ${scriptModalRouter.name}`,
                      `Router Setup & Bridge · ${scriptModalRouter.name}`
                    )}
                  </h3>
                  <p className="text-[11px] text-blue-200 tabular-nums">
                    SSID: <span className="font-mono">{scriptModalRouter.ssid}</span> · ID:{' '}
                    <span className="font-mono">{scriptModalRouter.id}</span> · Sync:{' '}
                    {scriptModalRouter.syncIntervalSec || 15}s
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setScriptModalRouter(null)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-xl bg-slate-100 p-1 gap-1">
                  {([
                    { id: 'MIKROTIK', label: 'MikroTik v6/v7' },
                    { id: 'OPENWRT', label: 'OpenWrt / CoovaChilli' },
                    { id: 'OMADA_API', label: 'Omada / Huawei / API' },
                  ] as const).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setScriptTab(item.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                        scriptTab === item.id
                          ? 'bg-royal-900 text-amber-300'
                          : 'text-slate-600 hover:text-royal-950'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={testingRouterId === scriptModalRouter.id || isOffline}
                  onClick={() => void handleTestRouterSync(scriptModalRouter)}
                  className="min-h-[34px] px-3 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Activity className="w-3.5 h-3.5" />
                  <span>
                    {testingRouterId === scriptModalRouter.id
                      ? t('Inapima...', 'Testing...')
                      : t('Pima Muunganiko', 'Run Live Diagnostic')}
                  </span>
                </button>
              </div>

              {routerDiagnostics[scriptModalRouter.id] && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs space-y-1 tabular-nums">
                  <div className="font-bold text-royal-950">
                    {t('Ripoti ya Afya ya Router:', 'Router Bridge Health:')}{' '}
                    <span className="text-emerald-700">{routerDiagnostics[scriptModalRouter.id].healthStatus}</span>
                  </div>
                  <div className="text-slate-600">
                    {t('Wateja Hai:', 'Active Sessions:')} {routerDiagnostics[scriptModalRouter.id].activeSessionsCount} ·{' '}
                    {t('Wanasubiri Kukatwa:', 'Pending Disconnects:')} {routerDiagnostics[scriptModalRouter.id].pendingDisconnectsCount}
                    {routerDiagnostics[scriptModalRouter.id].lastSyncIp
                      ? ` · IP: ${routerDiagnostics[scriptModalRouter.id].lastSyncIp}`
                      : ''}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {t('Live Server URL ya Avalon (inayopatikana mtandaoni):', 'Live Avalon Server URL:')}
                </label>
                <input
                  type="url"
                  value={scriptServerOrigin}
                  onChange={(e) => setScriptServerOrigin(e.target.value)}
                  placeholder="https://your-avalon-domain.run.app"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                />
                {scriptServerOrigin.includes('localhost') && (
                  <p className="text-[11px] text-amber-700 font-semibold mt-1">
                    {t(
                      'Uko kwenye localhost: ukishapublish mfumo mtandaoni, badilisha URL hii iwe https://... ya server yako kabla ya kupaste kwenye router.',
                      'You are viewing localhost: replace this with your live https://... domain before pasting into the router.'
                    )}
                  </p>
                )}
              </div>

              {scriptTab === 'OMADA_API' ? (
                <div className="space-y-3">
                  <div className="rounded-xl bg-blue-50 border border-blue-200 p-3.5 text-royal-950 space-y-1.5 leading-relaxed">
                    <div className="font-bold">
                      {t('Muunganiko wa Captive Portal API (TP-Link Omada / Huawei / Starlink / Custom):', 'Captive Portal & Webhook Integration:')}
                    </div>
                    <p className="text-slate-700">
                      {t(
                        'Weka URL ya Redirect Portal kwenye controller yako, kisha tuma maombi ya uthibitisho na header ya Bearer Token hapa chini.',
                        'Set the Captive Portal Redirect URL on your controller and call the verify/sync endpoints using the Bearer token.'
                      )}
                    </p>
                  </div>
                  <div className="bg-slate-950 text-emerald-300 rounded-xl p-3.5 font-mono text-[11px] leading-relaxed space-y-2 overflow-x-auto">
                    <div>
                      <span className="text-slate-400"># 1. Captive Portal Redirect URL:</span>
                      <div>{`${scriptServerOrigin.trim().replace(/\/+$/, '')}/wifi?router=${scriptModalRouter.id}&mac=$(mac)&ip=$(ip)&ssid=${encodeURIComponent(scriptModalRouter.ssid)}`}</div>
                    </div>
                    <div>
                      <span className="text-slate-400"># 2. Verify Voucher Endpoint (POST JSON):</span>
                      <div>{`${scriptServerOrigin.trim().replace(/\/+$/, '')}/api/hotspot/router-verify-voucher`}</div>
                      <div className="text-slate-300">{`Body: { "routerId": "${scriptModalRouter.id}", "voucherCode": "AV-XXXX-XXXX", "mac": "AA:BB:CC:11:22:33", "ip": "10.5.50.12" }`}</div>
                    </div>
                    <div>
                      <span className="text-slate-400"># 3. Sync & Auto-Cut Poll (POST JSON):</span>
                      <div>{`${scriptServerOrigin.trim().replace(/\/+$/, '')}/api/hotspot/router-sync`}</div>
                      <div className="text-slate-300">{`Header: Authorization: Bearer ${routerPlainTokens[scriptModalRouter.id] || '<ROTATE_TOKEN_TO_VIEW>'}`}</div>
                    </div>
                  </div>
                </div>
              ) : !routerPlainTokens[scriptModalRouter.id] ? (
                <div className="rounded-xl bg-amber-50 border border-amber-300 p-4 space-y-2.5">
                  <div className="font-bold text-amber-950">
                    {t(
                      'Kwa usalama, Token ya router hii ilishahifadhiwa kwa siri (hashed). Bonyeza kitufe hapa chini kuzalisha Token mpya ili script ikamilike:',
                      'For security, this router token is stored hashed. Generate a fresh token below to embed it in your copy-ready script:'
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={!canConfigure || isOffline}
                    onClick={() => void handleRotateRouterToken(scriptModalRouter)}
                    className="min-h-[40px] px-4 rounded-xl bg-royal-900 hover:bg-royal-800 text-amber-300 text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>{t('Zalisha Token & Fungua Script', 'Generate Token & Build Script')}</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-royal-950">
                      {scriptTab === 'OPENWRT'
                        ? t('OpenWrt / OpenNDS Shell Agent:', 'OpenWrt / OpenNDS Shell Agent:')
                        : t('MikroTik Terminal Script (Speed Profiles + Auto-Cut):', 'MikroTik Terminal Script (Speed Profiles + Auto-Cut):')}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(
                          `mkscript-${scriptTab}-${scriptModalRouter.id}`,
                          scriptTab === 'OPENWRT'
                            ? buildOpenwrtAutoSetupScript({
                                serverOrigin: scriptServerOrigin,
                                routerId: scriptModalRouter.id,
                                token: routerPlainTokens[scriptModalRouter.id],
                              })
                            : buildMikrotikAutoSetupScript({
                                serverOrigin: scriptServerOrigin,
                                routerId: scriptModalRouter.id,
                                ssid: scriptModalRouter.ssid,
                                token: routerPlainTokens[scriptModalRouter.id],
                                syncIntervalSec: scriptModalRouter.syncIntervalSec || 15,
                              })
                        )
                      }
                      className="min-h-[36px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedKey === `mkscript-${scriptTab}-${scriptModalRouter.id}` ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {copiedKey === `mkscript-${scriptTab}-${scriptModalRouter.id}`
                          ? t('Imenakiliwa!', 'Copied!')
                          : t('Nakili Script', 'Copy Script')}
                      </span>
                    </button>
                  </div>
                  <pre className="bg-slate-950 text-emerald-300 rounded-xl p-3.5 font-mono text-[11px] leading-relaxed overflow-x-auto whitespace-pre-wrap break-all max-h-72">
                    {scriptTab === 'OPENWRT'
                      ? buildOpenwrtAutoSetupScript({
                          serverOrigin: scriptServerOrigin,
                          routerId: scriptModalRouter.id,
                          token: routerPlainTokens[scriptModalRouter.id],
                        })
                      : buildMikrotikAutoSetupScript({
                          serverOrigin: scriptServerOrigin,
                          routerId: scriptModalRouter.id,
                          ssid: scriptModalRouter.ssid,
                          token: routerPlainTokens[scriptModalRouter.id],
                          syncIntervalSec: scriptModalRouter.syncIntervalSec || 15,
                        })}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {planEditModalOpen && editingPlanId && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={handleCancelEditPlan}
        >
          <form
            onSubmit={handleSavePlan}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-royal-950 text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Pencil className="w-4 h-4 text-amber-400" />
                <h3 className="font-bold text-sm">
                  {t('Hariri Kifurushi cha Wi-Fi', 'Edit Wi-Fi Package')}
                </h3>
              </div>
              <button
                type="button"
                onClick={handleCancelEditPlan}
                className="w-8 h-8 rounded-lg hover:bg-white/10 inline-flex items-center justify-center text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {t('Jina la Kifurushi *', 'Package Name *')}
                </label>
                <input
                  type="text"
                  required
                  value={planName}
                  onChange={(e) => setPlanName(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs font-semibold text-royal-950"
                />
              </div>

              <div>
                <div className="text-[11px] font-bold text-slate-600 mb-1">
                  {t('Chagua Muda Haraka:', 'Quick Duration Presets:')}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: 'Dak 30', mins: '30' },
                    { label: 'Saa 1', mins: '60' },
                    { label: 'Masaa 2', mins: '120' },
                    { label: 'Masaa 6', mins: '360' },
                    { label: 'Siku 1', mins: '1440' },
                    { label: 'Wiki 1', mins: '10080' },
                    { label: 'Mwezi 1', mins: '43200' },
                  ].map((preset) => (
                    <button
                      key={preset.mins}
                      type="button"
                      onClick={() => setPlanMinutes(preset.mins)}
                      className={`px-2 py-1 rounded-lg border text-[10px] font-bold cursor-pointer ${
                        planMinutes === preset.mins
                          ? 'bg-royal-900 text-amber-300 border-royal-900'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {t('Muda (Dakika) *', 'Duration (Minutes) *')}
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
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {t('Bei (TZS) *', 'Price (TZS) *')}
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
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {t('Kasi (Mbps)', 'Speed Limit (Mbps)')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={planSpeedMbps}
                    onChange={(e) => setPlanSpeedMbps(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {t('Ukomo wa Data (MB)', 'Data Cap (MB, 0=Unlim)')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={planDataCapMb}
                    onChange={(e) => setPlanDataCapMb(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                  />
                </div>
              </div>

              <label className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 cursor-pointer">
                <div>
                  <div className="font-bold text-royal-950">
                    {t('Kifurushi Kionekane kwa Wateja', 'Package Active & Visible')}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {t('Zima ikiwa hutaki kiuzwe kwa sasa bila kukifuta.', 'Pause temporarily without deleting.')}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={planActive}
                  onChange={(e) => setPlanActive(e.target.checked)}
                  className="w-4 h-4 accent-royal-900 cursor-pointer"
                />
              </label>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleCancelEditPlan}
                className="h-9 px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={savingPlan}
                className="h-9 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-extrabold cursor-pointer disabled:opacity-60"
              >
                {savingPlan
                  ? t('Inahifadhi...', 'Saving...')
                  : t('Hifadhi Mabadiliko', 'Save Changes')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
