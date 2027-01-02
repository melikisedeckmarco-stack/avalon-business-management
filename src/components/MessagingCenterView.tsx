import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Lock,
  Mail,
  MessageCircle,
  RefreshCw,
  Send,
  Settings2,
  ShieldAlert,
  Smartphone,
  Trash2,
} from 'lucide-react';
import type {
  MessageChannel,
  MessageOutboxItem,
  MessagingSettings,
} from '../hotspotAndMessagingTypes.ts';
import type { Branch, UserAccount } from '../types.ts';
import { formatDateTime, formatPhoneForSms, formatPhoneForWhatsApp } from '../utils/formatters.ts';
import { useLanguage } from '../i18n.tsx';
import {
  flushLocalOfflineOutbox,
  loadLocalOfflineOutbox,
  sendDirectMessage,
  type OfflineQueuedMessage,
} from '../utils/messagingClient.ts';
import { ContactPickerButton } from './ContactPickerButton.tsx';
import { WhatsAppBridgeCard } from './WhatsAppBridgeCard.tsx';
import { WakalaBridgeHubCard } from './WakalaBridgeHubCard.tsx';
import { ConfirmDeleteModal } from './ConfirmDeleteModal.tsx';

interface MessagingCenterViewProps {
  user: UserAccount;
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
  isOffline: boolean;
  branches?: Branch[];
  onOutboxUpdated?: () => void;
  onWakalaPosted?: () => void;
}

