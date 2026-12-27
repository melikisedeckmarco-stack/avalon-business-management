import fs from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import QRCode from 'qrcode';
import {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeWASocket,
  useMultiFileAuthState,
  type WASocket,
} from '@whiskeysockets/baileys';
import { resolveDbPath } from '../db/sqliteStore.ts';
import type { WhatsAppBridgeState, WhatsAppBridgeStatus } from '../hotspotAndMessagingTypes.ts';

const MAX_PER_MINUTE = 18;
const MAX_PER_HOUR = 150;
const MIN_SEND_GAP_MS = 3200;

const silentLogger = pino({ level: 'silent' });

let sock: WASocket | null = null;
let bridgeState: WhatsAppBridgeState = 'DISCONNECTED';
let currentQrDataUrl: string | null = null;
let connectedPhone: string | null = null;
let connectedName: string | null = null;
let lastError: string | null = null;
let lastConnectedAt: string | null = null;
let lastSentAt: string | null = null;

let connectPromise: Promise<void> | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempt = 0;
let manualStopRequested = false;

let cachedBaileysVersion: [number, number, number] | null = null;
let cachedVersionFetchedAt = 0;

let lastSendFinishedAt = 0;
let sendChain: Promise<unknown> = Promise.resolve();
let sentTimestamps: number[] = [];

let onConnectedHandler: (() => void) | null = null;

export function setWhatsAppOnConnectedHandler(cb: () => void): void {
  onConnectedHandler = cb;
}

function resolveWhatsAppAuthDir(): string {
  const override = (process.env.AVALON_WHATSAPP_AUTH_DIR || '').trim();
  if (override && path.isAbsolute(override)) {
    return path.resolve(override);
  }
  const dbDir = path.dirname(resolveDbPath());
  return path.join(dbDir, 'whatsapp-auth');
}

function ensureAuthDir(): string {
  const dir = resolveWhatsAppAuthDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function hasSavedCredentials(): boolean {
  try {
    const credsPath = path.join(resolveWhatsAppAuthDir(), 'creds.json');
    if (!fs.existsSync(credsPath)) return false;
    const raw = fs.readFileSync(credsPath, 'utf8');
    if (!raw || raw.length < 20) return false;
    const parsed = JSON.parse(raw) as { registered?: boolean; me?: { id?: string } };
    return Boolean(parsed?.me?.id || parsed?.registered);
  } catch {
    return false;
  }
}

function clearSavedCredentials(): void {
  try {
    const dir = resolveWhatsAppAuthDir();
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    // Ignore cleanup errors
  }
}

function pruneSentTimestamps(now = Date.now()): void {
  const oneHourAgo = now - 60 * 60 * 1000;
  sentTimestamps = sentTimestamps.filter((ts) => ts > oneHourAgo);
}

function extractPhoneFromJid(jid: string | undefined): string | null {
  if (!jid) return null;
  const beforeAt = jid.split('@')[0] || '';
  const cleanDigits = beforeAt.split(':')[0].replace(/\D/g, '');
  if (!cleanDigits) return null;
  return `+${cleanDigits}`;
}

export function normalizeTzPhoneDigits(rawPhone: string): string {
  const digits = rawPhone.replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('255') && digits.length >= 12) return digits;
  if (digits.startsWith('0') && digits.length === 10) return `255${digits.slice(1)}`;
  if (digits.length === 9 && (digits.startsWith('6') || digits.startsWith('7'))) {
    return `255${digits}`;
  }
  return digits;
}

export function isWhatsAppBridgeConnected(): boolean {
  return bridgeState === 'CONNECTED' && sock !== null;
}

export function getWhatsAppBridgeStatus(): WhatsAppBridgeStatus {
  pruneSentTimestamps();
  return {
    state: bridgeState,
    connectedPhone,
    connectedName,
    qrDataUrl: bridgeState === 'QR_READY' ? currentQrDataUrl : null,
    hasSavedSession: hasSavedCredentials(),
    sentCountHour: sentTimestamps.length,
    maxPerHour: MAX_PER_HOUR,
    lastError,
    lastConnectedAt,
    lastSentAt,
  };
}

function clearReconnectTimer(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect(): void {
  if (manualStopRequested) return;
  if (reconnectTimer) return;
  reconnectAttempt += 1;
  const delayMs = Math.min(60_000, 4_000 * Math.pow(1.7, Math.min(reconnectAttempt - 1, 5)));
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (!manualStopRequested && (hasSavedCredentials() || bridgeState === 'QR_READY')) {
      void startWhatsAppBridge();
    }
  }, Math.round(delayMs));
  if (typeof reconnectTimer.unref === 'function') {
    reconnectTimer.unref();
  }
}

