import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Coins,
  ExternalLink,
  Gift,
  Merge,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  Send,
  Settings,
  Share2,
  Smartphone,
  Sparkles,
  Store,
  Ticket,
  Trash2,
  Trophy,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import {
  ALLOWED_SPIN_TOKENS,
  SAFARI_ANIMALS,
  SPIN_GROUP_SIZE,
  getSpinGroupTierCode,
  type AdminSpinStatePayload,
  type AnimalSpinRound,
  type SpinGroup,
  type SpinTokenAmountTzs,
} from '../communityAndSpinTypes';
import { usePublicLiveSocket } from '../hooks/usePublicLiveSocket';
import { useLanguage } from '../i18n';
import type { UserAccount } from '../types';
import { formatTzs } from '../utils/formatters';
import { loadUiSubState, saveUiSubState } from '../utils/storage';
import { AnimalSpinWheelCanvas } from './AnimalSpinWheelCanvas';
import { PublicCommunityFeed } from './PublicCommunityFeed';
import { SpinWheelCanvas } from './SpinWheelCanvas';

interface SpinLotteryAdminViewProps {
  user: UserAccount;
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
  onOpenPublicSpinPage?: () => void;
  onOutboxUpdated?: () => void;
}

type AdminTab = 'SPIN' | 'ANIMALS' | 'PAYMENTS' | 'SETTINGS' | 'COMMUNITY';

