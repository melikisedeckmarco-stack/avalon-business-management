import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  MapPin,
  Search,
  ShieldCheck,
  Store,
} from 'lucide-react';
import { formatTzs } from '../utils/formatters.ts';
import { QrCodeBox } from './QrCodeBox.tsx';
import { AvalonPayAgentOtcSection } from './AvalonPayAgentOtcSection.tsx';
import { AvalonPayAgentCustomerServiceSection } from './AvalonPayAgentCustomerServiceSection.tsx';

const AGENT_TOKEN_STORAGE_KEY = 'avalon_pay_agent_token_v1';

export type AvalonPayAgentSelfProfile = AgentSelfProfile;

export interface AgentSelfProfile {
  agentCode: string;
  tillNumber: string;
  businessName: string;
  ownerName: string;
  phone: string;
  nidaMasked: string;
  nidaVerified: boolean;
  region: string;
  districtArea: string;
  floatBalanceTzs: number;
  commissionEarnedTzs?: number;
  dailyLimitTzs: number;
  status: 'TRIAL' | 'ACTIVE' | 'FROZEN';
  createdAt: string;
  updatedAt: string;
}

interface PublicAgentDirectoryItem {
  agentCode: string;
  tillNumber: string;
  businessName: string;
  region: string;
  districtArea: string;
  status: 'TRIAL' | 'ACTIVE';
}

interface AvalonPayAgentPortalTabProps {
  isActive: boolean;
  t: (sw: string, en: string) => string;
  onNotice: (notice: { type: 'ok' | 'blocked' | 'err'; text: string } | null) => void;
}

