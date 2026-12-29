import type { MessageChannel, MessageOutboxItem } from '../hotspotAndMessagingTypes.ts';

export const OFFLINE_MSG_QUEUE_KEY = 'avalon_offline_msg_outbox_v1';

export interface OfflineQueuedMessage {
  id: string;
  channel: MessageChannel;
  recipient: string;
  subject: string;
  body: string;
  relatedEntityType?: string;
  relatedEntityId?: string;
  messageKind?: MessageOutboxItem['messageKind'];
  alsoQueueThankYou?: boolean;
  customerName?: string;
  amountLabel?: string;
  receiptRef?: string;
  createdAt: string;
}

export function loadLocalOfflineOutbox(): OfflineQueuedMessage[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(OFFLINE_MSG_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineQueuedMessage[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalOfflineOutbox(items: OfflineQueuedMessage[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(OFFLINE_MSG_QUEUE_KEY, JSON.stringify(items.slice(0, 100)));
  } catch {
    // Ignore storage quota issues
  }
}

export function enqueueLocalOfflineMessage(
  item: Omit<OfflineQueuedMessage, 'id' | 'createdAt'>
): OfflineQueuedMessage {
  const entry: OfflineQueuedMessage = {
    ...item,
    id: `offmsg-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    createdAt: new Date().toISOString(),
  };
  const next = [entry, ...loadLocalOfflineOutbox()];
  saveLocalOfflineOutbox(next);
  return entry;
}

export interface DirectMessagePayload {
  channel: MessageChannel;
  recipient: string;
  subject?: string;
  body: string;
  relatedEntityType?: string;
  relatedEntityId?: string;
  messageKind?: MessageOutboxItem['messageKind'];
  alsoQueueThankYou?: boolean;
  customerName?: string;
  amountLabel?: string;
  receiptRef?: string;
  // Optional receipt/document attachment (PNG/JPG receipt image for Email & WhatsApp)
  mediaBase64?: string;
  mediaMimeType?: 'image/png' | 'image/jpeg' | 'application/pdf';
  mediaFileName?: string;
}

export interface DirectMessageResult {
  ok: boolean;
  mode: 'SENT' | 'SERVER_QUEUED' | 'BROWSER_OFFLINE_QUEUED' | 'ERROR';
  notice: string;
  serverItem?: MessageOutboxItem;
  thankYouItem?: MessageOutboxItem | null;
}

export async function sendDirectMessage(
  authFetch: (url: string, options?: RequestInit) => Promise<Response>,
  isOffline: boolean,
  payload: DirectMessagePayload
): Promise<DirectMessageResult> {
  const recipient = payload.recipient.trim();
  const body = payload.body.trim();
  if (!recipient || !body) {
    return {
      ok: false,
      mode: 'ERROR',
      notice: 'Tafadhali weka namba ya simu au barua pepe ya mpokeaji kwanza.',
    };
  }
  if (payload.channel === 'EMAIL' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    return {
      ok: false,
      mode: 'ERROR',
      notice: 'Anwani ya barua pepe (Email) si sahihi.',
    };
  }

  const queueLocally = () => {
    enqueueLocalOfflineMessage({
      channel: payload.channel,
      recipient,
      subject: payload.subject || 'AVALON Business System',
      body,
      relatedEntityType: payload.relatedEntityType,
      relatedEntityId: payload.relatedEntityId,
      messageKind: payload.messageKind || 'RECEIPT',
      alsoQueueThankYou: payload.alsoQueueThankYou,
      customerName: payload.customerName,
      amountLabel: payload.amountLabel,
      receiptRef: payload.receiptRef,
    });
    return {
      ok: true,
      mode: 'BROWSER_OFFLINE_QUEUED' as const,
      notice:
        'Ujumbe umehifadhiwa kwenye foleni ya kifaa (Offline Outbox) — utatumwa kiotomatiki ukirudi mtandaoni.',
    };
  };

  if (isOffline) {
    return queueLocally();
  }

  try {
    const res = await authFetch('/api/messages/send', {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        recipient,
        body,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      message?: MessageOutboxItem;
      thankYouMessage?: MessageOutboxItem | null;
      mediaSent?: boolean;
      error?: string;
    };
    if (!res.ok || !data.message) {
      if (res.status >= 400 && res.status < 500) {
        return {
          ok: false,
          mode: 'ERROR',
          notice: data.error || 'Imeshindikana kutuma ujumbe.',
        };
      }
      return queueLocally();
    }

    if (data.message.status === 'SENT') {
      const tySuffix = data.thankYouMessage
        ? data.thankYouMessage.status === 'SENT'
          ? ' + ujumbe wa asante umetumwa.'
          : ' + ujumbe wa asante upo foleni.'
        : '';
      const mediaSuffix = data.mediaSent
        ? ` (${payload.mediaMimeType === 'application/pdf' ? 'PDF' : 'Picha PNG yenye Muhuri wa AVALON'})`
        : '';
      return {
        ok: true,
        mode: 'SENT',
        notice: `${payload.channel}${mediaSuffix} imetumwa moja kwa moja kwa ${recipient}${tySuffix}`,
        serverItem: data.message,
        thankYouItem: data.thankYouMessage,
      };
    }

    return {
      ok: true,
      mode: 'SERVER_QUEUED',
      notice:
        data.message.lastError ||
        `${payload.channel} imehifadhiwa kwenye Server Outbox (${recipient}) — itatumwa kiotomatiki mara tu njia/bundle itakapokuwa tayari.`,
      serverItem: data.message,
      thankYouItem: data.thankYouMessage,
    };
  } catch {
    return queueLocally();
  }
}

export async function flushLocalOfflineOutbox(
  authFetch: (url: string, options?: RequestInit) => Promise<Response>
): Promise<{ flushed: number; remaining: number }> {
  const current = loadLocalOfflineOutbox();
  if (current.length === 0) return { flushed: 0, remaining: 0 };
  try {
    const res = await authFetch('/api/messages/sync-offline', {
      method: 'POST',
      body: JSON.stringify({ items: current }),
    });
    if (!res.ok) return { flushed: 0, remaining: current.length };
    const data = (await res.json().catch(() => ({}))) as { synced?: number };
    saveLocalOfflineOutbox([]);
    return { flushed: data.synced ?? current.length, remaining: 0 };
  } catch {
    return { flushed: 0, remaining: current.length };
  }
}