function closeActiveSocket(): void {
  if (sock) {
    try {
      sock.ev.removeAllListeners('connection.update');
      sock.ev.removeAllListeners('creds.update');
      sock.end(undefined);
    } catch {
      // Ignore close error
    }
    sock = null;
  }
}

async function resolveWaVersion(): Promise<[number, number, number] | undefined> {
  const now = Date.now();
  if (cachedBaileysVersion && now - cachedVersionFetchedAt < 12 * 60 * 60 * 1000) {
    return cachedBaileysVersion;
  }
  try {
    const info = await fetchLatestBaileysVersion();
    if (info && Array.isArray(info.version) && info.version.length === 3) {
      cachedBaileysVersion = info.version as [number, number, number];
      cachedVersionFetchedAt = now;
      return cachedBaileysVersion;
    }
  } catch {
    // Fall back to library default version
  }
  return cachedBaileysVersion || undefined;
}

export async function startWhatsAppBridge(options: { resetSession?: boolean } = {}): Promise<WhatsAppBridgeStatus> {
  clearReconnectTimer();
  manualStopRequested = false;

  if (options.resetSession) {
    closeActiveSocket();
    clearSavedCredentials();
    currentQrDataUrl = null;
    connectedPhone = null;
    connectedName = null;
    lastError = null;
    reconnectAttempt = 0;
  }

  if (bridgeState === 'CONNECTED' && sock) {
    return getWhatsAppBridgeStatus();
  }

  if (connectPromise) {
    return getWhatsAppBridgeStatus();
  }

  connectPromise = (async () => {
    try {
      closeActiveSocket();
      bridgeState = 'CONNECTING';
      lastError = null;

      const authDir = ensureAuthDir();
      const { state, saveCreds } = await useMultiFileAuthState(authDir);
      const version = await resolveWaVersion();

      const socket = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        logger: silentLogger,
        browser: Browsers.ubuntu('AVALON POS'),
        printQRInTerminal: false,
        syncFullHistory: false,
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false,
        defaultQueryTimeoutMs: 25_000,
        connectTimeoutMs: 25_000,
        keepAliveIntervalMs: 25_000,
      });

      sock = socket;

      socket.ev.on('creds.update', () => {
        void saveCreds().catch(() => {
          // Ignore transient write error
        });
      });

      socket.ev.on('connection.update', (update) => {
        void (async () => {
          const { connection, lastDisconnect, qr } = update;

          if (qr) {
            try {
              currentQrDataUrl = await QRCode.toDataURL(qr, {
                width: 280,
                margin: 2,
                color: {
                  dark: '#0B1A33',
                  light: '#FFFFFF',
                },
              });
              bridgeState = 'QR_READY';
              lastError = null;
            } catch {
              lastError = 'Imeshindikana kutengeneza picha ya QR.';
              bridgeState = 'ERROR';
            }
          }

          if (connection === 'open') {
            reconnectAttempt = 0;
            currentQrDataUrl = null;
            bridgeState = 'CONNECTED';
            lastError = null;
            lastConnectedAt = new Date().toISOString();
            connectedPhone = extractPhoneFromJid(socket.user?.id);
            connectedName = socket.user?.name || null;
            if (onConnectedHandler) {
              try {
                onConnectedHandler();
              } catch {
                // Ignore callback error
              }
            }
          }

          if (connection === 'close') {
            const statusCode = (
              lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
            )?.output?.statusCode;
            const isLoggedOut = statusCode === DisconnectReason.loggedOut;

            if (sock === socket) {
              sock = null;
            }

            if (manualStopRequested) {
              bridgeState = 'DISCONNECTED';
              currentQrDataUrl = null;
              return;
            }

            if (isLoggedOut) {
              clearSavedCredentials();
              currentQrDataUrl = null;
              connectedPhone = null;
              connectedName = null;
              bridgeState = 'LOGGED_OUT';
              lastError = 'WhatsApp imetenganishwa kutoka kwenye simu. Scan QR upya.';
              return;
            }

            // If user clicked connect to scan QR and QR expired without pairing, retry cleanly
            if (statusCode === DisconnectReason.restartRequired) {
              lastError = null;
              reconnectAttempt = 0;
              void startWhatsAppBridge();
              return;
            }

            bridgeState = 'DISCONNECTED';
            lastError = `Muunganisho umekatika (code ${statusCode || 'network'}). Inajaribu tena...`;
            scheduleReconnect();
          }
        })();
      });
    } catch (err) {
      bridgeState = 'ERROR';
      lastError =
        err instanceof Error
          ? err.message.slice(0, 180)
          : 'Hitilafu ya kuanzisha WhatsApp bridge.';
      scheduleReconnect();
    } finally {
      connectPromise = null;
    }
  })();

  await connectPromise;
  return getWhatsAppBridgeStatus();
}

