import type http from 'node:http';
import type express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  ALLOWED_SPIN_TOKENS,
  type CommunityReactionType,
  type SpinTokenAmountTzs,
} from '../communityAndSpinTypes.ts';
import {
  appendMoneyAuditDirect,
  approveSpinApplicationToGroup,
  completeDueSpinGroups,
  createAndAddDirectSpinPlayer,
  createCommunityComment,
  createCommunityPost,
  createSpinApplication,
  deleteCommunityComment,
  deleteCommunityPost,
  enqueueOutboxMessage,
  getAdminSpinState,
  getPublicSpinState,
  listCommunityPosts,
  listSpinApplicationsByPhone,
  markSpinGroupPayoutPaid,
  rejectSpinApplication,
  startGroupSpin,
  toggleCommunityReaction,
  togglePinCommunityPost,
} from '../db/sqliteStore.ts';
import type { UserAccount } from '../types.ts';
import { formatTzs } from '../utils/formatters.ts';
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

const PUBLIC_LIVE_WS_PATH = '/api/public/live/ws';

function asStr(val: unknown): string {
  return typeof val === 'string' ? val : '';
}

function sanitizeVisitorId(raw: unknown): string {
  const cleaned = asStr(raw)
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 72);
  return cleaned.length >= 6 ? cleaned : '';
}

function normalizePhone(raw: unknown): string {
  return asStr(raw).trim().replace(/\s+/g, ' ').slice(0, 28);
}

function hasValidPhoneDigits(phone: string): boolean {
  const digits = phone.replace(/\D+/g, '');
  return digits.length >= 9 && digits.length <= 15;
}

// Simple sliding-window rate limiter per IP + bucket
const rateBuckets = new Map<string, { count: number; resetAtMs: number }>();

function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  if (rateBuckets.size > 4000) {
    for (const [k, entry] of rateBuckets.entries()) {
      if (entry.resetAtMs <= now) rateBuckets.delete(k);
    }
  }
  const existing = rateBuckets.get(key);
  if (!existing || existing.resetAtMs <= now) {
    rateBuckets.set(key, { count: 1, resetAtMs: now + windowMs });
    return true;
  }
  if (existing.count >= maxRequests) {
    return false;
  }
  existing.count += 1;
  return true;
}

