import crypto from 'node:crypto';
import type express from 'express';
import {
  appendMoneyAuditDirect,
  bulkMarkPrintWatcherJobsReconciled,
  createPrintWatcherDevice,
  deletePrintWatcherDevice,
  findPrintWatcherDeviceWithHashByTokenHash,
  getBusinessState,
  getPrintWatcherDeviceById,
  getPrintWatcherJobById,
  insertPrintWatcherJobIdempotent,
  listPrintWatcherDevices,
  listPrintWatcherJobs,
  touchPrintWatcherDeviceSeen,
  updatePrintWatcherDevice,
  updatePrintWatcherJobStatus,
} from '../db/sqliteStore.ts';
import type {
  PrintWatcherBusinessSummary,
  PrintWatcherDailyReconciliation,
  PrintWatcherDevice,
  PrintWatcherJob,
  PrintWatcherJobStatus,
  PrintWatcherOverviewResponse,
} from '../printWatcherTypes.ts';
import type { UserAccount } from '../types.ts';
import { resolveClientIp } from './authSecurity.ts';

interface AuthedRequest extends express.Request {
  authUser?: UserAccount;
  authDeviceId?: string;
}

type RequireAuthMiddleware = (
  req: AuthedRequest,
  res: express.Response,
  next: express.NextFunction
) => void;

const VIRTUAL_PRINTER_RE =
  /(microsoft print to pdf|microsoft xps|onenote|fax|anydesk printer|cutepdf|pdfcreator|adobe pdf)/i;
const POS_PRINT_ITEM_RE = /\b(print|printing|printout|prints|chapisha|uchapishaji|kuchapisha)\b/i;

function sanitizeStr(raw: unknown, maxLen = 160): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[<>]/g, '').trim().slice(0, maxLen);
}

function hashAgentToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function generatePlainAgentToken(): { plainToken: string; tokenHash: string; tokenPrefix: string } {
  const plainToken = `AVLP_${crypto.randomBytes(24).toString('base64url')}`;
  return {
    plainToken,
    tokenHash: hashAgentToken(plainToken),
    tokenPrefix: plainToken.slice(0, 12),
  };
}

function extractBearerToken(req: express.Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || typeof auth !== 'string') return null;
  const parts = auth.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') return null;
  const tok = parts[1].trim();
  return tok.length >= 16 && tok.length <= 200 ? tok : null;
}

function authenticatePrintWatcherDevice(
  req: express.Request
): (PrintWatcherDevice & { agentTokenHash: string }) | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  const presentedHash = hashAgentToken(token);
  const found = findPrintWatcherDeviceWithHashByTokenHash(presentedHash);
  if (!found) return null;
  const a = Buffer.from(presentedHash, 'utf8');
  const b = Buffer.from(found.agentTokenHash, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  return found;
}

function canReadBusinessPrintWatcher(user: UserAccount, businessId: string): boolean {
  if (user.role === 'OWNER' || user.role === 'AUDITOR') return true;
  if (user.role === 'BUSINESS_MANAGER') {
    return !user.businessId || user.businessId === businessId;
  }
  return false;
}

function canManageBusinessPrintWatcher(user: UserAccount, businessId: string): boolean {
  if (user.role === 'OWNER') return true;
  if (user.role === 'BUSINESS_MANAGER') {
    return !user.businessId || user.businessId === businessId;
  }
  return false;
}

function getTodayBounds(): { startMs: number; endMs: number; dateLabel: string } {
  // Tanzania East Africa Time (UTC+3) calendar day bounds
  const eatShiftMs = 3 * 3600_000;
  const eatNow = new Date(Date.now() + eatShiftMs);
  const dateLabel = eatNow.toISOString().slice(0, 10);
  const startMs = Date.parse(`${dateLabel}T00:00:00.000+03:00`);
  const endMs = Date.parse(`${dateLabel}T23:59:59.999+03:00`);
  return { startMs, endMs, dateLabel };
}

export const PRINT_WATCHER_ONLINE_WINDOW_MS = 240_000;

