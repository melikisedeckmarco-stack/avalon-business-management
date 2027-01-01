import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import dotenv from 'dotenv';
import express from 'express';
import {
  appendMoneyAuditDirect,
  archiveOperationalLogsBefore,
  closeDb,
  consumeWebAuthnChallenge,
  countNonDemoOwners,
  deleteStoredUser,
  deleteUserWebAuthnCredential,
  exportStoredUsersWithMfa,
  findAuthSessionBySid,
  findStoredUserById,
  findWebAuthnCredentialById,
  getBackupHistoryById,
  getBranchAndBusinessNamesLight,
  getBusinessState,
  getDbIntegrityReport,
  getLaunchReadinessDbMetrics,
  getMessagingSettingsRow,
  getMoneyState,
  getOwnerAlertPhones,
  getStoredUsers,
  getSyncVersions,
  hasKnownStaffDeviceOrIp,
  isManagedCloudRunDeploy,
  isPathWithinRoot,
  listHotspotPlans,
  listSecurityIncidents,
  listUserAuthSessions,
  listUserWebAuthnCredentials,
  pingDatabase,
  freshStartWorkspace,
  isDemoWorkspacePurged,
  purgeDemoSeedData,
  resetAllDemoStates,
  resolveAllSecurityIncidents,
  resolveDbPath,
  resolveSecurityIncident,
  restoreCloudWorkspaceSnapshot,
  revokeAuthSessionBySid,
  runSafeDbMaintenance,
  saveBusinessState,
  saveMoneyState,
  saveWebAuthnChallenge,
  saveWebAuthnCredential,
  SEEDED_DEMO_USER_IDS,
  updateWebAuthnCredentialSignCount,
  upsertStoredUser,
  withDbTransaction,
  type StoredUserWithMfa,
} from './src/db/sqliteStore.ts';
import { resolveProductMediaDir } from './src/server/productMedia.ts';
import { verifyFirebaseIdToken } from './src/server/firebaseTokenVerifier.ts';
import {
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  checkLoginAllowed,
  clearAccountLockout,
  decodeAndVerifySessionToken,
  disableUserMfa,
  enableUserMfa,
  getUserMfaStatus,
  isDemoLoginAllowed,
  isHttpsRequest,
  isProductionRuntime,
  parseCookieHeader,
  parseDeviceLabelFromUserAgent,
  recordFailedLoginAttempt,
  resolveClientIp,
  resolveSanitizedDeviceContext,
  resolveTrustProxySetting,
  revokeAllUserSessions,
  revokeSessionToken,
  SESSION_COOKIE_NAME,
  setupUserMfa,
  signSessionToken,
  validateCsrfRequest,
  validateStartupSecurityConfig,
  verifyUserAccessCode,
  verifyUserMfaChallenge,
} from './src/server/authSecurity.ts';
import {
  resolveWebAuthnContext,
  verifyWebAuthnAssertion,
  verifyWebAuthnRegistration,
} from './src/server/webauthn.ts';
import {
  createDatabaseBackup,
  getBackupScheduleSummary,
  resolveBackupDir,
  startScheduledBackupRunner,
  stopScheduledBackupRunner,
  testRestoreIsolated,
  verifyDatabaseBackup,
} from './src/server/backupManager.ts';
import {
  parseAgentSmsTextWithAI,
  scanAgentSmsImage,
  SmsScannerError,
} from './src/server/smsScanner.ts';
import { registerBusinessRoutes } from './src/server/businessRoutes.ts';
import {
  isSmtpConfigured,
  registerHotspotAndMessagingRoutes,
  startHotspotAndMessagingWorkers,
  stopHotspotAndMessagingWorkers,
} from './src/server/hotspotAndMessagingRoutes.ts';
import { getWhatsAppBridgeStatus, isWhatsAppBridgeConnected } from './src/server/whatsappBridge.ts';
import type { LaunchReadinessCheck, LaunchReadinessReport } from './src/launchReadinessTypes.ts';
import { registerEmploymentContractsRoutes } from './src/server/employmentContractsRoutes.ts';
import { registerAvalonPayRoutes } from './src/server/avalonPayRoutes.ts';
import { registerPrintWatcherRoutes } from './src/server/printWatcherRoutes.ts';
import {
  disconnectSessionSockets,
  disconnectUserSockets,
  registerPresenceAndAlarmRoutes,
} from './src/server/presenceAndAlarms.ts';
import { registerCommunityAndSpinRoutes } from './src/server/communityAndSpinRoutes.ts';
import {
  startFacebookBusinessPromoWorker,
  stopFacebookBusinessPromoWorker,
} from './src/server/facebookAutoPoster.ts';
import {
  startServerSelfHealer,
  stopServerSelfHealer,
} from './src/server/selfHealer.ts';
import {
  createAuthenticatedIntrusionMonitor,
  createSecurityHardeningMiddleware,
  triggerSecurityAlert,
} from './src/server/securityGuard.ts';
import type { Business, Product } from './src/businessTypes.ts';
import type {
  AuditLogEntry,
  AvalonAppState,
  Branch,
  ProviderId,
  ReconciliationChannelLine,
  ReconciliationRecord,
  Transaction,
  TransactionType,
  UserAccount,
  UserRole,
} from './src/types.ts';
import { computeBranchBalances } from './src/utils/balanceEngine.ts';
import {
  ALL_PROVIDER_IDS,
  BANK_AGENCY_PROVIDERS,
  containsSensitiveSecretPattern,
  formatTzs,
  getCashImpact,
  getTransactionProviderDeltas,
  isProviderAllowedForType,
  MOBILE_MONEY_PROVIDERS,
  PROVIDER_NAMES,
  TRANSACTION_TYPE_LABELS,
} from './src/utils/formatters.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const rawPort = (process.env.PORT ?? '').trim();
const parsedPort = rawPort === '' ? 3000 : Number(rawPort);
const PORT = Number.isFinite(parsedPort) && parsedPort >= 0 ? parsedPort : 3000;

