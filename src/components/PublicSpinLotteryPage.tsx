import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  CheckCircle2,
  Clock,
  Coins,
  Gift,
  Phone,
  Search,
  Smartphone,
  Sparkles,
  Ticket,
  Trophy,
  UserCheck,
  Users,
} from 'lucide-react';
import avalonEagleLogo from '../assets/avalon-eagle.png';
import {
  ALLOWED_SPIN_TOKENS,
  SAFARI_ANIMALS,
  SPIN_GROUP_SIZE,
  getSpinGroupTierCode,
  type AnimalSpinBet,
  type AnimalSpinRound,
  type PlayerLoyaltyStatus,
  type PromoSpinToken,
  type PublicSpinStatePayload,
  type SpinApplication,
  type SpinGroup,
  type SpinTokenAmountTzs,
} from '../communityAndSpinTypes';
import { usePublicLiveSocket } from '../hooks/usePublicLiveSocket';
import { LanguageToggle, useLanguage } from '../i18n';
import { formatTzs } from '../utils/formatters';
import { AnimalSpinWheelCanvas } from './AnimalSpinWheelCanvas';
import { PublicCommunityFeed } from './PublicCommunityFeed';
import { SpinWheelCanvas } from './SpinWheelCanvas';
import { AvalonAnthemControl } from './AvalonAnthemControl';

interface PublicSpinLotteryPageProps {
  onBackHome: () => void;
  onOpenLogin: () => void;
}

