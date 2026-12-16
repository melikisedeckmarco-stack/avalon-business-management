import crypto from 'node:crypto';
import {
  type AuthSessionRecord,
  createAuthSession,
  deleteLoginAttemptRecord,
  deleteLoginAttemptsForEmail,
  findAuthSessionBySid,
  findStoredUserById,
  getLoginAttemptRecord,
  getUserMfaRecord,
  isManagedCloudRunDeploy,
  isTokenJtiRevoked,
  revokeAllUserAuthSessions,
  revokeAuthSessionBySid,
  revokeTokenJti,
  sanitizeDeviceIdForStorage,
  sanitizeDeviceLabelForStorage,
  saveLoginAttemptRecord,
  saveUserMfaRecord,
  setUserTokensValidAfter,
  touchAuthSessionLastSeen,
  type StoredUserAuthRecord,
} from '../db/sqliteStore.ts';
import type { UserAccount } from '../types.ts';

let ephemeralDevSecret: string | null = null;
let warnedDevSecret = false;

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === 'production';
}

export function isDemoLoginAllowed(): boolean {
  if (isProductionRuntime()) return false;
  return process.env.AVALON_DISABLE_DEMO_LOGIN !== 'true';
}

export function getSessionSecret(): string {
  const configured = (process.env.AVALON_SESSION_SECRET || '').trim();
  if (isProductionRuntime()) {
    if (configured.length >= 32) {
      return configured;
    }
    if (configured.length === 0 && isManagedCloudRunDeploy()) {
      if (!ephemeralDevSecret) {
        ephemeralDevSecret = crypto.randomBytes(32).toString('hex');
        if (!warnedDevSecret) {
          warnedDevSecret = true;
          console.warn(
            '[AVALON-AUTH] AVALON_SESSION_SECRET is not set in Cloud Run; using an ephemeral instance signing secret.'
          );
        }
      }
      return ephemeralDevSecret;
    }
    throw new Error(
      'FATAL SECURITY CONFIGURATION: AVALON_SESSION_SECRET (>= 32 characters) must be set when NODE_ENV=production. Refusing to generate an ephemeral session key.'
    );
  }
  if (configured.length >= 16) {
    return configured;
  }
  if (!ephemeralDevSecret) {
    ephemeralDevSecret = crypto.randomBytes(32).toString('hex');
    if (!warnedDevSecret) {
      warnedDevSecret = true;
      console.warn(
        '[AVALON-AUTH] AVALON_SESSION_SECRET is not set; using an ephemeral in-memory signing secret for non-production mode only.'
      );
    }
  }
  return ephemeralDevSecret;
}

export function getBackupEncryptionKey(): string | null {
  const configured = (process.env.AVALON_BACKUP_ENCRYPTION_KEY || '').trim();
  if (isProductionRuntime()) {
    if (configured.length >= 32) {
      return configured;
    }
    if (configured.length === 0 && isManagedCloudRunDeploy()) {
      return null;
    }
    throw new Error(
      'FATAL SECURITY CONFIGURATION: AVALON_BACKUP_ENCRYPTION_KEY (>= 32 characters) must be set when NODE_ENV=production. Unencrypted backups are disabled in production.'
    );
  }
  if (configured.length > 0 && configured.length < 16) {
    throw new Error(
      'AVALON_BACKUP_ENCRYPTION_KEY must be at least 16 characters when specified.'
    );
  }
  return configured.length > 0 ? configured : null;
}

export function validateStartupSecurityConfig(): void {
  getSessionSecret();
  getBackupEncryptionKey();
}

function getMfaCipherKey(): Buffer {
  const raw =
    (process.env.AVALON_MFA_ENCRYPTION_KEY || '').trim() ||
    (process.env.AVALON_BACKUP_ENCRYPTION_KEY || '').trim() ||
    getSessionSecret();
  return crypto.createHash('sha256').update(`avalon-mfa-v1:${raw}`).digest();
}