function asStr(val: unknown): string {
  return typeof val === 'string' ? val : '';
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeAvatarUrl(raw: unknown): string | undefined {
  const val = asStr(raw).trim();
  if (!val) return undefined;
  if (/^https:\/\/[^\s"'<>]+$/i.test(val) && val.length <= 512) return val;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(val) && val.length <= 400_000) {
    return val;
  }
  throw new Error('Photo must be an https:// image URL or PNG/JPEG/WebP data image under 300KB.');
}

function sanitizeOfficialIdType(
  raw: unknown
): 'NIDA' | 'VOTER_ID' | 'DRIVING_LICENSE' | 'PASSPORT' | 'ZANZIBAR_ID' | undefined {
  const val = asStr(raw).trim().toUpperCase();
  if (
    val === 'NIDA' ||
    val === 'VOTER_ID' ||
    val === 'DRIVING_LICENSE' ||
    val === 'PASSPORT' ||
    val === 'ZANZIBAR_ID'
  ) {
    return val;
  }
  return undefined;
}

const ALLOWED_BIZ_PERM_KEYS = [
  'canProcessPosSales',
  'canApplyDiscounts',
  'canProcessRefunds',
  'canManageProducts',
  'canAdjustStock',
  'canApproveTransfers',
  'canManagePurchases',
  'canManageCustomers',
  'canManageShifts',
  'canViewCostAndProfit',
  'canManageEmployees',
  'canExportReports',
] as const;

function sanitizePermissionOverrides(raw: unknown): Partial<NonNullable<UserAccount['permissions']>> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const out: Partial<NonNullable<UserAccount['permissions']>> = {};
  for (const key of ALLOWED_BIZ_PERM_KEYS) {
    if (typeof src[key] === 'boolean') {
      out[key] = src[key];
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

function appendMoneyAudit(
  state: AvalonAppState,
  entry: Omit<AuditLogEntry, 'id' | 'timestamp'>
): void {
  const next: AuditLogEntry = {
    ...entry,
    id: makeId('aud'),
    timestamp: new Date().toISOString(),
  };
  state.auditLogs = [next, ...state.auditLogs];
}

function normalizeRef(ref: string): string {
  return ref.trim().toUpperCase().replace(/\s+/g, '');
}

function makeIdempotencyKey(
  branchId: string,
  provider: string,
  reference: string
): string {
  return `idem-${branchId}-${provider}-${normalizeRef(reference)}`;
}

function hasDuplicateRef(
  state: AvalonAppState,
  reference: string,
  provider: string,
  branchId: string,
  explicitIdempotencyKey?: string
): boolean {
  const norm = normalizeRef(reference);
  const key = makeIdempotencyKey(branchId, provider, norm);
  return state.transactions.some(
    (tx) =>
      tx.idempotencyKey === key ||
      (explicitIdempotencyKey ? tx.idempotencyKey === explicitIdempotencyKey : false) ||
      (normalizeRef(tx.reference) === norm && tx.provider === provider)
  );
}

function isValidProviderId(val: unknown): val is ProviderId {
  return typeof val === 'string' && ALL_PROVIDER_IDS.includes(val as ProviderId);
}

const RECORDABLE_TX_TYPES: TransactionType[] = [
  'CASH_IN',
  'CASH_OUT',
  'LIPA_CASHOUT',
  'MONEY_TRANSFER',
  'BANK_DEPOSIT',
  'BANK_WITHDRAWAL',
  'FLOAT_TRANSFER',
];

function isRecordableTxType(val: unknown): val is TransactionType {
  return typeof val === 'string' && RECORDABLE_TX_TYPES.includes(val as TransactionType);
}

function hasSensitiveInput(values: Array<string | undefined>): boolean {
  return values.some((v) => (v ? containsSensitiveSecretPattern(v) : false));
}

function hasMoneyModuleAccess(user: UserAccount): boolean {
  if (user.role === 'OWNER') return true;
  if (user.moduleAccess === 'BUSINESS' || user.moduleAccess === 'HOTSPOT_WIFI') return false;
  if (user.role === 'BUSINESS_MANAGER') return false;
  return true;
}

function filterStateForUser(
  user: UserAccount,
  fullState: AvalonAppState
): AvalonAppState {
  if (!hasMoneyModuleAccess(user)) {
    return {
      branches: [],
      transactions: [],
      floatAdjustments: [],
      reconciliations: [],
      auditLogs: [],
      lastSimulatedSyncAt: null,
      dataSourceMode: fullState.dataSourceMode,
    };
  }
  if (user.role === 'OWNER' || user.role === 'AUDITOR') {
    return fullState;
  }
  if (user.role === 'MANAGER') {
    return {
      ...fullState,
      branches: fullState.branches.filter((b) => b.id === user.branchId),
      transactions: fullState.transactions.filter(
        (t) => t.branchId === user.branchId
      ),
      floatAdjustments: fullState.floatAdjustments.filter(
        (a) => a.branchId === user.branchId
      ),
      reconciliations: fullState.reconciliations.filter(
        (r) => r.branchId === user.branchId
      ),
      auditLogs: fullState.auditLogs.filter(
        (l) => l.branchId === user.branchId || l.branchId === 'ALL'
      ),
    };
  }
  // CASHIER: strictly assigned branch floats + only their own shift transactions
  return {
    ...fullState,
    branches: fullState.branches.filter((b) => b.id === user.branchId),
    transactions: fullState.transactions.filter(
      (t) => t.branchId === user.branchId && t.userId === user.id
    ),
    floatAdjustments: fullState.floatAdjustments.filter(
      (a) => a.branchId === user.branchId
    ),
    reconciliations: fullState.reconciliations.filter(
      (r) => r.branchId === user.branchId
    ),
    auditLogs: [],
  };
}

interface AuthedRequest extends express.Request {
  authUser?: UserAccount;
  authToken?: string;
  authSessionId?: string;
  authDeviceId?: string;
  authDeviceLabel?: string;
  authTransport?: 'bearer' | 'cookie';
}

function createRequireAuth(trustProxy: number | false) {
  return function requireAuth(
    req: AuthedRequest,
    res: express.Response,
    next: express.NextFunction
  ): void {
    const header = req.headers.authorization || '';
    const hasBearerHeader = header.startsWith('Bearer ');
    const bearerToken = hasBearerHeader ? header.slice(7).trim() : '';

    let token = '';
    let transport: 'bearer' | 'cookie' | null = null;
    if (hasBearerHeader) {
      if (!bearerToken) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      token = bearerToken;
      transport = 'bearer';
    } else {
      const cookies = parseCookieHeader(req.headers.cookie);
      const cookieToken = cookies[SESSION_COOKIE_NAME] || '';
      if (cookieToken) {
        token = cookieToken;
        transport = 'cookie';
      }
    }

    if (!token || !transport) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const method = req.method.toUpperCase();
    if (
      transport === 'cookie' &&
      (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE')
    ) {
      const csrf = validateCsrfRequest({
        method,
        originHeader: req.headers.origin,
        refererHeader: req.headers.referer,
        hostHeader: req.headers.host,
        forwardedHostHeader: req.headers['x-forwarded-host'],
        trustProxy,
        isHttps: isHttpsRequest(req),
        customClientHeader: req.headers['x-avalon-client'],
        requestedWithHeader: req.headers['x-requested-with'],
        requireOriginForBrowser: true,
        requireCustomHeader: true,
      });
      if (!csrf.valid) {
        res.status(403).json({
          error: csrf.reason || 'CSRF validation failed.',
        });
        return;
      }
    }

    const clientIp = resolveClientIp(req);
    const verified = decodeAndVerifySessionToken(token, { ipAddress: clientIp });
    if (!verified) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    req.authUser = verified.user;
    req.authToken = token;
    req.authSessionId = verified.payload.sid;
    req.authDeviceId = verified.payload.deviceId || verified.user.deviceId;
    req.authDeviceLabel =
      verified.session?.deviceLabel ||
      parseDeviceLabelFromUserAgent(req.headers['user-agent']);
    req.authTransport = transport;
    next();
  };
}

function logPermissionDenied(
  state: AvalonAppState,
  user: UserAccount,
  branchId: string,
  actionDesc: string
): void {
  appendMoneyAudit(state, {
    userId: user.id,
    userName: user.name,
    userRole: user.role,
    branchId: branchId || 'ALL',
    deviceId: user.deviceId,
    action: 'PERMISSION_DENIED',
    summary: `Backend blocked unauthorized action (${user.role}): ${actionDesc}`,
    severity: 'WARNING',
  });
}

async function startServer() {
  validateStartupSecurityConfig();
  resolveDbPath();
  resolveBackupDir();
  // Initialize SQLite schema & migrations immediately on server boot
  getMoneyState();
  startScheduledBackupRunner();

  const app = express();
  const trustProxy = resolveTrustProxySetting();
  const requireAuth = createRequireAuth(trustProxy);
  app.set('trust proxy', trustProxy);
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const acceptEnc = typeof req.headers['accept-encoding'] === 'string' ? req.headers['accept-encoding'] : '';
    if (!/\bgzip\b/i.test(acceptEnc)) {
      next();
      return;
    }
    const origJson = res.json.bind(res);
    res.json = ((body?: unknown) => {
      try {
        const jsonStr = JSON.stringify(body);
        if (!jsonStr || jsonStr.length < 1024 || res.headersSent || res.getHeader('Content-Encoding')) {
          return origJson(body);
        }
        const buf = Buffer.from(jsonStr, 'utf8');
        zlib.gzip(buf, (err, compressed) => {
          if (err || res.headersSent) {
            if (!res.headersSent) origJson(body);
            return;
          }
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Vary', 'Accept-Encoding');
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Content-Length', String(compressed.length));
          res.end(compressed);
        });
        return res;
      } catch {
        return origJson(body);
      }
    }) as express.Response['json'];
    next();
  });
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    if (isProductionRuntime() && isHttpsRequest(req)) {
      res.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains'
      );
    }
    if (
      isProductionRuntime() &&
      process.env.AVALON_FORCE_HTTPS === 'true' &&
      !isHttpsRequest(req) &&
      req.path !== '/api/health'
    ) {
      const targetHost =
        (trustProxy !== false &&
          typeof req.headers['x-forwarded-host'] === 'string' &&
          req.headers['x-forwarded-host'].split(',')[0].trim()) ||
        req.headers.host;
      if (targetHost && /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(targetHost)) {
        res.redirect(301, `https://${targetHost}${req.originalUrl}`);
        return;
      }
    }
    next();
  });
  app.use('/api/auth/cloud-restore', express.json({ limit: '15mb' }));
  app.use(express.json({ limit: '4mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.use(createSecurityHardeningMiddleware());
  app.use(createAuthenticatedIntrusionMonitor());
  app.use(
    '/product-media',
    express.static(resolveProductMediaDir(), {
      maxAge: '30d',
      immutable: true,
    })
  );
  app.use('/product-media', (_req, res) => {
    res.status(404).type('text/plain').send('Product media not found.');
  });

  app.get('/api/health', (_req, res) => {
    try {
      const dbOk = pingDatabase();
      if (!dbOk) {
        res.status(503).json({
          ok: false,
          status: 'unavailable',
          database: 'unavailable',
        });
        return;
      }
      res.status(200).json({
        ok: true,
        status: 'healthy',
        database: 'connected',
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({
        ok: false,
        status: 'unavailable',
        database: 'unavailable',
      });
    }
  });

  app.get('/api/auth/runtime-mode', (_req, res) => {
    const nonDemoOwners = countNonDemoOwners();
    const demoPurged = isDemoWorkspacePurged();
    res.json({
      productionMode: isProductionRuntime(),
      demoModeAllowed: isDemoLoginAllowed() && !demoPurged,
      demoPurged,
      hasProductionOwner: nonDemoOwners > 0,
      bootstrapRequired: nonDemoOwners === 0 && Boolean((process.env.AVALON_BOOTSTRAP_TOKEN || '').trim()),
      bootstrapConfigured: Boolean((process.env.AVALON_BOOTSTRAP_TOKEN || '').trim()),
    });
  });

  app.get('/robots.txt', (req, res) => {
    const baseUrl =
      (process.env.APP_URL || '').trim().replace(/\/+$/, '') ||
      `${isHttpsRequest(req) ? 'https' : 'http'}://${req.headers.host || 'localhost:3000'}`;
    res.type('text/plain').send(
      [
        'User-agent: *',
        'Allow: /',
        'Allow: /welcome',
        'Disallow: /api/',
        `Sitemap: ${baseUrl}/sitemap.xml`,
      ].join('\n')
    );
  });

  app.get('/sitemap.xml', (req, res) => {
    const baseUrl =
      (process.env.APP_URL || '').trim().replace(/\/+$/, '') ||
      `${isHttpsRequest(req) ? 'https' : 'http'}://${req.headers.host || 'localhost:3000'}`;
    const safeBaseUrl = escapeXml(baseUrl);
    const today = new Date().toISOString().slice(0, 10);
    res.type('application/xml').send(
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
        `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
        `  <url>\n    <loc>${safeBaseUrl}/welcome</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>1.0</priority>\n  </url>\n` +
        `  <url>\n    <loc>${safeBaseUrl}/</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.9</priority>\n  </url>\n` +
        `  <url>\n    <loc>${safeBaseUrl}/?view=company</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>\n` +
        `</urlset>`
    );
  });

  app.get('/api/public/company-profile', (_req, res) => {
    const demoAllowed = isDemoLoginAllowed() && !isDemoWorkspacePurged();
    const moneyState = getMoneyState();
    const bizState = getBusinessState();
    const allUsers = getStoredUsers();

    // Prefer non-demo active Owner; fall back to any active Owner
    const ownerUser =
      allUsers.find((u) => u.profile.role === 'OWNER' && u.profile.active !== false && !u.isDemoAccount) ||
      allUsers.find((u) => u.profile.role === 'OWNER' && u.profile.active !== false) ||
      null;

    const publicAgencyBranches = moneyState.branches
      .filter((b) => demoAllowed || !b.id.startsWith('br-'))
      .map((b) => ({
        name: b.name,
        region: b.region,
        address: b.address,
      }));

    const publicBusinesses = bizState.businesses
      .filter((biz) => demoAllowed || !biz.id.startsWith('biz-'))
      .map((biz) => ({
        name: biz.name,
        industry: biz.industry,
        description: biz.description,
        branches: bizState.branches
          .filter((br) => br.businessId === biz.id)
          .map((br) => ({
            name: br.name,
            region: br.region,
            address: br.address,
          })),
      }));

    const hotspotPlans = listHotspotPlans(true).map((p) => ({
      name: p.name,
      durationMinutes: p.durationMinutes,
      priceTzs: p.priceTzs,
      speedLimitMbps: p.speedLimitMbps,
    }));
    const msgSettings = getMessagingSettingsRow();

    res.json({
      companyName: 'AVALON INVESTMENT',
      tagline:
        'Huduma za Wakala wa Fedha (M-Pesa, Airtel Money, Yas/Tigo Pesa, HaloPesa, CRDB & NMB) na Biashara Tanzania',
      services: [
        'M-Pesa (Vodacom)',
        'Airtel Money',
        'Yas / Tigo Pesa',
        'HaloPesa',
        'CRDB Wakala',
        'NMB Wakala',
      ],
      agencyBranches: publicAgencyBranches,
      businesses: publicBusinesses,
      hotspotPlans,
      hotspotSupportPhone: msgSettings.businessPhone || ownerUser?.profile.phone || '0613601119',
      ownerContact: ownerUser
        ? {
            name: ownerUser.profile.name,
            title: ownerUser.profile.title || 'Managing Director & Owner',
            email: ownerUser.profile.email,
            phone: ownerUser.profile.phone || msgSettings.businessPhone || null,
          }
        : null,
    });
  });

  // Stage 3F-1C: First-time Production Owner Bootstrap
  app.post('/api/auth/bootstrap-owner', (req, res) => {
    const csrf = validateCsrfRequest({
      method: 'POST',
      originHeader: req.headers.origin,
      refererHeader: req.headers.referer,
      hostHeader: req.headers.host,
      forwardedHostHeader: req.headers['x-forwarded-host'],
      trustProxy,
      isHttps: isHttpsRequest(req),
      customClientHeader: req.headers['x-avalon-client'],
      requestedWithHeader: req.headers['x-requested-with'],
      requireOriginForBrowser: false,
      requireCustomHeader: true,
    });
    if (!csrf.valid) {
      res.status(403).json({ error: csrf.reason || 'CSRF validation failed.' });
      return;
    }

    const expectedToken = (process.env.AVALON_BOOTSTRAP_TOKEN || '').trim();
    if (!expectedToken) {
      res.status(403).json({
        error: 'Public Owner bootstrap is disabled because AVALON_BOOTSTRAP_TOKEN is not configured.',
      });
      return;
    }

    const clientIp = resolveClientIp(req);
    const devCtx = resolveSanitizedDeviceContext(
      req.headers as Record<string, unknown>,
      'DEV-OWNER-SETUP'
    );
    const rateDeviceId = devCtx.hasClientDeviceId ? devCtx.deviceId : undefined;
    const gate = checkLoginAllowed('__bootstrap_owner__', clientIp, rateDeviceId);
    if (!gate.allowed) {
      if (gate.retryAfterSeconds) {
        res.setHeader('Retry-After', String(gate.retryAfterSeconds));
      }
      res.status(gate.statusCode || 429).json({
        error: gate.error || 'Too many bootstrap attempts.',
        retryAfterSeconds: gate.retryAfterSeconds,
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      bootstrapToken?: unknown;
      name?: unknown;
      email?: unknown;
      username?: unknown;
      phone?: unknown;
      accessCode?: unknown;
      title?: unknown;
    };

    const suppliedToken = asStr(body.bootstrapToken).trim();
    const suppliedBuf = Buffer.from(suppliedToken);
    const expectedBuf = Buffer.from(expectedToken);
    if (
      suppliedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(suppliedBuf, expectedBuf)
    ) {
      recordFailedLoginAttempt('__bootstrap_owner__', clientIp, rateDeviceId);
      res.status(403).json({ error: 'Invalid bootstrap token.' });
      return;
    }

    if (countNonDemoOwners() > 0) {
      res.status(409).json({
        error: 'A production Owner account has already been provisioned. Bootstrap is locked.',
      });
      return;
    }

    const name = asStr(body.name).trim();
    const email = asStr(body.email).trim().toLowerCase();
    const username = asStr(body.username).trim().toLowerCase() || undefined;
    const phone = asStr(body.phone).trim() || undefined;
    const accessCode = asStr(body.accessCode);
    const title = asStr(body.title).trim() || 'Managing Director & Owner';

    if (name.length < 2) {
      res.status(400).json({ error: 'Owner full name is required (min 2 characters).' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'A valid Owner email address is required.' });
      return;
    }
    if (accessCode.trim().length < 8) {
      res.status(400).json({ error: 'Owner access code must be at least 8 characters.' });
      return;
    }

    const existingUsers = getStoredUsers();
    if (
      existingUsers.some(
        (u) =>
          u.profile.email.toLowerCase() === email ||
          (username && u.profile.username?.toLowerCase() === username)
      )
    ) {
      res.status(409).json({ error: 'An account with this email or username already exists.' });
      return;
    }

    clearAccountLockout('__bootstrap_owner__', clientIp, rateDeviceId);

    const ownerAccount: UserAccount = {
      id: makeId('usr-owner'),
      name,
      email,
      ...(username ? { username } : {}),
      ...(phone ? { phone } : {}),
      role: 'OWNER',
      branchId: null,
      branchName: 'All Branches',
      deviceId: devCtx.hasClientDeviceId ? devCtx.deviceId : 'DEV-OWNER-HQ',
      title,
      moduleAccess: 'BOTH',
      active: true,
    };

    const savedOwner = upsertStoredUser(ownerAccount, accessCode, {
      isDemoAccount: false,
      createdBy: 'BOOTSTRAP',
    });

    const { token, sid, deviceId, expiresAtMs } = signSessionToken(savedOwner, {
      deviceId: savedOwner.deviceId,
      deviceLabel: devCtx.deviceLabel,
      ipAddress: clientIp,
    });

    withDbTransaction(() => {
      const state = getMoneyState();
      appendMoneyAudit(state, {
        userId: savedOwner.id,
        userName: savedOwner.name,
        userRole: savedOwner.role,
        branchId: 'ALL',
        deviceId,
        action: 'LOGIN',
        summary: `Production Owner account bootstrapped (${savedOwner.email}) on ${devCtx.deviceLabel}`,
        severity: 'INFO',
      });
      saveMoneyState(state);
    });

    res.setHeader(
      'Set-Cookie',
      buildSessionCookieHeader(token, expiresAtMs, {
        secure: isHttpsRequest(req),
      })
    );
    res.status(201).json({
      token,
      sessionId: sid,
      deviceId,
      expiresAt: new Date(expiresAtMs).toISOString(),
      user: savedOwner,
    });
  });

  // Stage 3F-1D: Client-assisted emergency restore when ephemeral server database resets
  app.post('/api/auth/bootstrap-restore-company', (req, res) => {
    const csrf = validateCsrfRequest({
      method: 'POST',
      originHeader: req.headers.origin,
      refererHeader: req.headers.referer,
      hostHeader: req.headers.host,
      forwardedHostHeader: req.headers['x-forwarded-host'],
      trustProxy,
      isHttps: isHttpsRequest(req),
      customClientHeader: req.headers['x-avalon-client'],
      requestedWithHeader: req.headers['x-requested-with'],
      requireOriginForBrowser: false,
      requireCustomHeader: true,
    });
    if (!csrf.valid) {
      res.status(403).json({ error: csrf.reason || 'CSRF validation failed.' });
      return;
    }

    const expectedToken = (process.env.AVALON_BOOTSTRAP_TOKEN || '').trim();
    if (!expectedToken) {
      res.status(403).json({
        error: 'Emergency restore is disabled because AVALON_BOOTSTRAP_TOKEN is not configured.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      bootstrapToken?: unknown;
      owner?: {
        name?: string;
        email?: string;
        username?: string;
        phone?: string;
        title?: string;
        accessCode?: string;
      };
      staffAccounts?: UserAccount[];
      branches?: Branch[];
      businesses?: Business[];
      products?: Product[];
    };

    const suppliedToken = asStr(body.bootstrapToken).trim();
    const suppliedBuf = Buffer.from(suppliedToken);
    const expectedBuf = Buffer.from(expectedToken);
    if (
      suppliedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(suppliedBuf, expectedBuf)
    ) {
      res.status(403).json({ error: 'Invalid bootstrap token.' });
      return;
    }

    if (countNonDemoOwners() > 0) {
      res.status(409).json({
        error: 'A production Owner account is already active. Emergency restore is locked.',
      });
      return;
    }

    const ownerData = body.owner || {};
    const name = asStr(ownerData.name).trim();
    const email = asStr(ownerData.email).trim().toLowerCase();
    const accessCode = asStr(ownerData.accessCode);

    if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || accessCode.trim().length < 8) {
      res.status(400).json({ error: 'Valid Owner name, email, and access code (min 8 chars) required.' });
      return;
    }

    const clientIp = resolveClientIp(req);
    const devCtx = resolveSanitizedDeviceContext(
      req.headers as Record<string, unknown>,
      'DEV-OWNER-RECOVERY'
    );

    const DEMO_BRANCH_IDS = new Set(['br-kariakoo', 'br-arusha', 'br-mwanza', 'br-dodoma']);

    const savedOwner = withDbTransaction(() => {
      // 1. Create Owner
      const ownerAccount: UserAccount = {
        id: makeId('usr-owner'),
        name,
        email,
        ...(ownerData.username ? { username: asStr(ownerData.username).trim().toLowerCase() } : {}),
        ...(ownerData.phone ? { phone: asStr(ownerData.phone).trim() } : {}),
        role: 'OWNER',
        branchId: null,
        branchName: 'All Branches',
        deviceId: devCtx.hasClientDeviceId ? devCtx.deviceId : 'DEV-OWNER-HQ',
        title: asStr(ownerData.title).trim() || 'Managing Director & Owner',
        moduleAccess: 'BOTH',
        active: true,
      };

      const owner = upsertStoredUser(ownerAccount, accessCode, {
        isDemoAccount: false,
        createdBy: 'EMERGENCY_RESTORE',
      });

      // 2. Restore staff accounts (skipping demo IDs and duplicate Owner)
      if (Array.isArray(body.staffAccounts)) {
        for (const staff of body.staffAccounts) {
          if (!staff || typeof staff.id !== 'string') continue;
          if (SEEDED_DEMO_USER_IDS.has(staff.id) || staff.id.startsWith('usr-own-') || staff.role === 'OWNER') continue;
          upsertStoredUser(staff, 'Staff1234!', {
            isDemoAccount: false,
            createdBy: owner.id,
          });
        }
      }

      // 3. Restore custom branches (skipping demo branches)
      if (Array.isArray(body.branches)) {
        const moneyState = getMoneyState();
        for (const b of body.branches) {
          if (!b || typeof b.id !== 'string' || DEMO_BRANCH_IDS.has(b.id)) continue;
          if (!moneyState.branches.some((existing) => existing.id === b.id)) {
            moneyState.branches.push(b);
          }
        }
        appendMoneyAudit(moneyState, {
          userId: owner.id,
          userName: owner.name,
          userRole: owner.role,
          branchId: 'ALL',
          deviceId: devCtx.deviceId,
          action: 'BRANCH_UPDATED',
          summary: `Emergency disaster recovery restored company state (${moneyState.branches.length} branches)`,
          severity: 'INFO',
        });
        saveMoneyState(moneyState);
      }

      // 4. Restore custom businesses & products
      if (Array.isArray(body.businesses)) {
        const bizState = getBusinessState();
        for (const biz of body.businesses) {
          if (!biz || typeof biz.id !== 'string' || biz.id.startsWith('biz-dldm') || biz.id.startsWith('biz-stat')) continue;
          if (!bizState.businesses.some((existing) => existing.id === biz.id)) {
            bizState.businesses.push(biz);
          }
        }
        if (Array.isArray(body.products)) {
          for (const prod of body.products) {
            if (!prod || typeof prod.id !== 'string') continue;
            if (!bizState.products.some((p) => p.id === prod.id)) {
              bizState.products.push(prod);
            }
          }
        }
        saveBusinessState(bizState);
      }

      return owner;
    });

    const { token, sid, deviceId, expiresAtMs } = signSessionToken(savedOwner, {
      deviceId: savedOwner.deviceId,
      deviceLabel: devCtx.deviceLabel,
      ipAddress: clientIp,
    });

    res.setHeader(
      'Set-Cookie',
      buildSessionCookieHeader(token, expiresAtMs, {
        secure: isHttpsRequest(req),
      })
    );
    res.status(201).json({
      token,
      sessionId: sid,
      deviceId,
      expiresAt: new Date(expiresAtMs).toISOString(),
      user: savedOwner,
      restored: true,
    });
  });

  // Cloud Vault: Restore workspace from Firestore after container sleep/restart & sign in verified Google Owner
  app.post('/api/auth/cloud-restore', async (req, res) => {
    const csrf = validateCsrfRequest({
      method: 'POST',
      originHeader: req.headers.origin,
      refererHeader: req.headers.referer,
      hostHeader: req.headers.host,
      forwardedHostHeader: req.headers['x-forwarded-host'],
      trustProxy,
      isHttps: isHttpsRequest(req),
      customClientHeader: req.headers['x-avalon-client'],
      requestedWithHeader: req.headers['x-requested-with'],
      requireOriginForBrowser: false,
      requireCustomHeader: true,
    });
    if (!csrf.valid) {
      res.status(403).json({ error: csrf.reason || 'CSRF validation failed.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      idToken?: unknown;
      autoLogin?: unknown;
      checkVaultFirst?: unknown;
      snapshot?: {
        users?: StoredUserWithMfa[];
        moneyState?: AvalonAppState | null;
        businessState?: ReturnType<typeof getBusinessState> | null;
      } | null;
    };

    const authHeader = asStr(req.headers.authorization);
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const idToken = asStr(body.idToken).trim() || bearerToken;
    if (!idToken) {
      res.status(401).json({ error: 'Verified Google Firebase ID token is required.' });
      return;
    }

    let verified;
    try {
      verified = await verifyFirebaseIdToken(idToken);
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Invalid Firebase ID token.',
      });
      return;
    }

    const existingUsers = getStoredUsers();
    const nonDemoOwners = existingUsers.filter(
      (u) => u.profile.role === 'OWNER' && !u.isDemoAccount && u.profile.active !== false
    );
    const matchingNonDemoOwner = nonDemoOwners.find(
      (u) => u.profile.email.toLowerCase() === verified.email
    );
    const matchingAnyOwner = existingUsers.find(
      (u) =>
        u.profile.role === 'OWNER' &&
        u.profile.email.toLowerCase() === verified.email &&
        u.profile.active !== false
    );

    if (nonDemoOwners.length > 0 && !matchingNonDemoOwner) {
      const matchingStaff = existingUsers.find(
        (u) =>
          u.profile.role !== 'OWNER' &&
          u.profile.email.toLowerCase() === verified.email
      );

      if (matchingStaff && body.autoLogin !== false) {
        if (matchingStaff.profile.active === false) {
          res.status(403).json({
            error: `Akaunti yako (${verified.email}) imezimwa. Wasiliana na Mmiliki (Owner).`,
          });
          return;
        }
        const staffProfile = matchingStaff.profile;
        const clientIp = resolveClientIp(req);
        const devCtx = resolveSanitizedDeviceContext(
          req.headers as Record<string, unknown>,
          staffProfile.deviceId || 'DEV-STAFF-GOOGLE'
        );
        const { token, sid, deviceId, expiresAtMs } = signSessionToken(staffProfile, {
          deviceId: devCtx.hasClientDeviceId ? devCtx.deviceId : staffProfile.deviceId,
          deviceLabel: devCtx.deviceLabel,
          ipAddress: clientIp,
        });

        withDbTransaction(() => {
          const state = getMoneyState();
          appendMoneyAudit(state, {
            userId: staffProfile.id,
            userName: staffProfile.name,
            userRole: staffProfile.role,
            branchId: staffProfile.branchId || 'ALL',
            deviceId,
            action: 'LOGIN',
            summary: `Staff signed in via verified Google account (${staffProfile.email})`,
            severity: 'INFO',
          });
          saveMoneyState(state);
        });

        res.setHeader(
          'Set-Cookie',
          buildSessionCookieHeader(token, expiresAtMs, {
            secure: isHttpsRequest(req),
          })
        );
        res.json({
          ok: true,
          restoredFromCloud: false,
          provisionedNewOwner: false,
          needsInitialCloudPush: false,
          staffSignIn: true,
          token,
          sessionId: sid,
          deviceId,
          expiresAt: new Date(expiresAtMs).toISOString(),
          user: staffProfile,
        });
        return;
      }

      res.status(403).json({
        error: `Akaunti hii ya Google (${verified.email}) haijasajiliwa kwenye mfumo huu. Mmiliki (Owner) anapaswa kuweka email hii kwenye Staff Management kwanza.`,
      });
      return;
    }

    const snapshot = body.snapshot;
    const hasSnapshotUsers = Array.isArray(snapshot?.users) && snapshot!.users!.length > 0;
    let restoredFromCloud = false;
    let provisionedNewOwner = false;
    let needsInitialCloudPush = false;
    let targetOwner: UserAccount | null = null;

    if (hasSnapshotUsers) {
      const snapUsers = snapshot!.users!;
      const snapOwner =
        snapUsers.find(
          (u) =>
            u?.profile?.role === 'OWNER' &&
            u.profile.email?.toLowerCase() === verified.email
        ) ||
        snapUsers.find((u) => u?.profile?.role === 'OWNER' && !u.isDemoAccount) ||
        snapUsers.find((u) => u?.profile?.role === 'OWNER');

      if (!snapOwner) {
        res.status(400).json({ error: 'Cloud snapshot does not contain an Owner account.' });
        return;
      }

      // Restore whenever the server lost the Owner (restarted) or doesn't yet hold the cloud state
      if (nonDemoOwners.length === 0 || !matchingNonDemoOwner) {
        const normalizedUsers: StoredUserWithMfa[] = snapUsers.map((u) => {
          let safeAvatar: string | undefined;
          try {
            safeAvatar = sanitizeAvatarUrl(u.profile?.avatarUrl);
          } catch {
            safeAvatar = undefined;
          }
          const baseUser: StoredUserWithMfa = {
            ...u,
            profile: {
              ...u.profile,
              ...(safeAvatar ? { avatarUrl: safeAvatar } : { avatarUrl: undefined }),
            },
          };
          if (
            u.profile.role === 'OWNER' &&
            u.profile.email.toLowerCase() === verified.email
          ) {
            return { ...baseUser, isDemoAccount: false };
          }
          return baseUser;
        });
        restoreCloudWorkspaceSnapshot({
          users: normalizedUsers,
          moneyState: snapshot?.moneyState ?? null,
          businessState: snapshot?.businessState ?? null,
        });
        restoredFromCloud = true;
      } else {
        needsInitialCloudPush = true;
      }

      const refreshedUsers = getStoredUsers();
      const foundOwner =
        refreshedUsers.find(
          (u) =>
            u.profile.role === 'OWNER' &&
            u.profile.email.toLowerCase() === verified.email
        ) ||
        refreshedUsers.find((u) => u.profile.id === snapOwner.profile.id) ||
        refreshedUsers.find((u) => u.profile.role === 'OWNER');

      targetOwner = foundOwner ? foundOwner.profile : snapOwner.profile;
    } else if (matchingAnyOwner) {
      if (matchingAnyOwner.isDemoAccount) {
        targetOwner = upsertStoredUser(matchingAnyOwner.profile, undefined, {
          isDemoAccount: false,
        });
      } else {
        targetOwner = matchingAnyOwner.profile;
      }
      needsInitialCloudPush = true;
    } else if (body.checkVaultFirst === true) {
      res.json({
        ok: true,
        needsSnapshot: true,
        message: 'Server has no provisioned Owner yet; check Cloud Vault before provisioning.',
      });
      return;
    } else {
      // First-time Google Sign-In on a fresh workspace: provision real Owner account automatically
      const safeName =
        (verified.name && verified.name.trim().length >= 2 ? verified.name.trim() : null) ||
        verified.email.split('@')[0] ||
        'Avalon Owner';
      const newOwnerProfile: UserAccount = {
        id: makeId('usr-owner'),
        name: safeName,
        email: verified.email,
        ...(verified.picture && verified.picture.startsWith('https://')
          ? { avatarUrl: verified.picture }
          : {}),
        role: 'OWNER',
        branchId: null,
        branchName: 'All Branches',
        deviceId: 'DEV-OWNER-CLOUD',
        title: 'Managing Director & Owner',
        moduleAccess: 'BOTH',
        active: true,
      };
      const randomPass = crypto.randomBytes(24).toString('base64url');
      targetOwner = upsertStoredUser(newOwnerProfile, randomPass, {
        isDemoAccount: false,
        createdBy: 'GOOGLE_CLOUD_AUTH',
      });
      provisionedNewOwner = true;
      needsInitialCloudPush = true;
    }

    if (!targetOwner) {
      res.status(500).json({ error: 'Failed to resolve Owner account from Cloud Vault.' });
      return;
    }

    if (body.autoLogin === false) {
      res.json({
        ok: true,
        restoredFromCloud,
        provisionedNewOwner,
        needsInitialCloudPush,
        user: targetOwner,
      });
      return;
    }

    const clientIp = resolveClientIp(req);
    const devCtx = resolveSanitizedDeviceContext(
      req.headers as Record<string, unknown>,
      targetOwner.deviceId || 'DEV-OWNER-CLOUD'
    );
    const { token, sid, deviceId, expiresAtMs } = signSessionToken(targetOwner, {
      deviceId: devCtx.hasClientDeviceId ? devCtx.deviceId : targetOwner.deviceId,
      deviceLabel: devCtx.deviceLabel,
      ipAddress: clientIp,
    });

    withDbTransaction(() => {
      const state = getMoneyState();
      appendMoneyAudit(state, {
        userId: targetOwner!.id,
        userName: targetOwner!.name,
        userRole: targetOwner!.role,
        branchId: 'ALL',
        deviceId,
        action: 'LOGIN',
        summary: restoredFromCloud
          ? `Restored workspace from Firebase Cloud Vault and signed in (${targetOwner!.email})`
          : `Signed in via verified Google Cloud account (${targetOwner!.email})`,
        severity: 'INFO',
      });
      saveMoneyState(state);
    });

    res.setHeader(
      'Set-Cookie',
      buildSessionCookieHeader(token, expiresAtMs, {
        secure: isHttpsRequest(req),
      })
    );
    res.json({
      ok: true,
      restoredFromCloud,
      provisionedNewOwner,
      needsInitialCloudPush,
      token,
      sessionId: sid,
      deviceId,
      expiresAt: new Date(expiresAtMs).toISOString(),
      user: targetOwner,
    });
  });

  app.get('/api/admin/cloud-vault/export', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can export Cloud Vault snapshot.' });
      return;
    }
    res.json({
      users: exportStoredUsersWithMfa(),
      moneyState: getMoneyState(),
      businessState: getBusinessState(),
    });
  });

  // Auth: Login with employee email, access code, and optional MFA TOTP code
  app.post('/api/auth/login', (req, res) => {
    // Reject cross-site login requests if Origin/Referer is supplied from an untrusted origin
    const loginCsrf = validateCsrfRequest({
      method: 'POST',
      originHeader: req.headers.origin,
      refererHeader: req.headers.referer,
      hostHeader: req.headers.host,
      forwardedHostHeader: req.headers['x-forwarded-host'],
      trustProxy,
      isHttps: isHttpsRequest(req),
      requireOriginForBrowser: false,
      requireCustomHeader: false,
    });
    if (!loginCsrf.valid) {
      res.status(403).json({
        error: loginCsrf.reason || 'Invalid request origin.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      email?: unknown;
      accessCode?: unknown;
      mfaCode?: unknown;
    };
    const email = asStr(body.email).trim().toLowerCase();
    const accessCode = asStr(body.accessCode);
    const mfaCode = asStr(body.mfaCode);
    const clientIp = resolveClientIp(req);
    const devCtx = resolveSanitizedDeviceContext(
      req.headers as Record<string, unknown>,
      'DEV-UNKNOWN'
    );
    const rateDeviceId = devCtx.hasClientDeviceId ? devCtx.deviceId : undefined;

    const gate = checkLoginAllowed(email, clientIp, rateDeviceId);
    if (!gate.allowed) {
      if (gate.retryAfterSeconds) {
        res.setHeader('Retry-After', String(gate.retryAfterSeconds));
      }
      res.status(gate.statusCode || 429).json({
        error: gate.error || 'Too many failed sign-in attempts.',
        retryAfterSeconds: gate.retryAfterSeconds,
      });
      return;
    }

    const storedUsers = getStoredUsers();
    const found = storedUsers.find(
      (u) =>
        u.profile.email.toLowerCase() === email ||
        (u.profile.username && u.profile.username.toLowerCase() === email)
    );

    if (found && found.isDemoAccount && (!isDemoLoginAllowed() || isDemoWorkspacePurged())) {
      res.status(403).json({
        error:
          'Demo credentials are disabled in production. Sign in with a provisioned production employee account.',
      });
      return;
    }

    if (
      !found ||
      found.profile.active === false ||
      !verifyUserAccessCode(found, accessCode)
    ) {
      const failState = recordFailedLoginAttempt(email, clientIp, rateDeviceId);
      if (failState.accountLocked && found && hasMoneyModuleAccess(found.profile)) {
        withDbTransaction(() => {
          const state = getMoneyState();
          appendMoneyAudit(state, {
            userId: found.profile.id,
            userName: found.profile.name,
            userRole: found.profile.role,
            branchId: found.profile.branchId || 'ALL',
            deviceId: devCtx.hasClientDeviceId ? devCtx.deviceId : found.profile.deviceId,
            action: 'PERMISSION_DENIED',
            summary: `Account locked after ${failState.failedCount} consecutive failed sign-in attempts`,
            severity: 'CRITICAL',
          });
          saveMoneyState(state);
        });
      }
      if (failState.accountLocked || failState.failedCount >= 3) {
        void triggerSecurityAlert({
          incidentType: 'BRUTE_FORCE_LOCKOUT',
          severity: failState.accountLocked ? 'CRITICAL' : 'WARNING',
          blocked: true,
          actor: found?.profile ?? null,
          actorEmailFallback: email || 'unknown',
          actorNameFallback: found?.profile.name || email || 'Mtu asiyejulikana',
          req,
          deviceId: devCtx.hasClientDeviceId ? devCtx.deviceId : found?.profile.deviceId,
          ipAddress: clientIp,
          summary: failState.accountLocked
            ? `Akaunti (${found?.profile.name || email}) imefungwa kwa muda baada ya majaribio ${failState.failedCount} ya namba ya siri ya uongo.`
            : `Majaribio ${failState.failedCount} mfululizo ya kuvunja namba ya siri kwenye akaunti ${found?.profile.name || email}.`,
        });
      }
      res.status(failState.accountLocked ? 423 : 401).json({
        error: failState.accountLocked
          ? 'Account temporarily locked due to repeated failed attempts.'
          : 'Invalid employee credentials.',
      });
      return;
    }

    const mfaStatus = getUserMfaStatus(found.profile.id);
    if (mfaStatus.mfaEnabled && !verifyUserMfaChallenge(found.profile.id, mfaCode)) {
      if (mfaCode.trim()) {
        const mfaFail = recordFailedLoginAttempt(email, clientIp, rateDeviceId);
        if (mfaFail.accountLocked || mfaFail.failedCount >= 3) {
          void triggerSecurityAlert({
            incidentType: 'BRUTE_FORCE_LOCKOUT',
            severity: 'CRITICAL',
            blocked: true,
            actor: found.profile,
            req,
            deviceId: devCtx.hasClientDeviceId ? devCtx.deviceId : found.profile.deviceId,
            ipAddress: clientIp,
            summary: `Majaribio ${mfaFail.failedCount} ya MFA code potofu kwa ${found.profile.name} (${found.profile.email}).`,
          });
        }
      }
      res.status(401).json({
        mfaRequired: true,
        error: mfaCode.trim()
          ? 'Invalid multi-factor authentication code.'
          : 'Multi-factor authentication code required.',
      });
      return;
    }

    clearAccountLockout(email, clientIp, rateDeviceId);
    const sessionDeviceId = devCtx.hasClientDeviceId
      ? devCtx.deviceId
      : found.profile.deviceId;
    const knownDeviceCheck =
      found.profile.role !== 'OWNER'
        ? hasKnownStaffDeviceOrIp(found.profile.id, sessionDeviceId, clientIp)
        : null;
    const { token, sid, deviceId, expiresAtMs } = signSessionToken(found.profile, {
      deviceId: sessionDeviceId,
      deviceLabel: devCtx.deviceLabel,
      ipAddress: clientIp,
    });
    if (knownDeviceCheck && !knownDeviceCheck.isKnown && knownDeviceCheck.hasHistory) {
      void triggerSecurityAlert({
        incidentType: 'NEW_DEVICE_OR_IP_LOGIN',
        severity: 'WARNING',
        blocked: false,
        actor: found.profile,
        req,
        deviceId,
        ipAddress: clientIp,
        summary: `Mfanyakazi ${found.profile.name} (${found.profile.role}) ameingia kutoka kifaa/IP mpya (${devCtx.deviceLabel}, IP ${clientIp}).`,
      });
    }

    const dataSourceMode = withDbTransaction(() => {
      const state = getMoneyState();
      if (hasMoneyModuleAccess(found.profile)) {
        appendMoneyAudit(state, {
          userId: found.profile.id,
          userName: found.profile.name,
          userRole: found.profile.role,
          branchId: found.profile.branchId || 'ALL',
          deviceId,
          action: 'LOGIN',
          summary: `Authenticated into ${found.profile.role} workspace (${found.profile.branchName}) on ${devCtx.deviceLabel}`,
          severity: 'INFO',
        });
        saveMoneyState(state);
      }
      return state.dataSourceMode;
    });

    res.setHeader(
      'Set-Cookie',
      buildSessionCookieHeader(token, expiresAtMs, {
        secure: isHttpsRequest(req),
      })
    );
    res.json({
      token,
      sessionId: sid,
      deviceId,
      expiresAt: new Date(expiresAtMs).toISOString(),
      user: found.profile,
      mfaEnabled: mfaStatus.mfaEnabled,
      dataSourceMode,
    });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const state = getMoneyState();
    res.json({
      user: req.authUser,
      sessionId: req.authSessionId,
      deviceId: req.authDeviceId,
      mfa: getUserMfaStatus(req.authUser!.id),
      dataSourceMode: state.dataSourceMode,
    });
  });

  // Stage 3F-1E: Session Hydration, Active Device Inspection & Remote Device Revocation
  app.get('/api/auth/sessions', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const wantAll = req.query.all === 'true' || req.query.all === '1';
    if (wantAll) {
      if (actor.role !== 'OWNER') {
        res.status(403).json({ error: 'Only Owner can inspect fleet-wide device sessions.' });
        return;
      }
      const users = getStoredUsers();
      const sessions = users.flatMap((u) =>
        listUserAuthSessions(u.profile.id).map((s) => ({
          ...s,
          userName: u.profile.name,
          userEmail: u.profile.email,
          userRole: u.profile.role,
          branchName: u.profile.branchName,
          isCurrent: s.sid === req.authSessionId,
        }))
      );
      res.json({ sessions });
      return;
    }

    const sessions = listUserAuthSessions(actor.id).map((s) => ({
      ...s,
      userName: actor.name,
      userEmail: actor.email,
      userRole: actor.role,
      branchName: actor.branchName,
      isCurrent: s.sid === req.authSessionId,
    }));
    res.json({ sessions });
  });

  app.post('/api/auth/sessions/:sid/revoke', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const sid = asStr(req.params.sid).trim();
    if (!sid) {
      res.status(400).json({ error: 'Session ID is required.' });
      return;
    }
    const targetSession = findAuthSessionBySid(sid);
    if (!targetSession) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    if (targetSession.userId !== actor.id && actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can revoke sessions belonging to another user.' });
      return;
    }
    const reason =
      targetSession.userId === actor.id ? 'USER_REVOKED_DEVICE' : 'OWNER_REVOKED_DEVICE';
    const revoked = revokeAuthSessionBySid(sid, reason);
    disconnectSessionSockets(sid);
    const revokedCurrent = sid === req.authSessionId;

    if (hasMoneyModuleAccess(actor)) {
      withDbTransaction(() => {
        const state = getMoneyState();
        appendMoneyAudit(state, {
          userId: actor.id,
          userName: actor.name,
          userRole: actor.role,
          branchId: actor.branchId || 'ALL',
          deviceId: req.authDeviceId || actor.deviceId,
          action: 'LOGOUT',
          summary: `Revoked device session ${targetSession.deviceId} (${targetSession.deviceLabel})`,
          severity: 'WARNING',
        });
        saveMoneyState(state);
      });
    }

    if (revokedCurrent) {
      res.setHeader(
        'Set-Cookie',
        buildClearSessionCookieHeader({ secure: isHttpsRequest(req) })
      );
    }
    res.json({ ok: revoked || targetSession.revokedAt !== null, sid, revokedCurrent });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const deviceId = req.authDeviceId || user.deviceId;
    if (req.authToken) {
      revokeSessionToken(req.authToken, 'USER_LOGOUT');
    }
    if (req.authSessionId) {
      disconnectSessionSockets(req.authSessionId);
    }
    if (hasMoneyModuleAccess(user)) {
      withDbTransaction(() => {
        const state = getMoneyState();
        appendMoneyAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          branchId: user.branchId || 'ALL',
          deviceId,
          action: 'LOGOUT',
          summary: `Signed out and revoked session token on ${deviceId}`,
          severity: 'INFO',
        });
        saveMoneyState(state);
      });
    }
    res.setHeader(
      'Set-Cookie',
      buildClearSessionCookieHeader({ secure: isHttpsRequest(req) })
    );
    res.json({ ok: true });
  });

  app.post('/api/auth/revoke-sessions', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const targetUserId = asStr((req.body as { userId?: unknown })?.userId).trim() || actor.id;
    if (targetUserId !== actor.id && actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can revoke sessions for another employee.' });
      return;
    }
    const target = findStoredUserById(targetUserId);
    if (!target) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    const reason = targetUserId === actor.id ? 'USER_REVOKE_ALL' : 'ADMIN_REVOKE';
    const validAfterMs = revokeAllUserSessions(targetUserId, reason);
    disconnectUserSockets(targetUserId);
    if (hasMoneyModuleAccess(actor)) {
      withDbTransaction(() => {
        const state = getMoneyState();
        appendMoneyAudit(state, {
          userId: actor.id,
          userName: actor.name,
          userRole: actor.role,
          branchId: actor.branchId || 'ALL',
          deviceId: req.authDeviceId || actor.deviceId,
          action: 'LOGOUT',
          summary: `Revoked all active sessions for ${target.profile.name}`,
          severity: 'WARNING',
        });
        saveMoneyState(state);
      });
    }
    if (targetUserId === actor.id) {
      res.setHeader(
        'Set-Cookie',
        buildClearSessionCookieHeader({ secure: isHttpsRequest(req) })
      );
    }
    res.json({ ok: true, userId: targetUserId, validAfterMs });
  });

  app.post('/api/auth/unlock-account', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can unlock locked employee accounts.' });
      return;
    }
    const email = asStr((req.body as { email?: unknown })?.email).trim().toLowerCase();
    if (!email) {
      res.status(400).json({ error: 'Employee email is required.' });
      return;
    }
    clearAccountLockout(email);
    res.json({ ok: true, unlockedEmail: email });
  });

  app.post('/api/auth/change-access-code', requireAuth, async (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      currentAccessCode?: unknown;
      newAccessCode?: unknown;
      firebaseIdToken?: unknown;
    };
    const currentCode = asStr(body.currentAccessCode);
    const newCode = asStr(body.newAccessCode).trim();
    const firebaseIdToken = asStr(body.firebaseIdToken).trim();
    if (newCode.length < 8) {
      res.status(400).json({ error: 'New access code must be at least 8 characters.' });
      return;
    }
    const found = findStoredUserById(actor.id);
    if (!found) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }

    let verifiedViaGoogle = false;
    if (!verifyUserAccessCode(found, currentCode)) {
      if (firebaseIdToken) {
        try {
          const verified = await verifyFirebaseIdToken(firebaseIdToken);
          if (verified.email === found.profile.email.toLowerCase()) {
            verifiedViaGoogle = true;
          }
        } catch {
          verifiedViaGoogle = false;
        }
      }
      if (!verifiedViaGoogle) {
        res.status(401).json({ error: 'Current access code is incorrect.' });
        return;
      }
    }
    upsertStoredUser(found.profile, newCode, { isDemoAccount: false });
    revokeAllUserSessions(actor.id, 'ACCESS_CODE_ROTATED');
    const clientIp = resolveClientIp(req);
    const devCtx = resolveSanitizedDeviceContext(
      req.headers as Record<string, unknown>,
      req.authDeviceId || found.profile.deviceId
    );
    const { token, sid, deviceId, expiresAtMs } = signSessionToken(found.profile, {
      deviceId: devCtx.deviceId,
      deviceLabel: devCtx.deviceLabel,
      ipAddress: clientIp,
    });
    res.setHeader(
      'Set-Cookie',
      buildSessionCookieHeader(token, expiresAtMs, {
        secure: isHttpsRequest(req),
      })
    );
    res.json({
      ok: true,
      token,
      sessionId: sid,
      deviceId,
      expiresAt: new Date(expiresAtMs).toISOString(),
      isDemoAccount: false,
    });
  });

  // MFA Readiness Endpoints (TOTP + hashed recovery codes)
  app.get('/api/auth/mfa/status', requireAuth, (req: AuthedRequest, res) => {
    res.json(getUserMfaStatus(req.authUser!.id));
  });

  app.post('/api/auth/mfa/setup', requireAuth, (req: AuthedRequest, res) => {
    const setup = setupUserMfa(req.authUser!);
    res.json(setup);
  });

  app.post('/api/auth/mfa/enable', requireAuth, (req: AuthedRequest, res) => {
    const code = asStr((req.body as { code?: unknown })?.code);
    const result = enableUserMfa(req.authUser!.id, code);
    if (!result.enabled) {
      res.status(400).json({ error: result.error || 'Could not enable MFA.' });
      return;
    }
    res.json({ ok: true, recoveryCodes: result.recoveryCodes });
  });

  app.post('/api/auth/mfa/disable', requireAuth, (req: AuthedRequest, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      accessCode?: unknown;
      code?: unknown;
    };
    const found = findStoredUserById(req.authUser!.id);
    if (!found || !verifyUserAccessCode(found, body.accessCode)) {
      res.status(401).json({ error: 'Valid access code required to disable MFA.' });
      return;
    }
    const disabled = disableUserMfa(req.authUser!.id, asStr(body.code));
    if (!disabled) {
      res.status(400).json({ error: 'Invalid MFA or recovery code.' });
      return;
    }
    void triggerSecurityAlert({
      incidentType: 'SETTINGS_TAMPER_ATTEMPT',
      severity: 'WARNING',
      blocked: false,
      actor: req.authUser,
      req,
      summary: `${req.authUser!.name} (${req.authUser!.role}) amezima ulinzi wa MFA/TOTP kwenye akaunti yake.`,
    });
    res.json({ ok: true });
  });

  // WebAuthn Biometric Passkeys (Fingerprint / Face ID / Windows Hello)
  app.get('/api/auth/webauthn/credentials', requireAuth, (req: AuthedRequest, res) => {
    const creds = listUserWebAuthnCredentials(req.authUser!.id).map((c) => ({
      credentialId: c.credentialId,
      deviceLabel: c.deviceLabel,
      transports: c.transports,
      createdAt: c.createdAt,
      lastUsedAt: c.lastUsedAt,
    }));
    res.json({ credentials: creds });
  });

  app.delete('/api/auth/webauthn/credentials/:credentialId', requireAuth, (req: AuthedRequest, res) => {
    const credentialId = asStr(req.params.credentialId).trim();
    if (!credentialId) {
      res.status(400).json({ error: 'Credential ID is required.' });
      return;
    }
    const deleted = deleteUserWebAuthnCredential(req.authUser!.id, credentialId);
    if (!deleted) {
      res.status(404).json({ error: 'Biometric credential not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/auth/webauthn/register/options', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const ctx = resolveWebAuthnContext({
      originHeader: req.headers.origin,
      hostHeader: req.headers.host,
      forwardedHostHeader: req.headers['x-forwarded-host'],
      trustProxy,
      isHttps: isHttpsRequest(req),
    });
    const challenge = crypto.randomBytes(32).toString('base64url');
    saveWebAuthnChallenge({
      challenge,
      purpose: 'REGISTER',
      userId: actor.id,
      rpId: ctx.rpId,
    });
    const existing = listUserWebAuthnCredentials(actor.id);
    res.json({
      options: {
        rp: {
          name: 'AVALON BUSINESS SYSTEM',
          id: ctx.rpId,
        },
        user: {
          id: Buffer.from(actor.id, 'utf8').toString('base64url'),
          name: actor.email || actor.username || actor.id,
          displayName: actor.name,
        },
        challenge,
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        timeout: 60000,
        attestation: 'none',
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          residentKey: 'preferred',
          requireResidentKey: false,
          userVerification: 'required',
        },
        excludeCredentials: existing.map((c) => ({
          id: c.credentialId,
          type: 'public-key',
          transports: c.transports.length > 0 ? c.transports : ['internal'],
        })),
      },
    });
  });

  app.post('/api/auth/webauthn/register/verify', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      credentialId?: unknown;
      rawId?: unknown;
      clientDataJSON?: unknown;
      attestationObject?: unknown;
      transports?: unknown;
      deviceLabel?: unknown;
    };
    const clientDataJsonB64 = asStr(body.clientDataJSON).trim();
    const attestationObjectB64 = asStr(body.attestationObject).trim();
    const rawIdB64 = asStr(body.rawId || body.credentialId).trim();
    if (!clientDataJsonB64 || !attestationObjectB64 || !rawIdB64) {
      res.status(400).json({ error: 'Incomplete WebAuthn registration payload.' });
      return;
    }

    let challengeB64 = '';
    try {
      const parsedClient = JSON.parse(
        Buffer.from(clientDataJsonB64, 'base64url').toString('utf8')
      ) as { challenge?: unknown };
      challengeB64 = asStr(parsedClient.challenge).trim();
    } catch {
      res.status(400).json({ error: 'Invalid WebAuthn clientDataJSON.' });
      return;
    }

    const challengeRec = consumeWebAuthnChallenge(challengeB64, 'REGISTER');
    if (!challengeRec || challengeRec.userId !== actor.id) {
      res.status(400).json({ error: 'Biometric registration session expired. Please try again.' });
      return;
    }

    const ctx = resolveWebAuthnContext({
      originHeader: req.headers.origin,
      hostHeader: req.headers.host,
      forwardedHostHeader: req.headers['x-forwarded-host'],
      trustProxy,
      isHttps: isHttpsRequest(req),
    });

    try {
      const verified = verifyWebAuthnRegistration({
        credentialIdB64: asStr(body.credentialId).trim() || rawIdB64,
        rawIdB64,
        clientDataJsonB64,
        attestationObjectB64,
        expectedChallenge: challengeRec.challenge,
        expectedRpId: challengeRec.rpId,
        expectedOrigins: ctx.expectedOrigins,
      });

      const uaLabel = parseDeviceLabelFromUserAgent(req.headers['user-agent']);
      const customLabel = asStr(body.deviceLabel).trim();
      const transports = Array.isArray(body.transports)
        ? body.transports.filter((t): t is string => typeof t === 'string')
        : ['internal'];

      const saved = saveWebAuthnCredential({
        credentialId: verified.credentialId,
        userId: actor.id,
        publicKeySpkiB64: verified.publicKeySpkiB64,
        alg: verified.alg,
        signCount: verified.signCount,
        deviceLabel: customLabel || `${uaLabel} · Fingerprint`,
        transports,
      });

      if (hasMoneyModuleAccess(actor)) {
        withDbTransaction(() => {
          const state = getMoneyState();
          appendMoneyAudit(state, {
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            branchId: actor.branchId || 'ALL',
            deviceId: req.authDeviceId || actor.deviceId,
            action: 'LOGIN',
            summary: `Registered biometric Fingerprint/Passkey on ${saved.deviceLabel}`,
            severity: 'INFO',
          });
          saveMoneyState(state);
        });
      }

      res.json({
        ok: true,
        credential: {
          credentialId: saved.credentialId,
          deviceLabel: saved.deviceLabel,
          transports: saved.transports,
          createdAt: saved.createdAt,
          lastUsedAt: saved.lastUsedAt,
        },
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Biometric registration verification failed.',
      });
    }
  });

  app.post('/api/auth/webauthn/login/options', (req, res) => {
    const csrf = validateCsrfRequest({
      method: 'POST',
      originHeader: req.headers.origin,
      refererHeader: req.headers.referer,
      hostHeader: req.headers.host,
      forwardedHostHeader: req.headers['x-forwarded-host'],
      trustProxy,
      isHttps: isHttpsRequest(req),
      requireOriginForBrowser: false,
      requireCustomHeader: false,
    });
    if (!csrf.valid) {
      res.status(403).json({ error: csrf.reason || 'Invalid request origin.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      email?: unknown;
    };
    const emailQuery = asStr(body.email).trim().toLowerCase();
    let allowCredentials: Array<{ id: string; type: 'public-key'; transports?: string[] }> = [];
    let targetUserId: string | null = null;

    if (emailQuery) {
      const found = getStoredUsers().find(
        (u) =>
          u.profile.email.toLowerCase() === emailQuery ||
          (u.profile.username && u.profile.username.toLowerCase() === emailQuery)
      );
      if (found) {
        const creds = listUserWebAuthnCredentials(found.profile.id);
        if (creds.length === 0) {
          res.status(404).json({
            error:
              'Akaunti hii haijasajiliwa Fingerprint/Face ID bado. Ingia kwanza kwa namba ya siri au Google kisha sajili kwenye Vifaa Vyangu & Usalama.',
          });
          return;
        }
        targetUserId = found.profile.id;
        allowCredentials = creds.map((c) => ({
          id: c.credentialId,
          type: 'public-key',
          transports: c.transports.length > 0 ? c.transports : ['internal'],
        }));
      }
    }

    const ctx = resolveWebAuthnContext({
      originHeader: req.headers.origin,
      hostHeader: req.headers.host,
      forwardedHostHeader: req.headers['x-forwarded-host'],
      trustProxy,
      isHttps: isHttpsRequest(req),
    });
    const challenge = crypto.randomBytes(32).toString('base64url');
    saveWebAuthnChallenge({
      challenge,
      purpose: 'LOGIN',
      userId: targetUserId,
      rpId: ctx.rpId,
    });

    res.json({
      options: {
        challenge,
        rpId: ctx.rpId,
        timeout: 60000,
        userVerification: 'required',
        ...(allowCredentials.length > 0 ? { allowCredentials } : {}),
      },
    });
  });

  app.post('/api/auth/webauthn/login/verify', (req, res) => {
    const csrf = validateCsrfRequest({
      method: 'POST',
      originHeader: req.headers.origin,
      refererHeader: req.headers.referer,
      hostHeader: req.headers.host,
      forwardedHostHeader: req.headers['x-forwarded-host'],
      trustProxy,
      isHttps: isHttpsRequest(req),
      requireOriginForBrowser: false,
      requireCustomHeader: false,
    });
    if (!csrf.valid) {
      res.status(403).json({ error: csrf.reason || 'Invalid request origin.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      credentialId?: unknown;
      rawId?: unknown;
      clientDataJSON?: unknown;
      authenticatorData?: unknown;
      signature?: unknown;
    };
    const credentialId = asStr(body.rawId || body.credentialId).trim();
    const clientDataJsonB64 = asStr(body.clientDataJSON).trim();
    const authenticatorDataB64 = asStr(body.authenticatorData).trim();
    const signatureB64 = asStr(body.signature).trim();

    if (!credentialId || !clientDataJsonB64 || !authenticatorDataB64 || !signatureB64) {
      res.status(400).json({ error: 'Incomplete biometric sign-in payload.' });
      return;
    }

    let challengeB64 = '';
    try {
      const parsedClient = JSON.parse(
        Buffer.from(clientDataJsonB64, 'base64url').toString('utf8')
      ) as { challenge?: unknown };
      challengeB64 = asStr(parsedClient.challenge).trim();
    } catch {
      res.status(400).json({ error: 'Invalid WebAuthn clientDataJSON.' });
      return;
    }

    const challengeRec = consumeWebAuthnChallenge(challengeB64, 'LOGIN');
    if (!challengeRec) {
      res.status(401).json({ error: 'Biometric login challenge expired. Please try again.' });
      return;
    }

    const cred = findWebAuthnCredentialById(credentialId);
    if (!cred || (challengeRec.userId && cred.userId !== challengeRec.userId)) {
      res.status(401).json({
        error:
          'Fingerprint hii haijasajiliwa kwenye server. Ingia kwa namba ya siri kwanza kisha sajili kifaa chako.',
      });
      return;
    }

    const found = findStoredUserById(cred.userId);
    if (!found || found.profile.active === false) {
      res.status(401).json({ error: 'Employee account is inactive or no longer exists.' });
      return;
    }
    if (found.isDemoAccount && (!isDemoLoginAllowed() || isDemoWorkspacePurged())) {
      res.status(403).json({
        error: 'Demo credentials are disabled in production.',
      });
      return;
    }

    const clientIp = resolveClientIp(req);
    const devCtx = resolveSanitizedDeviceContext(
      req.headers as Record<string, unknown>,
      found.profile.deviceId
    );
    const rateDeviceId = devCtx.hasClientDeviceId ? devCtx.deviceId : undefined;
    const gate = checkLoginAllowed(found.profile.email.toLowerCase(), clientIp, rateDeviceId);
    if (!gate.allowed) {
      res.status(gate.statusCode || 429).json({
        error: gate.error || 'Too many failed sign-in attempts.',
      });
      return;
    }

    const ctx = resolveWebAuthnContext({
      originHeader: req.headers.origin,
      hostHeader: req.headers.host,
      forwardedHostHeader: req.headers['x-forwarded-host'],
      trustProxy,
      isHttps: isHttpsRequest(req),
    });

    try {
      const verified = verifyWebAuthnAssertion({
        clientDataJsonB64,
        authenticatorDataB64,
        signatureB64,
        publicKeySpkiB64: cred.publicKeySpkiB64,
        storedSignCount: cred.signCount,
        expectedChallenge: challengeRec.challenge,
        expectedRpId: challengeRec.rpId,
        expectedOrigins: ctx.expectedOrigins,
      });

      updateWebAuthnCredentialSignCount(cred.credentialId, verified.newSignCount);
      clearAccountLockout(found.profile.email.toLowerCase(), clientIp, rateDeviceId);

      const sessionDeviceId = devCtx.hasClientDeviceId
        ? devCtx.deviceId
        : found.profile.deviceId;
      const knownDeviceCheck =
        found.profile.role !== 'OWNER'
          ? hasKnownStaffDeviceOrIp(found.profile.id, sessionDeviceId, clientIp)
          : null;
      const { token, sid, deviceId, expiresAtMs } = signSessionToken(found.profile, {
        deviceId: sessionDeviceId,
        deviceLabel: devCtx.deviceLabel,
        ipAddress: clientIp,
      });
      if (knownDeviceCheck && !knownDeviceCheck.isKnown && knownDeviceCheck.hasHistory) {
        void triggerSecurityAlert({
          incidentType: 'NEW_DEVICE_OR_IP_LOGIN',
          severity: 'WARNING',
          blocked: false,
          actor: found.profile,
          req,
          deviceId,
          ipAddress: clientIp,
          summary: `Mfanyakazi ${found.profile.name} (${found.profile.role}) ameingia kwa Biometric kutoka kifaa/IP mpya (${devCtx.deviceLabel}, IP ${clientIp}).`,
        });
      }

      const dataSourceMode = withDbTransaction(() => {
        const state = getMoneyState();
        if (hasMoneyModuleAccess(found.profile)) {
          appendMoneyAudit(state, {
            userId: found.profile.id,
            userName: found.profile.name,
            userRole: found.profile.role,
            branchId: found.profile.branchId || 'ALL',
            deviceId,
            action: 'LOGIN',
            summary: `Authenticated via Biometric Fingerprint/Passkey (${cred.deviceLabel}) on ${devCtx.deviceLabel}`,
            severity: 'INFO',
          });
          saveMoneyState(state);
        }
        return state.dataSourceMode;
      });

      res.setHeader(
        'Set-Cookie',
        buildSessionCookieHeader(token, expiresAtMs, {
          secure: isHttpsRequest(req),
        })
      );
      res.json({
        token,
        sessionId: sid,
        deviceId,
        expiresAt: new Date(expiresAtMs).toISOString(),
        user: found.profile,
        mfaEnabled: getUserMfaStatus(found.profile.id).mfaEnabled,
        dataSourceMode,
      });
    } catch (err) {
      const bioFail = recordFailedLoginAttempt(found.profile.email.toLowerCase(), clientIp, rateDeviceId);
      if (bioFail.accountLocked || bioFail.failedCount >= 3) {
        void triggerSecurityAlert({
          incidentType: 'BRUTE_FORCE_LOCKOUT',
          severity: 'CRITICAL',
          blocked: true,
          actor: found.profile,
          req,
          deviceId: devCtx.hasClientDeviceId ? devCtx.deviceId : found.profile.deviceId,
          ipAddress: clientIp,
          summary: `Majaribio ${bioFail.failedCount} yaliyoshindwa ya Biometric Login kwa ${found.profile.name}.`,
        });
      }
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Biometric authentication failed.',
      });
    }
  });

  // Stage 3F-1D: Unified Staff Management (Money Services, Business, Both, Auditor)

  app.get('/api/admin/staff', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER' && actor.role !== 'AUDITOR') {
      res.status(403).json({ error: 'Only Owner or Auditor can inspect unified staff accounts.' });
      return;
    }
    const staff = getStoredUsers().map((u) => ({
      ...u.profile,
      active: u.profile.active !== false,
      isDemoAccount: u.isDemoAccount,
      createdAt: u.createdAt,
      createdBy: u.createdBy,
      mfaEnabled: getUserMfaStatus(u.profile.id).mfaEnabled,
    }));
    res.json({ staff });
  });

  app.post('/api/admin/staff', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can provision staff accounts.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      name?: unknown;
      email?: unknown;
      username?: unknown;
      phone?: unknown;
      avatarUrl?: unknown;
      dob?: unknown;
      idType?: unknown;
      idNumber?: unknown;
      idPhotoUrl?: unknown;
      certificatePhotoUrl?: unknown;
      address?: unknown;
      region?: unknown;
      guarantorName?: unknown;
      guarantorPhone?: unknown;
      guarantorRelation?: unknown;
      guarantorAddress?: unknown;
      guarantorIdNumber?: unknown;
      role?: unknown;
      moduleAccess?: unknown;
      branchId?: unknown;
      businessId?: unknown;
      assignedBranchIds?: unknown;
      assignedTerminalIds?: unknown;
      permissions?: unknown;
      accessCode?: unknown;
      title?: unknown;
    };

    const name = asStr(body.name).trim();
    const email = asStr(body.email).trim().toLowerCase();
    const username = asStr(body.username).trim().toLowerCase() || undefined;
    const phone = asStr(body.phone).trim() || undefined;
    let avatarUrl: string | undefined;
    let idPhotoUrl: string | undefined;
    let certificatePhotoUrl: string | undefined;
    try {
      avatarUrl = sanitizeAvatarUrl(body.avatarUrl);
      idPhotoUrl = sanitizeAvatarUrl(body.idPhotoUrl);
      certificatePhotoUrl = sanitizeAvatarUrl(body.certificatePhotoUrl);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid photo upload.' });
      return;
    }
    const dob = asStr(body.dob).trim().slice(0, 30) || undefined;
    const idType = sanitizeOfficialIdType(body.idType);
    const idNumber = asStr(body.idNumber).trim().slice(0, 60) || undefined;
    const address = asStr(body.address).trim().slice(0, 180) || undefined;
    const region = asStr(body.region).trim().slice(0, 80) || undefined;
    const guarantorName = asStr(body.guarantorName).trim().slice(0, 120) || undefined;
    const guarantorPhone = asStr(body.guarantorPhone).trim().slice(0, 40) || undefined;
    const guarantorRelation = asStr(body.guarantorRelation).trim().slice(0, 80) || undefined;
    const guarantorAddress = asStr(body.guarantorAddress).trim().slice(0, 180) || undefined;
    const guarantorIdNumber = asStr(body.guarantorIdNumber).trim().slice(0, 60) || undefined;
    const roleRaw = asStr(body.role).trim().toUpperCase() as UserRole;
    const moduleRaw = (asStr(body.moduleAccess).trim().toUpperCase() ||
      'MONEY_SERVICES') as 'MONEY_SERVICES' | 'BUSINESS' | 'BOTH' | 'HOTSPOT_WIFI';
    const accessCode = asStr(body.accessCode);
    const branchIdInput = asStr(body.branchId).trim() || null;
    const businessIdInput = asStr(body.businessId).trim() || null;

    if (name.length < 2) {
      res.status(400).json({ error: 'Staff name must be at least 2 characters.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Valid staff email address is required.' });
      return;
    }
    if (
      roleRaw !== 'BUSINESS_MANAGER' &&
      roleRaw !== 'MANAGER' &&
      roleRaw !== 'CASHIER' &&
      roleRaw !== 'AUDITOR'
    ) {
      res.status(400).json({ error: 'Invalid staff role.' });
      return;
    }
    if (
      moduleRaw !== 'MONEY_SERVICES' &&
      moduleRaw !== 'BUSINESS' &&
      moduleRaw !== 'BOTH' &&
      moduleRaw !== 'HOTSPOT_WIFI'
    ) {
      res.status(400).json({ error: 'Invalid moduleAccess.' });
      return;
    }
    if (accessCode.trim().length < 8) {
      res.status(400).json({ error: 'Staff access code must be at least 8 characters.' });
      return;
    }

    const existingUsers = getStoredUsers();
    if (
      existingUsers.some(
        (u) =>
          u.profile.email.toLowerCase() === email ||
          (username && u.profile.username?.toLowerCase() === username)
      )
    ) {
      res.status(409).json({ error: 'Email or username is already assigned to an employee.' });
      return;
    }

    const assignedBranchIdsInput = Array.isArray(body.assignedBranchIds)
      ? body.assignedBranchIds.filter(
          (x): x is string => typeof x === 'string' && x.trim().length > 0
        )
      : [];

    const lightLookup = getBranchAndBusinessNamesLight();
    const moneyBranch = branchIdInput
      ? lightLookup.moneyBranches.find((b) => b.id === branchIdInput)
      : undefined;
    const bizBranch = branchIdInput
      ? lightLookup.bizBranches.find((b) => b.id === branchIdInput)
      : undefined;
    const assignedBizBranch = assignedBranchIdsInput
      .map((id) => lightLookup.bizBranches.find((b) => b.id === id))
      .find((b) => Boolean(b));

    const resolvedBusinessId =
      moduleRaw === 'MONEY_SERVICES' || moduleRaw === 'HOTSPOT_WIFI'
        ? null
        : bizBranch
        ? bizBranch.businessId
        : businessIdInput || assignedBizBranch?.businessId || null;

    const biz = resolvedBusinessId
      ? lightLookup.businesses.find((b) => b.id === resolvedBusinessId)
      : undefined;

    const branchName =
      moneyBranch?.name ||
      bizBranch?.name ||
      (roleRaw === 'AUDITOR' ? 'All Branches' : 'Unassigned Branch');

    const staffProfile: UserAccount = {
      id: makeId('usr-staff'),
      name,
      email,
      ...(username ? { username } : {}),
      ...(phone ? { phone } : {}),
      ...(avatarUrl ? { avatarUrl } : {}),
      ...(dob ? { dob } : {}),
      ...(idType ? { idType } : {}),
      ...(idNumber ? { idNumber } : {}),
      ...(idPhotoUrl ? { idPhotoUrl } : {}),
      ...(certificatePhotoUrl ? { certificatePhotoUrl } : {}),
      ...(address ? { address } : {}),
      ...(region ? { region } : {}),
      ...(guarantorName ? { guarantorName } : {}),
      ...(guarantorPhone ? { guarantorPhone } : {}),
      ...(guarantorRelation ? { guarantorRelation } : {}),
      ...(guarantorAddress ? { guarantorAddress } : {}),
      ...(guarantorIdNumber ? { guarantorIdNumber } : {}),
      role: roleRaw,
      branchId: branchIdInput,
      branchName,
      deviceId: `DEV-${roleRaw.slice(0, 3)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      title: asStr(body.title).trim() || roleRaw.replace('_', ' '),
      moduleAccess: moduleRaw,
      ...(resolvedBusinessId ? { businessId: resolvedBusinessId } : {}),
      ...(biz ? { businessName: biz.name } : {}),
      ...(Array.isArray(body.assignedBranchIds)
        ? { assignedBranchIds: assignedBranchIdsInput }
        : {}),
      ...(Array.isArray(body.assignedTerminalIds)
        ? {
            assignedTerminalIds: body.assignedTerminalIds.filter(
              (x): x is string => typeof x === 'string' && x.trim().length > 0
            ),
          }
        : {}),
      ...(sanitizePermissionOverrides(body.permissions)
        ? { permissions: sanitizePermissionOverrides(body.permissions) as UserAccount['permissions'] }
        : {}),
      active: true,
    };

    const created = upsertStoredUser(staffProfile, accessCode, {
      isDemoAccount: false,
      createdBy: actor.id,
    });

    appendMoneyAuditDirect({
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      branchId: created.branchId || 'ALL',
      deviceId: req.authDeviceId || actor.deviceId,
      action: 'BRANCH_CREATED',
      summary: `Provisioned ${created.role} account for ${created.name} (${created.moduleAccess})`,
      severity: 'INFO',
    });

    res.status(201).json({ staff: created });
  });

  app.patch('/api/admin/staff/:id', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    const targetId = asStr(req.params.id).trim();
    const isSelfUpdate = actor.id === targetId;
    if (actor.role !== 'OWNER' && !isSelfUpdate) {
      res.status(403).json({ error: 'Only Owner can modify other staff accounts.' });
      return;
    }
    const existing = findStoredUserById(targetId);
    if (!existing) {
      res.status(404).json({ error: 'Staff account not found.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      name?: unknown;
      email?: unknown;
      username?: unknown;
      phone?: unknown;
      avatarUrl?: unknown;
      dob?: unknown;
      idType?: unknown;
      idNumber?: unknown;
      idPhotoUrl?: unknown;
      certificatePhotoUrl?: unknown;
      address?: unknown;
      region?: unknown;
      guarantorName?: unknown;
      guarantorPhone?: unknown;
      guarantorRelation?: unknown;
      guarantorAddress?: unknown;
      guarantorIdNumber?: unknown;
      role?: unknown;
      moduleAccess?: unknown;
      branchId?: unknown;
      businessId?: unknown;
      assignedBranchIds?: unknown;
      assignedTerminalIds?: unknown;
      permissions?: unknown;
      title?: unknown;
      active?: unknown;
    };

    if (targetId === actor.id && body.active === false) {
      res.status(400).json({ error: 'You cannot deactivate your own active Owner account.' });
      return;
    }

    let nextAvatarUrl = existing.profile.avatarUrl;
    if (body.avatarUrl !== undefined) {
      try {
        nextAvatarUrl = sanitizeAvatarUrl(body.avatarUrl);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid profile photo.' });
        return;
      }
    }
    let nextIdPhotoUrl = existing.profile.idPhotoUrl;
    if (body.idPhotoUrl !== undefined) {
      try {
        nextIdPhotoUrl = sanitizeAvatarUrl(body.idPhotoUrl);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid ID card photo.' });
        return;
      }
    }
    let nextCertPhotoUrl = existing.profile.certificatePhotoUrl;
    if (body.certificatePhotoUrl !== undefined) {
      try {
        nextCertPhotoUrl = sanitizeAvatarUrl(body.certificatePhotoUrl);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid certificate photo.' });
        return;
      }
    }

    const canModifyAccessScope = actor.role === 'OWNER';

    if (!canModifyAccessScope) {
      const restrictedAttempts: string[] = [];
      if (
        body.role !== undefined &&
        asStr(body.role).trim().toUpperCase() !== existing.profile.role
      ) {
        restrictedAttempts.push(`role=${asStr(body.role)}`);
      }
      if (
        body.moduleAccess !== undefined &&
        asStr(body.moduleAccess).trim().toUpperCase() !==
          (existing.profile.moduleAccess || 'MONEY_SERVICES')
      ) {
        restrictedAttempts.push(`moduleAccess=${asStr(body.moduleAccess)}`);
      }
      if (body.permissions !== undefined) {
        restrictedAttempts.push('permissions');
      }
      if (
        body.active !== undefined &&
        Boolean(body.active) !== (existing.profile.active !== false)
      ) {
        restrictedAttempts.push(`active=${String(body.active)}`);
      }
      if (
        body.branchId !== undefined &&
        asStr(body.branchId).trim() !== (existing.profile.branchId || '')
      ) {
        restrictedAttempts.push(`branchId=${asStr(body.branchId)}`);
      }
      if (
        body.businessId !== undefined &&
        asStr(body.businessId).trim() !== (existing.profile.businessId || '')
      ) {
        restrictedAttempts.push(`businessId=${asStr(body.businessId)}`);
      }
      if (body.assignedBranchIds !== undefined) {
        restrictedAttempts.push('assignedBranchIds');
      }
      if (body.assignedTerminalIds !== undefined) {
        restrictedAttempts.push('assignedTerminalIds');
      }
      if (
        body.email !== undefined &&
        asStr(body.email).trim().toLowerCase() !== existing.profile.email.toLowerCase()
      ) {
        restrictedAttempts.push(`email=${asStr(body.email)}`);
      }
      if (
        body.username !== undefined &&
        asStr(body.username).trim().toLowerCase() !== (existing.profile.username || '').toLowerCase()
      ) {
        restrictedAttempts.push(`username=${asStr(body.username)}`);
      }

      if (restrictedAttempts.length > 0) {
        void triggerSecurityAlert({
          incidentType: 'PRIVILEGE_ESCALATION_ATTEMPT',
          severity: 'CRITICAL',
          blocked: true,
          actor,
          req,
          evaluateAutoLock: true,
          summary: `${actor.name} (${actor.role}) alijaribu kujiongezea ruhusa/cheo/tawi (${restrictedAttempts.join(', ')}) bila idhini ya Owner.`,
          details: { attemptedFields: restrictedAttempts },
        });
        res.status(403).json({
          error:
            'Security Shield: Jaribio la kubadili cheo, tawi, au ruhusa bila idhini ya Owner limezuiwa na taarifa imetumwa kwa Owner.',
        });
        return;
      }
    }

    const nextEmail =
      canModifyAccessScope && body.email !== undefined
        ? asStr(body.email).trim().toLowerCase()
        : existing.profile.email;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      res.status(400).json({ error: 'Valid email address is required.' });
      return;
    }

    const nextUsername =
      canModifyAccessScope && body.username !== undefined
        ? asStr(body.username).trim().toLowerCase() || undefined
        : existing.profile.username;

    const others = getStoredUsers().filter((u) => u.profile.id !== targetId);
    if (
      others.some(
        (u) =>
          u.profile.email.toLowerCase() === nextEmail ||
          (nextUsername && u.profile.username?.toLowerCase() === nextUsername)
      )
    ) {
      res.status(409).json({ error: 'Email or username is already assigned to another account.' });
      return;
    }

    const nextRole =
      !canModifyAccessScope
        ? existing.profile.role
        : body.role !== undefined
        ? (asStr(body.role).trim().toUpperCase() as UserRole)
        : existing.profile.role;
    if (
      existing.profile.role !== 'OWNER' &&
      nextRole !== 'BUSINESS_MANAGER' &&
      nextRole !== 'MANAGER' &&
      nextRole !== 'CASHIER' &&
      nextRole !== 'AUDITOR'
    ) {
      res.status(400).json({ error: 'Invalid staff role.' });
      return;
    }

    const nextModule =
      !canModifyAccessScope
        ? existing.profile.moduleAccess || 'MONEY_SERVICES'
        : body.moduleAccess !== undefined
        ? (asStr(body.moduleAccess).trim().toUpperCase() as
            | 'MONEY_SERVICES'
            | 'BUSINESS'
            | 'BOTH'
            | 'HOTSPOT_WIFI')
        : existing.profile.moduleAccess || 'MONEY_SERVICES';
    if (
      nextModule !== 'MONEY_SERVICES' &&
      nextModule !== 'BUSINESS' &&
      nextModule !== 'BOTH' &&
      nextModule !== 'HOTSPOT_WIFI'
    ) {
      res.status(400).json({ error: 'Invalid moduleAccess.' });
      return;
    }

    const lightLookup = getBranchAndBusinessNamesLight();
    const nextBranchId =
      !canModifyAccessScope
        ? existing.profile.branchId
        : body.branchId !== undefined
        ? asStr(body.branchId).trim() || null
        : existing.profile.branchId;
    const nextBusinessId =
      !canModifyAccessScope
        ? existing.profile.businessId ?? null
        : body.businessId !== undefined
        ? asStr(body.businessId).trim() || null
        : existing.profile.businessId ?? null;

    const moneyBranch = nextBranchId
      ? lightLookup.moneyBranches.find((b) => b.id === nextBranchId)
      : undefined;
    const bizBranch = nextBranchId
      ? lightLookup.bizBranches.find((b) => b.id === nextBranchId)
      : undefined;
    const nextAssignedBranchIds =
      canModifyAccessScope && Array.isArray(body.assignedBranchIds)
        ? body.assignedBranchIds.filter(
            (x): x is string => typeof x === 'string' && x.trim().length > 0
          )
        : existing.profile.assignedBranchIds || [];
    const assignedBizBranch = nextAssignedBranchIds
      .map((id) => lightLookup.bizBranches.find((b) => b.id === id))
      .find((b) => Boolean(b));

    const resolvedBusinessId =
      existing.profile.role === 'OWNER'
        ? existing.profile.businessId ?? null
        : nextModule === 'MONEY_SERVICES' || nextModule === 'HOTSPOT_WIFI'
        ? null
        : bizBranch
        ? bizBranch.businessId
        : nextBusinessId || assignedBizBranch?.businessId || null;

    const biz = resolvedBusinessId
      ? lightLookup.businesses.find((b) => b.id === resolvedBusinessId)
      : undefined;

    const nextBranchName =
      moneyBranch?.name ||
      bizBranch?.name ||
      (nextRole === 'OWNER' || nextRole === 'AUDITOR' ? 'All Branches' : 'Unassigned Branch');

    const nextActive =
      !canModifyAccessScope
        ? existing.profile.active !== false
        : typeof body.active === 'boolean'
        ? body.active
        : existing.profile.active !== false;

    const sanitizedPerms = canModifyAccessScope
      ? sanitizePermissionOverrides(body.permissions)
      : undefined;

    const nextIdType =
      body.idType !== undefined
        ? sanitizeOfficialIdType(body.idType) || existing.profile.idType
        : existing.profile.idType;

    const updatedProfile: UserAccount = {
      ...existing.profile,
      name: body.name !== undefined ? asStr(body.name).trim() || existing.profile.name : existing.profile.name,
      email: nextEmail,
      username: nextUsername,
      phone: body.phone !== undefined ? asStr(body.phone).trim() || undefined : existing.profile.phone,
      avatarUrl: nextAvatarUrl,
      dob: body.dob !== undefined ? asStr(body.dob).trim().slice(0, 30) || undefined : existing.profile.dob,
      idType: nextIdType,
      idNumber: body.idNumber !== undefined ? asStr(body.idNumber).trim().slice(0, 60) || undefined : existing.profile.idNumber,
      idPhotoUrl: nextIdPhotoUrl,
      certificatePhotoUrl: nextCertPhotoUrl,
      address: body.address !== undefined ? asStr(body.address).trim().slice(0, 180) || undefined : existing.profile.address,
      region: body.region !== undefined ? asStr(body.region).trim().slice(0, 80) || undefined : existing.profile.region,
      guarantorName: body.guarantorName !== undefined ? asStr(body.guarantorName).trim().slice(0, 120) || undefined : existing.profile.guarantorName,
      guarantorPhone: body.guarantorPhone !== undefined ? asStr(body.guarantorPhone).trim().slice(0, 40) || undefined : existing.profile.guarantorPhone,
      guarantorRelation: body.guarantorRelation !== undefined ? asStr(body.guarantorRelation).trim().slice(0, 80) || undefined : existing.profile.guarantorRelation,
      guarantorAddress: body.guarantorAddress !== undefined ? asStr(body.guarantorAddress).trim().slice(0, 180) || undefined : existing.profile.guarantorAddress,
      guarantorIdNumber: body.guarantorIdNumber !== undefined ? asStr(body.guarantorIdNumber).trim().slice(0, 60) || undefined : existing.profile.guarantorIdNumber,
      role: existing.profile.role === 'OWNER' ? 'OWNER' : nextRole,
      moduleAccess: existing.profile.role === 'OWNER' ? 'BOTH' : nextModule,
      branchId: nextBranchId,
      branchName: nextBranchName,
      businessId: resolvedBusinessId,
      businessName: biz?.name,
      title: body.title !== undefined ? asStr(body.title).trim() || existing.profile.title : existing.profile.title,
      ...(canModifyAccessScope && Array.isArray(body.assignedBranchIds)
        ? { assignedBranchIds: nextAssignedBranchIds }
        : {}),
      ...(canModifyAccessScope && Array.isArray(body.assignedTerminalIds)
        ? {
            assignedTerminalIds: body.assignedTerminalIds.filter(
              (x): x is string => typeof x === 'string' && x.trim().length > 0
            ),
          }
        : {}),
      ...(sanitizedPerms
        ? { permissions: { ...existing.profile.permissions, ...sanitizedPerms } as UserAccount['permissions'] }
        : {}),
      active: nextActive,
    };

    const saved = upsertStoredUser(updatedProfile, undefined, {
      isDemoAccount: existing.isDemoAccount,
    });

    if (!nextActive) {
      revokeAllUserSessions(targetId, 'STAFF_DEACTIVATED');
      disconnectUserSockets(targetId);
    }

    appendMoneyAuditDirect({
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      branchId: saved.branchId || 'ALL',
      deviceId: req.authDeviceId || actor.deviceId,
      action: 'STAFF_UPDATED',
      summary: `Updated staff account ${saved.name} (active=${nextActive}, role=${saved.role}, module=${saved.moduleAccess})`,
      severity: nextActive ? 'INFO' : 'WARNING',
    });

    res.json({ staff: saved });
  });

  app.post('/api/admin/staff/:id/reset-access-code', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can reset staff credentials.' });
      return;
    }
    const targetId = asStr(req.params.id).trim();
    const existing = findStoredUserById(targetId);
    if (!existing) {
      res.status(404).json({ error: 'Staff account not found.' });
      return;
    }
    const newAccessCode = asStr((req.body as { newAccessCode?: unknown })?.newAccessCode).trim();
    if (newAccessCode.length < 8) {
      res.status(400).json({ error: 'New staff access code must be at least 8 characters.' });
      return;
    }
    const saved = upsertStoredUser(existing.profile, newAccessCode, { isDemoAccount: false });
    revokeAllUserSessions(targetId, 'ADMIN_RESET_ACCESS_CODE');
    disconnectUserSockets(targetId);

    appendMoneyAuditDirect({
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      branchId: saved.branchId || 'ALL',
      deviceId: req.authDeviceId || actor.deviceId,
      action: 'LOGOUT',
      summary: `Owner reset access credentials and revoked active sessions for ${saved.name}`,
      severity: 'WARNING',
    });

    res.json({ ok: true, staff: saved });
  });

  app.delete('/api/admin/staff/:id', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can delete staff accounts.' });
      return;
    }
    const targetId = asStr(req.params.id).trim();
    if (!targetId) {
      res.status(400).json({ error: 'Staff ID is required.' });
      return;
    }
    if (targetId === actor.id) {
      res.status(400).json({ error: 'You cannot delete your own active Owner account.' });
      return;
    }
    const existing = findStoredUserById(targetId);
    if (!existing) {
      res.status(404).json({ error: 'Staff account not found.' });
      return;
    }
    if (
      existing.profile.role === 'OWNER' &&
      !existing.isDemoAccount &&
      existing.profile.active !== false &&
      countNonDemoOwners() <= 1
    ) {
      res.status(400).json({ error: 'Cannot delete the last active production Owner.' });
      return;
    }

    revokeAllUserSessions(targetId, 'ADMIN_DELETE_STAFF');
    disconnectUserSockets(targetId);
    const deleted = deleteStoredUser(targetId);
    if (!deleted) {
      res.status(404).json({ error: 'Staff account could not be deleted.' });
      return;
    }

    appendMoneyAuditDirect({
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      branchId: existing.profile.branchId || 'ALL',
      deviceId: req.authDeviceId || actor.deviceId,
      action: 'STAFF_UPDATED',
      summary: `Owner permanently deleted staff account ${existing.profile.name} (${existing.profile.email})`,
      severity: 'WARNING',
    });

    res.json({ ok: true, deletedId: targetId });
  });

  // =========================================================================
  // OWNER ANTI-HACKING & INTRUSION SHIELD MANAGEMENT ROUTES
  // =========================================================================

  app.get('/api/admin/security-incidents', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can view system security incidents.' });
      return;
    }
    const unresolvedOnly = req.query.unresolvedOnly === 'true' || req.query.unresolvedOnly === '1';
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 120;
    const incidents = listSecurityIncidents({ limit, unresolvedOnly });
    const alertPhones = getOwnerAlertPhones();
    res.json({
      incidents,
      unresolvedCount: incidents.filter((i) => !i.resolved).length,
      alertPhones,
    });
  });

  app.post('/api/admin/security-incidents/:id/resolve', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can resolve security incidents.' });
      return;
    }
    const id = asStr(req.params.id).trim();
    const updated = resolveSecurityIncident(id, actor.name);
    if (!updated) {
      res.status(404).json({ error: 'Security incident not found.' });
      return;
    }
    res.json({ ok: true, incident: updated });
  });

  app.post('/api/admin/security-incidents/resolve-all', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can resolve all security incidents.' });
      return;
    }
    const resolvedCount = resolveAllSecurityIncidents(actor.name);
    res.json({ ok: true, resolvedCount });
  });

  app.post('/api/admin/security-incidents/test-sms', requireAuth, async (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can test security SMS alerts.' });
      return;
    }
    const alertPhones = getOwnerAlertPhones();
    if (alertPhones.length === 0) {
      res.status(400).json({
        error:
          'Hakuna namba ya simu ya Owner iliyosajiliwa. Weka namba yako kwenye Wasifu wa Owner au Kituo cha Ujumbe -> Owner Alert Phone.',
      });
      return;
    }
    const incident = await triggerSecurityAlert({
      incidentType: 'UNAUTHORIZED_ENDPOINT_PROBE',
      severity: 'WARNING',
      blocked: true,
      actor,
      req,
      bypassCooldown: true,
      evaluateAutoLock: false,
      summary: `JARIBIO LA ULINZI: Ujumbe huu unathibitisha kuwa SMS ya kawaida na WhatsApp ya tahadhari ya hacking inafika moja kwa moja kwa Owner (${alertPhones.join(', ')}).`,
    });
    res.json({
      ok: true,
      alertPhones,
      smsSent: incident.smsSent,
      whatsappSent: incident.whatsappSent,
      incident,
    });
  });

  app.post('/api/admin/staff/:id/security-unlock', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can unlock security-frozen staff accounts.' });
      return;
    }
    const targetId = asStr(req.params.id).trim();
    const existing = findStoredUserById(targetId);
    if (!existing) {
      res.status(404).json({ error: 'Staff account not found.' });
      return;
    }
    const unlocked = upsertStoredUser(
      { ...existing.profile, active: true },
      undefined,
      { isDemoAccount: existing.isDemoAccount }
    );
    clearAccountLockout(existing.profile.email.toLowerCase());
    if (existing.profile.username) {
      clearAccountLockout(existing.profile.username.toLowerCase());
    }
    const unresolved = listSecurityIncidents({ limit: 100, unresolvedOnly: true });
    for (const inc of unresolved) {
      if (inc.actorUserId === targetId) {
        resolveSecurityIncident(inc.id, actor.name);
      }
    }
    appendMoneyAuditDirect({
      userId: actor.id,
      userName: actor.name,
      userRole: actor.role,
      branchId: unlocked.branchId || 'ALL',
      deviceId: req.authDeviceId || actor.deviceId,
      action: 'STAFF_UPDATED',
      summary: `Owner unlocked security-frozen staff account ${unlocked.name} (${unlocked.email})`,
      severity: 'WARNING',
    });
    res.json({ ok: true, staff: unlocked });
  });

  app.post('/api/admin/purge-demo-data', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can purge demo data.' });
      return;
    }
    const summary = purgeDemoSeedData(actor.id);
    withDbTransaction(() => {
      const state = getMoneyState();
      appendMoneyAudit(state, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        branchId: 'ALL',
        deviceId: req.authDeviceId || actor.deviceId,
        action: 'BRANCH_DELETED',
        summary: `Purged demo sample data (${summary.removedDemoBranches} branches, ${summary.removedDemoUsers} demo staff, ${summary.removedDemoBusinesses} demo businesses)`,
        severity: 'WARNING',
      });
      saveMoneyState(state);
    });
    res.json({ ok: true, summary });
  });

  app.post('/api/admin/fresh-start', requireAuth, (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can reset transactions and balances.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      mode?: unknown;
    };
    const mode: 'MONEY_RESET' | 'FULL_RESET' =
      body.mode === 'FULL_RESET' ? 'FULL_RESET' : 'MONEY_RESET';

    const summary = freshStartWorkspace({
      actorUserId: actor.id,
      mode,
    });

    withDbTransaction(() => {
      const state = getMoneyState();
      appendMoneyAudit(state, {
        userId: actor.id,
        userName: actor.name,
        userRole: actor.role,
        branchId: 'ALL',
        deviceId: req.authDeviceId || actor.deviceId,
        action: 'SETTINGS_UPDATED',
        summary:
          mode === 'FULL_RESET'
            ? `Owner executed Full Fresh Start (000): cleared ${summary.clearedTransactions} transactions, ${summary.clearedSales} POS sales, and reset ${summary.resetBranches} branches to TZS 0`
            : `Owner reset Money Services to 000: cleared ${summary.clearedTransactions} transactions, ${summary.clearedAdjustments} float adjustments, and zeroed ${summary.resetBranches} branches`,
        severity: 'WARNING',
      });
      saveMoneyState(state);
    });

    res.json({ ok: true, mode, summary });
  });

  // Stage 3I: Lightweight Multi-Branch Revision Pulse
  app.get('/api/sync/pulse', requireAuth, (_req: AuthedRequest, res) => {
    res.json(getSyncVersions());
  });

  // Owner-only private seal key (never bundled in client code or exposed to public/staff)
  app.get('/api/owner/seal-secret', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({
        error: 'Code ya siri ya muhuri inapatikana kwa Owner pekee.',
      });
      return;
    }

    const rawDate = (process.env.AVALON_SEAL_SECRET_DATE || '13-06-1999').trim();
    const match = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(rawDate);
    const day = match ? Number(match[1]) : 13;
    const month = match ? Number(match[2]) : 6;
    const year = match ? Number(match[3]) : 1999;

    const toRoman = (num: number): string => {
      const pairs: Array<[number, string]> = [
        [1000, 'M'],
        [900, 'CM'],
        [500, 'D'],
        [400, 'CD'],
        [100, 'C'],
        [90, 'XC'],
        [50, 'L'],
        [40, 'XL'],
        [10, 'X'],
        [9, 'IX'],
        [5, 'V'],
        [4, 'IV'],
        [1, 'I'],
      ];
      let remaining = Math.max(1, Math.min(3999, Math.floor(num)));
      let out = '';
      for (const [val, sym] of pairs) {
        while (remaining >= val) {
          out += sym;
          remaining -= val;
        }
      }
      return out;
    };

    const dd = String(day).padStart(2, '0');
    const mm = String(month).padStart(2, '0');
    const romanYear = toRoman(year);
    const registrySerial = `AV·${dd}${mm}·${romanYear}`;
    const hexSignature = `${day.toString(16).toUpperCase().padStart(2, '0')}·${month
      .toString(16)
      .toUpperCase()
      .padStart(2, '0')}·${year.toString(16).toUpperCase().padStart(4, '0')}`;

    const seed = `AVALON:${dd}:${mm}:${year}`;
    let hash = 0x811c9dc5;
    for (let i = 0; i < seed.length; i += 1) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    const integrityTag = (hash >>> 0).toString(16).toUpperCase().slice(0, 4).padStart(4, '0');
    const authCode = `AV-${dd}${mm}-${romanYear}-${integrityTag}`;

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      registrySerial,
      hexSignature,
      integrityTag,
      authCode,
      outerNotches: year % 100,
      innerStuds: day,
      sideStars: month,
      noteSw:
        'Code hii ni siri ya Owner pekee. Risiti za wateja na toleo la umma havina code hii.',
      noteEn:
        'Owner-only private seal key. Public and customer WhatsApp receipts never display this code.',
    });
  });

  // Get role-scoped Money Services state
  app.get('/api/state', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (!hasMoneyModuleAccess(user)) {
      res.status(403).json({
        error: 'This employee account is assigned to Business Management / POS only.',
      });
      return;
    }
    res.json(filterStateForUser(user, getMoneyState()));
  });

  // Stage 3I: Bounded / Paginated Money Services Transactions Query
  app.get('/api/transactions', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (!hasMoneyModuleAccess(user)) {
      res.status(403).json({
        error: 'This employee account is assigned to Business Management / POS only.',
      });
      return;
    }
    const scoped = filterStateForUser(user, getMoneyState());
    const qBranch = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
    let filtered = scoped.transactions;
    if (qBranch && qBranch !== 'ALL') {
      filtered = filtered.filter((tx) => tx.branchId === qBranch);
    }

    const rawLimit = Number(req.query.limit);
    const rawOffset = Number(req.query.offset);
    const limit = Math.min(Math.max(Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 50, 1), 200);
    const offset = Math.max(Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0, 0);

    const totalCount = filtered.length;
    const transactions = filtered.slice(offset, offset + limit);
    const hasMore = offset + limit < totalCount;

    res.json({
      transactions,
      totalCount,
      limit,
      offset,
      hasMore,
    });
  });

  // Record a new Money Services transaction (validated & permission-checked on backend)
  app.post('/api/transactions', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (!hasMoneyModuleAccess(user)) {
      res.status(403).json({
        error: 'Business POS accounts cannot record Money Services transactions.',
      });
      return;
    }
    if (user.role === 'AUDITOR') {
      withDbTransaction(() => {
        const state = getMoneyState();
        logPermissionDenied(state, user, 'ALL', 'Attempted to create transaction');
        saveMoneyState(state);
      });
      res.status(403).json({
        error: 'Auditor accounts are strictly read-only.',
      });
      return;
    }

    const body = req.body as {
      branchId?: string;
      type?: TransactionType;
      provider?: ProviderId;
      destinationProvider?: ProviderId;
      amountTzs?: number;
      payoutCashTzs?: number;
      estimatedCommissionTzs?: number;
      status?: 'CONFIRMED' | 'PENDING' | 'FAILED';
      reference?: string;
      customerIdentifier?: string;
      notes?: string;
      idempotencyKey?: string;
    };

    const requestedBranchId = body.branchId || user.branchId || '';
    const enforcedBranchId =
      user.role === 'OWNER' ? requestedBranchId : user.branchId || '';

    if (user.role !== 'OWNER' && requestedBranchId !== user.branchId) {
      withDbTransaction(() => {
        const state = getMoneyState();
        logPermissionDenied(
          state,
          user,
          requestedBranchId,
          `Attempted transaction on unassigned branch ${requestedBranchId}`
        );
        saveMoneyState(state);
      });
      res.status(403).json({
        error: 'Access denied: cannot post transactions for another branch.',
      });
      return;
    }

    const type = body.type;
    const provider = body.provider;
    const rawAmount = Number(body.amountTzs);
    const amountTzs = Number.isFinite(rawAmount) ? Math.round(rawAmount) : NaN;
    const rawEstComm =
      body.estimatedCommissionTzs === undefined
        ? 0
        : Number(body.estimatedCommissionTzs);
    if (!Number.isFinite(rawEstComm) || rawEstComm < 0) {
      res.status(400).json({ error: 'Estimated commission must be a valid non-negative number.' });
      return;
    }
    const reference = normalizeRef(typeof body.reference === 'string' ? body.reference : '');
    const status = body.status ?? 'CONFIRMED';

    if (status !== 'CONFIRMED' && status !== 'PENDING' && status !== 'FAILED') {
      res.status(400).json({ error: 'Invalid transaction status. Must be CONFIRMED, PENDING, or FAILED.' });
      return;
    }

    if (!isRecordableTxType(type) || !isValidProviderId(provider)) {
      res.status(400).json({ error: 'Invalid transaction type or channel.' });
      return;
    }

    if (!Number.isFinite(amountTzs) || amountTzs <= 0) {
      res.status(400).json({ error: 'Amount must be greater than TZS 0.' });
      return;
    }

    if (reference.length < 4) {
      res
        .status(400)
        .json({ error: 'Transaction reference must be at least 4 characters.' });
      return;
    }

    if (hasSensitiveInput([reference, body.customerIdentifier, body.notes])) {
      res.status(400).json({
        error:
          'Security policy violation: never submit mobile money PINs, bank passwords, or OTPs.',
      });
      return;
    }

    if (!isProviderAllowedForType(provider, type)) {
      res.status(400).json({
        error: 'Selected channel is incompatible with transaction type.',
      });
      return;
    }

    if (type === 'FLOAT_TRANSFER') {
      if (
        !isValidProviderId(body.destinationProvider) ||
        body.destinationProvider === provider
      ) {
        res.status(400).json({
          error:
            'Provider/Bank Transfer requires a valid and different destination provider or bank account.',
        });
        return;
      }
    }

    let resolvedPayoutCashTzs: number | undefined;
    if (type === 'LIPA_CASHOUT') {
      const candidatePayout =
        body.payoutCashTzs !== undefined
          ? Math.round(Number(body.payoutCashTzs))
          : Math.max(1, amountTzs - Math.round(rawEstComm));
      if (!Number.isFinite(candidatePayout) || candidatePayout <= 0 || candidatePayout > amountTzs) {
        res.status(400).json({
          error: 'Cash payout for Lipa Namba Cash-Out must be greater than 0 and cannot exceed gross amount paid.',
        });
        return;
      }
      resolvedPayoutCashTzs = candidatePayout;
    }

    const estimatedCommissionTzs =
      type === 'FLOAT_TRANSFER'
        ? 0
        : type === 'LIPA_CASHOUT' && resolvedPayoutCashTzs !== undefined
        ? Math.max(0, amountTzs - resolvedPayoutCashTzs)
        : Math.round(rawEstComm);

    const canonicalIdempotencyKey = makeIdempotencyKey(
      enforcedBranchId,
      provider,
      reference
    );
    const suppliedIdempotencyKey =
      typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
        ? body.idempotencyKey.trim()
        : canonicalIdempotencyKey;

    try {
      const outcome = withDbTransaction(():
        | { ok: true; tx: Transaction }
        | { ok: false; status: number; message: string } => {
        const state = getMoneyState();
        const branch = state.branches.find((b) => b.id === enforcedBranchId);
        if (!branch) throw { status: 404, message: 'Branch not found.' };

        if (
          hasDuplicateRef(
            state,
            reference,
            provider,
            enforcedBranchId,
            suppliedIdempotencyKey
          )
        ) {
          appendMoneyAudit(state, {
            userId: user.id,
            userName: user.name,
            userRole: user.role,
            branchId: enforcedBranchId,
            deviceId: user.deviceId,
            action: 'DUPLICATE_PREVENTED',
            summary: `Backend blocked duplicate reference ${reference} (${PROVIDER_NAMES[provider]})`,
            severity: 'WARNING',
          });
          saveMoneyState(state);
          return {
            ok: false,
            status: 409,
            message: `Duplicate transaction blocked: Reference ${reference} already exists for ${PROVIDER_NAMES[provider]}.`,
          };
        }

        if (status === 'CONFIRMED') {
          const bal = computeBranchBalances(
            branch,
            state.transactions,
            state.floatAdjustments
          );
          const cashDelta = getCashImpact(type, amountTzs, undefined, resolvedPayoutCashTzs);
          if (bal.currentCashTzs + cashDelta < 0) {
            throw {
              status: 400,
              message: `Insufficient physical cash at ${branch.name}. Available: ${formatTzs(
                bal.currentCashTzs
              )}.`,
            };
          }

          const deltas = getTransactionProviderDeltas({
            type,
            provider,
            destinationProvider: body.destinationProvider,
            amountTzs,
          });
          for (const d of deltas) {
            if (bal.providers[d.provider].currentBalanceTzs + d.delta < 0) {
              throw {
                status: 400,
                message: `Insufficient ${PROVIDER_NAMES[d.provider]} balance at ${branch.name}. Available: ${formatTzs(
                  bal.providers[d.provider].currentBalanceTzs
                )}.`,
              };
            }
          }
        }

        const now = new Date().toISOString();
        const txRecord: Transaction = {
          id: makeId('tx'),
          idempotencyKey: suppliedIdempotencyKey,
          reference,
          branchId: enforcedBranchId,
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          deviceId: user.deviceId,
          type,
          provider,
          destinationProvider:
            type === 'FLOAT_TRANSFER' ? body.destinationProvider : undefined,
          amountTzs,
          payoutCashTzs: type === 'LIPA_CASHOUT' ? resolvedPayoutCashTzs : undefined,
          estimatedCommissionTzs,
          confirmedProfitTzs:
            status === 'CONFIRMED' && type === 'LIPA_CASHOUT'
              ? estimatedCommissionTzs
              : null,
          status,
          customerIdentifier:
            (typeof body.customerIdentifier === 'string'
              ? body.customerIdentifier.trim()
              : '') || 'Walk-in Customer',
          notes: typeof body.notes === 'string' ? body.notes.trim() : '',
          createdAt: now,
          confirmedAt: status === 'CONFIRMED' ? now : undefined,
          confirmedBy: status === 'CONFIRMED' ? user.name : undefined,
          syncStatus: 'SYNCED',
          syncedAt: now,
        };

        state.transactions = [txRecord, ...state.transactions];
        appendMoneyAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          branchId: enforcedBranchId,
          deviceId: user.deviceId,
          action:
            status === 'FAILED' ? 'TRANSACTION_FAILED' : 'TRANSACTION_RECORDED',
          summary:
            status === 'CONFIRMED'
              ? `Confirmed ${PROVIDER_NAMES[provider]}${
                  txRecord.destinationProvider
                    ? ` → ${PROVIDER_NAMES[txRecord.destinationProvider]}`
                    : ''
                } ${TRANSACTION_TYPE_LABELS[type]} of ${formatTzs(amountTzs)} (Ref: ${reference})`
              : `Recorded ${status} ${PROVIDER_NAMES[provider]} ${TRANSACTION_TYPE_LABELS[type]} of ${formatTzs(
                  amountTzs
                )} (Ref: ${reference}) — balances unchanged`,
          severity: status === 'CONFIRMED' ? 'INFO' : 'WARNING',
        });

        saveMoneyState(state);
        return { ok: true, tx: txRecord };
      });
      if (!outcome.ok) {
        res.status(outcome.status).json({ error: outcome.message });
        return;
      }
      res.status(201).json({ transaction: outcome.tx });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Transaction rejected.' });
    }
  });

  // Sync offline queue (deduplicates, validates permissions & balances, never silently drops)
  app.post('/api/sync', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (!hasMoneyModuleAccess(user)) {
      res.status(403).json({ error: 'Business POS accounts cannot sync Money Services queue.' });
      return;
    }
    if (user.role === 'AUDITOR') {
      withDbTransaction(() => {
        const state = getMoneyState();
        logPermissionDenied(state, user, 'ALL', 'Attempted offline queue sync');
        saveMoneyState(state);
      });
      res.status(403).json({ error: 'Auditor accounts are read-only.' });
      return;
    }

    const body = req.body as { queue?: Transaction[] };
    const queue = Array.isArray(body.queue) ? body.queue : [];

    const payload = withDbTransaction(() => {
      const state = getMoneyState();
      const storedUsers = getStoredUsers();
      const results: Array<{
        id: string;
        idempotencyKey: string;
        outcome: 'SYNCED' | 'ALREADY_SYNCED' | 'SYNC_FAILED';
        error?: string;
        transaction?: Transaction;
      }> = [];

      const now = new Date().toISOString();

      for (const item of queue) {
        if (!item || typeof item !== 'object') {
          continue;
        }
        const itemId = typeof item.id === 'string' && item.id ? item.id : makeId('sync');
        const targetBranchId =
          user.role === 'OWNER'
            ? item.branchId || ''
            : user.branchId || item.branchId || '';

        if (user.role !== 'OWNER' && item.branchId !== user.branchId) {
          results.push({
            id: itemId,
            idempotencyKey: item.idempotencyKey || '',
            outcome: 'SYNC_FAILED',
            error: 'Branch permission mismatch during sync.',
          });
          continue;
        }

        if (user.role === 'CASHIER' && item.userId !== user.id) {
          results.push({
            id: itemId,
            idempotencyKey: item.idempotencyKey || '',
            outcome: 'SYNC_FAILED',
            error: 'Cashier can only sync entries created by their own account.',
          });
          continue;
        }

        if (!isRecordableTxType(item.type) || !isValidProviderId(item.provider)) {
          results.push({
            id: itemId,
            idempotencyKey: item.idempotencyKey || '',
            outcome: 'SYNC_FAILED',
            error: 'Invalid transaction type or channel in offline queue item.',
          });
          continue;
        }

        if (!isProviderAllowedForType(item.provider, item.type)) {
          results.push({
            id: itemId,
            idempotencyKey: item.idempotencyKey || '',
            outcome: 'SYNC_FAILED',
            error: 'Selected channel is incompatible with transaction type.',
          });
          continue;
        }

        if (
          item.type === 'FLOAT_TRANSFER' &&
          (!isValidProviderId(item.destinationProvider) ||
            item.destinationProvider === item.provider)
        ) {
          results.push({
            id: itemId,
            idempotencyKey: item.idempotencyKey || '',
            outcome: 'SYNC_FAILED',
            error: 'Float transfer requires a valid and distinct destination channel.',
          });
          continue;
        }

        const normRef = normalizeRef(
          typeof item.reference === 'string' ? item.reference : ''
        );
        if (normRef.length < 4) {
          results.push({
            id: itemId,
            idempotencyKey: item.idempotencyKey || '',
            outcome: 'SYNC_FAILED',
            error: 'Transaction reference must be at least 4 characters.',
          });
          continue;
        }

        const syncAmount = Number(item.amountTzs);
        if (!Number.isFinite(syncAmount) || syncAmount <= 0) {
          results.push({
            id: itemId,
            idempotencyKey: item.idempotencyKey || '',
            outcome: 'SYNC_FAILED',
            error: 'Amount must be greater than TZS 0.',
          });
          continue;
        }
        const roundedAmount = Math.round(syncAmount);

        const rawComm =
          item.estimatedCommissionTzs === undefined
            ? 0
            : Number(item.estimatedCommissionTzs);
        if (!Number.isFinite(rawComm) || rawComm < 0) {
          results.push({
            id: itemId,
            idempotencyKey: item.idempotencyKey || '',
            outcome: 'SYNC_FAILED',
            error: 'Estimated commission must be a valid non-negative number.',
          });
          continue;
        }
        const syncPayoutCash =
          item.type === 'LIPA_CASHOUT'
            ? item.payoutCashTzs !== undefined && Number.isFinite(Number(item.payoutCashTzs)) && Number(item.payoutCashTzs) > 0
              ? Math.min(roundedAmount, Math.round(Number(item.payoutCashTzs)))
              : Math.max(1, roundedAmount - Math.round(rawComm))
            : undefined;
        const syncCommission =
          item.type === 'FLOAT_TRANSFER'
            ? 0
            : item.type === 'LIPA_CASHOUT' && syncPayoutCash !== undefined
            ? Math.max(0, roundedAmount - syncPayoutCash)
            : Math.round(rawComm);

        const canonicalKey = makeIdempotencyKey(
          targetBranchId,
          item.provider,
          normRef
        );
        const itemIdemKey =
          typeof item.idempotencyKey === 'string' && item.idempotencyKey.trim()
            ? item.idempotencyKey.trim()
            : canonicalKey;

        const existing = state.transactions.find(
          (t) => t.idempotencyKey === itemIdemKey
        );
        if (existing) {
          results.push({
            id: itemId,
            idempotencyKey: itemIdemKey,
            outcome: 'ALREADY_SYNCED',
            transaction: existing,
          });
          continue;
        }

        if (hasDuplicateRef(state, normRef, item.provider, targetBranchId, itemIdemKey)) {
          results.push({
            id: itemId,
            idempotencyKey: itemIdemKey,
            outcome: 'SYNC_FAILED',
            error: `Duplicate reference ${normRef} already exists on server.`,
          });
          appendMoneyAudit(state, {
            userId: user.id,
            userName: user.name,
            userRole: user.role,
            branchId: targetBranchId,
            deviceId: user.deviceId,
            action: 'DUPLICATE_PREVENTED',
            summary: `Sync rejected duplicate reference ${normRef} (${PROVIDER_NAMES[item.provider]})`,
            severity: 'WARNING',
          });
          continue;
        }

        if (
          hasSensitiveInput([
            normRef,
            item.customerIdentifier,
            item.notes,
          ])
        ) {
          results.push({
            id: itemId,
            idempotencyKey: itemIdemKey,
            outcome: 'SYNC_FAILED',
            error: 'Security policy violation: sensitive credential keyword detected.',
          });
          continue;
        }

        const branch = state.branches.find((b) => b.id === targetBranchId);
        if (!branch) {
          results.push({
            id: itemId,
            idempotencyKey: itemIdemKey,
            outcome: 'SYNC_FAILED',
            error: 'Branch not found.',
          });
          continue;
        }

        const targetStatus: 'CONFIRMED' | 'FAILED' =
          item.status === 'FAILED' ? 'FAILED' : 'CONFIRMED';

        if (targetStatus === 'CONFIRMED') {
          const bal = computeBranchBalances(
            branch,
            state.transactions,
            state.floatAdjustments
          );
          const cashDelta = getCashImpact(item.type, roundedAmount, undefined, syncPayoutCash);
          if (bal.currentCashTzs + cashDelta < 0) {
            results.push({
              id: itemId,
              idempotencyKey: itemIdemKey,
              outcome: 'SYNC_FAILED',
              error: `Insufficient cash (${formatTzs(bal.currentCashTzs)}) at ${branch.name} during sync.`,
            });
            appendMoneyAudit(state, {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              branchId: targetBranchId,
              deviceId: user.deviceId,
              action: 'SYNC_FAILED',
              summary: `Sync failed for offline Ref ${normRef}: insufficient physical cash`,
              severity: 'WARNING',
            });
            continue;
          }

          const deltas = getTransactionProviderDeltas({
            type: item.type,
            provider: item.provider,
            destinationProvider: item.destinationProvider,
            amountTzs: roundedAmount,
          });
          const lowChannel = deltas.find(
            (d) => bal.providers[d.provider].currentBalanceTzs + d.delta < 0
          );
          if (lowChannel) {
            results.push({
              id: itemId,
              idempotencyKey: itemIdemKey,
              outcome: 'SYNC_FAILED',
              error: `Insufficient ${PROVIDER_NAMES[lowChannel.provider]} balance during sync.`,
            });
            appendMoneyAudit(state, {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              branchId: targetBranchId,
              deviceId: user.deviceId,
              action: 'SYNC_FAILED',
              summary: `Sync failed for offline Ref ${normRef}: insufficient ${PROVIDER_NAMES[lowChannel.provider]} balance`,
              severity: 'WARNING',
            });
            continue;
          }
        }

        const creatorRecord =
          storedUsers.find((u) => u.profile.id === item.userId)?.profile || user;

        const syncedTx: Transaction = {
          id: itemId,
          idempotencyKey: itemIdemKey,
          reference: normRef,
          branchId: targetBranchId,
          userId: creatorRecord.id,
          userName: creatorRecord.name,
          userRole: creatorRecord.role,
          deviceId: creatorRecord.deviceId,
          type: item.type,
          provider: item.provider,
          destinationProvider:
            item.type === 'FLOAT_TRANSFER' ? item.destinationProvider : undefined,
          amountTzs: roundedAmount,
          payoutCashTzs: item.type === 'LIPA_CASHOUT' ? syncPayoutCash : undefined,
          estimatedCommissionTzs: syncCommission,
          confirmedProfitTzs:
            targetStatus === 'CONFIRMED' && item.type === 'LIPA_CASHOUT'
              ? syncCommission
              : null,
          status: targetStatus,
          customerIdentifier:
            (typeof item.customerIdentifier === 'string'
              ? item.customerIdentifier.trim()
              : '') || 'Walk-in Customer',
          notes: typeof item.notes === 'string' ? item.notes.trim() : '',
          createdAt:
            typeof item.createdAt === 'string' && !Number.isNaN(Date.parse(item.createdAt))
              ? item.createdAt
              : now,
          confirmedAt: targetStatus === 'FAILED' ? undefined : now,
          confirmedBy: targetStatus === 'FAILED' ? undefined : user.name,
          syncStatus: 'SYNCED',
          syncedAt: now,
          syncError: undefined,
        };
        state.transactions = [syncedTx, ...state.transactions];
        results.push({
          id: itemId,
          idempotencyKey: itemIdemKey,
          outcome: 'SYNCED',
          transaction: syncedTx,
        });
      }

      const syncedCount = results.filter((r) => r.outcome === 'SYNCED').length;
      const failedCount = results.filter((r) => r.outcome === 'SYNC_FAILED').length;
      state.lastSimulatedSyncAt = now;

      if (queue.length > 0) {
        appendMoneyAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          branchId: user.branchId || 'ALL',
          deviceId: user.deviceId,
          action: 'OFFLINE_SYNC',
          summary: `Offline sync processed ${queue.length} item(s): ${syncedCount} synced, ${failedCount} sync failed`,
          severity: failedCount > 0 ? 'WARNING' : 'INFO',
        });
      }

      saveMoneyState(state);
      return {
        results,
        state: filterStateForUser(user, state),
      };
    });

    res.json(payload);
  });

  // Confirm or fail a PENDING transaction (Owner & Manager only)
  app.post(
    '/api/transactions/:id/status',
    requireAuth,
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      if (!hasMoneyModuleAccess(user) || (user.role !== 'OWNER' && user.role !== 'MANAGER')) {
        withDbTransaction(() => {
          const state = getMoneyState();
          logPermissionDenied(
            state,
            user,
            user.branchId || 'ALL',
            `Attempted status change on tx ${req.params.id}`
          );
          saveMoneyState(state);
        });
        res.status(403).json({
          error: 'Only Owner or Branch Manager can confirm or fail pending transactions.',
        });
        return;
      }

      const nextStatus = (req.body as { status?: 'CONFIRMED' | 'FAILED' }).status;
      if (nextStatus !== 'CONFIRMED' && nextStatus !== 'FAILED') {
        res.status(400).json({ error: 'Invalid target status.' });
        return;
      }

      try {
        const outcome = withDbTransaction(():
          | { ok: true }
          | { ok: false; status: number; message: string } => {
          const state = getMoneyState();
          const tx = state.transactions.find((t) => t.id === req.params.id);
          if (!tx) throw { status: 404, message: 'Transaction not found.' };
          if (user.role === 'MANAGER' && tx.branchId !== user.branchId) {
            logPermissionDenied(state, user, tx.branchId, `Cross-branch status change on ${tx.reference}`);
            saveMoneyState(state);
            return { ok: false, status: 403, message: 'Cannot modify another branch.' };
          }
          if (tx.status !== 'PENDING') {
            throw {
              status: 400,
              message: `Transaction ${tx.reference} is ${tx.status}. Only PENDING entries can be transitioned.`,
            };
          }

          if (nextStatus === 'CONFIRMED') {
            const branch = state.branches.find((b) => b.id === tx.branchId);
            if (!branch) throw { status: 404, message: 'Branch not found.' };
            const bal = computeBranchBalances(
              branch,
              state.transactions,
              state.floatAdjustments
            );
            if (bal.currentCashTzs + getCashImpact(tx.type, tx.amountTzs, undefined, tx.payoutCashTzs) < 0) {
              throw {
                status: 400,
                message: `Cannot confirm ${tx.reference}: insufficient physical cash.`,
              };
            }
            const deltas = getTransactionProviderDeltas(tx);
            for (const d of deltas) {
              if (bal.providers[d.provider].currentBalanceTzs + d.delta < 0) {
                throw {
                  status: 400,
                  message: `Cannot confirm ${tx.reference}: insufficient ${PROVIDER_NAMES[d.provider]} balance.`,
                };
              }
            }
          }

          const now = new Date().toISOString();
          state.transactions = state.transactions.map((item) =>
            item.id === tx.id
              ? {
                  ...item,
                  status: nextStatus,
                  confirmedProfitTzs:
                    nextStatus === 'CONFIRMED' && item.type === 'LIPA_CASHOUT'
                      ? item.estimatedCommissionTzs
                      : item.confirmedProfitTzs,
                  confirmedAt: nextStatus === 'CONFIRMED' ? now : undefined,
                  confirmedBy: nextStatus === 'CONFIRMED' ? user.name : undefined,
                }
              : item
          );

          appendMoneyAudit(state, {
            userId: user.id,
            userName: user.name,
            userRole: user.role,
            branchId: tx.branchId,
            deviceId: user.deviceId,
            action:
              nextStatus === 'CONFIRMED'
                ? 'TRANSACTION_CONFIRMED'
                : 'TRANSACTION_FAILED',
            summary:
              nextStatus === 'CONFIRMED'
                ? `Confirmed pending ${tx.reference} (${PROVIDER_NAMES[tx.provider]})`
                : `Marked pending ${tx.reference} FAILED — balances unchanged`,
            severity: nextStatus === 'CONFIRMED' ? 'INFO' : 'WARNING',
          });

          saveMoneyState(state);
          return { ok: true };
        });
        if (!outcome.ok) {
          res.status(outcome.status).json({ error: outcome.message });
          return;
        }
        res.json({ ok: true });
      } catch (err: unknown) {
        const e = err as { status?: number; message?: string };
        res.status(e.status || 400).json({ error: e.message || 'Status update failed.' });
      }
    }
  );

  // Edit non-financial note only (never alters amounts or deletes)
  app.patch(
    '/api/transactions/:id/note',
    requireAuth,
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      if (!hasMoneyModuleAccess(user) || user.role === 'AUDITOR') {
        withDbTransaction(() => {
          const state = getMoneyState();
          logPermissionDenied(state, user, 'ALL', `Attempted note edit on ${req.params.id}`);
          saveMoneyState(state);
        });
        res.status(403).json({ error: 'Auditor accounts are read-only.' });
        return;
      }

      const note = asStr((req.body as { notes?: unknown })?.notes).trim();
      if (hasSensitiveInput([note])) {
        res.status(400).json({
          error: 'Security policy violation: never store PINs, passwords, or OTPs.',
        });
        return;
      }

      try {
        withDbTransaction(() => {
          const state = getMoneyState();
          const tx = state.transactions.find((t) => t.id === req.params.id);
          if (!tx) throw { status: 404, message: 'Transaction not found.' };
          if (user.role === 'MANAGER' && tx.branchId !== user.branchId) {
            throw { status: 403, message: 'Cannot edit another branch.' };
          }
          if (
            user.role === 'CASHIER' &&
            (tx.userId !== user.id || tx.status !== 'PENDING')
          ) {
            throw {
              status: 403,
              message: 'Cashiers can only edit notes on their own pending transactions.',
            };
          }

          const now = new Date().toISOString();
          state.transactions = state.transactions.map((item) =>
            item.id === tx.id
              ? { ...item, notes: note, editedAt: now, editedBy: user.name }
              : item
          );

          appendMoneyAudit(state, {
            userId: user.id,
            userName: user.name,
            userRole: user.role,
            branchId: tx.branchId,
            deviceId: user.deviceId,
            action: 'TRANSACTION_EDITED',
            summary: `Updated note on ${tx.reference}: "${note || 'Cleared'}"`,
            severity: 'INFO',
          });

          saveMoneyState(state);
        });
        res.json({ ok: true });
      } catch (err: unknown) {
        const e = err as { status?: number; message?: string };
        res.status(e.status || 400).json({ error: e.message || 'Note update failed.' });
      }
    }
  );

  // Reverse a CONFIRMED transaction via immutable Reversal Entry (never deletes)
  app.post(
    '/api/transactions/:id/reverse',
    requireAuth,
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      if (!hasMoneyModuleAccess(user) || (user.role !== 'OWNER' && user.role !== 'MANAGER')) {
        withDbTransaction(() => {
          const state = getMoneyState();
          logPermissionDenied(
            state,
            user,
            user.branchId || 'ALL',
            `Attempted reversal on ${req.params.id}`
          );
          saveMoneyState(state);
        });
        res.status(403).json({
          error: 'Only Owner or Branch Manager can issue transaction reversals.',
        });
        return;
      }

      const reason = (typeof (req.body as { reason?: string }).reason === 'string'
        ? (req.body as { reason?: string }).reason!
        : ''
      ).trim();
      if (reason.length < 5) {
        res.status(400).json({
          error: 'A reversal explanation (at least 5 characters) is required.',
        });
        return;
      }
      if (hasSensitiveInput([reason])) {
        res.status(400).json({
          error: 'Security policy violation: never store PINs, passwords, or OTPs.',
        });
        return;
      }

      try {
        const outcome = withDbTransaction(():
          | { ok: true; rev: Transaction }
          | { ok: false; status: number; message: string } => {
          const state = getMoneyState();
          const tx = state.transactions.find((t) => t.id === req.params.id);
          if (!tx) throw { status: 404, message: 'Transaction not found.' };
          if (user.role === 'MANAGER' && tx.branchId !== user.branchId) {
            logPermissionDenied(state, user, tx.branchId, `Cross-branch reversal on ${tx.reference}`);
            saveMoneyState(state);
            return { ok: false, status: 403, message: 'Cannot reverse another branch transaction.' };
          }
          if (tx.status !== 'CONFIRMED' || tx.type === 'REVERSAL') {
            throw {
              status: 400,
              message: 'Only active CONFIRMED non-reversal transactions can be reversed.',
            };
          }
          if (state.transactions.some((t) => t.reversesTxId === tx.id)) {
            throw {
              status: 409,
              message: `Transaction ${tx.reference} already has a reversal entry.`,
            };
          }
          const branch = state.branches.find((b) => b.id === tx.branchId);
          if (!branch) throw { status: 404, message: 'Branch not found.' };

          const now = new Date().toISOString();
          const reversalRef = `REV-${tx.reference}`;
          const rev: Transaction = {
            id: makeId('tx-rev'),
            idempotencyKey: makeIdempotencyKey(tx.branchId, tx.provider, reversalRef),
            reference: reversalRef,
            branchId: tx.branchId,
            userId: user.id,
            userName: user.name,
            userRole: user.role,
            deviceId: user.deviceId,
            type: 'REVERSAL',
            provider: tx.provider,
            destinationProvider: tx.destinationProvider,
            reversedOriginalType: tx.type,
            reversesTxId: tx.id,
            reversesReference: tx.reference,
            reversalReason: reason,
            amountTzs: tx.amountTzs,
            payoutCashTzs: tx.payoutCashTzs,
            estimatedCommissionTzs: 0,
            confirmedProfitTzs: null,
            status: 'CONFIRMED',
            customerIdentifier: tx.customerIdentifier,
            notes: `Reversal of ${tx.reference}: ${reason}`,
            createdAt: now,
            confirmedAt: now,
            confirmedBy: user.name,
            syncStatus: 'SYNCED',
            syncedAt: now,
          };

          const bal = computeBranchBalances(
            branch,
            state.transactions,
            state.floatAdjustments
          );
          const revCashDelta = getCashImpact('REVERSAL', rev.amountTzs, tx.type, tx.payoutCashTzs);
          if (bal.currentCashTzs + revCashDelta < 0) {
            throw {
              status: 400,
              message: `Cannot reverse ${tx.reference}: physical cash drawer would drop below TZS 0.`,
            };
          }
          for (const d of getTransactionProviderDeltas(rev)) {
            if (bal.providers[d.provider].currentBalanceTzs + d.delta < 0) {
              throw {
                status: 400,
                message: `Cannot reverse ${tx.reference}: ${PROVIDER_NAMES[d.provider]} balance would drop below TZS 0.`,
              };
            }
          }

          state.transactions = [
            rev,
            ...state.transactions.map((item) =>
              item.id === tx.id
                ? {
                    ...item,
                    status: 'REVERSED' as const,
                    reversedAt: now,
                    reversedBy: user.name,
                    reversalReason: reason,
                    confirmedProfitTzs: null,
                  }
                : item
            ),
          ];

          appendMoneyAudit(state, {
            userId: user.id,
            userName: user.name,
            userRole: user.role,
            branchId: tx.branchId,
            deviceId: user.deviceId,
            action: 'TRANSACTION_REVERSED',
            summary: `Reversed ${tx.reference} via ${reversalRef} (${formatTzs(
              tx.amountTzs
            )}) · Reason: ${reason}`,
            severity: 'WARNING',
          });

          saveMoneyState(state);
          return { ok: true, rev };
        });
        if (!outcome.ok) {
          res.status(outcome.status).json({ error: outcome.message });
          return;
        }
        if (user.role !== 'OWNER') {
          void triggerSecurityAlert({
            incidentType: 'SENSITIVE_DATA_TAMPER_OR_DELETE',
            severity: 'WARNING',
            blocked: false,
            actor: user,
            req,
            branchId: outcome.rev.branchId,
            summary: `${user.name} (${user.role}) amefanya Reversal ya muamala ${outcome.rev.reversesReference || outcome.rev.reference} (${formatTzs(outcome.rev.amountTzs)}). Sababu: ${reason}`,
          });
        }
        res.status(201).json({ reversal: outcome.rev });
      } catch (err: unknown) {
        const e = err as { status?: number; message?: string };
        res.status(e.status || 400).json({ error: e.message || 'Reversal failed.' });
      }
    }
  );

  // Permanent transaction deletion (strictly Owner only, audited with snapshot)
  app.delete('/api/transactions/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      withDbTransaction(() => {
        const state = getMoneyState();
        logPermissionDenied(
          state,
          user,
          user.branchId || 'ALL',
          `Attempted permanent deletion of transaction ${req.params.id}`
        );
        saveMoneyState(state);
      });
      res.status(403).json({
        error: 'Ni Owner pekee anayeweza kufuta muamala. Wafanyakazi watumie Reversal ikihitajika.',
      });
      return;
    }

    const txId = asStr(req.params.id).trim();
    if (!txId) {
      res.status(400).json({ error: 'Transaction ID is required.' });
      return;
    }

    try {
      const deleted = withDbTransaction(() => {
        const state = getMoneyState();
        const target = state.transactions.find((t) => t.id === txId);
        if (!target) {
          throw { status: 404, message: 'Transaction not found.' };
        }
        state.transactions = state.transactions.filter((t) => t.id !== txId);
        appendMoneyAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          branchId: target.branchId,
          deviceId: user.deviceId,
          action: 'TRANSACTION_REVERSED',
          summary: `Owner deleted transaction ${target.reference} (${target.provider} ${target.type} ${formatTzs(target.amountTzs)}, comm=${target.confirmedProfitTzs ?? target.estimatedCommissionTzs})`,
          severity: 'WARNING',
        });
        saveMoneyState(state);
        return target;
      });
      res.json({ ok: true, deletedId: deleted.id });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Transaction deletion failed.' });
    }
  });

  app.post('/api/transactions/bulk-delete', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      withDbTransaction(() => {
        const state = getMoneyState();
        logPermissionDenied(
          state,
          user,
          user.branchId || 'ALL',
          'Attempted bulk permanent deletion of transactions'
        );
        saveMoneyState(state);
      });
      res.status(403).json({
        error: 'Ni Owner pekee anayeweza kufuta miamala kwa jumla.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as { ids?: unknown };
    const rawIds = Array.isArray(body.ids) ? body.ids : [];
    const idSet = new Set(
      rawIds
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0 && x.length <= 120)
        .map((x) => x.trim())
        .slice(0, 500)
    );
    if (idSet.size === 0) {
      res.status(400).json({ error: 'Chagua muamala angalau mmoja wa kufuta.' });
      return;
    }

    try {
      const result = withDbTransaction(() => {
        const state = getMoneyState();
        const targets = state.transactions.filter((t) => idSet.has(t.id));
        if (targets.length === 0) {
          throw { status: 404, message: 'Hakuna muamala uliopatikana wa kufuta.' };
        }
        const removedSet = new Set(targets.map((t) => t.id));
        state.transactions = state.transactions.filter((t) => !removedSet.has(t.id));
        const sampleRefs = targets.slice(0, 5).map((t) => t.reference).join(', ');
        appendMoneyAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          branchId: 'ALL',
          deviceId: user.deviceId,
          action: 'TRANSACTION_REVERSED',
          summary: `Owner bulk-deleted ${targets.length} transaction(s) (${sampleRefs}${targets.length > 5 ? ', ...' : ''})`,
          severity: 'WARNING',
        });
        saveMoneyState(state);
        return { deletedIds: targets.map((t) => t.id) };
      });
      res.json({ ok: true, deletedCount: result.deletedIds.length, deletedIds: result.deletedIds });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Bulk transaction deletion failed.' });
    }
  });

  // Float / Vault adjustments (Owner & Manager only)
  app.post('/api/floats/adjust', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (!hasMoneyModuleAccess(user) || (user.role !== 'OWNER' && user.role !== 'MANAGER')) {
      withDbTransaction(() => {
        const state = getMoneyState();
        logPermissionDenied(state, user, user.branchId || 'ALL', 'Attempted float adjustment');
        saveMoneyState(state);
      });
      res.status(403).json({
        error: 'Only Owner or Branch Manager can post float adjustments.',
      });
      return;
    }

    const body = req.body as {
      branchId?: string;
      target?: ProviderId | 'CASH_VAULT';
      direction?: 'TOP_UP' | 'REDUCE';
      amountTzs?: number;
      reference?: string;
      notes?: string;
    };

    const targetBranchId =
      user.role === 'OWNER' ? body.branchId || '' : user.branchId || '';
    if (user.role === 'MANAGER' && body.branchId && body.branchId !== user.branchId) {
      res.status(403).json({ error: 'Cannot adjust another branch.' });
      return;
    }

    const rawAmount = Number(body.amountTzs);
    if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
      res.status(400).json({ error: 'Adjustment amount must be a valid number exceeding TZS 0.' });
      return;
    }
    const amountTzs = Math.round(rawAmount);

    const target = body.target ?? 'CASH_VAULT';
    if (target !== 'CASH_VAULT' && !isValidProviderId(target)) {
      res.status(400).json({ error: 'Invalid float adjustment channel target.' });
      return;
    }
    const direction = body.direction ?? 'TOP_UP';
    if (direction !== 'TOP_UP' && direction !== 'REDUCE') {
      res.status(400).json({ error: 'Invalid adjustment direction. Must be TOP_UP or REDUCE.' });
      return;
    }
    if (hasSensitiveInput([body.reference, body.notes])) {
      res.status(400).json({
        error: 'Security policy violation: never store PINs, passwords, or OTPs.',
      });
      return;
    }

    const signed = direction === 'TOP_UP' ? amountTzs : -amountTzs;

    try {
      withDbTransaction(() => {
        const state = getMoneyState();
        const branch = state.branches.find((b) => b.id === targetBranchId);
        if (!branch) throw { status: 404, message: 'Branch not found.' };

        const bal = computeBranchBalances(
          branch,
          state.transactions,
          state.floatAdjustments
        );
        if (target === 'CASH_VAULT' && bal.currentCashTzs + signed < 0) {
          throw { status: 400, message: 'Cannot reduce physical cash below TZS 0.' };
        }
        if (
          target !== 'CASH_VAULT' &&
          bal.providers[target].currentBalanceTzs + signed < 0
        ) {
          throw {
            status: 400,
            message: `Cannot reduce ${PROVIDER_NAMES[target]} balance below TZS 0.`,
          };
        }

        const ref =
          normalizeRef(typeof body.reference === 'string' ? body.reference : '') ||
          `ADJ-${Math.floor(1000 + Math.random() * 8999)}`;
        const now = new Date().toISOString();

        state.floatAdjustments = [
          {
            id: makeId('adj'),
            branchId: targetBranchId,
            target,
            direction,
            amountTzs,
            reference: ref,
            recordedBy: user.name,
            deviceId: user.deviceId,
            createdAt: now,
            notes:
              (typeof body.notes === 'string' ? body.notes.trim() : '') ||
              'Super-agent rebalance',
          },
          ...state.floatAdjustments,
        ];

        appendMoneyAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          branchId: targetBranchId,
          deviceId: user.deviceId,
          action: 'FLOAT_ADJUSTMENT',
          summary: `${direction === 'TOP_UP' ? 'Topped up' : 'Swept'} ${
            target === 'CASH_VAULT' ? 'Physical Cash' : PROVIDER_NAMES[target]
          } by ${formatTzs(amountTzs)} (Ref: ${ref})`,
          severity: 'INFO',
        });

        saveMoneyState(state);
      });
      res.status(201).json({ ok: true });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Adjustment failed.' });
    }
  });

  // Delete float adjustment (strictly Owner only, audited)
  app.delete('/api/floats/adjustments/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta rekodi ya marekebisho ya float.' });
      return;
    }
    const adjId = asStr(req.params.id).trim();
    try {
      const deleted = withDbTransaction(() => {
        const state = getMoneyState();
        const target = state.floatAdjustments.find((a) => a.id === adjId);
        if (!target) throw { status: 404, message: 'Float adjustment not found.' };
        state.floatAdjustments = state.floatAdjustments.filter((a) => a.id !== adjId);
        appendMoneyAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          branchId: target.branchId,
          deviceId: user.deviceId,
          action: 'FLOAT_ADJUSTMENT',
          summary: `Owner deleted float adjustment ${target.id} (${target.target} ${formatTzs(target.amountTzs)})`,
          severity: 'WARNING',
        });
        saveMoneyState(state);
        return target;
      });
      res.json({ ok: true, deletedId: deleted.id });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Delete failed.' });
    }
  });

  // Save full multi-channel reconciliation record (requires explanation if difference != 0)
  app.post('/api/reconciliations', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (
      !hasMoneyModuleAccess(user) ||
      (user.role !== 'OWNER' && user.role !== 'MANAGER' && user.role !== 'CASHIER')
    ) {
      withDbTransaction(() => {
        const state = getMoneyState();
        logPermissionDenied(state, user, user.branchId || 'ALL', 'Attempted reconciliation submission');
        saveMoneyState(state);
      });
      res.status(403).json({
        error: 'Only Owner, Branch Manager, or Cashier attendant can submit daily closing reconciliations.',
      });
      return;
    }

    const body = req.body as {
      branchId?: string;
      actualCashTzs?: number;
      actualChannels?: Record<ProviderId, number>;
      explanation?: string;
    };

    const branchId =
      user.role === 'OWNER' ? body.branchId || '' : user.branchId || '';
    if (user.role !== 'OWNER' && body.branchId && body.branchId !== user.branchId) {
      withDbTransaction(() => {
        const state = getMoneyState();
        logPermissionDenied(state, user, body.branchId!, `Cross-branch reconciliation attempt on ${body.branchId}`);
        saveMoneyState(state);
      });
      res.status(403).json({ error: 'Cannot reconcile another branch.' });
      return;
    }

    const explanation = (typeof body.explanation === 'string' ? body.explanation : '').trim();
    if (hasSensitiveInput([explanation])) {
      res.status(400).json({
        error: 'Security policy violation: never store PINs, passwords, or OTPs.',
      });
      return;
    }

    try {
      const record = withDbTransaction(() => {
        const state = getMoneyState();
        const branch = state.branches.find((b) => b.id === branchId);
        if (!branch) throw { status: 404, message: 'Branch not found.' };

        const bal = computeBranchBalances(
          branch,
          state.transactions,
          state.floatAdjustments
        );

        const rawActualCash =
          body.actualCashTzs === undefined ? bal.currentCashTzs : Number(body.actualCashTzs);
        if (!Number.isFinite(rawActualCash) || rawActualCash < 0) {
          throw { status: 400, message: 'Actual cash amount must be a valid non-negative number.' };
        }
        const actualCashTzs = Math.round(rawActualCash);
        const cashDifferenceTzs = actualCashTzs - bal.currentCashTzs;

        const channelBreakdown = {} as Record<ProviderId, ReconciliationChannelLine>;
        let actualMobileFloatTzs = 0;
        let actualBankBalanceTzs = 0;

        for (const pid of ALL_PROVIDER_IDS) {
          const expected = bal.providers[pid].currentBalanceTzs;
          const supplied = body.actualChannels?.[pid];
          const rawActual = supplied === undefined ? expected : Number(supplied);
          if (!Number.isFinite(rawActual) || rawActual < 0) {
            throw {
              status: 400,
              message: `Actual balance for ${PROVIDER_NAMES[pid]} must be a valid non-negative number.`,
            };
          }
          const actual = Math.round(rawActual);
          channelBreakdown[pid] = {
            expectedTzs: expected,
            actualTzs: actual,
            differenceTzs: actual - expected,
          };
          if (MOBILE_MONEY_PROVIDERS.includes(pid)) {
            actualMobileFloatTzs += actual;
          }
          if (BANK_AGENCY_PROVIDERS.includes(pid)) {
            actualBankBalanceTzs += actual;
          }
        }

        const mobileFloatDifferenceTzs =
          actualMobileFloatTzs - bal.totalMobileFloatTzs;
        const bankDifferenceTzs = actualBankBalanceTzs - bal.totalBankBalanceTzs;
        const totalDifferenceTzs =
          cashDifferenceTzs + mobileFloatDifferenceTzs + bankDifferenceTzs;

        if (totalDifferenceTzs !== 0 && explanation.length < 6) {
          throw {
            status: 400,
            message:
              'An explanation (at least 6 characters) is required whenever there is a cash, mobile float, or bank difference.',
          };
        }

        const status: ReconciliationRecord['status'] =
          totalDifferenceTzs === 0
            ? 'BALANCED'
            : totalDifferenceTzs < 0
            ? 'SHORTAGE'
            : 'EXCESS';

        const rec: ReconciliationRecord = {
          id: makeId('rec'),
          branchId,
          createdAt: new Date().toISOString(),
          recordedBy: user.name,
          userRole: user.role,
          deviceId: user.deviceId,
          openingCashTzs: bal.openingCashTzs,
          expectedClosingCashTzs: bal.currentCashTzs,
          actualCashTzs,
          cashDifferenceTzs,
          expectedMobileFloatTzs: bal.totalMobileFloatTzs,
          actualMobileFloatTzs,
          mobileFloatDifferenceTzs,
          expectedBankBalanceTzs: bal.totalBankBalanceTzs,
          actualBankBalanceTzs,
          bankDifferenceTzs,
          totalDifferenceTzs,
          status,
          explanation: explanation || 'Balanced without variance.',
          channelBreakdown,
        };

        state.reconciliations = [rec, ...state.reconciliations];
        appendMoneyAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          branchId,
          deviceId: user.deviceId,
          action: 'RECONCILIATION_RECORDED',
          summary: `Reconciliation saved for ${branch.name}: ${status} (${formatTzs(
            totalDifferenceTzs
          )}) · ${rec.explanation}`,
          severity: status === 'BALANCED' ? 'INFO' : 'WARNING',
        });

        saveMoneyState(state);
        return rec;
      });
      res.status(201).json({ reconciliation: record });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Reconciliation failed.' });
    }
  });

  // Delete reconciliation record (strictly Owner only, audited)
  app.delete('/api/reconciliations/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Ni Owner pekee anayeweza kufuta rekodi ya usuluhishi.' });
      return;
    }
    const recId = asStr(req.params.id).trim();
    try {
      const deleted = withDbTransaction(() => {
        const state = getMoneyState();
        const target = state.reconciliations.find((r) => r.id === recId);
        if (!target) throw { status: 404, message: 'Reconciliation not found.' };
        state.reconciliations = state.reconciliations.filter((r) => r.id !== recId);
        appendMoneyAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          branchId: target.branchId,
          deviceId: user.deviceId,
          action: 'RECONCILIATION_RECORDED',
          summary: `Owner deleted reconciliation ${target.id} (${target.status})`,
          severity: 'WARNING',
        });
        saveMoneyState(state);
        return target;
      });
      res.json({ ok: true, deletedId: deleted.id });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Delete failed.' });
    }
  });

  // Confirm settled commission profit (Owner & Manager only)
  app.post(
    '/api/commissions/reconcile',
    requireAuth,
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      if (!hasMoneyModuleAccess(user) || (user.role !== 'OWNER' && user.role !== 'MANAGER')) {
        withDbTransaction(() => {
          const state = getMoneyState();
          logPermissionDenied(state, user, user.branchId || 'ALL', 'Attempted commission settlement');
          saveMoneyState(state);
        });
        res.status(403).json({
          error: 'Only Owner or Branch Manager can confirm settled commissions.',
        });
        return;
      }

      const requestedScope = (req.body as { branchId?: string }).branchId || 'ALL';
      if (
        user.role === 'MANAGER' &&
        requestedScope !== 'ALL' &&
        requestedScope !== user.branchId
      ) {
        withDbTransaction(() => {
          const state = getMoneyState();
          logPermissionDenied(state, user, requestedScope, `Cross-branch commission settlement on ${requestedScope}`);
          saveMoneyState(state);
        });
        res.status(403).json({ error: 'Cannot settle commissions for another branch.' });
        return;
      }

      const scope = user.role === 'OWNER' ? requestedScope : user.branchId || '';

      try {
        const result = withDbTransaction(() => {
          const state = getMoneyState();
          if (scope !== 'ALL' && !state.branches.some((b) => b.id === scope)) {
            throw { status: 404, message: 'Branch not found.' };
          }

          let count = 0;
          let total = 0;
          state.transactions = state.transactions.map((tx) => {
            const inScope = scope === 'ALL' ? true : tx.branchId === scope;
            if (
              inScope &&
              tx.status === 'CONFIRMED' &&
              tx.type !== 'REVERSAL' &&
              tx.confirmedProfitTzs === null
            ) {
              count += 1;
              total += tx.estimatedCommissionTzs;
              return { ...tx, confirmedProfitTzs: tx.estimatedCommissionTzs };
            }
            return tx;
          });

          if (count > 0) {
            appendMoneyAudit(state, {
              userId: user.id,
              userName: user.name,
              userRole: user.role,
              branchId: scope,
              deviceId: user.deviceId,
              action: 'COMMISSION_RECONCILED',
              summary: `Confirmed statement commission profit for ${count} transaction(s): ${formatTzs(
                total
              )}`,
              severity: 'INFO',
            });
            saveMoneyState(state);
          }

          return { settledCount: count, settledTotalTzs: total };
        });
        res.json(result);
      } catch (err: unknown) {
        const e = err as { status?: number; message?: string };
        res.status(e.status || 400).json({ error: e.message || 'Settlement failed.' });
      }
    }
  );

  // Add branch (Owner only)
  app.post('/api/branches', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      withDbTransaction(() => {
        const state = getMoneyState();
        logPermissionDenied(state, user, user.branchId || 'ALL', 'Attempted branch creation');
        saveMoneyState(state);
      });
      res.status(403).json({ error: 'Only Owner can create new branches.' });
      return;
    }

    const body = req.body as {
      name?: string;
      code?: string;
      region?: string;
      address?: string;
      managerName?: string;
      openingCashTzs?: number;
      dailyTargetTzs?: number;
      openingFloats?: Record<string, number>;
    };
    const name = (typeof body.name === 'string' ? body.name : '').trim();
    const code = normalizeRef(typeof body.code === 'string' ? body.code : '');
    if (!name || !code) {
      res.status(400).json({ error: 'Branch name and code are required.' });
      return;
    }
    if (hasSensitiveInput([name, code, body.region, body.address, body.managerName])) {
      res.status(400).json({
        error: 'Security policy violation: never store PINs, passwords, or OTPs.',
      });
      return;
    }

    const rawOpeningCash =
      body.openingCashTzs === undefined ? 0 : Number(body.openingCashTzs);
    if (!Number.isFinite(rawOpeningCash) || rawOpeningCash < 0) {
      res.status(400).json({ error: 'Opening cash must be a valid non-negative number.' });
      return;
    }

    const openingFloats: Record<ProviderId, number> = {
      M_PESA: 0,
      AIRTEL_MONEY: 0,
      YAS_TIGO_PESA: 0,
      HALOPESA: 0,
      CRDB: 0,
      NMB: 0,
    };
    const rawFloats = (body as { openingFloats?: Record<string, unknown> }).openingFloats;
    if (rawFloats && typeof rawFloats === 'object') {
      for (const pid of ALL_PROVIDER_IDS) {
        const val = Number(rawFloats[pid]);
        if (Number.isFinite(val) && val >= 0) {
          openingFloats[pid] = Math.round(val);
        }
      }
    }

    try {
      const newBranch = withDbTransaction(() => {
        const state = getMoneyState();
        if (state.branches.some((b) => normalizeRef(b.code) === code)) {
          throw { status: 409, message: `Branch code ${code} already exists.` };
        }
        const created: Branch = {
          id: makeId('br'),
          code,
          name,
          region: (typeof body.region === 'string' ? body.region : 'Tanzania').trim(),
          address: (typeof body.address === 'string' ? body.address : '').trim() || 'Town Center',
          managerName:
            (typeof body.managerName === 'string' ? body.managerName : '').trim() ||
            'Assigned Manager',
          openingCashTzs: Math.round(rawOpeningCash),
          dailyTargetTzs: Math.max(0, Number(body.dailyTargetTzs) || 0),
          activeStaffCount: 1,
          openingFloats,
        };
        state.branches = [...state.branches, created];
        appendMoneyAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          branchId: created.id,
          deviceId: user.deviceId,
          action: 'BRANCH_CREATED',
          summary: `Created branch ${created.name} (${created.code})`,
          severity: 'INFO',
        });
        saveMoneyState(state);
        return created;
      });
      res.status(201).json({ branch: newBranch });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Branch creation failed.' });
    }
  });

  // Edit branch opening balances and details (Owner only)
  app.patch('/api/branches/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can edit branch details and balances.' });
      return;
    }
    const branchId = asStr(req.params.id).trim();
    if (!branchId) {
      res.status(400).json({ error: 'Branch ID is required.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      name?: unknown;
      managerName?: unknown;
      region?: unknown;
      address?: unknown;
      openingCashTzs?: unknown;
      openingFloats?: Record<string, unknown>;
      dailyTargetTzs?: unknown;
    };

    try {
      const updatedBranch = withDbTransaction(() => {
        const state = getMoneyState();
        const branch = state.branches.find((b) => b.id === branchId);
        if (!branch) {
          throw { status: 404, message: 'Branch not found.' };
        }
        if (body.name !== undefined) {
          const n = asStr(body.name).trim();
          if (n.length >= 2) branch.name = n;
        }
        if (body.managerName !== undefined) {
          branch.managerName = asStr(body.managerName).trim() || branch.managerName;
        }
        if (body.region !== undefined) {
          branch.region = asStr(body.region).trim() || branch.region;
        }
        if (body.address !== undefined) {
          branch.address = asStr(body.address).trim() || branch.address;
        }
        if (body.openingCashTzs !== undefined) {
          const c = Number(body.openingCashTzs);
          if (Number.isFinite(c) && c >= 0) branch.openingCashTzs = Math.round(c);
        }
        if (body.openingFloats && typeof body.openingFloats === 'object') {
          for (const pid of ALL_PROVIDER_IDS) {
            const val = Number(body.openingFloats[pid]);
            if (Number.isFinite(val) && val >= 0) {
              branch.openingFloats[pid] = Math.round(val);
            }
          }
        }
        if (body.dailyTargetTzs !== undefined) {
          const t = Number(body.dailyTargetTzs);
          if (Number.isFinite(t) && t >= 0) branch.dailyTargetTzs = Math.round(t);
        }
        appendMoneyAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          branchId: branch.id,
          deviceId: user.deviceId,
          action: 'BRANCH_UPDATED',
          summary: `Updated settings and opening balances for branch ${branch.name} (${branch.code})`,
          severity: 'INFO',
        });
        saveMoneyState(state);
        return branch;
      });
      res.json({ branch: updatedBranch });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Failed to update branch.' });
    }
  });

  // Delete branch (Owner only)
  app.delete('/api/branches/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      withDbTransaction(() => {
        const state = getMoneyState();
        logPermissionDenied(state, user, user.branchId || 'ALL', 'Attempted branch deletion');
        saveMoneyState(state);
      });
      res.status(403).json({ error: 'Only Owner can delete branches.' });
      return;
    }

    const branchId = asStr(req.params.id).trim();
    if (!branchId) {
      res.status(400).json({ error: 'Branch ID is required.' });
      return;
    }

    try {
      const deletedBranch = withDbTransaction(() => {
        const state = getMoneyState();
        const target = state.branches.find((b) => b.id === branchId);
        if (!target) {
          throw { status: 404, message: 'Branch not found.' };
        }
        state.branches = state.branches.filter((b) => b.id !== branchId);
        state.transactions = state.transactions.filter((tx) => tx.branchId !== branchId);
        state.floatAdjustments = state.floatAdjustments.filter((adj) => adj.branchId !== branchId);
        state.reconciliations = state.reconciliations.filter((rec) => rec.branchId !== branchId);
        appendMoneyAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          branchId: 'ALL',
          deviceId: user.deviceId,
          action: 'BRANCH_DELETED',
          summary: `Deleted branch ${target.name} (${target.code})`,
          severity: 'WARNING',
        });
        saveMoneyState(state);
        return target;
      });
      res.json({ ok: true, deletedId: deletedBranch.id });
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Branch deletion failed.' });
    }
  });

  // Record CSV export audit event
  app.post('/api/audit/export', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (!hasMoneyModuleAccess(user)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const rawCount = Number((req.body as { count?: number }).count ?? 0);
    const count = Number.isFinite(rawCount) && rawCount >= 0 ? Math.round(rawCount) : 0;
    const reportType =
      (typeof (req.body as { reportType?: string }).reportType === 'string'
        ? (req.body as { reportType?: string }).reportType!
        : 'CSV'
      ).slice(0, 40);
    withDbTransaction(() => {
      const state = getMoneyState();
      appendMoneyAudit(state, {
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        branchId: user.branchId || 'ALL',
        deviceId: user.deviceId,
        action: 'REPORT_EXPORTED',
        summary: `Exported ${reportType} report (${count} rows)`,
        severity: 'INFO',
      });
      saveMoneyState(state);
    });
    res.json({ ok: true });
  });

  // Reset demo data (Blocked in production; Owner & Money Services Manager in non-prod only)
  app.post('/api/demo/reset', requireAuth, (req: AuthedRequest, res) => {
    if (!isDemoLoginAllowed()) {
      res.status(403).json({
        error: 'Demo data reset is disabled in production mode.',
      });
      return;
    }
    const user = req.authUser!;
    if (user.role !== 'OWNER' && !(user.role === 'MANAGER' && hasMoneyModuleAccess(user))) {
      withDbTransaction(() => {
        const state = getMoneyState();
        logPermissionDenied(state, user, user.branchId || 'ALL', 'Attempted demo reset');
        saveMoneyState(state);
      });
      res.status(403).json({ error: 'Only Owner or Manager can reset demo data.' });
      return;
    }
    const { money } = resetAllDemoStates();
    res.json(filterStateForUser(user, money));
  });

  const collectServerResourceStats = () => {
    const mem = process.memoryUsage();
    const rssMb = Math.round(mem.rss / (1024 * 1024));
    const heapUsedMb = Math.round(mem.heapUsed / (1024 * 1024));
    const heapTotalMb = Math.round(mem.heapTotal / (1024 * 1024));
    const systemFreeMb = Math.round(os.freemem() / (1024 * 1024));
    const systemTotalMb = Math.round(os.totalmem() / (1024 * 1024));
    const swapRiskHigh = rssMb > Math.max(320, Math.round(systemTotalMb * 0.72)) || systemFreeMb < 75;

    const dbPath = resolveDbPath();
    const walPath = `${dbPath}-wal`;
    const dbSizeKb = fs.existsSync(dbPath) ? Math.round(fs.statSync(dbPath).size / 1024) : 0;
    const walSizeKb = fs.existsSync(walPath) ? Math.round(fs.statSync(walPath).size / 1024) : 0;

    let backupsSizeKb = 0;
    let backupCount = 0;
    try {
      const bDir = resolveBackupDir();
      if (fs.existsSync(bDir)) {
        for (const name of fs.readdirSync(bDir)) {
          const full = path.join(bDir, name);
          try {
            const st = fs.statSync(full);
            if (st.isFile()) {
              backupsSizeKb += Math.round(st.size / 1024);
              if (name.endsWith('.sqlite') || name.endsWith('.sqlite.enc')) {
                backupCount += 1;
              }
            }
          } catch {
            // Ignore transient file read error
          }
        }
      }
    } catch {
      // Ignore unconfigured backup dir in read-only probe
    }

    return {
      uptimeSeconds: Math.round(process.uptime()),
      nodeVersion: process.version,
      memory: {
        rssMb,
        heapUsedMb,
        heapTotalMb,
        systemFreeMb,
        systemTotalMb,
        swapRiskHigh,
      },
      storage: {
        dbSizeKb,
        walSizeKb,
        backupsSizeKb,
        backupCount,
      },
    };
  };

  // Admin: Database Integrity, Encrypted Backups & Log Archival (Owner / Auditor)
  app.get('/api/admin/db-health', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER' && user.role !== 'AUDITOR') {
      res.status(403).json({ error: 'Owner or Auditor role required.' });
      return;
    }
    const report = getDbIntegrityReport();
    res.json({
      journalMode: report.journalMode,
      integrityCheck: report.integrityCheck,
      foreignKeyViolations: report.foreignKeyViolations,
      appliedMigrations: report.appliedMigrations,
      tableCounts: report.tableCounts,
      server: collectServerResourceStats(),
    });
  });

  app.get('/api/admin/launch-readiness', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can inspect Go-Live launch readiness.' });
      return;
    }

    const dbMetrics = getLaunchReadinessDbMetrics(user.id);
    const waStatus = getWhatsAppBridgeStatus();
    const waConnected = isWhatsAppBridgeConnected();
    const emailConfigured = isSmtpConfigured();
    const backupSummary = getBackupScheduleSummary();
    const isProd = isProductionRuntime();
    const isCloudRun = isManagedCloudRunDeploy();
    const sessionSecretConfigured = (process.env.AVALON_SESSION_SECRET || '').trim().length >= 32;
    const backupEncryptionConfigured = backupSummary.encryptionConfigured;
    const offsiteBackupConfigured = Boolean(backupSummary.offsiteBackupDir);
    const sealSecretConfigured = (process.env.AVALON_SEAL_SECRET_DATE || '').trim().length >= 6;
    const demoModeActive = isDemoLoginAllowed();

    const demoCleaned =
      dbMetrics.nonDemoOwnersCount >= 1 &&
      dbMetrics.demoUsersCount === 0 &&
      dbMetrics.demoMoneyBranchesRemaining === 0 &&
      dbMetrics.demoBusinessesRemaining === 0 &&
      dbMetrics.demoPurgedFlag;

    const checks: LaunchReadinessCheck[] = [
      {
        id: 'DEMO_CLEANUP',
        titleSw: '1. Akaunti Halisi ya Owner & Kufuta Demo',
        titleEn: '1. Real Owner Account & Demo Data Purge',
        status: demoCleaned
          ? 'READY'
          : dbMetrics.nonDemoOwnersCount >= 1
          ? 'PARTIAL'
          : 'ACTION_REQUIRED',
        detailSw: demoCleaned
          ? `Owner halisi yupo na data za majaribio zimefutwa (${dbMetrics.realStaffCount} staff halisi).`
          : `Bado kuna akaunti ${dbMetrics.demoUsersCount} za demo, matawi ${dbMetrics.demoMoneyBranchesRemaining} ya demo, na maduka ${dbMetrics.demoBusinessesRemaining} ya demo.`,
        detailEn: demoCleaned
          ? `Production Owner active and all demo seed records purged (${dbMetrics.realStaffCount} real staff).`
          : `${dbMetrics.demoUsersCount} demo user(s), ${dbMetrics.demoMoneyBranchesRemaining} demo branch(es), and ${dbMetrics.demoBusinessesRemaining} demo shop(s) remain.`,
        actionLabelSw: demoCleaned ? 'Kagua Wafanyakazi' : 'Futa Data za Demo',
        actionLabelEn: demoCleaned ? 'Review Staff' : 'Clear Demo Data',
        actionTarget: 'PURGE_DEMO',
      },
      {
        id: 'STAFF_AND_CONTRACTS',
        titleSw: '2. Wafanyakazi Halisi & Mikataba Iliyosainiwa',
        titleEn: '2. Real Staff Accounts & Signed Employment Contracts',
        status:
          dbMetrics.realStaffCount >= 1 &&
          dbMetrics.activeSignedContractsCount >= dbMetrics.realStaffCount
            ? 'READY'
            : dbMetrics.realStaffCount >= 1 || dbMetrics.activeSignedContractsCount >= 1
            ? 'PARTIAL'
            : 'ACTION_REQUIRED',
        detailSw:
          dbMetrics.realStaffCount === 0
            ? 'Bado hujaongeza akaunti ya mfanyakazi halisi (Kashia/Meneja wa Bukoba, Nyankumbu, DLDM).'
            : `Wafanyakazi halisi: ${dbMetrics.realStaffCount} · Mikataba iliyosainiwa (ACTIVE): ${dbMetrics.activeSignedContractsCount} (inasubiri sahihi: ${dbMetrics.pendingContractsCount}).`,
        detailEn:
          dbMetrics.realStaffCount === 0
            ? 'No non-demo staff accounts created yet for Bukoba, Nyankumbu, or DLDM.'
            : `${dbMetrics.realStaffCount} real staff · ${dbMetrics.activeSignedContractsCount} signed contract(s) (${dbMetrics.pendingContractsCount} pending).`,
        actionLabelSw: dbMetrics.realStaffCount === 0 ? 'Ongeza Wafanyakazi' : 'Fungua Mikataba',
        actionLabelEn: dbMetrics.realStaffCount === 0 ? 'Add Staff' : 'Open Contracts',
        actionTarget: dbMetrics.realStaffCount === 0 ? 'OPEN_STAFF' : 'OPEN_CONTRACTS',
      },
      {
        id: 'CASH_POINTS_AND_FLOATS',
        titleSw: '3. Matawi ya Cash Point & Mitaji (Cash / Float)',
        titleEn: '3. Cash Point Branches & Opening Floats',
        status:
          dbMetrics.realMoneyBranchesCount >= 1 &&
          dbMetrics.fundedCashPointsCount === dbMetrics.realMoneyBranchesCount
            ? 'READY'
            : dbMetrics.realMoneyBranchesCount >= 1
            ? 'PARTIAL'
            : 'ACTION_REQUIRED',
        detailSw:
          dbMetrics.realMoneyBranchesCount === 0
            ? 'Bado hujasajili Cash Point halisi (mf. Bukoba Cash Point na DLDM Cash Point).'
            : `Cash Points halisi: ${dbMetrics.realMoneyBranchesCount} (${dbMetrics.realMoneyBranchNames.join(', ')}) · Zilizowekewa salio: ${dbMetrics.fundedCashPointsCount}/${dbMetrics.realMoneyBranchesCount}.`,
        detailEn:
          dbMetrics.realMoneyBranchesCount === 0
            ? 'No production Cash Point branches created yet (e.g., Bukoba & DLDM Cash Points).'
            : `${dbMetrics.realMoneyBranchesCount} real Cash Point(s) · ${dbMetrics.fundedCashPointsCount}/${dbMetrics.realMoneyBranchesCount} funded with opening Cash/Float.`,
        actionLabelSw: 'Fungua Matawi & Float',
        actionLabelEn: 'Manage Cash Points',
        actionTarget: 'OPEN_MONEY_BRANCHES',
      },
      {
        id: 'SHOPS_AND_CATALOG',
        titleSw: '4. Maduka Halisi (Stationery, Salon, DLDM) & Stoo',
        titleEn: '4. Production Shops (Stationery, Salon, DLDM) & Stock',
        status:
          dbMetrics.realBusinessesCount >= 1 && dbMetrics.stockedProductsCount >= 1
            ? 'READY'
            : dbMetrics.realBusinessesCount >= 1
            ? 'PARTIAL'
            : 'ACTION_REQUIRED',
        detailSw:
          dbMetrics.realBusinessesCount === 0
            ? 'Bado hujaunda maduka yako halisi (Bukoba Stationery, Geita Nyankumbu Salon, DLDM).'
            : `Maduka halisi: ${dbMetrics.realBusinessesCount} · Bidhaa/Huduma zilizosajiliwa: ${dbMetrics.realProductsCount} (${dbMetrics.stockedProductsCount} zina stoo/huduma, ${dbMetrics.trackedExpiryProductsCount} zina tarehe ya expire).`,
        detailEn:
          dbMetrics.realBusinessesCount === 0
            ? 'No production POS businesses created yet (Bukoba Stationery, Geita Salon, DLDM).'
            : `${dbMetrics.realBusinessesCount} real shop(s) · ${dbMetrics.realProductsCount} product(s)/service(s) (${dbMetrics.stockedProductsCount} stocked, ${dbMetrics.trackedExpiryProductsCount} with expiry dates).`,
        actionLabelSw: 'Kagua Maduka & Bidhaa',
        actionLabelEn: 'Setup Shops & Catalog',
        actionTarget: 'OPEN_BUSINESS_PRODUCTS',
      },
      {
        id: 'PRINT_WATCHER_PC',
        titleSw: '5. Print Watcher PC (Epson Stationery Bukoba)',
        titleEn: '5. Print Watcher PC (Stationery Epson Monitor)',
        status:
          dbMetrics.pwOnlineDevicesCount >= 1
            ? 'READY'
            : dbMetrics.pwActiveDevicesCount >= 1
            ? 'PARTIAL'
            : 'ACTION_REQUIRED',
        detailSw:
          dbMetrics.pwActiveDevicesCount === 0
            ? 'Hakuna kompyuta ya Stationery iliyosajiliwa na Print Watcher Agent bado.'
            : dbMetrics.pwOnlineDevicesCount >= 1
            ? `PC ${dbMetrics.pwOnlineDevicesCount}/${dbMetrics.pwActiveDevicesCount} ziko online zikifuatilia prints & copy.`
            : `PC ${dbMetrics.pwActiveDevicesCount} imesajiliwa lakini iko offline sasa (washa script ya Windows kwenye PC ya Stationery).`,
        detailEn:
          dbMetrics.pwActiveDevicesCount === 0
            ? 'No Stationery PC registered with Print Watcher yet.'
            : dbMetrics.pwOnlineDevicesCount >= 1
            ? `${dbMetrics.pwOnlineDevicesCount}/${dbMetrics.pwActiveDevicesCount} PC(s) online tracking print jobs.`
            : `${dbMetrics.pwActiveDevicesCount} PC(s) registered but currently offline (run the Windows script on Stationery PC).`,
        actionLabelSw: 'Fungua Print Watcher',
        actionLabelEn: 'Configure Print Watcher',
        actionTarget: 'OPEN_PRINT_WATCHER',
      },
      {
        id: 'MESSAGING_AND_EOD_GUARD',
        titleSw: '6. WhatsApp Bridge, SMS & Mlinzi wa Jioni 20:30 EAT',
        titleEn: '6. WhatsApp Bridge, SMS & 20:30 EAT Evening Guard',
        status:
          dbMetrics.autoEodReportEnabled &&
          Boolean(dbMetrics.ownerAlertPhone.trim()) &&
          (waConnected || dbMetrics.smsDeviceBridgeConfigured || emailConfigured)
            ? 'READY'
            : dbMetrics.autoEodReportEnabled && Boolean(dbMetrics.ownerAlertPhone.trim())
            ? 'PARTIAL'
            : 'ACTION_REQUIRED',
        detailSw: `Namba ya Owner: ${dbMetrics.ownerAlertPhone || 'Haijawekwa'} · Mlinzi 20:30 EAT: ${
          dbMetrics.autoEodReportEnabled ? 'Wazi' : 'Umezimwa'
        } · WhatsApp: ${
          waConnected
            ? 'Imeunganishwa'
            : waStatus.hasSavedSession
            ? 'Inajaribu kuunganisha'
            : 'Bado QR'
        } · SMS Bridge: ${dbMetrics.smsDeviceBridgeConfigured ? 'Tayari' : 'Bado'} · Email: ${
          emailConfigured ? 'Tayari' : 'Bado'
        }.`,
        detailEn: `Owner alert phone: ${dbMetrics.ownerAlertPhone || 'Not set'} · 20:30 Guard: ${
          dbMetrics.autoEodReportEnabled ? 'On' : 'Off'
        } · WhatsApp: ${
          waConnected ? 'Connected' : waStatus.hasSavedSession ? 'Saved' : 'Needs QR'
        } · SMS Bridge: ${dbMetrics.smsDeviceBridgeConfigured ? 'Ready' : 'Unset'} · Email: ${
          emailConfigured ? 'Ready' : 'Unset'
        }.`,
        actionLabelSw: 'Unganisha WhatsApp / SMS',
        actionLabelEn: 'Setup Messaging',
        actionTarget: 'OPEN_MESSAGING',
      },
      {
        id: 'SECURITY_AND_RECOVERY',
        titleSw: '7. Usalama wa 2FA, Backups & Hifadhi ya Cloud',
        titleEn: '7. Owner 2FA Security, Verified Backups & Recovery',
        status:
          (dbMetrics.ownerMfaEnabled || dbMetrics.ownerPasskeyCount > 0) &&
          dbMetrics.verifiedBackupCount >= 1
            ? 'READY'
            : dbMetrics.verifiedBackupCount >= 1 ||
              dbMetrics.ownerMfaEnabled ||
              dbMetrics.ownerPasskeyCount > 0
            ? 'PARTIAL'
            : 'ACTION_REQUIRED',
        detailSw: `2FA/Passkey Owner: ${
          dbMetrics.ownerMfaEnabled || dbMetrics.ownerPasskeyCount > 0 ? 'Imelindwa' : 'Bado haijawashwa'
        } · Nakala za SQLite zilizohakikiwa: ${dbMetrics.verifiedBackupCount} · Usimbaji fiche: ${
          backupEncryptionConfigured ? 'AES-256 Active' : 'Dev Key'
        }.`,
        detailEn: `Owner 2FA/Passkey: ${
          dbMetrics.ownerMfaEnabled || dbMetrics.ownerPasskeyCount > 0 ? 'Protected' : 'Not enabled'
        } · Verified SQLite backups: ${dbMetrics.verifiedBackupCount} · Encryption: ${
          backupEncryptionConfigured ? 'AES-256 Active' : 'Dev Key'
        }.`,
        actionLabelSw:
          dbMetrics.ownerMfaEnabled || dbMetrics.ownerPasskeyCount > 0
            ? 'Unda / Kagua Backup'
            : 'Washa 2FA / Passkey',
        actionLabelEn:
          dbMetrics.ownerMfaEnabled || dbMetrics.ownerPasskeyCount > 0
            ? 'Open Backups'
            : 'Enable 2FA / Passkey',
        actionTarget:
          dbMetrics.ownerMfaEnabled || dbMetrics.ownerPasskeyCount > 0
            ? 'OPEN_BACKUPS'
            : 'OPEN_SECURITY',
      },
    ];

    const readyCount = checks.filter((c) => c.status === 'READY').length;
    const partialCount = checks.filter((c) => c.status === 'PARTIAL').length;
    const actionRequiredCount = checks.filter((c) => c.status === 'ACTION_REQUIRED').length;

    const payload: LaunchReadinessReport = {
      generatedAt: new Date().toISOString(),
      readyCount,
      partialCount,
      actionRequiredCount,
      totalChecks: checks.length,
      demoModeActive,
      checks,
      metrics: {
        nonDemoOwnersCount: dbMetrics.nonDemoOwnersCount,
        demoUsersCount: dbMetrics.demoUsersCount,
        realStaffCount: dbMetrics.realStaffCount,
        activeSignedContractsCount: dbMetrics.activeSignedContractsCount,
        pendingContractsCount: dbMetrics.pendingContractsCount,
        realMoneyBranchesCount: dbMetrics.realMoneyBranchesCount,
        fundedCashPointsCount: dbMetrics.fundedCashPointsCount,
        realBusinessesCount: dbMetrics.realBusinessesCount,
        realProductsCount: dbMetrics.realProductsCount,
        stockedProductsCount: dbMetrics.stockedProductsCount,
        trackedExpiryProductsCount: dbMetrics.trackedExpiryProductsCount,
        pwActiveDevicesCount: dbMetrics.pwActiveDevicesCount,
        pwOnlineDevicesCount: dbMetrics.pwOnlineDevicesCount,
        whatsappState: waStatus.state,
        whatsappConnected: waConnected,
        whatsappHasSavedSession: waStatus.hasSavedSession,
        smsDeviceBridgeConfigured: dbMetrics.smsDeviceBridgeConfigured,
        emailConfigured,
        autoEodReportEnabled: dbMetrics.autoEodReportEnabled,
        ownerAlertPhone: dbMetrics.ownerAlertPhone,
        ownerMfaEnabled: dbMetrics.ownerMfaEnabled,
        ownerPasskeyCount: dbMetrics.ownerPasskeyCount,
        verifiedBackupCount: dbMetrics.verifiedBackupCount,
        latestBackupAt: dbMetrics.latestBackupAt,
        isProductionRuntime: isProd,
        isManagedCloudRun: isCloudRun,
        sessionSecretConfigured,
        backupEncryptionConfigured,
        offsiteBackupConfigured,
        sealSecretConfigured,
      },
    };

    res.json(payload);
  });

  app.post('/api/admin/db-cleanup', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can trigger database cleanup.' });
      return;
    }
    const maintenance = runSafeDbMaintenance(true);
    appendMoneyAuditDirect({
      userId: user.id,
      userName: user.name,
      userRole: user.role,
      branchId: 'ALL',
      deviceId: user.deviceId,
      action: 'BRANCH_UPDATED',
      summary: `Owner ran DB & server cleanup (WAL=${maintenance.walCheckpointed}, pruned sent=${maintenance.sentMessagesPruned}, sms=${maintenance.staleInboundSmsPruned}, sessions=${maintenance.expiredAuthSessionsPruned})`,
      severity: 'INFO',
    });
    res.json({
      ok: true,
      maintenance,
      server: collectServerResourceStats(),
    });
  });

  app.get('/api/admin/backups', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can view database backup history.' });
      return;
    }
    res.json(getBackupScheduleSummary());
  });

  app.post('/api/admin/backups/run', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can trigger database backups.' });
      return;
    }
    try {
      const result = createDatabaseBackup({ backupType: 'MANUAL' });
      withDbTransaction(() => {
        const state = getMoneyState();
        appendMoneyAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          branchId: 'ALL',
          deviceId: user.deviceId,
          action: 'REPORT_EXPORTED',
          summary: `Created verified ${result.record.encrypted ? 'encrypted ' : ''}DB backup (${result.record.fileName})`,
          severity: 'INFO',
        });
        saveMoneyState(state);
      });
      res.status(201).json({ backup: result.record });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Backup creation failed.',
      });
    }
  });

  // Owner-only secure backup file download (strictly confined inside resolveBackupDir())
  app.get('/api/admin/backups/:id/download', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can download database backups.' });
      return;
    }
    const backupId = asStr(req.params.id).trim();
    if (!backupId || backupId.length > 128) {
      res.status(400).json({ error: 'Invalid backup ID.' });
      return;
    }
    try {
      const rec = getBackupHistoryById(backupId);
      if (!rec) {
        res.status(404).json({ error: 'Backup record not found.' });
        return;
      }
      const backupDir = path.resolve(resolveBackupDir());
      const safeFileName = path.basename(rec.fileName);
      const targetPath = path.resolve(backupDir, safeFileName);
      if (!isPathWithinRoot(targetPath, backupDir, false) || !fs.existsSync(targetPath)) {
        res.status(404).json({ error: 'Backup file not found on disk.' });
        return;
      }
      appendMoneyAuditDirect({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        branchId: 'ALL',
        deviceId: user.deviceId,
        action: 'REPORT_EXPORTED',
        summary: `Owner downloaded database backup ${safeFileName}`,
        severity: 'INFO',
      });
      res.setHeader('Content-Disposition', `attachment; filename="${safeFileName.replace(/["\r\n]/g, '')}"`);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(targetPath);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to download backup.',
      });
    }
  });

  app.post('/api/admin/backups/verify', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can verify database backups.' });
      return;
    }
    const backupId = asStr((req.body as { backupId?: unknown })?.backupId).trim();
    if (!backupId) {
      res.status(400).json({ error: 'backupId is required.' });
      return;
    }
    try {
      const verification = verifyDatabaseBackup({ backupId });
      res.json({ verification });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Backup verification failed.',
      });
    }
  });

  // Stage 3J: Isolated Disaster Recovery Restore Test (non-destructive)
  app.post('/api/admin/backups/restore-test', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can run isolated backup restore tests.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      backupId?: unknown;
      fileName?: unknown;
    };
    const backupId = asStr(body.backupId).trim() || undefined;
    const fileName = asStr(body.fileName).trim() || undefined;
    if (!backupId && !fileName) {
      res.status(400).json({ error: 'Either backupId or fileName is required.' });
      return;
    }
    try {
      const result = testRestoreIsolated({ backupId, fileName });
      withDbTransaction(() => {
        const state = getMoneyState();
        appendMoneyAudit(state, {
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          branchId: 'ALL',
          deviceId: req.authDeviceId || user.deviceId,
          action: 'REPORT_EXPORTED',
          summary: `Isolated restore test ${result.valid ? 'PASSED' : 'FAILED'} for ${result.testedFileName} (integrity=${result.integrityCheck}, fkViolations=${result.foreignKeyViolations})`,
          severity: result.valid ? 'INFO' : 'CRITICAL',
        });
        saveMoneyState(state);
      });
      res.json({ result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Isolated restore test failed.',
      });
    }
  });

  app.post('/api/admin/logs/archive', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'OWNER') {
      res.status(403).json({ error: 'Only Owner can archive historical logs.' });
      return;
    }
    const retentionDays = Number((req.body as { retentionDays?: unknown })?.retentionDays ?? 90);
    if (!Number.isFinite(retentionDays) || retentionDays < 30) {
      res.status(400).json({ error: 'retentionDays must be at least 30 days.' });
      return;
    }
    const cutoffIso = new Date(
      Date.now() - Math.floor(retentionDays) * 86_400_000
    ).toISOString();
    const summary = archiveOperationalLogsBefore(cutoffIso);
    res.json({ cutoffIso, ...summary });
  });

  // AI-powered Camera / Screenshot SMS OCR Scanner (server-side Gemini Vision)
  app.post('/api/ai/scan-sms', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      imageBase64?: unknown;
      mimeType?: unknown;
    };
    const imageBase64 = asStr(body.imageBase64).trim();
    const mimeType = asStr(body.mimeType).trim() || 'image/jpeg';
    if (!imageBase64) {
      res.status(400).json({ error: 'imageBase64 is required.' });
      return;
    }
    try {
      const scan = await scanAgentSmsImage({ imageBase64, mimeType });
      res.json({ scan });
    } catch (err) {
      if (err instanceof SmsScannerError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(502).json({
        error: 'Failed to analyze SMS image with AI. Try pasting the SMS text instead.',
      });
    }
  });

  // AI-powered pasted SMS text parser (server-side Gemini text extraction)
  app.post('/api/ai/parse-sms', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are strictly read-only.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      text?: unknown;
    };
    const text = asStr(body.text).trim();
    if (!text) {
      res.status(400).json({ error: 'SMS text is required.' });
      return;
    }
    try {
      const scan = await parseAgentSmsTextWithAI(text);
      res.json({ scan });
    } catch (err) {
      if (err instanceof SmsScannerError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(502).json({
        error: 'Failed to analyze SMS text with AI.',
      });
    }
  });

  // Mount MODULE 2: BUSINESS MANAGEMENT & POS routes
  registerBusinessRoutes(app, requireAuth);

  // Mount MODULE 3 & 4: HOTSPOT WI-FI & DIRECT MESSAGING OUTBOX routes
  registerHotspotAndMessagingRoutes(app, requireAuth);

  // Mount OWNER-ONLY MASTER EMPLOYMENT CONTRACTS & LIABILITY LEDGER routes
  registerEmploymentContractsRoutes(app, requireAuth);

  // Mount AVALON PAY PRE-REGISTRATION & OWNER REGULATORY ACTIVATION GATE routes
  registerAvalonPayRoutes(app, requireAuth);

  // Mount STATIONERY WINDOWS PC PRINT WATCHER & AUDIT routes
  registerPrintWatcherRoutes(app, requireAuth);

  const httpServer = http.createServer(app);
  // Mount LIVE DEVICE PRESENCE, GPS LOCATION & REMOTE ALARM routes + WebSocket
  const presenceHub = registerPresenceAndAlarmRoutes(
    app,
    httpServer,
    requireAuth,
    trustProxy
  );

  // Mount PUBLIC COMMUNITY CHATTING & 5-PLAYER 40s SPINNING WHEEL LOTTERY routes + Live WebSocket
  const communitySpinHub = registerCommunityAndSpinRoutes(
    app,
    httpServer,
    requireAuth
  );

  // Explicit API 404 handler before SPA fallback
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Global error handler (e.g. malformed JSON request bodies)
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    if (err instanceof SyntaxError) {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    if (req.path.startsWith('/api')) {
      res.status(500).json({ error: 'Internal server error.' });
      return;
    }
    next(err);
  });

  // Public integrated landing website (AVALON SYSTEM — POS & Miamala)
  const distDir = path.resolve(__dirname, 'dist');
  const shouldServeDist =
    process.env.NODE_ENV === 'production' ||
    (process.env.AVALON_SERVE_DIST === 'true' && fs.existsSync(distDir));
  app.get(['/welcome', '/welcome/'], (_req, res) => {
    const prodWelcome = path.join(distDir, 'welcome.html');
    const devWelcome = path.resolve(__dirname, 'public', 'welcome.html');
    const target = shouldServeDist && fs.existsSync(prodWelcome) ? prodWelcome : devWelcome;
    if (!fs.existsSync(target)) {
      res.status(404).send('Welcome page not found.');
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(target);
  });

  app.get('/googled90cb5c63eeaf8ff.html', (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.send('google-site-verification: googled90cb5c63eeaf8ff.html');
  });

  let viteServer: { close: () => Promise<void> } | null = null;

  let clearDistGzipCache: (() => void) | undefined;

  // Vite dev middleware or static dist serving
  if (!shouldServeDist) {
    app.get(['/sw.js', '/dev-sw.js'], (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.send(
        `self.addEventListener('install', () => self.skipWaiting());\n` +
        `self.addEventListener('activate', (e) => {\n` +
        `  e.waitUntil((\n` +
        `    caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k))))\n` +
        `      .then(() => self.registration.unregister())\n` +
        `      .then(() => self.clients.matchAll({ type: 'window' }))\n` +
        `      .then((cs) => cs.forEach((c) => c.navigate(c.url)))\n` +
        `  ));\n` +
        `});\n`
      );
    });
    app.get('/assets/*', (req, res, next) => {
      const publicDir = path.resolve(__dirname, 'public');
      const publicCandidate = path.resolve(publicDir, req.path.replace(/^\/+/, ''));
      if (publicCandidate.startsWith(publicDir + path.sep) && fs.existsSync(publicCandidate)) {
        next();
        return;
      }
      res.status(404).type('text/plain').send('Dev asset not found.');
    });
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    viteServer = vite;
    app.use(vite.middlewares);
  } else {
    if (fs.existsSync(distDir)) {
      const gzipCache = new Map<string, { mtimeMs: number; buf: Buffer; mime: string; cacheControl: string }>();
      clearDistGzipCache = () => gzipCache.clear();
      const mimeByExt: Record<string, string> = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.svg': 'image/svg+xml; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.webmanifest': 'application/manifest+json; charset=utf-8',
      };

      app.use((req, res, next) => {
        if ((req.method !== 'GET' && req.method !== 'HEAD') || req.headers.range) {
          next();
          return;
        }
        const acceptEnc = typeof req.headers['accept-encoding'] === 'string' ? req.headers['accept-encoding'] : '';
        if (!/\bgzip\b/i.test(acceptEnc)) {
          next();
          return;
        }
        let decodedPath = '/';
        try {
          decodedPath = decodeURIComponent(req.path);
        } catch {
          next();
          return;
        }
        const rel = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
        const resolved = path.resolve(distDir, rel);
        if (!resolved.startsWith(distDir + path.sep)) {
          next();
          return;
        }
        const ext = path.extname(resolved).toLowerCase();
        const mime = mimeByExt[ext];
        if (!mime) {
          next();
          return;
        }
        try {
          const stat = fs.statSync(resolved);
          if (!stat.isFile() || stat.size < 1024 || stat.size > 5 * 1024 * 1024) {
            next();
            return;
          }
          const cacheControl =
            resolved.endsWith('index.html') ||
            resolved.endsWith('sw.js') ||
            resolved.endsWith('registerSW.js') ||
            resolved.endsWith('manifest.webmanifest')
              ? 'no-store, no-cache, must-revalidate'
              : resolved.includes(`${path.sep}assets${path.sep}`)
              ? 'public, max-age=604800, immutable'
              : 'public, max-age=3600';
          const cached = gzipCache.get(resolved);
          if (cached && cached.mtimeMs === stat.mtimeMs) {
            res.setHeader('Content-Encoding', 'gzip');
            res.setHeader('Vary', 'Accept-Encoding');
            res.setHeader('Content-Type', cached.mime);
            res.setHeader('Cache-Control', cached.cacheControl);
            res.setHeader('Content-Length', String(cached.buf.length));
            if (req.method === 'HEAD') {
              res.end();
              return;
            }
            res.end(cached.buf);
            return;
          }
          const raw = fs.readFileSync(resolved);
          const gz = zlib.gzipSync(raw);
          if (gzipCache.size >= 32) {
            const firstKey = gzipCache.keys().next().value;
            if (firstKey) gzipCache.delete(firstKey);
          }
          gzipCache.set(resolved, { mtimeMs: stat.mtimeMs, buf: gz, mime, cacheControl });
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Vary', 'Accept-Encoding');
          res.setHeader('Content-Type', mime);
          res.setHeader('Cache-Control', cacheControl);
          res.setHeader('Content-Length', String(gz.length));
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          res.end(gz);
        } catch {
          next();
        }
      });

      app.use(
        express.static(distDir, {
          setHeaders(res, filePath) {
            if (
              filePath.endsWith('index.html') ||
              filePath.endsWith('sw.js') ||
              filePath.endsWith('registerSW.js') ||
              filePath.endsWith('manifest.webmanifest')
            ) {
              res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
              res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
            }
          },
        })
      );
      app.get('*', (req, res) => {
        if (
          req.path.startsWith('/assets/') ||
          /\.(css|js|mjs|map|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|json|webmanifest)$/i.test(req.path)
        ) {
          res.status(404).type('text/plain').send('Asset not found.');
          return;
        }
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  startHotspotAndMessagingWorkers();
  startFacebookBusinessPromoWorker();
  startServerSelfHealer({
    distDir,
    shouldServeDist,
    onDistChanged: clearDistGzipCache,
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`AVALON BUSINESS MANAGEMENT SYSTEM listening on http://0.0.0.0:${PORT}`);
  });

  let shuttingDown = false;
  const shutdownGracefully = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    stopScheduledBackupRunner();
    stopHotspotAndMessagingWorkers();
    stopFacebookBusinessPromoWorker();
    stopServerSelfHealer();
    communitySpinHub.stop();
    presenceHub.stop();
    const forceTimer = setTimeout(() => {
      try {
        closeDb();
      } catch {
        // ignore
      }
      process.exit(0);
    }, 4000);
    if (typeof forceTimer.unref === 'function') forceTimer.unref();

    httpServer.close(() => {
      clearTimeout(forceTimer);
      Promise.resolve(viteServer ? viteServer.close() : undefined)
        .catch(() => {})
        .finally(() => {
          try {
            closeDb();
          } catch {
            // ignore
          }
          process.exit(0);
        });
    });
    if (typeof httpServer.closeIdleConnections === 'function') {
      httpServer.closeIdleConnections();
    }
    void signal;
  };

  process.once('SIGTERM', () => shutdownGracefully('SIGTERM'));
  process.once('SIGINT', () => shutdownGracefully('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start AVALON server:', err);
  process.exit(1);
});
