import crypto from 'node:crypto';
import type http from 'node:http';
import type express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  ALLOWED_SPIN_TOKENS,
  SAFARI_ANIMALS,
  type CommunityReactionType,
  type SpinTokenAmountTzs,
} from '../communityAndSpinTypes.ts';
import { sanitizePublicBranchPrices, type PriceTier } from '../utils/pricing.ts';
import {
  appendMoneyAuditDirect,
  approveSpinApplicationToGroup,
  completeDueAnimalRounds,
  completeDueSpinGroups,
  confirmAnimalSpinBet,
  createAndAddDirectAnimalBet,
  createAndAddDirectSpinPlayer,
  createAnimalSpinBet,
  createCommunityComment,
  createCommunityPost,
  createEmptySpinGroup,
  createSpinApplication,
  deleteCommunityComment,
  deleteCommunityPost,
  deleteCommunityPostsBulk,
  deleteCompletedSpinGroups,
  deleteSpinGroup,
  deleteSpinGroupsBulk,
  enqueueOutboxMessage,
  findPromoSpinTokenByCode,
  getAdminSpinState,
  getPlayerLoyaltyByPhone,
  getPublicSpinState,
  getSpinSettings,
  issuePromoSpinToken,
  listAnimalBetsByPhone,
  listCommunityPosts,
  listPromoSpinTokensByPhone,
  listSpinApplicationsByPhone,
  markAnimalRoundPayoutsPaid,
  markSpinGroupPayoutPaid,
  mergeOpenSpinGroupsByTier,
  parseMobileMoneySms,
  processIncomingSpinPayment,
  redeemFreeSpinTokenApplication,
  redeemPromoSpinTokenToGroup,
  rejectAnimalSpinBet,
  rejectSpinApplication,
  startAnimalRoundSpin,
  startGroupSpin,
  toggleCommunityReaction,
  togglePinCommunityPost,
  updateSpinSettings,
  verifyDeviceBridgeToken,
  getBusinessState,
  createCustomerOrder,
  getCustomerOrderById,
  listCustomerOrders,
  projectCustomerOrderForActor,
  updateCustomerOrderStatus,
  deleteCustomerOrder,
  deleteCustomerOrdersBulk,
  purgeExpiredAcceptedCustomerOrders,
  trackCustomerOrderByCode,
  listOrderPaymentEvents,
  matchIncomingPaymentToCustomerOrder,
  linkPaymentEventToOrder,
  collectFullCustomerOrderPayment,
  claimCustomerOrderPayment,
  settleClaimedOrderPayment,
  listWakalaSimRoutes,
  upsertWakalaSimRoute,
  deleteWakalaSimRoute,
  deleteWakalaSimRoutesBulk,
  listWakalaSmsInbox,
  ingestWakalaSms,
  approveAndPostWakalaSms,
  dismissWakalaSms,
  getMoneyState,
  type CustomerOrderItem,
  type CustomerOrder,
} from '../db/sqliteStore.ts';
import type { ProviderId, TransactionType, UserAccount } from '../types.ts';
import { ALL_PROVIDER_IDS, formatTzs, PROVIDER_NAMES } from '../utils/formatters.ts';
import { resolveClientIp } from './authSecurity.ts';
import {
  announceAnimalWinnerToFacebook,
  announceSpinWinnerToFacebook,
  generateBusinessPromoText,
  normalizeFacebookPageId,
  publishBusinessPromoToFacebook,
  publishFacebookPagePost,
  verifyFacebookPageConnection,
} from './facebookAutoPoster.ts';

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