export const AvalonPayAgentPortalTab: React.FC<AvalonPayAgentPortalTabProps> = ({
  isActive,
  t,
  onNotice,
}) => {
  const [agentToken, setAgentToken] = useState<string>(() => {
    try {
      return typeof window !== 'undefined'
        ? sessionStorage.getItem(AGENT_TOKEN_STORAGE_KEY) || ''
        : '';
    } catch {
      return '';
    }
  });
  const [profile, setProfile] = useState<AgentSelfProfile | null>(null);
  const [loading, setLoading] = useState(false);

  const [identifier, setIdentifier] = useState('');
  const [pin, setPin] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);

  const [showFloat, setShowFloat] = useState(true);
  const [copiedField, setCopiedField] = useState<'till' | 'code' | 'phone' | null>(null);
  const [txBusy, setTxBusy] = useState(false);

  const [showPinForm, setShowPinForm] = useState(false);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [changingPin, setChangingPin] = useState(false);

  const persistToken = useCallback((token: string) => {
    setAgentToken(token);
    try {
      if (token) sessionStorage.setItem(AGENT_TOKEN_STORAGE_KEY, token);
      else sessionStorage.removeItem(AGENT_TOKEN_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleAgentUpdated = useCallback((updated: Record<string, unknown>) => {
    setProfile((prev) => (prev ? ({ ...prev, ...updated } as AgentSelfProfile) : prev));
  }, []);

  const loadAgentProfile = useCallback(
    async (tok: string) => {
      if (!tok) {
        setProfile(null);
        return;
      }
      setLoading(true);
      try {
        const res = await fetch('/api/public/avalon-pay/agent/me', {
          headers: { Authorization: `Bearer ${tok}` },
        });
        if (!res.ok) {
          persistToken('');
          setProfile(null);
          return;
        }
        const data = (await res.json()) as { agent?: AgentSelfProfile };
        if (data.agent) setProfile(data.agent);
      } catch {
        // Keep safe state on transient offline errors
      } finally {
        setLoading(false);
      }
    },
    [persistToken]
  );

  useEffect(() => {
    if (!isActive || !agentToken) return;
    void loadAgentProfile(agentToken);
  }, [isActive, agentToken, loadAgentProfile]);

  const handleCopy = (value: string, field: 'till' | 'code' | 'phone') => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(value).catch(() => {});
    }
    setCopiedField(field);
    window.setTimeout(() => setCopiedField(null), 1600);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    onNotice(null);
    setLoginBusy(true);
    try {
      const res = await fetch('/api/public/avalon-pay/agent/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: identifier.trim(), pin: pin.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        token?: string;
        agent?: AgentSelfProfile;
        error?: string;
      };
      if (!res.ok || !data.token || !data.agent) {
        onNotice({
          type: 'err',
          text:
            data.error ||
            t('Namba ya wakala/till/simu au PIN si sahihi.', 'Invalid agent identifier or PIN.'),
        });
        return;
      }
      persistToken(data.token);
      setProfile(data.agent);
      setPin('');
      onNotice({
        type: 'ok',
        text: t(
          `Karibu Wakala ${data.agent.businessName} (Till: ${data.agent.tillNumber}).`,
          `Welcome Agent ${data.agent.businessName} (Till: ${data.agent.tillNumber}).`
        ),
      });
    } catch {
      onNotice({
        type: 'err',
        text: t('Imeshindwa kuwasiliana na seva.', 'Unable to reach server.'),
      });
    } finally {
      setLoginBusy(false);
    }
  };

  const handleLogout = async () => {
    const tok = agentToken;
    persistToken('');
    setProfile(null);
    setShowPinForm(false);
    if (tok) {
      void fetch('/api/public/avalon-pay/agent/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tok}` },
      }).catch(() => {});
    }
    onNotice({
      type: 'ok',
      text: t('Umetoka kwenye akaunti ya wakala kwa usalama.', 'Signed out of agent account.'),
    });
  };

  const handleGatedAgentTx = async (endpoint: 'cash-in' | 'cash-out') => {
    setTxBusy(true);
    onNotice(null);
    try {
      const res = await fetch(`/api/public/avalon-pay/agent/${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${agentToken}`,
        },
        body: JSON.stringify({ amountTzs: 10000 }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      onNotice({
        type: 'blocked',
        text:
          data.error ||
          t(
            'Miamala ya pesa halisi imefungwa hadi usajili wa BoT utakapokamilika.',
            'Live cash transactions remain locked until BoT licensing completes.'
          ),
      });
    } catch {
      onNotice({
        type: 'err',
        text: t('Imeshindwa kuwasiliana na seva.', 'Unable to reach server.'),
      });
    } finally {
      setTxBusy(false);
    }
  };

  const handleChangePin = async (e: React.FormEvent) => {
    e.preventDefault();
    onNotice(null);
    if (newPin !== confirmPin) {
      onNotice({
        type: 'err',
        text: t('PIN mpya na uthibitisho hazilingani.', 'New PIN and confirmation do not match.'),
      });
      return;
    }
    setChangingPin(true);
    try {
      const res = await fetch('/api/public/avalon-pay/agent/change-pin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${agentToken}`,
        },
        body: JSON.stringify({ currentPin: currentPin.trim(), newPin: newPin.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        onNotice({
          type: 'err',
          text: data.error || t('Imeshindwa kubadili PIN.', 'Could not change PIN.'),
        });
        return;
      }
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      setShowPinForm(false);
      onNotice({
        type: 'ok',
        text: data.message || t('PIN ya wakala imebadilishwa.', 'Agent PIN updated.'),
      });
    } catch {
      onNotice({
        type: 'err',
        text: t('Tatizo la mtandao.', 'Network error.'),
      });
    } finally {
      setChangingPin(false);
    }
  };

  if (loading && !profile) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 flex flex-col items-center gap-2">
        <Loader2 className="w-6 h-6 animate-spin text-emerald-700" />
        <span>{t('Inapakia akaunti ya wakala...', 'Loading agent portal...')}</span>
      </div>
    );
  }

  if (profile) {
    return (
      <div className="space-y-4">
        {/* Agent Official Till Card */}
        <div className="rounded-2xl bg-gradient-to-br from-[#064e3b] via-[#073b4c] to-[#071942] text-white p-5 border border-amber-400/45 shadow-lg space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="inline-flex items-center gap-1.5 font-mono text-[10px] tracking-widest text-amber-300 uppercase">
                <Store className="w-3.5 h-3.5" />
                <span>{t('Akaunti Rasmi ya Wakala · Avalon Pay', 'Official Agent Till Account')}</span>
              </div>
              <div className="font-display font-bold text-base truncate">{profile.businessName}</div>
              <div className="text-[11px] text-emerald-100/90 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span>{profile.ownerName}</span>
                <span>•</span>
                <span>
                  {profile.region}
                  {profile.districtArea ? ` (${profile.districtArea})` : ''}
                </span>
                <span>•</span>
                <span className="font-bold text-amber-200">{profile.status}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="px-3 py-1.5 rounded-lg bg-rose-600/90 hover:bg-rose-600 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{t('Toka', 'Sign Out')}</span>
            </button>
          </div>

          <div className="bg-white/10 border border-white/15 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
            <div>
              <div className="text-[10px] text-emerald-100/80 uppercase tracking-wide">
                {t('Salio la Float', 'Float Balance')}
              </div>
              <div className="font-display font-extrabold text-2xl text-amber-300 tabular-nums mt-0.5">
                {showFloat ? formatTzs(profile.floatBalanceTzs) : 'TZS ••••••'}
              </div>
              <div className="text-[10px] text-emerald-100/80 mt-0.5 flex flex-wrap gap-x-2.5">
                <span>{t('Ukomo wa Siku:', 'Daily Limit:')} {formatTzs(profile.dailyLimitTzs)}</span>
                <span>•</span>
                <span className="text-amber-200 font-semibold">
                  {t('Kamisheni:', 'Commission:')} {formatTzs(profile.commissionEarnedTzs || 0)}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowFloat((v) => !v)}
              aria-label={showFloat ? 'Hide float' : 'Show float'}
              className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer shrink-0"
            >
              {showFloat ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="rounded-xl bg-black/25 px-3 py-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] text-emerald-200/80">{t('Namba ya Till (Deposit/Withdraw)', 'Official Till No.')}</div>
                <div className="font-mono font-extrabold text-base text-amber-300 tracking-wider">{profile.tillNumber}</div>
              </div>
              <button
                type="button"
                onClick={() => handleCopy(profile.tillNumber, 'till')}
                className="p-1.5 rounded bg-white/15 hover:bg-white/25 text-amber-300 cursor-pointer shrink-0"
              >
                {copiedField === 'till' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
            <div className="rounded-xl bg-black/25 px-3 py-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] text-emerald-200/80">{t('Kodi ya Wakala', 'Agent Code')}</div>
                <div className="font-mono font-bold text-xs text-white truncate">{profile.agentCode}</div>
              </div>
              <button
                type="button"
                onClick={() => handleCopy(profile.agentCode, 'code')}
                className="p-1.5 rounded bg-white/15 hover:bg-white/25 text-amber-300 cursor-pointer shrink-0"
              >
                {copiedField === 'code' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
            <div className="rounded-xl bg-black/25 px-3 py-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] text-emerald-200/80">{t('Simu Rasmi', 'Official Phone')}</div>
                <div className="font-mono font-bold text-xs text-white truncate">{profile.phone}</div>
              </div>
              <button
                type="button"
                onClick={() => handleCopy(profile.phone, 'phone')}
                className="p-1.5 rounded bg-white/15 hover:bg-white/25 text-amber-300 cursor-pointer shrink-0"
              >
                {copiedField === 'phone' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>

        {/* Agent Till QR Code & NIDA verification */}
        <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col sm:flex-row items-center gap-4">
          <QrCodeBox
            value={`AVALONPAY-AGENT:${profile.agentCode}:${profile.tillNumber}`}
            size={92}
            caption={`TILL ${profile.tillNumber}`}
          />
          <div className="space-y-1.5 text-slate-700 leading-relaxed flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-[#071942]">
                {t('Bango la QR la Wakala', 'Official Agent Counter QR')}
              </span>
              {profile.nidaVerified && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                  <ShieldCheck className="w-3 h-3" />
                  <span>NIDA: {profile.nidaMasked}</span>
                </span>
              )}
            </div>
            <p>
              {t(
                `Wateja watakupa kodi yao (AV-W-...) au kutumia Till yako ${profile.tillNumber} / ${profile.agentCode} kuweka au kutoa pesa punde leseni ya BoT itakapokamilika.`,
                `Customers will provide their AV-W-... account or use your Till ${profile.tillNumber} / ${profile.agentCode} for deposits and withdrawals once BoT licensing completes.`
              )}
            </p>
          </div>
        </div>

        {/* Connected Customer Services (Safe Verification, Deposit to Account, Assisted Cash-Out, Served Ledger) */}
        <AvalonPayAgentCustomerServiceSection
          agentToken={agentToken}
          agentCode={profile.agentCode}
          tillNumber={profile.tillNumber}
          floatBalanceTzs={profile.floatBalanceTzs}
          t={t}
          onNotice={onNotice}
          onAgentUpdated={handleAgentUpdated}
        />

        {/* Server-Backed Secret PIN Cash-to-Cash (Issue / Redeem / Float Ledger) */}
        <AvalonPayAgentOtcSection
          agentToken={agentToken}
          agentCode={profile.agentCode}
          floatBalanceTzs={profile.floatBalanceTzs}
          t={t}
          onNotice={onNotice}
          onAgentUpdated={handleAgentUpdated}
        />

        {/* Server-Gated Live Cash-In / Cash-Out Actions */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={txBusy}
            onClick={() => void handleGatedAgentTx('cash-in')}
            className="py-2.5 px-3 rounded-xl border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-900 font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <ArrowDownLeft className="w-4 h-4 shrink-0" />
            <span>{t('Weka Pesa kwa Mteja (Cash-In)', 'Customer Cash-In (Deposit)')}</span>
          </button>
          <button
            type="button"
            disabled={txBusy}
            onClick={() => void handleGatedAgentTx('cash-out')}
            className="py-2.5 px-3 rounded-xl border border-blue-300 bg-white hover:bg-blue-50 text-blue-900 font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <ArrowUpRight className="w-4 h-4 shrink-0" />
            <span>{t('Toa Pesa kwa Mteja (Cash-Out)', 'Customer Cash-Out (Withdraw)')}</span>
          </button>
        </div>

        {/* Collapsible Change PIN */}
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <button
            type="button"
            onClick={() => setShowPinForm((v) => !v)}
            className="w-full flex items-center justify-between text-left font-bold text-[#071942] cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5">
              <KeyRound className="w-4 h-4 text-amber-600" />
              <span>{t('Badili PIN ya Wakala', 'Change Agent PIN')}</span>
            </span>
            <span className="text-[11px] text-slate-500">
              {showPinForm ? t('Funga', 'Hide') : t('Fungua', 'Open')}
            </span>
          </button>
          {showPinForm && (
            <form onSubmit={handleChangePin} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-100">
              <input
                required
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={currentPin}
                onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder={t('PIN ya sasa', 'Current PIN')}
                className="px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
              />
              <input
                required
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder={t('PIN mpya (4–6)', 'New PIN (4–6)')}
                className="px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
              />
              <input
                required
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder={t('Rudia PIN mpya', 'Confirm new PIN')}
                className="px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
              />
              <button
                type="submit"
                disabled={changingPin}
                className="sm:col-span-3 min-h-[38px] rounded-xl bg-[#071942] hover:bg-[#0d2763] text-amber-300 font-bold cursor-pointer disabled:opacity-50"
              >
                {changingPin ? t('Inahifadhi...', 'Saving...') : t('Hifadhi PIN Mpya', 'Save New PIN')}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleLogin}
      className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 max-w-md mx-auto"
    >
      <div className="space-y-1 text-center">
        <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 mx-auto flex items-center justify-center">
          <Store className="w-5 h-5" />
        </div>
        <h3 className="font-display font-extrabold text-base text-[#071942]">
          {t('Mlango wa Wakala wa Avalon Pay', 'Avalon Pay Agent Portal')}
        </h3>
        <p className="text-[11px] text-slate-600 leading-relaxed">
          {t(
            'Ingia kwa Namba yako ya Till (tarakimu 6), Kodi ya Wakala (AV-AG-...), au Simu iliyosajiliwa na Owner.',
            'Sign in using your 6-digit Till number, Agent Code (AV-AG-...), or Owner-registered phone.'
          )}
        </p>
      </div>

      <div className="space-y-1">
        <label className="text-[11px] font-bold text-slate-700">
          {t('Namba ya Till / Kodi (AV-AG-...) / Simu', 'Till No. / Agent Code / Phone')}
        </label>
        <input
          required
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          placeholder="mf. 482910 au AV-AG-2026-XXXX"
          className="w-full px-3 py-2.5 rounded-xl border border-slate-300 font-mono text-slate-900"
        />
      </div>

      <div className="space-y-1">
        <label className="text-[11px] font-bold text-slate-700">
          {t('PIN ya Wakala (tarakimu 4–6)', 'Agent PIN (4–6 digits)')}
        </label>
        <input
          required
          type="password"
          inputMode="numeric"
          maxLength={6}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
          placeholder="••••"
          className="w-full px-3 py-2.5 rounded-xl border border-slate-300 font-mono text-slate-900 tracking-widest"
        />
      </div>

      <button
        type="submit"
        disabled={loginBusy}
        className="w-full min-h-[42px] rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
      >
        {loginBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogIn className="w-4 h-4" />}
        <span>{t('Ingia Akaunti ya Wakala', 'Sign In to Agent Till')}</span>
      </button>

      <p className="text-[10px] text-slate-500 text-center leading-relaxed">
        {t(
          'Mawakala wote wanasajiliwa na Owner pekee kwa uhakiki wa NIDA. Kujaribu PIN mbaya mara 5 kunafunga akaunti kwa dakika 15.',
          'Agents are onboarded exclusively by the Owner with NIDA verification. 5 wrong PIN attempts lock the account for 15 minutes.'
        )}
      </p>
    </form>
  );
};

interface AvalonPayPublicAgentsDirectoryProps {
  t: (sw: string, en: string) => string;
}

export const AvalonPayPublicAgentsDirectory: React.FC<AvalonPayPublicAgentsDirectoryProps> = ({
  t,
}) => {
  const [agents, setAgents] = useState<PublicAgentDirectoryItem[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      const url = query.trim()
        ? `/api/public/avalon-pay/agents?q=${encodeURIComponent(query.trim())}`
        : '/api/public/avalon-pay/agents';
      fetch(url)
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { agents?: PublicAgentDirectoryItem[] } | null) => {
          if (active && data && Array.isArray(data.agents)) {
            setAgents(data.agents);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold text-[#071942]">
          <MapPin className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{t('Mawakala Rasmi Waliosajiliwa', 'Official Registered Agents')}</span>
        </div>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('Tafuta mkoa, till au duka...', 'Search region, till or shop...')}
            className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-900 w-full sm:w-48"
          />
        </div>
      </div>

      {loading && agents.length === 0 ? (
        <div className="text-[11px] text-slate-500 py-2 text-center">
          {t('Inatafuta mawakala...', 'Loading agents...')}
        </div>
      ) : agents.length === 0 ? (
        <div className="text-[11px] text-slate-500 bg-slate-50 border border-dashed border-slate-200 rounded-lg px-3 py-3 text-center">
          {t(
            'Hakuna wakala aliyeorodheshwa bado kwa utafutaji huu. Mawakala rasmi huongezwa na Owner pekee.',
            'No registered agents listed yet for this search. Official agents are added exclusively by the Owner.'
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-0.5">
          {agents.map((ag) => (
            <div
              key={ag.agentCode}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="font-bold text-slate-900 truncate">{ag.businessName}</div>
                <div className="text-[10px] text-slate-600 truncate">
                  {ag.region}
                  {ag.districtArea ? ` · ${ag.districtArea}` : ''}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="font-mono font-extrabold text-xs text-[#071942]">
                  Till {ag.tillNumber}
                </div>
                <div className="font-mono text-[9px] text-slate-500">{ag.agentCode}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