function computeTodayReconciliation(
  businessId: string,
  jobs: PrintWatcherJob[]
): PrintWatcherDailyReconciliation {
  const { startMs, endMs, dateLabel } = getTodayBounds();
  const todayJobs = jobs.filter((j) => {
    const ts = Date.parse(j.printedAt || j.createdAt);
    return ts >= startMs && ts <= endMs;
  });

  let totalPagesToday = 0;
  let bwPagesToday = 0;
  let colorPagesToday = 0;
  let expectedPrintRevenueTodayTzs = 0;
  let unbilledPagesToday = 0;
  let unbilledExpectedRevenueTodayTzs = 0;
  let billedPagesToday = 0;
  let waivedPagesToday = 0;

  for (const job of todayJobs) {
    if (job.status !== 'WAIVED') {
      totalPagesToday += job.totalPages;
      if (job.isColor) colorPagesToday += job.totalPages;
      else bwPagesToday += job.totalPages;
      expectedPrintRevenueTodayTzs += job.expectedRevenueTzs;
    } else {
      waivedPagesToday += job.totalPages;
    }
    if (job.status === 'UNBILLED') {
      unbilledPagesToday += job.totalPages;
      unbilledExpectedRevenueTodayTzs += job.expectedRevenueTzs;
    } else if (job.status === 'BILLED') {
      billedPagesToday += job.totalPages;
    }
  }

  // Compare against POS sales matching Printing services for the same business today
  const bizState = getBusinessState();
  let posPrintSalesTodayTzs = 0;
  let posPrintUnitsToday = 0;
  for (const sale of bizState.sales) {
    if (sale.businessId !== businessId) continue;
    if (
      sale.status !== 'COMPLETED' &&
      sale.status !== 'PARTIAL_REFUND'
    ) {
      continue;
    }
    const ts = Date.parse(sale.completedAt || sale.createdAt);
    if (ts < startMs || ts > endMs) continue;
    for (const item of sale.items) {
      if (!POS_PRINT_ITEM_RE.test(item.productName || '')) continue;
      const keptQty = Math.max(0, item.quantity - (item.refundedQty || 0));
      if (keptQty <= 0) continue;
      const ratio = item.quantity > 0 ? keptQty / item.quantity : 1;
      posPrintUnitsToday += keptQty;
      posPrintSalesTodayTzs += Math.round(item.lineTotalTzs * ratio);
    }
  }

  const unrecordedGapTzs = Math.max(0, expectedPrintRevenueTodayTzs - posPrintSalesTodayTzs);

  return {
    dateLabel,
    totalJobsToday: todayJobs.length,
    totalPagesToday,
    bwPagesToday,
    colorPagesToday,
    expectedPrintRevenueTodayTzs,
    unbilledPagesToday,
    unbilledExpectedRevenueTodayTzs,
    billedPagesToday,
    waivedPagesToday,
    posPrintSalesTodayTzs,
    posPrintUnitsToday,
    unrecordedGapTzs,
  };
}