export function encryptSensitiveValue(plaintext: string): string {
  const key = getMfaCipherKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    iv: iv.toString('base64url'),
    tag: tag.toString('base64url'),
    ct: enc.toString('base64url'),
  });
}

export function decryptSensitiveValue(packed: string): string {
  const parsed = JSON.parse(packed) as {
    v: number;
    iv: string;
    tag: string;
    ct: string;
  };
  const key = getMfaCipherKey();
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(parsed.iv, 'base64url')
  );
  decipher.setAuthTag(Buffer.from(parsed.tag, 'base64url'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(parsed.ct, 'base64url')),
    decipher.final(),
  ]);
  return plain.toString('utf8');
}

export const SESSION_COOKIE_NAME = 'avalon_session';

export interface SessionTokenPayload {
  sub: string;
  role: string;
  branchId: string | null;
  jti: string;
  sid: string;
  deviceId: string;
  iat: number;
  exp: number;
}

export interface SessionIssueContext {
  sid?: string;
  deviceId?: string;
  deviceLabel?: string;
  ipAddress?: string;
  persistSession?: boolean;
}

function getSessionTtlMs(): number {
  const raw = Number(process.env.AVALON_SESSION_TTL_MS || 0);
  if (Number.isFinite(raw) && raw >= 60_000) return raw;
  return 1000 * 60 * 60 * 8; // 8h default production-grade TTL
}

export function resolveTrustProxySetting(): number | false {
  const raw = (process.env.AVALON_TRUST_PROXY ?? '').trim().toLowerCase();
  if (raw === 'false' || raw === '0' || raw === 'off' || raw === 'no') {
    return false;
  }
  if (raw === 'true' || raw === 'on' || raw === 'yes') {
    return 1; // Never trust unlimited proxy hops
  }
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 10) {
      return Math.floor(parsed);
    }
  }
  if (
    isProductionRuntime() ||
    process.env.RENDER ||
    process.env.K_SERVICE ||
    process.env.RAILWAY_ENVIRONMENT ||
    process.env.RAILWAY_PROJECT_ID ||
    process.env.RAILWAY_PUBLIC_DOMAIN
  ) {
    return 1;
  }
  return false;
}

export function resolveClientIp(req: {
  ip?: string;
  socket?: { remoteAddress?: string };
}): string {
  const candidate = (req.ip || req.socket?.remoteAddress || 'unknown').trim();
  if (candidate.startsWith('::ffff:')) {
    return candidate.slice(7) || 'unknown';
  }
  return candidate || 'unknown';
}

export function isHttpsRequest(req: {
  secure?: boolean;
  protocol?: string;
}): boolean {
  return Boolean(req.secure || req.protocol === 'https');
}

