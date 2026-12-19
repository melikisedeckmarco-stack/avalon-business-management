import dns from 'node:dns/promises';
import net from 'node:net';
import type express from 'express';
import nodemailer, { type Transporter } from 'nodemailer';
import {
  appendMoneyAuditDirect,
  createHotspotSession,
  expireDueHotspotSessions,
  extendHotspotSession,
  getOutboxCounts,
  getMessagingSettingsRow,
  listHotspotPlans,
  listHotspotRouters,
  listHotspotSessions,
  listHotspotSessionsForRouterSync,
  listOutboxMessages,
  markHotspotSessionsRouterSynced,
  pullQueuedMessagesForDevice,
  revokeHotspotSession,
  rotateDeviceBridgeToken,
  updateMessagingSettingsRow,
  updateOutboxMessageStatus,
  upsertHotspotPlan,
  upsertHotspotRouter,
  verifyDeviceBridgeToken,
  verifyHotspotRouterToken,
  deleteHotspotSession,
  deleteHotspotPlan,
  deleteHotspotRouter,
  deleteOutboxMessage,
  deleteSavedContact,
  enqueueOutboxMessage,
  listUnifiedContacts,
  upsertContactsBatch,
} from '../db/sqliteStore.ts';
import type {
  HotspotRouterType,
  HotspotSession,
  MessageChannel,
  MessageOutboxItem,
  MessagingSettings,
} from '../hotspotAndMessagingTypes.ts';
import type { UserAccount } from '../types.ts';
import {
  bootWhatsAppBridgeIfPaired,
  disconnectWhatsAppBridge,
  getWhatsAppBridgeStatus,
  isWhatsAppBridgeConnected,
  sendWhatsAppTextViaBridge,
  setWhatsAppOnConnectedHandler,
  startWhatsAppBridge,
} from './whatsappBridge.ts';

interface AuthedRequest extends express.Request {
  authUser?: UserAccount;
  authDeviceId?: string;
}

type RequireAuthMiddleware = (
  req: AuthedRequest,
  res: express.Response,
  next: express.NextFunction
) => void;

function asStr(val: unknown): string {
  return typeof val === 'string' ? val : '';
}

function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    const lower = clean.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
      return true;
    }
  }
  return false;
}

async function assertSafePublicWebhookUrl(rawUrl: string): Promise<URL> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Webhook URL is not configured.');
  }
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'https:') {
    throw new Error('Webhook URL must use https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Webhook URL cannot include embedded credentials.');
  }
  const host = parsed.hostname;
  if (!host || host === 'localhost' || host.endsWith('.local')) {
    throw new Error('Webhook host is not allowed.');
  }
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Private or loopback webhook IP addresses are blocked.');
    }
    return parsed;
  }
  const resolved = await dns.lookup(host, { all: true });
  if (!resolved.length || resolved.some((r) => isPrivateOrReservedIp(r.address))) {
    throw new Error('Webhook hostname resolves to a restricted network address.');
  }
  return parsed;
}

export function normalizeTzPhoneToE164(rawPhone: string): string {
  const digits = rawPhone.replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('255') && digits.length >= 12) return `+${digits}`;
  if (digits.startsWith('0') && digits.length === 10) return `+255${digits.slice(1)}`;
  if (digits.length === 9 && (digits.startsWith('6') || digits.startsWith('7'))) {
    return `+255${digits}`;
  }
  return digits.startsWith('+') ? digits : `+${digits}`;
}

export function isSmtpConfigured(): boolean {
  const emailWebhook = (process.env.AVALON_EMAIL_WEBHOOK_URL || '').trim();
  if (emailWebhook) return true;
  const pass = (process.env.AVALON_SMTP_PASS || '').trim();
  const host = (process.env.AVALON_SMTP_HOST || 'smtp.gmail.com').trim();
  return Boolean(pass && host);
}

let cachedTransporter: Transporter | null = null;
let cachedTransporterKey = '';

function getMailTransporter(defaultUserEmail: string): Transporter | null {
  const pass = (process.env.AVALON_SMTP_PASS || '').trim();
  if (!pass) return null;
  const host = (process.env.AVALON_SMTP_HOST || 'smtp.gmail.com').trim();
  const port = Number(process.env.AVALON_SMTP_PORT || 465);
  const user = (process.env.AVALON_SMTP_USER || defaultUserEmail || 'avalonpossystem@gmail.com').trim();
  const key = `${host}:${port}:${user}`;
  if (!cachedTransporter || cachedTransporterKey !== key) {
    cachedTransporter = nodemailer.createTransport({
      host,
      port: Number.isFinite(port) && port > 0 ? port : 465,
      secure: port === 465,
      connectionTimeout: 10_000,
      greetingTimeout: 8_000,
      socketTimeout: 12_000,
      auth: { user, pass },
    });
    cachedTransporterKey = key;
  }
  return cachedTransporter;
}