export const SpinLotteryAdminView: React.FC<SpinLotteryAdminViewProps> = ({
  user,
  authFetch,
  onOpenPublicSpinPage,
  onOutboxUpdated,
}) => {
  const { t } = useLanguage();
  const isReadOnly = user.role === 'AUDITOR';
  const canEditSettings =
    user.role === 'OWNER' ||
    user.role === 'MANAGER' ||
    user.role === 'BUSINESS_MANAGER';

  const spinUiKey = `spin_admin_ui:${user.id}`;
  const [tab, setTab] = useState<AdminTab>(() => {
    const saved = loadUiSubState<{ tab?: AdminTab }>(spinUiKey, {});
    return saved.tab === 'ANIMALS' ||
      saved.tab === 'PAYMENTS' ||
      saved.tab === 'SETTINGS' ||
      saved.tab === 'COMMUNITY'
      ? saved.tab
      : 'SPIN';
  });
  useEffect(() => {
    saveUiSubState(spinUiKey, { tab });
  }, [spinUiKey, tab]);
  const [adminState, setAdminState] = useState<AdminSpinStatePayload | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [selectedAnimalRoundId, setSelectedAnimalRoundId] = useState<string>('');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [sendWinnerSms, setSendWinnerSms] = useState(true);

  // 5-player Walk-in direct add
  const [walkInName, setWalkInName] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');
  const [walkInToken, setWalkInToken] = useState<SpinTokenAmountTzs>(1000);
  const [walkInGroupChoice, setWalkInGroupChoice] = useState<string>('AUTO');
  const [appGroupChoices, setAppGroupChoices] = useState<Record<string, string>>({});
  const [groupFilterCode, setGroupFilterCode] = useState<string>('ALL');
  const [newGroupTier, setNewGroupTier] = useState<SpinTokenAmountTzs>(500);
  const [confirmDeleteGroupId, setConfirmDeleteGroupId] = useState<string | null>(null);
  const [confirmClearCompleted, setConfirmClearCompleted] = useState(false);
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [confirmBulkDeleteGroups, setConfirmBulkDeleteGroups] = useState(false);

  // 20-animal Walk-in direct add
  const [walkInAnimalName, setWalkInAnimalName] = useState('');
  const [walkInAnimalPhone, setWalkInAnimalPhone] = useState('');
  const [walkInAnimalIdx, setWalkInAnimalIdx] = useState<number>(0);
  const [walkInAnimalAmt, setWalkInAnimalAmt] = useState<SpinTokenAmountTzs>(1000);

  // Settings form
  const [cfgCommission, setCfgCommission] = useState(15);
  const [cfgAnimalCommission, setCfgAnimalCommission] = useState(20);
  const [cfgCooldown, setCfgCooldown] = useState(1);
  const [cfgLoyaltyThreshold, setCfgLoyaltyThreshold] = useState(5);
  const [cfgLipaNamba, setCfgLipaNamba] = useState('0613601119');
  const [cfgLipaName, setCfgLipaName] = useState('AVALON TECH TANZANIA');
  const [cfgAutoApproveSms, setCfgAutoApproveSms] = useState(true);
  const [cfgFbAutoPost, setCfgFbAutoPost] = useState(false);
  const [cfgFbPageId, setCfgFbPageId] = useState('');
  const [cfgFbPageToken, setCfgFbPageToken] = useState('');
  const [cfgPromoAutoIssue, setCfgPromoAutoIssue] = useState(true);
  const [cfgPromoMinPurchase, setCfgPromoMinPurchase] = useState(200);
  const [cfgPromoDefaultTier, setCfgPromoDefaultTier] = useState<SpinTokenAmountTzs>(500);
  const [cfgFbBizPromoEnabled, setCfgFbBizPromoEnabled] = useState(true);
  const [cfgFbBizPromoIntervalDays, setCfgFbBizPromoIntervalDays] = useState(1);
  const [cfgFbBizPromoMediaMode, setCfgFbBizPromoMediaMode] = useState<
    'ANIMATION' | 'IMAGE' | 'TEXT'
  >('ANIMATION');
  const [cfgFbBizPromoPhone, setCfgFbBizPromoPhone] = useState('');
  const [cfgFbBizPromoLocation, setCfgFbBizPromoLocation] = useState('');
  const [bizPromoTheme, setBizPromoTheme] = useState<
    'AUTO' | 'HOW_IT_WORKS' | 'PRODUCTS' | 'GAMES' | 'MONEY' | 'HOTSPOT'
  >('AUTO');
  const [bizPromoPreviewText, setBizPromoPreviewText] = useState('');
  const [bizPromoPreviewImageUrl, setBizPromoPreviewImageUrl] = useState('');
  const [bizPromoPreviewVideoUrl, setBizPromoPreviewVideoUrl] = useState('');
  const [bizPromoPreviewLoading, setBizPromoPreviewLoading] = useState(false);
  const [manualPromoName, setManualPromoName] = useState('');
  const [manualPromoPhone, setManualPromoPhone] = useState('');
  const [manualPromoTier, setManualPromoTier] = useState<SpinTokenAmountTzs>(500);
  const [manualPromoSendSms, setManualPromoSendSms] = useState(true);
  const [fbPromoMessage, setFbPromoMessage] = useState('');
  const [fbVerifyResult, setFbVerifyResult] = useState<{
    ok: boolean;
    pageId?: string;
    pageName?: string;
    category?: string;
    followersCount?: number;
    errorMessage?: string;
  } | null>(null);
  const [simSmsText, setSimSmsText] = useState(
    'Confirmed. You have received Tsh 1,000.00 from 255712345678 on 19/12/26. Transaction ID: MPESA998877.'
  );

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

  // Sync settings form once settings load
  useEffect(() => {
    if (!adminState?.settings) return;
    const s = adminState.settings;
    setCfgCommission(s.commissionPercent);
    setCfgAnimalCommission(s.animalCommissionPercent);
    setCfgCooldown(s.cooldownRounds);
    setCfgLoyaltyThreshold(s.loyaltyThresholdPlays);
    setCfgLipaNamba(s.lipaNambaNumber);
    setCfgLipaName(s.lipaNambaName);
    setCfgAutoApproveSms(s.autoApproveSmsPayments);
    setCfgFbAutoPost(s.facebookAutoPostEnabled);
    setCfgFbPageId(s.facebookPageId);
    setCfgPromoAutoIssue(s.promoAutoIssueEnabled);
    setCfgPromoMinPurchase(s.promoMinPurchaseTzs);
    setCfgPromoDefaultTier(s.promoDefaultTokenTzs);
    setCfgFbBizPromoEnabled(s.facebookBusinessPromoEnabled ?? true);
    setCfgFbBizPromoIntervalDays(s.facebookBusinessPromoIntervalDays ?? 1);
    setCfgFbBizPromoMediaMode(s.facebookBusinessPromoMediaMode ?? 'ANIMATION');
    setCfgFbBizPromoPhone(s.facebookBusinessPromoPhone || '');
    setCfgFbBizPromoLocation(s.facebookBusinessPromoLocation || '');
  }, [adminState?.settings]);

  const hasSpinningAny = useMemo(
    () =>
      Boolean(
        adminState?.allGroups.some((g) => g.status === 'SPINNING') ||
          adminState?.recentAnimalRoundsAdmin.some((r) => r.status === 'SPINNING')
      ),
    [adminState]
  );

  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadState();
    }, hasSpinningAny ? 3000 : 12000);
    return () => window.clearInterval(timer);
  }, [hasSpinningAny, loadState]);

  useEffect(() => {
    if (!hasSpinningAny) return;
    const tmr = window.setInterval(() => setNowMs(Date.now()), 400);
    return () => window.clearInterval(tmr);
  }, [hasSpinningAny]);

  usePublicLiveSocket((ev) => {
    if (ev.type.startsWith('spin:') || ev.type.startsWith('animal:')) {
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

  const stageAnimalRound: AnimalSpinRound | null = useMemo(() => {
    const rounds = adminState?.recentAnimalRoundsAdmin || [];
    if (rounds.length === 0) return adminState?.activeAnimalRound || null;
    if (selectedAnimalRoundId) {
      const found = rounds.find((r) => r.id === selectedAnimalRoundId);
      if (found) return found;
    }
    return (
      rounds.find((r) => r.status === 'SPINNING') ||
      rounds.find((r) => r.status === 'OPEN') ||
      rounds[0]
    );
  }, [adminState, selectedAnimalRoundId]);

  const isStageSpinRunning = useMemo(() => {
    if (!stageGroup || stageGroup.status !== 'SPINNING' || !stageGroup.spinEndsAt) return false;
    return nowMs + serverOffsetMs < Date.parse(stageGroup.spinEndsAt);
  }, [stageGroup, nowMs, serverOffsetMs]);

  const canRevealWinner = useMemo(() => {
    if (!stageGroup || !stageGroup.winnerName) return false;
    return (
      stageGroup.status === 'COMPLETED' ||
      (stageGroup.status === 'SPINNING' && !isStageSpinRunning)
    );
  }, [stageGroup, isStageSpinRunning]);

  const isAnimalSpinRunning = useMemo(() => {
    if (!stageAnimalRound || stageAnimalRound.status !== 'SPINNING' || !stageAnimalRound.spinEndsAt) {
      return false;
    }
    return nowMs + serverOffsetMs < Date.parse(stageAnimalRound.spinEndsAt);
  }, [stageAnimalRound, nowMs, serverOffsetMs]);

  const canRevealAnimalWinner = useMemo(() => {
    if (!stageAnimalRound || stageAnimalRound.winningAnimalIndex === null) return false;
    return (
      stageAnimalRound.status === 'COMPLETED' ||
      (stageAnimalRound.status === 'SPINNING' && !isAnimalSpinRunning)
    );
  }, [stageAnimalRound, isAnimalSpinRunning]);

  const pendingApps = useMemo(
    () => (adminState?.applications || []).filter((a) => a.status === 'PENDING'),
    [adminState]
  );

  // -------------------------------------------------------------------------
  // Handlers: 5-Player Spin
  // -------------------------------------------------------------------------

  const handleCreateEmptyGroup = async (tierAmount: SpinTokenAmountTzs) => {
    if (isReadOnly) return;
    setBusyId('create-group');
    setFeedback(null);
    try {
      const res = await authFetch('/api/spin/groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tokenAmountTzs: tierAmount }),
      });
      const data = (await res.json()) as { group?: SpinGroup; error?: string };
      if (!res.ok || !data.group) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kufungua kundi jipya.' });
        return;
      }
      setSelectedGroupId(data.group.id);
      setGroupFilterCode('ALL');
      setFeedback({
        kind: 'ok',
        text: `${data.group.groupLabel} (${formatTzs(data.group.tokenAmountTzs)}) limefunguliwa likiwa wazi (0/5).`,
      });
      await loadState();
    } finally {
      setBusyId(null);
    }
  };

  const handleMergeOpenGroups = async (tokenAmountTzs?: SpinTokenAmountTzs | null) => {
    if (isReadOnly) return;
    setBusyId('merge-groups');
    setFeedback(null);
    try {
      const res = await authFetch('/api/spin/groups/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(tokenAmountTzs ? { tokenAmountTzs } : {}),
      });
      const data = (await res.json()) as {
        movedCount?: number;
        deletedEmptyGroups?: number;
        readyGroupsCount?: number;
        mergedTiers?: string[];
        updatedGroups?: SpinGroup[];
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kuunganisha makundi.' });
        return;
      }
      if (!data.mergedTiers || data.mergedTiers.length === 0) {
        setFeedback({
          kind: 'ok',
          text:
            data.message ||
            t(
              'Hakuna makundi mawili au zaidi yaliyo wazi yanayofanana.',
              'No duplicate open groups of the same tier to merge.'
            ),
        });
      } else {
        const nextFocus =
          data.updatedGroups?.find((g) => g.status === 'READY') ||
          data.updatedGroups?.[0];
        if (nextFocus) {
          setSelectedGroupId(nextFocus.id);
        }
        setFeedback({
          kind: 'ok',
          text: t(
            `Makundi (${data.mergedTiers.join(', ')}) yameunganishwa! Wachezaji ${data.movedCount ?? 0} wamesogezwa, makundi ${data.deletedEmptyGroups ?? 0} tupu yameondolewa${(data.readyGroupsCount ?? 0) > 0 ? `, na ${data.readyGroupsCount} limejaa 5/5 TAYARI!` : '.'}`,
            `Merged (${data.mergedTiers.join(', ')}): moved ${data.movedCount ?? 0} player(s), removed ${data.deletedEmptyGroups ?? 0} empty group(s).`
          ),
        });
      }
      await loadState();
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteGroup = async (groupId: string) => {
    if (isReadOnly) return;
    setBusyId(`del-${groupId}`);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/spin/groups/${encodeURIComponent(groupId)}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as { deletedGroupLabel?: string; error?: string };
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kufuta kundi.' });
        return;
      }
      setConfirmDeleteGroupId(null);
      setSelectedGroupIds((prev) => prev.filter((id) => id !== groupId));
      if (selectedGroupId === groupId) {
        setSelectedGroupId('');
      }
      setFeedback({
        kind: 'ok',
        text: `${data.deletedGroupLabel || 'Kundi'} limefutwa.`,
      });
      await loadState();
    } finally {
      setBusyId(null);
    }
  };

  const handleBulkDeleteGroups = async (idsToDelete: string[]) => {
    if (isReadOnly || idsToDelete.length === 0) return;
    setBusyId('bulk-del-groups');
    setFeedback(null);
    try {
      const res = await authFetch('/api/spin/groups/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: idsToDelete }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        deletedCount?: number;
        deletedIds?: string[];
        error?: string;
      };
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kufuta makundi yaliyochaguliwa.' });
        return;
      }
      const deletedSet = new Set(data.deletedIds || idsToDelete);
      setSelectedGroupIds((prev) => prev.filter((id) => !deletedSet.has(id)));
      setConfirmBulkDeleteGroups(false);
      if (selectedGroupId && deletedSet.has(selectedGroupId)) {
        setSelectedGroupId('');
      }
      setFeedback({
        kind: 'ok',
        text: t(
          `Makundi ${data.deletedCount ?? deletedSet.size} yaliyochaguliwa yamefutwa.`,
          `Deleted ${data.deletedCount ?? deletedSet.size} selected group(s).`
        ),
      });
      await loadState();
    } finally {
      setBusyId(null);
    }
  };

  const handleClearCompletedGroups = async () => {
    if (!canEditSettings) return;
    setBusyId('clear-completed');
    setFeedback(null);
    try {
      const res = await authFetch('/api/spin/groups/clear-completed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ onlyPaid: true }),
      });
      const data = (await res.json()) as { deletedGroups?: number; error?: string };
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kufuta makundi yaliyomaliza.' });
        return;
      }
      setConfirmClearCompleted(false);
      setFeedback({
        kind: 'ok',
        text:
          (data.deletedGroups ?? 0) > 0
            ? t(
                `Makundi ${data.deletedGroups} yaliyokamilika na kulipwa yamefutwa.`,
                `Cleared ${data.deletedGroups} paid completed group(s).`
              )
            : t(
                'Hakuna kundi lililokamilika na kulipwa la kufuta.',
                'No paid completed groups to clear.'
              ),
      });
      await loadState();
    } finally {
      setBusyId(null);
    }
  };

  const handleAddApplication = async (appId: string) => {
    if (isReadOnly) return;
    setBusyId(appId);
    setFeedback(null);
    try {
      const choice = appGroupChoices[appId] || 'AUTO';
      const payload: { targetGroupId?: string; createNewGroup?: boolean } =
        choice === 'NEW'
          ? { createNewGroup: true }
          : choice !== 'AUTO'
          ? { targetGroupId: choice }
          : {};
      const res = await authFetch(`/api/spin/applications/${encodeURIComponent(appId)}/add`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { group?: SpinGroup; error?: string };
      if (!res.ok || !data.group) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kumuongeza mchezaji.' });
        return;
      }
      setAppGroupChoices((prev) => {
        const next = { ...prev };
        delete next[appId];
        return next;
      });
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
      const payload: {
        customerName: string;
        customerPhone: string;
        tokenAmountTzs: SpinTokenAmountTzs;
        targetGroupId?: string;
        createNewGroup?: boolean;
      } = {
        customerName: walkInName.trim(),
        customerPhone: walkInPhone.trim(),
        tokenAmountTzs: walkInToken,
      };
      if (walkInGroupChoice === 'NEW') {
        payload.createNewGroup = true;
      } else if (walkInGroupChoice !== 'AUTO') {
        payload.targetGroupId = walkInGroupChoice;
      }
      const res = await authFetch('/api/spin/applications/direct-add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { group?: SpinGroup; error?: string };
      if (!res.ok || !data.group) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kumuongeza mchezaji.' });
        return;
      }
      setWalkInName('');
      setWalkInPhone('');
      setWalkInGroupChoice('AUTO');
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

  // -------------------------------------------------------------------------
  // Handlers: 20-Animal Spin
  // -------------------------------------------------------------------------

  const handleConfirmAnimalBet = async (betId: string) => {
    if (isReadOnly) return;
    setBusyId(`anbet-${betId}`);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/animal-spin/bets/${encodeURIComponent(betId)}/confirm`, {
        method: 'POST',
      });
      const data = (await res.json()) as { round?: AnimalSpinRound; error?: string };
      if (!res.ok || !data.round) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kuthibitisha tiketi ya mnyama.' });
        return;
      }
      setSelectedAnimalRoundId(data.round.id);
      setFeedback({ kind: 'ok', text: `Bashiri imethibitishwa kwenye ${data.round.roundLabel}.` });
      await loadState();
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectAnimalBet = async (betId: string) => {
    if (isReadOnly) return;
    setBusyId(`anbet-${betId}`);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/animal-spin/bets/${encodeURIComponent(betId)}/reject`, {
        method: 'POST',
      });
      if (res.ok) {
        setFeedback({ kind: 'ok', text: 'Bashiri imekataliwa.' });
        await loadState();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDirectAnimalWalkIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly) return;
    setBusyId('walk-in-animal');
    setFeedback(null);
    try {
      const res = await authFetch('/api/animal-spin/bets/direct-add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: walkInAnimalName.trim(),
          customerPhone: walkInAnimalPhone.trim(),
          animalIndex: walkInAnimalIdx,
          amountTzs: walkInAnimalAmt,
        }),
      });
      const data = (await res.json()) as { round?: AnimalSpinRound; error?: string };
      if (!res.ok || !data.round) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kuongeza bashiri ya mnyama.' });
        return;
      }
      setWalkInAnimalName('');
      setWalkInAnimalPhone('');
      setSelectedAnimalRoundId(data.round.id);
      setFeedback({ kind: 'ok', text: `Bashiri imethibitishwa kwenye ${data.round.roundLabel}.` });
      await loadState();
    } finally {
      setBusyId(null);
    }
  };

  const handlePlayAnimalRound = async (roundId: string) => {
    if (isReadOnly) return;
    setBusyId(`anplay-${roundId}`);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/animal-spin/rounds/${encodeURIComponent(roundId)}/play`, {
        method: 'POST',
      });
      const data = (await res.json()) as { round?: AnimalSpinRound; error?: string };
      if (!res.ok || !data.round) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kuanza Spin ya Wanyama.' });
        return;
      }
      setSelectedAnimalRoundId(data.round.id);
      setFeedback({ kind: 'ok', text: `${data.round.roundLabel} imeanza kuzunguka kwa sekunde 40!` });
      await loadState();
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAnimalRoundPaid = async (roundId: string) => {
    if (isReadOnly) return;
    setBusyId(`anpay-${roundId}`);
    setFeedback(null);
    try {
      const res = await authFetch(
        `/api/animal-spin/rounds/${encodeURIComponent(roundId)}/mark-paid`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sendSms: sendWinnerSms }),
        }
      );
      const data = (await res.json()) as { round?: AnimalSpinRound; error?: string };
      if (!res.ok || !data.round) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kuthibitisha malipo.' });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: `Malipo ya washindi wa ${data.round.roundLabel} yamekamilishwa.`,
      });
      if (sendWinnerSms) onOutboxUpdated?.();
      await loadState();
    } finally {
      setBusyId(null);
    }
  };

  // -------------------------------------------------------------------------
  // Handlers: Settings, Facebook, SMS Simulator
  // -------------------------------------------------------------------------

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditSettings) return;
    setBusyId('save-settings');
    setFeedback(null);
    try {
      const res = await authFetch('/api/spin/admin/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          commissionPercent: cfgCommission,
          animalCommissionPercent: cfgAnimalCommission,
          cooldownRounds: cfgCooldown,
          loyaltyThresholdPlays: cfgLoyaltyThreshold,
          lipaNambaNumber: cfgLipaNamba,
          lipaNambaName: cfgLipaName,
          autoApproveSmsPayments: cfgAutoApproveSms,
          facebookAutoPostEnabled: cfgFbAutoPost,
          facebookPageId: cfgFbPageId,
          promoAutoIssueEnabled: cfgPromoAutoIssue,
          promoMinPurchaseTzs: cfgPromoMinPurchase,
          promoDefaultTokenTzs: cfgPromoDefaultTier,
          facebookBusinessPromoEnabled: cfgFbBizPromoEnabled,
          facebookBusinessPromoIntervalDays: cfgFbBizPromoIntervalDays,
          facebookBusinessPromoMediaMode: cfgFbBizPromoMediaMode,
          facebookBusinessPromoPhone: cfgFbBizPromoPhone.trim() || undefined,
          facebookBusinessPromoLocation: cfgFbBizPromoLocation.trim() || undefined,
          ...(cfgFbPageToken.trim() ? { facebookPageToken: cfgFbPageToken.trim() } : {}),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kuhifadhi mipangilio.' });
        return;
      }
      setCfgFbPageToken('');
      setFeedback({ kind: 'ok', text: 'Mipangilio imehifadhiwa kikamilifu.' });
      await loadState();
    } finally {
      setBusyId(null);
    }
  };

  const handleIssueManualPromoToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly) return;
    setBusyId('issue-promo');
    setFeedback(null);
    try {
      const res = await authFetch('/api/spin/admin/promo-tokens/issue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: manualPromoName.trim(),
          customerPhone: manualPromoPhone.trim(),
          tokenAmountTzs: manualPromoTier,
          sendSms: manualPromoSendSms,
        }),
      });
      const data = (await res.json()) as {
        promoToken?: { promoCode: string; tokenAmountTzs: number };
        error?: string;
      };
      if (!res.ok || !data.promoToken) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kutoa Promo Token.' });
        return;
      }
      setManualPromoName('');
      setManualPromoPhone('');
      setFeedback({
        kind: 'ok',
        text: `Promo Spin Token ${data.promoToken.promoCode} (${formatTzs(data.promoToken.tokenAmountTzs)}) imetolewa${manualPromoSendSms ? ' na SMS imewekwa kwenye Outbox.' : '.'}`,
      });
      if (manualPromoSendSms) onOutboxUpdated?.();
      await loadState();
    } finally {
      setBusyId(null);
    }
  };

  const handleFacebookVerify = async () => {
    if (!canEditSettings) return;
    setBusyId('fb-verify');
    setFeedback(null);
    setFbVerifyResult(null);
    try {
      const res = await authFetch('/api/spin/admin/facebook/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pageId: cfgFbPageId.trim() || undefined,
          pageToken: cfgFbPageToken.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        pageId?: string;
        pageName?: string;
        category?: string;
        followersCount?: number;
        errorMessage?: string;
        error?: string;
      };
      const verified = {
        ok: Boolean(res.ok && data.ok),
        pageId: data.pageId,
        pageName: data.pageName,
        category: data.category,
        followersCount: data.followersCount,
        errorMessage: data.errorMessage || data.error,
      };
      setFbVerifyResult(verified);
      setFeedback({
        kind: verified.ok ? 'ok' : 'err',
        text: verified.ok
          ? `Imeunganishwa na Page: ${verified.pageName} (ID: ${verified.pageId})!`
          : verified.errorMessage || 'Imeshindwa kuthibitisha Facebook Page.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleFacebookTestPost = async () => {
    if (!canEditSettings) return;
    setBusyId('fb-post');
    setFeedback(null);
    try {
      const res = await authFetch('/api/spin/admin/facebook/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: fbPromoMessage.trim() }),
      });
      const data = (await res.json()) as {
        log?: { status: string; errorMessage?: string | null };
        error?: string;
      };
      if (!res.ok || !data.log) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kutuma tangazo la Facebook.' });
        return;
      }
      setFeedback({
        kind: data.log.status === 'POSTED' ? 'ok' : 'err',
        text:
          data.log.status === 'POSTED'
            ? 'Tangazo limetumwa kwenye Facebook Page!'
            : data.log.errorMessage || `Hali: ${data.log.status}`,
      });
      if (data.log.status === 'POSTED') setFbPromoMessage('');
      await loadState();
    } finally {
      setBusyId(null);
    }
  };

  const handleFacebookBusinessPost = async (customText?: string) => {
    if (!canEditSettings) return;
    setBusyId('fb-biz-post');
    setFeedback(null);
    try {
      const res = await authFetch('/api/spin/admin/facebook/business-post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          theme: bizPromoTheme,
          mediaMode: cfgFbBizPromoMediaMode,
          message: (customText ?? fbPromoMessage).trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        log?: { status: string; errorMessage?: string | null };
        error?: string;
        themeLabel?: string;
      };
      if (!res.ok || !data.log) {
        setFeedback({
          kind: 'err',
          text: data.error || 'Imeshindwa kutuma tangazo la biashara la Facebook.',
        });
        return;
      }
      setFeedback({
        kind: data.log.status === 'POSTED' ? 'ok' : 'err',
        text:
          data.log.status === 'POSTED'
            ? `Tangazo la biashara (${data.themeLabel || 'Biashara'}) limetumwa Facebook!`
            : data.log.errorMessage || `Hali: ${data.log.status}`,
      });
      if (data.log.status === 'POSTED') {
        setFbPromoMessage('');
        setBizPromoPreviewText('');
        setBizPromoPreviewImageUrl('');
        setBizPromoPreviewVideoUrl('');
      }
      await loadState();
    } finally {
      setBusyId(null);
    }
  };

  const handleLoadBizPromoPreview = async (theme = bizPromoTheme) => {
    setBizPromoPreviewLoading(true);
    try {
      const res = await authFetch(
        `/api/spin/admin/facebook/promo-preview?theme=${encodeURIComponent(theme)}`
      );
      if (res.ok) {
        const data = (await res.json()) as {
          message?: string;
          imageUrl?: string;
          videoUrl?: string;
        };
        setBizPromoPreviewText(data.message || '');
        setBizPromoPreviewImageUrl(data.imageUrl || '');
        setBizPromoPreviewVideoUrl(data.videoUrl || '');
      }
    } catch {
      // ignore
    } finally {
      setBizPromoPreviewLoading(false);
    }
  };

  const handleSimulateSms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditSettings) return;
    setBusyId('sim-sms');
    setFeedback(null);
    try {
      const res = await authFetch('/api/spin/admin/payments/simulate-sms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: simSmsText }),
      });
      const data = (await res.json()) as {
        event?: { status: string; txRef: string };
        matchedSpinGroup?: SpinGroup;
        matchedAnimalRound?: AnimalSpinRound;
        error?: string;
      };
      if (!res.ok || !data.event) {
        setFeedback({ kind: 'err', text: data.error || 'Imeshindwa kuchakata SMS.' });
        return;
      }
      setFeedback({
        kind: data.event.status === 'MATCHED' ? 'ok' : 'err',
        text:
          data.event.status === 'MATCHED'
            ? data.matchedSpinGroup
              ? `SMS imeoanishwa! Mteja ameingia ${data.matchedSpinGroup.groupLabel}.`
              : `SMS imeoanishwa! Tiketi imethibitishwa kwenye ${data.matchedAnimalRound?.roundLabel}.`
            : `SMS imenakiliwa kama ${data.event.status} (hakukuwa na ombi linalolingana kwa namba na kiasi hicho).`,
      });
      await loadState();
    } finally {
      setBusyId(null);
    }
  };

  const activeCommissionPct = adminState?.commissionPercent ?? 15;
  const activeWinnerPct = 100 - activeCommissionPct;

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-royal-950">
            {t('Bahati Nasibu (Spin), Wanyama 20 & Lipa Namba', 'Spin Lottery, Animals & Auto-Pay')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            {t(
              `Makato ya sasa: ${activeCommissionPct}% (Watu 5) · ${adminState?.animalCommissionPercent ?? 20}% (Wanyama 20) · Lipa Namba: ${adminState?.lipaNambaNumber ?? '0613601119'}.`,
              `Current fees: ${activeCommissionPct}% (5-Player) · ${adminState?.animalCommissionPercent ?? 20}% (Animals) · Lipa Namba: ${adminState?.lipaNambaNumber ?? '0613601119'}.`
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
              <span>{t('Ukurasa wa Wateja (/spin)', 'Public Spin Page')}</span>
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
          <div className="text-xs font-semibold text-slate-500">
            {t('Maombi Yanasubiri', 'Pending Requests')}
          </div>
          <div className="font-mono text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
            {(adminState?.stats.pendingRequests ?? 0) + (adminState?.stats.pendingAnimalBetsCount ?? 0)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs font-semibold text-slate-500">
            {t('Makundi Tayari (5/5)', 'Ready Groups (5/5)')}
          </div>
          <div className="font-mono text-2xl font-extrabold text-royal-950 mt-1 tabular-nums">
            {adminState?.stats.readyToSpinGroups ?? 0}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs font-semibold text-slate-500">
            {t('Kamisheni Yote (5-Spin + Wanyama)', 'Total Commission')}
          </div>
          <div className="font-mono text-xl sm:text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
            {formatTzs(
              (adminState?.stats.totalCommissionTzs ?? 0) +
                (adminState?.stats.animalCommissionTzs ?? 0)
            )}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs font-semibold text-slate-500">
            {t(`Malipo ya Washindi (${activeWinnerPct}%)`, 'Winner Payouts')}
          </div>
          <div className="font-mono text-xl sm:text-2xl font-extrabold text-royal-950 mt-1 tabular-nums">
            {formatTzs(adminState?.stats.totalPayoutTzs ?? 0)}
          </div>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {(
          [
            { id: 'SPIN', label: t('Spin Watu 5', '5-Player Spin'), icon: Sparkles },
            { id: 'ANIMALS', label: t('Spin Wanyama 20', '20-Animal Spin'), icon: Trophy },
            { id: 'PAYMENTS', label: t('Lipa Namba & SMS Auto', 'Lipa Namba Auto'), icon: Smartphone },
            { id: 'SETTINGS', label: t('Mipangilio & Facebook', 'Settings & Facebook'), icon: Settings },
            { id: 'COMMUNITY', label: t('Ukumbi wa Wateja', 'Customer Chat'), icon: MessageSquare },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? 'bg-royal-950 text-amber-400'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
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

      {/* TAB 1: 5-PLAYER SPIN */}
      {tab === 'SPIN' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <div className="xl:col-span-5 space-y-5">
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
                <div className="space-y-2.5">
                  <div className="grid grid-cols-3 gap-1.5">
                    {ALLOWED_SPIN_TOKENS.map((tier) => {
                      const tierCode = getSpinGroupTierCode(tier);
                      return (
                        <button
                          key={tier}
                          type="button"
                          onClick={() => {
                            setWalkInToken(tier);
                            setWalkInGroupChoice('AUTO');
                          }}
                          className={`px-2 py-2 rounded-xl text-xs font-bold cursor-pointer tabular-nums border transition-colors ${
                            walkInToken === tier
                              ? 'bg-royal-950 text-amber-400 border-royal-950'
                              : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          <span className="font-extrabold">{tierCode}</span>
                          <span className="opacity-70"> · </span>
                          <span className="font-mono">{tier.toLocaleString()}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <select
                      aria-label={t('Chagua Kundi', 'Select Group')}
                      value={walkInGroupChoice}
                      onChange={(e) => setWalkInGroupChoice(e.target.value)}
                      className="flex-1 h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-royal-950"
                    >
                      <option value="AUTO">
                        {t(
                          `Auto (${getSpinGroupTierCode(walkInToken)} · Kundi ambalo halijajaa)`,
                          `Auto (${getSpinGroupTierCode(walkInToken)} · Next open group)`
                        )}
                      </option>
                      {(adminState?.allGroups || [])
                        .filter(
                          (g) =>
                            g.status === 'OPEN' &&
                            g.tokenAmountTzs === walkInToken &&
                            g.entries.length < SPIN_GROUP_SIZE
                        )
                        .map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.groupLabel} · {formatTzs(g.tokenAmountTzs)} ({g.entries.length}/5)
                          </option>
                        ))}
                      <option value="NEW">
                        {t(
                          `+ Fungua Kundi Jipya la ${getSpinGroupTierCode(walkInToken)}`,
                          `+ Open New ${getSpinGroupTierCode(walkInToken)} Group`
                        )}
                      </option>
                    </select>
                    <button
                      type="submit"
                      disabled={busyId === 'walk-in'}
                      className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <Plus className="w-4 h-4" />
                      <span>{t('Add Kwenye Kundi', 'Add to Group')}</span>
                    </button>
                  </div>
                </div>
              </form>
            )}

            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Coins className="w-4 h-4 text-amber-600" />
                <h2 className="font-display text-base font-extrabold text-royal-950">
                  {t('Maombi ya Spin Token', 'Pending Spin Requests')} ({pendingApps.length})
                </h2>
              </div>

              {pendingApps.length === 0 ? (
                <div className="text-xs text-slate-500 py-4 text-center">
                  {t('Hakuna maombi mapya yaliyosubiri.', 'No pending token requests.')}
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                  {pendingApps.map((app) => {
                    const appTierCode = getSpinGroupTierCode(app.tokenAmountTzs);
                    const matchingOpenGroups = (adminState?.allGroups || []).filter(
                      (g) =>
                        g.status === 'OPEN' &&
                        g.tokenAmountTzs === app.tokenAmountTzs &&
                        g.entries.length < SPIN_GROUP_SIZE
                    );
                    const otherOpenGroups =
                      app.paymentMethod === 'COUNTER' && !app.paymentRef
                        ? (adminState?.allGroups || []).filter(
                            (g) =>
                              g.status === 'OPEN' &&
                              g.tokenAmountTzs !== app.tokenAmountTzs &&
                              g.entries.length < SPIN_GROUP_SIZE
                          )
                        : [];
                    const selectedChoice = appGroupChoices[app.id] || 'AUTO';
                    return (
                      <div
                        key={app.id}
                        className="rounded-xl border border-slate-200 p-3 space-y-2 bg-slate-50/70"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-bold text-sm text-royal-950">
                                {app.customerName}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-royal-950 text-amber-400 font-mono text-[10px] font-extrabold">
                                {appTierCode}
                              </span>
                            </div>
                            <div className="font-mono text-xs text-slate-600">
                              {app.customerPhone} &middot; {app.requestCode}
                            </div>
                            <div className="text-[11px] font-semibold text-blue-800 mt-0.5">
                              {app.paymentMethod === 'LIPA_NAMBA_SMS'
                                ? t('Njia: Lipa Namba (Inasubiri SMS)', 'Method: Lipa Namba Auto')
                                : t('Njia: Pesa ya Kaunta', 'Method: Counter Cash')}
                            </div>
                          </div>
                          <div className="font-mono text-sm font-extrabold text-amber-700 tabular-nums">
                            {formatTzs(app.tokenAmountTzs)}
                          </div>
                        </div>

                        {!isReadOnly && (
                          <div className="space-y-2 pt-1">
                            <select
                              aria-label={t('Chagua Kundi la Kumweka', 'Choose Target Group')}
                              value={selectedChoice}
                              onChange={(e) =>
                                setAppGroupChoices((prev) => ({
                                  ...prev,
                                  [app.id]: e.target.value,
                                }))
                              }
                              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-royal-950"
                            >
                              <option value="AUTO">
                                {t(
                                  `Auto (${appTierCode} · ${formatTzs(app.tokenAmountTzs)})`,
                                  `Auto (${appTierCode} · ${formatTzs(app.tokenAmountTzs)})`
                                )}
                              </option>
                              {matchingOpenGroups.map((g) => (
                                <option key={g.id} value={g.id}>
                                  {g.groupLabel} · {formatTzs(g.tokenAmountTzs)} ({g.entries.length}/5)
                                </option>
                              ))}
                              <option value="NEW">
                                {t(
                                  `+ Fungua Kundi Jipya la ${appTierCode}`,
                                  `+ Open New ${appTierCode} Group`
                                )}
                              </option>
                              {otherOpenGroups.length > 0 && (
                                <optgroup label={t('Badili Kundi/Bei (Kaunta)', 'Switch Group/Tier (Cash)')}>
                                  {otherOpenGroups.map((g) => (
                                    <option key={g.id} value={g.id}>
                                      {g.groupLabel} · {formatTzs(g.tokenAmountTzs)} ({g.entries.length}/5)
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                            </select>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={busyId === app.id}
                                onClick={() => void handleAddApplication(app.id)}
                                className="flex-1 h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>{t('Add (Thibitisha)', 'Add to Group')}</span>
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
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-royal-950" />
                  <h2 className="font-display text-base font-extrabold text-royal-950">
                    {t('Makundi Yote', 'All Groups')}
                  </h2>
                </div>
                {!isReadOnly && (
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label={t('Chagua Aina ya Kundi Jipya', 'New Group Tier')}
                      value={newGroupTier}
                      onChange={(e) => setNewGroupTier(Number(e.target.value) as SpinTokenAmountTzs)}
                      className="h-8 px-2 rounded-lg border border-slate-300 bg-white text-[11px] font-bold text-royal-950"
                    >
                      {ALLOWED_SPIN_TOKENS.map((tier) => (
                        <option key={tier} value={tier}>
                          {getSpinGroupTierCode(tier)} · {tier.toLocaleString()}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busyId === 'create-group'}
                      onClick={() => void handleCreateEmptyGroup(newGroupTier)}
                      className="h-8 px-2.5 rounded-lg bg-royal-950 hover:bg-royal-800 disabled:opacity-50 text-amber-400 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3 h-3" />
                      <span>{t('Fungua', 'Open')}</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Tier Code Filter */}
              <div className="flex flex-wrap gap-1">
                {(['ALL', ...ALLOWED_SPIN_TOKENS.map((tAmt) => getSpinGroupTierCode(tAmt))] as const).map(
                  (code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => setGroupFilterCode(code)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                        groupFilterCode === code
                          ? 'bg-royal-950 text-amber-400'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {code === 'ALL' ? t('Yote', 'All') : code}
                    </button>
                  )
                )}
              </div>

              {/* Merge Same-Tier Open Groups & Clear Paid Completed Actions */}
              {!isReadOnly && adminState && adminState.allGroups.length > 0 && (() => {
                const openCountsByTier = new Map<SpinTokenAmountTzs, number>();
                let paidCompletedCount = 0;
                for (const g of adminState.allGroups) {
                  if (g.status === 'OPEN') {
                    openCountsByTier.set(
                      g.tokenAmountTzs,
                      (openCountsByTier.get(g.tokenAmountTzs) || 0) + 1
                    );
                  } else if (g.status === 'COMPLETED' && g.payoutPaid) {
                    paidCompletedCount += 1;
                  }
                }
                const mergeableTiers = ALLOWED_SPIN_TOKENS.filter(
                  (tier) => (openCountsByTier.get(tier) || 0) >= 2
                );
                const activeFilterTier =
                  groupFilterCode === 'ALL'
                    ? null
                    : ALLOWED_SPIN_TOKENS.find(
                        (tier) => getSpinGroupTierCode(tier) === groupFilterCode
                      ) || null;
                const canMergeCurrent = activeFilterTier
                  ? (openCountsByTier.get(activeFilterTier) || 0) >= 2
                  : mergeableTiers.length > 0;

                const filteredListForMark = (adminState?.allGroups || []).filter((g) => {
                  if (groupFilterCode === 'ALL') return true;
                  const gCode = g.groupCode || getSpinGroupTierCode(g.tokenAmountTzs);
                  return gCode === groupFilterCode;
                });
                const deletableVisibleGroupIds = !isReadOnly
                  ? filteredListForMark
                      .filter(
                        (g) =>
                          (g.status === 'OPEN' && g.entries.length === 0) ||
                          (g.status === 'COMPLETED' && (g.payoutPaid || canEditSettings))
                      )
                      .map((g) => g.id)
                  : [];
                const selectedVisibleGroupIds = selectedGroupIds.filter((id) =>
                  deletableVisibleGroupIds.includes(id)
                );
                const allDeletableGroupsMarked =
                  deletableVisibleGroupIds.length > 0 &&
                  selectedVisibleGroupIds.length === deletableVisibleGroupIds.length;

                if (
                  !canMergeCurrent &&
                  (!canEditSettings || paidCompletedCount === 0) &&
                  deletableVisibleGroupIds.length === 0
                ) {
                  return null;
                }

                return (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {canMergeCurrent && (
                      <button
                        type="button"
                        disabled={busyId === 'merge-groups'}
                        onClick={() => void handleMergeOpenGroups(activeFilterTier)}
                        className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Merge className="w-3.5 h-3.5" />
                        <span>
                          {activeFilterTier
                            ? t(
                                `Unganisha ${getSpinGroupTierCode(activeFilterTier)} (${openCountsByTier.get(activeFilterTier)} wazi)`,
                                `Merge ${getSpinGroupTierCode(activeFilterTier)} (${openCountsByTier.get(activeFilterTier)} open)`
                              )
                            : t(
                                `Unganisha Makundi (${mergeableTiers.map((m) => getSpinGroupTierCode(m)).join(', ')})`,
                                `Merge Open (${mergeableTiers.map((m) => getSpinGroupTierCode(m)).join(', ')})`
                              )}
                        </span>
                      </button>
                    )}

                    {canEditSettings && paidCompletedCount > 0 && (
                      confirmClearCompleted ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyId === 'clear-completed'}
                            onClick={() => void handleClearCompletedGroups()}
                            className="h-8 px-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-extrabold cursor-pointer"
                          >
                            {t(`Thibitisha Futa (${paidCompletedCount})`, `Confirm Delete (${paidCompletedCount})`)}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmClearCompleted(false)}
                            className="h-8 px-2 rounded-lg border border-slate-300 text-slate-700 text-[11px] font-bold cursor-pointer"
                          >
                            {t('Ghairi', 'Cancel')}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmClearCompleted(true)}
                          className="h-8 px-3 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>
                            {t(
                              `Futa Yaliyomaliza (${paidCompletedCount})`,
                              `Clear Done (${paidCompletedCount})`
                            )}
                          </span>
                        </button>
                      )
                    )}

                    {deletableVisibleGroupIds.length > 0 && (
                      <div className="inline-flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmBulkDeleteGroups(false);
                            setSelectedGroupIds(
                              allDeletableGroupsMarked ? [] : deletableVisibleGroupIds
                            );
                          }}
                          className="h-8 px-2.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-royal-950 text-[11px] font-bold cursor-pointer"
                        >
                          {allDeletableGroupsMarked
                            ? t(`Ondoa Alama (${deletableVisibleGroupIds.length})`, `Unmark (${deletableVisibleGroupIds.length})`)
                            : t(`Mark Zinazofutika (${deletableVisibleGroupIds.length})`, `Mark Deletable (${deletableVisibleGroupIds.length})`)}
                        </button>
                        {selectedVisibleGroupIds.length > 0 && (
                          confirmBulkDeleteGroups ? (
                            <>
                              <button
                                type="button"
                                disabled={busyId === 'bulk-del-groups'}
                                onClick={() => void handleBulkDeleteGroups(selectedVisibleGroupIds)}
                                className="h-8 px-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-extrabold cursor-pointer disabled:opacity-50"
                              >
                                {t(`Thibitisha Futa (${selectedVisibleGroupIds.length})`, `Confirm (${selectedVisibleGroupIds.length})`)}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmBulkDeleteGroups(false)}
                                className="h-8 px-2 rounded-lg border border-slate-300 text-slate-700 text-[11px] font-bold cursor-pointer"
                              >
                                {t('Ghairi', 'Cancel')}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmBulkDeleteGroups(true)}
                              className="h-8 px-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>{t(`Futa (${selectedVisibleGroupIds.length})`, `Delete (${selectedVisibleGroupIds.length})`)}</span>
                            </button>
                          )
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {!adminState || adminState.allGroups.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">
                  {t('Bado hakuna kundi lililofunguliwa.', 'No groups created yet.')}
                </p>
              ) : (
                <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                  {adminState.allGroups
                    .filter((g) => {
                      if (groupFilterCode === 'ALL') return true;
                      const gCode = g.groupCode || getSpinGroupTierCode(g.tokenAmountTzs);
                      return gCode === groupFilterCode;
                    })
                    .map((g) => {
                      const isSelected = stageGroup?.id === g.id;
                      const gCode = g.groupCode || getSpinGroupTierCode(g.tokenAmountTzs);
                      const canDeleteThis =
                        !isReadOnly &&
                        ((g.status === 'OPEN' && g.entries.length === 0) ||
                          (g.status === 'COMPLETED' && (g.payoutPaid || canEditSettings)));
                      const confirmingDel = confirmDeleteGroupId === g.id;
                      const isMarkedForDelete = canDeleteThis && selectedGroupIds.includes(g.id);
                      return (
                        <div
                          key={g.id}
                          onClick={() => setSelectedGroupId(g.id)}
                          className={`rounded-xl border p-3 cursor-pointer transition-colors space-y-2 ${
                            isMarkedForDelete
                              ? 'bg-amber-50 border-amber-400'
                              : isSelected
                              ? 'bg-blue-50 border-royal-900'
                              : 'bg-white border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-1.5 font-extrabold text-royal-950">
                              {canDeleteThis && (
                                <input
                                  type="checkbox"
                                  aria-label={`Mark ${g.groupLabel}`}
                                  checked={isMarkedForDelete}
                                  onClick={(ev) => ev.stopPropagation()}
                                  onChange={() =>
                                    setSelectedGroupIds((prev) =>
                                      prev.includes(g.id)
                                        ? prev.filter((id) => id !== g.id)
                                        : [...prev, g.id]
                                    )
                                  }
                                  className="w-3.5 h-3.5 accent-royal-900 rounded cursor-pointer shrink-0"
                                />
                              )}
                              <span className="px-1.5 py-0.5 rounded bg-royal-950 text-amber-400 font-mono text-[10px]">
                                {gCode}
                              </span>
                              <span>{g.groupLabel}</span>
                              <span>&middot;</span>
                              <span className="font-mono">{formatTzs(g.tokenAmountTzs)}</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-bold tabular-nums text-royal-800">
                                {g.status === 'READY'
                                  ? t('TAYARI 5/5', 'READY 5/5')
                                  : g.status === 'SPINNING'
                                  ? t('INAZUNGUKA', 'SPINNING')
                                  : g.status === 'COMPLETED'
                                  ? t('IMEKAMILIKA', 'DONE')
                                  : `${g.entries.length}/5`}
                              </span>
                              {canDeleteThis && !confirmingDel && (
                                <button
                                  type="button"
                                  title={t('Futa Kundi', 'Delete Group')}
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    setConfirmDeleteGroupId(g.id);
                                  }}
                                  className="p-1 rounded text-red-500 hover:bg-red-50 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          {confirmingDel && (
                            <div
                              onClick={(ev) => ev.stopPropagation()}
                              className="flex items-center justify-between gap-2 rounded-lg bg-red-50 border border-red-200 px-2.5 py-1.5 text-[11px]"
                            >
                              <span className="font-semibold text-red-800">
                                {t(`Futa ${g.groupLabel}?`, `Delete ${g.groupLabel}?`)}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busyId === `del-${g.id}`}
                                  onClick={() => void handleDeleteGroup(g.id)}
                                  className="px-2 py-1 rounded bg-red-600 hover:bg-red-500 text-white font-bold cursor-pointer"
                                >
                                  {t('Futa', 'Delete')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteGroupId(null)}
                                  className="px-2 py-1 rounded border border-slate-300 bg-white text-slate-700 font-bold cursor-pointer"
                                >
                                  {t('Hapana', 'No')}
                                </button>
                              </div>
                            </div>
                          )}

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
                      className="min-h-[46px] px-6 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-[#071942] text-sm font-extrabold inline-flex items-center gap-2 cursor-pointer"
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
                        <span>{t(`Makato ${stageGroup.commissionPercent}%:`, `${stageGroup.commissionPercent}% Fee:`)}</span>
                        <span className="font-mono font-bold">-{formatTzs(stageGroup.commissionTzs)}</span>
                      </div>
                      <div className="flex justify-between text-emerald-300 font-extrabold pt-1 border-t border-white/15">
                        <span>
                          {t(
                            `Mshindi (${100 - stageGroup.commissionPercent}%):`,
                            `Winner (${100 - stageGroup.commissionPercent}%):`
                          )}
                        </span>
                        <span className="font-mono">{formatTzs(stageGroup.payoutTzs)}</span>
                      </div>
                    </div>
                  </div>
                </div>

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
                            `Kata ${formatTzs(stageGroup.commissionTzs)} (${stageGroup.commissionPercent}%) na umkabidhi ${formatTzs(stageGroup.payoutTzs)}.`,
                            `Deduct ${formatTzs(stageGroup.commissionTzs)} (${stageGroup.commissionPercent}%) and pay ${formatTzs(stageGroup.payoutTzs)}.`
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
                            />
                            <Send className="w-3.5 h-3.5 text-amber-300" />
                            <span>{t('Tuma SMS ya pongezi', 'Queue winner SMS')}</span>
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
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: 20-ANIMAL PREDICTION WHEEL */}
      {tab === 'ANIMALS' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <div className="xl:col-span-5 space-y-5">
            {!isReadOnly && (
              <form
                onSubmit={handleDirectAnimalWalkIn}
                className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3"
              >
                <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-royal-950">
                  <UserPlus className="w-4 h-4 text-amber-600" />
                  <span>{t('Ongeza Bashiri ya Mnyama (Kaunta)', 'Counter Animal Bet')}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    value={walkInAnimalName}
                    onChange={(e) => setWalkInAnimalName(e.target.value)}
                    placeholder={t('Jina la mteja', 'Customer name')}
                    className="h-10 px-3 rounded-xl border border-slate-300 text-sm"
                  />
                  <input
                    type="tel"
                    required
                    value={walkInAnimalPhone}
                    onChange={(e) => setWalkInAnimalPhone(e.target.value)}
                    placeholder="0712 345 678"
                    className="h-10 px-3 rounded-xl border border-slate-300 font-mono text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <select
                    value={walkInAnimalIdx}
                    onChange={(e) => setWalkInAnimalIdx(Number(e.target.value))}
                    className="h-10 px-3 rounded-xl border border-slate-300 text-sm bg-white"
                  >
                    {SAFARI_ANIMALS.map((a) => (
                      <option key={a.code} value={a.index}>
                        {a.emoji} {a.swName} (#{a.index + 1})
                      </option>
                    ))}
                  </select>
                  <select
                    value={walkInAnimalAmt}
                    onChange={(e) => setWalkInAnimalAmt(Number(e.target.value) as SpinTokenAmountTzs)}
                    className="h-10 px-3 rounded-xl border border-slate-300 font-mono text-sm bg-white"
                  >
                    {ALLOWED_SPIN_TOKENS.map((tAmt) => (
                      <option key={tAmt} value={tAmt}>
                        {formatTzs(tAmt)}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={busyId === 'walk-in-animal'}
                  className="w-full h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{t('Ingiza Kwenye Awamu ya Wanyama', 'Add Confirmed Animal Bet')}</span>
                </button>
              </form>
            )}

            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
              <h2 className="font-display text-base font-extrabold text-royal-950">
                {t('Bashiri Zinasubiri Malipo', 'Pending Animal Bets')} (
                {adminState?.pendingAnimalBets.length ?? 0})
              </h2>
              {!adminState || adminState.pendingAnimalBets.length === 0 ? (
                <p className="text-xs text-slate-500 py-3 text-center">
                  {t('Hakuna tiketi ya mnyama inayosubiri.', 'No pending animal bets.')}
                </p>
              ) : (
                <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                  {adminState.pendingAnimalBets.map((b) => {
                    const anim = SAFARI_ANIMALS[b.animalIndex];
                    return (
                      <div key={b.id} className="rounded-xl border border-slate-200 p-3 space-y-2 bg-slate-50">
                        <div className="flex items-start justify-between gap-2 text-xs">
                          <div>
                            <div className="font-bold text-sm text-royal-950">
                              {anim?.emoji} {b.animalName} &middot; {b.customerName}
                            </div>
                            <div className="font-mono text-slate-600">
                              {b.betCode} &middot; {b.customerPhone}
                            </div>
                          </div>
                          <div className="font-mono text-sm font-extrabold text-amber-700">
                            {formatTzs(b.amountTzs)}
                          </div>
                        </div>
                        {!isReadOnly && (
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={busyId === `anbet-${b.id}`}
                              onClick={() => void handleConfirmAnimalBet(b.id)}
                              className="flex-1 h-9 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold cursor-pointer"
                            >
                              {t('Thibitisha', 'Confirm Bet')}
                            </button>
                            <button
                              type="button"
                              disabled={busyId === `anbet-${b.id}`}
                              onClick={() => void handleRejectAnimalBet(b.id)}
                              className="h-9 px-3 rounded-lg border border-red-200 text-red-600 text-xs font-bold cursor-pointer"
                            >
                              {t('Kataa', 'Reject')}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-2.5">
              <h2 className="font-display text-base font-extrabold text-royal-950">
                {t('Awamu za Wanyama', 'Animal Rounds')}
              </h2>
              <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                {(adminState?.recentAnimalRoundsAdmin || []).map((r) => (
                  <div
                    key={r.id}
                    onClick={() => setSelectedAnimalRoundId(r.id)}
                    className={`rounded-xl border p-3 text-xs cursor-pointer flex items-center justify-between gap-2 ${
                      stageAnimalRound?.id === r.id
                        ? 'bg-blue-50 border-royal-900'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <div className="font-extrabold text-royal-950">{r.roundLabel}</div>
                      <div className="text-slate-500 tabular-nums">
                        {r.bets.length} bets &middot; Pool {formatTzs(r.totalPoolTzs)}
                      </div>
                    </div>
                    <span className="font-bold text-amber-700">{r.status}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="xl:col-span-7 bg-[#071942] text-white rounded-2xl p-5 sm:p-6 space-y-5 self-start">
            {stageAnimalRound && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-4">
                  <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-amber-300">
                      {stageAnimalRound.roundLabel} &middot; {stageAnimalRound.bets.length} Bets &middot; Pool{' '}
                      {formatTzs(stageAnimalRound.totalPoolTzs)}
                    </div>
                    <h2 className="font-display text-xl font-extrabold text-white mt-0.5">
                      {stageAnimalRound.status === 'OPEN'
                        ? t('Awamu Iko Wazi (Tayari Kuanza)', 'Round Open — Ready to Spin')
                        : isAnimalSpinRunning
                        ? t('Inazunguka (Sekunde 40)...', 'Spinning (40s)...')
                        : t('Matokeo ya Wanyama 20', 'Round Complete')}
                    </h2>
                  </div>

                  {stageAnimalRound.status === 'OPEN' && !isReadOnly && (
                    <button
                      type="button"
                      disabled={
                        stageAnimalRound.bets.length === 0 ||
                        busyId === `anplay-${stageAnimalRound.id}`
                      }
                      onClick={() => void handlePlayAnimalRound(stageAnimalRound.id)}
                      className="min-h-[46px] px-6 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-[#071942] text-sm font-extrabold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      <span>{t('ZUNGUSHA WANYAMA 20 (40s)', 'PLAY ANIMAL SPIN (40s)')}</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
                  <div className="md:col-span-7 flex justify-center">
                    <AnimalSpinWheelCanvas
                      round={stageAnimalRound}
                      serverOffsetMs={serverOffsetMs}
                      onSpinVisualComplete={() => void loadState()}
                    />
                  </div>
                  <div className="md:col-span-5 space-y-2.5 text-xs">
                    <div className="rounded-xl bg-white/10 border border-white/15 p-3 space-y-1 tabular-nums">
                      <div className="flex justify-between">
                        <span className="text-blue-200">{t('Dimbwi:', 'Total Pool:')}</span>
                        <span className="font-mono font-bold">{formatTzs(stageAnimalRound.totalPoolTzs)}</span>
                      </div>
                      <div className="flex justify-between text-amber-300">
                        <span>{t(`Makato ${stageAnimalRound.commissionPercent}%:`, 'Fee:')}:</span>
                        <span className="font-mono font-bold">-{formatTzs(stageAnimalRound.commissionTzs)}</span>
                      </div>
                      <div className="flex justify-between text-emerald-300 font-extrabold border-t border-white/15 pt-1">
                        <span>{t('Mgawo wa Washindi:', 'Winner Pool:')}</span>
                        <span className="font-mono">{formatTzs(stageAnimalRound.distributablePoolTzs)}</span>
                      </div>
                    </div>

                    <div className="space-y-1.5 max-h-[240px] overflow-y-auto pr-1">
                      {stageAnimalRound.bets.map((b) => (
                        <div
                          key={b.id}
                          className={`rounded-lg px-3 py-2 border flex justify-between items-center ${
                            b.isWinner && canRevealAnimalWinner
                              ? 'bg-amber-400/20 border-amber-400'
                              : 'bg-white/10 border-white/15'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-bold truncate">
                              {SAFARI_ANIMALS[b.animalIndex]?.emoji} {b.animalName} &middot; {b.customerName}
                            </div>
                            <div className="font-mono text-[11px] text-blue-200">{b.customerPhone}</div>
                          </div>
                          <div className="text-right font-mono font-bold shrink-0 tabular-nums">
                            {b.isWinner && canRevealAnimalWinner
                              ? `+${formatTzs(b.payoutTzs)}`
                              : formatTzs(b.amountTzs)}
                          </div>
                        </div>
                      ))}
                    </div>

                    {canRevealAnimalWinner &&
                      stageAnimalRound.bets.some((b) => b.isWinner && !b.payoutPaid) &&
                      !isReadOnly && (
                        <button
                          type="button"
                          disabled={
                            busyId === `anpay-${stageAnimalRound.id}` ||
                            stageAnimalRound.status !== 'COMPLETED'
                          }
                          onClick={() => void handleMarkAnimalRoundPaid(stageAnimalRound.id)}
                          className="w-full min-h-[42px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#071942] text-xs font-extrabold cursor-pointer"
                        >
                          {t('Thibitisha Washindi Wamelipwa', 'Confirm Animal Winners Paid')}
                        </button>
                      )}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: LIPA NAMBA AUTO-PAY & SMS CAPTURE */}
      {tab === 'PAYMENTS' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-royal-950">
                <Smartphone className="w-4 h-4 text-emerald-600" />
                <span>{t('Jinsi Lipa Namba Auto Inavyofanya Kazi', 'Automatic Lipa Namba Bridge')}</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {t(
                  'Wateja wakituma pesa kwenda Lipa Namba yako ya biashara, Android SMS Bridge inapeleka SMS moja kwa moja kwenye endpoint:',
                  'Forward incoming M-Pesa / Mixx / Airtel Lipa Namba receipt SMS from Android SIM Bridge to:'
                )}
              </p>
              <div className="rounded-xl bg-slate-900 text-amber-300 font-mono text-xs p-3 break-all">
                POST /api/public/payments/sms-bridge
                <br />
                POST /api/public/payments/webhook/clickpesa
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                  <div className="text-slate-500">SMS Auto-Match</div>
                  <div className="font-bold text-emerald-700">
                    {adminState?.settings.autoApproveSmsPayments ? 'IMEWASHWA' : 'IMEZIMWA'}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                  <div className="text-slate-500">Webhook Secret</div>
                  <div className="font-bold text-royal-950">
                    {adminState?.settings.hasPaymentWebhookSecret ? 'TAYARI (.env)' : 'Bado kuwekwa'}
                  </div>
                </div>
              </div>
            </div>

            {canEditSettings && (
              <form
                onSubmit={handleSimulateSms}
                className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3"
              >
                <div className="font-display text-sm font-extrabold text-royal-950">
                  {t('Jaribu Uoanishaji wa SMS ya Lipa Namba', 'Test SMS Parser & Auto-Match')}
                </div>
                <p className="text-xs text-slate-500">
                  {t(
                    'Weka ujumbe wa M-Pesa/Mixx wenye namba na kiasi kinacholingana na ombi lililopo PENDING ili kuhakiki kujiunga kiotomatiki.',
                    'Paste an M-Pesa/Mixx confirmation SMS matching a pending request to verify auto-entry.'
                  )}
                </p>
                <textarea
                  rows={3}
                  value={simSmsText}
                  onChange={(e) => setSimSmsText(e.target.value)}
                  className="w-full p-3 rounded-xl border border-slate-300 font-mono text-xs"
                />
                <button
                  type="submit"
                  disabled={busyId === 'sim-sms'}
                  className="w-full h-10 rounded-xl bg-royal-950 hover:bg-royal-900 text-amber-400 text-xs font-extrabold cursor-pointer"
                >
                  {t('Chakata SMS ya Jaribio', 'Simulate Incoming Lipa Namba SMS')}
                </button>
              </form>
            )}
          </div>

          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
            <h2 className="font-display text-base font-extrabold text-royal-950">
              {t('Kumbukumbu za Malipo Yaliyonaswa', 'Captured Payment Events')}
            </h2>
            {!adminState || adminState.paymentEvents.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                {t('Bado hakuna ujumbe wa Lipa Namba ulioingia.', 'No payment SMS or webhook events logged yet.')}
              </p>
            ) : (
              <div className="space-y-2 max-h-[500px] overflow-y-auto pr-1">
                {adminState.paymentEvents.map((ev) => (
                  <div key={ev.id} className="rounded-xl border border-slate-200 p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-bold text-royal-950">
                        {ev.provider} &middot; <span className="font-mono">{ev.txRef}</span>
                      </div>
                      <span
                        className={`font-extrabold ${
                          ev.status === 'MATCHED'
                            ? 'text-emerald-700'
                            : ev.status === 'DUPLICATE'
                            ? 'text-slate-500'
                            : 'text-amber-700'
                        }`}
                      >
                        {ev.status}
                      </span>
                    </div>
                    <div className="font-mono text-slate-600 tabular-nums">
                      {ev.senderPhone} &middot; {formatTzs(ev.amountTzs)} &middot; {ev.source}
                    </div>
                    <div className="text-slate-500 truncate">{ev.rawText}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: SETTINGS, LOYALTY & FACEBOOK */}
      {tab === 'SETTINGS' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSaveSettings}
            className="lg:col-span-6 bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
          >
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-royal-950">
              <Settings className="w-4 h-4 text-amber-600" />
              <span>{t('Mipangilio ya Kamisheni, Uaminifu & Lipa Namba', 'Commission, Anti-Repeat & Lipa Namba')}</span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Kamisheni Watu 5 (%)', '5-Player Fee (%)')}
                </label>
                <div className="flex gap-1 mb-1.5">
                  {[10, 15, 20, 25].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      disabled={!canEditSettings}
                      onClick={() => setCfgCommission(pct)}
                      className={`flex-1 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                        cfgCommission === pct
                          ? 'bg-royal-950 text-amber-400'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={5}
                  max={35}
                  disabled={!canEditSettings}
                  value={cfgCommission}
                  onChange={(e) => setCfgCommission(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Kamisheni Wanyama 20 (%)', 'Animal Spin Fee (%)')}
                </label>
                <div className="flex gap-1 mb-1.5">
                  {[15, 20, 25, 30].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      disabled={!canEditSettings}
                      onClick={() => setCfgAnimalCommission(pct)}
                      className={`flex-1 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                        cfgAnimalCommission === pct
                          ? 'bg-royal-950 text-amber-400'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={5}
                  max={40}
                  disabled={!canEditSettings}
                  value={cfgAnimalCommission}
                  onChange={(e) => setCfgAnimalCommission(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Cooldown ya Mshindi (Mizunguko)', 'Winner Cooldown Rounds')}
                </label>
                <input
                  type="number"
                  min={0}
                  max={5}
                  disabled={!canEditSettings}
                  value={cfgCooldown}
                  onChange={(e) => setCfgCooldown(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Michezo ya Kupata Tiketi Bure', 'Plays for Free Loyalty Token')}
                </label>
                <input
                  type="number"
                  min={2}
                  max={20}
                  disabled={!canEditSettings}
                  value={cfgLoyaltyThreshold}
                  onChange={(e) => setCfgLoyaltyThreshold(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Lipa Namba / Namba ya Kupokea', 'Lipa Namba')}
                </label>
                <input
                  type="text"
                  disabled={!canEditSettings}
                  value={cfgLipaNamba}
                  onChange={(e) => setCfgLipaNamba(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Jina la Lipa Namba', 'Lipa Namba Name')}
                </label>
                <input
                  type="text"
                  disabled={!canEditSettings}
                  value={cfgLipaName}
                  onChange={(e) => setCfgLipaName(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEditSettings}
                checked={cfgAutoApproveSms}
                onChange={(e) => setCfgAutoApproveSms(e.target.checked)}
              />
              <span>{t('Oanisha SMS za Lipa Namba kiotomatiki na kuwaingiza kundini', 'Auto-approve Lipa Namba SMS payments')}</span>
            </label>

            <div className="border-t border-slate-200 pt-3 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-extrabold text-royal-950 inline-flex items-center gap-1.5">
                  <Share2 className="w-4 h-4 text-blue-600" />
                  <span>Facebook Page Auto-Post</span>
                </span>
                <span className="font-semibold text-slate-500">
                  {adminState?.settings.hasFacebookToken ? 'Token Ipo (Server)' : 'Token Bado Kuwekwa'}
                </span>
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canEditSettings}
                  checked={cfgFbAutoPost}
                  onChange={(e) => setCfgFbAutoPost(e.target.checked)}
                />
                <span>{t('Post matokeo ya washindi kwenye Facebook Page kiotomatiki', 'Auto-post spin winners to Facebook Page')}</span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  disabled={!canEditSettings}
                  value={cfgFbPageId}
                  onChange={(e) => setCfgFbPageId(e.target.value)}
                  placeholder="Page ID au link (mfano 1234567890)"
                  className="h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                />
                <input
                  type="password"
                  disabled={!canEditSettings}
                  value={cfgFbPageToken}
                  onChange={(e) => setCfgFbPageToken(e.target.value)}
                  placeholder={
                    adminState?.settings.hasFacebookToken
                      ? 'Weka mpya tu kama unabadilisha token'
                      : 'Meta Page Access Token (EAAB...)'
                  }
                  className="h-10 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                />
              </div>

              {canEditSettings && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={busyId === 'fb-verify'}
                    onClick={() => void handleFacebookVerify()}
                    className="h-9 px-3.5 rounded-xl border border-blue-300 bg-blue-50 hover:bg-blue-100 text-blue-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-blue-700" />
                    <span>
                      {busyId === 'fb-verify'
                        ? t('Inakagua...', 'Checking...')
                        : t('Kagua Muunganisho wa Page', 'Verify Page Connection')}
                    </span>
                  </button>
                  <span className="text-[11px] text-slate-500">
                    {t(
                      'Inahitaji ruhusa za pages_manage_posts & pages_read_engagement.',
                      'Requires pages_manage_posts & pages_read_engagement.'
                    )}
                  </span>
                </div>
              )}

              {fbVerifyResult && (
                <div
                  className={`rounded-xl px-3 py-2 text-xs font-semibold border ${
                    fbVerifyResult.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {fbVerifyResult.ok
                    ? `${fbVerifyResult.pageName} (ID: ${fbVerifyResult.pageId})${fbVerifyResult.category ? ` · ${fbVerifyResult.category}` : ''}`
                    : fbVerifyResult.errorMessage}
                </div>
              )}

              <div className="pt-2 border-t border-slate-100 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-royal-950">
                  <Store className="w-3.5 h-3.5 text-blue-700" />
                  <span>{t('Matangazo ya Kila Siku ya Cartoon & Animation (Facebook)', 'Automated Daily Cartoon & Video Posts')}</span>
                </div>

                <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!canEditSettings}
                    checked={cfgFbBizPromoEnabled}
                    onChange={(e) => setCfgFbBizPromoEnabled(e.target.checked)}
                  />
                  <span>
                    {t(
                      'Tuma post 1 nzuri kila siku kiotomatiki (namna mfumo unavyofanya kazi, link, duka, michezo & huduma)',
                      'Auto-post 1 cartoon/animation post every day to Facebook'
                    )}
                  </span>
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-1">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {t('Muda (Siku)', 'Interval (Days)')}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      disabled={!canEditSettings || !cfgFbBizPromoEnabled}
                      value={cfgFbBizPromoIntervalDays}
                      onChange={(e) => setCfgFbBizPromoIntervalDays(Number(e.target.value))}
                      className="w-full h-9 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {t('Aina ya Media', 'Media Type')}
                    </label>
                    <select
                      disabled={!canEditSettings || !cfgFbBizPromoEnabled}
                      value={cfgFbBizPromoMediaMode}
                      onChange={(e) =>
                        setCfgFbBizPromoMediaMode(
                          e.target.value as 'ANIMATION' | 'IMAGE' | 'TEXT'
                        )
                      }
                      className="w-full h-9 px-2.5 rounded-xl border border-slate-300 text-xs font-semibold bg-white"
                    >
                      <option value="ANIMATION">Video Animation (MP4)</option>
                      <option value="IMAGE">Picha Cartoon (JPG)</option>
                      <option value="TEXT">Maandishi Pekee</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {t('Simu / WhatsApp', 'Contact Phone')}
                    </label>
                    <input
                      type="text"
                      disabled={!canEditSettings || !cfgFbBizPromoEnabled}
                      value={cfgFbBizPromoPhone}
                      onChange={(e) => setCfgFbBizPromoPhone(e.target.value)}
                      placeholder="0613601119"
                      className="w-full h-9 px-3 rounded-xl border border-slate-300 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {t('Mahali / Eneo', 'Location / Office')}
                    </label>
                    <input
                      type="text"
                      disabled={!canEditSettings || !cfgFbBizPromoEnabled}
                      value={cfgFbBizPromoLocation}
                      onChange={(e) => setCfgFbBizPromoLocation(e.target.value)}
                      placeholder="AVALON Business Center"
                      className="w-full h-9 px-3 rounded-xl border border-slate-300 text-xs"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-3 space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-royal-950">
                <Ticket className="w-4 h-4 text-amber-600" />
                <span>{t('Promosheni ya Ununuzi (Wi-Fi & Duka/POS)', 'Purchase-Linked Promo Spin Tokens')}</span>
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canEditSettings}
                  checked={cfgPromoAutoIssue}
                  onChange={(e) => setCfgPromoAutoIssue(e.target.checked)}
                />
                <span>
                  {t(
                    'Toa Promo Spin Token kiotomatiki mteja akinunua Wi-Fi au bidhaa dukani (bila malipo ya ziada)',
                    'Auto-issue free Promo Spin Token on Wi-Fi & POS purchases'
                  )}
                </span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t('Kiwango cha Chini cha Ununuzi (TZS)', 'Minimum Purchase (TZS)')}
                  </label>
                  <input
                    type="number"
                    min={100}
                    max={100000}
                    step={50}
                    disabled={!canEditSettings}
                    value={cfgPromoMinPurchase}
                    onChange={(e) => setCfgPromoMinPurchase(Number(e.target.value))}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t('Thamani ya Promo Token (Chaguo-Msingi)', 'Default Promo Token Tier')}
                  </label>
                  <div className="grid grid-cols-3 gap-1">
                    {ALLOWED_SPIN_TOKENS.map((tier) => (
                      <button
                        key={tier}
                        type="button"
                        disabled={!canEditSettings}
                        onClick={() => setCfgPromoDefaultTier(tier)}
                        className={`h-9 rounded-lg text-[11px] font-bold cursor-pointer tabular-nums ${
                          cfgPromoDefaultTier === tier
                            ? 'bg-royal-950 text-amber-400'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {tier.toLocaleString()}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {canEditSettings && (
              <button
                type="submit"
                disabled={busyId === 'save-settings'}
                className="w-full h-11 rounded-xl bg-royal-950 hover:bg-royal-900 text-amber-400 text-xs sm:text-sm font-extrabold cursor-pointer"
              >
                {t('Hifadhi Mipangilio Yote', 'Save All Spin & Integration Settings')}
              </button>
            )}
          </form>

          {/* Right: Facebook Manual Test Post + Logs + Loyalty Leaderboard */}
          <div className="lg:col-span-6 space-y-5">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-extrabold text-royal-950">
                  {t('Tangaza Kwenye Facebook Page Sasa', 'Facebook Page Promo & Logs')}
                </h2>
                <span
                  className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded-full border ${
                    adminState?.settings?.facebookBusinessPromoEnabled &&
                    adminState?.settings?.facebookAutoPostEnabled
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                      : 'bg-slate-100 border-slate-200 text-slate-600'
                  }`}
                >
                  {adminState?.settings?.facebookBusinessPromoEnabled &&
                  adminState?.settings?.facebookAutoPostEnabled
                    ? `Auto: Kila siku ${adminState.settings.facebookBusinessPromoIntervalDays}`
                    : 'Auto-Post: Imezimwa'}
                </span>
              </div>

              {/* Status and Last Sent info */}
              <div className="bg-slate-50 rounded-xl p-3 border border-slate-200 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between text-slate-600">
                  <span>{t('Tangazo lililopita la biashara:', 'Last business post:')}</span>
                  <span className="font-bold text-slate-900 font-mono">
                    {adminState?.settings?.lastBusinessPromoPostedAt
                      ? new Date(
                          adminState.settings.lastBusinessPromoPostedAt
                        ).toLocaleString()
                      : t('Bado halijatumwa', 'Not yet sent')}
                  </span>
                </div>
                {adminState?.settings?.lastBusinessPromoTheme && (
                  <div className="flex items-center justify-between text-slate-600">
                    <span>{t('Mada iliyotangazwa:', 'Last theme:')}</span>
                    <span className="font-semibold text-blue-700">
                      {adminState.settings.lastBusinessPromoTheme}
                    </span>
                  </div>
                )}
              </div>

              {canEditSettings && (
                <div className="space-y-3 pt-1">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {t('Chagua Mada ya Tangazo:', 'Select Post Theme:')}
                    </label>
                    <select
                      value={bizPromoTheme}
                      onChange={(e) => {
                        const nextTheme = e.target.value as typeof bizPromoTheme;
                        setBizPromoTheme(nextTheme);
                        void handleLoadBizPromoPreview(nextTheme);
                      }}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs font-semibold bg-white cursor-pointer"
                    >
                      <option value="AUTO">
                        🔄 {t('Zungusha Kila Siku (Maelekezo → Duka → Michezo → Fedha → Wi-Fi)', 'Auto-Rotate Daily Themes')}
                      </option>
                      <option value="HOW_IT_WORKS">
                        🚀 {t('1. Jinsi Mfumo Unavyofanya Kazi & Kujihudumia', '1. How Avalon Works & Self-Service')}
                      </option>
                      <option value="PRODUCTS">
                        🛍️ {t('2. Duka la Mtandaoni (Vibox, Dose & Free Delivery)', '2. Online Store & Products')}
                      </option>
                      <option value="GAMES">
                        🎮 {t('3. Michezo ya Spin (Watu 5 & Wanyama 20) & Zawadi', '3. Spin Games & Rewards')}
                      </option>
                      <option value="MONEY">
                        💼 {t('4. Huduma za Fedha, Benki & Bili', '4. Money, Banks & Bills')}
                      </option>
                      <option value="HOTSPOT">
                        📶 {t('5. Wi-Fi Hotspot ya Kasi (Vifurushi & Vocha)', '5. High-Speed Wi-Fi Hotspot')}
                      </option>
                    </select>
                  </div>

                  {/* Preview & Instant Business Post */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={bizPromoPreviewLoading}
                      onClick={() => void handleLoadBizPromoPreview()}
                      className="h-9 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 text-slate-500 ${
                          bizPromoPreviewLoading ? 'animate-spin' : ''
                        }`}
                      />
                      <span>{t('Kagua Cartoon & Ujumbe', 'Preview Cartoon & Text')}</span>
                    </button>

                    <button
                      type="button"
                      disabled={busyId === 'fb-biz-post'}
                      onClick={() => void handleFacebookBusinessPost(bizPromoPreviewText || undefined)}
                      className="h-9 px-3.5 rounded-xl bg-royal-950 hover:bg-royal-900 text-amber-400 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
                    >
                      <Store className="w-3.5 h-3.5 text-amber-400" />
                      <span>
                        {busyId === 'fb-biz-post'
                          ? t('Inatuma Tangazo...', 'Posting...')
                          : t('Tuma Tangazo la Cartoon Sasa', 'Post Cartoon Promo Now')}
                      </span>
                    </button>
                  </div>

                  {/* Preview text & cartoon/animation media */}
                  {bizPromoPreviewText && (
                    <div className="space-y-2.5 bg-blue-50/60 border border-blue-200 rounded-xl p-3">
                      <div className="flex items-center justify-between text-[11px] font-bold text-blue-900">
                        <span>{t('Muhtasari wa Cartoon & Ujumbe:', 'Cartoon & Message Preview:')}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setBizPromoPreviewText('');
                            setBizPromoPreviewImageUrl('');
                            setBizPromoPreviewVideoUrl('');
                          }}
                          className="text-slate-500 hover:text-red-600 cursor-pointer"
                        >
                          {t('Funga', 'Close')}
                        </button>
                      </div>

                      {(bizPromoPreviewVideoUrl || bizPromoPreviewImageUrl) &&
                        cfgFbBizPromoMediaMode !== 'TEXT' && (
                          <div className="space-y-2">
                            <div className="rounded-xl overflow-hidden border border-blue-200 bg-[#071942] max-w-xs mx-auto shadow-sm">
                              {cfgFbBizPromoMediaMode === 'ANIMATION' &&
                              bizPromoPreviewVideoUrl ? (
                                <video
                                  key={bizPromoPreviewVideoUrl}
                                  src={bizPromoPreviewVideoUrl}
                                  poster={bizPromoPreviewImageUrl || undefined}
                                  controls
                                  autoPlay
                                  loop
                                  muted
                                  playsInline
                                  className="w-full h-auto block"
                                />
                              ) : (
                                <img
                                  src={bizPromoPreviewImageUrl}
                                  alt="AVALON Cartoon Promo"
                                  className="w-full h-auto block"
                                />
                              )}
                            </div>
                            <div className="flex flex-wrap items-center justify-center gap-2 text-[11px]">
                              {bizPromoPreviewVideoUrl && (
                                <a
                                  href={bizPromoPreviewVideoUrl}
                                  download
                                  className="px-2.5 py-1 rounded-lg bg-[#071942] text-amber-300 font-bold hover:opacity-90"
                                >
                                  Pakua Video (MP4)
                                </a>
                              )}
                              {bizPromoPreviewImageUrl && (
                                <a
                                  href={bizPromoPreviewImageUrl}
                                  download
                                  className="px-2.5 py-1 rounded-lg bg-white border border-blue-200 text-[#071942] font-bold hover:bg-blue-100"
                                >
                                  Pakua Picha (JPG)
                                </a>
                              )}
                            </div>
                          </div>
                        )}

                      <textarea
                        rows={7}
                        value={bizPromoPreviewText}
                        onChange={(e) => setBizPromoPreviewText(e.target.value)}
                        className="w-full p-2.5 rounded-lg border border-blue-200 bg-white text-xs font-sans text-slate-800"
                      />
                      <p className="text-[10px] text-blue-700 font-medium">
                        {t(
                          'Unaweza kuhariri ujumbe huu au kupakua video/picha kushiriki WhatsApp Status na Instagram.',
                          'You can edit this text or download the MP4 animation/JPG image for WhatsApp Status & Instagram.'
                        )}
                      </p>
                    </div>
                  )}

                  <div className="pt-2 border-t border-slate-100 space-y-1.5">
                    <label className="block text-[11px] font-semibold text-slate-600">
                      {t('Au andika ujumbe wowote maalum wa tangazo:', 'Or write custom announcement text:')}
                    </label>
                    <textarea
                      rows={2}
                      value={fbPromoMessage}
                      onChange={(e) => setFbPromoMessage(e.target.value)}
                      placeholder={t(
                        'Andika tangazo fupi au acha wazi kutuma jaribio...',
                        'Write custom text or leave blank for quick test...'
                      )}
                      className="w-full p-3 rounded-xl border border-slate-300 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busyId === 'fb-post'}
                      onClick={() => void handleFacebookTestPost()}
                      className="h-9 px-3.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>{t('Tuma Ujumbe Huu Kwenye Facebook', 'Post Custom/Test Message')}</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2 max-h-[200px] overflow-y-auto pr-1 pt-2 border-t border-slate-100">
                {!adminState || adminState.facebookLogs.length === 0 ? (
                  <p className="text-xs text-slate-500">{t('Hakuna historia ya Facebook bado.', 'No Facebook post logs yet.')}</p>
                ) : (
                  adminState.facebookLogs.map((log) => (
                    <div key={log.id} className="rounded-lg border border-slate-200 p-2.5 text-xs space-y-1">
                      <div className="flex justify-between font-bold">
                        <span>{log.triggerType}</span>
                        <span
                          className={
                            log.status === 'POSTED'
                              ? 'text-emerald-700'
                              : log.status === 'FAILED'
                              ? 'text-red-600'
                              : 'text-amber-700'
                          }
                        >
                          {log.status}
                        </span>
                      </div>
                      {log.errorMessage && <div className="text-red-600">{log.errorMessage}</div>}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Ticket className="w-4 h-4 text-amber-600" />
                  <h2 className="font-display text-base font-extrabold text-royal-950">
                    {t('Promo Spin Tokens (Wi-Fi & Duka)', 'Promo Spin Tokens')}
                  </h2>
                </div>
                <span className="text-xs font-mono font-bold text-slate-600 tabular-nums">
                  {adminState?.stats.promoTokensRedeemedCount ?? 0}/{adminState?.stats.promoTokensIssuedCount ?? 0} {t('zimetumika', 'redeemed')}
                </span>
              </div>

              {!isReadOnly && (
                <form onSubmit={handleIssueManualPromoToken} className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      value={manualPromoName}
                      onChange={(e) => setManualPromoName(e.target.value)}
                      placeholder={t('Jina la mteja', 'Customer name')}
                      className="h-9 px-3 rounded-lg border border-slate-300 text-xs bg-white"
                    />
                    <input
                      type="tel"
                      required
                      value={manualPromoPhone}
                      onChange={(e) => setManualPromoPhone(e.target.value)}
                      placeholder="0712 345 678"
                      className="h-9 px-3 rounded-lg border border-slate-300 font-mono text-xs bg-white"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap rounded-lg bg-white border border-slate-200 p-0.5 gap-0.5">
                      {ALLOWED_SPIN_TOKENS.map((tier) => (
                        <button
                          key={tier}
                          type="button"
                          onClick={() => setManualPromoTier(tier)}
                          className={`px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer tabular-nums ${
                            manualPromoTier === tier
                              ? 'bg-royal-950 text-amber-400'
                              : 'text-slate-700'
                          }`}
                        >
                          {tier.toLocaleString()}
                        </button>
                      ))}
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={manualPromoSendSms}
                        onChange={(e) => setManualPromoSendSms(e.target.checked)}
                      />
                      <span>SMS</span>
                    </label>
                    <button
                      type="submit"
                      disabled={busyId === 'issue-promo'}
                      className="h-8 px-3.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-extrabold cursor-pointer"
                    >
                      {t('Toa Promo Token', 'Issue Promo Token')}
                    </button>
                  </div>
                </form>
              )}

              {!adminState || adminState.promoSpinTokens.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {t('Bado hakuna Promo Spin Token iliyotolewa.', 'No promo tokens issued yet.')}
                </p>
              ) : (
                <div className="divide-y divide-slate-100 max-h-[240px] overflow-y-auto">
                  {adminState.promoSpinTokens.slice(0, 20).map((pt) => (
                    <div key={pt.id} className="py-2 flex items-center justify-between gap-2 text-xs tabular-nums">
                      <div className="min-w-0">
                        <div className="font-bold text-royal-950 truncate">
                          <span className="font-mono">{pt.promoCode}</span> &middot; {pt.customerName}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {pt.customerPhone} &middot; {pt.sourceType} ({pt.sourceRef})
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono font-extrabold text-royal-950">
                          {formatTzs(pt.tokenAmountTzs)}
                        </div>
                        <div className={`text-[11px] font-bold ${pt.status === 'REDEEMED' ? 'text-emerald-700' : 'text-amber-700'}`}>
                          {pt.status === 'REDEEMED' ? pt.redeemedGroupLabel || 'REDEEMED' : 'AVAILABLE'}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Gift className="w-4 h-4 text-amber-600" />
                <h2 className="font-display text-base font-extrabold text-royal-950">
                  {t('Wateja Wachezaji Sana (Pointi za Uaminifu)', 'Player Loyalty Leaderboard')}
                </h2>
              </div>
              {!adminState || adminState.loyaltyLeaderboard.length === 0 ? (
                <p className="text-xs text-slate-500">{t('Bado hakuna takwimu za uaminifu.', 'No loyalty stats yet.')}</p>
              ) : (
                <div className="divide-y divide-slate-100 max-h-[240px] overflow-y-auto">
                  {adminState.loyaltyLeaderboard.map((p) => (
                    <div key={p.customerPhoneNorm} className="py-2 flex items-center justify-between text-xs tabular-nums">
                      <div>
                        <div className="font-bold text-royal-950">{p.customerName}</div>
                        <div className="font-mono text-slate-500">{p.customerPhone}</div>
                      </div>
                      <div className="text-right">
                        <div className="font-bold text-royal-950">
                          {p.totalPlays} plays &middot; {p.totalWins} wins
                        </div>
                        <div className="text-emerald-700 font-semibold">
                          Pts {p.loyaltyPoints}/{p.threshold} &middot; Free: {p.freeTokensAvailable}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: CUSTOMER CHAT MODERATION */}
      {tab === 'COMMUNITY' && (
        <PublicCommunityFeed
          staffAuthFetch={authFetch}
          canModerate={!isReadOnly}
          defaultAuthorName={user.name}
          embedded
        />
      )}
    </div>
  );
};