export function parseDeviceLabelFromUserAgent(uaRaw: unknown): string {
  const ua = typeof uaRaw === 'string' ? uaRaw : '';
  if (!ua.trim()) return 'API / Unknown Client';
  let osLabel = 'Unknown OS';
  if (/android/i.test(ua)) osLabel = 'Android';
  else if (/iphone|ipad|ipod/i.test(ua)) osLabel = 'iOS';
  else if (/windows/i.test(ua)) osLabel = 'Windows';
  else if (/macintosh|mac os x/i.test(ua)) osLabel = 'macOS';
  else if (/linux/i.test(ua)) osLabel = 'Linux';

  let browserLabel = 'Browser';
  if (/edg\//i.test(ua)) browserLabel = 'Edge';
  else if (/opr\/|opera/i.test(ua)) browserLabel = 'Opera';
  else if (/firefox|fxios/i.test(ua)) browserLabel = 'Firefox';
  else if (/chrome|crios/i.test(ua)) browserLabel = 'Chrome';
  else if (/safari/i.test(ua)) browserLabel = 'Safari';
  else if (/node|undici|curl|tsx/i.test(ua)) browserLabel = 'API Client';

  return sanitizeDeviceLabelForStorage(`${osLabel} · ${browserLabel}`);
}

export function resolveSanitizedDeviceContext(
  headers: Record<string, unknown>,
  fallbackDeviceId = 'DEV-UNKNOWN'
): {
  deviceId: string;
  deviceLabel: string;
  hasClientDeviceId: boolean;
} {
  const rawHeader = headers['x-avalon-device-id'];
  const headerStr = typeof rawHeader === 'string' ? rawHeader.trim().toUpperCase() : '';
  const hasClientDeviceId = /^DEV-[A-Z0-9-]{4,36}$/.test(headerStr);
  const deviceId = hasClientDeviceId
    ? headerStr
    : sanitizeDeviceIdForStorage(fallbackDeviceId);
  const deviceLabel = parseDeviceLabelFromUserAgent(headers['user-agent']);
  return { deviceId, deviceLabel, hasClientDeviceId };
}

export function parseCookieHeader(rawCookieHeader: unknown): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (typeof rawCookieHeader !== 'string' || !rawCookieHeader.trim()) {
    return cookies;
  }
  for (const part of rawCookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

export function getCookieSameSitePolicy(secure: boolean): 'none' | 'lax' {
  if (!secure) return 'lax';
  const configured = (process.env.AVALON_COOKIE_SAMESITE || '').trim().toLowerCase();
  if (configured === 'lax') return 'lax';
  return 'none';
}

export function buildSessionCookieHeader(
  token: string,
  expiresAtMs: number,
  options: { secure: boolean; sameSite?: 'none' | 'lax' }
): string {
  const secure = isProductionRuntime() || options.secure;
  const sameSite = options.sameSite || getCookieSameSitePolicy(secure);
  const maxAgeSec = Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000));
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
  ];
  if (secure) {
    attrs.push('Secure');
    if (sameSite === 'none') {
      attrs.push('SameSite=None', 'Partitioned');
    } else {
      attrs.push('SameSite=Lax');
    }
  } else {
    attrs.push('SameSite=Lax');
  }
  return attrs.join('; ');
}

export function buildClearSessionCookieHeader(options: {
  secure: boolean;
  sameSite?: 'none' | 'lax';
}): string {
  const secure = isProductionRuntime() || options.secure;
  const sameSite = options.sameSite || getCookieSameSitePolicy(secure);
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (secure) {
    attrs.push('Secure');
    if (sameSite === 'none') {
      attrs.push('SameSite=None', 'Partitioned');
    } else {
      attrs.push('SameSite=Lax');
    }
  } else {
    attrs.push('SameSite=Lax');
  }
  return attrs.join('; ');
}

