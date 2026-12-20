import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Coins,
  ExternalLink,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trophy,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import {
  ALLOWED_SPIN_TOKENS,
  SPIN_GROUP_SIZE,
  type AdminSpinStatePayload,
  type SpinGroup,
  type SpinTokenAmountTzs,
} from '../communityAndSpinTypes';
import { usePublicLiveSocket } from '../hooks/usePublicLiveSocket';
import { useLanguage } from '../i18n';
import type { UserAccount } from '../types';
import { formatTzs } from '../utils/formatters';
import { PublicCommunityFeed } from './PublicCommunityFeed';
import { SpinWheelCanvas } from './SpinWheelCanvas';

interface SpinLotteryAdminViewProps {
  user: UserAccount;
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
  onOpenPublicSpinPage?: () => void;
  onOutboxUpdated?: () => void;
}

export const SpinLotteryAdminView: React.FC<SpinLotteryAdminViewProps> = ({
  user,
  authFetch,
  onOpenPublicSpinPage,
  onOutboxUpdated,
}) => {
  const { t } = useLanguage();
  const isReadOnly = user.role === 'AUDITOR';

  const [tab, setTab] = useState<'SPIN' | 'COMMUNITY'>('SPIN');
  const [adminState, setAdminState] = useState<AdminSpinStatePayload | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [sendWinnerSms, setSendWinnerSms] = useState(true);

  // Walk-in direct add form
  const [walkInName, setWalkInName] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');
  const [walkInToken, setWalkInToken] = useState<SpinTokenAmountTzs>(1000);

  const loadState = useCallback(async () => {
    try {
      const res = await authFetch('/api/spin/admin/state');
      if (!res.ok) return;
      const data = (await res.json()) as AdminSpinStatePayload;
      if (data.serverTime) {
        const srv = Date.parse(data.serverTime);
        if (Number.isFinite(srv)) {
          setServerOffsetMs(srv - Date.now());
        }
      }
      setAdminState(data);
    } catch {
      // Ignore transient errors
    }
  }, [authFetch]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const hasSpinning = useMemo(
    () => Boolean(adminState?.allGroups.some((g) => g.status === 'SPINNING')),
    [adminState]
  );

  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadState();
    }, hasSpinning ? 3000 : 12000);
    return () => window.clearInterval(timer);
  }, [hasSpinning, loadState]);

  useEffect(() => {
    if (!hasSpinning) return;
    const tmr = window.setInterval(() => setNowMs(Date.now()), 400);
    return () => window.clearInterval(tmr);
  }, [hasSpinning]);

  usePublicLiveSocket((ev) => {
    if (ev.type.startsWith('spin:')) {
      void loadState();
    }
  });

  const stageGroup: SpinGroup | null = useMemo(() => {
    const groups = adminState?.allGroups || [];
    if (groups.length === 0) return null;
    if (selectedGroupId) {
      const found = groups.find((g) => g.id === selectedGroupId);
      if (found) return found;
    }
    return (
      groups.find((g) => g.status === 'SPINNING') ||
      groups.find((g) => g.status === 'READY') ||
      groups.find((g) => g.status === 'OPEN') ||
      groups[0]
    );
  }, [adminState, selectedGroupId]);

  const isStageSpinRunning = useMemo(() => {
    if (!stageGroup || stageGroup.status !== 'SPINNING' || !stageGroup.spinEndsAt) return false;
    return nowMs + serverOffsetMs < Date.parse(stageGroup.spinEndsAt);
  }, [stageGroup, nowMs, serverOffsetMs]);

  const canRevealWinner = useMemo(() => {
    if (!stageGroup || !stageGroup.winnerName) return false;
    return stageGroup.status === 'COMPLETED' || (stageGroup.status === 'SPINNING' && !isStageSpinRunning);
  }, [stageGroup, isStageSpinRunning]);

  const pendingApps = useMemo(
    () => (adminState?.applications || []).filter((a) => a.status === 'PENDING'),
    [adminState]
  );

  const handleAddApplication = async (appId: string) => {
    if (isReadOnly) return;
    setBusyId(appId);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/spin/applications/${encodeURIComponent(appId)}/add`, {
        method: 'POST',
      });
      const data = (await res.json()) as { group?: SpinGroup; error?: string };
      if (!res.ok || !data.group) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kumuongeza mchezaji.' });
        return;
      }
      setSelectedGroupId(data.group.id);
      setFeedback({
        kind: 'ok',
        text:
          data.group.status === 'READY'
            ? `${data.group.groupLabel} limekamilika 5/5! Kitufe cha Play Spin kipo tayari.`
            : `Mchezaji ameongezwa kwenye ${data.group.groupLabel} (${data.group.entries.length}/5).`,
      });
      await loadState();
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectApplication = async (appId: string) => {
    if (isReadOnly) return;
    setBusyId(appId);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/spin/applications/${encodeURIComponent(appId)}/reject`, {
        method: 'POST',
      });
      if (res.ok) {
        setFeedback({ kind: 'ok', text: 'Ombi limekataliwa.' });
        await loadState();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDirectWalkInAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly) return;
    setBusyId('walk-in');
    setFeedback(null);
    try {
      const res = await authFetch('/api/spin/applications/direct-add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: walkInName.trim(),
          customerPhone: walkInPhone.trim(),
          tokenAmountTzs: walkInToken,
        }),
      });
      const data = (await res.json()) as { group?: SpinGroup; error?: string };
      if (!res.ok || !data.group) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kumuongeza mchezaji.' });
        return;
      }
      setWalkInName('');
      setWalkInPhone('');
      setSelectedGroupId(data.group.id);
      setFeedback({
        kind: 'ok',
        text:
          data.group.status === 'READY'
            ? `${data.group.groupLabel} limefika 5/5! Bonyeza Play Spin sasa.`
            : `Mchezaji ameongezwa kwenye ${data.group.groupLabel} (${data.group.entries.length}/5).`,
      });
      await loadState();
    } finally {
      setBusyId(null);
    }
  };

  const handlePlaySpin = async (groupId: string) => {
    if (isReadOnly) return;
    setBusyId(`play-${groupId}`);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/spin/groups/${encodeURIComponent(groupId)}/play`, {
        method: 'POST',
      });
      const data = (await res.json()) as { group?: SpinGroup; error?: string };
      if (!res.ok || !data.group) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kuanza Spin.' });
        return;
      }
      setSelectedGroupId(data.group.id);
      setFeedback({
        kind: 'ok',
        text: `${data.group.groupLabel} imeanza kuzunguka kwa sekunde 40!`,
      });
      await loadState();
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkPaid = async (groupId: string) => {
    if (isReadOnly) return;
    setBusyId(`pay-${groupId}`);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/spin/groups/${encodeURIComponent(groupId)}/mark-paid`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sendSms: sendWinnerSms }),
      });
      const data = (await res.json()) as { group?: SpinGroup; error?: string };
      if (!res.ok || !data.group) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kuthibitisha malipo.' });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: `Malipo ya ${formatTzs(data.group.payoutTzs)} kwa ${data.group.winnerName} yamekamilishwa${sendWinnerSms ? ' na SMS imewekwa kwenye Outbox.' : '.'}`,
      });
      if (sendWinnerSms) onOutboxUpdated?.();
      await loadState();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-royal-950">
            {t('Bahati Nasibu (Spin) & Ukumbi wa Wateja', 'Spin Lottery & Customer Community')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            {t(
              'Thibitisha token za TZS 500 / 1,000 / 2,000, ingiza wachezaji 5 kwenye kundi, zungusha sekunde 40, kisha kata 10% na umkabidhi mshindi 90%.',
              'Verify TZS 500 / 1,000 / 2,000 tokens, add 5 players per group, spin for 40 seconds, deduct 10% commission and pay 90%.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenPublicSpinPage && (
            <button
              type="button"
              onClick={onOpenPublicSpinPage}
              className="h-10 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-royal-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>{t('Mwonekano wa Wateja (/spin)', 'Public Spin Page')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadState()}
            className="h-10 px-3.5 rounded-xl bg-royal-950 hover:bg-royal-900 text-amber-400 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('Onyesha Upya', 'Refresh')}</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs font-semibold text-slate-500">{t('Maombi Yanasubiri', 'Pending Requests')}</div>
          <div className="font-mono text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
            {adminState?.stats.pendingRequests ?? 0}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs font-semibold text-slate-500">{t('Makundi Tayari (5/5)', 'Ready Groups (5/5)')}</div>
          <div className="font-mono text-2xl font-extrabold text-royal-950 mt-1 tabular-nums">
            {adminState?.stats.readyToSpinGroups ?? 0}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs font-semibold text-slate-500">{t('Kamisheni Yetu (10%)', 'Our Commission (10%)')}</div>
          <div className="font-mono text-xl sm:text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
            {formatTzs(adminState?.stats.totalCommissionTzs ?? 0)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs font-semibold text-slate-500">{t('Malipo ya Washindi (90%)', 'Winner Payouts (90%)')}</div>
          <div className="font-mono text-xl sm:text-2xl font-extrabold text-royal-950 mt-1 tabular-nums">
            {formatTzs(adminState?.stats.totalPayoutTzs ?? 0)}
          </div>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => setTab('SPIN')}
          className={`min-h-[40px] px-4 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
            tab === 'SPIN'
              ? 'bg-royal-950 text-amber-400'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Sparkles className="w-4 h-4" />
          <span>{t('Bahati Nasibu (Spin)', 'Spin Lottery Control')}</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('COMMUNITY')}
          className={`min-h-[40px] px-4 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
            tab === 'COMMUNITY'
              ? 'bg-royal-950 text-amber-400'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <MessageSquare className="w-4 h-4" />
          <span>{t('Ukumbi wa Wateja (Moderation)', 'Customer Chat Moderation')}</span>
        </button>
      </div>

      {feedback && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-xs sm:text-sm font-semibold ${
            feedback.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
              : 'bg-red-50 border-red-300 text-red-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {tab === 'COMMUNITY' ? (
        <PublicCommunityFeed
          staffAuthFetch={authFetch}
          canModerate={!isReadOnly}
          defaultAuthorName={user.name}
        />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Left Column: Pending Token Requests & Walk-in Add */}
          <div className="xl:col-span-5 space-y-5">
            {/* Walk-in Direct Add */}
            {!isReadOnly && (
              <form
                onSubmit={handleDirectWalkInAdd}
                className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3"
              >
                <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-royal-950">
                  <UserPlus className="w-4 h-4 text-amber-600" />
                  <span>{t('Ongeza Mteja wa Kaunta Moja Kwa Moja', 'Direct Counter Add')}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    maxLength={50}
                    value={walkInName}
                    onChange={(e) => setWalkInName(e.target.value)}
                    placeholder={t('Jina la mteja', 'Customer name')}
                    className="h-10 px-3 rounded-xl border border-slate-300 text-sm"
                  />
                  <input
                    type="tel"
                    required
                    maxLength={24}
                    value={walkInPhone}
                    onChange={(e) => setWalkInPhone(e.target.value)}
                    placeholder="0712 345 678"
                    className="h-10 px-3 rounded-xl border border-slate-300 font-mono text-sm"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-xl bg-slate-100 p-1 gap-1">
                    {ALLOWED_SPIN_TOKENS.map((tier) => (
                      <button
                        key={tier}
                        type="button"
                        onClick={() => setWalkInToken(tier)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer tabular-nums ${
                          walkInToken === tier
                            ? 'bg-royal-950 text-amber-400'
                            : 'text-slate-700 hover:bg-white'
                        }`}
                      >
                        {tier}
                      </button>
                    ))}
                  </div>
                  <button
                    type="submit"
                    disabled={busyId === 'walk-in'}
                    className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{t('Add Kwenye Kundi', 'Add to Group')}</span>
                  </button>
                </div>
              </form>
            )}

            {/* Pending Token Requests */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Coins className="w-4 h-4 text-amber-600" />
                  <h2 className="font-display text-base font-extrabold text-royal-950">
                    {t('Maombi ya Spin Token', 'Pending Spin Requests')} ({pendingApps.length})
                  </h2>
                </div>
              </div>

              {pendingApps.length === 0 ? (
                <div className="text-xs text-slate-500 py-4 text-center">
                  {t(
                    'Hakuna maombi mapya yaliyosubiri malipo.',
                    'No pending token requests right now.'
                  )}
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                  {pendingApps.map((app) => (
                    <div
                      key={app.id}
                      className="rounded-xl border border-slate-200 p-3 space-y-2 bg-slate-50/70"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-sm text-royal-950">
                            {app.customerName}
                          </div>
                          <div className="font-mono text-xs text-slate-600">
                            {app.customerPhone} &middot; {app.requestCode}
                          </div>
                        </div>
                        <div className="font-mono text-sm font-extrabold text-amber-700 tabular-nums">
                          {formatTzs(app.tokenAmountTzs)}
                        </div>
                      </div>

                      {!isReadOnly && (
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={busyId === app.id}
                            onClick={() => void handleAddApplication(app.id)}
                            className="flex-1 h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>{t('Add (Thibitisha Malipo)', 'Add to Group')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyId === app.id}
                            onClick={() => void handleRejectApplication(app.id)}
                            className="h-9 px-3 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>{t('Kataa', 'Reject')}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Groups List */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-royal-950" />
                <h2 className="font-display text-base font-extrabold text-royal-950">
                  {t('Makundi Yote (Kundi #1, #2, #3...)', 'All Groups')}
                </h2>
              </div>

              {!adminState || adminState.allGroups.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">
                  {t('Bado hakuna kundi lililofunguliwa.', 'No groups created yet.')}
                </p>
              ) : (
                <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                  {adminState.allGroups.map((g) => {
                    const isSelected = stageGroup?.id === g.id;
                    return (
                      <div
                        key={g.id}
                        onClick={() => setSelectedGroupId(g.id)}
                        className={`rounded-xl border p-3 cursor-pointer transition-colors space-y-2 ${
                          isSelected
                            ? 'bg-blue-50 border-royal-900'
                            : 'bg-white border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="font-extrabold text-royal-950">
                            {g.groupLabel} &middot;{' '}
                            <span className="font-mono">{formatTzs(g.tokenAmountTzs)}</span>
                          </div>
                          <span
                            className={`font-bold tabular-nums ${
                              g.status === 'READY'
                                ? 'text-emerald-700'
                                : g.status === 'SPINNING'
                                ? 'text-amber-700'
                                : g.status === 'COMPLETED'
                                ? 'text-slate-600'
                                : 'text-royal-800'
                            }`}
                          >
                            {g.status === 'READY'
                              ? t('TAYARI 5/5', 'READY 5/5')
                              : g.status === 'SPINNING'
                              ? t('INAZUNGUKA', 'SPINNING')
                              : g.status === 'COMPLETED'
                              ? t('IMEKAMILIKA', 'DONE')
                              : `${g.entries.length}/5`}
                          </span>
                        </div>

                        {g.status === 'READY' && !isReadOnly && (
                          <button
                            type="button"
                            disabled={busyId === `play-${g.id}`}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              void handlePlaySpin(g.id);
                            }}
                            className="w-full h-9 rounded-lg bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                            <span>{t('Play Spin (Sekunde 40)', 'Play Spin (40s)')}</span>
                          </button>
                        )}

                        {g.status === 'COMPLETED' && g.winnerName && (
                          <div className="text-[11px] text-slate-700 tabular-nums">
                            {t('Mshindi:', 'Winner:')} <strong>{g.winnerName}</strong> ({g.winnerPhone}) &middot;{' '}
                            {formatTzs(g.payoutTzs)} {g.payoutPaid ? '· Amelipwa' : '· Hajalipwa'}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Live Wheel Arena + Play Spin + 10%/90% Payout Control */}
          <div className="xl:col-span-7 bg-[#071942] text-white rounded-2xl p-5 sm:p-6 space-y-5 self-start">
            {stageGroup ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-4">
                  <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-amber-300">
                      {stageGroup.groupLabel} &middot; {formatTzs(stageGroup.tokenAmountTzs)} / Mchezaji
                    </div>
                    <h2 className="font-display text-xl font-extrabold text-white mt-0.5 tabular-nums">
                      {stageGroup.status === 'OPEN'
                        ? t(
                            `Inasubiri Wachezaji (${stageGroup.entries.length}/5)`,
                            `Waiting Players (${stageGroup.entries.length}/5)`
                          )
                        : stageGroup.status === 'READY'
                        ? t('Watu 5 Wamekamilika — Bonyeza Play Spin!', '5/5 Full — Click Play Spin!')
                        : isStageSpinRunning
                        ? t('Gurudumu Linazunguka kwa Sekunde 40...', 'Spinning for 40 Seconds...')
                        : t('Mshindi Amepatikana!', 'Winner Confirmed!')}
                    </h2>
                  </div>

                  {stageGroup.status === 'READY' && !isReadOnly && (
                    <button
                      type="button"
                      disabled={busyId === `play-${stageGroup.id}`}
                      onClick={() => void handlePlaySpin(stageGroup.id)}
                      className="min-h-[46px] px-6 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-[#071942] text-sm font-extrabold inline-flex items-center gap-2 cursor-pointer shadow-lg shadow-amber-500/25"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      <span>{t('PLAY SPIN (SEKUNDE 40)', 'PLAY SPIN (40s)')}</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
                  <div className="md:col-span-7 flex justify-center">
                    <SpinWheelCanvas
                      group={stageGroup}
                      serverOffsetMs={serverOffsetMs}
                      onSpinVisualComplete={() => void loadState()}
                    />
                  </div>

                  <div className="md:col-span-5 space-y-2.5">
                    {Array.from({ length: SPIN_GROUP_SIZE }).map((_, idx) => {
                      const entry = stageGroup.entries.find((e) => e.slotIndex === idx);
                      const isWinner = canRevealWinner && stageGroup.winnerSlotIndex === idx;
                      return (
                        <div
                          key={idx}
                          className={`rounded-xl px-3 py-2.5 border text-xs ${
                            isWinner
                              ? 'bg-amber-400/20 border-amber-400 text-white'
                              : entry
                              ? 'bg-white/10 border-white/15 text-white'
                              : 'bg-white/5 border-dashed border-white/20 text-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold">
                              #{idx + 1} {entry ? entry.customerName : t('Nafasi Wazi', 'Empty')}
                            </span>
                            {isWinner && <Trophy className="w-3.5 h-3.5 text-amber-300 shrink-0" />}
                          </div>
                          {entry && (
                            <div className="font-mono text-[11px] text-amber-200 mt-0.5">
                              {entry.customerPhone}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    <div className="rounded-xl bg-white/10 border border-white/15 p-3 text-xs space-y-1 tabular-nums">
                      <div className="flex justify-between">
                        <span className="text-blue-200">{t('Jumla ya Kundi:', 'Total Pool:')}</span>
                        <span className="font-mono font-bold">{formatTzs(stageGroup.totalPoolTzs)}</span>
                      </div>
                      <div className="flex justify-between text-amber-300">
                        <span>{t('Makato 10%:', '10% Commission:')}</span>
                        <span className="font-mono font-bold">-{formatTzs(stageGroup.commissionTzs)}</span>
                      </div>
                      <div className="flex justify-between text-emerald-300 font-extrabold pt-1 border-t border-white/15">
                        <span>{t('Mshindi Anapokea (90%):', 'Winner Payout (90%):')}</span>
                        <span className="font-mono">{formatTzs(stageGroup.payoutTzs)}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Winner Payout Control Box */}
                {canRevealWinner && (
                  <div className="rounded-xl bg-emerald-500/20 border-2 border-amber-400 p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="text-xs font-extrabold uppercase tracking-wider text-amber-300">
                          {t('MSHINDI WA', 'WINNER OF')} {stageGroup.groupLabel}
                        </div>
                        <div className="font-display text-xl font-extrabold text-white mt-0.5">
                          {stageGroup.winnerName} &middot;{' '}
                          <span className="font-mono text-amber-200">{stageGroup.winnerPhone}</span>
                        </div>
                        <div className="text-xs text-slate-200 mt-1 tabular-nums">
                          {t(
                            `Kata ${formatTzs(stageGroup.commissionTzs)} (10%) na umkabidhi ${formatTzs(stageGroup.payoutTzs)} taslimu.`,
                            `Deduct ${formatTzs(stageGroup.commissionTzs)} (10%) and hand over ${formatTzs(stageGroup.payoutTzs)}.`
                          )}
                        </div>
                      </div>

                      {stageGroup.payoutPaid ? (
                        <div className="px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-extrabold inline-flex items-center gap-2 shrink-0">
                          <CheckCircle2 className="w-4 h-4" />
                          <span>{t('MALIPO YAMEKABIDHIWA', 'PAYOUT COMPLETED')}</span>
                        </div>
                      ) : !isReadOnly ? (
                        <div className="space-y-2 shrink-0">
                          <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={sendWinnerSms}
                              onChange={(e) => setSendWinnerSms(e.target.checked)}
                              className="rounded border-white/30"
                            />
                            <Send className="w-3.5 h-3.5 text-amber-300" />
                            <span>{t('Tuma SMS ya pongezi kwa mshindi', 'Queue winner SMS')}</span>
                          </label>
                          <button
                            type="button"
                            disabled={busyId === `pay-${stageGroup.id}` || stageGroup.status !== 'COMPLETED'}
                            onClick={() => void handleMarkPaid(stageGroup.id)}
                            className="w-full min-h-[42px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-royal-950 text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            <span>{t('Thibitisha Mshindi Amelipwa', 'Confirm Winner Paid')}</span>
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="py-16 text-center space-y-2">
                <Trophy className="w-10 h-10 text-amber-300 mx-auto" />
                <div className="font-display text-lg font-bold">
                  {t('Anza Kwa Kuongeza Wachezaji 5', 'Add 5 Players to Open a Group')}
                </div>
                <p className="text-xs text-slate-300 max-w-md mx-auto">
                  {t(
                    'Wateja wakituma maombi au wakilipa kaunta, bonyeza "Add" kuwaingiza kwenye Kundi #1. Wakifika 5/5 kitufe cha Play Spin kitajitokeza.',
                    'As customers request tokens or pay at the counter, click Add to place them in Group #1. At 5/5, Play Spin activates.'
                  )}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