export const MessagingCenterView: React.FC<MessagingCenterViewProps> = ({
  user,
  authFetch,
  isOffline,
  branches = [],
  onOutboxUpdated,
  onWakalaPosted,
}) => {
  const { t } = useLanguage();
  const [settings, setSettings] = useState<MessagingSettings | null>(null);
  const [messages, setMessages] = useState<MessageOutboxItem[]>([]);
  const [counts, setCounts] = useState({ QUEUED: 0, SENT: 0, FAILED: 0, TOTAL: 0 });
  const [localOfflineQueue, setLocalOfflineQueue] = useState<OfflineQueuedMessage[]>(() =>
    loadLocalOfflineOutbox()
  );
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'QUEUED' | 'FAILED' | 'SENT'>(
    'ALL'
  );
  const [loading, setLoading] = useState(true);
  const [retryingAll, setRetryingAll] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(
    null
  );

  // Quick Direct Compose state
  const [composeChannel, setComposeChannel] = useState<MessageChannel>('EMAIL');
  const [composeRecipient, setComposeRecipient] = useState('');
  const [composeSubject, setComposeSubject] = useState(() => t('Taarifa kutoka AVALON', 'Update from AVALON'));
  const [composeBody, setComposeBody] = useState('');
  const [sendingCompose, setSendingCompose] = useState(false);

  // Owner settings form
  const [editEmail, setEditEmail] = useState('avalonpossystem@gmail.com');
  const [editPhone, setEditPhone] = useState('0613601119');
  const [editWhatsapp, setEditWhatsapp] = useState('0613601119');
  const [editAutoThankYou, setEditAutoThankYou] = useState(true);
  const [editThankYouTpl, setEditThankYouTpl] = useState('');
  const [editAutoSendPosReceipt, setEditAutoSendPosReceipt] = useState(true);
  const [editAutoReceiptChannel, setEditAutoReceiptChannel] = useState<'WHATSAPP' | 'SMS' | 'BOTH'>('WHATSAPP');
  const [editAutoEodReport, setEditAutoEodReport] = useState(false);
  const [editAutoEodHourEat, setEditAutoEodHourEat] = useState(21);
  const [editOwnerAlertPhone, setEditOwnerAlertPhone] = useState('0613601119');
  const [editAutoDebtReminder, setEditAutoDebtReminder] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [sendingEodNow, setSendingEodNow] = useState(false);
  const [revealedBridgeToken, setRevealedBridgeToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const canSend = user.role !== 'AUDITOR';
  const isOwner = user.role === 'OWNER';

  const loadState = useCallback(async () => {
    setLocalOfflineOutbox();
    if (isOffline) {
      setLoading(false);
      return;
    }
    try {
      const res = await authFetch('/api/messages/state');
      if (res.ok) {
        const data = (await res.json()) as {
          settings: MessagingSettings;
          messages: MessageOutboxItem[];
          counts: { QUEUED: number; SENT: number; FAILED: number; TOTAL: number };
        };
        setSettings(data.settings);
        setMessages(data.messages || []);
        setCounts(data.counts || { QUEUED: 0, SENT: 0, FAILED: 0, TOTAL: 0 });
        setEditEmail(data.settings.systemEmail);
        setEditPhone(data.settings.businessPhone);
        setEditWhatsapp(data.settings.businessWhatsapp);
        setEditAutoThankYou(data.settings.autoThankYouEnabled);
        setEditThankYouTpl(data.settings.thankYouTemplate);
        setEditAutoSendPosReceipt(data.settings.autoSendPosReceiptEnabled ?? true);
        setEditAutoReceiptChannel(data.settings.autoReceiptChannel || 'WHATSAPP');
        setEditAutoEodReport(Boolean(data.settings.autoEodReportEnabled));
        setEditAutoEodHourEat(
          typeof data.settings.autoEodReportHourEat === 'number'
            ? data.settings.autoEodReportHourEat
            : 21
        );
        setEditOwnerAlertPhone(data.settings.ownerAlertPhone || data.settings.businessPhone || '0613601119');
        setEditAutoDebtReminder(Boolean(data.settings.autoDebtReminderEnabled));
      }
    } catch {
      // Ignore transient network errors
    } finally {
      setLoading(false);
    }
  }, [authFetch, isOffline]);

  function setLocalOfflineOutbox() {
    setLocalOfflineQueue(loadLocalOfflineOutbox());
  }

  const outboxPollInFlightRef = useRef(false);

  const refreshOutboxOnly = useCallback(async () => {
    if (isOffline || outboxPollInFlightRef.current) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    outboxPollInFlightRef.current = true;
    try {
      const res = await authFetch('/api/messages/state');
      if (res.ok) {
        const data = (await res.json()) as {
          messages: MessageOutboxItem[];
          counts: { QUEUED: number; SENT: number; FAILED: number; TOTAL: number };
        };
        setMessages(data.messages || []);
        setCounts(data.counts || { QUEUED: 0, SENT: 0, FAILED: 0, TOTAL: 0 });
      }
    } catch {
      // Ignore transient network errors during background refresh
    } finally {
      outboxPollInFlightRef.current = false;
    }
  }, [authFetch, isOffline]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  useEffect(() => {
    if (isOffline || counts.QUEUED <= 0) return;
    const timer = window.setInterval(() => {
      void refreshOutboxOnly();
    }, 10_000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshOutboxOnly();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isOffline, counts.QUEUED, refreshOutboxOnly]);

  const handleWhatsAppStatusChange = useCallback((connected: boolean) => {
    setSettings((prev) => {
      if (!prev || prev.whatsappBridgeConnected === connected) return prev;
      return { ...prev, whatsappBridgeConnected: connected };
    });
  }, []);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Ignore
    }
  };

  const handleComposeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSend) return;
    setSendingCompose(true);
    setFeedback(null);
    const res = await sendDirectMessage(authFetch, isOffline, {
      channel: composeChannel,
      recipient: composeRecipient,
      subject: composeSubject,
      body: composeBody,
      messageKind: 'GENERAL',
    });
    setSendingCompose(false);
    setFeedback({ type: res.ok ? 'ok' : 'err', msg: res.notice });
    if (res.ok) {
      setComposeRecipient('');
      setComposeBody('');
      await loadState();
      onOutboxUpdated?.();
    }
  };

  const handleRetryAll = async () => {
    if (isOffline) return;
    setRetryingAll(true);
    setFeedback(null);
    try {
      if (localOfflineQueue.length > 0) {
        await flushLocalOfflineOutbox(authFetch);
      }
      const res = await authFetch('/api/messages/retry-all', { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as {
        processed?: number;
        sent?: number;
        messages?: MessageOutboxItem[];
        counts?: { QUEUED: number; SENT: number; FAILED: number; TOTAL: number };
      };
      if (res.ok) {
        if (data.messages) setMessages(data.messages);
        if (data.counts) setCounts(data.counts);
        setLocalOfflineOutbox();
        setFeedback({
          type: 'ok',
          msg: t(
            `Foleni imekaguliwa: jumbe ${data.sent ?? 0} zimetumwa moja kwa moja.`,
            `Queue processed: ${data.sent ?? 0} message(s) sent directly.`
          ),
        });
        onOutboxUpdated?.();
      }
    } finally {
      setRetryingAll(false);
    }
  };

  const handleRetrySingle = async (item: MessageOutboxItem) => {
    if (isOffline) return;
    const res = await authFetch(`/api/messages/${item.id}/retry`, { method: 'POST' });
    if (res.ok) {
      await loadState();
      onOutboxUpdated?.();
    }
  };

  const handleMarkSent = async (item: MessageOutboxItem) => {
    if (!canSend || isOffline) return;
    const res = await authFetch(`/api/messages/${item.id}/mark-sent`, {
      method: 'POST',
    });
    if (res.ok) {
      await loadState();
      onOutboxUpdated?.();
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || isOffline) return;
    setSavingSettings(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/messages/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          systemEmail: editEmail.trim(),
          businessPhone: editPhone.trim(),
          businessWhatsapp: editWhatsapp.trim(),
          autoThankYouEnabled: editAutoThankYou,
          thankYouTemplate: editThankYouTpl.trim(),
          autoSendPosReceiptEnabled: editAutoSendPosReceipt,
          autoReceiptChannel: editAutoReceiptChannel,
          autoEodReportEnabled: editAutoEodReport,
          autoEodReportHourEat: editAutoEodHourEat,
          ownerAlertPhone: editOwnerAlertPhone.trim(),
          autoDebtReminderEnabled: editAutoDebtReminder,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        settings?: MessagingSettings;
        error?: string;
      };
      if (!res.ok || !data.settings) {
        setFeedback({
          type: 'err',
          msg: data.error || t('Imeshindwa kuhifadhi mipangilio ya mawasiliano.', 'Failed to save messaging settings.'),
        });
        return;
      }
      setSettings(data.settings);
      setFeedback({
        type: 'ok',
        msg: t(
          'Mipangilio ya mawasiliano, utumaji otomatiki wa risiti, na ripoti ya kufunga siku imehifadhiwa.',
          'Messaging, automatic receipt dispatch, and End-of-Day report settings saved.'
        ),
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSendEodNow = async () => {
    if (!isOwner || isOffline || sendingEodNow) return;
    setSendingEodNow(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/messages/eod-report/send-now', {
        method: 'POST',
        body: JSON.stringify({
          channel: editAutoReceiptChannel,
          recipient: editOwnerAlertPhone.trim() || editPhone.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        dateStr?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setFeedback({
          type: 'err',
          msg: data.error || t('Imeshindwa kutuma ripoti ya kufunga siku.', 'Failed to dispatch End-of-Day Z-Report.'),
        });
        return;
      }
      setFeedback({
        type: 'ok',
        msg: t(
          `Ripoti ya Kufunga Siku (${data.dateStr || ''}) imetumwa/kuwekwa foleni kwenda ${editOwnerAlertPhone.trim() || editPhone.trim()} (${editAutoReceiptChannel}).`,
          `End-of-Day Z-Report (${data.dateStr || ''}) sent/queued to ${editOwnerAlertPhone.trim() || editPhone.trim()} (${editAutoReceiptChannel}).`
        ),
      });
      await loadState();
      onOutboxUpdated?.();
    } finally {
      setSendingEodNow(false);
    }
  };

  const [showBridgePinModal, setShowBridgePinModal] = useState(false);
  const [bridgePinInput, setBridgePinInput] = useState('');
  const [bridgePinError, setBridgePinError] = useState<string | null>(null);
  const [rotatingBridgeToken, setRotatingBridgeToken] = useState(false);

  const openBridgePinChallenge = () => {
    if (!isOwner || isOffline) return;
    setBridgePinInput('');
    setBridgePinError(null);
    setShowBridgePinModal(true);
  };

  const handleGenerateBridgeToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || isOffline) return;
    if (!bridgePinInput.trim()) {
      setBridgePinError(t('Weka PIN / Msimbo wa Mmiliki kwanza.', 'Enter Owner PIN / access code first.'));
      return;
    }
    setRotatingBridgeToken(true);
    setBridgePinError(null);
    try {
      const res = await authFetch('/api/messages/device-bridge-token', {
        method: 'POST',
        body: JSON.stringify({ accessCode: bridgePinInput }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        bridgeToken?: string;
        error?: string;
      };
      if (!res.ok || !data.bridgeToken) {
        setBridgePinError(
          data.error ||
            t('PIN ya Mmiliki si sahihi. Token haijabadilishwa.', 'Invalid Owner PIN. Token was NOT changed.')
        );
        return;
      }
      setRevealedBridgeToken(data.bridgeToken);
      setBridgePinInput('');
      setShowBridgePinModal(false);
      setFeedback({
        type: 'ok',
        msg: t(
          'SIM Bridge Token mpya imetengenezwa! Ihifadhi na uiweke kwenye Automate.',
          'New SIM Bridge Token generated! Copy and update Automate on your phones.'
        ),
      });
      await loadState();
    } finally {
      setRotatingBridgeToken(false);
    }
  };

  const [pendingDeleteMsg, setPendingDeleteMsg] = useState<MessageOutboxItem | null>(null);
  const [deletingMsg, setDeletingMsg] = useState(false);
  const [selectedMsgIds, setSelectedMsgIds] = useState<string[]>([]);
  const [confirmBulkDeleteMsgs, setConfirmBulkDeleteMsgs] = useState(false);

  const handleConfirmDeleteMsg = async () => {
    if (!isOwner || isOffline || !pendingDeleteMsg) return;
    setDeletingMsg(true);
    try {
      const res = await authFetch(`/api/messages/${pendingDeleteMsg.id}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setFeedback({
          type: 'err',
          msg: data.error || t('Imeshindikana kufuta ujumbe.', 'Could not delete message.'),
        });
        return;
      }
      setMessages((prev) => prev.filter((m) => m.id !== pendingDeleteMsg.id));
      setSelectedMsgIds((prev) => prev.filter((id) => id !== pendingDeleteMsg.id));
      setFeedback({
        type: 'ok',
        msg: t('Ujumbe umefutwa kwenye foleni.', 'Message deleted from outbox.'),
      });
      setPendingDeleteMsg(null);
      onOutboxUpdated?.();
    } finally {
      setDeletingMsg(false);
    }
  };

  const filteredMessages = messages.filter((m) =>
    statusFilter === 'ALL' ? true : m.status === statusFilter
  );

  const filteredMsgIdSet = new Set(filteredMessages.map((m) => m.id));
  const selectedVisibleMsgIds = selectedMsgIds.filter((id) => filteredMsgIdSet.has(id));
  const allVisibleMsgsSelected =
    filteredMessages.length > 0 && selectedVisibleMsgIds.length === filteredMessages.length;
  const sentVisibleIds = filteredMessages.filter((m) => m.status === 'SENT').map((m) => m.id);

  const toggleMsgSelected = (id: string) => {
    setSelectedMsgIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleConfirmBulkDeleteMsgs = async () => {
    if (!isOwner || isOffline || selectedVisibleMsgIds.length === 0) return;
    setDeletingMsg(true);
    try {
      const res = await authFetch('/api/messages/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids: selectedVisibleMsgIds }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        deletedCount?: number;
        counts?: { QUEUED: number; SENT: number; FAILED: number; TOTAL: number };
        error?: string;
      };
      if (!res.ok) {
        setFeedback({
          type: 'err',
          msg: data.error || t('Imeshindikana kufuta jumbe zilizochaguliwa.', 'Could not delete selected messages.'),
        });
        return;
      }
      const deletedSet = new Set(selectedVisibleMsgIds);
      setMessages((prev) => prev.filter((m) => !deletedSet.has(m.id)));
      setSelectedMsgIds((prev) => prev.filter((id) => !deletedSet.has(id)));
      if (data.counts) {
        setCounts(data.counts);
      }
      setConfirmBulkDeleteMsgs(false);
      setFeedback({
        type: 'ok',
        msg: t(
          `Jumbe ${data.deletedCount ?? selectedVisibleMsgIds.length} zimefutwa kwa pamoja.`,
          `Deleted ${data.deletedCount ?? selectedVisibleMsgIds.length} selected message(s).`
        ),
      });
      onOutboxUpdated?.();
    } finally {
      setDeletingMsg(false);
    }
  };

  const originUrl = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-amber-700">
            {t('MAWASILIANO YA MOJA KWA MOJA & FOLENI', 'AVALON DIRECT COMMUNICATIONS & OUTBOX')}
          </p>
          <h1 className="font-display text-2xl font-bold text-royal-950 mt-0.5">
            {t('Kituo cha Ujumbe, Email & Risiti (0613601119)', 'Messaging, Email & Receipts Center (0613601119)')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            {t('Tuma Email moja kwa moja kupitia ', 'Send emails directly via ')}
            <span className="font-mono font-semibold text-royal-950">
              {settings?.systemEmail || 'avalonpossystem@gmail.com'}
            </span>{' '}
            {t('na SMS/WhatsApp kupitia ', 'and SMS/WhatsApp via ')}
            <span className="font-mono font-semibold text-royal-950">
              {settings?.businessPhone || '0613601119'}
            </span>
            {t(
              '. Jumbe zisizotumwa zinahifadhiwa hapa hadi mtandao au bundle lirudi.',
              '. Unsent messages are queued here until internet or airtime returns.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          <ContactPickerButton
            authFetch={authFetch}
            userRole={user.role}
            variant="manage"
            label={t('Contacts / Google', 'Contacts / Google')}
            onSelect={
              canSend
                ? (c) => {
                    if (composeChannel === 'EMAIL') {
                      if (c.email) {
                        setComposeRecipient(c.email);
                      } else if (c.phone) {
                        setComposeChannel('WHATSAPP');
                        setComposeRecipient(c.phone);
                      }
                    } else if (c.phone) {
                      setComposeRecipient(c.phone);
                    } else if (c.email) {
                      setComposeChannel('EMAIL');
                      setComposeRecipient(c.email);
                    }
                  }
                : undefined
            }
            className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-royal-950 inline-flex items-center gap-1.5 cursor-pointer"
          />
          <button
            type="button"
            disabled={isOffline || retryingAll}
            onClick={() => void handleRetryAll()}
            className="min-h-[42px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-royal-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${retryingAll ? 'animate-spin' : ''}`} />
            <span>
              {t('Tuma Foleni Zote', 'Send All Queued')} ({counts.QUEUED + counts.FAILED + localOfflineQueue.length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => void loadState()}
            className="min-h-[42px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-royal-950 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t('Onyesha Upya', 'Refresh')}</span>
          </button>
        </div>
      </div>

      {/* Status KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>{t('Foleni (Server + Simu)', 'Queued (Server + Device)')}</span>
            <Smartphone className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-royal-950 tabular-nums">
            {counts.QUEUED + localOfflineQueue.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {localOfflineQueue.length > 0
              ? t(
                  `${localOfflineQueue.length} bado zipo kwenye kifaa hiki`,
                  `${localOfflineQueue.length} still stored on this device`
                )
              : t('Zinasubiri kutumwa / SIM Bridge', 'Waiting to send / SIM Bridge')}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>{t('Zilizotumwa', 'Sent')}</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-emerald-700 tabular-nums">
            {counts.SENT}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">{t('Imethibitishwa zimefika', 'Confirmed delivered')}</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>{t('Zilizoshindwa (Haina Bundle/Net)', 'Failed (No Bundle/Net)')}</span>
            <Mail className="w-4 h-4 text-red-600" />
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-red-700 tabular-nums">
            {counts.FAILED}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">{t('Zimehifadhiwa ili zisitoweke', 'Saved safely for retry')}</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>{t('Hali ya Gmail Direct', 'Gmail Direct Status')}</span>
            <Mail className="w-4 h-4 text-royal-800" />
          </div>
          <div
            className={`mt-1.5 font-display text-sm font-bold ${
              settings?.smtpConfigured ? 'text-emerald-700' : 'text-amber-800'
            }`}
          >
            {settings?.smtpConfigured ? t('SMTP TAYARI', 'SMTP READY') : t('INAHITAJI APP PASS (.env)', 'NEEDS APP PASS (.env)')}
          </div>
          <div className="text-[11px] text-slate-500 truncate mt-0.5">
            {settings?.systemEmail || 'avalonpossystem@gmail.com'}
          </div>
        </div>
      </div>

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

      {isOwner && (
        <WhatsAppBridgeCard
          authFetch={authFetch}
          isOffline={isOffline}
          onStatusChange={handleWhatsAppStatusChange}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Direct Compose Form */}
        {canSend && (
          <form
            onSubmit={handleComposeSubmit}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-4 self-start"
          >
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <Send className="w-4 h-4 text-royal-900" />
              <h2 className="font-display text-base font-bold text-royal-950">
                {t('Tuma Ujumbe Moja kwa Moja', 'Send Direct Message')}
              </h2>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(['EMAIL', 'SMS', 'WHATSAPP'] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setComposeChannel(ch)}
                  className={`min-h-[40px] rounded-xl border text-xs font-bold cursor-pointer ${
                    composeChannel === ch
                      ? 'bg-royal-900 border-royal-900 text-white'
                      : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  {ch}
                </button>
              ))}
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-semibold text-slate-700">
                  {composeChannel === 'EMAIL'
                    ? t('Email ya Mpokeaji *', 'Recipient Email *')
                    : t('Namba ya Simu ya Mpokeaji *', 'Recipient Phone Number *')}
                </label>
                <ContactPickerButton
                  authFetch={authFetch}
                  userRole={user.role}
                  preferredChannel={composeChannel === 'EMAIL' ? 'EMAIL' : 'PHONE'}
                  label={t('Chagua Contact', 'Pick Contact')}
                  onSelect={(c) => {
                    if (composeChannel === 'EMAIL') {
                      if (c.email) {
                        setComposeRecipient(c.email);
                      } else if (c.phone) {
                        setComposeChannel('WHATSAPP');
                        setComposeRecipient(c.phone);
                        setFeedback({
                          type: 'ok',
                          msg: t(
                            `${c.name} hana email, imebadilishwa kwenda WhatsApp (${c.phone}).`,
                            `${c.name} has no email; switched to WhatsApp (${c.phone}).`
                          ),
                        });
                      }
                    } else if (c.phone) {
                      setComposeRecipient(c.phone);
                    } else if (c.email) {
                      setComposeChannel('EMAIL');
                      setComposeRecipient(c.email);
                      setFeedback({
                        type: 'ok',
                        msg: t(
                          `${c.name} hana namba ya simu, imebadilishwa kwenda Email (${c.email}).`,
                          `${c.name} has no phone number; switched to Email (${c.email}).`
                        ),
                      });
                    }
                  }}
                />
              </div>
              <input
                type={composeChannel === 'EMAIL' ? 'email' : 'tel'}
                required
                value={composeRecipient}
                onChange={(e) => setComposeRecipient(e.target.value)}
                placeholder={composeChannel === 'EMAIL' ? t('mteja@gmail.com', 'customer@gmail.com') : '07XXXXXXXX'}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs font-mono"
              />
            </div>

            {composeChannel === 'EMAIL' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Kichwa cha Email (Subject)', 'Email Subject')}
                </label>
                <input
                  type="text"
                  value={composeSubject}
                  onChange={(e) => setComposeSubject(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('Ujumbe *', 'Message *')}
              </label>
              <textarea
                rows={4}
                required
                value={composeBody}
                onChange={(e) => setComposeBody(e.target.value)}
                placeholder={t(
                  'Andika ujumbe wa risiti, shukrani au taarifa ya mteja...',
                  'Write a receipt, thank-you note, or customer update...'
                )}
                className="w-full p-3 rounded-xl border border-slate-300 text-xs"
              />
            </div>

            <button
              type="submit"
              disabled={sendingCompose}
              className="w-full min-h-[44px] rounded-xl bg-royal-900 hover:bg-royal-800 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Send className="w-4 h-4 text-amber-400" />
              <span>
                {sendingCompose
                  ? t('Inatuma...', 'Sending...')
                  : t(`Tuma ${composeChannel} Moja kwa Moja`, `Send ${composeChannel} Directly`)}
              </span>
            </button>
          </form>
        )}

        {/* Outbox Queue List */}
        <section
          className={`${
            canSend ? 'lg:col-span-7' : 'lg:col-span-12'
          } bg-white border border-slate-200 rounded-2xl p-5 space-y-4`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <h2 className="font-display text-base font-bold text-royal-950">
              {t('Foleni ya Ujumbe (Outbox History)', 'Message Queue (Outbox History)')}
            </h2>
            <div className="flex flex-wrap gap-1.5">
              {(['ALL', 'QUEUED', 'FAILED', 'SENT'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    statusFilter === st
                      ? 'bg-royal-900 text-white'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {st === 'ALL'
                    ? t('ZOTE', 'ALL')
                    : st === 'QUEUED'
                    ? t('FOLENI', 'QUEUED')
                    : st === 'FAILED'
                    ? t('ZIMESHINDWA', 'FAILED')
                    : t('ZIMETUMWA', 'SENT')}
                </button>
              ))}
            </div>
          </div>

          {localOfflineQueue.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
              <div className="font-bold">
                {t(
                  `Jumbe ${localOfflineQueue.length} zilizohifadhiwa kwenye kifaa hiki (Offline):`,
                  `${localOfflineQueue.length} message(s) stored on this device (Offline):`
                )}
              </div>
              <div className="text-[11px]">
                {t(
                  'Zitasukumwa kwenda server kiotomatiki simu ikipata intaneti au ukibonyeza "Tuma Foleni Zote".',
                  'They will sync to the server automatically when internet returns or when you click "Send All Queued".'
                )}
              </div>
            </div>
          )}

          {isOwner && !isOffline && filteredMessages.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-2 font-bold text-royal-950 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={allVisibleMsgsSelected}
                    onChange={() =>
                      setSelectedMsgIds(
                        allVisibleMsgsSelected ? [] : filteredMessages.map((m) => m.id)
                      )
                    }
                    className="w-4 h-4 accent-royal-900 rounded cursor-pointer"
                  />
                  <span>
                    {allVisibleMsgsSelected
                      ? t(`Ondoa Alama Zote (${filteredMessages.length})`, `Unmark All (${filteredMessages.length})`)
                      : t(`Mark Zote (${filteredMessages.length})`, `Mark All (${filteredMessages.length})`)}
                  </span>
                </label>

                {statusFilter === 'ALL' && sentVisibleIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedMsgIds(sentVisibleIds)}
                    className="px-2.5 py-1 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-bold cursor-pointer"
                  >
                    {t(`Mark Zilizotumwa (${sentVisibleIds.length})`, `Mark Sent (${sentVisibleIds.length})`)}
                  </button>
                )}
              </div>

              {selectedVisibleMsgIds.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-amber-900 bg-amber-100 px-2 py-0.5 rounded-md tabular-nums">
                    {t(`Zimechaguliwa: ${selectedVisibleMsgIds.length}`, `Selected: ${selectedVisibleMsgIds.length}`)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedMsgIds([])}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-semibold cursor-pointer"
                  >
                    {t('Ondoa Alama', 'Clear')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmBulkDeleteMsgs(true)}
                    className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {t(
                        `Futa Zilizochaguliwa (${selectedVisibleMsgIds.length})`,
                        `Delete Selected (${selectedVisibleMsgIds.length})`
                      )}
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}

          {filteredMessages.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              {t('Hakuna jumbe kwenye foleni hii bado.', 'No messages in this queue yet.')}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto pr-1">
              {filteredMessages.map((m) => {
                const isMsgSelected = selectedVisibleMsgIds.includes(m.id);
                return (
                <div
                  key={m.id}
                  className={`py-3 px-2 -mx-2 rounded-lg space-y-1.5 text-xs transition-colors ${
                    isMsgSelected ? 'bg-amber-50/70' : ''
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {isOwner && !isOffline && (
                        <input
                          type="checkbox"
                          aria-label={`Mark ${m.recipient}`}
                          checked={isMsgSelected}
                          onChange={() => toggleMsgSelected(m.id)}
                          className="w-4 h-4 accent-royal-900 rounded cursor-pointer shrink-0"
                        />
                      )}
                      <span className="font-mono font-bold px-2 py-0.5 rounded bg-slate-100 text-royal-950">
                        {m.channel}
                      </span>
                      <span className="font-semibold text-royal-950">{m.recipient}</span>
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded ${
                          m.status === 'SENT'
                            ? 'bg-emerald-100 text-emerald-800'
                            : m.status === 'FAILED'
                            ? 'bg-red-100 text-red-800'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {m.status === 'SENT'
                          ? t('IMETUMWA', 'SENT')
                          : m.status === 'FAILED'
                          ? t('IMESHINDWA', 'FAILED')
                          : t('FOLENI', 'QUEUED')}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-slate-400">
                        {formatDateTime(m.sentAt || m.createdAt)}
                      </span>
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => setPendingDeleteMsg(m)}
                          title={t('Futa ujumbe huu (Owner pekee)', 'Delete message (Owner only)')}
                          className="w-7 h-7 rounded-lg border border-slate-200 hover:bg-red-50 hover:border-red-200 text-slate-400 hover:text-red-700 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-slate-600 whitespace-pre-line line-clamp-3">{m.body}</p>
                  {m.lastError && m.status !== 'SENT' && (
                    <div className="text-[11px] text-amber-800 bg-amber-50/70 px-2.5 py-1 rounded">
                      {m.lastError}
                    </div>
                  )}
                  {m.status !== 'SENT' && canSend && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleRetrySingle(m)}
                        className="min-h-[32px] px-2.5 rounded-lg bg-royal-900 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        {t('Jaribu Kutuma', 'Retry Send')}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleMarkSent(m)}
                        className="min-h-[32px] px-2.5 rounded-lg border border-emerald-200 text-emerald-800 text-[11px] font-semibold cursor-pointer"
                      >
                        {t('Weka Imetumwa', 'Mark as Sent')}
                      </button>
                      {m.channel === 'SMS' && (
                        <a
                          href={`sms:${formatPhoneForSms(m.recipient)}?body=${encodeURIComponent(
                            m.body
                          )}`}
                          onClick={() => void handleMarkSent(m)}
                          className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
                        >
                          <Smartphone className="w-3 h-3" />
                          <span>{t('Fungua SMS SIM', 'Open SMS SIM')}</span>
                        </a>
                      )}
                      {m.channel === 'WHATSAPP' && (
                        <a
                          href={`https://wa.me/${formatPhoneForWhatsApp(
                            m.recipient
                          )}?text=${encodeURIComponent(m.body)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => void handleMarkSent(m)}
                          className="min-h-[32px] px-2.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 text-[11px] font-semibold inline-flex items-center gap-1"
                        >
                          <MessageCircle className="w-3 h-3" />
                          <span>{t('Fungua WhatsApp', 'Open WhatsApp')}</span>
                        </a>
                      )}
                    </div>
                  )}
                </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Owner Settings & SIM 0613601119 Bridge */}
      {isOwner && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form
            onSubmit={handleSaveSettings}
            className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4"
          >
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <Settings2 className="w-4 h-4 text-royal-900" />
              <h2 className="font-display text-base font-bold text-royal-950">
                {t('Mipangilio ya Mawasiliano ya Kampuni', 'Company Messaging Settings')}
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">
                  {t('Email ya Mfumo (Mtumaji Direct)', 'System Email (Direct Sender)')}
                </label>
                <input
                  type="email"
                  required
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {t('Namba ya Simu ya Biashara (SMS SIM)', 'Business Phone Number (SMS SIM)')}
                </label>
                <input
                  type="tel"
                  required
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {t('Namba ya WhatsApp Business', 'WhatsApp Business Number')}
                </label>
                <input
                  type="tel"
                  required
                  value={editWhatsapp}
                  onChange={(e) => setEditWhatsapp(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={editAutoThankYou}
                onChange={(e) => setEditAutoThankYou(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>
                {t(
                  'Tuma ujumbe wa SHUKRANI kiotomatiki kwa mteja baada ya risiti',
                  'Automatically send THANK YOU message to customer after receipt'
                )}
              </span>
            </label>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('Kiolezo cha Ujumbe wa Shukrani', 'Thank-You Message Template')} ({'{customer}'}, {'{ref}'}, {'{amount}'})
              </label>
              <textarea
                rows={3}
                value={editThankYouTpl}
                onChange={(e) => setEditThankYouTpl(e.target.value)}
                className="w-full p-3 rounded-xl border border-slate-300 text-xs"
              />
            </div>

            {/* Automatic Dispatch & Scheduler Section */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3 text-xs">
              <div className="font-bold text-royal-950">
                {t('Utumaji wa Otomatiki (Auto-Send Risiti, Ripoti ya Siku & Madeni)', 'Automation (Auto Receipts, Daily Z-Report & Overdue Debts)')}
              </div>

              <label className="flex items-center gap-2 font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editAutoSendPosReceipt}
                  onChange={(e) => setEditAutoSendPosReceipt(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>
                  {t(
                    'Tuma risiti ya mauzo (POS) kiotomatiki mteja akijazwa namba ya simu',
                    'Automatically dispatch POS receipt when customer phone is provided'
                  )}
                </span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {t('Njia ya Kutuma Otomatiki', 'Auto-Dispatch Channel')}
                  </label>
                  <select
                    value={editAutoReceiptChannel}
                    onChange={(e) =>
                      setEditAutoReceiptChannel(e.target.value as 'WHATSAPP' | 'SMS' | 'BOTH')
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                  >
                    <option value="WHATSAPP">WhatsApp Bridge</option>
                    <option value="SMS">SMS (SIM Bridge / Webhook)</option>
                    <option value="BOTH">{t('Zote Mbili (WhatsApp + SMS)', 'Both (WhatsApp + SMS)')}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {t('Namba ya Mmiliki Kupokea Ripoti (EOD)', 'Owner Phone for Daily Report')}
                  </label>
                  <input
                    type="tel"
                    value={editOwnerAlertPhone}
                    onChange={(e) => setEditOwnerAlertPhone(e.target.value)}
                    placeholder="0613601119"
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center pt-1">
                <label className="flex items-center gap-2 font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editAutoEodReport}
                    onChange={(e) => setEditAutoEodReport(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>
                    {t(
                      'Tuma Ripoti ya Kufunga Siku (EOD Z-Report) kila siku',
                      'Auto-send consolidated Daily EOD Z-Report'
                    )}
                  </span>
                </label>

                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-600">{t('Saa (EAT):', 'Hour (EAT):')}</span>
                  <select
                    disabled={!editAutoEodReport}
                    value={editAutoEodHourEat}
                    onChange={(e) => setEditAutoEodHourEat(Number(e.target.value))}
                    className="flex-1 h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono disabled:bg-slate-100"
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, '0')}:00 EAT
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editAutoDebtReminder}
                  onChange={(e) => setEditAutoDebtReminder(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>
                  {t(
                    'Tuma ukumbusho wa madeni yaliyochelewa kiotomatiki (mara 1 kila saa 72)',
                    'Auto-remind overdue credit customers daily (72h cooldown per customer)'
                  )}
                </span>
              </label>

              {settings?.lastEodSentDateEat && (
                <div className="text-[11px] text-slate-500">
                  {t('Ripoti ya mwisho ya siku ilitumwa:', 'Last EOD Z-Report sent:')}{' '}
                  <strong className="font-mono">{settings.lastEodSentDateEat}</strong>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="submit"
                disabled={savingSettings}
                className="min-h-[42px] px-5 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-bold cursor-pointer"
              >
                {savingSettings ? t('Inahifadhi...', 'Saving...') : t('Hifadhi Mipangilio', 'Save Settings')}
              </button>

              <button
                type="button"
                disabled={isOffline || sendingEodNow}
                onClick={() => void handleSendEodNow()}
                className="min-h-[42px] px-4 rounded-xl bg-royal-900 hover:bg-royal-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5 text-amber-400" />
                <span>
                  {sendingEodNow
                    ? t('Inatuma Ripoti...', 'Sending EOD...')
                    : t('Tuma Ripoti ya Siku Sasa (EOD)', 'Send EOD Z-Report Now')}
                </span>
              </button>
            </div>
          </form>

          <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <Smartphone className="w-4 h-4 text-royal-900" />
              <h2 className="font-display text-base font-bold text-royal-950">
                {t(
                  `Unganisha SIM ya Android (${editPhone}) — Kukatwa Gharama za Bundle Moja kwa Moja`,
                  `Connect Android SIM (${editPhone}) — Send via Your SIM Bundle Automatically`
                )}
              </h2>
            </div>

            <div className="text-xs text-slate-600 space-y-2 leading-relaxed">
              <p>
                {t(
                  `Ili AVALON itume SMS moja kwa moja kupitia laini yako ya ${editPhone} na makato yatoke kwenye salio/bundle la simu yako (bila kufungua popup ya SMS kila wakati):`,
                  `To let AVALON send SMS directly through your ${editPhone} SIM using your phone bundle (without opening the SMS popup every time):`
                )}
              </p>
              <ol className="list-decimal list-inside space-y-1">
                <li>
                  {t('Weka app ya ', 'Install ')}
                  <strong>Automate (LlamaLab — Free)</strong>
                  {t(
                    ` kwenye simu yenye laini ya ${editPhone}.`,
                    ` on the Android phone holding SIM ${editPhone}.`
                  )}
                </li>
                <li>
                  {t(
                    'Tengeneza au tumia Bridge Token yako hapa chini (inafanya kazi na Automate blocks 8 — bure milele, na unaweza ku-export flow .flo kwa simu zingine).',
                    'Generate or reuse your Bridge Token below (works with the free 8-block Automate flow, and you can export the .flo file to other phones).'
                  )}
                </li>
                <li>
                  {t(
                    `Automate inahitaji internet ndogo (< 1–3 MB/siku) kuuliza SMS kila sekunde 15, na hutumia bundle la SMS la ${editPhone} kutuma. Internet ikikata, Block 8 (Catch failure) huilinda isisimame.`,
                    `Automate uses minimal data (< 1–3 MB/day) to check SMS every 15 seconds, and sends through ${editPhone}'s SMS bundle. Block 8 (Catch failure) keeps it running through brief network drops.`
                  )}
                </li>
              </ol>
            </div>

            <button
              type="button"
              onClick={openBridgePinChallenge}
              className="min-h-[42px] px-4 rounded-xl bg-royal-900 hover:bg-royal-800 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5 text-amber-400" />
              <KeyRound className="w-4 h-4 text-amber-400" />
              <span>{t('Tengeneza / Badili SIM Bridge Token (Inahitaji PIN)', 'Generate / Rotate SIM Bridge Token (PIN Protected)')}</span>
            </button>

            {revealedBridgeToken && (
              <div className="rounded-xl bg-amber-50 border border-amber-300 p-3.5 space-y-2.5 text-xs">
                <div className="font-bold text-amber-950">
                  {t('Android SIM Bridge Token (Hifadhi mara moja):', 'Android SIM Bridge Token (Save immediately):')}
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 bg-white border border-amber-200 px-2.5 py-1.5 rounded font-mono text-[11px] break-all">
                    {revealedBridgeToken}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyText('btok', revealedBridgeToken)}
                    className="min-h-[34px] px-2.5 rounded-lg bg-royal-900 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedKey === 'btok' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{t('Nakili', 'Copy')}</span>
                  </button>
                </div>
                <div className="space-y-2 text-[11px] font-mono text-slate-700 bg-white/85 p-2.5 rounded border border-amber-200">
                  {(
                    [
                      {
                        key: 'pullUrl',
                        label: t(
                          'Block 2 — Vuta SMS (Method: GET • fx IMEZIMWA / ina mstari • Save response: resp):',
                          'Block 2 — Pull SMS (Method: GET • fx OFF / crossed out • Save response: resp):'
                        ),
                        url: `${originUrl}/api/messages/device-pull?token=${revealedBridgeToken}&channel=SMS`,
                      },
                      {
                        key: 'ackUrl',
                        label: t(
                          'Block 6 — Thibitisha Imetumwa (Method: GET • fx IMEWASHWA / bluu):',
                          'Block 6 — Confirm Sent (Method: GET • fx ON / blue):'
                        ),
                        url: `"${originUrl}/api/messages/device-ack?token=${revealedBridgeToken}&status=SENT&id=" ++ data["id"]`,
                      },
                    ] as const
                  ).map((item) => (
                    <div key={item.key} className="space-y-1 pt-1.5 first:pt-0 border-t first:border-t-0 border-amber-100">
                      <div className="font-sans font-semibold text-royal-950">{item.label}</div>
                      <div className="flex items-center gap-2">
                        <code className="flex-1 break-all">{item.url}</code>
                        <button
                          type="button"
                          onClick={() => void copyText(item.key, item.url)}
                          className="shrink-0 min-h-[30px] px-2.5 rounded-lg bg-royal-900 text-white font-sans text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          {copiedKey === item.key ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{t('Nakili', 'Copy')}</span>
                        </button>
                      </div>
                    </div>
                  ))}
                  <p className="font-sans text-[11px] text-slate-600 pt-1.5 border-t border-amber-100">
                    {t(
                      'Copy na paste moja kwa moja — hakuna marekebisho yanayohitajika! Kwenye simu zenye line 2, iache Subscription id ya Block 5 tupu na uchague line ya SMS kuwa default kwenye Settings za simu.',
                      'Copy and paste directly — no edits needed! On dual-SIM phones, leave Block 5 Subscription id blank and set the SMS SIM as default in phone Settings.'
                    )}
                  </p>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {(user.role === 'OWNER' || user.role === 'MANAGER') && (
        <WakalaBridgeHubCard
          user={user}
          authFetch={authFetch}
          isOffline={isOffline}
          branches={branches}
          revealedBridgeToken={revealedBridgeToken}
          originUrl={originUrl}
          onDataChanged={onWakalaPosted}
        />
      )}

      <ConfirmDeleteModal
        isOpen={Boolean(pendingDeleteMsg) || confirmBulkDeleteMsgs}
        itemLabel={
          confirmBulkDeleteMsgs
            ? t(
                `Jumbe ${selectedVisibleMsgIds.length} zilizochaguliwa kwenye Outbox`,
                `${selectedVisibleMsgIds.length} selected outbox message(s)`
              )
            : pendingDeleteMsg
            ? `${pendingDeleteMsg.channel} -> ${pendingDeleteMsg.recipient}`
            : ''
        }
        isDeleting={deletingMsg}
        onCancel={() => {
          setPendingDeleteMsg(null);
          setConfirmBulkDeleteMsgs(false);
        }}
        onConfirm={() => {
          if (confirmBulkDeleteMsgs) {
            void handleConfirmBulkDeleteMsgs();
          } else {
            void handleConfirmDeleteMsg();
          }
        }}
      />

      {showBridgePinModal && (
        <div
          className="fixed inset-0 z-50 bg-royal-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleGenerateBridgeToken(e)}
            className="bg-white rounded-2xl max-w-md w-full p-5 sm:p-6 shadow-2xl space-y-4 border border-slate-200"
          >
            <div className="flex items-start gap-3 pb-3 border-b border-slate-100">
              <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="font-display font-bold text-royal-950 text-base">
                  {t('Uthibitisho wa PIN ya Mmiliki', 'Owner PIN Confirmation Required')}
                </h3>
                <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                  {t(
                    'Tahadhari: Kubadilisha Bridge Token kutafuta Token ya zamani na simu za Automate zitaacha kuwasiliana mpaka uziwekee Token mpya. Weka PIN / msimbo wako wa Mmiliki kuendelea.',
                    'Warning: Rotating the Bridge Token invalidates the previous token until Automate phones are updated. Enter your Owner PIN / access code to continue.'
                  )}
                </p>
              </div>
            </div>

            {bridgePinError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-900">
                {bridgePinError}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('PIN / Msimbo wa Mmiliki *', 'Owner PIN / Access Code *')}
              </label>
              <input
                type="password"
                autoFocus
                required
                autoComplete="off"
                value={bridgePinInput}
                onChange={(e) => setBridgePinInput(e.target.value)}
                placeholder={t('Weka PIN yako hapa...', 'Enter Owner PIN...')}
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-royal-900/20 focus:border-royal-900"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={rotatingBridgeToken}
                onClick={() => {
                  setShowBridgePinModal(false);
                  setBridgePinInput('');
                  setBridgePinError(null);
                }}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={rotatingBridgeToken}
                className="min-h-[40px] px-4 rounded-xl bg-royal-900 hover:bg-royal-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                <span>
                  {rotatingBridgeToken
                    ? t('Inahakiki...', 'Verifying...')
                    : t('Thibitisha & Badili Token', 'Verify & Rotate Token')}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