function normalizeOriginCandidate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'null') return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function validateCsrfRequest(params: {
  method: string;
  originHeader?: unknown;
  refererHeader?: unknown;
  hostHeader?: unknown;
  forwardedHostHeader?: unknown;
  trustProxy: boolean | number;
  isHttps: boolean;
  customClientHeader?: unknown;
  requestedWithHeader?: unknown;
  requireOriginForBrowser?: boolean;
  requireCustomHeader?: boolean;
}): { valid: boolean; reason?: string } {
  if (params.requireCustomHeader) {
    const custom =
      typeof params.customClientHeader === 'string'
        ? params.customClientHeader.trim().toLowerCase()
        : '';
    const reqWith =
      typeof params.requestedWithHeader === 'string'
        ? params.requestedWithHeader.trim().toLowerCase()
        : '';
    if (
      custom !== '1' &&
      custom !== 'true' &&
      custom !== 'avalon-web' &&
      !custom.startsWith('avalon') &&
      reqWith !== 'xmlhttprequest'
    ) {
      return {
        valid: false,
        reason: 'Missing required X-Avalon-Client CSRF protection header.',
      };
    }
  }

  const expectedOrigins = new Set<string>();
  const trustProxyActive = params.trustProxy !== false && params.trustProxy !== 0;
  const rawForwardedHost =
    trustProxyActive && typeof params.forwardedHostHeader === 'string'
      ? params.forwardedHostHeader.split(',')[0].trim()
      : '';
  const rawHost =
    rawForwardedHost ||
    (typeof params.hostHeader === 'string' ? params.hostHeader.trim() : '');

  if (rawHost && /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(rawHost)) {
    const proto = params.isHttps ? 'https' : 'http';
    const hostOrigin = normalizeOriginCandidate(`${proto}://${rawHost}`);
    if (hostOrigin) expectedOrigins.add(hostOrigin);
  }

  const appUrlOrigin = normalizeOriginCandidate(process.env.APP_URL);
  if (appUrlOrigin) expectedOrigins.add(appUrlOrigin);

  if (process.env.RAILWAY_PUBLIC_DOMAIN) {
    const railwayOrigin = normalizeOriginCandidate(`https://${process.env.RAILWAY_PUBLIC_DOMAIN}`);
    if (railwayOrigin) expectedOrigins.add(railwayOrigin);
  }

  const extraOrigins = (process.env.AVALON_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => normalizeOriginCandidate(s))
    .filter((v): v is string => Boolean(v));
  for (const o of extraOrigins) expectedOrigins.add(o);

  const hasOrigin =
    typeof params.originHeader === 'string' && params.originHeader.trim().length > 0;
  const hasReferer =
    typeof params.refererHeader === 'string' && params.refererHeader.trim().length > 0;

  if (!hasOrigin && !hasReferer) {
    if (params.requireOriginForBrowser) {
      return {
        valid: false,
        reason: 'Missing Origin or Referer header on cookie-authenticated mutation.',
      };
    }
    return { valid: true };
  }

  const suppliedOrigin = hasOrigin
    ? normalizeOriginCandidate(params.originHeader)
    : normalizeOriginCandidate(params.refererHeader);

  if (!suppliedOrigin || !expectedOrigins.has(suppliedOrigin)) {
    return {
      valid: false,
      reason: 'Request Origin does not match allowed application origin.',
    };
  }

  return { valid: true };
}

export function signSessionToken(
  user: UserAccount,
  context: SessionIssueContext = {}
): {
  token: string;
  jti: string;
  sid: string;
  deviceId: string;
  expiresAtMs: number;
} {
  const secret = getSessionSecret();
  const nowMs = Date.now();
  const expiresAtMs = nowMs + getSessionTtlMs();
  const jti = crypto.randomUUID();
  const sid = (context.sid || crypto.randomUUID()).trim();
  const deviceId = sanitizeDeviceIdForStorage(context.deviceId, user.deviceId);
  const deviceLabel = sanitizeDeviceLabelForStorage(
    context.deviceLabel || 'API / Direct Client'
  );
  const ipAddress = sanitizeDeviceLabelForStorage(context.ipAddress || 'unknown').slice(
    0,
    64
  );

  if (context.persistSession !== false) {
    createAuthSession({
      sid,
      userId: user.id,
      deviceId,
      deviceLabel,
      ipAddress,
      expiresAtMs,
      createdAt: new Date(nowMs).toISOString(),
    });
  }

  const payloadObj: SessionTokenPayload = {
    sub: user.id,
    role: user.role,
    branchId: user.branchId,
    jti,
    sid,
    deviceId,
    iat: nowMs,
    exp: expiresAtMs,
  };
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('base64url');
  return { token: `${payload}.${sig}`, jti, sid, deviceId, expiresAtMs };
}

export function decodeAndVerifySessionToken(
  token: string,
  requestContext: { ipAddress?: string } = {}
): {
  user: UserAccount;
  payload: SessionTokenPayload;
  session: AuthSessionRecord | null;
} | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const secret = getSessionSecret();
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8')
    ) as Partial<SessionTokenPayload>;
    if (
      !parsed.sub ||
      !parsed.jti ||
      !parsed.exp ||
      !parsed.iat ||
      parsed.exp < Date.now()
    ) {
      return null;
    }
    if (isTokenJtiRevoked(parsed.jti)) {
      return null;
    }
    const found = findStoredUserById(parsed.sub);
    if (!found || found.profile.active === false) {
      return null;
    }
    if (found.tokensValidAfterMs > 0 && parsed.iat < found.tokensValidAfterMs) {
      return null;
    }

    let session: AuthSessionRecord | null = null;
    if (parsed.sid) {
      session = findAuthSessionBySid(parsed.sid);
      if (!session || session.revokedAt !== null || session.expiresAt < Date.now()) {
        return null;
      }
      touchAuthSessionLastSeen(parsed.sid, {
        ipAddress: requestContext.ipAddress,
      });
    }

    return {
      user: found.profile,
      payload: parsed as SessionTokenPayload,
      session,
    };
  } catch {
    return null;
  }
}

