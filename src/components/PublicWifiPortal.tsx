import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Loader2,
  Phone,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Ticket,
  User,
  Wifi,
  AlertCircle,
  ArrowLeft,
} from 'lucide-react';
import avalonEagleLogo from '../assets/avalon-eagle.png';
import { useLanguage } from '../i18n';
import { formatTzs } from '../utils/formatters';
import { AvalonAnthemControl } from './AvalonAnthemControl';
import { SeasonalHolidayBanner } from './SeasonalHolidayBanner';

interface PublicPlan {
  id: string;
  name: string;
  durationMinutes: number;
  priceTzs: number;
  speedLimitMbps: number;
  dataCapMb: number;
}

interface PublicRouter {
  id: string;
  name: string;
  ssid: string;
  routerType: string;
  branchId: string | null;
}

interface PortalInfoResponse {
  plans: PublicPlan[];
  routers: PublicRouter[];
  supportPhone: string;
  supportWhatsapp: string;
  serverTimeIso: string;
}

interface PendingApplicationState {
  applicationCode: string;
  statusToken: string;
  customerName: string;
  deviceType: string;
  planName: string;
  planPriceTzs: number;
  planDurationMinutes: number;
  paymentPreference: 'CASH_COUNTER' | 'MOBILE_MONEY' | 'HALOPESA';
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
  voucherCodeIssued?: string;
  expiresAt?: string;
  remainingSeconds?: number;
  promoSpinToken?: {
    promoCode: string;
    tokenAmountTzs: number;
    status: string;
  } | null;
}

const STORAGE_KEY = 'avalon_public_wifi_pending_app_v1';

function formatRemaining(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
}

function formatDurationLabel(minutes: number, lang: 'sw' | 'en'): string {
  if (minutes >= 1440) {
    const days = Math.round((minutes / 1440) * 10) / 10;
    return lang === 'sw' ? `Siku ${days}` : `${days} Day(s)`;
  }
  if (minutes >= 60) {
    const hrs = Math.round((minutes / 60) * 10) / 10;
    return lang === 'sw' ? `Masaa ${hrs}` : `${hrs} Hr(s)`;
  }
  return lang === 'sw' ? `Dakika ${minutes}` : `${minutes} Min`;
}

interface PublicWifiPortalProps {
  onBackHome?: () => void;
}