export async function dispatchOutboxItem(item: MessageOutboxItem): Promise<MessageOutboxItem> {
  const settings = getMessagingSettingsRow();

  if (item.channel === 'EMAIL') {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.recipient)) {
      return (
        updateOutboxMessageStatus({
          id: item.id,
          status: 'FAILED',
          incrementAttempt: true,
          lastError: 'Barua pepe ya mpokeaji si sahihi.',
          nextRetryAt: null,
        }) || item
      );
    }

    const emailWebhookUrl = (process.env.AVALON_EMAIL_WEBHOOK_URL || '').trim();
    if (emailWebhookUrl) {
      try {
        const safeUrl = await assertSafePublicWebhookUrl(emailWebhookUrl);
        const webhookToken = (process.env.AVALON_EMAIL_WEBHOOK_TOKEN || '').trim();
        const resp = await fetch(safeUrl.toString(), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(webhookToken ? { Authorization: `Bearer ${webhookToken}` } : {}),
          },
          body: JSON.stringify({
            to: item.recipient,
            subject: item.subject || 'Taarifa kutoka AVALON SYSTEM',
            body: item.body,
            fromName: 'AVALON INVESTMENT',
            fromEmail: settings.systemEmail,
            outboxId: item.id,
            ...(webhookToken ? { token: webhookToken } : {}),
          }),
          signal: AbortSignal.timeout(12_000),
        });
        const respText = await resp.text().catch(() => '');
        if (!resp.ok) {
          throw new Error(`Email webhook HTTP ${resp.status} ${respText.slice(0, 80)}`.trim());
        }
        const trimmedResp = respText.trim();
        if (trimmedResp.startsWith('<')) {
          throw new Error(
            'Email webhook ilirudisha HTML badala ya JSON (hakikisha Apps Script imewekwa Who has access: Anyone).'
          );
        }
        if (trimmedResp.startsWith('{')) {
          const parsed = JSON.parse(trimmedResp) as { ok?: boolean; error?: string };
          if (parsed.ok === false) {
            throw new Error(parsed.error || 'Email webhook rejected request.');
          }
        }
        return (
          updateOutboxMessageStatus({
            id: item.id,
            status: 'SENT',
            incrementAttempt: true,
            lastError: null,
            nextRetryAt: null,
          }) || item
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Email webhook delivery failed.';
        return (
          updateOutboxMessageStatus({
            id: item.id,
            status: 'FAILED',
            incrementAttempt: true,
            lastError: msg.slice(0, 220),
            nextRetryAt: new Date(Date.now() + 2 * 60_000).toISOString(),
          }) || item
        );
      }
    }

    const transporter = getMailTransporter(settings.systemEmail);
    if (!transporter) {
      return (
        updateOutboxMessageStatus({
          id: item.id,
          status: 'QUEUED',
          incrementAttempt: false,
          lastError:
            'Inasubiri App Password ya Gmail (AVALON_SMTP_PASS) au AVALON_EMAIL_WEBHOOK_URL kwenye server — imewekwa foleni.',
          nextRetryAt: new Date(Date.now() + 5 * 60_000).toISOString(),
        }) || item
      );
    }

    try {
      const fromAddress =
        (process.env.AVALON_SMTP_FROM || '').trim() ||
        `AVALON INVESTMENT <${settings.systemEmail}>`;
      await transporter.sendMail({
        from: fromAddress,
        to: item.recipient,
        subject: item.subject || 'Taarifa kutoka AVALON SYSTEM',
        text: item.body,
      });
      return (
        updateOutboxMessageStatus({
          id: item.id,
          status: 'SENT',
          incrementAttempt: true,
          lastError: null,
          nextRetryAt: null,
        }) || item
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SMTP delivery failed.';
      return (
        updateOutboxMessageStatus({
          id: item.id,
          status: 'FAILED',
          incrementAttempt: true,
          lastError: msg.slice(0, 220),
          nextRetryAt: new Date(Date.now() + 2 * 60_000).toISOString(),
        }) || item
      );
    }
  }

  if (item.channel === 'SMS') {
    const webhookUrl = (process.env.AVALON_SMS_WEBHOOK_URL || '').trim();
    if (!webhookUrl) {
      // Remain QUEUED for Android SIM Bridge (0613601119) polling or manual sync
      return (
        updateOutboxMessageStatus({
          id: item.id,
          status: 'QUEUED',
          incrementAttempt: false,
          lastError:
            item.lastError ||
            `Foleni tayari kutumwa na SIM ${settings.businessPhone} (Android Bridge / SMS App).`,
          nextRetryAt: null,
        }) || item
      );
    }
    try {
      const safeUrl = await assertSafePublicWebhookUrl(webhookUrl);
      const token = (process.env.AVALON_SMS_WEBHOOK_TOKEN || '').trim();
      const resp = await fetch(safeUrl.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          to: normalizeTzPhoneToE164(item.recipient),
          from: normalizeTzPhoneToE164(item.senderPhone || settings.businessPhone),
          message: item.body,
          outboxId: item.id,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        throw new Error(`SMS gateway HTTP ${resp.status} ${errBody.slice(0, 80)}`.trim());
      }
      return (
        updateOutboxMessageStatus({
          id: item.id,
          status: 'SENT',
          incrementAttempt: true,
          lastError: null,
          nextRetryAt: null,
        }) || item
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SMS dispatch error.';
      return (
        updateOutboxMessageStatus({
          id: item.id,
          status: 'FAILED',
          incrementAttempt: true,
          lastError: msg.slice(0, 220),
          nextRetryAt: new Date(Date.now() + 90_000).toISOString(),
        }) || item
      );
    }
  }

  // WHATSAPP
  if (isWhatsAppBridgeConnected()) {
    const waRes = await sendWhatsAppTextViaBridge(item.recipient, item.body);
    if (waRes.ok) {
      return (
        updateOutboxMessageStatus({
          id: item.id,
          status: 'SENT',
          incrementAttempt: true,
          lastError: null,
          nextRetryAt: null,
        }) || item
      );
    }
    return (
      updateOutboxMessageStatus({
        id: item.id,
        status: waRes.retryable ? 'QUEUED' : 'FAILED',
        incrementAttempt: true,
        lastError: waRes.error.slice(0, 220),
        nextRetryAt: waRes.retryable ? new Date(Date.now() + 60_000).toISOString() : null,
      }) || item
    );
  }

  const waWebhookUrl = (process.env.AVALON_WHATSAPP_WEBHOOK_URL || '').trim();
  if (!waWebhookUrl) {
    return (
      updateOutboxMessageStatus({
        id: item.id,
        status: 'QUEUED',
        incrementAttempt: false,
        lastError:
          item.lastError ||
          `Foleni tayari kutumwa WhatsApp (${settings.businessWhatsapp}). Unganisha QR kwenye Ujumbe & Risiti.`,
        nextRetryAt: null,
      }) || item
    );
  }
  try {
    const safeUrl = await assertSafePublicWebhookUrl(waWebhookUrl);
    const token = (process.env.AVALON_WHATSAPP_WEBHOOK_TOKEN || '').trim();
    const resp = await fetch(safeUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        to: normalizeTzPhoneToE164(item.recipient),
        from: normalizeTzPhoneToE164(item.senderPhone || settings.businessWhatsapp),
        message: item.body,
        outboxId: item.id,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new Error(`WhatsApp gateway HTTP ${resp.status} ${errBody.slice(0, 80)}`.trim());
    }
    return (
      updateOutboxMessageStatus({
        id: item.id,
        status: 'SENT',
        incrementAttempt: true,
        lastError: null,
        nextRetryAt: null,
      }) || item
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'WhatsApp dispatch error.';
    return (
      updateOutboxMessageStatus({
        id: item.id,
        status: 'FAILED',
        incrementAttempt: true,
        lastError: msg.slice(0, 220),
        nextRetryAt: new Date(Date.now() + 90_000).toISOString(),
      }) || item
    );
  }
}

export async function flushQueuedMessages(): Promise<{ processed: number; sent: number }> {
  const candidates = pullQueuedMessagesForDevice(['EMAIL', 'SMS', 'WHATSAPP'], 25);
  let sent = 0;
  for (const item of candidates) {
    // Only auto-retry in server worker when that channel has server dispatch configured
    if (item.channel === 'EMAIL' && !isSmtpConfigured()) continue;
    if (item.channel === 'SMS' && !(process.env.AVALON_SMS_WEBHOOK_URL || '').trim()) continue;
    if (
      item.channel === 'WHATSAPP' &&
      !isWhatsAppBridgeConnected() &&
      !(process.env.AVALON_WHATSAPP_WEBHOOK_URL || '').trim()
    ) {
      continue;
    }

    const updated = await dispatchOutboxItem(item);
    if (updated.status === 'SENT') sent += 1;
  }
  return { processed: candidates.length, sent };
}

let hotspotExpiryTimer: ReturnType<typeof setInterval> | null = null;
let outboxRetryTimer: ReturnType<typeof setInterval> | null = null;

export function startHotspotAndMessagingWorkers(): void {
  setWhatsAppOnConnectedHandler(() => {
    void flushQueuedMessages().catch(() => {});
  });
  bootWhatsAppBridgeIfPaired();

  if (!hotspotExpiryTimer) {
    hotspotExpiryTimer = setInterval(() => {
      try {
        expireDueHotspotSessions();
      } catch {
        // Ignore transient SQLite lock
      }
    }, 15_000);
    if (typeof hotspotExpiryTimer.unref === 'function') hotspotExpiryTimer.unref();
  }
  if (!outboxRetryTimer) {
    outboxRetryTimer = setInterval(() => {
      void flushQueuedMessages().catch(() => {});
    }, 60_000);
    if (typeof outboxRetryTimer.unref === 'function') outboxRetryTimer.unref();
  }
}

export function stopHotspotAndMessagingWorkers(): void {
  if (hotspotExpiryTimer) {
    clearInterval(hotspotExpiryTimer);
    hotspotExpiryTimer = null;
  }
  if (outboxRetryTimer) {
    clearInterval(outboxRetryTimer);
    outboxRetryTimer = null;
  }
}

export function registerHotspotAndMessagingRoutes(
  app: express.Express,
  requireAuth: RequireAuthMiddleware
): void {
  // =========================================================================
  // HOTSPOT WI-FI (HALOTEL ROUTER / CAPTIVE VOUCHERS)
  // =========================================================================

  app.get('/api/hotspot/state', requireAuth, (req: AuthedRequest, res) => {
    expireDueHotspotSessions();
    const user = req.authUser!;
    const routers = listHotspotRouters();
    const plans = listHotspotPlans(false);
    const allSessions = listHotspotSessions(200);
    const sessions =
      user.role === 'OWNER' || user.role === 'AUDITOR'
        ? allSessions
        : allSessions.filter(
            (s) => !s.branchId || !user.branchId || s.branchId === user.branchId
          );
    res.json({ routers, plans, sessions, serverTimeIso: new Date().toISOString() });
  });

  app.post('/api/hotspot/plans', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER' && user.role !== 'MANAGER') {
      res.status(403).json({ error: 'Only Owner or Manager can configure Hotspot plans.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      id?: unknown;
      name?: unknown;
      durationMinutes?: unknown;
      priceTzs?: unknown;
      speedLimitMbps?: unknown;
      dataCapMb?: unknown;
      active?: unknown;
    };
    const name = asStr(body.name).trim();
    const durationMinutes = Number(body.durationMinutes || 0);
    const priceTzs = Number(body.priceTzs ?? 0);
    if (name.length < 2) {
      res.status(400).json({ error: 'Jina la kifurushi linahitajika (mfano: Masaa 2).' });
      return;
    }
    if (!Number.isFinite(durationMinutes) || durationMinutes < 5) {
      res.status(400).json({ error: 'Muda wa kifurushi lazima uwe kuanzia dakika 5.' });
      return;
    }
    if (!Number.isFinite(priceTzs) || priceTzs < 0) {
      res.status(400).json({ error: 'Bei ya TZS haiwezi kuwa hasi.' });
      return;
    }

    const plan = upsertHotspotPlan({
      id: asStr(body.id).trim() || undefined,
      name,
      durationMinutes,
      priceTzs,
      speedLimitMbps: Number(body.speedLimitMbps || 3),
      dataCapMb: Number(body.dataCapMb || 0),
      active: typeof body.active === 'boolean' ? body.active : true,
    });
    res.status(201).json({ plan });
  });

  app.post('/api/hotspot/routers', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER' && user.role !== 'MANAGER') {
      res.status(403).json({ error: 'Only Owner or Manager can configure Hotspot routers.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      id?: unknown;
      name?: unknown;
      routerType?: unknown;
      ssid?: unknown;
      branchId?: unknown;
      ipOrHost?: unknown;
      controlUrl?: unknown;
      active?: unknown;
      notes?: unknown;
      rotateToken?: unknown;
    };
    const name = asStr(body.name).trim();
    const ssid = asStr(body.ssid).trim();
    const routerTypeRaw = (asStr(body.routerType).trim().toUpperCase() ||
      'HALOTEL_ROUTER') as HotspotRouterType;
    if (name.length < 2 || ssid.length < 2) {
      res.status(400).json({ error: 'Jina la Router na Wi-Fi SSID vinahitajika.' });
      return;
    }
    if (
      routerTypeRaw !== 'HALOTEL_ROUTER' &&
      routerTypeRaw !== 'MIKROTIK' &&
      routerTypeRaw !== 'OPENWRT' &&
      routerTypeRaw !== 'MANUAL_GATEWAY'
    ) {
      res.status(400).json({ error: 'Aina ya router si sahihi.' });
      return;
    }
    const result = upsertHotspotRouter({
      id: asStr(body.id).trim() || undefined,
      name,
      routerType: routerTypeRaw,
      ssid,
      branchId: asStr(body.branchId).trim() || null,
      ipOrHost: asStr(body.ipOrHost).trim(),
      controlUrl: asStr(body.controlUrl).trim(),
      active: typeof body.active === 'boolean' ? body.active : true,
      notes: asStr(body.notes).trim(),
      rotateToken: Boolean(body.rotateToken),
    });
    res.status(201).json(result);
  });

  app.post('/api/hotspot/sessions', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are read-only.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      planId?: unknown;
      routerId?: unknown;
      customerName?: unknown;
      customerPhone?: unknown;
      customerMac?: unknown;
      customerIp?: unknown;
      paymentMethod?: unknown;
      branchId?: unknown;
      sendVoucherSms?: unknown;
    };
    const planId = asStr(body.planId).trim();
    const plans = listHotspotPlans(false);
    const plan = plans.find((p) => p.id === planId && p.active);
    if (!plan) {
      res.status(404).json({ error: 'Hotspot package haikupatikana au haifanyi kazi.' });
      return;
    }
    const routerId = asStr(body.routerId).trim() || null;
    const routers = listHotspotRouters();
    const router = routerId ? routers.find((r) => r.id === routerId) : routers[0];

    const payRaw = (asStr(body.paymentMethod).trim().toUpperCase() ||
      'CASH') as HotspotSession['paymentMethod'];
    const paymentMethod: HotspotSession['paymentMethod'] =
      payRaw === 'MOBILE_MONEY' || payRaw === 'HALOPESA' || payRaw === 'FREE'
        ? payRaw
        : 'CASH';

    const customerName = asStr(body.customerName).trim() || 'Mteja wa Wi-Fi';
    const customerPhone = asStr(body.customerPhone).trim();
    const customerMac = asStr(body.customerMac).trim().toUpperCase();
    const customerIp = asStr(body.customerIp).trim();
    const branchId =
      user.role === 'OWNER'
        ? asStr(body.branchId).trim() || user.branchId || null
        : user.branchId || null;

    const session = createHotspotSession({
      customerName,
      customerPhone,
      customerMac,
      customerIp,
      routerId: router?.id || routerId,
      routerName: router?.name || null,
      plan,
      paymentMethod,
      createdByUserId: user.id,
      createdByName: user.name,
      branchId,
    });

    appendMoneyAuditDirect({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      branchId: branchId || 'ALL',
      deviceId: req.authDeviceId || user.deviceId,
      action: 'TRANSACTION_RECORDED',
      summary: `Hotspot Wi-Fi Voucher ${session.voucherCode} (${plan.name}, TZS ${plan.priceTzs}) issued to ${customerName}`,
      severity: 'INFO',
    });

    let queuedVoucherMsg: MessageOutboxItem | null = null;
    if (Boolean(body.sendVoucherSms) && customerPhone) {
      const settings = getMessagingSettingsRow();
      const expTimeStr = new Date(session.expiresAt).toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
      });
      const msgBody =
        `AVALON WI-FI (${router?.ssid || 'AVALON-WIFI'})\n` +
        `Voucher: ${session.voucherCode}\n` +
        `Kifurushi: ${plan.name} (TZS ${plan.priceTzs.toLocaleString('en-US')})\n` +
        `Muda unaisha saa: ${expTimeStr}\n` +
        `Asante kwa kutumia mtandao wetu! Kwa msaada: ${settings.businessPhone}`;
      const queued = enqueueOutboxMessage({
        channel: 'SMS',
        recipient: customerPhone,
        subject: `AVALON Wi-Fi Voucher ${session.voucherCode}`,
        body: msgBody,
        relatedEntityType: 'HOTSPOT_SESSION',
        relatedEntityId: session.id,
        messageKind: 'HOTSPOT_VOUCHER',
        branchId,
        createdByUserId: user.id,
        createdByName: user.name,
      });
      queuedVoucherMsg = await dispatchOutboxItem(queued);
    }

    res.status(201).json({ session, voucherMessage: queuedVoucherMsg });
  });

  app.post('/api/hotspot/sessions/:id/extend', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are read-only.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      addMinutes?: unknown;
      addAmountTzs?: unknown;
    };
    const addMinutes = Number(body.addMinutes || 120);
    const addAmountTzs = Number(body.addAmountTzs ?? 500);
    const updated = extendHotspotSession(asStr(req.params.id), addMinutes, addAmountTzs);
    if (!updated) {
      res.status(404).json({ error: 'Hotspot session haikupatikana.' });
      return;
    }
    res.json({ session: updated });
  });

  app.post('/api/hotspot/sessions/:id/revoke', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are read-only.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      reason?: unknown;
    };
    const reason = asStr(body.reason).trim() || 'Muda umekwisha / imekatwa na mhudumu';
    const updated = revokeHotspotSession(asStr(req.params.id), reason);
    if (!updated) {
      res.status(404).json({ error: 'Hotspot session haikupatikana.' });
      return;
    }
    res.json({ session: updated });
  });

  app.delete('/api/hotspot/sessions/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta kabisa rekodi ya Hotspot.' });
      return;
    }
    const id = asStr(req.params.id).trim();
    const deleted = deleteHotspotSession(id);
    if (!deleted) {
      res.status(404).json({ error: 'Hotspot session haikupatikana.' });
      return;
    }
    appendMoneyAuditDirect({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      branchId: 'ALL',
      deviceId: user.deviceId,
      action: 'TRANSACTION_REVERSED',
      summary: `Owner deleted hotspot session ${id}`,
      severity: 'WARNING',
    });
    res.json({ ok: true, deletedId: id });
  });

  app.delete('/api/hotspot/plans/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta kifurushi cha Hotspot.' });
      return;
    }
    const id = asStr(req.params.id).trim();
    const deleted = deleteHotspotPlan(id);
    if (!deleted) {
      res.status(404).json({ error: 'Kifurushi hakikupatikana.' });
      return;
    }
    appendMoneyAuditDirect({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      branchId: 'ALL',
      deviceId: user.deviceId,
      action: 'BRANCH_UPDATED',
      summary: `Owner deleted hotspot plan ${id}`,
      severity: 'WARNING',
    });
    res.json({ ok: true, deletedId: id });
  });

  app.delete('/api/hotspot/routers/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta router ya Hotspot.' });
      return;
    }
    const id = asStr(req.params.id).trim();
    const deleted = deleteHotspotRouter(id);
    if (!deleted) {
      res.status(404).json({ error: 'Router haikupatikana.' });
      return;
    }
    appendMoneyAuditDirect({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      branchId: 'ALL',
      deviceId: user.deviceId,
      action: 'BRANCH_UPDATED',
      summary: `Owner deleted hotspot router ${id}`,
      severity: 'WARNING',
    });
    res.json({ ok: true, deletedId: id });
  });

  // Router Sync / Auto-Disconnect Agent Endpoint (authenticated via per-router Bearer token)
  // MikroTik / OpenWrt / local Halotel gateway polls this every 15-30s to cut expired MACs/vouchers.
  app.post('/api/hotspot/router-sync', (req, res) => {
    const authHeader = asStr(req.headers.authorization);
    const token = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : asStr(req.headers['x-avalon-router-token']).trim();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      routerId?: unknown;
      ackDisconnectedIds?: unknown;
    };
    const routerId = asStr(body.routerId).trim() || asStr(req.query.routerId).trim();
    const verifiedRouter = verifyHotspotRouterToken(routerId, token);
    if (!verifiedRouter) {
      res.status(401).json({ error: 'Invalid routerId or Bearer bridge token.' });
      return;
    }

    if (Array.isArray(body.ackDisconnectedIds)) {
      const cleanIds = body.ackDisconnectedIds.filter(
        (x): x is string => typeof x === 'string' && x.trim().length > 0
      );
      markHotspotSessionsRouterSynced(cleanIds);
    }

    const syncData = listHotspotSessionsForRouterSync(verifiedRouter.id);
    res.json({
      ok: true,
      routerId: verifiedRouter.id,
      serverTimeIso: new Date().toISOString(),
      activeMacs: syncData.activeSessions.filter((s) => s.customerMac).map((s) => s.customerMac),
      activeVouchers: syncData.activeSessions.map((s) => ({
        id: s.id,
        voucherCode: s.voucherCode,
        customerMac: s.customerMac,
        customerIp: s.customerIp,
        expiresAt: s.expiresAt,
      })),
      disconnectList: syncData.pendingDisconnects.map((s) => ({
        id: s.id,
        voucherCode: s.voucherCode,
        customerMac: s.customerMac,
        customerIp: s.customerIp,
        status: s.status,
        expiredAt: s.expiredAt,
      })),
    });
  });

  // =========================================================================
  // DIRECT IN-APP EMAIL / SMS / WHATSAPP + PERSISTENT OUTBOX
  // =========================================================================

  app.get('/api/messages/state', requireAuth, (req: AuthedRequest, res) => {
    const rawSettings = getMessagingSettingsRow();
    const settings: MessagingSettings = {
      systemEmail: rawSettings.systemEmail,
      businessPhone: rawSettings.businessPhone,
      businessWhatsapp: rawSettings.businessWhatsapp,
      autoThankYouEnabled: rawSettings.autoThankYouEnabled,
      thankYouTemplate: rawSettings.thankYouTemplate,
      smsGatewayMode: rawSettings.smsGatewayMode,
      hasDeviceBridgeToken: rawSettings.hasDeviceBridgeToken || Boolean((process.env.AVALON_DEVICE_BRIDGE_TOKEN || '').trim()),
      smtpConfigured: isSmtpConfigured(),
      smsWebhookConfigured: Boolean((process.env.AVALON_SMS_WEBHOOK_URL || '').trim()),
      whatsappWebhookConfigured: Boolean((process.env.AVALON_WHATSAPP_WEBHOOK_URL || '').trim()),
      whatsappBridgeConnected: isWhatsAppBridgeConnected(),
      updatedAt: rawSettings.updatedAt,
    };
    const channelFilter = asStr(req.query.channel).trim().toUpperCase() as MessageChannel | '';
    const messages = listOutboxMessages({
      ...(channelFilter === 'EMAIL' || channelFilter === 'SMS' || channelFilter === 'WHATSAPP'
        ? { channel: channelFilter }
        : {}),
      limit: 150,
    });
    const counts = getOutboxCounts();
    res.json({ settings, messages, counts });
  });

  app.get('/api/messages/contacts', requireAuth, (req: AuthedRequest, res) => {
    const q = asStr(req.query.q).trim().slice(0, 120);
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) ? Math.max(10, Math.min(300, Math.floor(rawLimit))) : 120;
    const result = listUnifiedContacts(q, limit);
    res.json(result);
  });

  app.post('/api/messages/contacts/import', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'AUDITOR') {
      res.status(403).json({ error: 'Wakaguzi (Auditor) hawaruhusiwi kuongeza contacts.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      contacts?: unknown;
    };
    if (!Array.isArray(body.contacts)) {
      res.status(400).json({ error: 'Orodha ya contacts haiko sahihi.' });
      return;
    }
    if (body.contacts.length === 0) {
      res.status(400).json({ error: 'Hakuna contact iliyopatikana ya kuhifadhi.' });
      return;
    }
    if (body.contacts.length > 500) {
      res.status(400).json({ error: 'Tafadhali tuma contacts zisizozidi 500 kwa awamu moja.' });
      return;
    }

    const sanitized = body.contacts
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => ({
        name: asStr(item.name).trim().slice(0, 100),
        phone: asStr(item.phone).trim().slice(0, 40) || null,
        email: asStr(item.email).trim().slice(0, 120) || null,
        source: asStr(item.source).trim().toUpperCase(),
        notes: asStr(item.notes).trim().slice(0, 160) || null,
      }));

    const result = upsertContactsBatch(sanitized);
    res.json({ ok: true, savedCount: result.savedCount, totalSaved: result.totalSaved });
  });

  app.delete('/api/messages/contacts/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta contact.' });
      return;
    }
    const id = asStr(req.params.id).trim();
    if (!id || id.length > 100) {
      res.status(400).json({ error: 'ID ya contact si sahihi.' });
      return;
    }
    const deleted = deleteSavedContact(id);
    if (!deleted) {
      res.status(404).json({ error: 'Contact haikupatikana.' });
      return;
    }
    appendMoneyAuditDirect({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      branchId: 'ALL',
      deviceId: user.deviceId,
      action: 'BRANCH_UPDATED',
      summary: `Owner deleted saved contact ${id}`,
      severity: 'WARNING',
    });
    res.json({ ok: true, deletedId: id });
  });

  app.patch('/api/messages/settings', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can modify messaging settings.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      systemEmail?: unknown;
      businessPhone?: unknown;
      businessWhatsapp?: unknown;
      autoThankYouEnabled?: unknown;
      thankYouTemplate?: unknown;
      smsGatewayMode?: unknown;
    };
    const nextEmail = asStr(body.systemEmail).trim();
    if (nextEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      res.status(400).json({ error: 'Barua pepe ya mfumo si sahihi.' });
      return;
    }
    const modeRaw = asStr(body.smsGatewayMode).trim().toUpperCase();
    const smsGatewayMode: MessagingSettings['smsGatewayMode'] | undefined =
      modeRaw === 'ANDROID_SIM_BRIDGE' || modeRaw === 'WEBHOOK' || modeRaw === 'MANUAL'
        ? modeRaw
        : undefined;

    const updated = updateMessagingSettingsRow({
      systemEmail: nextEmail || undefined,
      businessPhone: asStr(body.businessPhone).trim() || undefined,
      businessWhatsapp: asStr(body.businessWhatsapp).trim() || undefined,
      autoThankYouEnabled:
        typeof body.autoThankYouEnabled === 'boolean' ? body.autoThankYouEnabled : undefined,
      thankYouTemplate: asStr(body.thankYouTemplate).trim() || undefined,
      smsGatewayMode,
    });
    res.json({
      settings: {
        systemEmail: updated.systemEmail,
        businessPhone: updated.businessPhone,
        businessWhatsapp: updated.businessWhatsapp,
        autoThankYouEnabled: updated.autoThankYouEnabled,
        thankYouTemplate: updated.thankYouTemplate,
        smsGatewayMode: updated.smsGatewayMode,
        hasDeviceBridgeToken:
          updated.hasDeviceBridgeToken || Boolean((process.env.AVALON_DEVICE_BRIDGE_TOKEN || '').trim()),
        smtpConfigured: isSmtpConfigured(),
        smsWebhookConfigured: Boolean((process.env.AVALON_SMS_WEBHOOK_URL || '').trim()),
        whatsappWebhookConfigured: Boolean((process.env.AVALON_WHATSAPP_WEBHOOK_URL || '').trim()),
        whatsappBridgeConnected: isWhatsAppBridgeConnected(),
        updatedAt: updated.updatedAt,
      },
    });
  });

  app.get('/api/messages/whatsapp-bridge/status', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const full = getWhatsAppBridgeStatus();
    if (user.role !== 'OWNER') {
      res.json({
        state: full.state === 'CONNECTED' ? 'CONNECTED' : 'DISCONNECTED',
        connectedPhone: null,
        connectedName: null,
        qrDataUrl: null,
        hasSavedSession: full.hasSavedSession,
        sentCountHour: full.sentCountHour,
        maxPerHour: full.maxPerHour,
        lastError: null,
        lastConnectedAt: full.lastConnectedAt,
        lastSentAt: full.lastSentAt,
      });
      return;
    }
    res.json(full);
  });

  app.post('/api/messages/whatsapp-bridge/connect', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kuunganisha WhatsApp QR.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      reset?: unknown;
    };
    const status = await startWhatsAppBridge({ resetSession: Boolean(body.reset) });
    res.json(status);
  });

  app.post('/api/messages/whatsapp-bridge/disconnect', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kutenganisha WhatsApp.' });
      return;
    }
    const status = await disconnectWhatsAppBridge(true);
    res.json(status);
  });

  app.post('/api/messages/device-bridge-token', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can generate the SIM device bridge token.' });
      return;
    }
    const plainToken = rotateDeviceBridgeToken();
    res.json({ ok: true, bridgeToken: plainToken });
  });

  // Queue & dispatch a single message or batch (e.g. receipt + customer thank-you)
  app.post('/api/messages/send', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts cannot dispatch external messages.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      channel?: unknown;
      recipient?: unknown;
      subject?: unknown;
      body?: unknown;
      relatedEntityType?: unknown;
      relatedEntityId?: unknown;
      messageKind?: unknown;
      alsoQueueThankYou?: unknown;
      customerName?: unknown;
      amountLabel?: unknown;
      receiptRef?: unknown;
    };

    const channel = asStr(body.channel).trim().toUpperCase() as MessageChannel;
    if (channel !== 'EMAIL' && channel !== 'SMS' && channel !== 'WHATSAPP') {
      res.status(400).json({ error: 'Channel lazima iwe EMAIL, SMS, au WHATSAPP.' });
      return;
    }
    const recipient = asStr(body.recipient).trim();
    const msgBody = asStr(body.body).trim();
    if (!recipient || !msgBody) {
      res.status(400).json({ error: 'Mpokeaji na ujumbe vinahitajika.' });
      return;
    }
    if (channel === 'EMAIL' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      res.status(400).json({ error: 'Anwani ya barua pepe si sahihi.' });
      return;
    }

    const kindRaw = asStr(body.messageKind).trim().toUpperCase();
    const messageKind: MessageOutboxItem['messageKind'] =
      kindRaw === 'RECEIPT' ||
      kindRaw === 'THANK_YOU' ||
      kindRaw === 'HOTSPOT_VOUCHER' ||
      kindRaw === 'REPORT'
        ? kindRaw
        : 'GENERAL';

    const queued = enqueueOutboxMessage({
      channel,
      recipient,
      subject: asStr(body.subject).trim() || 'AVALON Business System',
      body: msgBody,
      relatedEntityType: asStr(body.relatedEntityType).trim(),
      relatedEntityId: asStr(body.relatedEntityId).trim(),
      messageKind,
      branchId: user.branchId || null,
      createdByUserId: user.id,
      createdByName: user.name,
    });
    const dispatched = await dispatchOutboxItem(queued);

    let thankYouMessage: MessageOutboxItem | null = null;
    const settings = getMessagingSettingsRow();
    if (Boolean(body.alsoQueueThankYou) && settings.autoThankYouEnabled) {
      const tyText = settings.thankYouTemplate
        .replace(/\{customer\}/gi, asStr(body.customerName).trim() || 'Mteja Mpendwa')
        .replace(/\{ref\}/gi, asStr(body.receiptRef).trim() || '-')
        .replace(/\{amount\}/gi, asStr(body.amountLabel).trim() || '');
      const tyQueued = enqueueOutboxMessage({
        channel,
        recipient,
        subject: `Asante kwa Biashara · ${asStr(body.receiptRef).trim() || 'AVALON'}`,
        body: tyText,
        relatedEntityType: asStr(body.relatedEntityType).trim(),
        relatedEntityId: asStr(body.relatedEntityId).trim(),
        messageKind: 'THANK_YOU',
        branchId: user.branchId || null,
        createdByUserId: user.id,
        createdByName: user.name,
      });
      thankYouMessage = await dispatchOutboxItem(tyQueued);
    }

    res.status(201).json({ message: dispatched, thankYouMessage });
  });

  // Bulk flush offline browser outbox items when phone comes back online
  app.post('/api/messages/sync-offline', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts cannot dispatch external messages.' });
      return;
    }
    const items = Array.isArray((req.body as { items?: unknown })?.items)
      ? ((req.body as { items: unknown[] }).items as Array<Record<string, unknown>>)
      : [];
    const results: MessageOutboxItem[] = [];
    for (const raw of items.slice(0, 50)) {
      const ch = asStr(raw.channel).trim().toUpperCase() as MessageChannel;
      const recipient = asStr(raw.recipient).trim();
      const bodyText = asStr(raw.body).trim();
      if (!recipient || !bodyText || (ch !== 'EMAIL' && ch !== 'SMS' && ch !== 'WHATSAPP')) {
        continue;
      }
      const queued = enqueueOutboxMessage({
        channel: ch,
        recipient,
        subject: asStr(raw.subject).trim() || 'AVALON Message',
        body: bodyText,
        relatedEntityType: asStr(raw.relatedEntityType).trim(),
        relatedEntityId: asStr(raw.relatedEntityId).trim(),
        messageKind: 'RECEIPT',
        branchId: user.branchId || null,
        createdByUserId: user.id,
        createdByName: user.name,
      });
      results.push(await dispatchOutboxItem(queued));
    }
    res.json({ synced: results.length, messages: results });
  });

  app.post('/api/messages/retry-all', requireAuth, async (_req: AuthedRequest, res) => {
    const summary = await flushQueuedMessages();
    const messages = listOutboxMessages({ limit: 150 });
    const counts = getOutboxCounts();
    res.json({ ...summary, messages, counts });
  });

  app.post('/api/messages/:id/mark-sent', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are read-only.' });
      return;
    }
    const updated = updateOutboxMessageStatus({
      id: asStr(req.params.id),
      status: 'SENT',
      incrementAttempt: true,
      lastError: null,
    });
    if (!updated) {
      res.status(404).json({ error: 'Ujumbe haukupatikana.' });
      return;
    }
    res.json({ message: updated });
  });

  app.post('/api/messages/:id/retry', requireAuth, async (req: AuthedRequest, res) => {
    const messages = listOutboxMessages({ limit: 300 });
    const item = messages.find((m) => m.id === asStr(req.params.id));
    if (!item) {
      res.status(404).json({ error: 'Ujumbe haukupatikana.' });
      return;
    }
    const updated = await dispatchOutboxItem(item);
    res.json({ message: updated });
  });

  app.delete('/api/messages/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta rekodi ya ujumbe.' });
      return;
    }
    const id = asStr(req.params.id).trim();
    const deleted = deleteOutboxMessage(id);
    if (!deleted) {
      res.status(404).json({ error: 'Ujumbe haukupatikana.' });
      return;
    }
    appendMoneyAuditDirect({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      branchId: 'ALL',
      deviceId: user.deviceId,
      action: 'BRANCH_UPDATED',
      summary: `Owner deleted outbox message ${id}`,
      severity: 'WARNING',
    });
    res.json({ ok: true, deletedId: id });
  });

  // =========================================================================
  // ANDROID SIM PHONE BRIDGE (0613601119) — PULL & ACK QUEUED SMS / WA
  // Runs directly from the Owner's Android phone using MacroDroid / Tasker / SMS Gateway app
  // so charges are deducted directly from SIM 0613601119's bundle and failed/no-bundle SMS stay queued.
  // =========================================================================

  app.get('/api/messages/device-pull', (req, res) => {
    const authHeader = asStr(req.headers.authorization);
    const token = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : asStr(req.headers['x-avalon-bridge-token']).trim() || asStr(req.query.token).trim();
    if (!verifyDeviceBridgeToken(token)) {
      res.status(401).json({ error: 'Invalid Android SIM Bridge token.' });
      return;
    }
    const chParam = asStr(req.query.channel).trim().toUpperCase();
    const channels: MessageChannel[] =
      chParam === 'SMS' || chParam === 'WHATSAPP'
        ? [chParam]
        : ['SMS', 'WHATSAPP'];
    const pending = pullQueuedMessagesForDevice(channels, 15).map((m) => ({
      id: m.id,
      channel: m.channel,
      to: m.recipient,
      toE164: normalizeTzPhoneToE164(m.recipient),
      body: m.body,
      senderPhone: m.senderPhone,
      createdAt: m.createdAt,
      attempts: m.attempts,
    }));

    const field = asStr(req.query.field).trim().toLowerCase();
    const requestedId = asStr(req.query.id).trim();
    if (field === 'id' || field === 'to' || field === 'body') {
      const target =
        (requestedId
          ? pending.find((m) => m.id === requestedId) ||
            (() => {
              const found = listOutboxMessages({ limit: 300 }).find(
                (m) => m.id === requestedId
              );
              return found
                ? {
                    id: found.id,
                    toE164: normalizeTzPhoneToE164(found.recipient),
                    body: found.body,
                  }
                : null;
            })()
          : pending[0]) || null;

      if (!target) {
        res.type('text/plain').send('NONE');
        return;
      }
      if (field === 'id') {
        res.type('text/plain').send(target.id);
        return;
      }
      if (field === 'to') {
        res.type('text/plain').send(target.toE164);
        return;
      }
      res.type('text/plain').send(target.body);
      return;
    }

    const first = pending[0] || null;
    res.json({
      ok: true,
      count: pending.length,
      id: first?.id || '',
      to: first?.to || '',
      toE164: first?.toE164 || '',
      body: first?.body || '',
      messages: pending,
    });
  });

  const handleDeviceAck = (req: express.Request, res: express.Response): void => {
    const authHeader = asStr(req.headers.authorization);
    const token = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : asStr(req.headers['x-avalon-bridge-token']).trim() || asStr(req.query.token).trim();
    if (!verifyDeviceBridgeToken(token)) {
      res.status(401).json({ error: 'Invalid Android SIM Bridge token.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      id?: unknown;
      status?: unknown;
      error?: unknown;
    };
    const id = (asStr(body.id) || asStr(req.query.id)).trim();
    const stRaw = (asStr(body.status) || asStr(req.query.status) || 'SENT').trim().toUpperCase();
    const errText = (asStr(body.error) || asStr(req.query.error)).trim();
    if (!id || (stRaw !== 'SENT' && stRaw !== 'FAILED' && stRaw !== 'QUEUED')) {
      res.status(400).json({ error: 'id and status (SENT|FAILED|QUEUED) are required.' });
      return;
    }
    const updated = updateOutboxMessageStatus({
      id,
      status: stRaw,
      incrementAttempt: true,
      lastError: stRaw === 'SENT' ? null : errText || 'Simu haina salio/bundle au mtandao umekata',
      nextRetryAt:
        stRaw === 'SENT' ? null : new Date(Date.now() + 3 * 60_000).toISOString(),
    });
    if (!updated) {
      const hint =
        id.toUpperCase() === 'NONE'
          ? ' (Action 2 If must check msg_id != NONE in UPPERCASE)'
          : id.includes('[')
            ? ' (Variable placeholder was not replaced — pick msg_id from ... menu)'
            : '';
      res.status(404).json({ error: `Outbox message not found.${hint}` });
      return;
    }
    res.json({ ok: true, message: updated });
  };

  app.post('/api/messages/device-ack', handleDeviceAck);
  app.get('/api/messages/device-ack', handleDeviceAck);
}