export function revokeSessionToken(token: string, reason: string): void {
  const verified = decodeAndVerifySessionToken(token);
  if (!verified) return;
  revokeTokenJti({
    jti: verified.payload.jti,
    userId: verified.user.id,
    expiresAtMs: verified.payload.exp,
    reason,
  });
  if (verified.payload.sid) {
    revokeAuthSessionBySid(verified.payload.sid, reason);
  }
}

export function revokeAllUserSessions(
  userId: string,
  reason = 'REVOKE_ALL',
  options: { exceptSid?: string } = {}
): number {
  const nowMs = Date.now();
  if (!options.exceptSid) {
    setUserTokensValidAfter(userId, nowMs);
  }
  revokeAllUserAuthSessions(userId, reason, options);
  return nowMs;
}

export function verifyUserAccessCode(
  record: StoredUserAuthRecord,
  supplied: unknown
): boolean {
  const normalized = typeof supplied === 'string' ? supplied.trim().toUpperCase() : '';
  if (!normalized) return false;
  const candidateHash = crypto.scryptSync(normalized, record.salt, 32);
  const storedBuf = Buffer.from(record.codeHash, 'hex');
  if (candidateHash.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(candidateHash, storedBuf);
}

// =========================================================================
// LOGIN RATE LIMITING & ACCOUNT LOCKOUT (Persisted in SQLite)
// =========================================================================

function getMaxAccountAttempts(): number {
  const n = Number(process.env.AVALON_LOGIN_MAX_ATTEMPTS || 5);
  return Number.isFinite(n) && n >= 2 ? Math.floor(n) : 5;
}

function getLockoutDurationMs(): number {
  const n = Number(process.env.AVALON_LOGIN_LOCKOUT_MS || 15 * 60 * 1000);
  return Number.isFinite(n) && n >= 1000 ? Math.floor(n) : 15 * 60 * 1000;
}

function getIpAccountMaxAttempts(): number {
  const n = Number(process.env.AVALON_LOGIN_IP_ACCT_MAX_ATTEMPTS || 8);
  return Number.isFinite(n) && n >= 3 ? Math.floor(n) : 8;
}

function getDeviceMaxAttempts(): number {
  const n = Number(process.env.AVALON_LOGIN_DEVICE_MAX_ATTEMPTS || 12);
  return Number.isFinite(n) && n >= 3 ? Math.floor(n) : 12;
}

function getIpWindowMaxAttempts(): number {
  // Raised CGNAT-safe high-watermark anti-spray threshold (default 120 instead of 30)
  const n = Number(process.env.AVALON_LOGIN_IP_MAX_ATTEMPTS || 120);
  return Number.isFinite(n) && n >= 10 ? Math.floor(n) : 120;
}

function checkAttemptBucket(
  attemptKey: string,
  lockMs: number,
  nowMs: number,
  statusCode: number,
  errorBuilder: (retrySec: number) => string
): {
  allowed: boolean;
  statusCode?: number;
  retryAfterSeconds?: number;
  error?: string;
} {
  const rec = getLoginAttemptRecord(attemptKey);
  if (!rec) return { allowed: true };
  if (rec.lockedUntil > nowMs) {
    const retrySec = Math.max(1, Math.ceil((rec.lockedUntil - nowMs) / 1000));
    return {
      allowed: false,
      statusCode,
      retryAfterSeconds: retrySec,
      error: errorBuilder(retrySec),
    };
  }
  if (nowMs - rec.firstFailedAt > lockMs) {
    deleteLoginAttemptRecord(attemptKey);
  }
  return { allowed: true };
}

function incrementAttemptBucket(
  attemptKey: string,
  threshold: number,
  lockMs: number,
  nowMs: number
): { locked: boolean; lockedUntil: number | null; count: number } {
  const prev = getLoginAttemptRecord(attemptKey);
  const windowExpired = !prev || nowMs - prev.firstFailedAt > lockMs;
  const nextCount = windowExpired ? 1 : prev.failedCount + 1;
  const nextLockedUntil = nextCount >= threshold ? nowMs + lockMs : 0;
  saveLoginAttemptRecord({
    attemptKey,
    failedCount: nextCount,
    firstFailedAt: windowExpired ? nowMs : prev.firstFailedAt,
    lastAttemptAt: nowMs,
    lockedUntil: nextLockedUntil,
  });
  return {
    locked: nextLockedUntil > 0,
    lockedUntil: nextLockedUntil > 0 ? nextLockedUntil : null,
    count: nextCount,
  };
}

export function checkLoginAllowed(
  email: string,
  clientIp: string,
  deviceId?: string
): {
  allowed: boolean;
  statusCode?: number;
  retryAfterSeconds?: number;
  error?: string;
} {
  const nowMs = Date.now();
  const lockMs = getLockoutDurationMs();
  const cleanEmail = email.trim().toLowerCase();
  const cleanIp = clientIp.trim();
  const cleanDevice =
    deviceId && /^DEV-[A-Z0-9-]{4,36}$/i.test(deviceId.trim())
      ? deviceId.trim().toUpperCase()
      : '';

  // 1. CGNAT high-watermark anti-spray guard
  if (cleanIp && cleanIp !== 'unknown') {
    const ipGate = checkAttemptBucket(
      `ip:${cleanIp}`,
      lockMs,
      nowMs,
      429,
      (sec) => `Too many failed sign-in attempts from this network. Retry in ${sec} seconds.`
    );
    if (!ipGate.allowed) return ipGate;
  }

  // 2. Per-device bucket (only when a valid client device identifier is supplied)
  if (cleanDevice && cleanDevice !== 'DEV-UNKNOWN') {
    const devGate = checkAttemptBucket(
      `device:${cleanDevice}`,
      lockMs,
      nowMs,
      429,
      (sec) => `Too many failed sign-in attempts from this device. Retry in ${sec} seconds.`
    );
    if (!devGate.allowed) return devGate;
  }

  // 3. CGNAT-safe (IP + account) pair bucket
  if (cleanIp && cleanIp !== 'unknown' && cleanEmail) {
    const ipAcctGate = checkAttemptBucket(
      `ip_acct:${cleanIp}:${cleanEmail}`,
      lockMs,
      nowMs,
      429,
      (sec) => `Too many failed attempts for this account from your network. Retry in ${sec} seconds.`
    );
    if (!ipAcctGate.allowed) return ipAcctGate;
  }

  // 4. Per-account lockout bucket
  if (cleanEmail) {
    const acctGate = checkAttemptBucket(
      `acct:${cleanEmail}`,
      lockMs,
      nowMs,
      423,
      (sec) => `Account temporarily locked due to repeated failed attempts. Retry in ${sec} seconds or contact Owner.`
    );
    if (!acctGate.allowed) return acctGate;
  }

  return { allowed: true };
}

export function recordFailedLoginAttempt(
  email: string,
  clientIp: string,
  deviceId?: string
): {
  accountLocked: boolean;
  lockedUntil: number | null;
  failedCount: number;
} {
  const nowMs = Date.now();
  const maxAcct = getMaxAccountAttempts();
  const maxIpAcct = getIpAccountMaxAttempts();
  const maxDevice = getDeviceMaxAttempts();
  const maxIp = getIpWindowMaxAttempts();
  const lockMs = getLockoutDurationMs();

  const cleanEmail = email.trim().toLowerCase();
  const cleanIp = clientIp.trim();
  const cleanDevice =
    deviceId && /^DEV-[A-Z0-9-]{4,36}$/i.test(deviceId.trim())
      ? deviceId.trim().toUpperCase()
      : '';

  let accountLocked = false;
  let lockedUntil: number | null = null;
  let failedCount = 1;

  if (cleanEmail) {
    const acctRes = incrementAttemptBucket(`acct:${cleanEmail}`, maxAcct, lockMs, nowMs);
    accountLocked = acctRes.locked;
    lockedUntil = acctRes.lockedUntil;
    failedCount = acctRes.count;
  }

  if (cleanIp && cleanIp !== 'unknown' && cleanEmail) {
    incrementAttemptBucket(`ip_acct:${cleanIp}:${cleanEmail}`, maxIpAcct, lockMs, nowMs);
  }

  if (cleanDevice && cleanDevice !== 'DEV-UNKNOWN') {
    incrementAttemptBucket(`device:${cleanDevice}`, maxDevice, lockMs, nowMs);
  }

  if (cleanIp && cleanIp !== 'unknown') {
    incrementAttemptBucket(`ip:${cleanIp}`, maxIp, lockMs, nowMs);
  }

  return { accountLocked, lockedUntil, failedCount };
}

export function clearAccountLockout(
  email: string,
  clientIp?: string,
  deviceId?: string
): void {
  const cleanEmail = email.trim().toLowerCase();
  if (cleanEmail) {
    deleteLoginAttemptsForEmail(cleanEmail);
  }
  const cleanIp = (clientIp || '').trim();
  if (cleanIp && cleanIp !== 'unknown' && cleanEmail) {
    deleteLoginAttemptRecord(`ip_acct:${cleanIp}:${cleanEmail}`);
  }
  const cleanDevice =
    deviceId && /^DEV-[A-Z0-9-]{4,36}$/i.test(deviceId.trim())
      ? deviceId.trim().toUpperCase()
      : '';
  if (cleanDevice && cleanDevice !== 'DEV-UNKNOWN') {
    deleteLoginAttemptRecord(`device:${cleanDevice}`);
  }
}

// =========================================================================
// RFC 6238 TOTP MFA SUPPORT + RECOVERY CODES
// =========================================================================

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function encodeBase32(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpCode(secretBase32: string, timestampMs = Date.now()): string {
  const counter = Math.floor(timestampMs / 1000 / 30);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));
  const key = decodeBase32(secretBase32);
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binCode =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binCode % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secretBase32: string, code: string, nowMs = Date.now()): boolean {
  const clean = code.trim();
  if (!/^\d{6}$/.test(clean)) return false;
  for (const stepOffset of [-1, 0, 1]) {
    const candidate = generateTotpCode(secretBase32, nowMs + stepOffset * 30_000);
    if (crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(clean))) {
      return true;
    }
  }
  return false;
}

