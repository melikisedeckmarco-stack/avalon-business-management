import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  CheckCircle2,
  Clock,
  Coins,
  Phone,
  Search,
  Sparkles,
  Trophy,
  UserCheck,
  Users,
} from 'lucide-react';
import avalonEagleLogo from '../assets/avalon-eagle.png';
import {
  ALLOWED_SPIN_TOKENS,
  SPIN_COMMISSION_RATE,
  SPIN_GROUP_SIZE,
  type PublicSpinStatePayload,
  type SpinApplication,
  type SpinGroup,
  type SpinTokenAmountTzs,
} from '../communityAndSpinTypes';
import { usePublicLiveSocket } from '../hooks/usePublicLiveSocket';
import { LanguageToggle, useLanguage } from '../i18n';
import { formatTzs } from '../utils/formatters';
import { SpinWheelCanvas } from './SpinWheelCanvas';

interface PublicSpinLotteryPageProps {
  onBackHome: () => void;
  onOpenLogin: () => void;
}

export const PublicSpinLotteryPage: React.FC<PublicSpinLotteryPageProps> = ({
  onBackHome,
  onOpenLogin,
}) => {
  const { t } = useLanguage();

  const [spinState, setSpinState] = useState<PublicSpinStatePayload | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Apply form state
  const [selectedToken, setSelectedToken] = useState<SpinTokenAmountTzs>(1000);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [createdApp, setCreatedApp] = useState<SpinApplication | null>(null);

  // Track requests by phone
  const [lookupPhone, setLookupPhone] = useState('');
  const [myRequests, setMyRequests] = useState<SpinApplication[] | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);

  const fetchSpinState = useCallback(async () => {
    try {
      const res = await fetch('/api/public/spin/state');
      if (!res.ok) return;
      const data = (await res.json()) as PublicSpinStatePayload;
      if (data.serverTime) {
        const srvMs = Date.parse(data.serverTime);
        if (Number.isFinite(srvMs)) {
          setServerOffsetMs(srvMs - Date.now());
        }
      }
      setSpinState(data);
    } catch {
      // Retry via polling / WS
    }
  }, []);

  useEffect(() => {
    void fetchSpinState();
  }, [fetchSpinState]);

  const hasSpinningGroup = useMemo(
    () => Boolean(spinState?.activeGroups.some((g) => g.status === 'SPINNING')),
    [spinState]
  );

  // Poll cleanly: 3s if spinning, 10s otherwise (plus instant WebSocket push)
  useEffect(() => {
    const intervalMs = hasSpinningGroup ? 3000 : 10000;
    const timer = window.setInterval(() => {
      void fetchSpinState();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [hasSpinningGroup, fetchSpinState]);

  // 1s ticker while spinning so winner reveal unlocks at exact end of 40s
  useEffect(() => {
    if (!hasSpinningGroup) return;
    const tick = window.setInterval(() => setNowMs(Date.now()), 400);
    return () => window.clearInterval(tick);
  }, [hasSpinningGroup]);

  usePublicLiveSocket((ev) => {
    if (ev.type.startsWith('spin:')) {
      void fetchSpinState();
      if (lookupPhone.trim()) {
        void handleLookupRequests(lookupPhone.trim(), true);
      }
    }
  });

  const allDisplayGroups = useMemo(() => {
    if (!spinState) return [];
    return [...spinState.activeGroups, ...spinState.recentWinners.slice(0, 5)];
  }, [spinState]);

  const activeStageGroup: SpinGroup | null = useMemo(() => {
    if (allDisplayGroups.length === 0) return null;
    if (selectedGroupId) {
      const found = allDisplayGroups.find((g) => g.id === selectedGroupId);
      if (found) return found;
    }
    const spinning = allDisplayGroups.find((g) => g.status === 'SPINNING');
    if (spinning) return spinning;
    const ready = allDisplayGroups.find((g) => g.status === 'READY');
    if (ready) return ready;
    const open = allDisplayGroups.find((g) => g.status === 'OPEN');
    if (open) return open;
    return allDisplayGroups[0];
  }, [allDisplayGroups, selectedGroupId]);

  const isStageSpinStillRunning = useMemo(() => {
    if (!activeStageGroup || activeStageGroup.status !== 'SPINNING' || !activeStageGroup.spinEndsAt) {
      return false;
    }
    const endsMs = Date.parse(activeStageGroup.spinEndsAt);
    return nowMs + serverOffsetMs < endsMs;
  }, [activeStageGroup, nowMs, serverOffsetMs]);

  const canRevealStageWinner = useMemo(() => {
    if (!activeStageGroup || !activeStageGroup.winnerName) return false;
    if (activeStageGroup.status === 'COMPLETED') return true;
    if (activeStageGroup.status === 'SPINNING' && !isStageSpinStillRunning) return true;
    return false;
  }, [activeStageGroup, isStageSpinStillRunning]);

  const handleApplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = customerName.trim();
    const cleanPhone = customerPhone.trim();
    if (cleanName.length < 2) {
      setApplyError(t('Weka jina lako kamili.', 'Enter your full name.'));
      return;
    }
    if (cleanPhone.replace(/\D+/g, '').length < 9) {
      setApplyError(t('Weka namba sahihi ya simu.', 'Enter a valid phone number.'));
      return;
    }
    setApplyError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/public/spin/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: cleanName,
          customerPhone: cleanPhone,
          tokenAmountTzs: selectedToken,
        }),
      });
      const data = (await res.json()) as { application?: SpinApplication; error?: string };
      if (!res.ok || !data.application) {
        setApplyError(data.error || t('Imeshindwa kutuma ombi la token.', 'Failed to submit token request.'));
        return;
      }
      setCreatedApp(data.application);
      setLookupPhone(cleanPhone);
      setCustomerName('');
      setCustomerPhone('');
      void fetchSpinState();
      void handleLookupRequests(cleanPhone, true);
    } catch {
      setApplyError(t('Mtandao unasuasua. Jaribu tena.', 'Network error. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleLookupRequests = async (phoneArg?: string, silent = false) => {
    const phoneVal = (phoneArg ?? lookupPhone).trim();
    if (!phoneVal || phoneVal.replace(/\D+/g, '').length < 9) return;
    if (!silent) setLookupBusy(true);
    try {
      const res = await fetch(`/api/public/spin/my-requests?phone=${encodeURIComponent(phoneVal)}`);
      if (!res.ok) return;
      const data = (await res.json()) as { applications?: SpinApplication[] };
      if (Array.isArray(data.applications)) {
        setMyRequests(data.applications);
      }
    } finally {
      if (!silent) setLookupBusy(false);
    }
  };

  const previewPool = selectedToken * SPIN_GROUP_SIZE;
  const previewFee = Math.round(previewPool * SPIN_COMMISSION_RATE);
  const previewWinnerPayout = previewPool - previewFee;

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col">
      {/* Top Navbar */}
      <nav className="sticky top-0 z-30 bg-[#071942] text-white border-b border-amber-400/20 px-4 sm:px-[5%] py-3.5">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackHome}
              className="min-h-[38px] px-3 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              <span className="hidden sm:inline">{t('Rudi Mwanzo', 'Back Home')}</span>
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <img
                src={avalonEagleLogo}
                alt="AVALON"
                className="w-8 h-8 rounded-lg border border-amber-400/60 object-cover shrink-0"
              />
              <span className="font-display font-extrabold text-amber-400 text-sm sm:text-base tracking-wide truncate">
                {t('AVALON BAHATI NASIBU (SPIN)', 'AVALON SPIN LOTTERY')}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <LanguageToggle compact />
            <button
              type="button"
              onClick={onOpenLogin}
              className="min-h-[38px] px-3.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#071942] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <span>{t('Ingia Staff', 'Staff Sign In')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </nav>

      {/* Main Arena Hero */}
      <section className="bg-gradient-to-br from-[#071942] via-[#0c2761] to-[#061332] text-white px-4 sm:px-[5%] py-8 sm:py-12">
        <div className="max-w-6xl mx-auto space-y-6">
          {/* Header & Rules */}
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="space-y-2 max-w-2xl">
              <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-amber-400">
                <Sparkles className="w-3.5 h-3.5" />
                <span>{t('MCHEZO WA WACHEZAJI 5 · SEKUNDE 40', '5-PLAYER GROUP · 40-SECOND WHEEL')}</span>
              </div>
              <h1 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight">
                {t('Zungusha Gurudumu Ushinde Pesa Taslimu', 'Spin the Wheel & Win Cash Prizes')}
              </h1>
              <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                {t(
                  'Omba Spin Token ya TZS 500, 1,000 au 2,000, lipa kwa muhudumu ili akuongeze kwenye kundi la watu 5 wanaolingana. Kundi likikamilika 5/5, gurudumu linazunguka sekunde 40 na mshindi anapokea 90% ya jumla (baada ya makato ya 10%).',
                  'Request a TZS 500, 1,000, or 2,000 token, pay the attendant to join a 5-player group of the same stake. Once 5/5 join, the wheel spins for 40 seconds and the winner takes 90% (after 10% service fee).'
                )}
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2.5 shrink-0 text-center">
              <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2.5">
                <div className="text-[11px] text-blue-200 font-semibold">{t('Wachezaji', 'Players')}</div>
                <div className="font-mono text-lg font-extrabold text-white tabular-nums">5 / Kundi</div>
              </div>
              <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2.5">
                <div className="text-[11px] text-blue-200 font-semibold">{t('Muda', 'Spin Time')}</div>
                <div className="font-mono text-lg font-extrabold text-amber-300 tabular-nums">40s</div>
              </div>
              <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2.5">
                <div className="text-[11px] text-blue-200 font-semibold">{t('Ushindi', 'Payout')}</div>
                <div className="font-mono text-lg font-extrabold text-emerald-300 tabular-nums">90%</div>
              </div>
            </div>
          </div>

          {/* Group Selector Strip */}
          {allDisplayGroups.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {allDisplayGroups.map((g) => {
                const selected = activeStageGroup?.id === g.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setSelectedGroupId(g.id)}
                    className={`min-h-[38px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                      selected
                        ? 'bg-amber-400 text-[#071942]'
                        : 'bg-white/10 hover:bg-white/20 text-white border border-white/15'
                    }`}
                  >
                    <span>{g.groupLabel}</span>
                    <span className="opacity-75">&middot;</span>
                    <span>{formatTzs(g.tokenAmountTzs)}</span>
                    <span className="opacity-75">&middot;</span>
                    <span>
                      {g.status === 'SPINNING'
                        ? t('Inazunguka', 'Spinning')
                        : g.status === 'COMPLETED'
                        ? t('Imemaliza', 'Done')
                        : `${g.entries.length}/5`}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Wheel + Selected Group Roster */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center bg-white/5 border border-white/15 rounded-2xl p-4 sm:p-6">
            <div className="lg:col-span-6 flex justify-center">
              <SpinWheelCanvas
                group={activeStageGroup}
                serverOffsetMs={serverOffsetMs}
                onSpinVisualComplete={() => void fetchSpinState()}
              />
            </div>

            <div className="lg:col-span-6 space-y-4">
              {activeStageGroup ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/15">
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wider text-amber-300">
                        {activeStageGroup.groupLabel} &middot; {t('Token', 'Stake')} {formatTzs(activeStageGroup.tokenAmountTzs)}
                      </div>
                      <h2 className="font-display text-xl font-extrabold text-white mt-0.5 tabular-nums">
                        {activeStageGroup.status === 'OPEN'
                          ? t(
                              `Wachezaji ${activeStageGroup.entries.length} kati ya 5 Wamejiunga`,
                              `${activeStageGroup.entries.length} of 5 Players Joined`
                            )
                          : activeStageGroup.status === 'READY'
                          ? t('Kundi Limejaa (5/5) — Tayari Kuzungushwa!', 'Group Full (5/5) — Ready to Spin!')
                          : isStageSpinStillRunning
                          ? t('Gurudumu Linazunguka (Sekunde 40)...', 'Wheel is Spinning (40 Seconds)...')
                          : t('Matokeo ya Mshindi!', 'Winning Result!')}
                      </h2>
                    </div>

                    <div className="text-right tabular-nums">
                      <div className="text-[11px] text-blue-200">{t('Zawadi ya Mshindi (90%)', 'Winner Prize (90%)')}</div>
                      <div className="font-mono text-lg font-extrabold text-emerald-300">
                        {formatTzs(activeStageGroup.payoutTzs)}
                      </div>
                    </div>
                  </div>

                  {/* Winner Banner (Only revealed AFTER 40s completes) */}
                  {canRevealStageWinner && (
                    <div className="rounded-xl bg-emerald-500/20 border-2 border-amber-400 p-4 space-y-2">
                      <div className="flex items-center gap-2 text-amber-300 text-xs font-extrabold uppercase tracking-wider">
                        <Trophy className="w-4 h-4" />
                        <span>{t('HONGERA MSHINDI AMEPATIKANA!', 'CONGRATULATIONS WINNER!')}</span>
                      </div>
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="font-display text-xl font-extrabold text-white">
                            {activeStageGroup.winnerName}
                          </div>
                          <div className="font-mono text-sm font-bold text-amber-200">
                            {activeStageGroup.winnerPhone}
                          </div>
                        </div>
                        <div className="sm:text-right text-xs space-y-0.5 tabular-nums">
                          <div className="text-slate-200">
                            {t('Jumla ya Kundi:', 'Total Pool:')} <strong>{formatTzs(activeStageGroup.totalPoolTzs)}</strong>
                          </div>
                          <div className="text-amber-200">
                            {t('Makato 10%:', '10% Fee:')} <strong>-{formatTzs(activeStageGroup.commissionTzs)}</strong>
                          </div>
                          <div className="text-emerald-300 text-sm font-extrabold">
                            {t('Anapokea:', 'Receives:')} {formatTzs(activeStageGroup.payoutTzs)}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 5 Slots Roster */}
                  <div className="space-y-2">
                    {Array.from({ length: SPIN_GROUP_SIZE }).map((_, idx) => {
                      const entry = activeStageGroup.entries.find((e) => e.slotIndex === idx);
                      const isWinnerSlot =
                        canRevealStageWinner && activeStageGroup.winnerSlotIndex === idx;
                      return (
                        <div
                          key={idx}
                          className={`rounded-xl px-3.5 py-2.5 border flex items-center justify-between gap-3 ${
                            isWinnerSlot
                              ? 'bg-amber-400/20 border-amber-400 text-white'
                              : entry
                              ? 'bg-white/10 border-white/15 text-white'
                              : 'bg-white/5 border-dashed border-white/20 text-slate-300'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className={`w-7 h-7 rounded-lg font-mono text-xs font-extrabold flex items-center justify-center shrink-0 ${
                                isWinnerSlot
                                  ? 'bg-amber-400 text-[#071942]'
                                  : entry
                                  ? 'bg-emerald-500 text-white'
                                  : 'bg-white/10 text-slate-300'
                              }`}
                            >
                              {idx + 1}
                            </div>
                            <div className="min-w-0">
                              <div className="text-sm font-bold truncate">
                                {entry ? entry.customerName : t('Nafasi Wazi...', 'Open Slot...')}
                              </div>
                              <div className="text-xs font-mono text-blue-200 truncate">
                                {entry ? entry.customerPhone : t('Lipa kwa muhudumu uongezwe', 'Pay attendant to join')}
                              </div>
                            </div>
                          </div>
                          {isWinnerSlot ? (
                            <span className="text-xs font-extrabold text-amber-300 shrink-0 inline-flex items-center gap-1">
                              <Trophy className="w-3.5 h-3.5" />
                              <span>{t('MSHINDI', 'WINNER')}</span>
                            </span>
                          ) : entry ? (
                            <span className="text-xs font-semibold text-emerald-300 shrink-0">
                              {t('Ndani', 'Joined')}
                            </span>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>

                  {/* Pool Math Footer */}
                  <div className="grid grid-cols-3 gap-2 pt-1 text-center text-xs tabular-nums">
                    <div className="rounded-lg bg-white/5 border border-white/10 px-2.5 py-2">
                      <div className="text-[11px] text-blue-200">{t('Jumla (x5)', 'Total Pool')}</div>
                      <div className="font-mono font-bold text-white">
                        {formatTzs(activeStageGroup.totalPoolTzs)}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white/5 border border-white/10 px-2.5 py-2">
                      <div className="text-[11px] text-blue-200">{t('Makato (10%)', 'Fee (10%)')}</div>
                      <div className="font-mono font-bold text-amber-300">
                        {formatTzs(activeStageGroup.commissionTzs)}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white/5 border border-white/10 px-2.5 py-2">
                      <div className="text-[11px] text-blue-200">{t('Mshindi (90%)', 'Winner (90%)')}</div>
                      <div className="font-mono font-bold text-emerald-300">
                        {formatTzs(activeStageGroup.payoutTzs)}
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="rounded-xl bg-white/5 border border-white/15 p-6 text-center space-y-2">
                  <Users className="w-8 h-8 text-amber-300 mx-auto" />
                  <h2 className="font-display text-lg font-bold text-white">
                    {t('Hakuna Kundi Lililoanza Bado', 'No Active Group Yet')}
                  </h2>
                  <p className="text-xs text-slate-200">
                    {t(
                      'Omba Spin Token hapa chini kisha lipa kwa muhudumu ili kufungua Kundi #1!',
                      'Request a Spin Token below and pay the attendant to open Group #1!'
                    )}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Token Application + Request Tracker + Recent Winners */}
      <main className="flex-1 px-4 sm:px-[5%] py-10">
        <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Request Spin Token Form */}
          <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-5">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-700">
                <Coins className="w-4 h-4" />
                <span>{t('HATUA YA 1: OMBA SPIN TOKEN', 'STEP 1: REQUEST SPIN TOKEN')}</span>
              </div>
              <h2 className="font-display text-xl font-extrabold text-[#071942] mt-1">
                {t('Chagua Kiasi & Ingia Kwenye Mchezo', 'Select Stake & Apply to Play')}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-1">
                {t(
                  'Kila kundi linahusisha watu 5 wenye token inayolingana. Ukishatuma ombi, lipa pesa yako kwa muhudumu ili akuingize kwenye kundi.',
                  'Every group matches 5 players with the same token stake. Once submitted, pay the attendant to be added to the group.'
                )}
              </p>
            </div>

            {/* Token Tier Cards */}
            <div className="grid grid-cols-3 gap-2.5">
              {ALLOWED_SPIN_TOKENS.map((tier) => {
                const pool = tier * SPIN_GROUP_SIZE;
                const prize = pool - Math.round(pool * SPIN_COMMISSION_RATE);
                const active = selectedToken === tier;
                return (
                  <button
                    key={tier}
                    type="button"
                    onClick={() => setSelectedToken(tier)}
                    className={`rounded-xl p-3 border text-left cursor-pointer transition-colors tabular-nums ${
                      active
                        ? 'bg-[#071942] border-[#071942] text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <div className={`text-[11px] font-bold ${active ? 'text-amber-300' : 'text-slate-500'}`}>
                      TOKEN
                    </div>
                    <div className="font-mono text-base sm:text-lg font-extrabold mt-0.5">
                      {formatTzs(tier)}
                    </div>
                    <div className={`text-[11px] mt-1 ${active ? 'text-emerald-300' : 'text-emerald-700'} font-semibold`}>
                      {t('Shinda', 'Win')} {formatTzs(prize)}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Live Payout Preview */}
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2 tabular-nums">
              <span>
                {t('Watu 5 ×', '5 Players ×')} <strong>{formatTzs(selectedToken)}</strong> ={' '}
                <strong>{formatTzs(previewPool)}</strong>
              </span>
              <span>
                {t('Makato 10%:', '10% Fee:')} <strong>{formatTzs(previewFee)}</strong> &middot;{' '}
                {t('Mshindi:', 'Winner:')} <strong className="text-emerald-800">{formatTzs(previewWinnerPayout)}</strong>
              </span>
            </div>

            <form onSubmit={handleApplySubmit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Jina Lako Kamili *', 'Full Name *')}
                </label>
                <input
                  type="text"
                  required
                  maxLength={50}
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder={t('Mfano: Bakari Hassan', 'e.g. Bakari Hassan')}
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#071942]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Namba Yako ya Simu *', 'Phone Number *')}
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    required
                    maxLength={24}
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="0712 345 678"
                    className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-slate-300 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#071942]"
                  />
                </div>
              </div>

              {applyError && (
                <div
                  role="alert"
                  className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5"
                >
                  {applyError}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[48px] px-5 rounded-xl bg-[#071942] hover:bg-[#0f2b68] disabled:opacity-60 text-amber-400 text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <span>
                  {submitting
                    ? t('Inatuma Ombi...', 'Submitting Request...')
                    : t(`Omba Spin Token (${formatTzs(selectedToken)})`, `Request Spin Token (${formatTzs(selectedToken)})`)}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            {createdApp && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-300 p-4 space-y-2">
                <div className="flex items-center gap-2 text-emerald-800 text-xs font-extrabold uppercase tracking-wider">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{t('OMBI LIMEPOKELEWA!', 'REQUEST SUBMITTED!')}</span>
                </div>
                <div className="text-sm text-slate-900">
                  {t('Kodi ya Ombi:', 'Request Code:')}{' '}
                  <strong className="font-mono text-[#071942]">{createdApp.requestCode}</strong> &middot;{' '}
                  <strong>{createdApp.customerName}</strong> ({formatTzs(createdApp.tokenAmountTzs)})
                </div>
                <p className="text-xs text-emerald-900 leading-relaxed">
                  {t(
                    `Nenda kwa muhudumu (0613 601 119 / kaunta) ukalipe ${formatTzs(createdApp.tokenAmountTzs)} ili akubonyezee "Add" uingie kwenye kundi la watu 5.`,
                    `Pay ${formatTzs(createdApp.tokenAmountTzs)} to the attendant so they click "Add" and place you into the 5-player group.`
                  )}
                </p>
              </div>
            )}
          </div>

          {/* Right: Track My Requests & Recent Winners */}
          <div className="lg:col-span-6 space-y-6">
            {/* Track Status */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
              <div>
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#071942]">
                  <UserCheck className="w-4 h-4 text-amber-600" />
                  <span>{t('FUATILIA OMBI LAKO', 'TRACK YOUR REQUEST')}</span>
                </div>
                <p className="text-xs text-slate-600 mt-1">
                  {t(
                    'Ingiza namba yako ya simu kuona kama muhudumu ameshakuongeza kwenye kundi.',
                    'Enter your phone number to see if the attendant has added you to a group.'
                  )}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="tel"
                  value={lookupPhone}
                  onChange={(e) => setLookupPhone(e.target.value)}
                  placeholder="0712 345 678"
                  className="flex-1 h-10 px-3.5 rounded-xl border border-slate-300 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#071942]"
                />
                <button
                  type="button"
                  disabled={lookupBusy}
                  onClick={() => void handleLookupRequests()}
                  className="h-10 px-4 rounded-xl bg-[#071942] hover:bg-[#0f2b68] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Search className="w-3.5 h-3.5 text-amber-400" />
                  <span>{lookupBusy ? '...' : t('Angalia', 'Check')}</span>
                </button>
              </div>

              {myRequests && (
                <div className="space-y-2">
                  {myRequests.length === 0 ? (
                    <div className="text-xs text-slate-500 py-2">
                      {t('Hakuna ombi lililopatikana kwa namba hiyo.', 'No requests found for this phone number.')}
                    </div>
                  ) : (
                    myRequests.slice(0, 5).map((req) => (
                      <div
                        key={req.id}
                        className="rounded-xl border border-slate-200 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <div className="font-bold text-[#071942]">
                            <span className="font-mono">{req.requestCode}</span> &middot;{' '}
                            {formatTzs(req.tokenAmountTzs)}
                          </div>
                          <div className="text-slate-500">
                            {req.status === 'ADDED_TO_GROUP'
                              ? t(`Umeingia ${req.groupLabel || 'Kundi'}`, `Added to ${req.groupLabel || 'Group'}`)
                              : req.status === 'REJECTED'
                              ? t('Ombi limekataliwa', 'Request rejected')
                              : t('Inasubiri malipo kwa muhudumu', 'Waiting payment at attendant')}
                          </div>
                        </div>
                        <span
                          className={`font-bold ${
                            req.status === 'ADDED_TO_GROUP'
                              ? 'text-emerald-700'
                              : req.status === 'REJECTED'
                              ? 'text-red-600'
                              : 'text-amber-700'
                          }`}
                        >
                          {req.status === 'ADDED_TO_GROUP'
                            ? t('Ndani', 'In Group')
                            : req.status === 'REJECTED'
                            ? t('Imefutwa', 'Rejected')
                            : t('Inasubiri', 'Pending')}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Recent Winners */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Award className="w-5 h-5 text-amber-600" />
                  <h3 className="font-display text-lg font-extrabold text-[#071942]">
                    {t('Washindi wa Hivi Karibuni', 'Recent Spin Winners')}
                  </h3>
                </div>
                <Clock className="w-4 h-4 text-slate-400" />
              </div>

              {!spinState || spinState.recentWinners.length === 0 ? (
                <p className="text-xs text-slate-500 py-2">
                  {t('Bado hakuna mchezo uliokamilika. Kuwa mshindi wa kwanza!', 'No completed rounds yet. Be the first winner!')}
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {spinState.recentWinners.slice(0, 6).map((w) => (
                    <div key={w.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <div className="font-bold text-[#071942] truncate">
                          {w.winnerName} <span className="font-mono text-slate-500">&middot; {w.winnerPhone}</span>
                        </div>
                        <div className="text-slate-500 tabular-nums">
                          {w.groupLabel} ({formatTzs(w.tokenAmountTzs)} &times; 5) &middot;{' '}
                          {t('Makato 10%:', 'Fee 10%:')} {formatTzs(w.commissionTzs)}
                        </div>
                      </div>
                      <div className="text-right shrink-0 tabular-nums">
                        <div className="font-mono font-extrabold text-sm text-emerald-700">
                          {formatTzs(w.payoutTzs)}
                        </div>
                        <div className="text-[11px] font-semibold text-slate-500">
                          {w.payoutPaid ? t('Amelipwa', 'Paid') : t('Malipo Tayari', 'Ready')}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