export function getPrintWatcherOverviewSummaries(
  allowedBusinessIds?: Set<string>
): PrintWatcherOverviewResponse {
  const bizState = getBusinessState();
  const allDevices = listPrintWatcherDevices();
  const allJobs = listPrintWatcherJobs({ limit: 500 });
  const nowMs = Date.now();
  const { startMs, endMs } = getTodayBounds();

  const devicesByBiz = new Map<string, PrintWatcherDevice[]>();
  for (const dev of allDevices) {
    if (allowedBusinessIds && !allowedBusinessIds.has(dev.businessId)) continue;
    const list = devicesByBiz.get(dev.businessId) || [];
    list.push(dev);
    devicesByBiz.set(dev.businessId, list);
  }

  const targetBusinesses = bizState.businesses.filter((b) => {
    if (allowedBusinessIds && !allowedBusinessIds.has(b.id)) return false;
    return devicesByBiz.has(b.id) || b.industry === 'STATIONERY';
  });

  const summaries: PrintWatcherBusinessSummary[] = [];
  let totalActiveDevices = 0;
  let totalOnlineDevices = 0;
  let totalOfflineDevices = 0;
  let totalPagesToday = 0;
  let totalUnrecordedGapTzs = 0;

  for (const biz of targetBusinesses) {
    const devs = (devicesByBiz.get(biz.id) || []).filter((d) => d.active);
    let onlineDevices = 0;
    let offlineDevices = 0;
    let lastSeenAt: string | null = null;
    for (const d of devs) {
      if (d.lastSeenAt) {
        if (!lastSeenAt || Date.parse(d.lastSeenAt) > Date.parse(lastSeenAt)) {
          lastSeenAt = d.lastSeenAt;
        }
        const seenMs = Date.parse(d.lastSeenAt);
        if (Number.isFinite(seenMs) && nowMs - seenMs <= PRINT_WATCHER_ONLINE_WINDOW_MS) {
          onlineDevices += 1;
        } else {
          offlineDevices += 1;
        }
      } else {
        offlineDevices += 1;
      }
    }

    const bizJobs = allJobs.filter((j) => j.businessId === biz.id);
    const recon = computeTodayReconciliation(biz.id, bizJobs);
    const unbilledJobsToday = bizJobs.filter((j) => {
      const ts = Date.parse(j.printedAt || j.createdAt);
      return ts >= startMs && ts <= endMs && j.status === 'UNBILLED';
    }).length;

    summaries.push({
      businessId: biz.id,
      businessName: biz.name,
      industry: biz.industry,
      activeDevices: devs.length,
      onlineDevices,
      offlineDevices,
      lastSeenAt,
      totalPagesToday: recon.totalPagesToday,
      expectedPrintRevenueTodayTzs: recon.expectedPrintRevenueTodayTzs,
      posPrintSalesTodayTzs: recon.posPrintSalesTodayTzs,
      unrecordedGapTzs: recon.unrecordedGapTzs,
      unbilledJobsToday,
    });

    totalActiveDevices += devs.length;
    totalOnlineDevices += onlineDevices;
    totalOfflineDevices += offlineDevices;
    totalPagesToday += recon.totalPagesToday;
    totalUnrecordedGapTzs += recon.unrecordedGapTzs;
  }

  return {
    summaries,
    totals: {
      totalActiveDevices,
      totalOnlineDevices,
      totalOfflineDevices,
      totalPagesToday,
      totalUnrecordedGapTzs,
    },
  };
}