interface StoredRecoveryHash {
  salt: string;
  hash: string;
}

function hashRecoveryCode(code: string): StoredRecoveryHash {
  const salt = crypto.randomBytes(16).toString('hex');
  const norm = code.trim().toUpperCase();
  const hash = crypto.scryptSync(norm, salt, 32).toString('hex');
  return { salt, hash };
}

function verifyRecoveryCode(code: string, stored: StoredRecoveryHash): boolean {
  const norm = code.trim().toUpperCase();
  const cand = crypto.scryptSync(norm, stored.salt, 32);
  const expected = Buffer.from(stored.hash, 'hex');
  if (cand.length !== expected.length) return false;
  return crypto.timingSafeEqual(cand, expected);
}

export function setupUserMfa(user: UserAccount): {
  secret: string;
  otpauthUrl: string;
} {
  const secret = encodeBase32(crypto.randomBytes(20));
  const encrypted = encryptSensitiveValue(secret);
  const nowIso = new Date().toISOString();
  saveUserMfaRecord({
    userId: user.id,
    mfaEnabled: false,
    totpSecretEnc: encrypted,
    recoveryCodesHashJson: null,
    verifiedAt: null,
    updatedAt: nowIso,
  });
  const label = encodeURIComponent(`AVALON:${user.email}`);
  const otpauthUrl = `otpauth://totp/${label}?secret=${secret}&issuer=AVALON&algorithm=SHA1&digits=6&period=30`;
  return { secret, otpauthUrl };
}