export async function disconnectWhatsAppBridge(clearSession = true): Promise<WhatsAppBridgeStatus> {
  manualStopRequested = true;
  clearReconnectTimer();

  const active = sock;
  sock = null;
  if (active) {
    try {
      if (clearSession && bridgeState === 'CONNECTED') {
        await active.logout().catch(() => {});
      }
    } catch {
      // Ignore logout failure
    }
    try {
      active.ev.removeAllListeners('connection.update');
      active.ev.removeAllListeners('creds.update');
      active.end(undefined);
    } catch {
      // Ignore end error
    }
  }

  if (clearSession) {
    clearSavedCredentials();
    connectedPhone = null;
    connectedName = null;
  }
  currentQrDataUrl = null;
  bridgeState = 'DISCONNECTED';
  lastError = null;
  reconnectAttempt = 0;

  return getWhatsAppBridgeStatus();
}

/**
 * Lazy-boot: Only connects automatically on server start if the Owner
 * previously scanned the QR code and saved credentials exist on disk.
 * Keeps RAM usage at 0 MB until the feature is actually paired.
 */
export function bootWhatsAppBridgeIfPaired(): void {
  if (hasSavedCredentials()) {
    void startWhatsAppBridge().catch(() => {
      // Never crash server startup if WhatsApp is unreachable
    });
  }
}

export async function sendWhatsAppTextViaBridge(
  rawPhone: string,
  text: string
): Promise<{ ok: true; messageId: string } | { ok: false; error: string; retryable: boolean }> {
  const digits = normalizeTzPhoneDigits(rawPhone);
  if (!digits || digits.length < 9 || digits.length > 15) {
    return {
      ok: false,
      error: `Namba ya WhatsApp si sahihi: ${rawPhone}`,
      retryable: false,
    };
  }
  const cleanText = text.trim();
  if (!cleanText) {
    return { ok: false, error: 'Ujumbe wa WhatsApp hauna maandishi.', retryable: false };
  }

  const run = sendChain.then(async (): Promise<
    { ok: true; messageId: string } | { ok: false; error: string; retryable: boolean }
  > => {
    if (!sock || bridgeState !== 'CONNECTED') {
      return {
        ok: false,
        error: 'WhatsApp haijaunganishwa (Scan QR kwanza).',
        retryable: true,
      };
    }

    const now = Date.now();
    pruneSentTimestamps(now);
    const oneMinAgo = now - 60_000;
    const recentMinuteCount = sentTimestamps.filter((ts) => ts > oneMinAgo).length;
    if (recentMinuteCount >= MAX_PER_MINUTE || sentTimestamps.length >= MAX_PER_HOUR) {
      return {
        ok: false,
        error: 'Kikomo cha usalama cha kutuma kimefikiwa. Ujumbe utatumwa baada ya dakika chache.',
        retryable: true,
      };
    }

    // Gentle human-like pacing to reduce ban risk
    const elapsed = now - lastSendFinishedAt;
    if (lastSendFinishedAt > 0 && elapsed < MIN_SEND_GAP_MS) {
      const waitMs = MIN_SEND_GAP_MS - elapsed + Math.floor(Math.random() * 1400);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }

    const active = sock;
    if (!active || bridgeState !== 'CONNECTED') {
      return {
        ok: false,
        error: 'WhatsApp imekatika ghafla. Ujumbe utabaki foleni.',
        retryable: true,
      };
    }

    try {
      const jidCandidate = `${digits}@s.whatsapp.net`;
      let targetJid = jidCandidate;
      try {
        const lookup = await active.onWhatsApp(digits);
        if (Array.isArray(lookup) && lookup.length > 0) {
          if (!lookup[0].exists) {
            return {
              ok: false,
              error: `Namba +${digits} haisomeki kuwa na WhatsApp.`,
              retryable: false,
            };
          }
          if (lookup[0].jid) {
            targetJid = lookup[0].jid;
          }
        }
      } catch {
        // Proceed with standard JID if lookup transiently fails
      }

      const sent = await active.sendMessage(targetJid, { text: cleanText });
      lastSendFinishedAt = Date.now();
      sentTimestamps.push(lastSendFinishedAt);
      lastSentAt = new Date(lastSendFinishedAt).toISOString();
      return { ok: true, messageId: sent?.key?.id || '' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Hitilafu ya kutuma WhatsApp.';
      return {
        ok: false,
        error: msg.slice(0, 180),
        retryable: true,
      };
    }
  });

  // Never let a rejected promise poison the serialized queue
  sendChain = run.catch(() => {});
  return run;
}

export interface WhatsAppMediaAttachment {
  base64: string;
  mimeType: 'image/png' | 'image/jpeg' | 'application/pdf';
  fileName: string;
}

const ALLOWED_MEDIA_MIMES = new Set(['image/png', 'image/jpeg', 'application/pdf']);
const MAX_MEDIA_BYTES = 2_600_000; // ~2.5 MB decoded cap

function sanitizeMediaFileName(raw: string, mimeType: string): string {
  const ext =
    mimeType === 'application/pdf' ? '.pdf' : mimeType === 'image/jpeg' ? '.jpg' : '.png';
  const cleaned = String(raw || 'AVALON-RISITI')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/\.+/g, '.')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (!cleaned) return `AVALON-RISITI${ext}`;
  return cleaned.toLowerCase().endsWith(ext) ? cleaned : `${cleaned}${ext}`;
}