function timingSafeStrEquals(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function isManagerOrOwner(actor: UserAccount): boolean {
  return (
    actor.role === 'OWNER' ||
    actor.role === 'MANAGER' ||
    actor.role === 'BUSINESS_MANAGER'
  );
}

/**
 * Returns:
 * - `null`: unrestricted HQ view (OWNER, or unrestricted AUDITOR/MANAGER/BUSINESS_MANAGER without store/business assignment)
 * - `string[]`: strict list of allowed business branch IDs (empty `[]` means no store access)
 */
function resolveActorOrderBranchIds(actor: UserAccount): string[] | null {
  if (actor.moduleAccess === 'MONEY_SERVICES' || actor.moduleAccess === 'HOTSPOT_WIFI') {
    return [];
  }
  const role = actor.role;
  if (role === 'OWNER') {
    return null;
  }

  const assignedList = Array.isArray(actor.assignedBranchIds)
    ? Array.from(new Set(actor.assignedBranchIds.map((b) => String(b || '').trim()).filter((b) => b && b !== 'ALL')))
    : [];
  const primaryBranch =
    actor.branchId && actor.branchId !== 'ALL' ? String(actor.branchId).trim() : '';
  const specificBusinessId =
    actor.businessId && actor.businessId !== 'ALL' ? String(actor.businessId).trim() : '';

  const bizState = getBusinessState();
  const validBizBranchIds = new Set(bizState.branches.map((b) => b.id));

  if (assignedList.length > 0) {
    return assignedList;
  }

  if (primaryBranch) {
    // Only use primaryBranch if it's a valid business branch, or if user has no businessId scope
    if (validBizBranchIds.has(primaryBranch) || !specificBusinessId) {
      return [primaryBranch];
    }
  }

  if (specificBusinessId) {
    const bizBranches = bizState.branches
      .filter((b) => b.businessId === specificBusinessId)
      .map((b) => b.id);
    return bizBranches;
  }

  if (role === 'MANAGER' || role === 'BUSINESS_MANAGER' || role === 'AUDITOR') {
    return null;
  }

  return [];
}

function getOrderParticipatingBranchIds(order: CustomerOrder): string[] {
  const fromAllocs = (order.storeAllocations || []).map((a) => a.branchId).filter(Boolean);
  const fromList = Array.isArray(order.branchIds) ? order.branchIds.filter(Boolean) : [];
  const fromPrimary = order.branchId ? [order.branchId] : [];
  return Array.from(new Set([...fromAllocs, ...fromList, ...fromPrimary]));
}

function canActorAccessOrder(order: CustomerOrder, allowedBranchIds: string[] | null): boolean {
  if (allowedBranchIds === null) return true;
  if (allowedBranchIds.length === 0) return false;
  const allowedSet = new Set(allowedBranchIds);
  const orderBranches = getOrderParticipatingBranchIds(order);
  return orderBranches.some((bid) => allowedSet.has(bid));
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
        for (const grp of completed) {
          void announceSpinWinnerToFacebook(grp).then((fbLog) => {
            if (fbLog) {
              broadcastLiveEvent({
                type: 'spin:updated',
                serverTime: new Date().toISOString(),
              });
            }
          });
        }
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

  const scheduleAnimalCompletionBroadcast = (delayMs: number) => {
    const timer = setTimeout(() => {
      spinCompletionTimers.delete(timer);
      const completed = completeDueAnimalRounds();
      if (completed.length > 0) {
        broadcastLiveEvent({
          type: 'animal:completed',
          rounds: completed,
          serverTime: new Date().toISOString(),
        });
        for (const rnd of completed) {
          void announceAnimalWinnerToFacebook(rnd).then((fbLog) => {
            if (fbLog) {
              broadcastLiveEvent({
                type: 'animal:updated',
                serverTime: new Date().toISOString(),
              });
            }
          });
        }
      } else {
        broadcastLiveEvent({
          type: 'animal:updated',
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

  const blockWifiOnlyStaff: express.RequestHandler = (req: AuthedRequest, res, next) => {
    const actor = req.authUser;
    if (actor && actor.role !== 'OWNER' && actor.moduleAccess === 'HOTSPOT_WIFI') {
      res.status(403).json({
        error: 'Akaunti hii ina ruhusa ya Wi-Fi & Hotspot pekee.',
      });
      return;
    }
    next();
  };

  app.use(
    [
      '/api/spin',
      '/api/animal-spin',
      '/api/community',
      '/api/business/customer-orders',
      '/api/wakala',
    ],
    requireAuth,
    blockWifiOnlyStaff
  );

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
    const targetType =
      body.targetType === 'COMMENT'
        ? 'COMMENT'
        : body.targetType === 'POST'
        ? 'POST'
        : null;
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

  app.post('/api/community/posts/bulk-delete', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }
    const ids = Array.isArray((req.body as { ids?: unknown })?.ids)
      ? ((req.body as { ids: unknown[] }).ids.filter((x): x is string => typeof x === 'string'))
      : [];
    if (ids.length === 0) {
      res.status(400).json({ error: 'Chagua angalau ujumbe mmoja.' });
      return;
    }
    const deletedCount = deleteCommunityPostsBulk(ids);
    if (deletedCount > 0) {
      appendMoneyAuditDirect({
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        branchId: actor.branchId || 'ALL',
        deviceId: req.authDeviceId || actor.deviceId,
        action: 'DELETE_COMMUNITY_POST',
        summary: `Bulk removed ${deletedCount} community post(s)`,
        severity: 'WARNING',
      });
      broadcastLiveEvent({
        type: 'community:updated',
        serverTime: new Date().toISOString(),
      });
    }
    res.json({ ok: true, deletedCount });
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
  // PUBLIC SPINNING WHEEL LOTTERY (5-Player & 20-Animal) + LOYALTY + LIPA NAMBA
  // -------------------------------------------------------------------------

  app.get('/api/public/spin/state', (_req, res) => {
    res.json(getPublicSpinState());
  });

  app.get('/api/public/spin/loyalty', (req, res) => {
    const phone = normalizePhone(req.query.phone);
    if (!hasValidPhoneDigits(phone)) {
      res.status(400).json({ error: 'Weka namba sahihi ya simu kukagua pointi za uaminifu.' });
      return;
    }
    const loyalty = getPlayerLoyaltyByPhone(phone);
    res.json({ loyalty });
  });

  app.post('/api/public/spin/apply', (req, res) => {
    const ip = resolveClientIp(req);
    if (!checkRateLimit(`spin-apply:${ip}`, 20, 10 * 60_000)) {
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
    const useFreeToken = Boolean(body.useFreeToken);
    const paymentMethod =
      body.paymentMethod === 'LIPA_NAMBA_SMS' ? 'LIPA_NAMBA_SMS' : 'COUNTER';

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
        error:
          'Chagua kiasi sahihi cha Spin Token: TZS 500 (1A), 1,000 (1B), 2,000 (2A), 5,000 (2B), 10,000 (3A), au 20,000 (3B).',
      });
      return;
    }

    if (useFreeToken) {
      try {
        const redeemed = redeemFreeSpinTokenApplication({
          customerName,
          customerPhone,
          tokenAmountTzs: rawAmount as SpinTokenAmountTzs,
        });
        broadcastLiveEvent({
          type: 'spin:updated',
          groupId: redeemed.group.id,
          groupLabel: redeemed.group.groupLabel,
          serverTime: new Date().toISOString(),
        });
        res.status(201).json({
          application: redeemed.application,
          group: redeemed.group,
          loyalty: redeemed.loyalty,
          redeemedFreeToken: true,
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Imeshindwa kutumia tiketi ya bure.',
        });
      }
      return;
    }

    const application = createSpinApplication({
      customerName,
      customerPhone,
      tokenAmountTzs: rawAmount as SpinTokenAmountTzs,
      paymentMethod,
      usedFreeToken: false,
    });

    broadcastLiveEvent({
      type: 'spin:application_created',
      applicationId: application.id,
      tokenAmountTzs: application.tokenAmountTzs,
      serverTime: new Date().toISOString(),
    });

    res.status(201).json({ application });
  });

  app.get('/api/public/spin/promo-check', (req, res) => {
    const code = asStr(req.query.code).trim().toUpperCase();
    const phone = normalizePhone(req.query.phone);

    if (!code && !hasValidPhoneDigits(phone)) {
      res.status(400).json({
        error: 'Weka kodi ya Promo Token (mfano PRM-123456) au namba yako ya simu.',
      });
      return;
    }

    const promoToken = code ? findPromoSpinTokenByCode(code) : null;
    const promoTokens = hasValidPhoneDigits(phone) ? listPromoSpinTokensByPhone(phone) : [];
    if (code && !promoToken) {
      res.status(404).json({
        error: 'Promo Spin Token yenye kodi hiyo haikupatikana. Hakikisha umeandika kwa usahihi.',
      });
      return;
    }

    res.json({ promoToken, promoTokens });
  });

  app.post('/api/public/spin/promo-redeem', (req, res) => {
    const ip = resolveClientIp(req);
    if (!checkRateLimit(`spin-promo-redeem:${ip}`, 20, 10 * 60_000)) {
      res.status(429).json({
        error: 'Majaribio mengi kwa muda mfupi. Tafadhali subiri kidogo.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const promoCode = asStr(body.promoCode || body.code).trim().toUpperCase();
    const customerName = asStr(body.customerName).trim();

    if (!promoCode || promoCode.length < 5) {
      res.status(400).json({ error: 'Weka kodi sahihi ya Promo Spin Token (mfano PRM-123456).' });
      return;
    }

    try {
      const redeemed = redeemPromoSpinTokenToGroup({ promoCode, customerName });

      appendMoneyAuditDirect({
        userId: 'system-promo',
        userName: 'Promosheni ya Ununuzi',
        userRole: 'MANAGER',
        branchId: 'ALL',
        deviceId: 'public-promo',
        action: 'PROMO_SPIN_TOKEN_REDEEMED',
        summary: `Customer ${redeemed.application.customerName} (${redeemed.application.customerPhone}) redeemed Promo Token ${redeemed.promoToken.promoCode} (${formatTzs(redeemed.promoToken.tokenAmountTzs)}) directly into ${redeemed.group.groupLabel}`,
        severity: 'INFO',
      });

      broadcastLiveEvent({
        type: 'spin:updated',
        groupId: redeemed.group.id,
        groupLabel: redeemed.group.groupLabel,
        serverTime: new Date().toISOString(),
      });

      res.status(201).json(redeemed);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindwa kutumia Promo Spin Token.',
      });
    }
  });

  app.get('/api/public/spin/my-requests', (req, res) => {
    const phone = normalizePhone(req.query.phone);
    if (!hasValidPhoneDigits(phone)) {
      res.status(400).json({ error: 'Weka namba yako ya simu kutazama maombi yako.' });
      return;
    }
    const applications = listSpinApplicationsByPhone(phone);
    const animalBets = listAnimalBetsByPhone(phone);
    const loyalty = getPlayerLoyaltyByPhone(phone);
    const promoTokens = listPromoSpinTokensByPhone(phone);
    res.json({ applications, animalBets, loyalty, promoTokens });
  });

  app.post('/api/public/animal-spin/bet', (req, res) => {
    const ip = resolveClientIp(req);
    if (!checkRateLimit(`animal-bet:${ip}`, 30, 10 * 60_000)) {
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
    const animalIndex = Number(body.animalIndex);
    const rawAmount = Number(body.amountTzs);
    const paymentMethod =
      body.paymentMethod === 'LIPA_NAMBA_SMS' ? 'LIPA_NAMBA_SMS' : 'COUNTER';

    if (customerName.length < 2 || customerName.length > 50) {
      res.status(400).json({ error: 'Weka jina lako kamili (herufi 2 hadi 50).' });
      return;
    }
    if (!hasValidPhoneDigits(customerPhone)) {
      res.status(400).json({ error: 'Weka namba sahihi ya simu.' });
      return;
    }
    if (!Number.isInteger(animalIndex) || animalIndex < 0 || animalIndex >= SAFARI_ANIMALS.length) {
      res.status(400).json({ error: 'Chagua mnyama kati ya wanyama 20 waliopo kwenye gurudumu.' });
      return;
    }
    if (!ALLOWED_SPIN_TOKENS.includes(rawAmount as SpinTokenAmountTzs)) {
      res.status(400).json({
        error:
          'Chagua kiasi sahihi cha bashiri: TZS 500, 1,000, 2,000, 5,000, 10,000 au 20,000.',
      });
      return;
    }

    try {
      const bet = createAnimalSpinBet({
        customerName,
        customerPhone,
        animalIndex,
        amountTzs: rawAmount as SpinTokenAmountTzs,
        paymentMethod,
      });

      broadcastLiveEvent({
        type: 'animal:bet_created',
        betId: bet.id,
        roundId: bet.roundId,
        serverTime: new Date().toISOString(),
      });

      res.status(201).json({ bet });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindwa kutuma bashiri yako.',
      });
    }
  });

  app.post('/api/public/spin/initiate-mobile-pay', (req, res) => {
    const ip = resolveClientIp(req);
    if (!checkRateLimit(`mobile-pay:${ip}`, 25, 10 * 60_000)) {
      res.status(429).json({ error: 'Maombi mengi ya malipo kwa muda mfupi.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const amountTzs = Math.round(Number(body.amountTzs || 0));
    const requestCode = asStr(body.requestCode).trim().slice(0, 32);
    const settings = getSpinSettings();

    if (!ALLOWED_SPIN_TOKENS.includes(amountTzs as SpinTokenAmountTzs)) {
      res.status(400).json({ error: 'Kiasi cha malipo si sahihi.' });
      return;
    }

    res.json({
      mode: settings.hasClickPesaKeys ? 'CLICKPESA_READY' : 'LIPA_NAMBA_DIRECT',
      lipaNambaNumber: settings.lipaNambaNumber,
      lipaNambaName: settings.lipaNambaName,
      amountTzs,
      requestCode,
      autoApproveEnabled: settings.autoApproveSmsPayments,
      instructions: `Tuma ${formatTzs(amountTzs)} kwenda Lipa Namba ${settings.lipaNambaNumber} (${settings.lipaNambaName}). Tumia namba ile ile uliyoandika kwenye fomu — mfumo utanasa SMS ya malipo na kukuingiza kwenye kundi kiotomatiki!`,
    });
  });

  // -------------------------------------------------------------------------
  // AUTOMATIC LIPA NAMBA PAYMENT CAPTURE (SMS Bridge + Aggregator Webhook)
  // -------------------------------------------------------------------------

  const handleIncomingSmsBridge = (
    req: express.Request,
    res: express.Response,
    forcedRole?: 'WAKALA' | 'PAYMENTS'
  ) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const authHeader = asStr(req.header('authorization'));
    const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
    const headerToken = asStr(req.header('x-avalon-bridge-token')).trim();
    const queryOrBodyToken = asStr(req.query.token || body.token).trim();
    const token = bearerToken || headerToken || queryOrBodyToken;

    if (!token || !verifyDeviceBridgeToken(token)) {
      res.status(401).json({ error: 'Invalid or missing Avalon SMS Bridge token.' });
      return;
    }

    const rawText = asStr(
      body.rawText || body.message || body.smsBody || req.query.rawText
    ).trim();
    const hintProvider = asStr(body.provider || req.query.provider).trim();

    if (!rawText && !body.amountTzs) {
      res.status(400).json({ error: 'SMS text (rawText) or structured amountTzs is required.' });
      return;
    }

    const rawRole = asStr(forcedRole || body.channelRole || req.query.channelRole)
      .trim()
      .toUpperCase();
    const channelRole: 'AUTO' | 'WAKALA' | 'PAYMENTS' =
      rawRole === 'WAKALA' || rawRole === 'PAYMENTS' ? rawRole : 'AUTO';
    const branchId = asStr(body.branchId || req.query.branchId).trim();
    const senderLabel = asStr(
      body.senderLabel || body.sender || body.from || req.query.senderLabel
    ).trim();

    const parsed = parseMobileMoneySms(rawText, hintProvider);
    const provider = (hintProvider || parsed.provider).toUpperCase();
    const txRef = asStr(body.txRef).trim().toUpperCase() || parsed.txRef;
    const senderPhone = normalizePhone(body.senderPhone || parsed.senderPhone);
    const senderName = asStr(body.senderName).trim() || parsed.senderName;
    const receivedLine =
      asStr(
        body.receivedLine ||
          body.simNumber ||
          body.recipientPhone ||
          req.query.receivedLine ||
          req.query.simNumber
      ).trim() || parsed.receivedLine;
    const amountTzs = Math.round(Number(body.amountTzs || parsed.amountTzs || 0));
    const isBankProvider = ['NMB', 'CRDB', 'EQUITY'].includes(provider);

    try {
      let spinResult: ReturnType<typeof processIncomingSpinPayment> | null = null;
      let orderMatch: ReturnType<typeof matchIncomingPaymentToCustomerOrder> | null = null;
      let wakalaResult: ReturnType<typeof ingestWakalaSms> | null = null;

      if (channelRole !== 'WAKALA') {
        if (!isBankProvider && !parsed.isDebit) {
          spinResult = processIncomingSpinPayment({
            source: 'SMS_BRIDGE',
            provider,
            txRef,
            senderPhone,
            amountTzs,
            rawText: rawText || `${provider} ${txRef} ${senderPhone} TZS ${amountTzs}`,
          });

          if (spinResult.matchedSpinGroup) {
            appendMoneyAuditDirect({
              userId: 'system-lipa-namba',
              userName: 'Lipa Namba SMS Auto',
              userRole: 'MANAGER',
              branchId: 'ALL',
              deviceId: 'sms-bridge',
              action: 'LIPA_NAMBA_AUTO_MATCHED',
              summary: `Auto-matched ${provider} ${txRef} (${formatTzs(amountTzs)}) -> ${spinResult.matchedSpinApplication?.customerName} added to ${spinResult.matchedSpinGroup.groupLabel}`,
              severity: 'INFO',
            });
            broadcastLiveEvent({
              type: 'spin:updated',
              groupId: spinResult.matchedSpinGroup.id,
              serverTime: new Date().toISOString(),
            });
          } else if (spinResult.matchedAnimalRound) {
            appendMoneyAuditDirect({
              userId: 'system-lipa-namba',
              userName: 'Lipa Namba SMS Auto',
              userRole: 'MANAGER',
              branchId: 'ALL',
              deviceId: 'sms-bridge',
              action: 'LIPA_NAMBA_AUTO_MATCHED',
              summary: `Auto-matched ${provider} ${txRef} (${formatTzs(amountTzs)}) -> Animal bet ${spinResult.matchedAnimalBet?.betCode} confirmed in ${spinResult.matchedAnimalRound.roundLabel}`,
              severity: 'INFO',
            });
            broadcastLiveEvent({
              type: 'animal:updated',
              roundId: spinResult.matchedAnimalRound.id,
              serverTime: new Date().toISOString(),
            });
          }

          broadcastLiveEvent({
            type: 'spin:payment_event',
            event: spinResult.event,
            serverTime: new Date().toISOString(),
          });
        }

        if (!spinResult?.matchedSpinGroup && !spinResult?.matchedAnimalRound) {
          orderMatch = matchIncomingPaymentToCustomerOrder({
            source: 'SMS_BRIDGE',
            provider,
            txRef,
            senderPhone,
            senderName,
            receivedLine,
            amountTzs,
            rawText: rawText || `${provider} ${txRef} ${senderPhone} TZS ${amountTzs}`,
            isDebit: parsed.isDebit,
            explicitOrderCode: parsed.explicitOrderCode,
          });

          if (orderMatch.matchedOrder) {
            appendMoneyAuditDirect({
              userId: 'system-order-sms',
              userName: 'Bank/SIM SMS Auto-Pay',
              userRole: 'MANAGER',
              branchId: orderMatch.matchedOrder.branchId || 'ALL',
              deviceId: `sms-bridge-${receivedLine || 'sim'}`,
              action: 'ORDER_PAYMENT_AUTO_MATCHED',
              summary: `Auto-marked Order ${orderMatch.matchedOrder.id} PAID via ${provider} (${receivedLine || 'N/A'}) Ref ${txRef} — ${formatTzs(amountTzs)}`,
              severity: 'INFO',
            });
            broadcastLiveEvent({
              type: 'order:updated',
              orderId: orderMatch.matchedOrder.id,
              paymentStatus: 'PAID',
              serverTime: new Date().toISOString(),
            });
          }
        }
      }

      // Wakala Agency SIM/Bank capture (M-Pesa, HaloPesa, Tigo/Mixx, Airtel Money, NMB, CRDB)
      if (
        channelRole === 'WAKALA' ||
        (channelRole === 'AUTO' &&
          !spinResult?.matchedSpinGroup &&
          !spinResult?.matchedAnimalRound &&
          !orderMatch?.matchedOrder)
      ) {
        wakalaResult = ingestWakalaSms({
          rawText: rawText || `${provider} ${txRef} ${senderPhone} TZS ${amountTzs}`,
          receivedLine,
          senderLabel,
          hintProvider,
          branchId: branchId || undefined,
          forceAutoPost: Boolean(body.autoPost === true),
        });

        if (wakalaResult.item) {
          if (!wakalaResult.duplicate) {
            appendMoneyAuditDirect({
              userId: 'system-wakala-bridge',
              userName: 'Wakala SMS Bridge',
              userRole: 'MANAGER',
              branchId: wakalaResult.item.branchId || 'ALL',
              deviceId: `sim-${receivedLine || 'wakala'}`,
              action: wakalaResult.autoPosted ? 'WAKALA_SMS_POSTED' : 'WAKALA_SMS_RECEIVED',
              summary: `${wakalaResult.autoPosted ? 'Auto-posted' : 'Captured'} Wakala SMS (${PROVIDER_NAMES[wakalaResult.item.provider]}) Ref ${wakalaResult.item.reference || 'N/A'} — ${formatTzs(wakalaResult.item.amountTzs)}`,
              severity: 'INFO',
            });
          }
          broadcastLiveEvent({
            type: 'wakala:sms_received',
            itemId: wakalaResult.item.id,
            branchId: wakalaResult.item.branchId,
            provider: wakalaResult.item.provider,
            autoPosted: wakalaResult.autoPosted,
            serverTime: new Date().toISOString(),
          });
          if (wakalaResult.autoPosted) {
            broadcastLiveEvent({
              type: 'money:updated',
              branchId: wakalaResult.item.branchId,
              serverTime: new Date().toISOString(),
            });
          }
        }
      }

      res.json({
        ...(spinResult || { duplicate: orderMatch?.duplicate || wakalaResult?.duplicate || false }),
        orderMatch,
        wakalaResult,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to process payment SMS.',
      });
    }
  };

  app.post('/api/public/payments/sms-bridge', (req, res) => {
    handleIncomingSmsBridge(req, res);
  });

  app.post('/api/public/payments/wakala-bridge', (req, res) => {
    handleIncomingSmsBridge(req, res, 'WAKALA');
  });

  app.post('/api/public/payments/webhook/:provider', (req, res) => {
    const secret = (process.env.AVALON_PAYMENT_WEBHOOK_SECRET || '').trim();
    if (!secret) {
      res.status(503).json({
        error: 'Payment webhook secret is not configured on this server (AVALON_PAYMENT_WEBHOOK_SECRET).',
      });
      return;
    }

    const bodyObj = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const rawHeaderSecret = asStr(req.header('x-webhook-secret')).trim();
    const rawSig = asStr(
      req.header('x-webhook-signature') || req.header('x-clickpesa-signature')
    ).trim();

    let authorized = false;
    if (rawHeaderSecret && timingSafeStrEquals(rawHeaderSecret, secret)) {
      authorized = true;
    } else if (rawSig) {
      const expectedHex = crypto
        .createHmac('sha256', secret)
        .update(JSON.stringify(bodyObj))
        .digest('hex');
      const cleanedSig = rawSig.replace(/^sha256=/i, '').toLowerCase();
      authorized = timingSafeStrEquals(cleanedSig, expectedHex);
    }

    if (!authorized) {
      res.status(401).json({ error: 'Invalid payment webhook signature or secret.' });
      return;
    }

    const provider = asStr(req.params.provider || 'WEBHOOK')
      .trim()
      .toUpperCase()
      .slice(0, 32);
    const txRef = asStr(
      bodyObj.txRef || bodyObj.transactionId || bodyObj.orderReference || bodyObj.reference
    ).trim();
    const senderPhone = normalizePhone(
      bodyObj.senderPhone || bodyObj.customerPhone || bodyObj.msisdn || bodyObj.phone
    );
    const amountTzs = Math.round(Number(bodyObj.amountTzs || bodyObj.amount || 0));
    const rawText =
      asStr(bodyObj.rawText || bodyObj.message) ||
      `${provider} ${txRef} ${senderPhone} TZS ${amountTzs}`;

    try {
      const result = processIncomingSpinPayment({
        source: 'WEBHOOK',
        provider,
        txRef,
        senderPhone,
        amountTzs,
        rawText,
      });

      if (result.matchedSpinGroup) {
        broadcastLiveEvent({
          type: 'spin:updated',
          groupId: result.matchedSpinGroup.id,
          serverTime: new Date().toISOString(),
        });
      } else if (result.matchedAnimalRound) {
        broadcastLiveEvent({
          type: 'animal:updated',
          roundId: result.matchedAnimalRound.id,
          serverTime: new Date().toISOString(),
        });
      }

      broadcastLiveEvent({
        type: 'spin:payment_event',
        event: result.event,
        serverTime: new Date().toISOString(),
      });

      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to process payment webhook.',
      });
    }
  });

  // -------------------------------------------------------------------------
  // STAFF SPINNING LOTTERY MANAGEMENT + SETTINGS + FACEBOOK + ANIMAL SPIN
  // -------------------------------------------------------------------------

  app.get('/api/spin/admin/state', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER' && actor.role !== 'MANAGER' && actor.role !== 'AUDITOR') {
      res.status(403).json({ error: 'Huna ruhusa ya kuona usimamizi wa mchezo wa Spin.' });
      return;
    }
    res.json(getAdminSpinState());
  });

  app.patch('/api/spin/admin/settings', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (!isManagerOrOwner(actor)) {
      res.status(403).json({ error: 'Mmiliki au Meneja pekee anaweza kubadili mipangilio.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    const settings = updateSpinSettings({
      commissionPercent:
        typeof body.commissionPercent === 'number' ? body.commissionPercent : undefined,
      animalCommissionPercent:
        typeof body.animalCommissionPercent === 'number'
          ? body.animalCommissionPercent
          : undefined,
      cooldownRounds:
        typeof body.cooldownRounds === 'number' ? body.cooldownRounds : undefined,
      loyaltyThresholdPlays:
        typeof body.loyaltyThresholdPlays === 'number'
          ? body.loyaltyThresholdPlays
          : undefined,
      lipaNambaNumber:
        typeof body.lipaNambaNumber === 'string' ? body.lipaNambaNumber : undefined,
      lipaNambaName:
        typeof body.lipaNambaName === 'string' ? body.lipaNambaName : undefined,
      autoApproveSmsPayments:
        typeof body.autoApproveSmsPayments === 'boolean'
          ? body.autoApproveSmsPayments
          : undefined,
      facebookAutoPostEnabled:
        typeof body.facebookAutoPostEnabled === 'boolean'
          ? body.facebookAutoPostEnabled
          : undefined,
      facebookPageId:
        typeof body.facebookPageId === 'string'
          ? normalizeFacebookPageId(body.facebookPageId)
          : undefined,
      facebookPageToken:
        typeof body.facebookPageToken === 'string' ? body.facebookPageToken : undefined,
      clearFacebookToken: Boolean(body.clearFacebookToken),
      promoAutoIssueEnabled:
        typeof body.promoAutoIssueEnabled === 'boolean'
          ? body.promoAutoIssueEnabled
          : undefined,
      promoMinPurchaseTzs:
        typeof body.promoMinPurchaseTzs === 'number'
          ? body.promoMinPurchaseTzs
          : undefined,
      promoDefaultTokenTzs:
        typeof body.promoDefaultTokenTzs === 'number'
          ? body.promoDefaultTokenTzs
          : undefined,
      facebookBusinessPromoEnabled:
        typeof body.facebookBusinessPromoEnabled === 'boolean'
          ? body.facebookBusinessPromoEnabled
          : undefined,
      facebookBusinessPromoIntervalDays:
        typeof body.facebookBusinessPromoIntervalDays === 'number'
          ? body.facebookBusinessPromoIntervalDays
          : undefined,
      facebookBusinessPromoMediaMode:
        body.facebookBusinessPromoMediaMode === 'ANIMATION' ||
        body.facebookBusinessPromoMediaMode === 'IMAGE' ||
        body.facebookBusinessPromoMediaMode === 'TEXT'
          ? body.facebookBusinessPromoMediaMode
          : undefined,
      facebookBusinessPromoPhone:
        typeof body.facebookBusinessPromoPhone === 'string'
          ? body.facebookBusinessPromoPhone.trim()
          : undefined,
      facebookBusinessPromoLocation:
        typeof body.facebookBusinessPromoLocation === 'string'
          ? body.facebookBusinessPromoLocation.trim()
          : undefined,
    });

    appendMoneyAuditDirect({
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      branchId: actor.branchId || 'ALL',
      deviceId: req.authDeviceId || actor.deviceId,
      action: 'SPIN_SETTINGS_UPDATED',
      summary: `Updated Spin settings: fee=${settings.commissionPercent}%, animalFee=${settings.animalCommissionPercent}%, cooldown=${settings.cooldownRounds}, loyalty=${settings.loyaltyThresholdPlays}, promoAuto=${settings.promoAutoIssueEnabled}, promoMin=${settings.promoMinPurchaseTzs}, promoTier=${settings.promoDefaultTokenTzs}`,
      severity: 'INFO',
    });

    broadcastLiveEvent({
      type: 'spin:settings_updated',
      settings,
      serverTime: new Date().toISOString(),
    });

    res.json({ settings });
  });

  app.post('/api/spin/admin/promo-tokens/issue', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const customerName = asStr(body.customerName).trim() || 'Mteja wa Promosheni';
    const customerPhone = normalizePhone(body.customerPhone);
    const purchaseAmountTzs = Math.max(0, Math.round(Number(body.purchaseAmountTzs ?? 0)));
    const rawTier = Number(body.tokenAmountTzs);
    const tokenAmountTzs = ALLOWED_SPIN_TOKENS.includes(rawTier as SpinTokenAmountTzs)
      ? (rawTier as SpinTokenAmountTzs)
      : undefined;
    const sourceRef =
      asStr(body.sourceRef).trim() || `MAN-${Date.now().toString().slice(-8)}-${crypto.randomInt(100, 999)}`;
    const sendSms = Boolean(body.sendSms);

    if (!hasValidPhoneDigits(customerPhone)) {
      res.status(400).json({ error: 'Weka namba sahihi ya simu ya mteja.' });
      return;
    }

    const promoToken = issuePromoSpinToken({
      sourceType: 'MANUAL_PROMO',
      sourceRef,
      customerName,
      customerPhone,
      purchaseAmountTzs,
      tokenAmountTzs,
      issuedByName: actor.name,
      forceIssue: true,
    });

    if (!promoToken) {
      res.status(400).json({ error: 'Imeshindwa kutengeneza Promo Spin Token.' });
      return;
    }

    if (sendSms) {
      enqueueOutboxMessage({
        channel: 'SMS',
        recipient: customerPhone,
        subject: `AVALON Promo Spin Token ${promoToken.promoCode}`,
        body: `Hongera ${customerName}! Umepokea Promo Spin Token ya BURE yenye thamani ya ${formatTzs(promoToken.tokenAmountTzs)}! Kodi yako: ${promoToken.promoCode}. Ingia ukurasa wa /spin kucheza bure sasa!`,
        relatedEntityType: 'PROMO_SPIN_TOKEN',
        relatedEntityId: promoToken.id,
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
      action: 'PROMO_SPIN_TOKEN_ISSUED',
      summary: `Issued Manual Promo Spin Token ${promoToken.promoCode} (${formatTzs(promoToken.tokenAmountTzs)}) to ${customerName} (${customerPhone})`,
      severity: 'INFO',
    });

    broadcastLiveEvent({
      type: 'spin:updated',
      serverTime: new Date().toISOString(),
    });

    res.status(201).json({ promoToken });
  });

  app.post(
    '/api/spin/admin/facebook/test',
    requireAuth,
    async (req: AuthedRequest, res) => {
      const actor = req.authUser!;
      if (!isManagerOrOwner(actor)) {
        res.status(403).json({ error: 'Mmiliki au Meneja pekee anaweza kutuma tangazo la Facebook.' });
        return;
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const customMessage = asStr(body.message).trim();
      const message =
        customMessage ||
        '🎯 Karibu AVALON Tech Tanzania! Cheza Spin ya Watu 5 na Spin ya Wanyama 20 ujishindie pesa taslimu papo hapo!';

      const log = await publishFacebookPagePost({
        triggerType: customMessage ? 'MANUAL_PROMO' : 'TEST',
        message,
        forceEvenIfAutoDisabled: true,
      });

      appendMoneyAuditDirect({
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        branchId: actor.branchId || 'ALL',
        deviceId: req.authDeviceId || actor.deviceId,
        action: 'FACEBOOK_POST_TRIGGERED',
        summary: `Triggered manual Facebook Page post (${log.status})`,
        severity: 'INFO',
      });

      broadcastLiveEvent({
        type: 'spin:updated',
        serverTime: new Date().toISOString(),
      });

      res.json({ log });
    }
  );

  app.post(
    '/api/spin/admin/facebook/verify',
    requireAuth,
    async (req: AuthedRequest, res) => {
      const actor = req.authUser!;
      if (!isManagerOrOwner(actor)) {
        res.status(403).json({
          error: 'Mmiliki au Meneja pekee anaweza kukagua muunganisho wa Facebook.',
        });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const pageId = asStr(body.pageId).trim() || undefined;
      const pageToken = asStr(body.pageToken).trim() || undefined;
      const verification = await verifyFacebookPageConnection({ pageId, pageToken });
      res.status(verification.ok ? 200 : 400).json(verification);
    }
  );

  app.get(
    '/api/spin/admin/facebook/promo-preview',
    requireAuth,
    (req: AuthedRequest, res) => {
      const actor = req.authUser!;
      if (!isManagerOrOwner(actor)) {
        res.status(403).json({ error: 'Ruhusa ya kiutawala inahitajika.' });
        return;
      }
      const themeParam = asStr(req.query.theme).trim() || undefined;
      const preview = generateBusinessPromoText(themeParam);
      const settings = getSpinSettings();
      res.json({
        ...preview,
        lastPostedAt: settings.lastBusinessPromoPostedAt,
        lastTheme: settings.lastBusinessPromoTheme,
        intervalDays: settings.facebookBusinessPromoIntervalDays,
        autoEnabled:
          settings.facebookBusinessPromoEnabled &&
          settings.facebookAutoPostEnabled &&
          settings.hasFacebookToken,
      });
    }
  );

  app.post(
    '/api/spin/admin/facebook/business-post',
    requireAuth,
    async (req: AuthedRequest, res) => {
      const actor = req.authUser!;
      if (!isManagerOrOwner(actor)) {
        res.status(403).json({
          error: 'Mmiliki au Meneja pekee anaweza kutuma tangazo la biashara la Facebook.',
        });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const theme = asStr(body.theme).trim() || undefined;
      const customMessage = asStr(body.message).trim() || undefined;
      const rawMediaMode = asStr(body.mediaMode).trim().toUpperCase();
      const mediaMode =
        rawMediaMode === 'ANIMATION' || rawMediaMode === 'IMAGE' || rawMediaMode === 'TEXT'
          ? rawMediaMode
          : undefined;

      const result = await publishBusinessPromoToFacebook({
        theme,
        customMessage,
        mediaMode,
        forceEvenIfAutoDisabled: true,
      });

      broadcastLiveEvent({
        type: 'spin:updated',
        serverTime: new Date().toISOString(),
      });

      res.json(result);
    }
  );

  app.post(
    '/api/spin/admin/payments/simulate-sms',
    requireAuth,
    (req: AuthedRequest, res) => {
      const actor = req.authUser!;
      if (!isManagerOrOwner(actor)) {
        res.status(403).json({ error: 'Mmiliki au Meneja pekee anaweza kufanya jaribio la SMS.' });
        return;
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const rawText = asStr(body.rawText).trim();
      if (rawText.length < 10) {
        res.status(400).json({ error: 'Weka ujumbe kamili wa SMS ya muamala (mfano M-Pesa / Mixx).' });
        return;
      }

      const parsed = parseMobileMoneySms(rawText, asStr(body.provider).trim());
      if (!parsed.amountTzs || !parsed.senderPhone) {
        res.status(400).json({
          error:
            'Imeshindwa kusoma kiasi (TZS/Tsh) au namba ya simu (07xx/2557xx) ndani ya SMS hiyo.',
        });
        return;
      }

      const result = processIncomingSpinPayment({
        source: 'MANUAL',
        provider: parsed.provider,
        txRef: parsed.txRef,
        senderPhone: parsed.senderPhone,
        amountTzs: parsed.amountTzs,
        rawText,
      });

      if (result.matchedSpinGroup) {
        broadcastLiveEvent({
          type: 'spin:updated',
          groupId: result.matchedSpinGroup.id,
          serverTime: new Date().toISOString(),
        });
      } else if (result.matchedAnimalRound) {
        broadcastLiveEvent({
          type: 'animal:updated',
          roundId: result.matchedAnimalRound.id,
          serverTime: new Date().toISOString(),
        });
      }
      broadcastLiveEvent({
        type: 'spin:payment_event',
        event: result.event,
        serverTime: new Date().toISOString(),
      });

      res.json(result);
    }
  );

  app.post('/api/spin/groups', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const rawAmount = Number(body.tokenAmountTzs);
    if (!ALLOWED_SPIN_TOKENS.includes(rawAmount as SpinTokenAmountTzs)) {
      res.status(400).json({
        error:
          'Chagua kundi sahihi: 1A (500), 1B (1,000), 2A (2,000), 2B (5,000), 3A (10,000) au 3B (20,000).',
      });
      return;
    }
    try {
      const group = createEmptySpinGroup({
        tokenAmountTzs: rawAmount as SpinTokenAmountTzs,
        actorUserId: actor.id,
      });
      appendMoneyAuditDirect({
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        branchId: actor.branchId || 'ALL',
        deviceId: req.authDeviceId || actor.deviceId,
        action: 'SPIN_ADD_TO_GROUP',
        summary: `Opened new empty spin group ${group.groupLabel} (${formatTzs(group.tokenAmountTzs)})`,
        severity: 'INFO',
      });
      broadcastLiveEvent({
        type: 'spin:updated',
        groupId: group.id,
        groupLabel: group.groupLabel,
        serverTime: new Date().toISOString(),
      });
      res.status(201).json({ group });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindwa kufungua kundi jipya.',
      });
    }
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
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const targetGroupId = asStr(body.targetGroupId).trim() || null;
    const createNewGroup = Boolean(body.createNewGroup);
    const rawOverrideAmt = Number(body.overrideTokenAmountTzs);
    const overrideTokenAmountTzs = ALLOWED_SPIN_TOKENS.includes(
      rawOverrideAmt as SpinTokenAmountTzs
    )
      ? (rawOverrideAmt as SpinTokenAmountTzs)
      : null;

    try {
      const result = approveSpinApplicationToGroup({
        applicationId,
        actorUserId: actor.id,
        actorName: actor.name,
        targetGroupId,
        createNewGroup,
        overrideTokenAmountTzs,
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
    const targetGroupId = asStr(body.targetGroupId).trim() || null;
    const createNewGroup = Boolean(body.createNewGroup);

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
        error:
          'Chagua token sahihi: TZS 500 (1A), 1,000 (1B), 2,000 (2A), 5,000 (2B), 10,000 (3A), au 20,000 (3B).',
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
        targetGroupId,
        createNewGroup,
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
        summary: `Started 40s Spin for ${group.groupLabel} (${formatTzs(group.tokenAmountTzs)} x 5 = ${formatTzs(group.totalPoolTzs)}; ${group.commissionPercent}% fee ${formatTzs(group.commissionTzs)}; Winner ${group.winnerName} ${group.winnerPhone} wins ${formatTzs(group.payoutTzs)})`,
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
          body: `Hongera ${group.winnerName}! Umeshinda Bahati Nasibu ya AVALON (${group.groupLabel}). Jumla: ${formatTzs(group.totalPoolTzs)}, Makato (${group.commissionPercent}%): ${formatTzs(group.commissionTzs)}, Umepokea: ${formatTzs(group.payoutTzs)}.`,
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
        summary: `Paid ${formatTzs(group.payoutTzs)} (after ${group.commissionPercent}% commission ${formatTzs(group.commissionTzs)}) to ${group.winnerName} (${group.winnerPhone}) for ${group.groupLabel}`,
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

  app.post('/api/spin/groups/merge', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const rawTier = body.tokenAmountTzs !== undefined ? Number(body.tokenAmountTzs) : null;
    const tokenAmountTzs =
      rawTier && ALLOWED_SPIN_TOKENS.includes(rawTier as SpinTokenAmountTzs)
        ? (rawTier as SpinTokenAmountTzs)
        : null;

    try {
      const result = mergeOpenSpinGroupsByTier(tokenAmountTzs);
      if (result.mergedTiers.length === 0) {
        res.json({
          ...result,
          message: 'Hakuna makundi mawili au zaidi yaliyo wazi yanayofanana kwa sasa.',
        });
        return;
      }

      appendMoneyAuditDirect({
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        branchId: actor.branchId || 'ALL',
        deviceId: req.authDeviceId || actor.deviceId,
        action: 'SPIN_ADD_TO_GROUP',
        summary: `Merged open spin groups (${result.mergedTiers.join(', ')}): moved ${result.movedCount} player(s), deleted ${result.deletedEmptyGroups} empty group(s), ready=${result.readyGroupsCount}`,
        severity: 'INFO',
      });

      broadcastLiveEvent({
        type: 'spin:updated',
        serverTime: new Date().toISOString(),
      });

      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindwa kuunganisha makundi.',
      });
    }
  });

  app.post('/api/spin/groups/clear-completed', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (
      actor.role !== 'OWNER' &&
      actor.role !== 'MANAGER' &&
      actor.role !== 'BUSINESS_MANAGER'
    ) {
      res.status(403).json({
        error: 'Mmiliki au Meneja pekee anaweza kufuta makundi yote yaliyomaliza.',
      });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const onlyPaid = body.onlyPaid !== false;

    try {
      const result = deleteCompletedSpinGroups({ onlyPaid });
      if (result.deletedGroups > 0) {
        appendMoneyAuditDirect({
          userId: actor.id,
          userName: actor.name,
          userRole: actor.role,
          branchId: actor.branchId || 'ALL',
          deviceId: req.authDeviceId || actor.deviceId,
          action: 'SPIN_PAYOUT_COMPLETED',
          summary: `Cleared ${result.deletedGroups} completed spin group(s) (${result.deletedEntries} player entries, onlyPaid=${onlyPaid})`,
          severity: 'WARNING',
        });
        broadcastLiveEvent({
          type: 'spin:updated',
          serverTime: new Date().toISOString(),
        });
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindwa kufuta makundi yaliyomaliza.',
      });
    }
  });

  app.delete('/api/spin/groups/:id', requireAuth, (req: AuthedRequest, res) => {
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

    // Check unpaid completed protection: only Owner/Manager/Business Manager can delete unpaid completed groups
    const adminSnapshot = getAdminSpinState();
    const target = adminSnapshot.allGroups.find((g) => g.id === groupId);
    if (
      target &&
      target.status === 'COMPLETED' &&
      !target.payoutPaid &&
      actor.role !== 'OWNER' &&
      actor.role !== 'MANAGER' &&
      actor.role !== 'BUSINESS_MANAGER'
    ) {
      res.status(403).json({
        error:
          'Mshindi wa kundi hili bado hajawekwa alama ya kulipwa. Mlipie kwanza au mwambie Meneja/Mmiliki afute.',
      });
      return;
    }

    try {
      const result = deleteSpinGroup(groupId);
      appendMoneyAuditDirect({
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        branchId: actor.branchId || 'ALL',
        deviceId: req.authDeviceId || actor.deviceId,
        action: 'SPIN_PAYOUT_COMPLETED',
        summary: `Deleted spin group ${result.deletedGroupLabel} (status=${result.deletedStatus}, entries=${result.removedEntries})`,
        severity: 'WARNING',
      });
      broadcastLiveEvent({
        type: 'spin:updated',
        serverTime: new Date().toISOString(),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindwa kufuta kundi.',
      });
    }
  });

  app.post('/api/spin/groups/bulk-delete', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }
    const ids = Array.isArray((req.body as { ids?: unknown })?.ids)
      ? ((req.body as { ids: unknown[] }).ids.filter((x): x is string => typeof x === 'string'))
      : [];
    if (ids.length === 0) {
      res.status(400).json({ error: 'Chagua kundi angalau moja la kufuta.' });
      return;
    }
    const allowUnpaidCompleted =
      actor.role === 'OWNER' || actor.role === 'MANAGER' || actor.role === 'BUSINESS_MANAGER';
    const result = deleteSpinGroupsBulk(ids, allowUnpaidCompleted);
    if (result.deletedIds.length > 0) {
      appendMoneyAuditDirect({
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        branchId: actor.branchId || 'ALL',
        deviceId: req.authDeviceId || actor.deviceId,
        action: 'SPIN_PAYOUT_COMPLETED',
        summary: `Bulk deleted ${result.deletedIds.length} spin group(s): ${result.deletedLabels.slice(0, 5).join(', ')}`,
        severity: 'WARNING',
      });
      broadcastLiveEvent({
        type: 'spin:updated',
        serverTime: new Date().toISOString(),
      });
    }
    res.json({
      ok: true,
      deletedCount: result.deletedIds.length,
      deletedIds: result.deletedIds,
      skippedCount: result.skippedCount,
    });
  });

  // -------------------------------------------------------------------------
  // STAFF 20-ANIMAL SPIN MANAGEMENT
  // -------------------------------------------------------------------------

  app.post('/api/animal-spin/bets/:id/confirm', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }
    const betId = asStr(req.params.id).trim();
    try {
      const result = confirmAnimalSpinBet({
        betId,
        actorUserId: actor.id,
        actorName: actor.name,
      });

      appendMoneyAuditDirect({
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        branchId: actor.branchId || 'ALL',
        deviceId: req.authDeviceId || actor.deviceId,
        action: 'ANIMAL_BET_CONFIRMED',
        summary: `Confirmed Animal bet ${result.bet.betCode} (${result.bet.customerName}, ${result.bet.animalName}, ${formatTzs(result.bet.amountTzs)}) in ${result.round.roundLabel}`,
        severity: 'INFO',
      });

      broadcastLiveEvent({
        type: 'animal:updated',
        roundId: result.round.id,
        serverTime: new Date().toISOString(),
      });

      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindwa kuthibitisha bashiri ya mnyama.',
      });
    }
  });

  app.post('/api/animal-spin/bets/direct-add', requireAuth, (req: AuthedRequest, res) => {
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
    const animalIndex = Number(body.animalIndex);
    const rawAmount = Number(body.amountTzs);

    if (customerName.length < 2 || customerName.length > 50) {
      res.status(400).json({ error: 'Weka jina la mteja (herufi 2 hadi 50).' });
      return;
    }
    if (!hasValidPhoneDigits(customerPhone)) {
      res.status(400).json({ error: 'Weka namba sahihi ya simu ya mteja.' });
      return;
    }
    if (!Number.isInteger(animalIndex) || animalIndex < 0 || animalIndex >= SAFARI_ANIMALS.length) {
      res.status(400).json({ error: 'Chagua mnyama kati ya 0..19.' });
      return;
    }
    if (!ALLOWED_SPIN_TOKENS.includes(rawAmount as SpinTokenAmountTzs)) {
      res.status(400).json({
        error: 'Chagua kiasi: TZS 500, 1,000, 2,000, 5,000, 10,000 au 20,000.',
      });
      return;
    }

    try {
      const result = createAndAddDirectAnimalBet({
        customerName,
        customerPhone,
        animalIndex,
        amountTzs: rawAmount as SpinTokenAmountTzs,
        actorUserId: actor.id,
        actorName: actor.name,
      });

      appendMoneyAuditDirect({
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        branchId: actor.branchId || 'ALL',
        deviceId: req.authDeviceId || actor.deviceId,
        action: 'ANIMAL_BET_CONFIRMED',
        summary: `Walk-in Animal bet ${result.bet.betCode} (${customerName}, ${result.bet.animalName}, ${formatTzs(rawAmount)}) in ${result.round.roundLabel}`,
        severity: 'INFO',
      });

      broadcastLiveEvent({
        type: 'animal:updated',
        roundId: result.round.id,
        serverTime: new Date().toISOString(),
      });

      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindwa kuongeza bashiri ya mnyama.',
      });
    }
  });

  app.post('/api/animal-spin/bets/:id/reject', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }
    const betId = asStr(req.params.id).trim();
    try {
      const bet = rejectAnimalSpinBet({
        betId,
        actorUserId: actor.id,
        actorName: actor.name,
      });
      broadcastLiveEvent({
        type: 'animal:updated',
        serverTime: new Date().toISOString(),
      });
      res.json({ bet });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindwa kukataa bashiri.',
      });
    }
  });

  app.post('/api/animal-spin/rounds/:id/play', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }
    const roundId = asStr(req.params.id).trim();
    if (!roundId) {
      res.status(400).json({ error: 'Round ID inahitajika.' });
      return;
    }

    try {
      const round = startAnimalRoundSpin({ roundId });
      appendMoneyAuditDirect({
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        branchId: actor.branchId || 'ALL',
        deviceId: req.authDeviceId || actor.deviceId,
        action: 'ANIMAL_SPIN_STARTED',
        summary: `Started 40s Animal Spin ${round.roundLabel} (pool ${formatTzs(round.totalPoolTzs)}, ${round.commissionPercent}% fee ${formatTzs(round.commissionTzs)}, winning animal: ${round.winningAnimalName})`,
        severity: 'INFO',
      });

      broadcastLiveEvent({
        type: 'animal:started',
        round,
        serverTime: new Date().toISOString(),
      });

      scheduleAnimalCompletionBroadcast(round.spinDurationMs);
      res.json({ round });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindwa kuanza Spin ya Wanyama.',
      });
    }
  });

  app.post('/api/animal-spin/rounds/:id/mark-paid', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }
    const roundId = asStr(req.params.id).trim();
    const sendSms = Boolean((req.body as { sendSms?: unknown } | undefined)?.sendSms);

    try {
      const round = markAnimalRoundPayoutsPaid(roundId);
      const winners = round.bets.filter((b) => b.isWinner);
      if (sendSms) {
        for (const w of winners) {
          enqueueOutboxMessage({
            channel: 'SMS',
            recipient: w.customerPhone,
            subject: `Hongera Mshindi - ${round.roundLabel}`,
            body: `Hongera ${w.customerName}! Utabiri wako wa ${w.animalName} umeshinda kwenye ${round.roundLabel}. Zawadi yako: ${formatTzs(w.payoutTzs)}.`,
            relatedEntityType: 'ANIMAL_SPIN_ROUND',
            relatedEntityId: round.id,
            messageKind: 'GENERAL',
            branchId: actor.branchId ?? null,
            createdByUserId: actor.id,
            createdByName: actor.name,
          });
        }
      }

      appendMoneyAuditDirect({
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        branchId: actor.branchId || 'ALL',
        deviceId: req.authDeviceId || actor.deviceId,
        action: 'ANIMAL_PAYOUT_COMPLETED',
        summary: `Paid ${winners.length} winner(s) for ${round.roundLabel} (${round.winningAnimalName})`,
        severity: 'INFO',
      });

      broadcastLiveEvent({
        type: 'animal:updated',
        roundId: round.id,
        serverTime: new Date().toISOString(),
      });

      res.json({ round });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Imeshindwa kuthibitisha malipo ya wanyama.',
      });
    }
  });

  // Public Storefront Data (Stores/Branches, Categories, Products & Branch Inventory)
  app.get('/api/public/storefront/data', (_req, res) => {
    const bizState = getBusinessState();
    const bizById = new Map(bizState.businesses.map((biz) => [biz.id, biz]));

    const businesses = bizState.businesses.map((biz) => ({
      id: biz.id,
      name: biz.name,
      industry: biz.industry,
      allowNegativeStock: Boolean(biz.allowNegativeStock),
    }));

    const branches = bizState.branches.map((b) => ({
      id: b.id,
      name: b.name,
      code: b.code,
      region: b.region,
      address: b.address,
      businessId: b.businessId,
      businessName: bizById.get(b.businessId)?.name || '',
      type: 'business' as const,
    }));

    const categories = bizState.categories.map((c) => ({
      id: c.id,
      businessId: c.businessId,
      name: c.name,
    }));

    const inventory = bizState.inventory.map((inv) => ({
      businessId: inv.businessId,
      branchId: inv.branchId,
      productId: inv.productId,
      variantId: inv.variantId || null,
      quantityOnHand: inv.quantityOnHand,
    }));

    const products = bizState.products
      .filter((p) => !p.archived)
      .map((p) => {
        const publicBranchPrices = sanitizePublicBranchPrices(p.branchPrices);
        return {
          id: p.id,
          businessId: p.businessId,
          categoryId: p.categoryId,
          name: p.name,
          sku: p.sku,
          imageUrl: p.imageUrl || undefined,
          sellingPriceTzs: p.sellingPriceTzs,
          wholesalePriceTzs:
            Number.isFinite(Number(p.wholesalePriceTzs)) && Number(p.wholesalePriceTzs) > 0
              ? Number(p.wholesalePriceTzs)
              : p.sellingPriceTzs,
          ...(p.minWholesaleQty && p.minWholesaleQty > 0
            ? { minWholesaleQty: Math.round(p.minWholesaleQty) }
            : {}),
          ...(publicBranchPrices ? { branchPrices: publicBranchPrices } : {}),
          unitOfMeasure: p.unitOfMeasure || 'pcs',
          minStockLevel: p.minStockLevel ?? 0,
          taxable: Boolean(p.taxable),
          taxRatePct: Number(p.taxRatePct || 0),
          trackStock: Boolean(p.trackStock),
          variants: Array.isArray(p.variants)
            ? p.variants.map((v) => ({
                id: v.id,
                name: v.name,
                sku: v.sku,
                barcode: v.barcode,
                priceTzs: v.priceTzs,
                wholesalePriceTzs:
                  Number.isFinite(Number(v.wholesalePriceTzs)) && Number(v.wholesalePriceTzs) > 0
                    ? Number(v.wholesalePriceTzs)
                    : v.priceTzs,
              }))
            : [],
          modifiers: Array.isArray(p.modifiers) ? p.modifiers : [],
        };
      });

    res.json({ businesses, branches, categories, products, inventory });
  });

  // Public Place Customer Order
  app.post('/api/public/storefront/orders', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const customerName = asStr(body.customerName).trim();
    const customerPhone = asStr(body.customerPhone).trim();
    const fulfillmentType = asStr(body.fulfillmentType).trim().toUpperCase() === 'DELIVERY' ? 'DELIVERY' : 'PICKUP';
    const paymentMethod =
      asStr(body.paymentMethod).trim().toUpperCase() === 'PAY_AT_STORE'
        ? 'PAY_AT_STORE'
        : 'ONLINE';
    const deliveryAddress = asStr(body.deliveryAddress).trim();
    const deliveryDistanceKm = Number(body.deliveryDistanceKm || 0);
    const branchId = asStr(body.branchId).trim() || undefined;
    const businessId = asStr(body.businessId).trim() || undefined;
    const rawItems = Array.isArray(body.items) ? body.items : [];

    if (!customerName || !customerPhone) {
      res.status(400).json({ error: 'Tafadhali jaza jina lako na namba ya simu.' });
      return;
    }
    if (rawItems.length === 0) {
      res.status(400).json({ error: 'Kikapu chako hakina bidhaa.' });
      return;
    }

    const items: CustomerOrderItem[] = rawItems.map((it: any) => {
      const parsedQty = Number(it.quantity || 1);
      const quantity = Math.max(0.01, Number((Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 1).toFixed(4)));
      const unitPriceTzs = Math.max(0, Number(it.unitPriceTzs || it.price || 0));
      const variantId = asStr(it.variantId).trim() || undefined;
      const modifierIds = Array.isArray(it.modifierIds)
        ? it.modifierIds.map((m: unknown) => asStr(m).trim()).filter(Boolean)
        : undefined;
      const itemBranchId = asStr(it.branchId).trim() || branchId;
      const itemBranchName = asStr(it.branchName).trim() || undefined;
      const itemBusinessId = asStr(it.businessId).trim() || businessId;
      const itemBusinessName = asStr(it.businessName).trim() || undefined;
      const itemPriceTier: PriceTier =
        asStr(it.priceTier || body.priceTier).trim().toUpperCase() === 'WHOLESALE'
          ? 'WHOLESALE'
          : 'RETAIL';
      return {
        productId: asStr(it.productId),
        ...(variantId ? { variantId } : {}),
        ...(modifierIds && modifierIds.length > 0 ? { modifierIds } : {}),
        ...(itemBranchId ? { branchId: itemBranchId } : {}),
        ...(itemBranchName ? { branchName: itemBranchName } : {}),
        ...(itemBusinessId ? { businessId: itemBusinessId } : {}),
        ...(itemBusinessName ? { businessName: itemBusinessName } : {}),
        productName: asStr(it.productName || it.name),
        quantity,
        unitPriceTzs,
        totalPriceTzs: Math.round(quantity * unitPriceTzs),
        priceTier: itemPriceTier,
      };
    });

    try {
      const order = createCustomerOrder({
        businessId,
        branchId,
        customerName,
        customerPhone,
        fulfillmentType,
        paymentMethod,
        deliveryAddress,
        deliveryDistanceKm,
        items,
      });

      broadcastLiveEvent({
        type: 'order:created',
        orderId: order.id,
        trackingCode: order.trackingCode,
        customerName: order.customerName,
        totalAmountTzs: order.totalAmountTzs,
        branchId: order.branchId || '',
        branchIds: order.branchIds || (order.branchId ? [order.branchId] : []),
        businessIds: order.businessIds || (order.businessId ? [order.businessId] : []),
        isMultiStore: Boolean(order.isMultiStore),
        serverTime: new Date().toISOString(),
      });

      res.json({ order });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Imeshindwa kuweka oda.' });
    }
  });

  // Public Order Status Tracker by Tracking Code (also purges expired >72h unpaid ACCEPTED orders)
  app.get('/api/public/storefront/orders/track', (req, res) => {
    const code = asStr(req.query.code).trim();
    if (!code) {
      res.status(400).json({ error: 'Weka code yako ya kufuatilia oda (mf. AV-834921).' });
      return;
    }
    const order = trackCustomerOrderByCode(code);
    if (!order) {
      res.status(404).json({
        error:
          'Oda yenye code hii haijapatikana. Huenda code si sahihi au oda ilishapita masaa 72 ikafutwa kiotomatiki.',
      });
      return;
    }
    res.json({ order });
  });

  // Authenticated Business Customer Orders (Strictly scoped to actor's assigned store(s))
  app.get('/api/business/customer-orders', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const allowedBranchIds = resolveActorOrderBranchIds(actor);
    const rawOrders = listCustomerOrders(allowedBranchIds);
    const orders = rawOrders.map((o) => projectCustomerOrderForActor(o, allowedBranchIds));
    res.json({ orders });
  });

  app.get('/api/business/customer-orders/payment-events', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (!isManagerOrOwner(actor) && actor.role !== 'CASHIER' && actor.role !== 'AUDITOR') {
      res.status(403).json({ error: 'Huna ruhusa ya kuona kumbukumbu za malipo.' });
      return;
    }
    const allowedBranchIds = resolveActorOrderBranchIds(actor);
    const allEvents = listOrderPaymentEvents(50);
    if (allowedBranchIds === null) {
      res.json({ events: allEvents });
      return;
    }
    const accessibleOrderIds = new Set(listCustomerOrders(allowedBranchIds).map((o) => o.id));
    const filteredEvents = allEvents.filter(
      (ev) => ev.matchedOrderId && accessibleOrderIds.has(ev.matchedOrderId)
    );
    res.json({ events: filteredEvents });
  });

  app.post('/api/business/customer-orders/match-sms', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (!isManagerOrOwner(actor) && actor.role !== 'CASHIER') {
      res.status(403).json({ error: 'Huna ruhusa ya kuchakata SMS za malipo.' });
      return;
    }
    const allowedBranchIds = resolveActorOrderBranchIds(actor);
    if (Array.isArray(allowedBranchIds) && allowedBranchIds.length === 0) {
      res.status(403).json({ error: 'Hujapangiwa duka lolote.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawText = asStr(body.rawText).trim();
    const receivedLineHint = asStr(body.receivedLine).trim();
    if (!rawText) {
      res.status(400).json({ error: 'Tafadhali bandika ujumbe wa SMS ya malipo.' });
      return;
    }

    const parsed = parseMobileMoneySms(rawText);
    if (parsed.amountTzs <= 0 && !parsed.isDebit) {
      res.status(400).json({ error: 'Imeshindwa kusoma kiasi (TZS/Tsh) kwenye SMS hii.' });
      return;
    }

    try {
      const result = matchIncomingPaymentToCustomerOrder({
        source: 'MANUAL',
        provider: parsed.provider,
        txRef: parsed.txRef,
        senderPhone: parsed.senderPhone,
        senderName: parsed.senderName,
        receivedLine: receivedLineHint || parsed.receivedLine,
        amountTzs: parsed.amountTzs,
        rawText,
        isDebit: parsed.isDebit,
        explicitOrderCode: parsed.explicitOrderCode,
      });

      if (result.matchedOrder) {
        broadcastLiveEvent({
          type: 'order:updated',
          orderId: result.matchedOrder.id,
          branchIds: result.matchedOrder.branchIds || [],
          paymentStatus: 'PAID',
          serverTime: new Date().toISOString(),
        });
      }

      const safeMatchedOrder =
        result.matchedOrder && canActorAccessOrder(result.matchedOrder, allowedBranchIds)
          ? projectCustomerOrderForActor(result.matchedOrder, allowedBranchIds)
          : undefined;

      res.json({
        event: result.event,
        duplicate: result.duplicate,
        reason: result.reason,
        matchedOrder: safeMatchedOrder,
        parsed,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Imeshindwa kuchakata SMS.' });
    }
  });

  app.post('/api/business/customer-orders/:id/link-payment', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (!isManagerOrOwner(actor) && actor.role !== 'CASHIER') {
      res.status(403).json({ error: 'Huna ruhusa ya kuunganisha malipo.' });
      return;
    }
    const orderId = req.params.id;
    const allowedBranchIds = resolveActorOrderBranchIds(actor);
    const existingOrder = getCustomerOrderById(orderId);
    if (!existingOrder) {
      res.status(404).json({ error: 'Oda haijapatikana.' });
      return;
    }
    if (!canActorAccessOrder(existingOrder, allowedBranchIds)) {
      res.status(403).json({ error: 'Huna ruhusa ya kugusa oda ya duka jingine.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const eventId = asStr(body.eventId).trim();
    if (!eventId) {
      res.status(400).json({ error: 'eventId inahitajika.' });
      return;
    }
    try {
      const result = linkPaymentEventToOrder(eventId, orderId);
      broadcastLiveEvent({
        type: 'order:updated',
        orderId,
        branchIds: result.order.branchIds || [],
        paymentStatus: 'PAID',
        serverTime: new Date().toISOString(),
      });
      res.json({
        event: result.event,
        order: projectCustomerOrderForActor(result.order, allowedBranchIds),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Imeshindwa kuunganisha malipo.' });
    }
  });

  // Attendant collects full customer order payment (single or multi-store), enabling partner claims
  app.post('/api/business/customer-orders/:id/collect-payment', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (!isManagerOrOwner(actor) && actor.role !== 'CASHIER') {
      res.status(403).json({ error: 'Huna ruhusa ya kupokea malipo ya oda.' });
      return;
    }
    const orderId = req.params.id;
    const allowedBranchIds = resolveActorOrderBranchIds(actor);
    const existingOrder = getCustomerOrderById(orderId);
    if (!existingOrder) {
      res.status(404).json({ error: 'Oda haijapatikana.' });
      return;
    }
    if (!canActorAccessOrder(existingOrder, allowedBranchIds)) {
      res.status(403).json({ error: 'Huna ruhusa ya kupokea malipo kwa oda ya duka jingine.' });
      return;
    }

    const orderBranches = getOrderParticipatingBranchIds(existingOrder);
    const eligibleBranches =
      allowedBranchIds === null
        ? orderBranches
        : orderBranches.filter((bid) => allowedBranchIds.includes(bid));
    if (eligibleBranches.length === 0) {
      res.status(403).json({ error: 'Duka lako halihusiki kwenye oda hii.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const requestedBranchId = asStr(body.collectorBranchId).trim();
    const collectorBranchId = requestedBranchId || eligibleBranches[0];
    if (!eligibleBranches.includes(collectorBranchId)) {
      res.status(403).json({ error: 'Huna ruhusa ya kupokea malipo kwa niaba ya duka hilo.' });
      return;
    }

    const receivedAmountTzs = Math.round(Number(body.receivedAmountTzs || 0));
    const methodRaw = asStr(body.paymentMethod).trim().toUpperCase();
    const paymentMethod: 'CASH' | 'MOBILE_MONEY' | 'BANK' =
      methodRaw === 'BANK' ? 'BANK' : methodRaw === 'MOBILE_MONEY' ? 'MOBILE_MONEY' : 'CASH';
    const reference = asStr(body.reference).trim().slice(0, 64);
    const notes = asStr(body.notes).trim().slice(0, 240);

    try {
      const updated = collectFullCustomerOrderPayment({
        orderId,
        collectorBranchId,
        receivedAmountTzs,
        paymentMethod,
        reference,
        notes,
        actor: {
          id: actor.id,
          name: actor.name,
          role: actor.role,
          deviceId: req.authDeviceId || actor.deviceId,
        },
      });
      broadcastLiveEvent({
        type: 'order:updated',
        orderId: updated.id,
        branchIds: updated.branchIds || [],
        paymentStatus: 'PAID',
        serverTime: new Date().toISOString(),
      });
      res.json({ order: projectCustomerOrderForActor(updated, allowedBranchIds) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Imeshindwa kurekodi malipo.' });
    }
  });

  // Partner store submits an online claim to the collecting store for its share
  app.post('/api/business/customer-orders/:id/claim-payment', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (!isManagerOrOwner(actor) && actor.role !== 'CASHIER') {
      res.status(403).json({ error: 'Huna ruhusa ya ku-claim malipo.' });
      return;
    }
    const orderId = req.params.id;
    const allowedBranchIds = resolveActorOrderBranchIds(actor);
    const existingOrder = getCustomerOrderById(orderId);
    if (!existingOrder) {
      res.status(404).json({ error: 'Oda haijapatikana.' });
      return;
    }
    if (!canActorAccessOrder(existingOrder, allowedBranchIds)) {
      res.status(403).json({ error: 'Huna ruhusa ya ku-claim oda ya duka jingine.' });
      return;
    }

    const orderBranches = getOrderParticipatingBranchIds(existingOrder);
    const eligibleBranches = (
      allowedBranchIds === null
        ? orderBranches
        : orderBranches.filter((bid) => allowedBranchIds.includes(bid))
    ).filter((bid) => bid !== existingOrder.collectedByBranchId);

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const requestedBranchId = asStr(body.branchId).trim();
    const targetBranchId = requestedBranchId || eligibleBranches[0];
    if (!targetBranchId || !eligibleBranches.includes(targetBranchId)) {
      res.status(403).json({ error: 'Duka lako halina mgao wa ku-claim kwenye oda hii.' });
      return;
    }

    const payoutChannel = asStr(body.payoutChannel).trim().slice(0, 48);
    const payoutAccount = asStr(body.payoutAccount).trim().slice(0, 64);
    const notes = asStr(body.notes).trim().slice(0, 240);
    if (!payoutChannel || !payoutAccount) {
      res.status(400).json({ error: 'Weka njia ya malipo (mf. M-Pesa/Bank) na namba ya akaunti ya kupokelea.' });
      return;
    }

    try {
      const updated = claimCustomerOrderPayment({
        orderId,
        targetBranchId,
        payoutChannel,
        payoutAccount,
        notes,
        actor: {
          id: actor.id,
          name: actor.name,
          role: actor.role,
          deviceId: req.authDeviceId || actor.deviceId,
        },
      });
      broadcastLiveEvent({
        type: 'order:updated',
        orderId: updated.id,
        branchIds: updated.branchIds || [],
        serverTime: new Date().toISOString(),
      });
      res.json({ order: projectCustomerOrderForActor(updated, allowedBranchIds) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Imeshindwa kutuma Claim.' });
    }
  });

  // Collector store / Owner pays & settles a partner store's claim into that store's POS ledger
  app.post('/api/business/customer-orders/:id/settle-claim', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (!isManagerOrOwner(actor) && actor.role !== 'CASHIER') {
      res.status(403).json({ error: 'Huna ruhusa ya kuthibitisha malipo ya Claim.' });
      return;
    }
    const orderId = req.params.id;
    const allowedBranchIds = resolveActorOrderBranchIds(actor);
    const existingOrder = getCustomerOrderById(orderId);
    if (!existingOrder) {
      res.status(404).json({ error: 'Oda haijapatikana.' });
      return;
    }

    const canSettle =
      allowedBranchIds === null ||
      Boolean(
        existingOrder.collectedByBranchId &&
          allowedBranchIds.includes(existingOrder.collectedByBranchId)
      );
    if (!canSettle) {
      res.status(403).json({
        error: 'Mhudumu aliyepokea malipo au Msimamizi Mkuu pekee ndiye anayeweza kulipa Claim hii.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const targetBranchId = asStr(body.targetBranchId).trim();
    const channelRaw = asStr(body.settlementChannel).trim().toUpperCase();
    const settlementChannel: 'MOBILE_MONEY' | 'BANK' =
      channelRaw === 'BANK' ? 'BANK' : 'MOBILE_MONEY';
    const txRef = asStr(body.txRef).trim().slice(0, 64);
    const notes = asStr(body.notes).trim().slice(0, 240);

    if (!targetBranchId) {
      res.status(400).json({ error: 'targetBranchId ya duka linalodai inahitajika.' });
      return;
    }

    try {
      const updated = settleClaimedOrderPayment({
        orderId,
        targetBranchId,
        settlementChannel,
        txRef,
        notes,
        actor: {
          id: actor.id,
          name: actor.name,
          role: actor.role,
          deviceId: req.authDeviceId || actor.deviceId,
        },
      });
      broadcastLiveEvent({
        type: 'order:updated',
        orderId: updated.id,
        branchIds: updated.branchIds || [],
        serverTime: new Date().toISOString(),
      });
      res.json({ order: projectCustomerOrderForActor(updated, allowedBranchIds) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Imeshindwa kulipa Claim.' });
    }
  });

  app.post('/api/business/customer-orders/:id/status', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (!isManagerOrOwner(actor) && actor.role !== 'CASHIER') {
      res.status(403).json({ error: 'Huna ruhusa ya kusimamia oda za wateja.' });
      return;
    }
    const orderId = req.params.id;
    const allowedBranchIds = resolveActorOrderBranchIds(actor);
    const existingOrder = getCustomerOrderById(orderId);
    if (!existingOrder) {
      res.status(404).json({ error: 'Oda haijapatikana.' });
      return;
    }
    if (!canActorAccessOrder(existingOrder, allowedBranchIds)) {
      res.status(403).json({ error: 'Huna ruhusa ya kubadilisha hali ya oda ya duka jingine.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const status = asStr(body.status).trim().toUpperCase() as CustomerOrder['status'];

    if (!['PENDING', 'ACCEPTED', 'PROCESSING', 'PROCESSED', 'CANCELLED'].includes(status)) {
      res.status(400).json({ error: 'Hali (status) ya oda sio sahihi.' });
      return;
    }

    try {
      const updated = updateCustomerOrderStatus(
        orderId,
        status,
        {
          id: actor.id,
          name: actor.name,
          role: actor.role,
          deviceId: actor.deviceId,
        },
        allowedBranchIds
      );
      if (!updated) {
        res.status(404).json({ error: 'Oda haijapatikana.' });
        return;
      }

      broadcastLiveEvent({
        type: 'order:updated',
        orderId,
        branchIds: updated.branchIds || [],
        status: updated.status,
        serverTime: new Date().toISOString(),
      });

      res.json({ order: projectCustomerOrderForActor(updated, allowedBranchIds) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Imeshindwa kusasisha hali ya oda.' });
    }
  });

  app.delete('/api/business/customer-orders/:id', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (!isManagerOrOwner(actor) && actor.role !== 'CASHIER') {
      res.status(403).json({ error: 'Huna ruhusa ya kufuta oda.' });
      return;
    }
    const orderId = req.params.id;
    const allowedBranchIds = resolveActorOrderBranchIds(actor);
    const existingOrder = getCustomerOrderById(orderId);
    if (!existingOrder) {
      res.status(404).json({ error: 'Oda haijapatikana.' });
      return;
    }
    if (!canActorAccessOrder(existingOrder, allowedBranchIds)) {
      res.status(403).json({ error: 'Huna ruhusa ya kufuta oda ya duka jingine.' });
      return;
    }
    if (existingOrder.isMultiStore && allowedBranchIds !== null) {
      res.status(403).json({ error: 'Oda ya maduka tofauti inaweza kufutwa na Msimamizi Mkuu au Mmiliki pekee.' });
      return;
    }
    try {
      const success = deleteCustomerOrder(orderId, actor.role);
      if (!success) {
        res.status(404).json({ error: 'Oda haijapatikana.' });
        return;
      }
      broadcastLiveEvent({
        type: 'order:deleted',
        orderId,
        branchIds: existingOrder.branchIds || [],
        serverTime: new Date().toISOString(),
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Imeshindwa kufuta oda.' });
    }
  });

  app.post('/api/business/customer-orders/bulk-delete', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (!isManagerOrOwner(actor) && actor.role !== 'CASHIER') {
      res.status(403).json({ error: 'Huna ruhusa ya kufuta oda.' });
      return;
    }
    const allowedBranchIds = resolveActorOrderBranchIds(actor);
    const rawIds = Array.isArray((req.body as { ids?: unknown })?.ids)
      ? ((req.body as { ids: unknown[] }).ids.filter((x): x is string => typeof x === 'string'))
      : [];
    if (rawIds.length === 0) {
      res.status(400).json({ error: 'Chagua oda angalau moja ya kufuta.' });
      return;
    }
    const ids =
      allowedBranchIds === null
        ? rawIds
        : rawIds.filter((id) => {
            const ord = getCustomerOrderById(id);
            return Boolean(ord && !ord.isMultiStore && canActorAccessOrder(ord, allowedBranchIds));
          });
    if (ids.length === 0) {
      res.status(403).json({ error: 'Huna ruhusa ya kufuta oda zilizochaguliwa (au zinahusisha maduka mengine).' });
      return;
    }
    try {
      const result = deleteCustomerOrdersBulk(ids, actor.role);
      if (result.deletedIds.length > 0) {
        appendMoneyAuditDirect({
          userId: actor.id,
          userName: actor.name,
          userRole: actor.role,
          branchId: actor.branchId || 'ALL',
          deviceId: req.authDeviceId || actor.deviceId,
          action: 'BRANCH_UPDATED',
          summary: `Bulk deleted ${result.deletedIds.length} customer order(s)`,
          severity: 'WARNING',
        });
        broadcastLiveEvent({
          type: 'order:deleted',
          orderId: result.deletedIds[0],
          serverTime: new Date().toISOString(),
        });
      }
      res.json({
        ok: true,
        deletedCount: result.deletedIds.length,
        deletedIds: result.deletedIds,
        skippedProcessedCount: result.skippedProcessedCount,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Imeshindwa kufuta oda.' });
    }
  });

  // -------------------------------------------------------------------------
  // Wakala 6-Channel SIM Routing & Auto-Capture Management Endpoints
  // -------------------------------------------------------------------------

  app.get('/api/wakala/bridge-status', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'BUSINESS_MANAGER') {
      res.status(403).json({ error: 'Huna ruhusa ya kufikia mfumo wa Wakala.' });
      return;
    }
    const isGlobal = actor.role === 'OWNER' || actor.role === 'AUDITOR';
    const branchFilter = isGlobal ? asStr(req.query.branchId).trim() || null : actor.branchId;
    const statusFilter = asStr(req.query.status).trim() || null;

    const allRoutes = listWakalaSimRoutes();
    const scopedRoutes = branchFilter
      ? allRoutes.filter((r) => r.branchId === branchFilter)
      : allRoutes;

    const inbox = listWakalaSmsInbox({
      branchId: branchFilter,
      status: statusFilter,
      limit: 80,
    });
    const allInboxForCounts = listWakalaSmsInbox({ branchId: branchFilter, limit: 200 });
    const pendingCount = allInboxForCounts.filter((i) => i.status === 'PENDING_REVIEW').length;

    const moneyState = getMoneyState();
    const branches = isGlobal
      ? moneyState.branches
      : moneyState.branches.filter((b) => b.id === actor.branchId);

    const channelReadiness = ALL_PROVIDER_IDS.map((pid) => {
      const routesForProv = allRoutes.filter((r) => r.defaultProvider === pid);
      const eventsForProv = allInboxForCounts.filter((i) => i.provider === pid);
      const lastRouteSeen = routesForProv
        .map((r) => r.lastSeenAt)
        .filter((d): d is string => Boolean(d))
        .sort()
        .pop();
      const lastInboxSeen = eventsForProv[0]?.createdAt || null;
      const lastSeenAt =
        lastRouteSeen && lastInboxSeen
          ? lastRouteSeen > lastInboxSeen
            ? lastRouteSeen
            : lastInboxSeen
          : lastRouteSeen || lastInboxSeen || null;

      return {
        providerId: pid,
        name: PROVIDER_NAMES[pid],
        configuredSimsCount: routesForProv.length,
        activeSimsCount: routesForProv.filter((r) => r.active).length,
        lastSeenAt,
        totalCaptured: eventsForProv.length,
        pendingCount: eventsForProv.filter((i) => i.status === 'PENDING_REVIEW').length,
      };
    });

    res.json({
      simRoutes: scopedRoutes,
      inbox,
      pendingCount,
      branches: branches.map((b) => ({ id: b.id, name: b.name, code: b.code })),
      channelReadiness,
    });
  });

  app.post('/api/wakala/sim-routes', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER' && actor.role !== 'MANAGER') {
      res.status(403).json({ error: 'Owner au Manager pekee ndiye anayeweza kusajili laini za Wakala.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const requestedBranchId = asStr(body.branchId).trim();
    const branchId =
      actor.role === 'OWNER'
        ? requestedBranchId || getMoneyState().branches[0]?.id || 'br-kariakoo'
        : actor.branchId || requestedBranchId;
    const defaultProvider = asStr(body.defaultProvider).trim().toUpperCase() as ProviderId;

    if (!ALL_PROVIDER_IDS.includes(defaultProvider)) {
      res.status(400).json({ error: 'Chagua mtandao au benki sahihi (M-Pesa, HaloPesa, Tigo/Mixx, Airtel, NMB, CRDB).' });
      return;
    }

    try {
      const route = upsertWakalaSimRoute({
        id: asStr(body.id).trim() || undefined,
        simPhone: asStr(body.simPhone),
        label: asStr(body.label),
        branchId,
        defaultProvider,
        autoPost: Boolean(body.autoPost),
        active: body.active === undefined ? true : Boolean(body.active),
      });
      appendMoneyAuditDirect({
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        branchId: route.branchId,
        deviceId: actor.deviceId,
        action: 'WAKALA_SIM_ROUTE_UPDATED',
        summary: `Saved Wakala SIM route ${route.simPhone} -> ${PROVIDER_NAMES[route.defaultProvider]} (AutoPost: ${route.autoPost ? 'ON' : 'OFF'})`,
        severity: 'INFO',
      });
      res.json({ route });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Imeshindwa kuhifadhi laini ya Wakala.' });
    }
  });

  app.delete('/api/wakala/sim-routes/:id', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER' && actor.role !== 'MANAGER') {
      res.status(403).json({ error: 'Owner au Manager pekee ndiye anayeweza kufuta laini.' });
      return;
    }
    const deleted = deleteWakalaSimRoute(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Laini haikupatikana.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/wakala/sim-routes/bulk-delete', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER' && actor.role !== 'MANAGER') {
      res.status(403).json({ error: 'Owner au Manager pekee ndiye anayeweza kufuta laini.' });
      return;
    }
    const ids = Array.isArray((req.body as { ids?: unknown })?.ids)
      ? ((req.body as { ids: unknown[] }).ids.filter((x): x is string => typeof x === 'string'))
      : [];
    if (ids.length === 0) {
      res.status(400).json({ error: 'Chagua laini angalau moja ya kufuta.' });
      return;
    }
    const deletedCount = deleteWakalaSimRoutesBulk(ids);
    res.json({ ok: true, deletedCount });
  });

  app.post('/api/wakala/sms-inbox/:id/post', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR' || actor.role === 'BUSINESS_MANAGER') {
      res.status(403).json({ error: 'Huna ruhusa ya kurikodi miamala ya Wakala.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    try {
      const result = approveAndPostWakalaSms(req.params.id, actor, {
        branchId: asStr(body.branchId).trim() || undefined,
        provider: ALL_PROVIDER_IDS.includes(asStr(body.provider).toUpperCase() as ProviderId)
          ? (asStr(body.provider).toUpperCase() as ProviderId)
          : undefined,
        type: asStr(body.type).trim() ? (asStr(body.type).trim().toUpperCase() as TransactionType) : undefined,
        amountTzs: body.amountTzs !== undefined ? Number(body.amountTzs) : undefined,
        estimatedCommissionTzs:
          body.estimatedCommissionTzs !== undefined ? Number(body.estimatedCommissionTzs) : undefined,
        reference: typeof body.reference === 'string' ? body.reference : undefined,
        customerIdentifier: typeof body.customerIdentifier === 'string' ? body.customerIdentifier : undefined,
        notes: typeof body.notes === 'string' ? body.notes : undefined,
      });

      broadcastLiveEvent({
        type: 'wakala:sms_received',
        itemId: result.item.id,
        branchId: result.item.branchId,
        autoPosted: true,
        serverTime: new Date().toISOString(),
      });
      broadcastLiveEvent({
        type: 'money:updated',
        branchId: result.tx.branchId,
        serverTime: new Date().toISOString(),
      });

      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Imeshindwa kurikodi SMS.' });
    }
  });

  app.post('/api/wakala/sms-inbox/:id/dismiss', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role === 'AUDITOR' || actor.role === 'BUSINESS_MANAGER') {
      res.status(403).json({ error: 'Huna ruhusa ya kubadilisha hali ya SMS.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const item = dismissWakalaSms(req.params.id, asStr(body.reason).trim() || undefined);
    if (!item) {
      res.status(404).json({ error: 'SMS haikupatikana.' });
      return;
    }
    broadcastLiveEvent({
      type: 'wakala:sms_received',
      itemId: item.id,
      branchId: item.branchId,
      serverTime: new Date().toISOString(),
    });
    res.json({ item });
  });

  app.post('/api/wakala/test-parse', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER' && actor.role !== 'MANAGER') {
      res.status(403).json({ error: 'Owner au Manager pekee ndiye anayeweza kufanya majaribio.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const rawText = asStr(body.rawText).trim();
    if (!rawText) {
      res.status(400).json({ error: 'Weka ujumbe wa SMS wa kujaribu.' });
      return;
    }
    try {
      const result = ingestWakalaSms({
        rawText,
        receivedLine: asStr(body.receivedLine).trim() || undefined,
        senderLabel: asStr(body.senderLabel).trim() || undefined,
        hintProvider: asStr(body.provider).trim() || undefined,
        branchId:
          actor.role === 'OWNER'
            ? asStr(body.branchId).trim() || undefined
            : actor.branchId || undefined,
        forceAutoPost: Boolean(body.autoPost === true),
      });
      if (result.item) {
        broadcastLiveEvent({
          type: 'wakala:sms_received',
          itemId: result.item.id,
          branchId: result.item.branchId,
          provider: result.item.provider,
          autoPosted: result.autoPosted,
          serverTime: new Date().toISOString(),
        });
        if (result.autoPosted) {
          broadcastLiveEvent({
            type: 'money:updated',
            branchId: result.item.branchId,
            serverTime: new Date().toISOString(),
          });
        }
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Jaribio limeshindikana.' });
    }
  });

  // Periodic 72-hour auto-expiry cleanup for unpaid ACCEPTED customer orders (every 30 minutes)
  const expiredOrdersCleanupInterval = setInterval(() => {
    try {
      const purged = purgeExpiredAcceptedCustomerOrders();
      if (purged.deletedCount > 0) {
        broadcastLiveEvent({
          type: 'order:expired_cleanup',
          deletedCount: purged.deletedCount,
          serverTime: new Date().toISOString(),
        });
      }
    } catch {
      // ignore cleanup error
    }
  }, 30 * 60 * 1000);
  if (typeof expiredOrdersCleanupInterval.unref === 'function') {
    expiredOrdersCleanupInterval.unref();
  }

  const stop = () => {
    clearInterval(pingInterval);
    clearInterval(expiredOrdersCleanupInterval);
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
