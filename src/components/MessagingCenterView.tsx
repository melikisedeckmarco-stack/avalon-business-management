import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Mail,
  MessageCircle,
  RefreshCw,
  Send,
  Settings2,
  Smartphone,
} from 'lucide-react';
import type {
  MessageChannel,
  MessageOutboxItem,
  MessagingSettings,
} from '../hotspotAndMessagingTypes.ts';
import type { UserAccount } from '../types.ts';
import { formatDateTime, formatPhoneForSms, formatPhoneForWhatsApp } from '../utils/formatters.ts';
import {
  flushLocalOfflineOutbox,
  loadLocalOfflineOutbox,
  sendDirectMessage,
  type OfflineQueuedMessage,
} from '../utils/messagingClient.ts';

interface MessagingCenterViewProps {
  user: UserAccount;
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
  isOffline: boolean;
  onOutboxUpdated?: () => void;
}

export const MessagingCenterView: React.FC<MessagingCenterViewProps> = ({
  user,
  authFetch,
  isOffline,
  onOutboxUpdated,
}) => {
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
  const [composeSubject, setComposeSubject] = useState('Taarifa kutoka AVALON');
  const [composeBody, setComposeBody] = useState('');
  const [sendingCompose, setSendingCompose] = useState(false);

  // Owner settings form
  const [editEmail, setEditEmail] = useState('avalonpossystem@gmail.com');
  const [editPhone, setEditPhone] = useState('0613601119');
  const [editWhatsapp, setEditWhatsapp] = useState('0613601119');
  const [editAutoThankYou, setEditAutoThankYou] = useState(true);
  const [editThankYouTpl, setEditThankYouTpl] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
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

  useEffect(() => {
    void loadState();
  }, [loadState]);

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
          msg: `Foleni imekaguliwa: jumbe ${data.sent ?? 0} zimetumwa moja kwa moja.`,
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
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        settings?: MessagingSettings;
        error?: string;
      };
      if (!res.ok || !data.settings) {
        setFeedback({
          type: 'err',
          msg: data.error || 'Imeshindwa kuhifadhi mipangilio ya mawasiliano.',
        });
        return;
      }
      setSettings(data.settings);
      setFeedback({
        type: 'ok',
        msg: 'Mipangilio ya Email (avalonpossystem@gmail.com), Simu (0613601119), na ujumbe wa shukrani imehifadhiwa.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleGenerateBridgeToken = async () => {
    if (!isOwner || isOffline) return;
    const res = await authFetch('/api/messages/device-bridge-token', {
      method: 'POST',
    });
    const data = (await res.json().catch(() => ({}))) as { bridgeToken?: string };
    if (res.ok && data.bridgeToken) {
      setRevealedBridgeToken(data.bridgeToken);
      await loadState();
    }
  };

  const filteredMessages = messages.filter((m) =>
    statusFilter === 'ALL' ? true : m.status === statusFilter
  );

  const originUrl = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-amber-700">
            AVALON DIRECT COMMUNICATIONS &amp; OUTBOX
          </p>
          <h1 className="font-display text-2xl font-bold text-royal-950 mt-0.5">
            Kituo cha Ujumbe, Email &amp; Risiti (0613601119)
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            Tuma Email moja kwa moja kupitia{' '}
            <span className="font-mono font-semibold text-royal-950">
              {settings?.systemEmail || 'avalonpossystem@gmail.com'}
            </span>{' '}
            na SMS/WhatsApp kupitia{' '}
            <span className="font-mono font-semibold text-royal-950">
              {settings?.businessPhone || '0613601119'}
            </span>
            . Jumbe zisizotumwa zinahifadhiwa hapa hadi mtandao au bundle lirudi.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          <button
            type="button"
            disabled={isOffline || retryingAll}
            onClick={() => void handleRetryAll()}
            className="min-h-[42px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-royal-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${retryingAll ? 'animate-spin' : ''}`} />
            <span>Tuma Foleni Zote ({counts.QUEUED + counts.FAILED + localOfflineQueue.length})</span>
          </button>
          <button
            type="button"
            onClick={() => void loadState()}
            className="min-h-[42px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-royal-950 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Status KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>Foleni (Server + Simu)</span>
            <Smartphone className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-royal-950 tabular-nums">
            {counts.QUEUED + localOfflineQueue.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {localOfflineQueue.length > 0
              ? `${localOfflineQueue.length} bado zipo kwenye kifaa hiki`
              : 'Zinasubiri kutumwa / SIM Bridge'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>Zilizotumwa</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-emerald-700 tabular-nums">
            {counts.SENT}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Imethibitishwa zimefika</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>Zilizoshindwa (Haina Bundle/Net)</span>
            <Mail className="w-4 h-4 text-red-600" />
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-red-700 tabular-nums">
            {counts.FAILED}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Zimehifadhiwa ili zisitoweke</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>Hali ya Gmail Direct</span>
            <Mail className="w-4 h-4 text-royal-800" />
          </div>
          <div
            className={`mt-1.5 font-display text-sm font-bold ${
              settings?.smtpConfigured ? 'text-emerald-700' : 'text-amber-800'
            }`}
          >
            {settings?.smtpConfigured ? 'SMTP TAYARI' : 'INAHTAJI APP PASS (.env)'}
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
                Tuma Ujumbe Moja kwa Moja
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
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {composeChannel === 'EMAIL' ? 'Email ya Mpokeaji *' : 'Namba ya Simu ya Mpokeaji *'}
              </label>
              <input
                type={composeChannel === 'EMAIL' ? 'email' : 'tel'}
                required
                value={composeRecipient}
                onChange={(e) => setComposeRecipient(e.target.value)}
                placeholder={composeChannel === 'EMAIL' ? 'mteja@gmail.com' : '07XXXXXXXX'}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs font-mono"
              />
            </div>

            {composeChannel === 'EMAIL' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Kichwa cha Email (Subject)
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
                Ujumbe *
              </label>
              <textarea
                rows={4}
                required
                value={composeBody}
                onChange={(e) => setComposeBody(e.target.value)}
                placeholder="Andika ujumbe wa risiti, shukrani au taarifa ya mteja..."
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
                  ? 'Inatuma...'
                  : `Tuma ${composeChannel} Moja kwa Moja`}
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
              Foleni ya Ujumbe (Outbox History)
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
                  {st}
                </button>
              ))}
            </div>
          </div>

          {localOfflineQueue.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
              <div className="font-bold">
                Jumbe {localOfflineQueue.length} zilizohifadhiwa kwenye kifaa hiki (Offline):
              </div>
              <div className="text-[11px]">
                Zitasukumwa kwenda server kiotomatiki simu ikipata intaneti au ukibonyeza &quot;Tuma Foleni Zote&quot;.
              </div>
            </div>
          )}

          {filteredMessages.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              Hakuna jumbe kwenye foleni hii bado.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto pr-1">
              {filteredMessages.map((m) => (
                <div key={m.id} className="py-3 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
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
                        {m.status}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-400">
                      {formatDateTime(m.sentAt || m.createdAt)}
                    </span>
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
                        Jaribu Kutuma
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleMarkSent(m)}
                        className="min-h-[32px] px-2.5 rounded-lg border border-emerald-200 text-emerald-800 text-[11px] font-semibold cursor-pointer"
                      >
                        Weka Imetumwa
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
                          <span>Fungua SMS SIM</span>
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
                          <span>Fungua WhatsApp</span>
                        </a>
                      )}
                    </div>
                  )}
                </div>
              ))}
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
                Mipangilio ya Mawasiliano ya Kampuni
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">
                  System Email (Mtumaji Direct)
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
                  Namba ya Simu ya Biashara (SMS SIM)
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
                  Namba ya WhatsApp Business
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
              <span>Tuma ujumbe wa SHUKRANI kiotomatiki kwa mteja baada ya risiti</span>
            </label>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Kiolezo cha Ujumbe wa Shukrani ({'{customer}'}, {'{ref}'}, {'{amount}'})
              </label>
              <textarea
                rows={3}
                value={editThankYouTpl}
                onChange={(e) => setEditThankYouTpl(e.target.value)}
                className="w-full p-3 rounded-xl border border-slate-300 text-xs"
              />
            </div>

            <button
              type="submit"
              disabled={savingSettings}
              className="min-h-[42px] px-5 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-bold cursor-pointer"
            >
              {savingSettings ? 'Inahifadhi...' : 'Hifadhi Mipangilio'}
            </button>
          </form>

          <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <Smartphone className="w-4 h-4 text-royal-900" />
              <h2 className="font-display text-base font-bold text-royal-950">
                Unganisha SIM ya Android ({editPhone}) — Kukatwa Gharama za Bundle Moja kwa Moja
              </h2>
            </div>

            <div className="text-xs text-slate-600 space-y-2 leading-relaxed">
              <p>
                Ili AVALON itume SMS moja kwa moja kupitia laini yako ya{' '}
                <strong>{editPhone}</strong> na makato yatoke kwenye salio/bundle la simu yako
                (bila kufungua popup ya SMS kila wakati):
              </p>
              <ol className="list-decimal list-inside space-y-1">
                <li>
                  Weka app ya <strong>MacroDroid (Free)</strong> kwenye simu yenye laini ya{' '}
                  {editPhone}.
                </li>
                <li>
                  Tengeneza Bridge Token hapa chini kupata viungo 4 rahisi vya maandishi (bila
                  kuhitaji JSON Parse).
                </li>
                <li>
                  Macro itakagua SMS kila sekunde 30, itatuma moja kwa moja kupitia{' '}
                  {editPhone}, na ikikosa bundle ujumbe unabaki foleni!
                </li>
              </ol>
            </div>

            <button
              type="button"
              onClick={() => void handleGenerateBridgeToken()}
              className="min-h-[42px] px-4 rounded-xl bg-royal-900 hover:bg-royal-800 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <KeyRound className="w-4 h-4 text-amber-400" />
              <span>Tengeneza / Badili SIM Bridge Token</span>
            </button>

            {revealedBridgeToken && (
              <div className="rounded-xl bg-amber-50 border border-amber-300 p-3.5 space-y-2.5 text-xs">
                <div className="font-bold text-amber-950">
                  Android SIM Bridge Token (Hifadhi mara moja):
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
                    <span>Copy</span>
                  </button>
                </div>
                <div className="space-y-2 text-[11px] font-mono text-slate-700 bg-white/85 p-2.5 rounded border border-amber-200">
                  {(
                    [
                      {
                        key: 'idUrl',
                        label: 'Link 1 (Action 1 - Pata ID -> weka kwenye msg_id):',
                        url: `${originUrl}/api/messages/device-pull?token=${revealedBridgeToken}&channel=SMS&field=id`,
                      },
                      {
                        key: 'toUrl',
                        label: 'Link 2 (Action 3 - Pata Namba -> weka kwenye msg_to):',
                        url: `${originUrl}/api/messages/device-pull?token=${revealedBridgeToken}&id=[lv=msg_id]&field=to`,
                      },
                      {
                        key: 'bodyUrl',
                        label: 'Link 3 (Action 4 - Pata Ujumbe -> weka kwenye msg_body):',
                        url: `${originUrl}/api/messages/device-pull?token=${revealedBridgeToken}&id=[lv=msg_id]&field=body`,
                      },
                      {
                        key: 'ackUrl',
                        label: 'Link 4 (Action 6 - Thibitisha Imetumwa):',
                        url: `${originUrl}/api/messages/device-ack?token=${revealedBridgeToken}&id=[lv=msg_id]&status=SENT`,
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
                          <span>Copy</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