export async function sendWhatsAppMediaViaBridge(
  rawPhone: string,
  caption: string,
  media: WhatsAppMediaAttachment
): Promise<{ ok: true; messageId: string } | { ok: false; error: string; retryable: boolean }> {
  const digits = normalizeTzPhoneDigits(rawPhone);
  if (!digits || digits.length < 9 || digits.length > 15) {
    return {
      ok: false,
      error: `Namba ya WhatsApp si sahihi: ${rawPhone}`,
      retryable: false,
    };
  }
  if (!ALLOWED_MEDIA_MIMES.has(media.mimeType)) {
    return { ok: false, error: 'Aina ya faili hairuhusiwi (PNG, JPG au PDF pekee).', retryable: false };
  }
  const cleanB64 = String(media.base64 || '')
    .replace(/^data:[^;]+;base64,/, '')
    .replace(/\s+/g, '');
  if (!cleanB64 || !/^[A-Za-z0-9+/=]+$/.test(cleanB64)) {
    return { ok: false, error: 'Data ya picha/PDF si sahihi.', retryable: false };
  }
  const buffer = Buffer.from(cleanB64, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_MEDIA_BYTES) {
    return { ok: false, error: 'Ukubwa wa picha/PDF unazidi kikomo (2.5MB).', retryable: false };
  }
  const safeFileName = sanitizeMediaFileName(media.fileName, media.mimeType);
  const cleanCaption = caption.trim().slice(0, 1000);

  const run = sendChain.then(async (): Promise<
    { ok: true; messageId: string } | { ok: false; error: string; retryable: boolean }
  > => {
    if (!sock || bridgeState !== 'CONNECTED') {
      return {
        ok: false,
        error: 'WhatsApp haijaunganishwa (Scan QR kwanza).',
        retryable: true,
      };
    }

    const now = Date.now();
    pruneSentTimestamps(now);
    const oneMinAgo = now - 60_000;
    const recentMinuteCount = sentTimestamps.filter((ts) => ts > oneMinAgo).length;
    if (recentMinuteCount >= MAX_PER_MINUTE || sentTimestamps.length >= MAX_PER_HOUR) {
      return {
        ok: false,
        error: 'Kikomo cha usalama cha kutuma kimefikiwa. Jaribu tena baada ya dakika chache.',
        retryable: true,
      };
    }

    const elapsed = now - lastSendFinishedAt;
    if (lastSendFinishedAt > 0 && elapsed < MIN_SEND_GAP_MS) {
      const waitMs = MIN_SEND_GAP_MS - elapsed + Math.floor(Math.random() * 1400);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }

    const active = sock;
    if (!active || bridgeState !== 'CONNECTED') {
      return {
        ok: false,
        error: 'WhatsApp imekatika ghafla.',
        retryable: true,
      };
    }

    try {
      let targetJid = `${digits}@s.whatsapp.net`;
      try {
        const lookup = await active.onWhatsApp(digits);
        if (Array.isArray(lookup) && lookup.length > 0) {
          if (!lookup[0].exists) {
            return {
              ok: false,
              error: `Namba +${digits} haisomeki kuwa na WhatsApp.`,
              retryable: false,
            };
          }
          if (lookup[0].jid) targetJid = lookup[0].jid;
        }
      } catch {
        // Proceed with standard JID if lookup transiently fails
      }

      const content =
        media.mimeType === 'application/pdf'
          ? {
              document: buffer,
              mimetype: 'application/pdf',
              fileName: safeFileName,
              caption: cleanCaption,
            }
          : {
              image: buffer,
              mimetype: media.mimeType,
              caption: cleanCaption,
            };

      const sent = await active.sendMessage(targetJid, content);
      lastSendFinishedAt = Date.now();
      sentTimestamps.push(lastSendFinishedAt);
      lastSentAt = new Date(lastSendFinishedAt).toISOString();
      return { ok: true, messageId: sent?.key?.id || '' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Hitilafu ya kutuma picha/PDF WhatsApp.';
      return {
        ok: false,
        error: msg.slice(0, 180),
        retryable: true,
      };
    }
  });

  sendChain = run.catch(() => {});
  return run;
}