export function registerPrintWatcherRoutes(
  app: express.Express,
  requireAuth: RequireAuthMiddleware
): void {
  // 1. PC Agent Heartbeat (Device Bearer token auth)
  app.post('/api/print-watcher/heartbeat', (req, res) => {
    const device = authenticatePrintWatcherDevice(req);
    if (!device) {
      res.status(401).json({ error: 'Invalid Print Watcher agent token.' });
      return;
    }
    if (!device.active) {
      res.status(403).json({ error: 'This Print Watcher agent is paused.' });
      return;
    }
    const hostname = sanitizeStr((req.body as any)?.hostname, 80) || null;
    const ip = resolveClientIp(req);
    touchPrintWatcherDeviceSeen(device.id, ip, hostname);
    res.json({
      ok: true,
      deviceId: device.id,
      businessId: device.businessId,
      serverTime: new Date().toISOString(),
    });
  });

  // 2. PC Agent Print Job Ingest (supports single event or batch array, idempotent)
  app.post('/api/print-watcher/ingest', (req, res) => {
    const device = authenticatePrintWatcherDevice(req);
    if (!device) {
      res.status(401).json({ error: 'Invalid Print Watcher agent token.' });
      return;
    }
    if (!device.active) {
      res.status(403).json({ error: 'Print Watcher device is paused.' });
      return;
    }

    const body = (req.body || {}) as {
      hostname?: unknown;
      events?: unknown[];
      externalJobId?: unknown;
      documentName?: unknown;
      printerName?: unknown;
      pcUser?: unknown;
      pagesPrinted?: unknown;
      copies?: unknown;
      isColor?: unknown;
      printedAt?: unknown;
    };

    const rawEvents = Array.isArray(body.events) ? body.events.slice(0, 100) : [body];
    const hostname = sanitizeStr(body.hostname, 80) || null;
    touchPrintWatcherDeviceSeen(device.id, resolveClientIp(req), hostname);

    const filterTokens = device.printerFilter
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    let insertedCount = 0;
    let duplicateCount = 0;
    let skippedVirtualCount = 0;
    const nowIso = new Date().toISOString();

    for (let i = 0; i < rawEvents.length; i += 1) {
      const ev = (rawEvents[i] || {}) as Record<string, unknown>;
      const printerName = sanitizeStr(ev.printerName, 120) || 'Printer';
      if (VIRTUAL_PRINTER_RE.test(printerName)) {
        skippedVirtualCount += 1;
        continue;
      }
      if (
        filterTokens.length > 0 &&
        !filterTokens.some((tok) => printerName.toLowerCase().includes(tok))
      ) {
        skippedVirtualCount += 1;
        continue;
      }

      const pagesPrinted = Math.min(2000, Math.max(1, Math.round(Number(ev.pagesPrinted) || 1)));
      const copies = Math.min(500, Math.max(1, Math.round(Number(ev.copies) || 1)));
      const totalPages = Math.min(20000, pagesPrinted * copies);
      const isColor = Boolean(ev.isColor);
      const unitPriceTzs = isColor
        ? device.pricePerColorPageTzs
        : device.pricePerBwPageTzs;
      const expectedRevenueTzs = totalPages * unitPriceTzs;

      const documentName = sanitizeStr(ev.documentName, 140) || 'Document';
      const pcUser = sanitizeStr(ev.pcUser, 80) || 'PC';
      const parsedPrintedMs = Date.parse(typeof ev.printedAt === 'string' ? ev.printedAt : '');
      const printedAt = Number.isFinite(parsedPrintedMs)
        ? new Date(parsedPrintedMs).toISOString()
        : nowIso;
      const externalJobId =
        sanitizeStr(ev.externalJobId, 80) ||
        `${printedAt.slice(0, 19)}_${i}`;
      const dedupKey = `${device.id}:${externalJobId}:${printedAt.slice(0, 16)}`;

      const job: PrintWatcherJob = {
        id: `pwj_${crypto.randomUUID()}`,
        deviceId: device.id,
        deviceName: device.name,
        businessId: device.businessId,
        branchId: device.branchId,
        externalJobId,
        dedupKey,
        documentName,
        printerName,
        pcUser,
        pagesPrinted,
        copies,
        totalPages,
        isColor,
        unitPriceTzs,
        expectedRevenueTzs,
        status: 'UNBILLED',
        posSaleId: null,
        notes: '',
        printedAt,
        createdAt: nowIso,
      };

      const resInsert = insertPrintWatcherJobIdempotent(job);
      if (resInsert.inserted) insertedCount += 1;
      else duplicateCount += 1;
    }

    res.status(201).json({
      ok: true,
      insertedCount,
      duplicateCount,
      skippedVirtualCount,
      deviceId: device.id,
    });
  });

  // 3a. Overview summary across authorized businesses (Owner / Auditor / Business Manager)
  app.get('/api/print-watcher/overview-summary', requireAuth, (req, res) => {
    const authedReq = req as AuthedRequest;
    const user = authedReq.authUser!;
    if (
      user.role !== 'OWNER' &&
      user.role !== 'AUDITOR' &&
      user.role !== 'BUSINESS_MANAGER'
    ) {
      res.status(403).json({ error: 'Ruhusa imekataliwa.' });
      return;
    }
    const allowed =
      user.role === 'BUSINESS_MANAGER' && user.businessId
        ? new Set([user.businessId])
        : undefined;
    res.json(getPrintWatcherOverviewSummaries(allowed));
  });

  // 3. Get Print Watcher state for a business (Owner / Business Manager / Auditor)
  app.get('/api/print-watcher/state', requireAuth, (req, res) => {
    const authedReq = req as AuthedRequest;
    const user = authedReq.authUser!;
    const businessId = sanitizeStr(req.query.businessId, 80);
    if (!businessId) {
      res.status(400).json({ error: 'businessId is required.' });
      return;
    }
    if (!canReadBusinessPrintWatcher(user, businessId)) {
      res.status(403).json({ error: 'Ruhusa imekataliwa kwa ripoti za Print Watcher.' });
      return;
    }

    const devices = listPrintWatcherDevices(businessId);
    const jobs = listPrintWatcherJobs({ businessId, limit: 250 });
    const reconciliation = computeTodayReconciliation(businessId, jobs);

    res.json({ devices, jobs, reconciliation });
  });

  // 4. Register a new PC Print Watcher device (returns plainToken ONCE)
  app.post('/api/print-watcher/devices', requireAuth, (req, res) => {
    const authedReq = req as AuthedRequest;
    const user = authedReq.authUser!;
    const body = (req.body || {}) as {
      businessId?: unknown;
      branchId?: unknown;
      name?: unknown;
      printerFilter?: unknown;
      pricePerBwPageTzs?: unknown;
      pricePerColorPageTzs?: unknown;
    };

    const businessId = sanitizeStr(body.businessId, 80);
    if (!businessId) {
      res.status(400).json({ error: 'businessId inahitajika.' });
      return;
    }
    if (!canManageBusinessPrintWatcher(user, businessId)) {
      res.status(403).json({ error: 'Owner au Business Manager pekee anaweza kusajili PC Watcher.' });
      return;
    }

    const name = sanitizeStr(body.name, 100);
    if (!name) {
      res.status(400).json({ error: 'Jina la kompyuta/printer linahitajika.' });
      return;
    }

    const branchId = sanitizeStr(body.branchId, 80) || 'ALL';
    const printerFilter = sanitizeStr(body.printerFilter, 120);
    const pricePerBwPageTzs = Math.min(
      50000,
      Math.max(50, Math.round(Number(body.pricePerBwPageTzs) || 300))
    );
    const pricePerColorPageTzs = Math.min(
      50000,
      Math.max(50, Math.round(Number(body.pricePerColorPageTzs) || 500))
    );

    const { plainToken, tokenHash, tokenPrefix } = generatePlainAgentToken();
    const nowIso = new Date().toISOString();
    const device = createPrintWatcherDevice({
      id: `pwd_${crypto.randomUUID()}`,
      businessId,
      branchId,
      name,
      printerFilter,
      tokenPrefix,
      agentTokenHash: tokenHash,
      pricePerBwPageTzs,
      pricePerColorPageTzs,
      active: true,
      lastSeenAt: null,
      lastIp: null,
      lastHostname: null,
      createdByName: user.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    appendMoneyAuditDirect({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      branchId: 'ALL',
      deviceId: authedReq.authDeviceId || user.deviceId,
      action: 'SETTINGS_UPDATED',
      summary: `Registered Print Watcher PC: ${device.name} (B&W ${pricePerBwPageTzs}, Color ${pricePerColorPageTzs})`,
      severity: 'INFO',
    });

    res.status(201).json({ device, plainToken });
  });

  // 5. Update PC Print Watcher device settings or rotate token
  app.patch('/api/print-watcher/devices/:id', requireAuth, (req, res) => {
    const authedReq = req as AuthedRequest;
    const user = authedReq.authUser!;
    const existing = getPrintWatcherDeviceById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Kompyuta ya Print Watcher haikupatikana.' });
      return;
    }
    if (!canManageBusinessPrintWatcher(user, existing.businessId)) {
      res.status(403).json({ error: 'Ruhusa imekataliwa.' });
      return;
    }

    const body = (req.body || {}) as {
      name?: unknown;
      branchId?: unknown;
      printerFilter?: unknown;
      pricePerBwPageTzs?: unknown;
      pricePerColorPageTzs?: unknown;
      active?: unknown;
      rotateToken?: unknown;
    };

    const patch: Parameters<typeof updatePrintWatcherDevice>[1] = {};
    if (body.name !== undefined) {
      const cleaned = sanitizeStr(body.name, 100);
      if (cleaned) patch.name = cleaned;
    }
    if (body.branchId !== undefined) {
      patch.branchId = sanitizeStr(body.branchId, 80) || 'ALL';
    }
    if (body.printerFilter !== undefined) {
      patch.printerFilter = sanitizeStr(body.printerFilter, 120);
    }
    if (body.pricePerBwPageTzs !== undefined) {
      patch.pricePerBwPageTzs = Math.min(
        50000,
        Math.max(50, Math.round(Number(body.pricePerBwPageTzs) || 300))
      );
    }
    if (body.pricePerColorPageTzs !== undefined) {
      patch.pricePerColorPageTzs = Math.min(
        50000,
        Math.max(50, Math.round(Number(body.pricePerColorPageTzs) || 500))
      );
    }
    if (body.active !== undefined) {
      patch.active = Boolean(body.active);
    }

    let rotatedPlainToken: string | undefined;
    if (body.rotateToken === true) {
      const generated = generatePlainAgentToken();
      patch.agentTokenHash = generated.tokenHash;
      patch.tokenPrefix = generated.tokenPrefix;
      rotatedPlainToken = generated.plainToken;
    }

    const updated = updatePrintWatcherDevice(existing.id, patch);
    res.json({ device: updated, plainToken: rotatedPlainToken });
  });

  // 6. Delete Print Watcher device (OWNER only)
  app.delete('/api/print-watcher/devices/:id', requireAuth, (req, res) => {
    const authedReq = req as AuthedRequest;
    const user = authedReq.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Owner pekee anaweza kufuta Print Watcher PC.' });
      return;
    }
    const existing = getPrintWatcherDeviceById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Kompyuta haikupatikana.' });
      return;
    }
    deletePrintWatcherDevice(existing.id);
    res.json({ ok: true });
  });

  // 7. Update single Print Watcher job reconciliation status
  app.patch('/api/print-watcher/jobs/:jobId', requireAuth, (req, res) => {
    const authedReq = req as AuthedRequest;
    const user = authedReq.authUser!;
    const job = getPrintWatcherJobById(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Rekodi ya print haikupatikana.' });
      return;
    }
    if (!canManageBusinessPrintWatcher(user, job.businessId)) {
      res.status(403).json({ error: 'Ruhusa imekataliwa.' });
      return;
    }
    const body = (req.body || {}) as {
      status?: unknown;
      posSaleId?: unknown;
      notes?: unknown;
    };
    const nextStatus = sanitizeStr(body.status, 24) as PrintWatcherJobStatus;
    if (nextStatus !== 'UNBILLED' && nextStatus !== 'BILLED' && nextStatus !== 'WAIVED') {
      res.status(400).json({ error: 'Status si sahihi.' });
      return;
    }
    const notes = body.notes !== undefined ? sanitizeStr(body.notes, 180) : undefined;
    const posSaleId = body.posSaleId !== undefined ? sanitizeStr(body.posSaleId, 80) : undefined;
    const updated = updatePrintWatcherJobStatus(job.id, nextStatus, posSaleId, notes);
    res.json({ job: updated });
  });

  // 8. Bulk reconcile print jobs
  app.post('/api/print-watcher/jobs/mark-reconciled', requireAuth, (req, res) => {
    const authedReq = req as AuthedRequest;
    const user = authedReq.authUser!;
    const body = (req.body || {}) as {
      businessId?: unknown;
      jobIds?: unknown[];
      note?: unknown;
    };
    const businessId = sanitizeStr(body.businessId, 80);
    if (!businessId || !canManageBusinessPrintWatcher(user, businessId)) {
      res.status(403).json({ error: 'Ruhusa imekataliwa.' });
      return;
    }
    const jobIds = Array.isArray(body.jobIds)
      ? body.jobIds.map((id) => sanitizeStr(id, 80)).filter(Boolean).slice(0, 500)
      : [];
    const updatedCount = bulkMarkPrintWatcherJobsReconciled(
      businessId,
      jobIds,
      sanitizeStr(body.note, 180)
    );
    res.json({ ok: true, updatedCount });
  });
}