export function enableUserMfa(
  userId: string,
  totpCode: string
): { enabled: boolean; recoveryCodes?: string[]; error?: string } {
  const rec = getUserMfaRecord(userId);
  if (!rec || !rec.totpSecretEnc) {
    return { enabled: false, error: 'MFA setup has not been initiated for this account.' };
  }
  const secret = decryptSensitiveValue(rec.totpSecretEnc);
  if (!verifyTotpCode(secret, totpCode)) {
    return { enabled: false, error: 'Invalid 6-digit verification code.' };
  }
  const recoveryCodes = Array.from({ length: 8 }, () =>
    crypto.randomBytes(4).toString('hex').toUpperCase()
  );
  const hashedCodes = recoveryCodes.map(hashRecoveryCode);
  const nowIso = new Date().toISOString();
  saveUserMfaRecord({
    userId,
    mfaEnabled: true,
    totpSecretEnc: rec.totpSecretEnc,
    recoveryCodesHashJson: JSON.stringify(hashedCodes),
    verifiedAt: nowIso,
    updatedAt: nowIso,
  });
  return { enabled: true, recoveryCodes };
}

export function verifyUserMfaChallenge(userId: string, suppliedCode: string): boolean {
  const rec = getUserMfaRecord(userId);
  if (!rec || !rec.mfaEnabled || !rec.totpSecretEnc) return true;
  const clean = suppliedCode.trim();
  if (!clean) return false;

  const secret = decryptSensitiveValue(rec.totpSecretEnc);
  if (verifyTotpCode(secret, clean)) {
    return true;
  }

  // Fallback: single-use recovery code
  if (rec.recoveryCodesHashJson) {
    const hashes = JSON.parse(rec.recoveryCodesHashJson) as StoredRecoveryHash[];
    const matchIdx = hashes.findIndex((h) => verifyRecoveryCode(clean, h));
    if (matchIdx !== -1) {
      const remaining = hashes.filter((_, idx) => idx !== matchIdx);
      saveUserMfaRecord({
        ...rec,
        recoveryCodesHashJson: JSON.stringify(remaining),
        updatedAt: new Date().toISOString(),
      });
      return true;
    }
  }
  return false;
}

