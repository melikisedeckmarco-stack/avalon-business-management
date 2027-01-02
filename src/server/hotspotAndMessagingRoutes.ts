import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import type express from 'express';
import nodemailer, { type Transporter } from 'nodemailer';
import {
  appendMoneyAuditDirect,
  bindHotspotSessionDevice,
  createHotspotSession,
  createHotspotVoucherBatch,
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
  normalizeHotspotMacAddress,
  pullQueuedMessagesForDevice,
  recordHotspotRouterHeartbeat,
  recordHotspotSessionsUsage,
  resetHotspotSessionMac,
  revokeHotspotSession,
  rotateDeviceBridgeToken,
  updateMessagingSettingsRow,
  updateOutboxMessageStatus,
  upsertHotspotPlan,
  upsertHotspotRouter,
  verifyDeviceBridgeToken,
  verifyHotspotRouterToken,
  deleteHotspotSession,
  deleteHotspotSessionsBulk,
  deleteHotspotPlan,
  deleteHotspotPlansBulk,
  deleteHotspotRouter,
  deleteOutboxMessage,
  deleteOutboxMessagesBulk,
  deleteSavedContact,
  deleteSavedContactsBulk,
  enqueueOutboxMessage,
  listUnifiedContacts,
  upsertContactsBatch,
  listHotspotVoucherApplications,
  createHotspotVoucherApplication,
  approveHotspotVoucherApplication,
  rejectHotspotVoucherApplication,
  deleteHotspotVoucherApplication,
  deleteHotspotVoucherApplicationsBulk,
  findHotspotVoucherApplicationByCode,
  findHotspotSessionByVoucher,
  findPromoSpinTokenBySource,
  issuePromoSpinToken,
  expireDueHotspotVoucherApplications,
  findStoredUserById,
  getBusinessState,
  getHotspotSecuritySettings,
  updateHotspotSecuritySettings,
  recordHotspotSecurityAlert,
  listHotspotSecurityAlerts,
  resolveHotspotSecurityAlert,
  resolveAllHotspotSecurityAlerts,
  countRecentHotspotSessionsByStaff,
  countRecentHotspotRevokesByStaff,
  countRecentPendingAppsByPhoneOrMac,
  countRecentUnresolvedLockAlertsForActor,
  getMoneyState,
  getAppMetaValue,
  setAppMetaValue,
  saveBusinessState,
  saveOutboxMessageMedia,
  getOutboxMessageMedia,
  withDbTransaction,
} from '../db/sqliteStore.ts';
import { computeBranchBalances } from '../utils/balanceEngine.ts';
import { getPrintWatcherOverviewSummaries } from './printWatcherRoutes.ts';
import type {
  HotspotFraudAlertType,
  HotspotRouterType,
  HotspotSecuritySettings,
  HotspotSession,
  HotspotVoucherApplication,
  VoucherApplicationStatus,
  MessageChannel,
  MessageOutboxItem,
  MessagingSettings,
} from '../hotspotAndMessagingTypes.ts';
import type { UserAccount } from '../types.ts';
import { verifyUserAccessCode } from './authSecurity.ts';
import {
  bootWhatsAppBridgeIfPaired,
  disconnectWhatsAppBridge,
  getWhatsAppBridgeStatus,
  isWhatsAppBridgeConnected,
  sendWhatsAppMediaViaBridge,
  sendWhatsAppTextViaBridge,
  setWhatsAppOnConnectedHandler,
  startWhatsAppBridge,
  type WhatsAppMediaAttachment,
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

function escapeEmailHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildEmailHtmlWithMedia(
  item: MessageOutboxItem,
  media?: WhatsAppMediaAttachment | null
): string | undefined {
  const isImage = Boolean(
    media && (media.mimeType === 'image/png' || media.mimeType === 'image/jpeg')
  );
  if (!isImage) return undefined;
  const escapedSubject = escapeEmailHtml(item.subject || 'Risiti Rasmi · AVALON');
  const escapedBody = escapeEmailHtml(item.body).replace(/\n/g, '<br />');
  return `<!doctype html>
<html>
  <body style="margin:0;padding:18px;background:#f1f5f9;font-family:'Segoe UI',Arial,sans-serif;color:#0f172a;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #cbd5e1;">
      <div style="background:#071942;padding:14px 20px;border-bottom:4px solid #f59e0b;">
        <div style="color:#fde68a;font-size:15px;font-weight:800;letter-spacing:0.5px;">AVALON INVESTMENT BUSINESS SYSTEM</div>
        <div style="color:#dbeafe;font-size:12px;margin-top:2px;">${escapedSubject}</div>
      </div>
      <div style="padding:18px 20px;text-align:center;background:#ffffff;">
        <img src="cid:avalon-receipt-seal" alt="AVALON Official Receipt" style="max-width:100%;height:auto;border-radius:10px;border:1px solid #e2e8f0;display:block;margin:0 auto;" />
      </div>
      <div style="padding:14px 20px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:13px;line-height:1.55;color:#334155;">
        ${escapedBody}
      </div>
    </div>
  </body>
</html>`;
}

export async function dispatchOutboxItem(
  item: MessageOutboxItem,
  media?: WhatsAppMediaAttachment | null
): Promise<MessageOutboxItem> {
  const settings = getMessagingSettingsRow();
  const activeMedia = media || getOutboxMessageMedia(item.id);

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

    const htmlBody = buildEmailHtmlWithMedia(item, activeMedia);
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
            ...(htmlBody ? { htmlBody } : {}),
            ...(activeMedia
              ? {
                  mediaBase64: activeMedia.base64,
                  mediaMimeType: activeMedia.mimeType,
                  mediaFileName: activeMedia.fileName,
                }
              : {}),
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
        ...(htmlBody ? { html: htmlBody } : {}),
        ...(activeMedia
          ? {
              attachments: [
                {
                  filename: activeMedia.fileName,
                  content: Buffer.from(activeMedia.base64, 'base64'),
                  contentType: activeMedia.mimeType,
                  ...(activeMedia.mimeType !== 'application/pdf'
                    ? { cid: 'avalon-receipt-seal', contentDisposition: 'inline' as const }
                    : {}),
                },
              ],
            }
          : {}),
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
    const waRes = activeMedia
      ? await sendWhatsAppMediaViaBridge(item.recipient, item.body, activeMedia)
      : await sendWhatsAppTextViaBridge(item.recipient, item.body);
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
  const candidates = pullQueuedMessagesForDevice(['EMAIL', 'SMS', 'WHATSAPP'], 15);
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

function getEatDateAndHour(now = new Date()): {
  dateStr: string;
  hour: number;
  minute: number;
  timeStr: string;
} {
  // Tanzania (EAT = UTC+3) with no DST
  const eatMs = now.getTime() + 3 * 60 * 60 * 1000;
  const d = new Date(eatMs);
  const dateStr = d.toISOString().slice(0, 10);
  const hour = d.getUTCHours();
  const minuteNum = d.getUTCMinutes();
  const min = String(minuteNum).padStart(2, '0');
  const hh = String(hour).padStart(2, '0');
  return { dateStr, hour, minute: minuteNum, timeStr: `${hh}:${min} EAT` };
}

function toEatDateStr(iso: string | undefined | null): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso.slice(0, 10);
  return new Date(ts + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function fmtTzs(n: number): string {
  return `TZS ${Math.round(n).toLocaleString('en-US')}`;
}

export function buildConsolidatedEodReportText(targetDateEat?: string): {
  dateStr: string;
  body: string;
} {
  const eat = getEatDateAndHour();
  const dateStr = targetDateEat || eat.dateStr;

  const money = getMoneyState();
  const biz = getBusinessState();
  const sessions = listHotspotSessions(200);

  // 1. Wakala Summary
  const wakalaConfirmedToday = money.transactions.filter(
    (tx) => tx.status === 'CONFIRMED' && toEatDateStr(tx.createdAt) === dateStr
  );
  const wakalaCommissionToday = wakalaConfirmedToday.reduce(
    (sum, tx) => sum + Number(tx.estimatedCommissionTzs || 0),
    0
  );
  let totalCashInHand = 0;
  let totalFloatTzs = 0;
  for (const br of money.branches) {
    const bal = computeBranchBalances(br, money.transactions, money.floatAdjustments);
    totalCashInHand += bal.currentCashTzs;
    totalFloatTzs += bal.totalChannelFloatTzs;
  }

  // 2. POS Business Summary
  const posPostedToday = biz.sales.filter(
    (s) =>
      (s.status === 'COMPLETED' || s.status === 'PARTIAL_REFUND') &&
      toEatDateStr(s.completedAt || s.createdAt) === dateStr
  );
  let posNetSalesToday = 0;
  let posGrossProfitToday = 0;
  let posCreditGivenToday = 0;
  for (const s of posPostedToday) {
    const refunded = (s.refunds || []).reduce(
      (acc, r) => acc + Number(r.refundAmountTzs || 0),
      0
    );
    const netSale = Math.max(0, Number(s.totalTzs || 0) - refunded);
    posNetSalesToday += netSale;
    const ratio = s.totalTzs > 0 ? netSale / s.totalTzs : 1;
    posGrossProfitToday += Math.round(Number(s.grossProfitTzs || 0) * ratio);
    for (const p of s.payments || []) {
      if (p.method === 'CREDIT') posCreditGivenToday += Number(p.amountTzs || 0);
    }
  }
  const posExpensesToday = biz.expenses
    .filter((e) => (e.expenseDate || toEatDateStr(e.createdAt)) === dateStr)
    .reduce((sum, e) => sum + Number(e.amountTzs || 0), 0);

  const creditRepaidToday = (biz.creditRepayments || []).filter(
    (r) => toEatDateStr(r.createdAt) === dateStr
  );
  const creditCollectedCashToday = creditRepaidToday
    .filter((r) => r.method === 'CASH')
    .reduce((sum, r) => sum + Number(r.amountTzs || 0), 0);
  const creditCollectedDigitalToday = creditRepaidToday
    .filter((r) => r.method !== 'CASH')
    .reduce((sum, r) => sum + Number(r.amountTzs || 0), 0);
  const creditCollectedTotalToday = creditCollectedCashToday + creditCollectedDigitalToday;

  // Debts & Stock Alerts
  const debtors = biz.customers.filter((c) => c.creditBalanceTzs > 0);
  const totalReceivableTzs = debtors.reduce(
    (sum, c) => sum + Number(c.creditBalanceTzs || 0),
    0
  );
  const overdueDebtors = debtors.filter(
    (c) => c.creditDueDate && c.creditDueDate <= dateStr
  );

  let lowOrOutCount = 0;
  let expiringOrExpiredCount = 0;
  const invByProd = new Map<string, number>();
  for (const inv of biz.inventory) {
    invByProd.set(
      inv.productId,
      (invByProd.get(inv.productId) || 0) + Number(inv.quantityOnHand || 0)
    );
  }
  const todayMs = Date.parse(`${dateStr}T00:00:00Z`);
  for (const p of biz.products) {
    if (p.archived) continue;
    if (p.trackStock) {
      const qty = invByProd.get(p.id) || 0;
      if (qty <= p.minStockLevel) lowOrOutCount += 1;
    }
    if (p.expiryDate) {
      const expMs = Date.parse(`${p.expiryDate}T00:00:00Z`);
      const alertDays = Number(p.expiryAlertDays ?? 30);
      if (Number.isFinite(expMs) && expMs <= todayMs + alertDays * 86_400_000) {
        expiringOrExpiredCount += 1;
      }
    }
  }

  // 3. Hotspot Wi-Fi Summary
  const hotspotToday = sessions.filter((s) => toEatDateStr(s.startedAt) === dateStr);
  const hotspotRevToday = hotspotToday.reduce(
    (sum, s) => sum + Number(s.amountTzs || 0),
    0
  );

  const pwOverview = getPrintWatcherOverviewSummaries();
  const pwActiveSummaries = pwOverview.summaries.filter((pw) => pw.activeDevices > 0);
  const pwLines =
    pwActiveSummaries.length > 0
      ? [
          ``,
          `5) PRINT WATCHER (STATIONERY PC):`,
          ...pwActiveSummaries.map(
            (pw) =>
              `- ${pw.businessName}: PC ${pw.onlineDevices}/${pw.activeDevices} Online | Kurasa ${pw.totalPagesToday} | POS ${fmtTzs(
                pw.posPrintSalesTodayTzs
              )} | Pengo ${fmtTzs(pw.unrecordedGapTzs)}`
          ),
        ]
      : [];

  const lines = [
    `AVALON · RIPOTI YA KUFUNGA SIKU (${dateStr})`,
    `Saa: ${eat.timeStr}`,
    ``,
    `1) WAKALA & FEDHA:`,
    `- Miamala Leo: ${wakalaConfirmedToday.length}`,
    `- Kamisheni Leo (Est): ${fmtTzs(wakalaCommissionToday)}`,
    `- Cash Mkononi: ${fmtTzs(totalCashInHand)}`,
    `- Jumla ya Float: ${fmtTzs(totalFloatTzs)}`,
    ``,
    `2) DUKA / POS BIASHARA:`,
    `- Risiti Leo: ${posPostedToday.length}`,
    `- Mauzo Halisi: ${fmtTzs(posNetSalesToday)}`,
    `- Faida Ghafi: ${fmtTzs(posGrossProfitToday)}`,
    `- Matumizi Leo: ${fmtTzs(posExpensesToday)}`,
    `- Mikopo Iliyotolewa Leo: ${fmtTzs(posCreditGivenToday)}`,
    `- Madeni Yaliyokusanywa Leo: ${fmtTzs(creditCollectedTotalToday)} (Cash: ${fmtTzs(creditCollectedCashToday)}, Simu/Benki: ${fmtTzs(creditCollectedDigitalToday)})`,
    ``,
    `3) HOTSPOT WI-FI:`,
    `- Vocha Leo: ${hotspotToday.length} (${fmtTzs(hotspotRevToday)})`,
    ``,
    `4) TAHADHARI & MADENI:`,
    `- Madeni Yote Nje: ${fmtTzs(totalReceivableTzs)} (Wateja ${debtors.length}, Waliochelewa: ${overdueDebtors.length})`,
    `- Stoo Chini / Imeisha: ${lowOrOutCount} bidhaa`,
    `- Zina-Expire / Zime-Expire: ${expiringOrExpiredCount} bidhaa`,
    ...pwLines,
  ];

  return { dateStr, body: lines.join('\n') };
}

const LAST_EVENING_SILENCE_ALERT_META_KEY = 'lastEveningSilenceAlertDateEat';

export interface EveningSilenceAlertSnapshot {
  dateStrEat: string;
  silentBusinesses: Array<{ id: string; name: string }>;
  openShiftsCount: number;
  silentCashPointBranches: Array<{ id: string; name: string }>;
  printWatcherAlerts: Array<{
    businessId: string;
    businessName: string;
    offlineDevices: number;
    unrecordedGapTzs: number;
  }>;
  expiredProductsCount: number;
  urgentExpiringProductsCount: number;
  hasAnyAlert: boolean;
  alertBody: string;
}

export function evaluateEveningSilenceAlertsSnapshot(
  targetDateEat?: string
): EveningSilenceAlertSnapshot {
  const eat = getEatDateAndHour();
  const dateStr = targetDateEat || eat.dateStr;
  const biz = getBusinessState();
  const money = getMoneyState();

  const silentBusinesses: Array<{ id: string; name: string }> = [];
  for (const b of biz.businesses) {
    const hasSaleToday = biz.sales.some(
      (s) =>
        s.businessId === b.id &&
        (s.status === 'COMPLETED' || s.status === 'PARTIAL_REFUND') &&
        toEatDateStr(s.completedAt || s.createdAt) === dateStr
    );
    const hasExpenseToday = biz.expenses.some(
      (e) => e.businessId === b.id && (e.expenseDate || toEatDateStr(e.createdAt)) === dateStr
    );
    if (!hasSaleToday && !hasExpenseToday) {
      silentBusinesses.push({ id: b.id, name: b.name });
    }
  }

  const openShiftsCount = biz.shifts.filter((sh) => sh.status === 'OPEN').length;

  const silentCashPointBranches: Array<{ id: string; name: string }> = [];
  for (const br of money.branches) {
    const hasTxToday = money.transactions.some(
      (tx) =>
        tx.branchId === br.id &&
        tx.status === 'CONFIRMED' &&
        tx.type !== 'REVERSAL' &&
        toEatDateStr(tx.createdAt) === dateStr
    );
    if (!hasTxToday) {
      silentCashPointBranches.push({ id: br.id, name: br.name });
    }
  }

  const pwOverview = getPrintWatcherOverviewSummaries();
  const printWatcherAlerts = pwOverview.summaries
    .filter((pw) => pw.activeDevices > 0 && (pw.offlineDevices > 0 || pw.unrecordedGapTzs > 0))
    .map((pw) => ({
      businessId: pw.businessId,
      businessName: pw.businessName,
      offlineDevices: pw.offlineDevices,
      unrecordedGapTzs: pw.unrecordedGapTzs,
    }));

  const todayMs = Date.parse(`${dateStr}T00:00:00Z`);
  let expiredProductsCount = 0;
  let urgentExpiringProductsCount = 0;
  for (const p of biz.products) {
    if (p.archived || !p.expiryDate || !/^\d{4}-\d{2}-\d{2}/.test(p.expiryDate)) continue;
    const expMs = Date.parse(`${p.expiryDate.slice(0, 10)}T00:00:00Z`);
    if (!Number.isFinite(expMs) || !Number.isFinite(todayMs)) continue;
    const daysLeft = Math.floor((expMs - todayMs) / 86_400_000);
    if (daysLeft < 0) expiredProductsCount += 1;
    else if (daysLeft <= 7) urgentExpiringProductsCount += 1;
  }

  const bulletLines: string[] = [];
  if (silentBusinesses.length > 0) {
    bulletLines.push(
      `• Maduka bila rekodi leo (${silentBusinesses.length}): ${silentBusinesses
        .map((b) => b.name)
        .join(', ')}`
    );
  }
  if (silentCashPointBranches.length > 0) {
    bulletLines.push(
      `• Cash Points bila muamala leo (${silentCashPointBranches.length}): ${silentCashPointBranches
        .map((b) => b.name)
        .join(', ')}`
    );
  }
  if (openShiftsCount > 0) {
    bulletLines.push(`• Zamu za POS bado ziko wazi (hazijafungwa): ${openShiftsCount}`);
  }
  for (const pw of printWatcherAlerts) {
    const parts: string[] = [];
    if (pw.offlineDevices > 0) parts.push(`PC ${pw.offlineDevices} nje ya mtandao`);
    if (pw.unrecordedGapTzs > 0) parts.push(`Pengo la Print ${fmtTzs(pw.unrecordedGapTzs)}`);
    bulletLines.push(`• Print Watcher (${pw.businessName}): ${parts.join(' · ')}`);
  }
  if (expiredProductsCount > 0 || urgentExpiringProductsCount > 0) {
    bulletLines.push(
      `• Tahadhari DLDM/Stoo: ${expiredProductsCount} zimeisha muda, ${urgentExpiringProductsCount} zinaisha ndani ya siku 7`
    );
  }

  const hasAnyAlert = bulletLines.length > 0;
  const alertBody = hasAnyAlert
    ? [
        `AVALON · TAHADHARI YA JIONI (${dateStr} · ${eat.timeStr})`,
        `Mambo yanayohitaji ukaguzi kabla ya kufunga siku:`,
        ...bulletLines,
        `Kagua kwenye AVALON Overview ili wafanyakazi wakamilishe rekodi zao.`,
      ].join('\n')
    : '';

  return {
    dateStrEat: dateStr,
    silentBusinesses,
    openShiftsCount,
    silentCashPointBranches,
    printWatcherAlerts,
    expiredProductsCount,
    urgentExpiringProductsCount,
    hasAnyAlert,
    alertBody,
  };
}

export async function runEveningSilenceAlertsIfDue(options?: {
  force?: boolean;
}): Promise<{ dispatched: boolean; reason: string }> {
  const settings = getMessagingSettingsRow();
  const eat = getEatDateAndHour();
  const recipient = (
    settings.ownerAlertPhone ||
    settings.businessWhatsapp ||
    settings.businessPhone ||
    '0613601119'
  ).trim();

  if (!recipient) {
    return { dispatched: false, reason: 'NO_RECIPIENT' };
  }
  if (!options?.force) {
    if (!settings.autoEodReportEnabled) {
      return { dispatched: false, reason: 'AUTO_ALERTS_DISABLED' };
    }
    const isPast2030 = eat.hour > 20 || (eat.hour === 20 && eat.minute >= 30);
    if (!isPast2030) {
      return { dispatched: false, reason: 'BEFORE_2030_EAT' };
    }
    const lastSent = getAppMetaValue(LAST_EVENING_SILENCE_ALERT_META_KEY);
    if (lastSent === eat.dateStr) {
      return { dispatched: false, reason: 'ALREADY_CHECKED_TODAY' };
    }
  }

  setAppMetaValue(LAST_EVENING_SILENCE_ALERT_META_KEY, eat.dateStr);
  const snap = evaluateEveningSilenceAlertsSnapshot(eat.dateStr);
  if (!snap.hasAnyAlert) {
    return { dispatched: false, reason: 'ALL_CLEAR' };
  }

  const alertChannels: Array<'WHATSAPP' | 'SMS'> =
    settings.autoReceiptChannel === 'BOTH'
      ? ['WHATSAPP', 'SMS']
      : settings.autoReceiptChannel === 'SMS'
      ? ['SMS']
      : ['WHATSAPP'];
  for (const ch of alertChannels) {
    const queued = enqueueOutboxMessage({
      channel: ch,
      recipient,
      subject: `AVALON Tahadhari ya Jioni (${eat.dateStr})`,
      body: snap.alertBody,
      relatedEntityType: 'SYSTEM_ALERT',
      relatedEntityId: `silence-${eat.dateStr}`,
      messageKind: 'REPORT',
      branchId: 'ALL',
      createdByUserId: 'system-scheduler',
      createdByName: 'AVALON 20:30 EAT Guard',
    });
    await dispatchOutboxItem(queued);
  }
  return { dispatched: true, reason: 'SENT' };
}

export async function dispatchConsolidatedEodReport(params: {
  channel?: 'WHATSAPP' | 'SMS' | 'BOTH';
  recipientOverride?: string;
  createdByUserId?: string | null;
  createdByName?: string | null;
}): Promise<{ dateStr: string; items: MessageOutboxItem[]; body: string }> {
  const settings = getMessagingSettingsRow();
  const recipient = (
    params.recipientOverride ||
    settings.ownerAlertPhone ||
    settings.businessWhatsapp ||
    settings.businessPhone ||
    '0613601119'
  ).trim();
  const { dateStr, body } = buildConsolidatedEodReportText();
  const mode = params.channel || settings.autoReceiptChannel || 'WHATSAPP';

  const channels: Array<'WHATSAPP' | 'SMS'> =
    mode === 'BOTH'
      ? ['WHATSAPP', 'SMS']
      : mode === 'SMS'
      ? ['SMS']
      : ['WHATSAPP'];

  const items: MessageOutboxItem[] = [];
  for (const ch of channels) {
    const queued = enqueueOutboxMessage({
      channel: ch,
      recipient,
      subject: `AVALON Ripoti ya Kufunga Siku (${dateStr})`,
      body,
      relatedEntityType: 'EOD_REPORT',
      relatedEntityId: dateStr,
      messageKind: 'REPORT',
      branchId: 'ALL',
      createdByUserId: params.createdByUserId ?? 'system-scheduler',
      createdByName: params.createdByName ?? 'AVALON Auto-Report',
    });
    items.push(await dispatchOutboxItem(queued));
  }
  return { dateStr, items, body };
}

async function runScheduledOverdueDebtReminders(dateStrEat: string): Promise<number> {
  const biz = getBusinessState();
  const nowMs = Date.now();
  const cooldownMs = 72 * 60 * 60 * 1000;

  const dueDebtors = biz.customers
    .filter((c) => {
      if (c.creditBalanceTzs <= 0) return false;
      if (!c.phone || c.phone.replace(/\D+/g, '').length < 9) return false;
      if (!c.creditDueDate || c.creditDueDate > dateStrEat) return false;
      if (c.lastCreditReminderAt) {
        const lastMs = Date.parse(c.lastCreditReminderAt);
        if (Number.isFinite(lastMs) && nowMs - lastMs < cooldownMs) return false;
      }
      return true;
    })
    .slice(0, 12);

  if (dueDebtors.length === 0) return 0;

  const bizMap = new Map(biz.businesses.map((b) => [b.id, b.name]));
  const settings = getMessagingSettingsRow();
  const reminderChannels: Array<'WHATSAPP' | 'SMS'> =
    settings.autoReceiptChannel === 'BOTH'
      ? ['WHATSAPP', 'SMS']
      : settings.autoReceiptChannel === 'SMS'
      ? ['SMS']
      : isWhatsAppBridgeConnected() ||
        Boolean((process.env.AVALON_WHATSAPP_WEBHOOK_URL || '').trim()) ||
        settings.autoReceiptChannel === 'WHATSAPP'
      ? ['WHATSAPP']
      : ['SMS'];

  const remindedIds: string[] = [];
  for (const cust of dueDebtors) {
    const bizName = bizMap.get(cust.businessId) || 'AVALON';
    const text = `Habari ${cust.name}, ukumbusho wa kirafiki kutoka ${bizName}: deni lako la ${fmtTzs(
      cust.creditBalanceTzs
    )} liliahidiwa kulipwa kufikia ${cust.creditDueDate}. Tafadhali wasiliana nasi kupitia ${
      settings.businessPhone
    } ili kulipa. Asante!`;
    for (const ch of reminderChannels) {
      const queued = enqueueOutboxMessage({
        channel: ch,
        recipient: cust.phone,
        subject: `Ukumbusho wa Deni · ${bizName}`,
        body: text,
        relatedEntityType: 'CUSTOMER_CREDIT',
        relatedEntityId: cust.id,
        messageKind: 'GENERAL',
        branchId: 'ALL',
        createdByUserId: 'system-scheduler',
        createdByName: 'AVALON Debt Reminder',
      });
      await dispatchOutboxItem(queued);
    }
    remindedIds.push(cust.id);
  }

  if (remindedIds.length > 0) {
    const nowIso = new Date().toISOString();
    withDbTransaction(() => {
      const fresh = getBusinessState();
      const idSet = new Set(remindedIds);
      for (const c of fresh.customers) {
        if (idSet.has(c.id)) {
          c.lastCreditReminderAt = nowIso;
        }
      }
      saveBusinessState(fresh);
    });
  }
  return remindedIds.length;
}

let hotspotExpiryTimer: ReturnType<typeof setInterval> | null = null;
let outboxRetryTimer: ReturnType<typeof setInterval> | null = null;
let automationTickRunning = false;

export function startHotspotAndMessagingWorkers(): void {
  setWhatsAppOnConnectedHandler(() => {
    void flushQueuedMessages().catch(() => {});
  });
  bootWhatsAppBridgeIfPaired();

  if (!hotspotExpiryTimer) {
    hotspotExpiryTimer = setInterval(() => {
      try {
        expireDueHotspotSessions();
        expireDueHotspotVoucherApplications();
      } catch {
        // Ignore transient SQLite lock
      }
    }, 15_000);
    if (typeof hotspotExpiryTimer.unref === 'function') hotspotExpiryTimer.unref();
  }
  if (!outboxRetryTimer) {
    outboxRetryTimer = setInterval(() => {
      if (automationTickRunning) return;
      automationTickRunning = true;
      void (async () => {
        try {
          await flushQueuedMessages();
          const settings = getMessagingSettingsRow();
          const eat = getEatDateAndHour();

          if (
            settings.autoEodReportEnabled &&
            settings.ownerAlertPhone &&
            eat.hour >= settings.autoEodReportHourEat &&
            settings.lastEodSentDateEat !== eat.dateStr
          ) {
            updateMessagingSettingsRow({ lastEodSentDateEat: eat.dateStr });
            await dispatchConsolidatedEodReport({
              channel: settings.autoReceiptChannel === 'SMS' ? 'SMS' : settings.autoReceiptChannel === 'BOTH' ? 'BOTH' : 'WHATSAPP',
            });
          }

          if (
            settings.autoDebtReminderEnabled &&
            eat.hour >= 10 &&
            settings.lastDebtReminderDateEat !== eat.dateStr
          ) {
            updateMessagingSettingsRow({ lastDebtReminderDateEat: eat.dateStr });
            await runScheduledOverdueDebtReminders(eat.dateStr);
          }

          await runEveningSilenceAlertsIfDue();
        } catch {
          // Non-fatal background cycle error
        } finally {
          automationTickRunning = false;
        }
      })();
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
  // HOTSPOT WI-FI (MULTI-ROUTER & APPLIED VOUCHERS)
  // =========================================================================

  // Anti-fraud helper: records security alert, writes audit log, & alerts Owner via WhatsApp/SMS
  const ownerAlertCooldowns = new Map<string, number>();
  const voucherVerifyFailures = new Map<string, { count: number; resetAt: number; lockedUntil: number }>();

  function recordVoucherVerifyFailure(
    key: string,
    maxAttempts: number
  ): { locked: boolean; count: number; retryAfterMin: number } {
    const now = Date.now();
    if (voucherVerifyFailures.size > 3000) {
      for (const [k, v] of voucherVerifyFailures.entries()) {
        if (v.resetAt <= now && v.lockedUntil <= now) voucherVerifyFailures.delete(k);
      }
    }
    const existing = voucherVerifyFailures.get(key);
    if (existing && existing.lockedUntil > now) {
      return {
        locked: true,
        count: existing.count,
        retryAfterMin: Math.max(1, Math.ceil((existing.lockedUntil - now) / 60_000)),
      };
    }
    const nextCount =
      existing && existing.resetAt > now ? existing.count + 1 : 1;
    const shouldLock = nextCount >= maxAttempts;
    const lockedUntil = shouldLock ? now + 15 * 60_000 : 0;
    voucherVerifyFailures.set(key, {
      count: nextCount,
      resetAt: existing && existing.resetAt > now ? existing.resetAt : now + 15 * 60_000,
      lockedUntil,
    });
    return {
      locked: shouldLock,
      count: nextCount,
      retryAfterMin: shouldLock ? 15 : 0,
    };
  }

  function clearVoucherVerifyFailures(key: string): void {
    voucherVerifyFailures.delete(key);
  }

  function isVoucherVerifyLocked(key: string): number {
    const entry = voucherVerifyFailures.get(key);
    if (!entry) return 0;
    const now = Date.now();
    if (entry.lockedUntil > now) {
      return Math.max(1, Math.ceil((entry.lockedUntil - now) / 60_000));
    }
    return 0;
  }

  async function triggerHotspotFraudAlert(params: {
    alertType: HotspotFraudAlertType;
    severity: 'WARNING' | 'CRITICAL';
    blocked: boolean;
    summary: string;
    actorUserId?: string | null;
    actorName?: string | null;
    branchId?: string | null;
    targetMac?: string | null;
    targetPhone?: string | null;
    clientIp?: string | null;
    voucherCode?: string | null;
    dedupeKey?: string;
  }): Promise<void> {
    try {
      recordHotspotSecurityAlert({
        alertType: params.alertType,
        severity: params.severity,
        blocked: params.blocked,
        summary: params.summary,
        actorUserId: params.actorUserId || null,
        actorName: params.actorName || null,
        branchId: params.branchId || null,
        targetMac: params.targetMac || null,
        targetPhone: params.targetPhone || null,
        clientIp: params.clientIp || null,
        voucherCode: params.voucherCode || null,
      });

      appendMoneyAuditDirect({
        userId: params.actorUserId || 'system-security',
        userName: params.actorName || 'AVALON Security Shield',
        userRole: 'MANAGER',
        branchId: params.branchId || 'ALL',
        deviceId: 'security-shield',
        action: 'PERMISSION_DENIED',
        summary: `[HOTSPOT FRAUD SHIELD · ${params.alertType}] ${params.summary}`,
        severity: params.severity,
      });

      const secSettings = getHotspotSecuritySettings();
      if (!secSettings.alertOwnerWhatsAppSms) return;

      const msgSettings = getMessagingSettingsRow();
      const ownerPhone = (
        msgSettings.ownerAlertPhone ||
        msgSettings.businessWhatsapp ||
        msgSettings.businessPhone ||
        ''
      ).trim();
      if (!ownerPhone || ownerPhone.replace(/\D+/g, '').length < 9) return;

      const now = Date.now();
      const dedupeKey =
        params.dedupeKey ||
        `${params.alertType}:${params.actorUserId || params.clientIp || params.targetMac || 'all'}`;
      const lastSentAt = ownerAlertCooldowns.get(dedupeKey) || 0;
      if (now - lastSentAt < 5 * 60_000) return;
      ownerAlertCooldowns.set(dedupeKey, now);

      const statusWord = params.blocked ? 'IMEZUIWA KIOTOMATIKI' : 'TAHADHARI';
      const body =
        `[AVALON WI-FI USALAMA · ${statusWord}]\n` +
        `Aina: ${params.alertType}\n` +
        `${params.summary}\n` +
        (params.actorName ? `Muhusika: ${params.actorName}\n` : '') +
        (params.targetMac ? `MAC: ${params.targetMac}\n` : '') +
        (params.targetPhone ? `Simu: ${params.targetPhone}\n` : '') +
        (params.voucherCode ? `Vocha: ${params.voucherCode}\n` : '') +
        `Fungua AVALON -> Hotspot Wi-Fi kukagua au kuondoa kizuizi.`;

      const smsQueued = enqueueOutboxMessage({
        channel: 'SMS',
        recipient: ownerPhone,
        subject: `AVALON TAHADHARI YA UTAPELI (${params.alertType})`,
        body,
        relatedEntityType: 'HOTSPOT_SECURITY',
        relatedEntityId: params.alertType,
        messageKind: 'SECURITY_ALERT',
        branchId: params.branchId || 'ALL',
        createdByUserId: 'system-security',
        createdByName: 'AVALON Fraud Shield',
      });
      await dispatchOutboxItem(smsQueued);

      const hasWaChannel =
        isWhatsAppBridgeConnected() ||
        Boolean((process.env.AVALON_WHATSAPP_WEBHOOK_URL || '').trim()) ||
        msgSettings.autoReceiptChannel === 'WHATSAPP' ||
        msgSettings.autoReceiptChannel === 'BOTH';
      if (hasWaChannel) {
        const waQueued = enqueueOutboxMessage({
          channel: 'WHATSAPP',
          recipient: ownerPhone,
          subject: `AVALON TAHADHARI YA UTAPELI (${params.alertType})`,
          body,
          relatedEntityType: 'HOTSPOT_SECURITY',
          relatedEntityId: params.alertType,
          messageKind: 'SECURITY_ALERT',
          branchId: params.branchId || 'ALL',
          createdByUserId: 'system-security',
          createdByName: 'AVALON Fraud Shield',
        });
        await dispatchOutboxItem(waQueued);
      }
    } catch {
      // Never crash request handling on alert dispatch error
    }
  }

  function evaluateStaffVoucherGuard(
    user: UserAccount,
    opts: { paymentMethod?: HotspotSession['paymentMethod']; branchId?: string | null }
  ): { allowed: true } | { allowed: false; status: number; error: string; alertType: HotspotFraudAlertType; severity: 'WARNING' | 'CRITICAL'; summary: string } {
    const sec = getHotspotSecuritySettings();
    if (user.role === 'OWNER') {
      return { allowed: true };
    }
    if (sec.emergencyLockdown) {
      return {
        allowed: false,
        status: 403,
        error: 'Utoaji wa vocha umesimamishwa kwa muda na Owner (Emergency Lockdown).',
        alertType: 'EMERGENCY_LOCKDOWN',
        severity: 'WARNING',
        summary: `${user.name} alijaribu kutoa vocha wakati Emergency Lockdown imewashwa.`,
      };
    }
    if (!sec.antiFraudEnabled) {
      return { allowed: true };
    }
    if (sec.blockFreeWithoutOwner && opts.paymentMethod === 'FREE') {
      return {
        allowed: false,
        status: 403,
        error: 'Vocha ya BURE (Promo) inahitaji idhini ya Owner pekee. Ombi limezuiwa kwa usalama.',
        alertType: 'FREE_VOUCHER_BLOCKED',
        severity: 'WARNING',
        summary: `${user.name} (${user.role}) alijaribu kuzalisha vocha ya BURE bila idhini ya Owner.`,
      };
    }
    if (sec.autoLockSuspiciousVoucherIssue) {
      const existingLocks = countRecentUnresolvedLockAlertsForActor(user.id, 60);
      if (existingLocks > 0) {
        return {
          allowed: false,
          status: 403,
          error:
            'Akaunti yako imefungiwa kwa muda kutoa vocha baada ya tahadhari ya usalama. Mwombe Owner afungue kizuizi.',
          alertType: 'STAFF_BURST',
          severity: 'CRITICAL',
          summary: `${user.name} alijaribu kutoa vocha akiwa tayari chini ya kizuizi cha usalama.`,
        };
      }
    }
    const recentCount = countRecentHotspotSessionsByStaff(user.id, 15);
    if (recentCount >= sec.maxVouchersPerStaff15Min) {
      return {
        allowed: false,
        status: sec.autoLockSuspiciousVoucherIssue ? 429 : 200,
        error: `Umezidi kikomo cha usalama (vocha ${sec.maxVouchersPerStaff15Min} ndani ya dakika 15). Tahadhari imetumwa kwa Owner.`,
        alertType: 'STAFF_BURST',
        severity: 'CRITICAL',
        summary: `${user.name} alifikia vocha ${recentCount} ndani ya dakika 15 (kikomo ni ${sec.maxVouchersPerStaff15Min}).`,
      } as const;
    }
    const recentRevokes = countRecentHotspotRevokesByStaff(user.id, 60);
    if (recentRevokes >= sec.maxRevokesPerStaffHour) {
      return {
        allowed: false,
        status: sec.autoLockSuspiciousVoucherIssue ? 403 : 200,
        error: `Utoaji wa vocha umezuiwa kwa sababu ya kukata vocha mara ${recentRevokes} ndani ya saa 1. Wasiliana na Owner.`,
        alertType: 'EXCESS_REVOKES',
        severity: 'CRITICAL',
        summary: `${user.name} amekata/kufunga vocha ${recentRevokes} ndani ya saa 1 (kikomo ni ${sec.maxRevokesPerStaffHour}).`,
      };
    }
    return { allowed: true };
  }

  app.get('/api/hotspot/state', requireAuth, (req: AuthedRequest, res) => {
    expireDueHotspotSessions();
    expireDueHotspotVoucherApplications();
    const user = req.authUser!;
    const routers = listHotspotRouters();
    const plans = listHotspotPlans(false);
    const allSessions = listHotspotSessions(200);
    const allApplications = listHotspotVoucherApplications({ limit: 150 });
    const fullSecSettings = getHotspotSecuritySettings();
    const sessions =
      user.role === 'OWNER' || user.role === 'AUDITOR'
        ? allSessions
        : allSessions.filter(
            (s) => !s.branchId || !user.branchId || s.branchId === user.branchId
          );
    const applications =
      user.role === 'OWNER' || user.role === 'AUDITOR'
        ? allApplications
        : allApplications.filter(
            (a) => !a.branchId || !user.branchId || a.branchId === user.branchId
          );
    const securityAlerts =
      user.role === 'CASHIER'
        ? []
        : listHotspotSecurityAlerts(60, false);
    const securitySettings: HotspotSecuritySettings =
      user.role === 'OWNER' || user.role === 'MANAGER' || user.role === 'AUDITOR'
        ? fullSecSettings
        : {
            antiFraudEnabled: fullSecSettings.antiFraudEnabled,
            blockFreeWithoutOwner: fullSecSettings.blockFreeWithoutOwner,
            autoLockSuspiciousVoucherIssue: fullSecSettings.autoLockSuspiciousVoucherIssue,
            alertOwnerWhatsAppSms: fullSecSettings.alertOwnerWhatsAppSms,
            emergencyLockdown: fullSecSettings.emergencyLockdown,
            maxVouchersPerStaff15Min: fullSecSettings.maxVouchersPerStaff15Min,
            maxRevokesPerStaffHour: fullSecSettings.maxRevokesPerStaffHour,
            maxFailedVoucherAttempts15Min: fullSecSettings.maxFailedVoucherAttempts15Min,
            maxPendingAppsPerCustomerHour: fullSecSettings.maxPendingAppsPerCustomerHour,
            updatedAt: fullSecSettings.updatedAt,
          };
    res.json({
      routers,
      plans,
      sessions,
      applications,
      securityAlerts,
      securitySettings,
      serverTimeIso: new Date().toISOString(),
    });
  });

  app.patch('/api/hotspot/security/settings', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kubadili mipangilio ya ulinzi wa Hotspot.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Partial<HotspotSecuritySettings>;
    const updated = updateHotspotSecuritySettings(body);
    appendMoneyAuditDirect({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      branchId: 'ALL',
      deviceId: req.authDeviceId || user.deviceId,
      action: 'SETTINGS_UPDATED',
      summary: `Owner updated Hotspot anti-fraud shield (Lockdown: ${updated.emergencyLockdown ? 'ON' : 'OFF'}, AutoLock: ${updated.autoLockSuspiciousVoucherIssue ? 'ON' : 'OFF'})`,
      severity: updated.emergencyLockdown ? 'WARNING' : 'INFO',
    });
    res.json({ ok: true, securitySettings: updated });
  });

  app.post('/api/hotspot/security/alerts/:id/resolve', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufunga au kuondoa kizuizi cha usalama.' });
      return;
    }
    const updated = resolveHotspotSecurityAlert(asStr(req.params.id).trim(), user.name);
    if (!updated) {
      res.status(404).json({ error: 'Tahadhari haikupatikana.' });
      return;
    }
    appendMoneyAuditDirect({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      branchId: updated.branchId || 'ALL',
      deviceId: req.authDeviceId || user.deviceId,
      action: 'SETTINGS_UPDATED',
      summary: `Owner resolved Hotspot security alert ${updated.id} (${updated.alertType})`,
      severity: 'INFO',
    });
    res.json({ ok: true, alert: updated });
  });

  app.post('/api/hotspot/security/alerts/resolve-all', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kusafisha tahadhari zote za usalama.' });
      return;
    }
    const count = resolveAllHotspotSecurityAlerts(user.name);
    res.json({ ok: true, resolvedCount: count });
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

  async function notifyRouterWebhookIfConfigured(
    routerId: string | null | undefined,
    payload: Record<string, unknown>
  ): Promise<void> {
    if (!routerId) return;
    try {
      const router = listHotspotRouters().find((r) => r.id === routerId);
      if (!router || !router.active || !router.controlUrl) return;
      const safeUrl = await assertSafePublicWebhookUrl(router.controlUrl);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      try {
        await fetch(safeUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Avalon-Router-Id': router.id,
            'X-Avalon-Event': String(payload.event || 'HOTSPOT_SYNC'),
          },
          body: JSON.stringify({
            routerId: router.id,
            ssid: router.ssid,
            timestamp: new Date().toISOString(),
            ...payload,
          }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Non-fatal; router will also pull on scheduled 15s sync
    }
  }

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
      syncIntervalSec?: unknown;
      strictMacBinding?: unknown;
    };
    const name = asStr(body.name).trim();
    const ssid = asStr(body.ssid).trim();
    const routerTypeRaw = (asStr(body.routerType).trim().toUpperCase() ||
      'HALOTEL_ROUTER') as HotspotRouterType;
    if (name.length < 2 || ssid.length < 2) {
      res.status(400).json({ error: 'Jina la Router na Wi-Fi SSID vinahitajika.' });
      return;
    }
    const validRouterTypes = new Set<string>([
      'MIKROTIK',
      'HUAWEI_CPE',
      'ZTE_CPE',
      'TPLINK_OMADA',
      'HALOTEL_ROUTER',
      'OPENWRT',
      'GENERIC_PORTAL',
      'MANUAL_GATEWAY',
    ]);
    if (!validRouterTypes.has(routerTypeRaw)) {
      res.status(400).json({
        error:
          'Aina ya router si sahihi. Chagua MikroTik, Huawei, ZTE, TP-Link, Halotel, OpenWrt, Generic au Manual.',
      });
      return;
    }
    const controlUrl = asStr(body.controlUrl).trim();
    if (controlUrl && !/^https:\/\//i.test(controlUrl)) {
      res.status(400).json({
        error: 'Webhook/Control URL ya router lazima ianze na https:// kwa usalama.',
      });
      return;
    }

    const result = upsertHotspotRouter({
      id: asStr(body.id).trim() || undefined,
      name,
      routerType: routerTypeRaw,
      ssid,
      branchId: asStr(body.branchId).trim() || null,
      ipOrHost: asStr(body.ipOrHost).trim(),
      controlUrl,
      active: typeof body.active === 'boolean' ? body.active : true,
      notes: asStr(body.notes).trim(),
      rotateToken: Boolean(body.rotateToken),
      syncIntervalSec:
        typeof body.syncIntervalSec === 'number' && Number.isFinite(body.syncIntervalSec)
          ? body.syncIntervalSec
          : undefined,
      strictMacBinding:
        typeof body.strictMacBinding === 'boolean' ? body.strictMacBinding : undefined,
    });
    res.status(201).json(result);
  });

  app.post('/api/hotspot/routers/:id/test-sync', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER' && user.role !== 'MANAGER') {
      res.status(403).json({ error: 'Only Owner or Manager can run router diagnostics.' });
      return;
    }
    const routerId = asStr(req.params.id).trim();
    const router = listHotspotRouters().find((r) => r.id === routerId);
    if (!router) {
      res.status(404).json({ error: 'Router haikupatikana.' });
      return;
    }

    const syncData = listHotspotSessionsForRouterSync(router.id);
    const intervalSec = Math.max(5, router.syncIntervalSec || 15);
    const lastSyncMs = router.lastSyncedAt ? Date.parse(router.lastSyncedAt) : NaN;
    const ageSec = Number.isFinite(lastSyncMs) ? Math.max(0, Math.floor((Date.now() - lastSyncMs) / 1000)) : null;

    const healthStatus: 'ONLINE' | 'DELAYED' | 'OFFLINE' | 'NEVER_SYNCED' =
      ageSec === null
        ? 'NEVER_SYNCED'
        : ageSec <= Math.max(60, intervalSec * 3)
          ? 'ONLINE'
          : ageSec <= 300
            ? 'DELAYED'
            : 'OFFLINE';

    let webhookCheck: { attempted: boolean; ok: boolean; detail: string } = {
      attempted: false,
      ok: false,
      detail: 'Hakuna HTTPS webhook URL iliyowekwa (router inatumia Auto-Pull Sync).',
    };

    if (router.controlUrl) {
      webhookCheck.attempted = true;
      try {
        const safeUrl = await assertSafePublicWebhookUrl(router.controlUrl);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        try {
          const pingRes = await fetch(safeUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Avalon-Router-Id': router.id,
              'X-Avalon-Event': 'HEALTH_PING',
            },
            body: JSON.stringify({
              event: 'HEALTH_PING',
              routerId: router.id,
              ssid: router.ssid,
              timestamp: new Date().toISOString(),
            }),
            signal: controller.signal,
          });
          webhookCheck = {
            attempted: true,
            ok: pingRes.ok,
            detail: pingRes.ok
              ? `Webhook ilijibu HTTP ${pingRes.status} kikamilifu.`
              : `Webhook ilijibu HTTP ${pingRes.status}.`,
          };
        } finally {
          clearTimeout(timer);
        }
      } catch (err) {
        webhookCheck = {
          attempted: true,
          ok: false,
          detail: err instanceof Error ? err.message : 'Imeshindwa kuwasiliana na webhook URL.',
        };
      }
    }

    res.json({
      ok: true,
      routerId: router.id,
      routerName: router.name,
      routerType: router.routerType,
      healthStatus,
      lastSyncedAt: router.lastSyncedAt || null,
      secondsSinceLastSync: ageSec,
      lastSyncIp: router.lastSyncIp || null,
      lastSyncSource: router.lastSyncSource || null,
      lastActiveCount: router.lastActiveCount || 0,
      routerUptime: router.routerUptime || null,
      routerModel: router.routerModel || null,
      activeSessionsCount: syncData.activeSessions.length,
      pendingDisconnectsCount: syncData.pendingDisconnects.length,
      webhookCheck,
      serverTimeIso: new Date().toISOString(),
    });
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

    const customerName = asStr(body.customerName).trim().slice(0, 80) || 'Mteja wa Wi-Fi';
    const customerPhone = asStr(body.customerPhone).trim().slice(0, 30);
    const rawMac = asStr(body.customerMac).trim();
    const normalizedMac = rawMac ? normalizeHotspotMacAddress(rawMac) : '';
    if (normalizedMac === 'INVALID') {
      res.status(400).json({ error: 'Muundo wa MAC address si sahihi (mfano: AA:BB:CC:11:22:33).' });
      return;
    }
    const customerIp = asStr(body.customerIp).trim().slice(0, 64);
    const branchId =
      user.role === 'OWNER'
        ? asStr(body.branchId).trim() || user.branchId || null
        : user.branchId || null;

    const guard = evaluateStaffVoucherGuard(user, { paymentMethod, branchId });
    if (!guard.allowed) {
      const sec = getHotspotSecuritySettings();
      const shouldBlock = guard.alertType === 'EMERGENCY_LOCKDOWN' || guard.alertType === 'FREE_VOUCHER_BLOCKED' || sec.autoLockSuspiciousVoucherIssue;
      void triggerHotspotFraudAlert({
        alertType: guard.alertType,
        severity: guard.severity,
        blocked: shouldBlock,
        summary: guard.summary,
        actorUserId: user.id,
        actorName: user.name,
        branchId,
        targetMac: normalizedMac || null,
        targetPhone: customerPhone || null,
      });
      if (shouldBlock) {
        res.status(guard.status === 200 ? 403 : guard.status).json({ error: guard.error });
        return;
      }
    }

    const session = createHotspotSession({
      customerName,
      customerPhone,
      customerMac: normalizedMac,
      customerIp,
      routerId: router?.id || routerId,
      routerName: router?.name || null,
      plan,
      paymentMethod,
      createdByUserId: user.id,
      createdByName: user.name,
      branchId,
    });

    void notifyRouterWebhookIfConfigured(session.routerId, {
      event: 'SESSION_CREATED',
      sessionId: session.id,
      voucherCode: session.voucherCode,
      customerMac: session.customerMac,
      speedLimitMbps: session.speedLimitMbps,
      expiresAt: session.expiresAt,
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

    const promoSpinToken = customerPhone
      ? issuePromoSpinToken({
          sourceType: 'HOTSPOT_VOUCHER',
          sourceRef: session.voucherCode,
          customerName,
          customerPhone,
          purchaseAmountTzs: plan.priceTzs,
          issuedByName: user.name,
        })
      : null;

    if (promoSpinToken) {
      appendMoneyAuditDirect({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        branchId: branchId || 'ALL',
        deviceId: req.authDeviceId || user.deviceId,
        action: 'PROMO_SPIN_TOKEN_ISSUED',
        summary: `Issued Promo Spin Token ${promoSpinToken.promoCode} (TZS ${promoSpinToken.tokenAmountTzs}) from Wi-Fi Voucher ${session.voucherCode} to ${customerPhone}`,
        severity: 'INFO',
      });
    }

    let queuedVoucherMsg: MessageOutboxItem | null = null;
    if (Boolean(body.sendVoucherSms) && customerPhone) {
      const settings = getMessagingSettingsRow();
      const expTimeStr = new Date(session.expiresAt).toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
      });
      const promoLine = promoSpinToken
        ? `\nPromo Spin Token (BURE): ${promoSpinToken.promoCode} (Thamani TZS ${promoSpinToken.tokenAmountTzs.toLocaleString('en-US')}) — Ingia /spin ushiriki bure!`
        : '';
      const msgBody =
        `AVALON WI-FI (${router?.ssid || 'AVALON-WIFI'})\n` +
        `Voucher: ${session.voucherCode}\n` +
        `Kifurushi: ${plan.name} · ${plan.speedLimitMbps} Mbps (TZS ${plan.priceTzs.toLocaleString('en-US')})\n` +
        `Muda unaisha saa: ${expTimeStr}` +
        promoLine +
        `\nAsante kwa kutumia mtandao wetu! Kwa msaada: ${settings.businessPhone}`;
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

    res.status(201).json({ session, voucherMessage: queuedVoucherMsg, promoSpinToken });
  });

  app.post('/api/hotspot/sessions/batch', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are read-only.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      planId?: unknown;
      routerId?: unknown;
      count?: unknown;
      paymentMethod?: unknown;
      labelPrefix?: unknown;
      branchId?: unknown;
    };
    const planId = asStr(body.planId).trim();
    const plan = listHotspotPlans(false).find((p) => p.id === planId && p.active);
    if (!plan) {
      res.status(404).json({ error: 'Hotspot package haikupatikana au haifanyi kazi.' });
      return;
    }
    const rawCount = Number(body.count || 0);
    if (!Number.isFinite(rawCount) || rawCount < 2 || rawCount > 50) {
      res.status(400).json({ error: 'Idadi ya vocha za batch lazima iwe kati ya 2 na 50.' });
      return;
    }
    const count = Math.round(rawCount);
    const routerId = asStr(body.routerId).trim() || null;
    const routers = listHotspotRouters();
    const router = routerId ? routers.find((r) => r.id === routerId) : routers[0];
    const payRaw = (asStr(body.paymentMethod).trim().toUpperCase() || 'CASH') as HotspotSession['paymentMethod'];
    const paymentMethod: HotspotSession['paymentMethod'] =
      payRaw === 'MOBILE_MONEY' || payRaw === 'HALOPESA' || payRaw === 'FREE' ? payRaw : 'CASH';
    const branchId =
      user.role === 'OWNER'
        ? asStr(body.branchId).trim() || user.branchId || null
        : user.branchId || null;

    const guard = evaluateStaffVoucherGuard(user, { paymentMethod, branchId });
    if (!guard.allowed) {
      res.status(guard.status === 200 ? 403 : guard.status).json({ error: guard.error });
      return;
    }
    if (user.role !== 'OWNER') {
      const sec = getHotspotSecuritySettings();
      if (sec.antiFraudEnabled) {
        const recentCount = countRecentHotspotSessionsByStaff(user.id, 15);
        if (recentCount + count > sec.maxVouchersPerStaff15Min) {
          void triggerHotspotFraudAlert({
            alertType: 'STAFF_BURST',
            severity: 'CRITICAL',
            blocked: true,
            summary: `${user.name} alijaribu kutengeneza batch ya vocha ${count} ambazo zingezidi kikomo cha ${sec.maxVouchersPerStaff15Min} ndani ya dakika 15.`,
            actorUserId: user.id,
            actorName: user.name,
            branchId,
          });
          res.status(429).json({
            error: `Batch ya vocha ${count} inazidi kikomo cha usalama (${sec.maxVouchersPerStaff15Min} ndani ya dakika 15). Mwombe Owner atengeneze batch kubwa.`,
          });
          return;
        }
      }
    }

    const labelPrefix = asStr(body.labelPrefix).trim().slice(0, 40) || 'Avalon Card';
    const result = createHotspotVoucherBatch({
      count,
      plan,
      routerId: router?.id || routerId,
      routerName: router?.name || null,
      paymentMethod,
      createdByUserId: user.id,
      createdByName: user.name,
      branchId,
      labelPrefix,
    });

    appendMoneyAuditDirect({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      branchId: branchId || 'ALL',
      deviceId: req.authDeviceId || user.deviceId,
      action: 'TRANSACTION_RECORDED',
      summary: `Generated Wi-Fi Voucher Batch ${result.batchId} (${count}x ${plan.name} @ TZS ${plan.priceTzs})`,
      severity: 'INFO',
    });

    res.status(201).json({
      ok: true,
      batchId: result.batchId,
      sessions: result.sessions,
    });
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
    void notifyRouterWebhookIfConfigured(updated.routerId, {
      event: 'SESSION_EXTENDED',
      sessionId: updated.id,
      voucherCode: updated.voucherCode,
      customerMac: updated.customerMac,
      expiresAt: updated.expiresAt,
    });
    res.json({ session: updated });
  });

  app.post('/api/hotspot/sessions/:id/reset-mac', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER' && user.role !== 'MANAGER') {
      res.status(403).json({
        error: 'Ni Owner au Manager pekee anayeweza kubadili au kufungua MAC ya kifaa cha vocha.',
      });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      newMac?: unknown;
      reason?: unknown;
    };
    try {
      const result = resetHotspotSessionMac(asStr(req.params.id).trim(), asStr(body.newMac).trim());
      if (!result) {
        res.status(404).json({ error: 'Hotspot session haikupatikana.' });
        return;
      }
      const reason = asStr(body.reason).trim() || 'Customer device MAC transferred by supervisor';
      appendMoneyAuditDirect({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        branchId: result.session.branchId || user.branchId || 'ALL',
        deviceId: req.authDeviceId || user.deviceId,
        action: 'SETTINGS_UPDATED',
        summary: `Reset Hotspot MAC for voucher ${result.session.voucherCode} (Old: ${result.previousMac || 'NONE'} -> New: ${result.session.customerMac || 'NEXT_DEVICE'}) · ${reason}`,
        severity: 'WARNING',
      });
      void notifyRouterWebhookIfConfigured(result.session.routerId, {
        event: 'MAC_RESET',
        sessionId: result.session.id,
        voucherCode: result.session.voucherCode,
        previousMac: result.previousMac,
        customerMac: result.session.customerMac,
      });
      res.json({ ok: true, previousMac: result.previousMac, session: result.session });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindwa kufungua MAC ya kifaa.',
      });
    }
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
    void notifyRouterWebhookIfConfigured(updated.routerId, {
      event: 'SESSION_REVOKED',
      sessionId: updated.id,
      voucherCode: updated.voucherCode,
      customerMac: updated.customerMac,
      reason,
    });
    appendMoneyAuditDirect({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      branchId: updated.branchId || user.branchId || 'ALL',
      deviceId: req.authDeviceId || user.deviceId,
      action: 'HOTSPOT_VOUCHER_REVOKED',
      summary: `Revoked Hotspot voucher ${updated.voucherCode} (${updated.customerName}) — ${reason}`,
      severity: 'INFO',
    });

    if (user.role !== 'OWNER') {
      const sec = getHotspotSecuritySettings();
      if (sec.antiFraudEnabled) {
        const revokeCount = countRecentHotspotRevokesByStaff(user.id, 60);
        if (revokeCount >= sec.maxRevokesPerStaffHour) {
          void triggerHotspotFraudAlert({
            alertType: 'EXCESS_REVOKES',
            severity: 'CRITICAL',
            blocked: sec.autoLockSuspiciousVoucherIssue,
            summary: `${user.name} amekata vocha ${revokeCount} ndani ya saa 1 (ya mwisho: ${updated.voucherCode} · TZS ${updated.amountTzs.toLocaleString()}).`,
            actorUserId: user.id,
            actorName: user.name,
            branchId: updated.branchId || user.branchId || null,
            targetMac: updated.customerMac || null,
            targetPhone: updated.customerPhone || null,
            voucherCode: updated.voucherCode,
          });
        }
      }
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

  app.post('/api/hotspot/sessions/bulk-delete', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta rekodi za Hotspot kwa jumla.' });
      return;
    }
    const ids = Array.isArray((req.body as { ids?: unknown })?.ids)
      ? ((req.body as { ids: unknown[] }).ids.filter((x): x is string => typeof x === 'string'))
      : [];
    if (ids.length === 0) {
      res.status(400).json({ error: 'Chagua rekodi angalau moja ya kufuta.' });
      return;
    }
    const deletedCount = deleteHotspotSessionsBulk(ids);
    if (deletedCount > 0) {
      appendMoneyAuditDirect({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        branchId: 'ALL',
        deviceId: user.deviceId,
        action: 'TRANSACTION_REVERSED',
        summary: `Owner bulk-deleted ${deletedCount} hotspot session(s)`,
        severity: 'WARNING',
      });
    }
    res.json({ ok: true, deletedCount });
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

  app.post('/api/hotspot/plans/bulk-delete', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta vifurushi kwa jumla.' });
      return;
    }
    const ids = Array.isArray((req.body as { ids?: unknown })?.ids)
      ? ((req.body as { ids: unknown[] }).ids.filter((x): x is string => typeof x === 'string'))
      : [];
    if (ids.length === 0) {
      res.status(400).json({ error: 'Chagua kifurushi angalau kimoja.' });
      return;
    }
    const deletedCount = deleteHotspotPlansBulk(ids);
    if (deletedCount > 0) {
      appendMoneyAuditDirect({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        branchId: 'ALL',
        deviceId: user.deviceId,
        action: 'BRANCH_UPDATED',
        summary: `Owner bulk-deleted ${deletedCount} hotspot plan(s)`,
        severity: 'WARNING',
      });
    }
    res.json({ ok: true, deletedCount });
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
  const MAC_STRICT_RE = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/;
  const ID_STRICT_RE = /^[a-zA-Z0-9_-]{3,64}$/;
  const VOUCHER_STRICT_RE = /^[A-Z0-9-]{4,24}$/;

  app.post('/api/hotspot/router-sync', (req, res) => {
    const authHeader = asStr(req.headers.authorization);
    const token = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : asStr(req.headers['x-avalon-router-token']).trim();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      routerId?: unknown;
      ackDisconnectedIds?: unknown;
      activeCount?: unknown;
      uptime?: unknown;
      model?: unknown;
      usageUpdates?: unknown;
    };
    const routerId = asStr(body.routerId).trim() || asStr(req.query.routerId).trim();
    const verifiedRouter = verifyHotspotRouterToken(routerId, token);
    if (!verifiedRouter) {
      res.status(401).json({ error: 'Invalid routerId or Bearer bridge token.' });
      return;
    }

    const syncIp = getPublicClientIp(req);
    if (Array.isArray(body.ackDisconnectedIds)) {
      const cleanIds = body.ackDisconnectedIds.filter(
        (x): x is string => typeof x === 'string' && x.trim().length > 0
      );
      markHotspotSessionsRouterSynced(cleanIds);
    }

    if (Array.isArray(body.usageUpdates)) {
      const validUpdates = body.usageUpdates
        .filter((u): u is Record<string, unknown> => Boolean(u && typeof u === 'object'))
        .map((u) => ({
          sessionId: typeof u.sessionId === 'string' ? u.sessionId.trim() : undefined,
          voucherCode: typeof u.voucherCode === 'string' ? u.voucherCode.trim().toUpperCase() : undefined,
          dataUsedMb: Number(u.dataUsedMb || 0),
        }))
        .filter((u) => (u.sessionId || u.voucherCode) && Number.isFinite(u.dataUsedMb));
      if (validUpdates.length > 0) {
        recordHotspotSessionsUsage(validUpdates);
      }
    }

    const syncData = listHotspotSessionsForRouterSync(verifiedRouter.id);
    const reportedCount =
      typeof body.activeCount === 'number' && Number.isFinite(body.activeCount)
        ? body.activeCount
        : syncData.activeSessions.length;

    recordHotspotRouterHeartbeat({
      routerId: verifiedRouter.id,
      syncIp,
      syncSource: 'ROUTER_SYNC',
      activeCount: reportedCount,
      uptime: asStr(body.uptime).trim(),
      model: asStr(body.model).trim(),
    });

    const nowMs = Date.now();
    res.json({
      ok: true,
      routerId: verifiedRouter.id,
      routerType: verifiedRouter.routerType,
      ssid: verifiedRouter.ssid,
      serverTimeIso: new Date().toISOString(),
      routerConfig: {
        syncIntervalSec: verifiedRouter.syncIntervalSec || 15,
        strictMacBinding: verifiedRouter.strictMacBinding !== false,
      },
      activeMacs: syncData.activeSessions.filter((s) => s.customerMac).map((s) => s.customerMac),
      activeVouchers: syncData.activeSessions.map((s) => {
        const expMs = Date.parse(s.expiresAt);
        return {
          id: s.id,
          voucherCode: s.voucherCode,
          customerMac: s.customerMac,
          customerIp: s.customerIp,
          planName: s.planName,
          speedLimitMbps: Math.max(1, s.speedLimitMbps || 3),
          dataCapMb: Math.max(0, s.dataCapMb || 0),
          dataUsedMb: Math.max(0, s.dataUsedMb || 0),
          expiresAt: s.expiresAt,
          remainingSeconds: Number.isFinite(expMs) ? Math.max(0, Math.floor((expMs - nowMs) / 1000)) : 0,
        };
      }),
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

  // MikroTik RouterOS v6 & v7 Zero-Touch Auto-Sync Script Endpoint (Bearer Token Protected)
  // MikroTik /system scheduler fetches this every 15s and runs `/import file-name=avalon-sync.rsc`
  app.get('/api/hotspot/mikrotik-sync', (req, res) => {
    const authHeader = asStr(req.headers.authorization);
    const token = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : asStr(req.headers['x-avalon-router-token']).trim();
    const routerId = asStr(req.query.routerId).trim();
    const verifiedRouter = verifyHotspotRouterToken(routerId, token);
    if (!verifiedRouter) {
      res.status(401).type('text/plain').send('# Unauthorized: invalid routerId or Bearer token\n');
      return;
    }

    const syncData = listHotspotSessionsForRouterSync(verifiedRouter.id);
    const rawCount = Number(req.query.activeCount);
    recordHotspotRouterHeartbeat({
      routerId: verifiedRouter.id,
      syncIp: getPublicClientIp(req),
      syncSource: 'MIKROTIK_SYNC',
      activeCount: Number.isFinite(rawCount) ? rawCount : syncData.activeSessions.length,
      uptime: asStr(req.query.uptime).trim(),
      model: asStr(req.query.model).trim(),
    });

    const lines: string[] = [
      `# AVALON WI-FI MIKROTIK AUTO-SYNC (${verifiedRouter.id})`,
      `# Generated: ${new Date().toISOString()}`,
    ];

    // 1. Ensure speed-limit Hotspot User Profiles exist for every active speed tier
    const speedTiers = new Set<number>();
    for (const s of syncData.activeSessions) {
      speedTiers.add(Math.max(1, Math.min(200, Math.round(s.speedLimitMbps || 3))));
    }
    for (const spd of speedTiers) {
      const profName = `avalon-${spd}m`;
      lines.push(
        `:if ([:len [/ip hotspot user profile find name="${profName}"]] = 0) do={ /ip hotspot user profile add name="${profName}" rate-limit="${spd}M/${spd}M" shared-users=1 keepalive-timeout=2m } else={ /ip hotspot user profile set [find name="${profName}"] rate-limit="${spd}M/${spd}M" shared-users=1 }`
      );
    }

    // 2. Provision active vouchers (MAC ip-binding + Simple Queue OR Hotspot User credential)
    const nowMs = Date.now();
    for (const s of syncData.activeSessions) {
      const safeId = ID_STRICT_RE.test(s.id) ? s.id : '';
      if (!safeId) continue;
      const commentTag = `avalon:${safeId}`;
      const spd = Math.max(1, Math.min(200, Math.round(s.speedLimitMbps || 3)));
      const profName = `avalon-${spd}m`;
      const remainingSec = Math.max(60, Math.floor((Date.parse(s.expiresAt) - nowMs) / 1000));
      const mac = (s.customerMac || '').trim().toUpperCase();
      const ip = (s.customerIp || '').trim();
      const safeCode = VOUCHER_STRICT_RE.test(s.voucherCode) ? s.voucherCode : '';

      if (MAC_STRICT_RE.test(mac)) {
        lines.push(
          `:if ([:len [/ip hotspot ip-binding find comment="${commentTag}"]] = 0) do={ /ip hotspot ip-binding add mac-address=${mac} type=bypassed comment="${commentTag}" }`
        );
        if (ip && net.isIPv4(ip)) {
          lines.push(
            `:if ([:len [/queue simple find name="${commentTag}"]] = 0) do={ /queue simple add name="${commentTag}" target="${ip}/32" max-limit="${spd}M/${spd}M" comment="${commentTag}" }`
          );
        }
      } else if (safeCode) {
        // Walk-in / Batch printed voucher without MAC yet: allow native Hotspot login with strict uptime & speed profile
        const limitBytesArg =
          s.dataCapMb && s.dataCapMb > 0 ? ` limit-bytes-total=${Math.round(s.dataCapMb) * 1048576}` : '';
        lines.push(
          `:if ([:len [/ip hotspot user find name="${safeCode}"]] = 0) do={ /ip hotspot user add name="${safeCode}" password="${safeCode}" limit-uptime=${remainingSec}s profile="${profName}"${limitBytesArg} comment="${commentTag}" }`
        );
      }
    }

    // 3. Disconnect & clean up expired/revoked vouchers immediately
    const ackIds: string[] = [];
    for (const s of syncData.pendingDisconnects) {
      const safeId = ID_STRICT_RE.test(s.id) ? s.id : '';
      const mac = (s.customerMac || '').trim().toUpperCase();
      const safeCode = VOUCHER_STRICT_RE.test(s.voucherCode) ? s.voucherCode : '';
      if (safeId) {
        const commentTag = `avalon:${safeId}`;
        lines.push(`/ip hotspot ip-binding remove [find comment="${commentTag}"]`);
        lines.push(`/queue simple remove [find comment="${commentTag}"]`);
        lines.push(`/ip hotspot user remove [find comment="${commentTag}"]`);
        ackIds.push(safeId);
      }
      if (MAC_STRICT_RE.test(mac)) {
        lines.push(`/ip hotspot active remove [find mac-address="${mac}"]`);
      }
      if (safeCode) {
        lines.push(`/ip hotspot active remove [find user="${safeCode}"]`);
      }
    }

    if (ackIds.length > 0) {
      const host = asStr(req.headers['x-forwarded-host']).split(',')[0].trim() || asStr(req.headers.host);
      const proto = req.protocol === 'https' || asStr(req.headers['x-forwarded-proto']).includes('https') ? 'https' : 'http';
      if (host && /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(host)) {
        const ackUrl = `${proto}://${host}/api/hotspot/mikrotik-ack?routerId=${encodeURIComponent(verifiedRouter.id)}&ids=${encodeURIComponent(ackIds.join(','))}`;
        lines.push(
          `:do { /tool fetch url="${ackUrl}" http-header-field="Authorization: Bearer ${token}" keep-result=no } on-error={}`
        );
      }
    }

    res.type('text/plain; charset=utf-8').send(lines.join('\n') + '\n');
  });

  app.all('/api/hotspot/mikrotik-ack', (req, res) => {
    const authHeader = asStr(req.headers.authorization);
    const token = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : asStr(req.headers['x-avalon-router-token']).trim();
    const routerId = asStr(req.query.routerId).trim() || asStr(req.body?.routerId).trim();
    const verifiedRouter = verifyHotspotRouterToken(routerId, token);
    if (!verifiedRouter) {
      res.status(401).json({ error: 'Invalid routerId or Bearer bridge token.' });
      return;
    }
    const rawIds = asStr(req.query.ids).trim() || asStr(req.body?.ids).trim();
    const ids = rawIds
      .split(',')
      .map((x) => x.trim())
      .filter((x) => ID_STRICT_RE.test(x));
    if (ids.length > 0) {
      markHotspotSessionsRouterSynced(ids);
    }
    recordHotspotRouterHeartbeat({
      routerId: verifiedRouter.id,
      syncIp: getPublicClientIp(req),
      syncSource: 'MIKROTIK_ACK',
    });
    res.json({ ok: true, acknowledged: ids.length });
  });

  // Multi-router Captive Portal Voucher Verification & MAC Binding (Bearer Token Protected)
  // MikroTik / Huawei / ZTE / TP-Link Omada / OpenWrt gateway calls this when user enters voucher.
  app.post('/api/hotspot/router-verify-voucher', (req, res) => {
    const authHeader = asStr(req.headers.authorization);
    const token = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : asStr(req.headers['x-avalon-router-token']).trim();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      routerId?: unknown;
      voucherCode?: unknown;
      customerMac?: unknown;
      mac?: unknown;
      customerIp?: unknown;
      ip?: unknown;
    };
    const routerId = asStr(body.routerId).trim() || asStr(req.query.routerId).trim();
    const verifiedRouter = verifyHotspotRouterToken(routerId, token);
    if (!verifiedRouter) {
      res.status(401).json({ authorized: false, error: 'Invalid routerId or Bearer bridge token.' });
      return;
    }

    recordHotspotRouterHeartbeat({
      routerId: verifiedRouter.id,
      syncIp: getPublicClientIp(req),
      syncSource: 'VOUCHER_VERIFY',
    });

    const voucherCode = asStr(body.voucherCode).trim().toUpperCase();
    if (!voucherCode || voucherCode.length < 4) {
      res.status(400).json({ authorized: false, error: 'Voucher code is required.' });
      return;
    }

    const rawMac = (asStr(body.customerMac) || asStr(body.mac)).trim();
    const suppliedMac = rawMac ? normalizeHotspotMacAddress(rawMac) : '';
    if (suppliedMac === 'INVALID') {
      res.status(400).json({ authorized: false, error: 'Muundo wa MAC address si sahihi.' });
      return;
    }
    const suppliedIp = (asStr(body.customerIp) || asStr(body.ip)).trim().slice(0, 64);
    const routerLockKey = suppliedMac
      ? `rtrmac:${suppliedMac}`
      : suppliedIp
        ? `rtrip:${suppliedIp}`
        : `rtr:${verifiedRouter.id}:${getPublicClientIp(req)}`;
    const sec = getHotspotSecuritySettings();

    if (sec.antiFraudEnabled && routerLockKey) {
      const lockedMin = isVoucherVerifyLocked(routerLockKey);
      if (lockedMin > 0) {
        res.status(429).json({
          authorized: false,
          error: `Kifaa hiki kimezuiwa kwa muda (dakika ${lockedMin}) kutokana na majaribio mengi yasiyo sahihi.`,
        });
        return;
      }
    }

    const session = findHotspotSessionByVoucher(voucherCode);
    if (!session) {
      if (sec.antiFraudEnabled) {
        const failRes = recordVoucherVerifyFailure(routerLockKey, sec.maxFailedVoucherAttempts15Min);
        if (failRes.locked) {
          void triggerHotspotFraudAlert({
            alertType: 'VOUCHER_BRUTE_FORCE',
            severity: 'CRITICAL',
            blocked: true,
            summary: `Router ${verifiedRouter.name} (${suppliedMac || suppliedIp || getPublicClientIp(req)}) ilipokea majaribio ${failRes.count} ya vocha feki (mwisho: ${voucherCode}) na imezuiwa dakika 15.`,
            targetMac: suppliedMac || null,
            clientIp: suppliedIp || getPublicClientIp(req),
            voucherCode,
          });
        }
      }
      res.status(404).json({ authorized: false, error: 'Vocha haijapatikana.' });
      return;
    }
    if (session.status !== 'ACTIVE') {
      res.status(403).json({
        authorized: false,
        status: session.status,
        error:
          session.status === 'EXPIRED'
            ? 'Muda au kifurushi cha vocha hii kimekwisha.'
            : `Vocha imefungwa (${session.revokedReason || session.status}).`,
      });
      return;
    }

    const strictBinding = verifiedRouter.strictMacBinding !== false;
    if (strictBinding && session.customerMac && suppliedMac && session.customerMac !== suppliedMac) {
      if (sec.antiFraudEnabled) {
        const failRes = recordVoucherVerifyFailure(routerLockKey, sec.maxFailedVoucherAttempts15Min);
        if (failRes.locked || failRes.count >= 2) {
          void triggerHotspotFraudAlert({
            alertType: 'MAC_SHARING_ABUSE',
            severity: failRes.locked ? 'CRITICAL' : 'WARNING',
            blocked: failRes.locked,
            summary: `Kifaa ${suppliedMac} kilijaribu kutumia vocha ${session.voucherCode} ambayo tayari imefungwa kwa ${session.customerMac} (jaribio la ${failRes.count}).`,
            branchId: session.branchId,
            targetMac: suppliedMac,
            targetPhone: session.customerPhone || null,
            clientIp: suppliedIp || null,
            voucherCode: session.voucherCode,
          });
        }
      }
      res.status(403).json({
        authorized: false,
        error: 'Vocha hii tayari imefungwa kwenye kifaa kingine.',
      });
      return;
    }

    clearVoucherVerifyFailures(routerLockKey);

    const updated =
      suppliedMac || suppliedIp
        ? bindHotspotSessionDevice(
            session.id,
            suppliedMac,
            suppliedIp,
            verifiedRouter.id,
            verifiedRouter.name
          ) || session
        : session;

    const plans = listHotspotPlans(false);
    const plan = plans.find((p) => p.id === updated.planId);
    const remainingSeconds = Math.max(
      0,
      Math.floor((Date.parse(updated.expiresAt) - Date.now()) / 1000)
    );

    res.json({
      authorized: remainingSeconds > 0,
      voucherCode: updated.voucherCode,
      planName: updated.planName,
      speedLimitMbps: Math.max(1, updated.speedLimitMbps || plan?.speedLimitMbps || 3),
      dataCapMb: Math.max(0, updated.dataCapMb ?? plan?.dataCapMb ?? 0),
      dataUsedMb: Math.max(0, updated.dataUsedMb || 0),
      expiresAt: updated.expiresAt,
      remainingSeconds,
      strictMacBinding: strictBinding,
      customerMac: updated.customerMac,
      customerIp: updated.customerIp,
    });
  });

  // =========================================================================
  // STAFF: APPLIED VOUCHERS WORKFLOW (MAOMBI YA VOCHA KUTOKA KWA WATEJA)
  // =========================================================================

  app.get('/api/hotspot/applications', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const statusFilter = asStr(req.query.status).trim().toUpperCase() || 'ALL';
    const allApps = listHotspotVoucherApplications({ status: statusFilter, limit: 150 });
    const applications =
      user.role === 'OWNER' || user.role === 'AUDITOR'
        ? allApps
        : allApps.filter((a) => !a.branchId || !user.branchId || a.branchId === user.branchId);
    res.json({ applications, serverTimeIso: new Date().toISOString() });
  });

  app.post('/api/hotspot/applications/:id/approve', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor ni wa ukaguzi tu, hawezi kuthibitisha vocha.' });
      return;
    }
    const applicationId = asStr(req.params.id).trim();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      routerId?: unknown;
    };
    const overrideRouterId = asStr(body.routerId).trim() || null;

    const guard = evaluateStaffVoucherGuard(user, { branchId: user.branchId || null });
    if (!guard.allowed) {
      const sec = getHotspotSecuritySettings();
      const shouldBlock = guard.alertType === 'EMERGENCY_LOCKDOWN' || sec.autoLockSuspiciousVoucherIssue;
      void triggerHotspotFraudAlert({
        alertType: guard.alertType,
        severity: guard.severity,
        blocked: shouldBlock,
        summary: guard.summary,
        actorUserId: user.id,
        actorName: user.name,
        branchId: user.branchId || null,
      });
      if (shouldBlock) {
        res.status(guard.status === 200 ? 403 : guard.status).json({ error: guard.error });
        return;
      }
    }

    try {
      const { application, session } = approveHotspotVoucherApplication({
        applicationId,
        processedByUserId: user.id,
        processedByName: user.name,
        overrideRouterId,
      });

      appendMoneyAuditDirect({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        branchId: application.branchId || user.branchId || 'ALL',
        deviceId: user.deviceId,
        action: 'HOTSPOT_VOUCHER_ISSUED',
        summary: `Approved customer applied voucher ${application.applicationCode} for ${application.customerName} (${session.voucherCode} · TZS ${session.amountTzs.toLocaleString()})`,
        severity: 'INFO',
      });

      const promoSpinToken = application.customerPhone
        ? issuePromoSpinToken({
            sourceType: 'HOTSPOT_VOUCHER',
            sourceRef: session.voucherCode,
            customerName: application.customerName,
            customerPhone: application.customerPhone,
            purchaseAmountTzs: session.amountTzs,
            issuedByName: user.name,
          })
        : null;

      if (promoSpinToken) {
        appendMoneyAuditDirect({
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          branchId: application.branchId || user.branchId || 'ALL',
          deviceId: user.deviceId,
          action: 'PROMO_SPIN_TOKEN_ISSUED',
          summary: `Issued Promo Spin Token ${promoSpinToken.promoCode} (TZS ${promoSpinToken.tokenAmountTzs}) for Wi-Fi application ${application.applicationCode}`,
          severity: 'INFO',
        });
      }

      void flushQueuedMessages().catch(() => {});

      res.json({ ok: true, application, session, promoSpinToken });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Imeshindwa kuthibitisha ombi.' });
    }
  });

  app.post('/api/hotspot/applications/:id/reject', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor ni wa ukaguzi tu.' });
      return;
    }
    const applicationId = asStr(req.params.id).trim();
    const updated = rejectHotspotVoucherApplication(applicationId, user.id, user.name);
    if (!updated) {
      res.status(404).json({ error: 'Ombi halikupatikana au lilishashughulikiwa.' });
      return;
    }
    appendMoneyAuditDirect({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      branchId: updated.branchId || user.branchId || 'ALL',
      deviceId: user.deviceId,
      action: 'HOTSPOT_VOUCHER_REVOKED',
      summary: `Rejected applied voucher ${updated.applicationCode} (${updated.customerName})`,
      severity: 'INFO',
    });
    res.json({ ok: true, application: updated });
  });

  app.delete('/api/hotspot/applications/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta ombi la vocha.' });
      return;
    }
    const id = asStr(req.params.id).trim();
    const deleted = deleteHotspotVoucherApplication(id);
    if (!deleted) {
      res.status(404).json({ error: 'Ombi halikupatikana.' });
      return;
    }
    res.json({ ok: true, deletedId: id });
  });

  app.post('/api/hotspot/applications/bulk-delete', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta maombi ya vocha kwa jumla.' });
      return;
    }
    const ids = Array.isArray((req.body as { ids?: unknown })?.ids)
      ? ((req.body as { ids: unknown[] }).ids.filter((x): x is string => typeof x === 'string'))
      : [];
    if (ids.length === 0) {
      res.status(400).json({ error: 'Chagua ombi angalau moja la kufuta.' });
      return;
    }
    const deletedCount = deleteHotspotVoucherApplicationsBulk(ids);
    if (deletedCount > 0) {
      appendMoneyAuditDirect({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        branchId: 'ALL',
        deviceId: user.deviceId,
        action: 'BRANCH_UPDATED',
        summary: `Owner bulk-deleted ${deletedCount} hotspot voucher application(s)`,
        severity: 'WARNING',
      });
    }
    res.json({ ok: true, deletedCount });
  });

  // =========================================================================
  // PUBLIC CUSTOMER WI-FI CAPTIVE PORTAL API (ZERO STAFF AUTH / HARDENED)
  // =========================================================================

  const PORTAL_HMAC_SECRET =
    (process.env.AVALON_AUTH_SECRET || '').trim() ||
    crypto.randomBytes(32).toString('hex');

  const publicPortalRateBuckets = new Map<string, { count: number; resetAt: number }>();
  function checkPublicPortalRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
    const now = Date.now();
    // Prune stale entries occasionally
    if (publicPortalRateBuckets.size > 2000) {
      for (const [k, v] of publicPortalRateBuckets.entries()) {
        if (v.resetAt <= now) publicPortalRateBuckets.delete(k);
      }
    }
    const existing = publicPortalRateBuckets.get(key);
    if (!existing || existing.resetAt <= now) {
      publicPortalRateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (existing.count >= maxRequests) {
      return false;
    }
    existing.count += 1;
    return true;
  }

  function getPublicClientIp(req: express.Request): string {
    const fwd = asStr(req.headers['x-forwarded-for']).split(',')[0].trim();
    return fwd || req.ip || 'unknown';
  }

  function signPublicApplicationToken(appId: string, code: string): string {
    return crypto
      .createHmac('sha256', PORTAL_HMAC_SECRET)
      .update(`${appId}:${code}`)
      .digest('hex')
      .slice(0, 32);
  }

  // Public Info: Active Plans & Wi-Fi SSIDs only (no internal tokens, IPs, or customer logs)
  app.get('/api/public/hotspot/portal-info', (_req, res) => {
    expireDueHotspotSessions();
    const plans = listHotspotPlans(true).map((p) => ({
      id: p.id,
      name: p.name,
      durationMinutes: p.durationMinutes,
      priceTzs: p.priceTzs,
      speedLimitMbps: p.speedLimitMbps,
      dataCapMb: p.dataCapMb,
    }));
    const routers = listHotspotRouters()
      .filter((r) => r.active)
      .map((r) => ({
        id: r.id,
        name: r.name,
        ssid: r.ssid,
        routerType: r.routerType,
        branchId: r.branchId,
      }));
    const msgSettings = getMessagingSettingsRow();
    res.json({
      plans,
      routers,
      supportPhone: msgSettings.businessPhone,
      supportWhatsapp: msgSettings.businessWhatsapp,
      serverTimeIso: new Date().toISOString(),
    });
  });

  // Public Apply: Customer fills Name, Phone, Device Type, selects Plan -> goes to Staff "APPLIED VOUCHERS"
  app.post('/api/public/hotspot/apply', (req, res) => {
    const ip = getPublicClientIp(req);
    if (!checkPublicPortalRateLimit(`apply:${ip}`, 10, 10 * 60_000)) {
      res.status(429).json({
        error: 'Maombi mengi mno kwa muda mfupi. Tafadhali subiri dakika chache au wasiliana na mhudumu.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      customerName?: unknown;
      customerPhone?: unknown;
      deviceType?: unknown;
      deviceMac?: unknown;
      planId?: unknown;
      routerId?: unknown;
      paymentPreference?: unknown;
    };

    const customerName = asStr(body.customerName).replace(/[<>]/g, '').trim();
    const rawPhone = asStr(body.customerPhone).trim();
    const phoneDigits = rawPhone.replace(/\D/g, '');
    const deviceType = asStr(body.deviceType).replace(/[<>]/g, '').trim();
    const rawDeviceMac = asStr(body.deviceMac).trim();
    const deviceMac = rawDeviceMac ? normalizeHotspotMacAddress(rawDeviceMac) : '';
    const planId = asStr(body.planId).trim();
    const routerId = asStr(body.routerId).trim() || null;
    const prefRaw = asStr(body.paymentPreference).trim().toUpperCase();
    const paymentPreference: 'CASH_COUNTER' | 'MOBILE_MONEY' | 'HALOPESA' =
      prefRaw === 'MOBILE_MONEY'
        ? 'MOBILE_MONEY'
        : prefRaw === 'HALOPESA'
          ? 'HALOPESA'
          : 'CASH_COUNTER';

    if (customerName.length < 2 || customerName.length > 60) {
      res.status(400).json({ error: 'Tafadhali jaza jina lako kamili (angalau herufi 2).' });
      return;
    }
    if (phoneDigits.length < 9 || phoneDigits.length > 15) {
      res.status(400).json({ error: 'Tafadhali weka namba ya simu sahihi (mfano: 07XX XXX XXX).' });
      return;
    }
    if (deviceType.length < 2 || deviceType.length > 50) {
      res.status(400).json({ error: 'Tafadhali taja aina ya simu au kifaa chako (mfano: Samsung A14, Tecno, iPhone).' });
      return;
    }
    if (deviceMac === 'INVALID') {
      res.status(400).json({ error: 'Muundo wa MAC address si sahihi.' });
      return;
    }
    if (!planId) {
      res.status(400).json({ error: 'Tafadhali chagua kifurushi cha Wi-Fi.' });
      return;
    }

    const sec = getHotspotSecuritySettings();
    if (sec.emergencyLockdown) {
      res.status(503).json({
        error: 'Huduma ya maombi mapya ya Wi-Fi imesimamishwa kwa muda. Tafadhali wasiliana na mhudumu dukani.',
      });
      return;
    }
    if (sec.antiFraudEnabled) {
      const pendingSpamCount = countRecentPendingAppsByPhoneOrMac(rawPhone, deviceMac, 60);
      if (pendingSpamCount >= sec.maxPendingAppsPerCustomerHour) {
        void triggerHotspotFraudAlert({
          alertType: 'APPLICATION_SPAM',
          severity: 'WARNING',
          blocked: true,
          summary: `Maombi ${pendingSpamCount} ya vocha yanayosubiri kutoka namba ${rawPhone}${deviceMac ? ` / MAC ${deviceMac}` : ''} ndani ya saa 1 yamezuiwa.`,
          targetMac: deviceMac || null,
          targetPhone: rawPhone,
          clientIp: ip,
        });
        res.status(429).json({
          error: `Tayari una maombi ${pendingSpamCount} yanayosubiri uthibitisho. Tafadhali lipia maombi hayo dukani au subiri dakika chache.`,
        });
        return;
      }
    }

    try {
      const appRecord = createHotspotVoucherApplication({
        customerName,
        customerPhone: rawPhone,
        deviceType,
        deviceMac,
        planId,
        routerId,
        paymentPreference,
      });
      const statusToken = signPublicApplicationToken(appRecord.id, appRecord.applicationCode);

      res.status(201).json({
        ok: true,
        application: {
          applicationCode: appRecord.applicationCode,
          customerName: appRecord.customerName,
          deviceType: appRecord.deviceType,
          planName: appRecord.planName,
          planPriceTzs: appRecord.planPriceTzs,
          planDurationMinutes: appRecord.planDurationMinutes,
          paymentPreference: appRecord.paymentPreference,
          status: appRecord.status,
          createdAt: appRecord.createdAt,
        },
        statusToken,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindwa kutuma ombi la vocha.',
      });
    }
  });

  // Public Status Poll: Customer checks if attendant has confirmed payment & issued voucher
  app.get('/api/public/hotspot/application-status', (req, res) => {
    const ip = getPublicClientIp(req);
    if (!checkPublicPortalRateLimit(`poll:${ip}`, 120, 5 * 60_000)) {
      res.status(429).json({ error: 'Maombi mengi mno. Subiri kidogo.' });
      return;
    }

    const code = asStr(req.query.code).trim().toUpperCase();
    const token = asStr(req.query.token).trim();
    const phoneDigits = asStr(req.query.phone).replace(/\D/g, '');
    if (!code) {
      res.status(400).json({ error: 'Kodi ya ombi inahitajika.' });
      return;
    }

    const found = findHotspotVoucherApplicationByCode(code);
    if (!found) {
      res.status(404).json({ error: 'Ombi halikupatikana.' });
      return;
    }

    // Require either valid HMAC statusToken OR matching last 4 digits of phone
    const expectedToken = signPublicApplicationToken(found.id, found.applicationCode);
    const tokenValid =
      token.length === expectedToken.length &&
      crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expectedToken));
    const storedDigits = found.customerPhone.replace(/\D/g, '');
    const phoneValid =
      phoneDigits.length >= 4 &&
      storedDigits.length >= 4 &&
      storedDigits.slice(-4) === phoneDigits.slice(-4);

    if (!tokenValid && !phoneValid) {
      res.status(403).json({ error: 'Uthibitisho wa namba ya simu au token haukuoana.' });
      return;
    }

    let sessionInfo: {
      voucherCode: string;
      status: string;
      expiresAt: string;
      remainingSeconds: number;
    } | null = null;
    if (found.status === 'APPROVED' && found.voucherCodeIssued) {
      const sess = findHotspotSessionByVoucher(found.voucherCodeIssued);
      if (sess) {
        const expMs = Date.parse(sess.expiresAt);
        sessionInfo = {
          voucherCode: sess.voucherCode,
          status: sess.status,
          expiresAt: sess.expiresAt,
          remainingSeconds: Number.isFinite(expMs) ? Math.max(0, Math.floor((expMs - Date.now()) / 1000)) : 0,
        };
      }
    }

    const promoSpinToken =
      found.status === 'APPROVED' && found.voucherCodeIssued
        ? findPromoSpinTokenBySource('HOTSPOT_VOUCHER', found.voucherCodeIssued)
        : null;

    res.json({
      applicationCode: found.applicationCode,
      customerName: found.customerName,
      planName: found.planName,
      planPriceTzs: found.planPriceTzs,
      status: found.status,
      voucherCodeIssued: found.status === 'APPROVED' ? found.voucherCodeIssued : undefined,
      session: sessionInfo,
      promoSpinToken,
    });
  });

  // Public Voucher Verify: Customer checks remaining time/validity of their voucher code
  app.post('/api/public/hotspot/verify-voucher', (req, res) => {
    const ip = getPublicClientIp(req);
    if (!checkPublicPortalRateLimit(`verify:${ip}`, 15, 5 * 60_000)) {
      res.status(429).json({ error: 'Majaribio mengi mno. Subiri dakika 5.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      voucherCode?: unknown;
      deviceMac?: unknown;
      routerId?: unknown;
    };
    const voucherCode = asStr(body.voucherCode).trim().toUpperCase();
    const rawMac = asStr(body.deviceMac).trim();
    const deviceMac = rawMac ? normalizeHotspotMacAddress(rawMac) : '';
    const routerId = asStr(body.routerId).trim() || undefined;
    if (!voucherCode || voucherCode.length < 4 || voucherCode.length > 24) {
      res.status(400).json({ error: 'Weka kodi sahihi ya vocha (mfano: AV-XXXX-XXXX).' });
      return;
    }
    if (deviceMac === 'INVALID') {
      res.status(400).json({ error: 'Muundo wa MAC address si sahihi.' });
      return;
    }

    const sec = getHotspotSecuritySettings();
    const failKey = deviceMac ? `pubmac:${deviceMac}` : `pubip:${ip}`;
    if (sec.antiFraudEnabled) {
      const lockedMin = isVoucherVerifyLocked(failKey);
      if (lockedMin > 0) {
        res.status(429).json({
          valid: false,
          error: `Umejaribu kodi zisizo sahihi mara nyingi. Subiri dakika ${lockedMin} au wasiliana na mhudumu.`,
        });
        return;
      }
    }

    let session = findHotspotSessionByVoucher(voucherCode);
    if (!session) {
      if (sec.antiFraudEnabled) {
        const failRes = recordVoucherVerifyFailure(failKey, sec.maxFailedVoucherAttempts15Min);
        if (failRes.locked) {
          void triggerHotspotFraudAlert({
            alertType: 'VOUCHER_BRUTE_FORCE',
            severity: 'CRITICAL',
            blocked: true,
            summary: `Mtu mwenye IP ${ip}${deviceMac ? ` (MAC ${deviceMac})` : ''} alikosea kodi ya vocha mara ${failRes.count} mfululizo (jaribio la mwisho: ${voucherCode}) na amefungiwa dakika 15.`,
            targetMac: deviceMac || null,
            clientIp: ip,
            voucherCode,
          });
          res.status(429).json({
            valid: false,
            error: 'Majaribio mengi yasiyo sahihi yamezuiwa kwa usalama. Wasiliana na mhudumu.',
          });
          return;
        }
      }
      res.status(404).json({ valid: false, error: 'Vocha hii haipo kwenye mfumo.' });
      return;
    }

    const expMs = Date.parse(session.expiresAt);
    const remainingSeconds = Number.isFinite(expMs) ? Math.max(0, Math.floor((expMs - Date.now()) / 1000)) : 0;
    const isActive = session.status === 'ACTIVE' && remainingSeconds > 0;

    const routersList = listHotspotRouters();
    const effectiveRouterId = routerId || session.routerId;
    const matchedRouter = effectiveRouterId
      ? routersList.find((r) => r.id === effectiveRouterId)
      : undefined;
    const strictBinding = matchedRouter ? matchedRouter.strictMacBinding !== false : true;

    let deviceBound = false;
    if (isActive && deviceMac) {
      if (strictBinding && session.customerMac && session.customerMac !== deviceMac) {
        if (sec.antiFraudEnabled) {
          const failRes = recordVoucherVerifyFailure(failKey, sec.maxFailedVoucherAttempts15Min);
          if (failRes.locked || failRes.count >= 2) {
            void triggerHotspotFraudAlert({
              alertType: 'MAC_SHARING_ABUSE',
              severity: failRes.locked ? 'CRITICAL' : 'WARNING',
              blocked: failRes.locked,
              summary: `Kifaa ${deviceMac} (IP ${ip}) kilijaribu kutumia vocha ${session.voucherCode} ya kifaa kingine (${session.customerMac}).`,
              branchId: session.branchId,
              targetMac: deviceMac,
              targetPhone: session.customerPhone || null,
              clientIp: ip,
              voucherCode: session.voucherCode,
            });
          }
        }
        res.status(403).json({
          valid: false,
          error: 'Vocha hii tayari imefungwa kwenye kifaa kingine.',
        });
        return;
      }
      if (!session.customerMac) {
        session =
          bindHotspotSessionDevice(
            session.id,
            deviceMac,
            ip,
            matchedRouter?.id || routerId,
            matchedRouter?.name
          ) || session;
        deviceBound = true;
      }
    }

    clearVoucherVerifyFailures(failKey);

    res.json({
      valid: isActive,
      voucherCode: session.voucherCode,
      planName: session.planName,
      speedLimitMbps: Math.max(1, session.speedLimitMbps || 3),
      dataCapMb: Math.max(0, session.dataCapMb || 0),
      dataUsedMb: Math.max(0, session.dataUsedMb || 0),
      status: session.status,
      expiresAt: session.expiresAt,
      remainingSeconds,
      routerName: session.routerName || matchedRouter?.name || 'Avalon Wi-Fi',
      deviceBound,
      macLocked: Boolean(session.customerMac),
    });
  });

  // =========================================================================
  // DIRECT IN-APP EMAIL / SMS / WHATSAPP + PERSISTENT OUTBOX
  // =========================================================================

  const isWifiOnlyStaff = (user: UserAccount) =>
    user.role !== 'OWNER' && user.moduleAccess === 'HOTSPOT_WIFI';

  app.get('/api/messages/state', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (isWifiOnlyStaff(user)) {
      res.status(403).json({ error: 'Akaunti hii ina ruhusa ya Wi-Fi & Hotspot pekee.' });
      return;
    }
    const isOwner = user.role === 'OWNER';
    const isMgr = user.role === 'MANAGER' || user.role === 'BUSINESS_MANAGER';
    const rawSettings = getMessagingSettingsRow();
    const settings: MessagingSettings = {
      systemEmail: rawSettings.systemEmail,
      businessPhone: rawSettings.businessPhone,
      businessWhatsapp: rawSettings.businessWhatsapp,
      autoThankYouEnabled: rawSettings.autoThankYouEnabled,
      thankYouTemplate: rawSettings.thankYouTemplate,
      autoSendPosReceiptEnabled: rawSettings.autoSendPosReceiptEnabled,
      autoReceiptChannel: rawSettings.autoReceiptChannel,
      autoEodReportEnabled: rawSettings.autoEodReportEnabled,
      autoEodReportHourEat: rawSettings.autoEodReportHourEat,
      ownerAlertPhone: isOwner ? rawSettings.ownerAlertPhone : '',
      autoDebtReminderEnabled: rawSettings.autoDebtReminderEnabled,
      lastEodSentDateEat: rawSettings.lastEodSentDateEat,
      lastDebtReminderDateEat: rawSettings.lastDebtReminderDateEat,
      smsGatewayMode: rawSettings.smsGatewayMode,
      hasDeviceBridgeToken: isOwner
        ? rawSettings.hasDeviceBridgeToken || Boolean((process.env.AVALON_DEVICE_BRIDGE_TOKEN || '').trim())
        : false,
      smtpConfigured: isOwner ? isSmtpConfigured() : false,
      smsWebhookConfigured: isOwner ? Boolean((process.env.AVALON_SMS_WEBHOOK_URL || '').trim()) : false,
      whatsappWebhookConfigured: isOwner
        ? Boolean((process.env.AVALON_WHATSAPP_WEBHOOK_URL || '').trim())
        : false,
      whatsappBridgeConnected: isWhatsAppBridgeConnected(),
      updatedAt: rawSettings.updatedAt,
    };
    const channelFilter = asStr(req.query.channel).trim().toUpperCase() as MessageChannel | '';
    const allMessages = listOutboxMessages({
      ...(channelFilter === 'EMAIL' || channelFilter === 'SMS' || channelFilter === 'WHATSAPP'
        ? { channel: channelFilter }
        : {}),
      limit: 150,
    });
    const scopedMessages = isOwner
      ? allMessages
      : allMessages.filter((m) => {
          if (m.messageKind === 'REPORT' || m.messageKind === 'SECURITY_ALERT') return false;
          if (user.role === 'AUDITOR') return true;
          if (isMgr) {
            return (
              m.createdByUserId === user.id ||
              (user.branchId && m.branchId === user.branchId)
            );
          }
          return m.createdByUserId === user.id || (user.branchId && m.branchId === user.branchId);
        });
    const counts = isOwner
      ? getOutboxCounts()
      : scopedMessages.reduce(
          (acc, m) => {
            if (m.status === 'QUEUED') acc.queued += 1;
            else if (m.status === 'SENT') acc.sent += 1;
            else if (m.status === 'FAILED') acc.failed += 1;
            return acc;
          },
          { queued: 0, sent: 0, failed: 0 }
        );
    res.json({ settings, messages: scopedMessages, counts });
  });

  app.get('/api/messages/contacts', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (isWifiOnlyStaff(user)) {
      res.status(403).json({ error: 'Akaunti hii ina ruhusa ya Wi-Fi & Hotspot pekee.' });
      return;
    }
    const q = asStr(req.query.q).trim().slice(0, 120);
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) ? Math.max(10, Math.min(300, Math.floor(rawLimit))) : 120;
    const result = listUnifiedContacts(q, limit);
    res.json(result);
  });

  app.post('/api/messages/contacts/import', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (isWifiOnlyStaff(user)) {
      res.status(403).json({ error: 'Akaunti hii ina ruhusa ya Wi-Fi & Hotspot pekee.' });
      return;
    }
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

  app.post('/api/messages/contacts/bulk-delete', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta contacts kwa jumla.' });
      return;
    }
    const ids = Array.isArray((req.body as { ids?: unknown })?.ids)
      ? ((req.body as { ids: unknown[] }).ids.filter((x): x is string => typeof x === 'string'))
      : [];
    if (ids.length === 0) {
      res.status(400).json({ error: 'Chagua angalau contact moja ya kufuta.' });
      return;
    }
    const deletedCount = deleteSavedContactsBulk(ids);
    if (deletedCount > 0) {
      appendMoneyAuditDirect({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        branchId: 'ALL',
        deviceId: user.deviceId,
        action: 'BRANCH_UPDATED',
        summary: `Owner bulk-deleted ${deletedCount} saved contact(s)`,
        severity: 'WARNING',
      });
    }
    res.json({ ok: true, deletedCount });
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
      autoSendPosReceiptEnabled?: unknown;
      autoReceiptChannel?: unknown;
      autoEodReportEnabled?: unknown;
      autoEodReportHourEat?: unknown;
      ownerAlertPhone?: unknown;
      autoDebtReminderEnabled?: unknown;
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

    const autoChRaw = asStr(body.autoReceiptChannel).trim().toUpperCase();
    const autoReceiptChannel: 'WHATSAPP' | 'SMS' | 'BOTH' | undefined =
      autoChRaw === 'WHATSAPP' || autoChRaw === 'SMS' || autoChRaw === 'BOTH'
        ? autoChRaw
        : undefined;
    const rawEodHour = body.autoEodReportHourEat !== undefined ? Number(body.autoEodReportHourEat) : undefined;
    const autoEodReportHourEat =
      typeof rawEodHour === 'number' && Number.isFinite(rawEodHour)
        ? Math.max(0, Math.min(23, Math.floor(rawEodHour)))
        : undefined;

    const updated = updateMessagingSettingsRow({
      systemEmail: nextEmail || undefined,
      businessPhone: asStr(body.businessPhone).trim() || undefined,
      businessWhatsapp: asStr(body.businessWhatsapp).trim() || undefined,
      autoThankYouEnabled:
        typeof body.autoThankYouEnabled === 'boolean' ? body.autoThankYouEnabled : undefined,
      thankYouTemplate: asStr(body.thankYouTemplate).trim() || undefined,
      autoSendPosReceiptEnabled:
        typeof body.autoSendPosReceiptEnabled === 'boolean'
          ? body.autoSendPosReceiptEnabled
          : undefined,
      autoReceiptChannel,
      autoEodReportEnabled:
        typeof body.autoEodReportEnabled === 'boolean' ? body.autoEodReportEnabled : undefined,
      autoEodReportHourEat,
      ownerAlertPhone: asStr(body.ownerAlertPhone).trim() || undefined,
      autoDebtReminderEnabled:
        typeof body.autoDebtReminderEnabled === 'boolean'
          ? body.autoDebtReminderEnabled
          : undefined,
      smsGatewayMode,
    });
    res.json({
      settings: {
        systemEmail: updated.systemEmail,
        businessPhone: updated.businessPhone,
        businessWhatsapp: updated.businessWhatsapp,
        autoThankYouEnabled: updated.autoThankYouEnabled,
        thankYouTemplate: updated.thankYouTemplate,
        autoSendPosReceiptEnabled: updated.autoSendPosReceiptEnabled,
        autoReceiptChannel: updated.autoReceiptChannel,
        autoEodReportEnabled: updated.autoEodReportEnabled,
        autoEodReportHourEat: updated.autoEodReportHourEat,
        ownerAlertPhone: updated.ownerAlertPhone,
        autoDebtReminderEnabled: updated.autoDebtReminderEnabled,
        lastEodSentDateEat: updated.lastEodSentDateEat,
        lastDebtReminderDateEat: updated.lastDebtReminderDateEat,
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

  app.post('/api/messages/eod-report/send-now', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER' && user.role !== 'BUSINESS_MANAGER' && user.role !== 'MANAGER') {
      res.status(403).json({ error: 'Owner or Manager role required to dispatch End-of-Day Z-Report.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      channel?: unknown;
      recipient?: unknown;
    };
    const chRaw = asStr(body.channel).trim().toUpperCase();
    const channel: 'WHATSAPP' | 'SMS' | 'BOTH' | undefined =
      chRaw === 'WHATSAPP' || chRaw === 'SMS' || chRaw === 'BOTH' ? chRaw : undefined;
    const recipientOverride = asStr(body.recipient).trim() || undefined;
    const result = await dispatchConsolidatedEodReport({
      channel,
      recipientOverride,
      createdByUserId: user.id,
      createdByName: user.name,
    });
    updateMessagingSettingsRow({ lastEodSentDateEat: result.dateStr });
    res.json({
      ok: true,
      dateStr: result.dateStr,
      body: result.body,
      items: result.items,
      counts: getOutboxCounts(),
    });
  });

  app.get('/api/messages/whatsapp-bridge/status', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (isWifiOnlyStaff(user)) {
      res.status(403).json({ error: 'Akaunti hii ina ruhusa ya Wi-Fi & Hotspot pekee.' });
      return;
    }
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
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      accessCode?: unknown;
    };
    const foundOwner = findStoredUserById(user.id);
    if (!foundOwner || !verifyUserAccessCode(foundOwner, body.accessCode)) {
      appendMoneyAuditDirect({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        branchId: user.branchId || 'ALL',
        deviceId: user.deviceId || 'WEB',
        action: 'PERMISSION_DENIED',
        summary: 'Blocked Bridge Token rotation: invalid or missing Owner PIN/access code.',
        severity: 'WARNING',
      });
      res.status(401).json({
        error:
          'PIN / Msimbo wa Mmiliki si sahihi. Weka PIN sahihi ili uweze kutengeneza au kubadili Bridge Token.',
      });
      return;
    }
    const plainToken = rotateDeviceBridgeToken();
    appendMoneyAuditDirect({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      branchId: user.branchId || 'ALL',
      deviceId: user.deviceId || 'WEB',
      action: 'SETTINGS_UPDATED',
      summary: 'Owner verified PIN and rotated Android SIM Bridge Token.',
      severity: 'INFO',
    });
    res.json({ ok: true, bridgeToken: plainToken });
  });

  // Queue & dispatch a single message or batch (e.g. receipt + customer thank-you)
  app.post('/api/messages/send', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (isWifiOnlyStaff(user)) {
      res.status(403).json({ error: 'Akaunti hii ina ruhusa ya Wi-Fi & Hotspot pekee.' });
      return;
    }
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
      mediaBase64?: unknown;
      mediaMimeType?: unknown;
      mediaFileName?: unknown;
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

    let mediaAttachment: WhatsAppMediaAttachment | null = null;
    if ((channel === 'WHATSAPP' || channel === 'EMAIL') && body.mediaBase64) {
      const mimeRaw = asStr(body.mediaMimeType).trim().toLowerCase();
      if (mimeRaw !== 'image/png' && mimeRaw !== 'image/jpeg' && mimeRaw !== 'application/pdf') {
        res.status(400).json({ error: 'Aina ya faili hairuhusiwi (PNG, JPEG au PDF pekee).' });
        return;
      }
      if ((messageKind === 'RECEIPT' || messageKind === 'HOTSPOT_VOUCHER') && mimeRaw === 'application/pdf') {
        res.status(400).json({
          error: 'Risiti hutumwa kama Picha (PNG/JPG) yenye Muhuri wa AVALON pekee — si PDF.',
        });
        return;
      }
      const cleanB64 = asStr(body.mediaBase64)
        .replace(/^data:[^;]+;base64,/, '')
        .replace(/\s+/g, '');
      if (!cleanB64 || !/^[A-Za-z0-9+/=]+$/.test(cleanB64)) {
        res.status(400).json({ error: 'Data ya picha si sahihi.' });
        return;
      }
      // Approximate decoded size limit: 2.5 MB
      if (Math.floor((cleanB64.length * 3) / 4) > 2.5 * 1024 * 1024) {
        res.status(400).json({ error: 'Ukubwa wa picha ya risiti unazidi 2.5MB.' });
        return;
      }
      mediaAttachment = {
        base64: cleanB64,
        mimeType: mimeRaw,
        fileName:
          asStr(body.mediaFileName).trim() ||
          (mimeRaw === 'application/pdf' ? 'AVALON-Document.pdf' : 'AVALON-Receipt.png'),
      };
    }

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
    if (mediaAttachment) {
      saveOutboxMessageMedia({
        outboxId: queued.id,
        mimeType: mediaAttachment.mimeType,
        fileName: mediaAttachment.fileName,
        base64: mediaAttachment.base64,
      });
    }
    const dispatched = await dispatchOutboxItem(queued, mediaAttachment);
    const mediaSent = Boolean(
      mediaAttachment &&
        dispatched.status === 'SENT' &&
        (channel === 'EMAIL' || (channel === 'WHATSAPP' && isWhatsAppBridgeConnected()))
    );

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

    res.status(201).json({ message: dispatched, thankYouMessage, mediaSent });
  });

  // Bulk flush offline browser outbox items when phone comes back online
  app.post('/api/messages/sync-offline', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (isWifiOnlyStaff(user)) {
      res.status(403).json({ error: 'Akaunti hii ina ruhusa ya Wi-Fi & Hotspot pekee.' });
      return;
    }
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

  app.post('/api/messages/retry-all', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (isWifiOnlyStaff(user)) {
      res.status(403).json({ error: 'Akaunti hii ina ruhusa ya Wi-Fi & Hotspot pekee.' });
      return;
    }
    if (user.role !== 'OWNER' && user.role !== 'MANAGER' && user.role !== 'BUSINESS_MANAGER') {
      res.status(403).json({ error: 'Huna ruhusa ya kutuma upya foleni yote ya ujumbe.' });
      return;
    }
    const summary = await flushQueuedMessages();
    const isOwner = user.role === 'OWNER';
    const allMessages = listOutboxMessages({ limit: 150 });
    const messages = isOwner
      ? allMessages
      : allMessages.filter(
          (m) =>
            m.messageKind !== 'REPORT' &&
            m.messageKind !== 'SECURITY_ALERT' &&
            (m.createdByUserId === user.id || (user.branchId && m.branchId === user.branchId))
        );
    const counts = isOwner
      ? getOutboxCounts()
      : messages.reduce(
          (acc, m) => {
            if (m.status === 'QUEUED') acc.queued += 1;
            else if (m.status === 'SENT') acc.sent += 1;
            else if (m.status === 'FAILED') acc.failed += 1;
            return acc;
          },
          { queued: 0, sent: 0, failed: 0 }
        );
    res.json({ ...summary, messages, counts });
  });

  app.post('/api/messages/:id/mark-sent', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (isWifiOnlyStaff(user)) {
      res.status(403).json({ error: 'Akaunti hii ina ruhusa ya Wi-Fi & Hotspot pekee.' });
      return;
    }
    if (user.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are read-only.' });
      return;
    }
    const targetId = asStr(req.params.id);
    const existing = listOutboxMessages({ limit: 300 }).find((m) => m.id === targetId);
    if (!existing) {
      res.status(404).json({ error: 'Ujumbe haukupatikana.' });
      return;
    }
    if (
      user.role !== 'OWNER' &&
      (existing.messageKind === 'REPORT' ||
        existing.messageKind === 'SECURITY_ALERT' ||
        (existing.createdByUserId !== user.id &&
          (!user.branchId || existing.branchId !== user.branchId)))
    ) {
      res.status(403).json({ error: 'Huna ruhusa ya kubadili ujumbe huu.' });
      return;
    }
    const updated = updateOutboxMessageStatus({
      id: targetId,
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
    const user = req.authUser!;
    if (isWifiOnlyStaff(user)) {
      res.status(403).json({ error: 'Akaunti hii ina ruhusa ya Wi-Fi & Hotspot pekee.' });
      return;
    }
    if (user.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are read-only.' });
      return;
    }
    const messages = listOutboxMessages({ limit: 300 });
    const item = messages.find((m) => m.id === asStr(req.params.id));
    if (!item) {
      res.status(404).json({ error: 'Ujumbe haukupatikana.' });
      return;
    }
    if (
      user.role !== 'OWNER' &&
      (item.messageKind === 'REPORT' ||
        item.messageKind === 'SECURITY_ALERT' ||
        (item.createdByUserId !== user.id && (!user.branchId || item.branchId !== user.branchId)))
    ) {
      res.status(403).json({ error: 'Huna ruhusa ya kutuma upya ujumbe huu.' });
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

  app.post('/api/messages/bulk-delete', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta rekodi za ujumbe kwa jumla.' });
      return;
    }
    const ids = Array.isArray((req.body as { ids?: unknown })?.ids)
      ? ((req.body as { ids: unknown[] }).ids.filter((x): x is string => typeof x === 'string'))
      : [];
    if (ids.length === 0) {
      res.status(400).json({ error: 'Chagua ujumbe angalau mmoja wa kufuta.' });
      return;
    }
    const deletedCount = deleteOutboxMessagesBulk(ids);
    if (deletedCount > 0) {
      appendMoneyAuditDirect({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        branchId: 'ALL',
        deviceId: user.deviceId,
        action: 'BRANCH_UPDATED',
        summary: `Owner bulk-deleted ${deletedCount} outbox message(s)`,
        severity: 'WARNING',
      });
    }
    const counts = getOutboxCounts();
    res.json({ ok: true, deletedCount, counts });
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