export const PublicWifiPortal: React.FC<PublicWifiPortalProps> = ({ onBackHome }) => {
  const { lang, setLang, t } = useLanguage();
  const [tab, setTab] = useState<'BUY' | 'CHECK'>('BUY');
  const [portalInfo, setPortalInfo] = useState<PortalInfoResponse | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(true);

  // Query parameters captured from MikroTik / OpenWrt / Huawei / ZTE / TP-Link captive portal redirects
  const captiveMeta = useMemo(() => {
    if (typeof window === 'undefined') {
      return { routerId: '', mac: '', ip: '', ssid: '', voucher: '' };
    }
    const params = new URLSearchParams(window.location.search);
    return {
      routerId: (params.get('router') || params.get('routerId') || '').trim(),
      mac: (
        params.get('mac') ||
        params.get('client_mac') ||
        params.get('clientMac') ||
        ''
      )
        .trim()
        .toUpperCase(),
      ip: (params.get('ip') || params.get('client_ip') || '').trim(),
      ssid: (params.get('ssid') || '').trim(),
      voucher: (params.get('voucher') || params.get('code') || '').trim().toUpperCase(),
    };
  }, []);

  // Application form state
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [selectedRouterId, setSelectedRouterId] = useState(captiveMeta.routerId);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deviceType, setDeviceType] = useState('');
  const [paymentPreference, setPaymentPreference] = useState<
    'CASH_COUNTER' | 'MOBILE_MONEY' | 'HALOPESA'
  >('CASH_COUNTER');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Active tracked application
  const [trackedApp, setTrackedApp] = useState<PendingApplicationState | null>(() => {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as PendingApplicationState) : null;
    } catch {
      return null;
    }
  });
  const [pollingStatus, setPollingStatus] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [liveCountdownSec, setLiveCountdownSec] = useState<number>(0);

  // Check Voucher / Resume Application tab state
  const [verifyInput, setVerifyInput] = useState(() => captiveMeta.voucher || '');
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<{
    valid: boolean;
    voucherCode?: string;
    planName?: string;
    speedLimitMbps?: number;
    dataCapMb?: number;
    dataUsedMb?: number;
    status?: string;
    expiresAt?: string;
    remainingSeconds?: number;
    routerName?: string;
    deviceBound?: boolean;
    macLocked?: boolean;
    error?: string;
  } | null>(null);

  const loadPortalInfo = useCallback(async () => {
    setLoadingInfo(true);
    try {
      const res = await fetch('/api/public/hotspot/portal-info');
      if (res.ok) {
        const data = (await res.json()) as PortalInfoResponse;
        setPortalInfo(data);
        if (data.plans.length > 0 && !selectedPlanId) {
          setSelectedPlanId(data.plans[0].id);
        }
        if (data.routers.length > 0 && !selectedRouterId) {
          const matchedBySsid = captiveMeta.ssid
            ? data.routers.find(
                (r) => r.ssid.toLowerCase() === captiveMeta.ssid.toLowerCase()
              )
            : null;
          setSelectedRouterId((matchedBySsid || data.routers[0]).id);
        }
      }
    } catch {
      // Ignore network hiccup
    } finally {
      setLoadingInfo(false);
    }
  }, [captiveMeta.ssid, selectedPlanId, selectedRouterId]);

  useEffect(() => {
    void loadPortalInfo();
  }, [loadPortalInfo]);

  const pollApplicationStatus = useCallback(async (app: PendingApplicationState) => {
    if (!app?.applicationCode || !app?.statusToken) return;
    setPollingStatus(true);
    try {
      const res = await fetch(
        `/api/public/hotspot/application-status?code=${encodeURIComponent(
          app.applicationCode
        )}&token=${encodeURIComponent(app.statusToken)}`
      );
      if (res.ok) {
        const data = (await res.json()) as {
          status: PendingApplicationState['status'];
          voucherCodeIssued?: string;
          session?: {
            voucherCode: string;
            expiresAt: string;
            remainingSeconds: number;
          } | null;
          promoSpinToken?: PendingApplicationState['promoSpinToken'];
        };
        const updated: PendingApplicationState = {
          ...app,
          status: data.status,
          voucherCodeIssued: data.voucherCodeIssued || data.session?.voucherCode,
          expiresAt: data.session?.expiresAt,
          remainingSeconds: data.session?.remainingSeconds,
          promoSpinToken: data.promoSpinToken ?? app.promoSpinToken ?? null,
        };
        setTrackedApp(updated);
        if (data.session?.remainingSeconds) {
          setLiveCountdownSec(data.session.remainingSeconds);
        }
        try {
          sessionStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
        } catch {
          // Ignore storage error
        }
      }
    } catch {
      // Ignore transient poll failure
    } finally {
      setPollingStatus(false);
    }
  }, []);

  // Poll automatically every 4 seconds while PENDING
  useEffect(() => {
    if (!trackedApp || trackedApp.status !== 'PENDING') return;
    const timer = setInterval(() => {
      void pollApplicationStatus(trackedApp);
    }, 4000);
    return () => clearInterval(timer);
  }, [trackedApp, pollApplicationStatus]);

  // Live 1-second countdown once voucher is approved
  useEffect(() => {
    if (!trackedApp || trackedApp.status !== 'APPROVED' || !trackedApp.expiresAt) return;
    const tick = () => {
      const expMs = Date.parse(trackedApp.expiresAt || '');
      if (Number.isFinite(expMs)) {
        setLiveCountdownSec(Math.max(0, Math.floor((expMs - Date.now()) / 1000)));
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [trackedApp]);

  const handleSubmitApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!selectedPlanId) {
      setFormError(t('Tafadhali chagua kifurushi kwanza.', 'Please select a Wi-Fi package first.'));
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/public/hotspot/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName,
          customerPhone,
          deviceType: deviceType || 'Smartphone',
          deviceMac: captiveMeta.mac || undefined,
          planId: selectedPlanId,
          routerId: selectedRouterId || undefined,
          paymentPreference,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data.error || t('Imeshindwa kutuma ombi.', 'Could not submit request.'));
        return;
      }
      const nextApp: PendingApplicationState = {
        applicationCode: data.application.applicationCode,
        statusToken: data.statusToken,
        customerName: data.application.customerName,
        deviceType: data.application.deviceType,
        planName: data.application.planName,
        planPriceTzs: data.application.planPriceTzs,
        planDurationMinutes: data.application.planDurationMinutes,
        paymentPreference: data.application.paymentPreference,
        status: data.application.status,
      };
      setTrackedApp(nextApp);
      try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(nextApp));
      } catch {
        // Ignore storage error
      }
    } catch {
      setFormError(t('Hitilafu ya mtandao. Jaribu tena.', 'Network error. Please retry.'));
    } finally {
      setSubmitting(false);
    }
  };

  const verifyVoucherCode = useCallback(async (rawCode: string) => {
    const clean = rawCode.trim().toUpperCase();
    if (!clean) return;
    setVerifyResult(null);
    setVerifying(true);
    try {
      const res = await fetch('/api/public/hotspot/verify-voucher', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voucherCode: clean,
          deviceMac: captiveMeta.mac || undefined,
          routerId: selectedRouterId || captiveMeta.routerId || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setVerifyResult({
          valid: false,
          error: data.error || t('Vocha haikupatikana.', 'Voucher not found.'),
        });
        return;
      }
      setVerifyResult(data);
    } catch {
      setVerifyResult({
        valid: false,
        error: t('Hitilafu ya mtandao.', 'Network error.'),
      });
    } finally {
      setVerifying(false);
    }
  }, [captiveMeta.mac, captiveMeta.routerId, selectedRouterId, t]);

  useEffect(() => {
    if (captiveMeta.voucher) {
      setTab('CHECK');
      setVerifyInput(captiveMeta.voucher);
      void verifyVoucherCode(captiveMeta.voucher);
    }
  }, [captiveMeta.voucher, verifyVoucherCode]);

  const handleVerifyVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    await verifyVoucherCode(verifyInput);
  };

  const handleCopy = (val: string) => {
    try {
      void navigator.clipboard.writeText(val);
      setCopiedCode(val);
      setTimeout(() => setCopiedCode(null), 2000);
    } catch {
      // Ignore
    }
  };

  const selectedPlan = portalInfo?.plans.find((p) => p.id === selectedPlanId) || null;
  const activeRouter = portalInfo?.routers.find((r) => r.id === selectedRouterId) || null;

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col">
      {/* Hardened Public Customer Header (ZERO employee login links or admin menus) */}
      <header className="pt-safe bg-[#071942] text-white border-b border-amber-400/30 px-4 py-3 sticky top-0 z-30 shadow-md">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {onBackHome && (
              <button
                type="button"
                onClick={onBackHome}
                className="min-h-[38px] px-3 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                <span className="hidden sm:inline">{t('Rudi Mwanzo', 'Back Home')}</span>
              </button>
            )}
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src={avalonEagleLogo}
                alt="AVALON WI-FI"
                className="w-9 h-9 rounded-xl border border-amber-400/60 object-cover shrink-0"
              />
              <div className="min-w-0">
                <div className="font-display font-extrabold text-amber-400 text-sm sm:text-base tracking-wide truncate flex items-center gap-1.5">
                  <Wifi className="w-4 h-4 shrink-0" />
                  <span>AVALON WI-FI PORTAL</span>
                </div>
                <div className="text-[11px] text-blue-200 truncate">
                  {activeRouter
                    ? `${activeRouter.ssid} · ${t('Mtandao wa Kasi', 'High-Speed Hotspot')}`
                    : t('Nunua Vocha na Unganisha Intaneti', 'Buy Wi-Fi Voucher & Connect')}
                </div>
              </div>
            </div>
          </div>

          <div className="inline-flex rounded-lg bg-white/10 border border-white/15 p-0.5 text-[11px] font-bold shrink-0">
            <button
              type="button"
              onClick={() => setLang('sw')}
              className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                lang === 'sw' ? 'bg-amber-400 text-[#071942]' : 'text-blue-100 hover:text-white'
              }`}
            >
              SW
            </button>
            <button
              type="button"
              onClick={() => setLang('en')}
              className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                lang === 'en' ? 'bg-amber-400 text-[#071942]' : 'text-blue-100 hover:text-white'
              }`}
            >
              EN
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 px-4 py-6 sm:py-8">
        <div className="max-w-3xl mx-auto space-y-5">
          <SeasonalHolidayBanner compact />
          {/* Customer Mode Switcher */}
          <div className="grid grid-cols-2 gap-2 bg-white p-1.5 rounded-2xl border border-slate-200 shadow-xs">
            <button
              type="button"
              onClick={() => setTab('BUY')}
              className={`min-h-[44px] rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-all ${
                tab === 'BUY'
                  ? 'bg-[#071942] text-amber-400 shadow-sm'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Sparkles className="w-4 h-4" />
              <span>{t('Nunua Vocha Mpya', 'Buy New Voucher')}</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('CHECK')}
              className={`min-h-[44px] rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-all ${
                tab === 'CHECK'
                  ? 'bg-[#071942] text-amber-400 shadow-sm'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Ticket className="w-4 h-4" />
              <span>{t('Angalia Vocha Yangu', 'Check My Voucher')}</span>
            </button>
          </div>

          {tab === 'BUY' && (
            <>
              {/* Tracked Pending or Approved Application Card */}
              {trackedApp && (
                <section
                  className={`rounded-2xl border-2 p-5 sm:p-6 shadow-md space-y-4 ${
                    trackedApp.status === 'APPROVED'
                      ? 'bg-emerald-50 border-emerald-500'
                      : trackedApp.status === 'REJECTED' || trackedApp.status === 'EXPIRED'
                        ? 'bg-rose-50 border-rose-400'
                        : 'bg-amber-50 border-amber-400'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wider ${
                          trackedApp.status === 'APPROVED'
                            ? 'bg-emerald-600 text-white'
                            : trackedApp.status === 'PENDING'
                              ? 'bg-amber-500 text-[#071942]'
                              : 'bg-rose-600 text-white'
                        }`}
                      >
                        {trackedApp.status === 'PENDING' && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        )}
                        {trackedApp.status === 'APPROVED' && (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        {trackedApp.status === 'PENDING'
                          ? t('Inasubiri Malipo / Uthibitisho', 'Awaiting Payment Confirmation')
                          : trackedApp.status === 'APPROVED'
                            ? t('Vocha Imewashwa!', 'Voucher Activated!')
                            : t('Ombi Limekataliwa / Limeisha', 'Request Closed')}
                      </span>
                      <h2 className="font-display text-lg sm:text-xl font-extrabold text-[#071942] mt-2">
                        {trackedApp.customerName} · {trackedApp.planName}
                      </h2>
                      <p className="text-xs text-slate-600">
                        {t('Kifaa:', 'Device:')} <strong>{trackedApp.deviceType}</strong> ·{' '}
                        {t('Kiasi:', 'Amount:')}{' '}
                        <strong className="font-mono">{formatTzs(trackedApp.planPriceTzs)}</strong>
                      </p>
                    </div>

                    <div className="text-right">
                      <div className="text-[10px] font-bold uppercase text-slate-500">
                        {t('Kodi ya Ombi', 'Request Code')}
                      </div>
                      <div className="font-mono text-xl font-extrabold text-[#071942] tracking-wider">
                        {trackedApp.applicationCode}
                      </div>
                    </div>
                  </div>

                  {trackedApp.status === 'PENDING' && (
                    <div className="bg-white rounded-xl border border-amber-200 p-4 space-y-2.5 text-xs sm:text-sm text-slate-700">
                      <div className="font-bold text-[#071942] flex items-center gap-2">
                        <CreditCard className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>
                          {t(
                            'Hatua Inayofuata (Mpe Mhudumu Pesa):',
                            'Next Step (Pay the Attendant):'
                          )}
                        </span>
                      </div>
                      <p className="leading-relaxed">
                        {t(
                          `Tafadhali lipa ${formatTzs(trackedApp.planPriceTzs)} kwa mhudumu wa Avalon (au kwa namba ya malipo), kisha umtajie JINA LAKO ("${trackedApp.customerName}") au kodi "${trackedApp.applicationCode}". Mhudumu akithibitisha kwenye APPLIED VOUCHERS, vocha yako itatokea hapa moja kwa moja na pia utapokea SMS!`,
                          `Please pay ${formatTzs(trackedApp.planPriceTzs)} to the Avalon attendant and mention your NAME ("${trackedApp.customerName}") or code "${trackedApp.applicationCode}". Once confirmed, your voucher will appear automatically right here and via SMS!`
                        )}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => void pollApplicationStatus(trackedApp)}
                          disabled={pollingStatus}
                          className="min-h-[40px] px-3.5 rounded-xl bg-[#071942] text-amber-400 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${pollingStatus ? 'animate-spin' : ''}`} />
                          <span>{t('Angalia Hali Sasa', 'Check Status Now')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setTrackedApp(null);
                            try {
                              sessionStorage.removeItem(STORAGE_KEY);
                            } catch {
                              // Ignore
                            }
                          }}
                          className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 bg-white text-slate-600 text-xs font-semibold cursor-pointer"
                        >
                          {t('Omba Kifurushi Kingine', 'New Request')}
                        </button>
                      </div>
                    </div>
                  )}

                  {trackedApp.status === 'APPROVED' && trackedApp.voucherCodeIssued && (
                    <div className="bg-white rounded-xl border border-emerald-300 p-4 sm:p-5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <div className="text-[11px] font-bold uppercase text-emerald-700">
                            {t('KODI YAKO YA WI-FI VOUCHER', 'YOUR WI-FI VOUCHER CODE')}
                          </div>
                          <div className="font-mono text-2xl sm:text-3xl font-black text-[#071942] tracking-widest mt-1">
                            {trackedApp.voucherCodeIssued}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy(trackedApp.voucherCodeIssued || '')}
                          className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <Copy className="w-4 h-4" />
                          <span>
                            {copiedCode === trackedApp.voucherCodeIssued
                              ? t('Imenakiliwa!', 'Copied!')
                              : t('Nakili Vocha', 'Copy Code')}
                          </span>
                        </button>
                      </div>

                      {liveCountdownSec > 0 ? (
                        <div className="flex items-center gap-2 text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                          <Clock className="w-4 h-4 shrink-0" />
                          <span>
                            {t('Muda Uliobaki:', 'Time Remaining:')}{' '}
                            <span className="font-mono text-sm">
                              {formatRemaining(liveCountdownSec)}
                            </span>{' '}
                            ({t('itakata kiotomatiki muda ukiisha', 'auto-disconnects on expiry')})
                          </span>
                        </div>
                      ) : (
                        <div className="text-xs font-bold text-rose-700">
                          {t('Muda wa kifurushi umekwisha.', 'Package time has expired.')}
                        </div>
                      )}

                      {trackedApp.promoSpinToken && (
                        <div className="rounded-xl bg-[#071942] text-white p-3.5 space-y-2">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-extrabold text-amber-300 uppercase tracking-wider inline-flex items-center gap-1.5">
                              <Sparkles className="w-3.5 h-3.5" />
                              <span>{t('ZAWADI YA PROMO SPIN TOKEN (BURE)', 'FREE PROMO SPIN TOKEN')}</span>
                            </span>
                            <span className="font-mono font-extrabold text-emerald-300">
                              {formatTzs(trackedApp.promoSpinToken.tokenAmountTzs)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-lg font-black tracking-wider text-amber-300">
                              {trackedApp.promoSpinToken.promoCode}
                            </span>
                            <a
                              href="/spin"
                              className="h-8 px-3 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#071942] text-xs font-extrabold inline-flex items-center gap-1"
                            >
                              <span>{t('Cheza Spin Bure', 'Redeem at /spin')}</span>
                            </a>
                          </div>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setTrackedApp(null);
                          try {
                            sessionStorage.removeItem(STORAGE_KEY);
                          } catch {
                            // Ignore
                          }
                        }}
                        className="text-xs font-semibold text-slate-600 underline cursor-pointer"
                      >
                        {t('Nunua Vocha Nyingine', 'Buy Another Voucher')}
                      </button>
                    </div>
                  )}

                  {(trackedApp.status === 'REJECTED' || trackedApp.status === 'EXPIRED') && (
                    <button
                      type="button"
                      onClick={() => {
                        setTrackedApp(null);
                        try {
                          sessionStorage.removeItem(STORAGE_KEY);
                        } catch {
                          // Ignore
                        }
                      }}
                      className="min-h-[40px] px-4 rounded-xl bg-[#071942] text-white text-xs font-bold cursor-pointer"
                    >
                      {t('Tuma Ombi Jipya', 'Submit New Request')}
                    </button>
                  )}
                </section>
              )}

              {/* Step 1 + Step 2 Self-Service Purchase Form */}
              {(!trackedApp || trackedApp.status !== 'PENDING') && (
                <form
                  onSubmit={handleSubmitApplication}
                  className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 sm:p-6 space-y-6"
                >
                  <div>
                    <h1 className="font-display text-lg sm:text-xl font-extrabold text-[#071942]">
                      {t('1. Chagua Kifurushi cha Wi-Fi', '1. Choose Your Wi-Fi Package')}
                    </h1>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {t(
                        'Chagua kifurushi unachotaka, kisha jaza taarifa zako ili mhudumu akupe vocha au utumiwe SMS.',
                        'Select a Wi-Fi plan, fill in your details, and receive your voucher once confirmed.'
                      )}
                    </p>
                  </div>

                  {loadingInfo ? (
                    <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{t('Inapakia vifurushi...', 'Loading Wi-Fi plans...')}</span>
                    </div>
                  ) : !portalInfo || portalInfo.plans.length === 0 ? (
                    <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                      {t(
                        'Hakuna vifurushi vilivyowekwa kwa sasa. Tafadhali wasiliana na mhudumu.',
                        'No Wi-Fi plans are configured yet. Please contact the attendant.'
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {portalInfo.plans.map((plan) => {
                        const active = plan.id === selectedPlanId;
                        return (
                          <button
                            key={plan.id}
                            type="button"
                            onClick={() => setSelectedPlanId(plan.id)}
                            className={`p-4 rounded-2xl border-2 text-left transition-all cursor-pointer flex items-center justify-between gap-3 ${
                              active
                                ? 'border-[#071942] bg-[#071942]/5 ring-2 ring-amber-400/50'
                                : 'border-slate-200 hover:border-slate-300 bg-white'
                            }`}
                          >
                            <div>
                              <div className="font-display font-extrabold text-sm text-[#071942]">
                                {plan.name}
                              </div>
                              <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                                {formatDurationLabel(plan.durationMinutes, lang)} ·{' '}
                                {plan.speedLimitMbps} Mbps{' '}
                                {plan.dataCapMb > 0 ? `(${plan.dataCapMb} MB)` : t('Bila Kikomo', 'Unlimited')}
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="font-mono font-black text-base text-[#071942]">
                                {formatTzs(plan.priceTzs)}
                              </div>
                              {active && (
                                <span className="text-[10px] font-bold text-amber-700">
                                  {t('✓ Umechagua', '✓ Selected')}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="border-t border-slate-100 pt-5 space-y-4">
                    <h2 className="font-display text-base sm:text-lg font-extrabold text-[#071942]">
                      {t('2. Jaza Taarifa Zako', '2. Enter Your Details')}
                    </h2>

                    {formError && (
                      <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{formError}</span>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          {t('Jina Lako Kamili *', 'Your Full Name *')}
                        </label>
                        <div className="relative">
                          <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            required
                            maxLength={60}
                            value={customerName}
                            onChange={(e) => setCustomerName(e.target.value)}
                            placeholder={t('Mfano: Juma Mwamba', 'e.g. Juma Mwamba')}
                            className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-200 text-sm focus:border-[#071942]"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          {t('Namba ya Simu (Kupokea SMS ya Vocha) *', 'Phone Number (For SMS Voucher) *')}
                        </label>
                        <div className="relative">
                          <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="tel"
                            required
                            maxLength={18}
                            value={customerPhone}
                            onChange={(e) => setCustomerPhone(e.target.value)}
                            placeholder="07XX XXX XXX"
                            className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-200 text-sm focus:border-[#071942]"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          {t('Aina ya Simu / Kifaa *', 'Phone / Device Type *')}
                        </label>
                        <div className="relative">
                          <Smartphone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            required
                            maxLength={50}
                            value={deviceType}
                            onChange={(e) => setDeviceType(e.target.value)}
                            placeholder={t('Mfano: Tecno Spark, Samsung, iPhone, Laptop', 'e.g. Samsung, iPhone, Laptop')}
                            className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-200 text-sm focus:border-[#071942]"
                          />
                        </div>
                        <div className="flex flex-wrap gap-1.5 mt-1.5">
                          {['Samsung', 'Tecno / Infinix', 'iPhone', 'Laptop / PC'].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setDeviceType(preset)}
                              className="px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-[10px] font-semibold text-slate-700 cursor-pointer"
                            >
                              {preset}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          {t('Njia ya Malipo', 'Payment Method')}
                        </label>
                        <select
                          value={paymentPreference}
                          onChange={(e) =>
                            setPaymentPreference(
                              e.target.value as 'CASH_COUNTER' | 'MOBILE_MONEY' | 'HALOPESA'
                            )
                          }
                          className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white"
                        >
                          <option value="CASH_COUNTER">
                            {t('💵 Lipa Taslimu Kwa Mfanyakazi (Cash)', '💵 Pay Cash at Attendant Counter')}
                          </option>
                          <option value="MOBILE_MONEY">
                            {t('📱 Lipa Kwa Simu (M-Pesa / Yas / Airtel)', '📱 Mobile Money (M-Pesa / Yas / Airtel)')}
                          </option>
                          <option value="HALOPESA">
                            {t('📱 HaloPesa', '📱 HaloPesa')}
                          </option>
                        </select>
                      </div>
                    </div>

                    {portalInfo && portalInfo.routers.length > 1 && (
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          {t('Eneo / Router ya Wi-Fi Unayounganisha', 'Wi-Fi Hotspot Router / Location')}
                        </label>
                        <select
                          value={selectedRouterId}
                          onChange={(e) => setSelectedRouterId(e.target.value)}
                          className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white"
                        >
                          {portalInfo.routers.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.ssid} — {r.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {captiveMeta.mac && (
                      <div className="text-[11px] font-mono text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5 inline-flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Device MAC Detected: {captiveMeta.mac}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={submitting || !selectedPlan}
                      className="w-full min-h-[48px] rounded-xl bg-gradient-to-r from-[#071942] to-[#0f2c70] hover:from-[#0a235a] hover:to-[#133688] text-amber-400 font-display font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 shadow-sm"
                    >
                      {submitting ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>{t('Inatuma Ombi...', 'Submitting Request...')}</span>
                        </>
                      ) : (
                        <>
                          <Wifi className="w-4 h-4" />
                          <span>
                            {t('Tuma Ombi la Vocha', 'Request Wi-Fi Voucher')}
                            {selectedPlan ? ` (${formatTzs(selectedPlan.priceTzs)})` : ''}
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </>
          )}

          {tab === 'CHECK' && (
            <form
              onSubmit={handleVerifyVoucher}
              className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 sm:p-6 space-y-4"
            >
              <div>
                <h2 className="font-display text-lg font-extrabold text-[#071942]">
                  {t('Hakiki Muda wa Vocha Yako', 'Check Voucher Remaining Time')}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t(
                    'Ingiza kodi ya vocha uliyopewa (mfano: AV-9K4M-2P7Q) kuona muda uliobaki na kufungua mtandao.',
                    'Enter your voucher code (e.g. AV-9K4M-2P7Q) to verify remaining time and link your device.'
                  )}
                </p>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={verifyInput}
                  onChange={(e) => setVerifyInput(e.target.value.toUpperCase())}
                  placeholder="AV-XXXX-XXXX"
                  className="flex-1 h-12 px-4 rounded-xl border border-slate-200 font-mono text-base uppercase tracking-wider"
                />
                <button
                  type="submit"
                  disabled={verifying || !verifyInput.trim()}
                  className="min-h-[48px] px-6 rounded-xl bg-[#071942] text-amber-400 text-xs font-extrabold cursor-pointer disabled:opacity-60"
                >
                  {verifying ? t('Inakagua...', 'Checking...') : t('Angalia Vocha', 'Verify Voucher')}
                </button>
              </div>

              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-[11px] text-slate-600 leading-relaxed">
                <strong>{t('Kidokezo cha Simu (iPhone / Android):', 'Phone Tip (iPhone / Android):')}</strong>{' '}
                {t(
                  'Ikiwa mtandao ukikata ukibadilisha Wi-Fi, zima "Private Wi-Fi Address / Randomized MAC" kwenye mipangilio ya Wi-Fi ya AVALON ili router ikukumbuke.',
                  'If you get disconnected when rejoining, turn off "Private Wi-Fi Address / Randomized MAC" in your Wi-Fi settings for AVALON so the router recognizes your phone.'
                )}
              </div>

              {verifyResult && (
                <div
                  className={`p-4 rounded-xl border text-xs space-y-1.5 ${
                    verifyResult.valid
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                      : 'bg-rose-50 border-rose-300 text-rose-800'
                  }`}
                >
                  {verifyResult.error ? (
                    <div className="font-bold">{verifyResult.error}</div>
                  ) : (
                    <>
                      <div className="font-extrabold text-sm">
                        {verifyResult.voucherCode} — {verifyResult.status}
                      </div>
                      <div className="tabular-nums">
                        {t('Kifurushi:', 'Plan:')} <strong>{verifyResult.planName}</strong> ·{' '}
                        {verifyResult.speedLimitMbps || 3} Mbps ·{' '}
                        {verifyResult.dataCapMb && verifyResult.dataCapMb > 0
                          ? `${verifyResult.dataUsedMb || 0}/${verifyResult.dataCapMb} MB`
                          : t('Data Bila Kikomo', 'Unlimited Data')}{' '}
                        · {t('Router:', 'Router:')} {verifyResult.routerName}
                      </div>
                      {verifyResult.valid && typeof verifyResult.remainingSeconds === 'number' ? (
                        <div className="space-y-1">
                          <div className="font-mono font-bold text-sm text-emerald-700 tabular-nums">
                            {t('Muda Uliobaki:', 'Remaining:')}{' '}
                            {formatRemaining(verifyResult.remainingSeconds)}
                          </div>
                          {verifyResult.deviceBound && (
                            <div className="text-[11px] font-semibold text-emerald-800">
                              {t(
                                '✓ Kifaa chako kimeunganishwa na vocha hii! Subiri sekunde 10–15 intaneti ifunguke.',
                                '✓ Your device is now linked! Internet access unlocks within 10–15 seconds.'
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="font-bold text-rose-700">
                          {t('Vocha hii muda wake umeisha au imefungwa.', 'This voucher has expired or been revoked.')}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </form>
          )}

          {/* Support Footer */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                {t(
                  'Mfumo Salama wa Avalon Wi-Fi · Muda ukiisha kifurushi kinakata kiotomatiki.',
                  'Secured Avalon Wi-Fi · Automatic expiry disconnect enabled.'
                )}
              </span>
            </div>
            {portalInfo?.supportPhone && (
              <div className="font-bold text-[#071942]">
                {t('Msaada:', 'Support:')} {portalInfo.supportPhone}
              </div>
            )}
          </div>
        </div>
      </main>
      <AvalonAnthemControl variant="corner" />
    </div>
  );
};