export function registerCommunityAndSpinRoutes(
  app: express.Express,
  httpServer: http.Server,
  requireAuth: RequireAuthMiddleware
): { stop: () => void } {
  // Public live WebSocket hub (coexists cleanly with /api/presence/ws via noServer)
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 });
  const liveSockets = new Set<WebSocket>();
  const spinCompletionTimers = new Set<NodeJS.Timeout>();

  const broadcastLiveEvent = (payload: Record<string, unknown>) => {
    const serialized = JSON.stringify(payload);
    for (const ws of Array.from(liveSockets)) {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(serialized);
        } catch {
          liveSockets.delete(ws);
        }
      } else if (ws.readyState !== WebSocket.CONNECTING) {
        liveSockets.delete(ws);
      }
    }
  };

  const scheduleSpinCompletionBroadcast = (delayMs: number) => {
    const timer = setTimeout(() => {
      spinCompletionTimers.delete(timer);
      const completed = completeDueSpinGroups();
      if (completed.length > 0) {
        broadcastLiveEvent({
          type: 'spin:completed',
          groups: completed,
          serverTime: new Date().toISOString(),
        });
      } else {
        broadcastLiveEvent({
          type: 'spin:updated',
          serverTime: new Date().toISOString(),
        });
      }
    }, Math.max(500, delayMs + 250));
    if (typeof timer.unref === 'function') timer.unref();
    spinCompletionTimers.add(timer);
  };

  const handleUpgrade = (
    req: http.IncomingMessage,
    socket: import('node:stream').Duplex,
    head: Buffer
  ) => {
    let pathname = '';
    try {
      const parsed = new URL(req.url || '/', 'http://localhost');
      pathname = parsed.pathname;
    } catch {
      return;
    }
    if (pathname !== PUBLIC_LIVE_WS_PATH) {
      return;
    }
    if (liveSockets.size >= 500) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  };

  httpServer.on('upgrade', handleUpgrade);

  wss.on('connection', (ws) => {
    liveSockets.add(ws);
    (ws as WebSocket & { isAlive?: boolean }).isAlive = true;

    try {
      ws.send(
        JSON.stringify({
          type: 'connected',
          serverTime: new Date().toISOString(),
        })
      );
    } catch {
      // Ignore send errors
    }

    ws.on('pong', () => {
      (ws as WebSocket & { isAlive?: boolean }).isAlive = true;
    });

    ws.on('close', () => {
      liveSockets.delete(ws);
    });

    ws.on('error', () => {
      liveSockets.delete(ws);
    });
  });

  const pingInterval = setInterval(() => {
    for (const ws of Array.from(liveSockets)) {
      const metaWs = ws as WebSocket & { isAlive?: boolean };
      if (metaWs.isAlive === false) {
        liveSockets.delete(ws);
        try {
          ws.terminate();
        } catch {
          // Ignore
        }
        continue;
      }
      metaWs.isAlive = false;
      try {
        ws.ping();
      } catch {
        liveSockets.delete(ws);
      }
    }
  }, 25_000);
  if (typeof pingInterval.unref === 'function') pingInterval.unref();

  // -------------------------------------------------------------------------
  // PUBLIC COMMUNITY CHATTING (Pre-Login & Public Feed)
  // -------------------------------------------------------------------------

  app.get('/api/public/community/posts', (req, res) => {
    const viewerVisitorId =
      sanitizeVisitorId(req.header('x-avalon-visitor-id')) ||
      sanitizeVisitorId(req.query.visitorId);
    const posts = listCommunityPosts({ viewerVisitorId, limit: 50 });
    res.json({ posts, serverTime: new Date().toISOString() });
  });

  app.post('/api/public/community/posts', (req, res) => {
    const ip = resolveClientIp(req);
    if (!checkRateLimit(`community-post:${ip}`, 20, 10 * 60_000)) {
      res.status(429).json({
        error: 'Umeandika jumbe nyingi sana kwa muda mfupi. Tafadhali subiri kidogo.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const authorName = asStr(body.authorName).trim();
    const message = asStr(body.message).trim();
    const visitorId =
      sanitizeVisitorId(body.visitorId) ||
      sanitizeVisitorId(req.header('x-avalon-visitor-id')) ||
      `anon-${ip.replace(/[^a-zA-Z0-9]/g, '')}`.slice(0, 32);

    if (authorName.length < 2 || authorName.length > 40) {
      res.status(400).json({ error: 'Weka jina lako (herufi 2 hadi 40).' });
      return;
    }
    if (message.length < 2 || message.length > 600) {
      res.status(400).json({ error: 'Ujumbe unapaswa kuwa kati ya herufi 2 na 600.' });
      return;
    }

    const post = createCommunityPost({ authorName, message, visitorId });
    broadcastLiveEvent({
      type: 'community:post_created',
      postId: post.id,
      serverTime: new Date().toISOString(),
    });
    res.status(201).json({ post });
  });

  app.post('/api/public/community/posts/:id/comments', (req, res) => {
    const ip = resolveClientIp(req);
    if (!checkRateLimit(`community-cmt:${ip}`, 30, 10 * 60_000)) {
      res.status(429).json({
        error: 'Maoni mengi sana kwa muda mfupi. Tafadhali subiri kidogo.',
      });
      return;
    }

    const postId = asStr(req.params.id).trim();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const authorName = asStr(body.authorName).trim();
    const message = asStr(body.message).trim();
    const visitorId =
      sanitizeVisitorId(body.visitorId) ||
      sanitizeVisitorId(req.header('x-avalon-visitor-id')) ||
      `anon-${ip.replace(/[^a-zA-Z0-9]/g, '')}`.slice(0, 32);

    if (!postId) {
      res.status(400).json({ error: 'Post ID haijatolewa.' });
      return;
    }
    if (authorName.length < 2 || authorName.length > 40) {
      res.status(400).json({ error: 'Weka jina lako (herufi 2 hadi 40).' });
      return;
    }
    if (message.length < 1 || message.length > 400) {
      res.status(400).json({ error: 'Maoni yanapaswa kuwa kati ya herufi 1 na 400.' });
      return;
    }

    try {
      const comment = createCommunityComment({ postId, authorName, message, visitorId });
      broadcastLiveEvent({
        type: 'community:comment_created',
        postId,
        commentId: comment.id,
        serverTime: new Date().toISOString(),
      });
      res.status(201).json({ comment });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Post haipo.' });
    }
  });

  app.post('/api/public/community/react', (req, res) => {
    const ip = resolveClientIp(req);
    if (!checkRateLimit(`community-react:${ip}`, 150, 5 * 60_000)) {
      res.status(429).json({ error: 'Subiri sekunde chache kabla ya kubonyeza tena.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const targetType = body.targetType === 'COMMENT' ? 'COMMENT' : body.targetType === 'POST' ? 'POST' : null;
    const targetId = asStr(body.targetId).trim();
    const reaction: CommunityReactionType | null =
      body.reaction === 'LIKE' ? 'LIKE' : body.reaction === 'DISLIKE' ? 'DISLIKE' : null;
    const visitorId =
      sanitizeVisitorId(body.visitorId) ||
      sanitizeVisitorId(req.header('x-avalon-visitor-id')) ||
      `anon-${ip.replace(/[^a-zA-Z0-9]/g, '')}`.slice(0, 32);

    if (!targetType || !targetId || !reaction) {
      res.status(400).json({ error: 'Taarifa za Like/Dislike si sahihi.' });
      return;
    }

    try {
      const result = toggleCommunityReaction({
        targetType,
        targetId,
        visitorId,
        reaction,
      });
      broadcastLiveEvent({
        type: 'community:reaction',
        targetType: result.targetType,
        targetId: result.targetId,
        likesCount: result.likesCount,
        dislikesCount: result.dislikesCount,
        serverTime: new Date().toISOString(),
      });
      res.json(result);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Haikupatikana.' });
    }
  });

  // Staff moderation for Community Posts/Comments
  app.delete('/api/community/posts/:id', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }
    const postId = asStr(req.params.id).trim();
    const deleted = deleteCommunityPost(postId);
    if (!deleted) {
      res.status(404).json({ error: 'Post haikupatikana.' });
      return;
    }
    appendMoneyAuditDirect({
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      branchId: actor.branchId || 'ALL',
      deviceId: req.authDeviceId || actor.deviceId,
      action: 'DELETE_COMMUNITY_POST',
      summary: `Removed public community post ${postId}`,
      severity: 'WARNING',
    });
    broadcastLiveEvent({
      type: 'community:updated',
      serverTime: new Date().toISOString(),
    });
    res.json({ ok: true });
  });

  app.delete('/api/community/comments/:id', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }
    const commentId = asStr(req.params.id).trim();
    const deleted = deleteCommunityComment(commentId);
    if (!deleted) {
      res.status(404).json({ error: 'Maoni hayakupatikana.' });
      return;
    }
    broadcastLiveEvent({
      type: 'community:updated',
      serverTime: new Date().toISOString(),
    });
    res.json({ ok: true });
  });

  app.post('/api/community/posts/:id/pin', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }
    const postId = asStr(req.params.id).trim();
    const pinned = Boolean((req.body as { pinned?: unknown } | undefined)?.pinned);
    const updated = togglePinCommunityPost(postId, pinned);
    if (!updated) {
      res.status(404).json({ error: 'Post haikupatikana.' });
      return;
    }
    broadcastLiveEvent({
      type: 'community:updated',
      serverTime: new Date().toISOString(),
    });
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // PUBLIC SPINNING WHEEL LOTTERY (Bahati Nasibu)
  // -------------------------------------------------------------------------

  app.get('/api/public/spin/state', (_req, res) => {
    res.json(getPublicSpinState());
  });

  app.post('/api/public/spin/apply', (req, res) => {
    const ip = resolveClientIp(req);
    if (!checkRateLimit(`spin-apply:${ip}`, 15, 10 * 60_000)) {
      res.status(429).json({
        error: 'Maombi mengi sana kwa muda mfupi. Tafadhali subiri kidogo.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const customerName = asStr(body.customerName).trim();
    const customerPhone = normalizePhone(body.customerPhone);
    const rawAmount = Number(body.tokenAmountTzs);

    if (customerName.length < 2 || customerName.length > 50) {
      res.status(400).json({ error: 'Weka jina lako kamili (herufi 2 hadi 50).' });
      return;
    }
    if (!hasValidPhoneDigits(customerPhone)) {
      res.status(400).json({ error: 'Weka namba sahihi ya simu (mfano 0712 345 678).' });
      return;
    }
    if (!ALLOWED_SPIN_TOKENS.includes(rawAmount as SpinTokenAmountTzs)) {
      res.status(400).json({
        error: 'Chagua kiasi sahihi cha Spin Token: TZS 500, TZS 1,000, au TZS 2,000.',
      });
      return;
    }

    const application = createSpinApplication({
      customerName,
      customerPhone,
      tokenAmountTzs: rawAmount as SpinTokenAmountTzs,
    });

    broadcastLiveEvent({
      type: 'spin:application_created',
      applicationId: application.id,
      tokenAmountTzs: application.tokenAmountTzs,
      serverTime: new Date().toISOString(),
    });

    res.status(201).json({ application });
  });

  app.get('/api/public/spin/my-requests', (req, res) => {
    const phone = normalizePhone(req.query.phone);
    if (!hasValidPhoneDigits(phone)) {
      res.status(400).json({ error: 'Weka namba yako ya simu kutazama maombi yako.' });
      return;
    }
    const applications = listSpinApplicationsByPhone(phone);
    res.json({ applications });
  });

  // -------------------------------------------------------------------------
  // STAFF SPINNING LOTTERY MANAGEMENT
  // -------------------------------------------------------------------------

  app.get('/api/spin/admin/state', requireAuth, (_req, res) => {
    res.json(getAdminSpinState());
  });

  app.post('/api/spin/applications/:id/add', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }
    const applicationId = asStr(req.params.id).trim();
    if (!applicationId) {
      res.status(400).json({ error: 'Application ID inahitajika.' });
      return;
    }

    try {
      const result = approveSpinApplicationToGroup({
        applicationId,
        actorUserId: actor.id,
        actorName: actor.name,
      });

      appendMoneyAuditDirect({
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        branchId: actor.branchId || 'ALL',
        deviceId: req.authDeviceId || actor.deviceId,
        action: 'SPIN_ADD_TO_GROUP',
        summary: `Added ${result.application.customerName} (${result.application.customerPhone}) with token ${formatTzs(result.application.tokenAmountTzs)} into ${result.group.groupLabel} (${result.group.entries.length}/5)`,
        severity: 'INFO',
      });

      broadcastLiveEvent({
        type: 'spin:updated',
        groupId: result.group.id,
        groupLabel: result.group.groupLabel,
        serverTime: new Date().toISOString(),
      });

      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindwa kumuongeza mchezaji kwenye kundi.',
      });
    }
  });

  app.post('/api/spin/applications/direct-add', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const customerName = asStr(body.customerName).trim();
    const customerPhone = normalizePhone(body.customerPhone);
    const rawAmount = Number(body.tokenAmountTzs);

    if (customerName.length < 2 || customerName.length > 50) {
      res.status(400).json({ error: 'Weka jina la mteja (herufi 2 hadi 50).' });
      return;
    }
    if (!hasValidPhoneDigits(customerPhone)) {
      res.status(400).json({ error: 'Weka namba sahihi ya simu ya mteja.' });
      return;
    }
    if (!ALLOWED_SPIN_TOKENS.includes(rawAmount as SpinTokenAmountTzs)) {
      res.status(400).json({
        error: 'Chagua token sahihi: TZS 500, TZS 1,000, au TZS 2,000.',
      });
      return;
    }

    try {
      const result = createAndAddDirectSpinPlayer({
        customerName,
        customerPhone,
        tokenAmountTzs: rawAmount as SpinTokenAmountTzs,
        actorUserId: actor.id,
        actorName: actor.name,
      });

      appendMoneyAuditDirect({
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        branchId: actor.branchId || 'ALL',
        deviceId: req.authDeviceId || actor.deviceId,
        action: 'SPIN_DIRECT_ADD',
        summary: `Walk-in player ${customerName} (${customerPhone}, ${formatTzs(rawAmount)}) added into ${result.group.groupLabel} (${result.group.entries.length}/5)`,
        severity: 'INFO',
      });

      broadcastLiveEvent({
        type: 'spin:updated',
        groupId: result.group.id,
        groupLabel: result.group.groupLabel,
        serverTime: new Date().toISOString(),
      });

      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindwa kuongeza mchezaji.',
      });
    }
  });

  app.post('/api/spin/applications/:id/reject', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }
    const applicationId = asStr(req.params.id).trim();
    try {
      const application = rejectSpinApplication({
        applicationId,
        actorUserId: actor.id,
        actorName: actor.name,
      });
      broadcastLiveEvent({
        type: 'spin:updated',
        serverTime: new Date().toISOString(),
      });
      res.json({ application });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindwa kukataa ombi.',
      });
    }
  });

  app.post('/api/spin/groups/:id/play', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }
    const groupId = asStr(req.params.id).trim();
    if (!groupId) {
      res.status(400).json({ error: 'Group ID inahitajika.' });
      return;
    }

    try {
      const group = startGroupSpin({ groupId });
      appendMoneyAuditDirect({
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        branchId: actor.branchId || 'ALL',
        deviceId: req.authDeviceId || actor.deviceId,
        action: 'SPIN_PLAY_STARTED',
        summary: `Started 40s Spin for ${group.groupLabel} (${formatTzs(group.tokenAmountTzs)} x 5 = ${formatTzs(group.totalPoolTzs)}; 10% fee ${formatTzs(group.commissionTzs)}; Winner ${group.winnerName} ${group.winnerPhone} wins ${formatTzs(group.payoutTzs)})`,
        severity: 'INFO',
      });

      broadcastLiveEvent({
        type: 'spin:started',
        group,
        serverTime: new Date().toISOString(),
      });

      scheduleSpinCompletionBroadcast(group.spinDurationMs);
      res.json({ group });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindwa kuanza mzunguko wa Spin.',
      });
    }
  });

  app.post('/api/spin/groups/:id/mark-paid', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }
    const groupId = asStr(req.params.id).trim();
    const sendSms = Boolean((req.body as { sendSms?: unknown } | undefined)?.sendSms);

    try {
      const group = markSpinGroupPayoutPaid(groupId);
      if (sendSms && group.winnerPhone && group.winnerName) {
        enqueueOutboxMessage({
          channel: 'SMS',
          recipient: group.winnerPhone,
          subject: `Hongera Mshindi - ${group.groupLabel}`,
          body: `Hongera ${group.winnerName}! Umeshinda Bahati Nasibu ya AVALON (${group.groupLabel}). Jumla: ${formatTzs(group.totalPoolTzs)}, Makato 10%: ${formatTzs(group.commissionTzs)}, Umepokea: ${formatTzs(group.payoutTzs)}.`,
          relatedEntityType: 'SPIN_GROUP',
          relatedEntityId: group.id,
          messageKind: 'GENERAL',
          branchId: actor.branchId ?? null,
          createdByUserId: actor.id,
          createdByName: actor.name,
        });
      }

      appendMoneyAuditDirect({
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        branchId: actor.branchId || 'ALL',
        deviceId: req.authDeviceId || actor.deviceId,
        action: 'SPIN_PAYOUT_COMPLETED',
        summary: `Paid ${formatTzs(group.payoutTzs)} (after 10% commission ${formatTzs(group.commissionTzs)}) to ${group.winnerName} (${group.winnerPhone}) for ${group.groupLabel}`,
        severity: 'INFO',
      });

      broadcastLiveEvent({
        type: 'spin:updated',
        groupId: group.id,
        serverTime: new Date().toISOString(),
      });

      res.json({ group });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindwa kuthibitisha malipo ya mshindi.',
      });
    }
  });

  const stop = () => {
    clearInterval(pingInterval);
    for (const t of Array.from(spinCompletionTimers)) {
      clearTimeout(t);
    }
    spinCompletionTimers.clear();
    httpServer.off('upgrade', handleUpgrade);
    for (const ws of Array.from(liveSockets)) {
      try {
        ws.close(1001, 'Server shutting down');
      } catch {
        // Ignore
      }
    }
    liveSockets.clear();
    try {
      wss.close();
    } catch {
      // Ignore
    }
  };

  return { stop };
}