export function disableUserMfa(userId: string, suppliedCode: string): boolean {
  const rec = getUserMfaRecord(userId);
  if (!rec || !rec.mfaEnabled) return false;
  if (!verifyUserMfaChallenge(userId, suppliedCode)) {
    return false;
  }
  saveUserMfaRecord({
    userId,
    mfaEnabled: false,
    totpSecretEnc: null,
    recoveryCodesHashJson: null,
    verifiedAt: null,
    updatedAt: new Date().toISOString(),
  });
  return true;
}

export function getUserMfaStatus(userId: string): {
  mfaEnabled: boolean;
  verifiedAt: string | null;
  recoveryCodesRemaining: number;
} {
  const rec = getUserMfaRecord(userId);
  if (!rec) {
    return { mfaEnabled: false, verifiedAt: null, recoveryCodesRemaining: 0 };
  }
  const codes = rec.recoveryCodesHashJson
    ? (JSON.parse(rec.recoveryCodesHashJson) as StoredRecoveryHash[])
    : [];
  return {
    mfaEnabled: rec.mfaEnabled,
    verifiedAt: rec.verifiedAt,
    recoveryCodesRemaining: codes.length,
  };
}

const SENSITIVE_KEY_RE =
  /accesscode|codehash|salt|password|secret|token|totp|recovery|backupkey|pin|otp|authorization/i;

export function redactForLog(input: unknown): unknown {
  if (Array.isArray(input)) {
    return input.map(redactForLog);
  }
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY_RE.test(k) ? '[REDACTED]' : redactForLog(v);
    }
    return out;
  }
  return input;
}