export const PublicSpinLotteryPage: React.FC<PublicSpinLotteryPageProps> = ({
  onBackHome,
  onOpenLogin,
}) => {
  const { t } = useLanguage();

  const [gameMode, setGameMode] = useState<'FIVE_PLAYER' | 'ANIMALS_20'>('FIVE_PLAYER');
  const [spinState, setSpinState] = useState<PublicSpinStatePayload | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // 5-Player Apply form state
  const [selectedToken, setSelectedToken] = useState<SpinTokenAmountTzs>(1000);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [paymentChoice, setPaymentChoice] = useState<'COUNTER' | 'LIPA_NAMBA_SMS'>('LIPA_NAMBA_SMS');
  const [useFreeToken, setUseFreeToken] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [createdApp, setCreatedApp] = useState<SpinApplication | null>(null);
  const [redeemedGroupLabel, setRedeemedGroupLabel] = useState<string | null>(null);

  // 20-Animal form state
  const [selectedAnimalIdx, setSelectedAnimalIdx] = useState<number>(0);
  const [animalStake, setAnimalStake] = useState<SpinTokenAmountTzs>(1000);
  const [animalName, setAnimalName] = useState('');
  const [animalPhone, setAnimalPhone] = useState('');
  const [animalPaymentChoice, setAnimalPaymentChoice] = useState<'COUNTER' | 'LIPA_NAMBA_SMS'>('LIPA_NAMBA_SMS');
  const [animalSubmitting, setAnimalSubmitting] = useState(false);
  const [animalError, setAnimalError] = useState<string | null>(null);
  const [createdAnimalBet, setCreatedAnimalBet] = useState<AnimalSpinBet | null>(null);

  // Loyalty live check for form phone
  const [formLoyalty, setFormLoyalty] = useState<PlayerLoyaltyStatus | null>(null);

  // Track requests by phone
  const [lookupPhone, setLookupPhone] = useState('');
  const [myRequests, setMyRequests] = useState<SpinApplication[] | null>(null);
  const [myAnimalBets, setMyAnimalBets] = useState<AnimalSpinBet[] | null>(null);
  const [myLoyalty, setMyLoyalty] = useState<PlayerLoyaltyStatus | null>(null);
  const [myPromoTokens, setMyPromoTokens] = useState<PromoSpinToken[]>([]);
  const [lookupBusy, setLookupBusy] = useState(false);

  // Promo Spin Token checker & redeem (Wi-Fi / POS purchase bonus)
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [promoCheckedToken, setPromoCheckedToken] = useState<PromoSpinToken | null>(null);
  const [promoCheckBusy, setPromoCheckBusy] = useState(false);
  const [promoRedeemBusy, setPromoRedeemBusy] = useState(false);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [promoRedeemedSuccess, setPromoRedeemedSuccess] = useState<{
    promoCode: string;
    groupLabel: string;
    tokenAmountTzs: number;
  } | null>(null);

  const commissionPercent = spinState?.commissionPercent ?? 15;
  const winnerPercent = Math.max(1, 100 - commissionPercent);
  const animalCommissionPercent = spinState?.animalCommissionPercent ?? 20;
  const animalWinnerPercent = Math.max(1, 100 - animalCommissionPercent);
  const lipaNambaNumber = spinState?.lipaNambaNumber || '0613601119';
  const lipaNambaName = spinState?.lipaNambaName || 'AVALON TECH TANZANIA';
  const loyaltyThreshold = spinState?.loyaltyThresholdPlays ?? 5;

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

  const hasSpinningAny = useMemo(
    () =>
      Boolean(
        spinState?.activeGroups.some((g) => g.status === 'SPINNING') ||
          spinState?.activeAnimalRound?.status === 'SPINNING'
      ),
    [spinState]
  );

  useEffect(() => {
    const intervalMs = hasSpinningAny ? 3000 : 10000;
    const timer = window.setInterval(() => {
      void fetchSpinState();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [hasSpinningAny, fetchSpinState]);

  useEffect(() => {
    if (!hasSpinningAny) return;
    const tick = window.setInterval(() => setNowMs(Date.now()), 400);
    return () => window.clearInterval(tick);
  }, [hasSpinningAny]);

  const handleLookupRequests = useCallback(
    async (phoneArg?: string, silent = false) => {
      const phoneVal = (phoneArg ?? lookupPhone).trim();
      if (!phoneVal || phoneVal.replace(/\D+/g, '').length < 9) return;
      if (!silent) setLookupBusy(true);
      try {
        const res = await fetch(
          `/api/public/spin/my-requests?phone=${encodeURIComponent(phoneVal)}`
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          applications?: SpinApplication[];
          animalBets?: AnimalSpinBet[];
          loyalty?: PlayerLoyaltyStatus;
          promoTokens?: PromoSpinToken[];
        };
        if (Array.isArray(data.applications)) setMyRequests(data.applications);
        if (Array.isArray(data.animalBets)) setMyAnimalBets(data.animalBets);
        if (data.loyalty) setMyLoyalty(data.loyalty);
        if (Array.isArray(data.promoTokens)) setMyPromoTokens(data.promoTokens);
      } finally {
        if (!silent) setLookupBusy(false);
      }
    },
    [lookupPhone]
  );

  const handleCheckPromoToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = promoCodeInput.trim().toUpperCase();
    if (code.length < 5) {
      setPromoError(t('Weka kodi ya Promo Token (mfano PRM-123456).', 'Enter Promo Token code (e.g. PRM-123456).'));
      return;
    }
    setPromoError(null);
    setPromoRedeemedSuccess(null);
    setPromoCheckBusy(true);
    try {
      const res = await fetch(`/api/public/spin/promo-check?code=${encodeURIComponent(code)}`);
      const data = (await res.json()) as { promoToken?: PromoSpinToken; error?: string };
      if (!res.ok || !data.promoToken) {
        setPromoCheckedToken(null);
        setPromoError(data.error || t('Kodi haijapatikana.', 'Promo code not found.'));
        return;
      }
      setPromoCheckedToken(data.promoToken);
    } catch {
      setPromoError(t('Mtandao unasuasua. Jaribu tena.', 'Network error. Try again.'));
    } finally {
      setPromoCheckBusy(false);
    }
  };

  const handleRedeemPromoToken = async (codeOverride?: string) => {
    const code = (codeOverride || promoCheckedToken?.promoCode || promoCodeInput).trim().toUpperCase();
    if (!code) return;
    setPromoError(null);
    setPromoRedeemedSuccess(null);
    setPromoRedeemBusy(true);
    try {
      const res = await fetch('/api/public/spin/promo-redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ promoCode: code }),
      });
      const data = (await res.json()) as {
        promoToken?: PromoSpinToken;
        group?: SpinGroup;
        error?: string;
      };
      if (!res.ok || !data.promoToken || !data.group) {
        setPromoError(data.error || t('Imeshindwa kutumia Promo Token.', 'Failed to redeem Promo Token.'));
        return;
      }
      setPromoCheckedToken(data.promoToken);
      setPromoRedeemedSuccess({
        promoCode: data.promoToken.promoCode,
        groupLabel: data.group.groupLabel,
        tokenAmountTzs: data.promoToken.tokenAmountTzs,
      });
      setSelectedGroupId(data.group.id);
      setPromoCodeInput('');
      void fetchSpinState();
      if (data.promoToken.customerPhone) {
        setLookupPhone(data.promoToken.customerPhone);
        void handleLookupRequests(data.promoToken.customerPhone, true);
      }
    } catch {
      setPromoError(t('Mtandao unasuasua. Jaribu tena.', 'Network error. Try again.'));
    } finally {
      setPromoRedeemBusy(false);
    }
  };

  usePublicLiveSocket((ev) => {
    if (ev.type.startsWith('spin:') || ev.type.startsWith('animal:')) {
      void fetchSpinState();
      if (lookupPhone.trim()) {
        void handleLookupRequests(lookupPhone.trim(), true);
      }
    }
  });

  // Live loyalty check when customer types >= 9 digits in phone field
  useEffect(() => {
    const digits = customerPhone.replace(/\D+/g, '');
    if (digits.length < 9) {
      setFormLoyalty(null);
      setUseFreeToken(false);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/public/spin/loyalty?phone=${encodeURIComponent(customerPhone.trim())}`
        );
        if (!res.ok) return;
        const data = (await res.json()) as { loyalty?: PlayerLoyaltyStatus };
        if (data.loyalty) {
          setFormLoyalty(data.loyalty);
          if (data.loyalty.freeTokensAvailable < 1) setUseFreeToken(false);
        }
      } catch {
        // Ignore
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [customerPhone]);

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
    return (
      allDisplayGroups.find((g) => g.status === 'SPINNING') ||
      allDisplayGroups.find((g) => g.status === 'READY') ||
      allDisplayGroups.find((g) => g.status === 'OPEN') ||
      allDisplayGroups[0]
    );
  }, [allDisplayGroups, selectedGroupId]);

  const isStageSpinStillRunning = useMemo(() => {
    if (!activeStageGroup || activeStageGroup.status !== 'SPINNING' || !activeStageGroup.spinEndsAt) {
      return false;
    }
    return nowMs + serverOffsetMs < Date.parse(activeStageGroup.spinEndsAt);
  }, [activeStageGroup, nowMs, serverOffsetMs]);

  const canRevealStageWinner = useMemo(() => {
    if (!activeStageGroup || !activeStageGroup.winnerName) return false;
    return (
      activeStageGroup.status === 'COMPLETED' ||
      (activeStageGroup.status === 'SPINNING' && !isStageSpinStillRunning)
    );
  }, [activeStageGroup, isStageSpinStillRunning]);

  const activeAnimalRound: AnimalSpinRound | null = useMemo(() => {
    if (!spinState) return null;
    return spinState.activeAnimalRound || spinState.recentAnimalRounds[0] || null;
  }, [spinState]);

  const isAnimalSpinStillRunning = useMemo(() => {
    if (!activeAnimalRound || activeAnimalRound.status !== 'SPINNING' || !activeAnimalRound.spinEndsAt) {
      return false;
    }
    return nowMs + serverOffsetMs < Date.parse(activeAnimalRound.spinEndsAt);
  }, [activeAnimalRound, nowMs, serverOffsetMs]);

  const canRevealAnimalWinner = useMemo(() => {
    if (!activeAnimalRound || activeAnimalRound.winningAnimalIndex === null) return false;
    return (
      activeAnimalRound.status === 'COMPLETED' ||
      (activeAnimalRound.status === 'SPINNING' && !isAnimalSpinStillRunning)
    );
  }, [activeAnimalRound, isAnimalSpinStillRunning]);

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
    const effectiveToken: SpinTokenAmountTzs =
      useFreeToken && selectedToken === 2000 ? 1000 : selectedToken;

    setApplyError(null);
    setRedeemedGroupLabel(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/public/spin/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: cleanName,
          customerPhone: cleanPhone,
          tokenAmountTzs: effectiveToken,
          paymentMethod: paymentChoice,
          useFreeToken,
        }),
      });
      const data = (await res.json()) as {
        application?: SpinApplication;
        group?: SpinGroup;
        loyalty?: PlayerLoyaltyStatus;
        redeemedFreeToken?: boolean;
        error?: string;
      };
      if (!res.ok || !data.application) {
        setApplyError(
          data.error || t('Imeshindwa kutuma ombi la token.', 'Failed to submit token request.')
        );
        return;
      }
      setCreatedApp(data.application);
      if (data.redeemedFreeToken && data.group) {
        setRedeemedGroupLabel(data.group.groupLabel);
      }
      if (data.loyalty) setFormLoyalty(data.loyalty);
      setLookupPhone(cleanPhone);
      setUseFreeToken(false);
      void fetchSpinState();
      void handleLookupRequests(cleanPhone, true);
    } catch {
      setApplyError(t('Mtandao unasuasua. Jaribu tena.', 'Network error. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleAnimalBetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = animalName.trim();
    const cleanPhone = animalPhone.trim();
    if (cleanName.length < 2) {
      setAnimalError(t('Weka jina lako kamili.', 'Enter your full name.'));
      return;
    }
    if (cleanPhone.replace(/\D+/g, '').length < 9) {
      setAnimalError(t('Weka namba sahihi ya simu.', 'Enter a valid phone number.'));
      return;
    }
    setAnimalError(null);
    setAnimalSubmitting(true);
    try {
      const res = await fetch('/api/public/animal-spin/bet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: cleanName,
          customerPhone: cleanPhone,
          animalIndex: selectedAnimalIdx,
          amountTzs: animalStake,
          paymentMethod: animalPaymentChoice,
        }),
      });
      const data = (await res.json()) as { bet?: AnimalSpinBet; error?: string };
      if (!res.ok || !data.bet) {
        setAnimalError(data.error || t('Imeshindwa kutuma bashiri.', 'Failed to place bet.'));
        return;
      }
      setCreatedAnimalBet(data.bet);
      setLookupPhone(cleanPhone);
      void fetchSpinState();
      void handleLookupRequests(cleanPhone, true);
    } catch {
      setAnimalError(t('Mtandao unasuasua. Jaribu tena.', 'Network error. Please try again.'));
    } finally {
      setAnimalSubmitting(false);
    }
  };

  const previewPool = selectedToken * SPIN_GROUP_SIZE;
  const previewFee = Math.round(previewPool * (commissionPercent / 100));
  const previewWinnerPayout = previewPool - previewFee;

  const pickedAnimal = SAFARI_ANIMALS[selectedAnimalIdx] || SAFARI_ANIMALS[0];

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col">
      {/* Top Navbar */}
      <nav className="sticky top-0 z-30 pt-safe bg-[#071942] text-white border-b border-amber-400/20 px-3 sm:px-[5%] py-2.5 sm:py-3.5">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBackHome}
              className="min-h-[40px] px-2.5 sm:px-3 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors whitespace-nowrap"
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
              <span className="font-display font-extrabold text-amber-400 text-xs sm:text-base tracking-wide truncate">
                {t('AVALON SPIN', 'AVALON SPIN LOTTERY')}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <LanguageToggle compact />
            <button
              type="button"
              onClick={onOpenLogin}
              className="min-h-[38px] px-3 sm:px-3.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#071942] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
            >
              <span className="hidden sm:inline">{t('Ingia Staff', 'Staff Sign In')}</span>
              <span className="sm:hidden">{t('Ingia', 'Sign In')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </nav>

      {/* Main Arena Hero */}
      <section className="bg-gradient-to-br from-[#071942] via-[#0c2761] to-[#061332] text-white px-4 sm:px-[5%] py-8 sm:py-10">
        <div className="max-w-6xl mx-auto space-y-6">
          {/* Game Switcher Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-4">
            <div className="inline-flex max-w-full overflow-x-auto no-scrollbar rounded-xl bg-white/10 p-1 gap-1">
              <button
                type="button"
                onClick={() => setGameMode('FIVE_PLAYER')}
                className={`min-h-[40px] px-4 rounded-lg text-xs sm:text-sm font-extrabold inline-flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  gameMode === 'FIVE_PLAYER'
                    ? 'bg-amber-400 text-[#071942]'
                    : 'text-white hover:bg-white/10'
                }`}
              >
                <Users className="w-4 h-4" />
                <span>{t('Spin ya Watu 5', '5-Player Spin')}</span>
              </button>
              <button
                type="button"
                onClick={() => setGameMode('ANIMALS_20')}
                className={`min-h-[40px] px-4 rounded-lg text-xs sm:text-sm font-extrabold inline-flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  gameMode === 'ANIMALS_20'
                    ? 'bg-amber-400 text-[#071942]'
                    : 'text-white hover:bg-white/10'
                }`}
              >
                <span>🦁</span>
                <span>{t('Spin ya Wanyama 20', '20-Animal Spin')}</span>
              </button>
            </div>

            <div className="text-xs text-amber-200 font-semibold inline-flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                {t('Lipa Namba:', 'Lipa Namba:')}{' '}
                <strong className="font-mono text-white">{lipaNambaNumber}</strong> ({lipaNambaName})
              </span>
            </div>
          </div>

          {gameMode === 'FIVE_PLAYER' ? (
            <>
              {/* 5-Player Header */}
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
                      `Chagua token kuanzia 1A (500), 1B (1,000), 2A (2,000), 2B (5,000), 3A (10,000) hadi 3B (20,000). Mfumo unakuweka kiotomatiki kwenye kundi husika ambalo halijajaa (kiwango cha juu watu 5 kwa kundi), na mshindi anapokea ${winnerPercent}%.`,
                      `Choose your tier from 1A (500) to 3B (20,000). The system places you automatically into the matching open group (max 5 players per group), and the winner takes ${winnerPercent}% after ${commissionPercent}% fee.`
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
                    <div className="font-mono text-lg font-extrabold text-emerald-300 tabular-nums">
                      {winnerPercent}%
                    </div>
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

              {/* Wheel + Roster */}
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
                            {activeStageGroup.groupLabel} &middot; {t('Token', 'Stake')}{' '}
                            {formatTzs(activeStageGroup.tokenAmountTzs)}
                          </div>
                          <h2 className="font-display text-xl font-extrabold text-white mt-0.5 tabular-nums">
                            {activeStageGroup.status === 'OPEN'
                              ? t(
                                  `Wachezaji ${activeStageGroup.entries.length} kati ya 5 Wamejiunga`,
                                  `${activeStageGroup.entries.length} of 5 Players Joined`
                                )
                              : activeStageGroup.status === 'READY'
                              ? t(
                                  'Kundi Limejaa (5/5) — Tayari Kuzungushwa!',
                                  'Group Full (5/5) — Ready to Spin!'
                                )
                              : isStageSpinStillRunning
                              ? t(
                                  'Gurudumu Linazunguka (Sekunde 40)...',
                                  'Wheel is Spinning (40 Seconds)...'
                                )
                              : t('Matokeo ya Mshindi!', 'Winning Result!')}
                          </h2>
                        </div>

                        <div className="text-right tabular-nums">
                          <div className="text-[11px] text-blue-200">
                            {t(
                              `Zawadi ya Mshindi (${100 - activeStageGroup.commissionPercent}%)`,
                              `Winner Prize (${100 - activeStageGroup.commissionPercent}%)`
                            )}
                          </div>
                          <div className="font-mono text-lg font-extrabold text-emerald-300">
                            {formatTzs(activeStageGroup.payoutTzs)}
                          </div>
                        </div>
                      </div>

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
                                {t('Jumla ya Kundi:', 'Total Pool:')}{' '}
                                <strong>{formatTzs(activeStageGroup.totalPoolTzs)}</strong>
                              </div>
                              <div className="text-amber-200">
                                {t(
                                  `Makato ${activeStageGroup.commissionPercent}%:`,
                                  `${activeStageGroup.commissionPercent}% Fee:`
                                )}{' '}
                                <strong>-{formatTzs(activeStageGroup.commissionTzs)}</strong>
                              </div>
                              <div className="text-emerald-300 text-sm font-extrabold">
                                {t('Anapokea:', 'Receives:')} {formatTzs(activeStageGroup.payoutTzs)}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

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
                                    {entry
                                      ? entry.customerPhone
                                      : t('Lipa uongezwe kwenye kundi', 'Pay to join group')}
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

                      <div className="grid grid-cols-3 gap-2 pt-1 text-center text-xs tabular-nums">
                        <div className="rounded-lg bg-white/5 border border-white/10 px-2.5 py-2">
                          <div className="text-[11px] text-blue-200">{t('Jumla (x5)', 'Total Pool')}</div>
                          <div className="font-mono font-bold text-white">
                            {formatTzs(activeStageGroup.totalPoolTzs)}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white/5 border border-white/10 px-2.5 py-2">
                          <div className="text-[11px] text-blue-200">
                            {t(
                              `Makato (${activeStageGroup.commissionPercent}%)`,
                              `Fee (${activeStageGroup.commissionPercent}%)`
                            )}
                          </div>
                          <div className="font-mono font-bold text-amber-300">
                            {formatTzs(activeStageGroup.commissionTzs)}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white/5 border border-white/10 px-2.5 py-2">
                          <div className="text-[11px] text-blue-200">
                            {t(
                              `Mshindi (${100 - activeStageGroup.commissionPercent}%)`,
                              `Winner (${100 - activeStageGroup.commissionPercent}%)`
                            )}
                          </div>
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
                          'Omba Spin Token hapa chini ili kufungua Kundi #1!',
                          'Request a Spin Token below to open Group #1!'
                        )}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : (
            /* 20-ANIMAL WHEEL ARENA */
            <>
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                <div className="space-y-2 max-w-2xl">
                  <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-amber-400">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{t('WANYAMA 20 WA BAHATI · SEKUNDE 40', '20 SAFARI ANIMALS · 40-SECOND WHEEL')}</span>
                  </div>
                  <h1 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight">
                    {t('Bashiri Mnyama Mshindi Kati ya 20', 'Predict the Winning Animal Out of 20')}
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                    {t(
                      `Chagua mnyama unayemwamini (Simba, Tembo, Chui, Twiga...) na weka kiasi cha TZS 500 hadi 20,000. Mshale ukisimama kwenye mnyama wako, mshindi/washindi wanagawana ${animalWinnerPercent}% ya dimbwi lote!`,
                      `Pick your lucky animal and stake TZS 500 to 20,000. If the wheel stops on your animal, winners share ${animalWinnerPercent}% of the total round pool!`
                    )}
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-2.5 shrink-0 text-center tabular-nums">
                  <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2.5">
                    <div className="text-[11px] text-blue-200 font-semibold">{t('Wanyama', 'Animals')}</div>
                    <div className="font-mono text-lg font-extrabold text-white">20</div>
                  </div>
                  <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2.5">
                    <div className="text-[11px] text-blue-200 font-semibold">{t('Dimbwi Hai', 'Live Pool')}</div>
                    <div className="font-mono text-base sm:text-lg font-extrabold text-amber-300">
                      {formatTzs(activeAnimalRound?.totalPoolTzs ?? 0)}
                    </div>
                  </div>
                  <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2.5">
                    <div className="text-[11px] text-blue-200 font-semibold">{t('Mgawo', 'Payout')}</div>
                    <div className="font-mono text-lg font-extrabold text-emerald-300">
                      {animalWinnerPercent}%
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center bg-white/5 border border-white/15 rounded-2xl p-4 sm:p-6">
                <div className="lg:col-span-6 flex justify-center">
                  <AnimalSpinWheelCanvas
                    round={activeAnimalRound}
                    serverOffsetMs={serverOffsetMs}
                    selectedAnimalIndex={selectedAnimalIdx}
                    onSpinVisualComplete={() => void fetchSpinState()}
                  />
                </div>

                <div className="lg:col-span-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/15">
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wider text-amber-300">
                        {activeAnimalRound?.roundLabel || 'Wanyama #1'}
                      </div>
                      <h2 className="font-display text-xl font-extrabold text-white mt-0.5">
                        {isAnimalSpinStillRunning
                          ? t('Gurudumu la Wanyama Linazunguka...', 'Animal Wheel Spinning...')
                          : canRevealAnimalWinner
                          ? t('Mnyama Mshindi Amepatikana!', 'Winning Animal Revealed!')
                          : t('Bashiri Zinapokelewa Sasa', 'Round Open for Predictions')}
                      </h2>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="text-[11px] text-blue-200">
                        {t(`Zawadi (${animalWinnerPercent}%)`, `Prize Pool (${animalWinnerPercent}%)`)}
                      </div>
                      <div className="font-mono text-lg font-extrabold text-emerald-300">
                        {formatTzs(activeAnimalRound?.distributablePoolTzs ?? 0)}
                      </div>
                    </div>
                  </div>

                  {canRevealAnimalWinner && activeAnimalRound && activeAnimalRound.winningAnimalIndex !== null && (
                    <div className="rounded-xl bg-emerald-500/20 border-2 border-amber-400 p-4 space-y-2">
                      <div className="flex items-center gap-2 text-amber-300 text-xs font-extrabold uppercase tracking-wider">
                        <Trophy className="w-4 h-4" />
                        <span>{t('MNYAMA WA USHINDI:', 'WINNING ANIMAL:')}</span>
                      </div>
                      <div className="text-2xl font-display font-extrabold text-white">
                        {SAFARI_ANIMALS[activeAnimalRound.winningAnimalIndex]?.emoji}{' '}
                        {activeAnimalRound.winningAnimalName}
                      </div>
                      {activeAnimalRound.bets.filter((b) => b.isWinner).length > 0 ? (
                        <div className="space-y-1 text-xs text-emerald-200 tabular-nums">
                          {activeAnimalRound.bets
                            .filter((b) => b.isWinner)
                            .map((w) => (
                              <div key={w.id} className="flex justify-between">
                                <span>
                                  {w.customerName} ({w.customerPhone})
                                </span>
                                <strong className="font-mono text-amber-300">
                                  +{formatTzs(w.payoutTzs)}
                                </strong>
                              </div>
                            ))}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-200">
                          {t('Hakuna aliyebashiri mnyama huyu awamu hii.', 'No winning bets for this animal in this round.')}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Active bets list */}
                  <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                    {!activeAnimalRound || activeAnimalRound.bets.length === 0 ? (
                      <div className="rounded-xl bg-white/5 border border-dashed border-white/20 p-5 text-center text-xs text-slate-300">
                        {t(
                          'Bado hakuna bashiri iliyothibitishwa kwenye awamu hii. Chagua mnyama hapa chini uwe wa kwanza!',
                          'No confirmed animal bets in this round yet. Pick an animal below to join!'
                        )}
                      </div>
                    ) : (
                      activeAnimalRound.bets.map((b) => {
                        const anim = SAFARI_ANIMALS[b.animalIndex];
                        return (
                          <div
                            key={b.id}
                            className={`rounded-xl px-3.5 py-2.5 border flex items-center justify-between gap-2 text-xs ${
                              b.isWinner && canRevealAnimalWinner
                                ? 'bg-amber-400/20 border-amber-400 text-white'
                                : 'bg-white/10 border-white/15 text-white'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="text-lg shrink-0">{anim?.emoji || '🐾'}</span>
                              <div className="min-w-0">
                                <div className="font-bold truncate">
                                  {b.customerName} &middot;{' '}
                                  <span className="text-amber-300">{b.animalName}</span>
                                </div>
                                <div className="font-mono text-[11px] text-blue-200">
                                  {b.betCode} &middot; {b.customerPhone}
                                </div>
                              </div>
                            </div>
                            <div className="font-mono font-extrabold text-emerald-300 shrink-0 tabular-nums">
                              {formatTzs(b.amountTzs)}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Main Forms & Lookup Section */}
      <main className="flex-1 px-4 sm:px-[5%] py-10">
        <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Form depending on mode */}
          <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-5">
            {gameMode === 'FIVE_PLAYER' ? (
              <>
                <div>
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-700">
                    <Coins className="w-4 h-4" />
                    <span>{t('HATUA YA 1: OMBA SPIN TOKEN (WATU 5)', 'STEP 1: REQUEST SPIN TOKEN (5 PLAYERS)')}</span>
                  </div>
                  <h2 className="font-display text-xl font-extrabold text-[#071942] mt-1">
                    {t('Chagua Kiasi & Ingia Kwenye Kundi', 'Select Stake & Join Group')}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 mt-1">
                    {t(
                      'Ukishatuma ombi, unaweza kulipa moja kwa moja kwa Lipa Namba au kwa muhudumu wa kaunta.',
                      'Submit your request, then pay via Lipa Namba for automatic entry or cash at the counter.'
                    )}
                  </p>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {ALLOWED_SPIN_TOKENS.map((tier) => {
                    const tierCode = getSpinGroupTierCode(tier);
                    const pool = tier * SPIN_GROUP_SIZE;
                    const prize = pool - Math.round(pool * (commissionPercent / 100));
                    const active = selectedToken === tier;
                    const openForTier = (spinState?.activeGroups || []).find(
                      (g) =>
                        g.status === 'OPEN' &&
                        g.tokenAmountTzs === tier &&
                        g.entries.length < SPIN_GROUP_SIZE
                    );
                    return (
                      <button
                        key={tier}
                        type="button"
                        onClick={() => {
                          setSelectedToken(tier);
                          if (openForTier) {
                            setSelectedGroupId(openForTier.id);
                          }
                        }}
                        className={`rounded-xl p-3 border text-left cursor-pointer transition-colors tabular-nums ${
                          active
                            ? 'bg-[#071942] border-[#071942] text-white'
                            : 'bg-slate-50 border-slate-200 text-slate-900 hover:bg-slate-100'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span
                            className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-extrabold ${
                              active ? 'bg-amber-400 text-[#071942]' : 'bg-[#071942] text-amber-400'
                            }`}
                          >
                            {tierCode}
                          </span>
                          <span
                            className={`text-[10px] font-bold ${
                              active ? 'text-blue-200' : 'text-slate-500'
                            }`}
                          >
                            {openForTier ? `${openForTier.entries.length}/5` : t('0/5', '0/5')}
                          </span>
                        </div>
                        <div className="font-mono text-sm sm:text-base font-extrabold mt-1">
                          {formatTzs(tier)}
                        </div>
                        <div
                          className={`text-[11px] mt-0.5 ${
                            active ? 'text-emerald-300' : 'text-emerald-700'
                          } font-semibold`}
                        >
                          {t('Shinda', 'Win')} {formatTzs(prize)}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2 tabular-nums">
                  <span>
                    <strong>{getSpinGroupTierCode(selectedToken)}</strong> &middot;{' '}
                    {t('Watu 5 ×', '5 Players ×')} <strong>{formatTzs(selectedToken)}</strong> ={' '}
                    <strong>{formatTzs(previewPool)}</strong>
                  </span>
                  <span>
                    {t(`Makato ${commissionPercent}%:`, `${commissionPercent}% Fee:`)}{' '}
                    <strong>{formatTzs(previewFee)}</strong> &middot;{' '}
                    {t('Mshindi:', 'Winner:')}{' '}
                    <strong className="text-emerald-800">{formatTzs(previewWinnerPayout)}</strong>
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

                  {/* Loyalty Reward Auto-Detection */}
                  {formLoyalty && (
                    <div className="rounded-xl bg-blue-50 border border-blue-200 px-3.5 py-2.5 text-xs space-y-2">
                      <div className="flex items-center justify-between gap-2 text-[#071942] font-bold">
                        <span className="inline-flex items-center gap-1.5">
                          <Gift className="w-4 h-4 text-amber-600" />
                          <span>
                            {t('Pointi za Uaminifu:', 'Loyalty Points:')}{' '}
                            {formLoyalty.loyaltyPoints}/{loyaltyThreshold}
                          </span>
                        </span>
                        <span className="text-emerald-700 font-mono">
                          {t('Tiketi za Bure:', 'Free Tokens:')} {formLoyalty.freeTokensAvailable}
                        </span>
                      </div>
                      {formLoyalty.freeTokensAvailable > 0 && (
                        <label className="flex items-center gap-2 text-emerald-900 font-semibold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={useFreeToken}
                            onChange={(e) => setUseFreeToken(e.target.checked)}
                          />
                          <span>
                            {t(
                              'Tumia Tiketi 1 ya Bure ya Uaminifu sasa (TZS 500 au 1,000 — unaingia kundini moja kwa moja!)',
                              'Redeem 1 Free Loyalty Token now (TZS 500 or 1,000 — instant group entry!)'
                            )}
                          </span>
                        </label>
                      )}
                    </div>
                  )}

                  {/* Payment Option */}
                  {!useFreeToken && (
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => setPaymentChoice('LIPA_NAMBA_SMS')}
                        className={`p-2.5 rounded-xl border text-left font-bold cursor-pointer ${
                          paymentChoice === 'LIPA_NAMBA_SMS'
                            ? 'bg-emerald-50 border-emerald-500 text-emerald-950'
                            : 'bg-slate-50 border-slate-200 text-slate-700'
                        }`}
                      >
                        <div>{t('Lipa Namba (Auto)', 'Lipa Namba (Auto)')}</div>
                        <div className="text-[11px] font-normal opacity-80">
                          {t('Tuma kwa simu, ingia otomatiki', 'Pay by phone, auto-join')}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaymentChoice('COUNTER')}
                        className={`p-2.5 rounded-xl border text-left font-bold cursor-pointer ${
                          paymentChoice === 'COUNTER'
                            ? 'bg-blue-50 border-[#071942] text-[#071942]'
                            : 'bg-slate-50 border-slate-200 text-slate-700'
                        }`}
                      >
                        <div>{t('Lipa Kaunta', 'Pay Counter Cash')}</div>
                        <div className="text-[11px] font-normal opacity-80">
                          {t('Kwa muhudumu wa AVALON', 'Cash to AVALON staff')}
                        </div>
                      </button>
                    </div>
                  )}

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
                        : useFreeToken
                        ? t('Tumia Tiketi ya Bure & Ingia Kundini', 'Redeem Free Token & Join')
                        : t(
                            `Omba Spin Token (${formatTzs(selectedToken)})`,
                            `Request Spin Token (${formatTzs(selectedToken)})`
                          )}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>

                {createdApp && (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-300 p-4 space-y-2">
                    <div className="flex items-center gap-2 text-emerald-800 text-xs font-extrabold uppercase tracking-wider">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {redeemedGroupLabel
                          ? t(`UMEINGIA ${redeemedGroupLabel} BURE!`, `JOINED ${redeemedGroupLabel} FOR FREE!`)
                          : t('OMBI LIMEPOKELEWA!', 'REQUEST SUBMITTED!')}
                      </span>
                    </div>
                    <div className="text-sm text-slate-900">
                      {t('Kodi ya Ombi:', 'Request Code:')}{' '}
                      <strong className="font-mono text-[#071942]">{createdApp.requestCode}</strong> &middot;{' '}
                      <strong>{createdApp.customerName}</strong> ({formatTzs(createdApp.tokenAmountTzs)})
                    </div>
                    {!redeemedGroupLabel && (
                      <p className="text-xs text-emerald-900 leading-relaxed">
                        {createdApp.paymentMethod === 'LIPA_NAMBA_SMS'
                          ? t(
                              `Tuma ${formatTzs(createdApp.tokenAmountTzs)} kwenda Lipa Namba ${lipaNambaNumber} (${lipaNambaName}) kupitia namba yako ${createdApp.customerPhone}. Mfumo utanasa SMS ya malipo na kukuingiza kundini kiotomatiki!`,
                              `Send ${formatTzs(createdApp.tokenAmountTzs)} to Lipa Namba ${lipaNambaNumber} (${lipaNambaName}) from ${createdApp.customerPhone}. The system captures the payment SMS and joins you automatically!`
                            )
                          : t(
                              `Lipa ${formatTzs(createdApp.tokenAmountTzs)} kwa muhudumu wa kaunta akuweke kwenye kundi.`,
                              `Pay ${formatTzs(createdApp.tokenAmountTzs)} to the attendant to be added to the group.`
                            )}
                      </p>
                    )}
                  </div>
                )}
              </>
            ) : (
              /* 20-ANIMAL BET FORM */
              <>
                <div>
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-700">
                    <span>🦁</span>
                    <span>{t('BASHIRI MNYAMA WAKO (WANYAMA 20)', 'PREDICT YOUR ANIMAL (20 ANIMALS)')}</span>
                  </div>
                  <h2 className="font-display text-xl font-extrabold text-[#071942] mt-1">
                    {t('Chagua Mnyama 1 & Weka Kiasi', 'Pick 1 Animal & Stake Amount')}
                  </h2>
                </div>

                {/* 20 Animals Selector Grid */}
                <div className="grid grid-cols-4 sm:grid-cols-5 gap-1.5">
                  {SAFARI_ANIMALS.map((a) => {
                    const active = selectedAnimalIdx === a.index;
                    return (
                      <button
                        key={a.code}
                        type="button"
                        onClick={() => setSelectedAnimalIdx(a.index)}
                        className={`rounded-xl p-2 border text-center cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#071942] border-amber-400 text-white ring-2 ring-amber-400'
                            : 'bg-slate-50 border-slate-200 text-slate-900 hover:bg-slate-100'
                        }`}
                      >
                        <div className="text-xl leading-none">{a.emoji}</div>
                        <div className="text-[11px] font-bold mt-1 truncate">{a.swName}</div>
                      </button>
                    );
                  })}
                </div>

                <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-950 flex items-center justify-between gap-2">
                  <span>
                    {t('Mnyama uliyemchagua:', 'Selected animal:')}{' '}
                    <strong>
                      {pickedAnimal.emoji} {pickedAnimal.swName} ({pickedAnimal.enName})
                    </strong>
                  </span>
                  <span className="font-mono font-bold">#{pickedAnimal.index + 1}/20</span>
                </div>

                {/* Stake Tier */}
                <div className="grid grid-cols-3 gap-2">
                  {ALLOWED_SPIN_TOKENS.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setAnimalStake(amt)}
                      className={`h-10 rounded-xl border font-mono text-xs sm:text-sm font-extrabold cursor-pointer tabular-nums ${
                        animalStake === amt
                          ? 'bg-[#071942] border-[#071942] text-amber-400'
                          : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'
                      }`}
                    >
                      {formatTzs(amt)}
                    </button>
                  ))}
                </div>

                <form onSubmit={handleAnimalBetSubmit} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      required
                      maxLength={50}
                      value={animalName}
                      onChange={(e) => setAnimalName(e.target.value)}
                      placeholder={t('Jina lako kamili', 'Your full name')}
                      className="h-11 px-3.5 rounded-xl border border-slate-300 text-sm"
                    />
                    <input
                      type="tel"
                      required
                      maxLength={24}
                      value={animalPhone}
                      onChange={(e) => setAnimalPhone(e.target.value)}
                      placeholder="0712 345 678"
                      className="h-11 px-3.5 rounded-xl border border-slate-300 font-mono text-sm"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setAnimalPaymentChoice('LIPA_NAMBA_SMS')}
                      className={`p-2.5 rounded-xl border text-left font-bold cursor-pointer ${
                        animalPaymentChoice === 'LIPA_NAMBA_SMS'
                          ? 'bg-emerald-50 border-emerald-500 text-emerald-950'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      {t('Lipa Namba (Auto SMS)', 'Lipa Namba (Auto SMS)')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAnimalPaymentChoice('COUNTER')}
                      className={`p-2.5 rounded-xl border text-left font-bold cursor-pointer ${
                        animalPaymentChoice === 'COUNTER'
                          ? 'bg-blue-50 border-[#071942] text-[#071942]'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      {t('Lipa Kaunta', 'Counter Cash')}
                    </button>
                  </div>

                  {animalError && (
                    <div
                      role="alert"
                      className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5"
                    >
                      {animalError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={animalSubmitting}
                    className="w-full min-h-[48px] px-5 rounded-xl bg-[#071942] hover:bg-[#0f2b68] disabled:opacity-60 text-amber-400 text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>
                      {animalSubmitting
                        ? t('Inahifadhi Bashiri...', 'Submitting Prediction...')
                        : t(
                            `Bashiri ${pickedAnimal.emoji} ${pickedAnimal.swName} (${formatTzs(animalStake)})`,
                            `Bet ${pickedAnimal.emoji} ${pickedAnimal.swName} (${formatTzs(animalStake)})`
                          )}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>

                {createdAnimalBet && (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-300 p-4 space-y-1.5 text-xs">
                    <div className="flex items-center gap-2 text-emerald-800 font-extrabold uppercase">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{t('TIKETI YA MNYAMA IMETENGENEZWA!', 'ANIMAL TICKET CREATED!')}</span>
                    </div>
                    <div className="text-sm font-bold text-[#071942]">
                      {createdAnimalBet.betCode} &middot; {createdAnimalBet.animalName} &middot;{' '}
                      {formatTzs(createdAnimalBet.amountTzs)}
                    </div>
                    <p className="text-emerald-900">
                      {createdAnimalBet.paymentMethod === 'LIPA_NAMBA_SMS'
                        ? t(
                            `Tuma ${formatTzs(createdAnimalBet.amountTzs)} kwenda Lipa Namba ${lipaNambaNumber} (${lipaNambaName}) kutoka ${createdAnimalBet.customerPhone} ili ithibitishwe kiotomatiki.`,
                            `Send ${formatTzs(createdAnimalBet.amountTzs)} to Lipa Namba ${lipaNambaNumber} (${lipaNambaName}) from ${createdAnimalBet.customerPhone} for auto-confirmation.`
                          )
                        : t(
                            'Onyesha kodi hii kwa muhudumu na ulipe kaunta kuthibitisha bashiri yako.',
                            'Show this code and pay the attendant to confirm your bet.'
                          )}
                    </p>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Right Column: Promo Checker + Tracker + Loyalty + Recent Winners */}
          <div className="lg:col-span-6 space-y-6">
            {/* Promotional Purchase-Linked Spin Token Checker */}
            <div className="bg-white rounded-2xl border border-amber-300 p-5 sm:p-6 shadow-xs space-y-3.5">
              <div>
                <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-amber-700">
                  <Ticket className="w-4 h-4" />
                  <span>{t('PROMO SPIN TOKEN (ZAWADI YA WI-FI / MANUNUZI)', 'PROMO SPIN TOKEN (WI-FI / PURCHASE BONUS)')}</span>
                </div>
                <p className="text-xs text-slate-600 mt-1">
                  {t(
                    'Ukinunua Wi-Fi au bidhaa dukani na kuweka namba yako, unapokea Promo Token ya BURE. Ikague hapa uone thamani yake na uingie kundini bila kulipa tena!',
                    'Bought Wi-Fi or shop items with your phone? Check your FREE Promo Spin Token code here and join a Spin group instantly at no extra charge.'
                  )}
                </p>
              </div>

              <form onSubmit={handleCheckPromoToken} className="flex items-center gap-2">
                <input
                  type="text"
                  value={promoCodeInput}
                  onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
                  placeholder="PRM-123456"
                  className="flex-1 h-10 px-3.5 rounded-xl border border-slate-300 font-mono text-sm uppercase focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
                <button
                  type="submit"
                  disabled={promoCheckBusy}
                  className="h-10 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#071942] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>{promoCheckBusy ? '...' : t('Kagua Token', 'Check Token')}</span>
                </button>
              </form>

              {promoError && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2 text-xs font-semibold text-red-700">
                  {promoError}
                </div>
              )}

              {promoRedeemedSuccess && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-300 p-3.5 text-xs space-y-1">
                  <div className="font-extrabold text-emerald-800 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {t(
                        `UMEINGIA ${promoRedeemedSuccess.groupLabel} BURE KWA PROMO TOKEN!`,
                        `JOINED ${promoRedeemedSuccess.groupLabel} FREE VIA PROMO TOKEN!`
                      )}
                    </span>
                  </div>
                  <div className="text-emerald-900">
                    {t('Kodi:', 'Code:')} <strong className="font-mono">{promoRedeemedSuccess.promoCode}</strong> &middot;{' '}
                    {t('Thamani:', 'Value:')} <strong className="font-mono">{formatTzs(promoRedeemedSuccess.tokenAmountTzs)}</strong>
                  </div>
                </div>
              )}

              {promoCheckedToken && !promoRedeemedSuccess && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-mono font-extrabold text-sm text-[#071942]">
                        {promoCheckedToken.promoCode}
                      </div>
                      <div className="text-slate-600">
                        {promoCheckedToken.customerName} ({promoCheckedToken.customerPhone}) &middot;{' '}
                        {promoCheckedToken.sourceType === 'HOTSPOT_VOUCHER'
                          ? t('Bonus ya Wi-Fi', 'Wi-Fi Bonus')
                          : promoCheckedToken.sourceType === 'POS_SALE'
                          ? t('Bonus ya Duka/POS', 'Shop Bonus')
                          : t('Promosheni', 'Promo')}
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="text-[11px] text-slate-500">{t('Thamani ya Spin', 'Spin Value')}</div>
                      <div className="font-mono text-base font-extrabold text-emerald-700">
                        {formatTzs(promoCheckedToken.tokenAmountTzs)}
                      </div>
                    </div>
                  </div>

                  {promoCheckedToken.status === 'AVAILABLE' ? (
                    <button
                      type="button"
                      disabled={promoRedeemBusy}
                      onClick={() => void handleRedeemPromoToken(promoCheckedToken.promoCode)}
                      className="w-full h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Gift className="w-4 h-4" />
                      <span>
                        {promoRedeemBusy
                          ? t('Inakuingiza Kundini...', 'Joining Group...')
                          : t(
                              `Tumia Bure & Ingia Kundi la ${formatTzs(promoCheckedToken.tokenAmountTzs)}`,
                              `Redeem Free & Join ${formatTzs(promoCheckedToken.tokenAmountTzs)} Group`
                            )}
                      </span>
                    </button>
                  ) : (
                    <div className="font-semibold text-amber-800">
                      {t(
                        `Token hii ilishatumika${promoCheckedToken.redeemedGroupLabel ? ` (${promoCheckedToken.redeemedGroupLabel})` : ''}.`,
                        `This token has already been used${promoCheckedToken.redeemedGroupLabel ? ` (${promoCheckedToken.redeemedGroupLabel})` : ''}.`
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
              <div>
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#071942]">
                  <UserCheck className="w-4 h-4 text-amber-600" />
                  <span>{t('FUATILIA MAOMBI & POINTI ZAKO', 'TRACK TICKETS & LOYALTY POINTS')}</span>
                </div>
                <p className="text-xs text-slate-600 mt-1">
                  {t(
                    `Kila michezo ${loyaltyThreshold} unayocheza unazawadiwa Tiketi 1 ya Bure! Ingiza namba yako hapa.`,
                    `Play ${loyaltyThreshold} games to earn 1 Free Spin Token! Check your status below.`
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

              {myPromoTokens.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold uppercase text-amber-800">
                    {t('Promo Spin Tokens Zako:', 'Your Promo Spin Tokens:')}
                  </div>
                  {myPromoTokens.slice(0, 4).map((pt) => (
                    <div
                      key={pt.id}
                      className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <span className="font-mono font-extrabold text-[#071942]">{pt.promoCode}</span> &middot;{' '}
                        <strong className="font-mono text-emerald-700">{formatTzs(pt.tokenAmountTzs)}</strong>
                      </div>
                      {pt.status === 'AVAILABLE' ? (
                        <button
                          type="button"
                          disabled={promoRedeemBusy}
                          onClick={() => void handleRedeemPromoToken(pt.promoCode)}
                          className="h-7 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-extrabold cursor-pointer"
                        >
                          {t('Tumia Bure', 'Redeem')}
                        </button>
                      ) : (
                        <span className="text-[11px] font-semibold text-slate-500">
                          {pt.redeemedGroupLabel || t('Imetumika', 'Used')}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {myLoyalty && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 grid grid-cols-3 gap-2 text-center text-xs tabular-nums">
                  <div>
                    <div className="text-slate-500">{t('Michezo', 'Plays')}</div>
                    <div className="font-mono text-base font-extrabold text-[#071942]">
                      {myLoyalty.totalPlays}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">{t('Pointi', 'Points')}</div>
                    <div className="font-mono text-base font-extrabold text-amber-700">
                      {myLoyalty.loyaltyPoints}/{myLoyalty.threshold}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">{t('Tiketi Bure', 'Free Tokens')}</div>
                    <div className="font-mono text-base font-extrabold text-emerald-700">
                      {myLoyalty.freeTokensAvailable}
                    </div>
                  </div>
                </div>
              )}

              {myRequests && (
                <div className="space-y-2">
                  {myRequests.length === 0 && (!myAnimalBets || myAnimalBets.length === 0) && myPromoTokens.length === 0 ? (
                    <div className="text-xs text-slate-500 py-2">
                      {t('Hakuna tiketi iliyopatikana kwa namba hiyo.', 'No tickets found for this phone.')}
                    </div>
                  ) : (
                    <>
                      {myRequests.slice(0, 4).map((req) => (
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
                                ? t(`Umeingia ${req.groupLabel || 'Kundi'}`, `In ${req.groupLabel || 'Group'}`)
                                : req.status === 'REJECTED'
                                ? t('Ombi limekataliwa', 'Rejected')
                                : t('Inasubiri malipo (Kaunta au Lipa Namba)', 'Waiting payment')}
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
                              ? t('Ndani', 'Joined')
                              : req.status === 'REJECTED'
                              ? t('Imefutwa', 'Rejected')
                              : t('Inasubiri', 'Pending')}
                          </span>
                        </div>
                      ))}

                      {myAnimalBets?.slice(0, 4).map((b) => (
                        <div
                          key={b.id}
                          className="rounded-xl border border-slate-200 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                        >
                          <div>
                            <div className="font-bold text-[#071942]">
                              <span className="font-mono">{b.betCode}</span> &middot; {b.animalName} (
                              {formatTzs(b.amountTzs)})
                            </div>
                            <div className="text-slate-500">
                              {b.isWinner
                                ? t(`UMESHINDA ${formatTzs(b.payoutTzs)}!`, `WON ${formatTzs(b.payoutTzs)}!`)
                                : b.status === 'CONFIRMED'
                                ? t('Bashiri imethibitishwa', 'Bet confirmed')
                                : b.status === 'REJECTED'
                                ? t('Imekataliwa', 'Rejected')
                                : t('Inasubiri malipo', 'Pending payment')}
                            </div>
                          </div>
                          <span
                            className={`font-bold ${
                              b.isWinner
                                ? 'text-emerald-700'
                                : b.status === 'CONFIRMED'
                                ? 'text-blue-700'
                                : b.status === 'REJECTED'
                                ? 'text-red-600'
                                : 'text-amber-700'
                            }`}
                          >
                            {b.isWinner
                              ? t('Mshindi', 'Winner')
                              : b.status === 'CONFIRMED'
                              ? t('Ndani', 'Confirmed')
                              : b.status === 'REJECTED'
                              ? t('Imefutwa', 'Rejected')
                              : t('Inasubiri', 'Pending')}
                          </span>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Recent Winners Card */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Award className="w-5 h-5 text-amber-600" />
                  <h3 className="font-display text-lg font-extrabold text-[#071942]">
                    {gameMode === 'FIVE_PLAYER'
                      ? t('Washindi wa Spin (Watu 5)', 'Recent 5-Player Winners')
                      : t('Matokeo ya Spin ya Wanyama', 'Recent Animal Spin Results')}
                  </h3>
                </div>
                <Clock className="w-4 h-4 text-slate-400" />
              </div>

              {gameMode === 'FIVE_PLAYER' ? (
                !spinState || spinState.recentWinners.length === 0 ? (
                  <p className="text-xs text-slate-500 py-2">
                    {t('Bado hakuna mchezo uliokamilika. Kuwa mshindi wa kwanza!', 'No completed rounds yet. Be the first winner!')}
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {spinState.recentWinners.slice(0, 6).map((w) => (
                      <div key={w.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="font-bold text-[#071942] truncate">
                            {w.winnerName}{' '}
                            <span className="font-mono text-slate-500">&middot; {w.winnerPhone}</span>
                          </div>
                          <div className="text-slate-500 tabular-nums">
                            {w.groupLabel} ({formatTzs(w.tokenAmountTzs)} &times; 5) &middot;{' '}
                            {t(`Makato ${w.commissionPercent}%:`, `Fee ${w.commissionPercent}%:`)}{' '}
                            {formatTzs(w.commissionTzs)}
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
                )
              ) : !spinState || spinState.recentAnimalRounds.length === 0 ? (
                <p className="text-xs text-slate-500 py-2">
                  {t('Bado hakuna mzunguko wa Wanyama uliokamilika.', 'No completed Animal rounds yet.')}
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {spinState.recentAnimalRounds.slice(0, 6).map((r) => {
                    const anim =
                      r.winningAnimalIndex !== null ? SAFARI_ANIMALS[r.winningAnimalIndex] : null;
                    return (
                      <div key={r.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <div className="font-bold text-[#071942]">
                            {r.roundLabel} &middot; {anim?.emoji} {r.winningAnimalName}
                          </div>
                          <div className="text-slate-500 tabular-nums">
                            {t('Dimbwi:', 'Pool:')} {formatTzs(r.totalPoolTzs)} &middot;{' '}
                            {t('Washindi:', 'Winners:')} {r.bets.filter((b) => b.isWinner).length}
                          </div>
                        </div>
                        <div className="font-mono font-extrabold text-sm text-emerald-700 tabular-nums">
                          {formatTzs(r.distributablePoolTzs)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Public Customer Community Chatting */}
          <div id="community-chat" className="scroll-mt-20 pt-2">
            <PublicCommunityFeed />
          </div>
        </div>
      </main>
      <AvalonAnthemControl variant="corner" />
    </div>
  );
};
