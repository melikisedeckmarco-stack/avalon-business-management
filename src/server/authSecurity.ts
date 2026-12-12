import crypto from 'node:crypto';
import {
  deleteLoginAttemptRecord,
  findStoredUserById,
  getLoginAttemptRecord,
  getUserMfaRecord,
  isTokenJtiRevoked,
  revokeTokenJti,
  saveLoginAttemptRecord,
  saveUserMfaRecord,
  setUserTokensValidAfter,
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
    if (configured.length < 32) {
      throw new Error(
        'FATAL SECURITY CONFIGURATION: AVALON_SESSION_SECRET (>= 32 characters) must be set when NODE_ENV=production. Refusing to generate an ephemeral session key.'
      );
    }
    return configured;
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
    if (configured.length < 32) {
      throw new Error(
        'FATAL SECURITY CONFIGURATION: AVALON_BACKUP_ENCRYPTION_KEY (>= 32 characters) must be set when NODE_ENV=production. Unencrypted backups are disabled in production.'
      );
    }
    return configured;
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

export interface SessionTokenPayload {
  sub: string;
  role: string;
  branchId: string | null;
  jti: string;
  iat: number;
  exp: number;
}

function getSessionTtlMs(): number {
  const raw = Number(process.env.AVALON_SESSION_TTL_MS || 0);
  if (Number.isFinite(raw) && raw >= 60_000) return raw;
  return 1000 * 60 * 60 * 8; // 8h default production-grade TTL
}

export function signSessionToken(user: UserAccount): {
  token: string;
  jti: string;
  expiresAtMs: number;
} {
  const secret = getSessionSecret();
  const nowMs = Date.now();
  const expiresAtMs = nowMs + getSessionTtlMs();
  const jti = crypto.randomUUID();
  const payloadObj: SessionTokenPayload = {
    sub: user.id,
    role: user.role,
    branchId: user.branchId,
    jti,
    iat: nowMs,
    exp: expiresAtMs,
  };
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('base64url');
  return { token: `${payload}.${sig}`, jti, expiresAtMs };
}

export function decodeAndVerifySessionToken(token: string): {
  user: UserAccount;
  payload: SessionTokenPayload;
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
    return {
      user: found.profile,
      payload: parsed as SessionTokenPayload,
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
}

export function revokeAllUserSessions(userId: string): number {
  const nowMs = Date.now();
  setUserTokensValidAfter(userId, nowMs);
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

function getIpWindowMaxAttempts(): number {
  const n = Number(process.env.AVALON_LOGIN_IP_MAX_ATTEMPTS || 30);
  return Number.isFinite(n) && n >= 5 ? Math.floor(n) : 30;
}

export function checkLoginAllowed(email: string, clientIp: string): {
  allowed: boolean;
  statusCode?: number;
  retryAfterSeconds?: number;
  error?: string;
} {
  const nowMs = Date.now();
  const lockMs = getLockoutDurationMs();

  if (clientIp) {
    const ipRec = getLoginAttemptRecord(`ip:${clientIp}`);
    if (ipRec) {
      if (ipRec.lockedUntil > nowMs) {
        const retrySec = Math.max(1, Math.ceil((ipRec.lockedUntil - nowMs) / 1000));
        return {
          allowed: false,
          statusCode: 429,
          retryAfterSeconds: retrySec,
          error: `Too many failed sign-in attempts from this network. Retry in ${retrySec} seconds.`,
        };
      }
      if (nowMs - ipRec.firstFailedAt > lockMs) {
        deleteLoginAttemptRecord(`ip:${clientIp}`);
      }
    }
  }

  if (email) {
    const acctRec = getLoginAttemptRecord(`acct:${email}`);
    if (acctRec) {
      if (acctRec.lockedUntil > nowMs) {
        const retrySec = Math.max(1, Math.ceil((acctRec.lockedUntil - nowMs) / 1000));
        return {
          allowed: false,
          statusCode: 423,
          retryAfterSeconds: retrySec,
          error: `Account temporarily locked due to repeated failed attempts. Retry in ${retrySec} seconds or contact Owner.`,
        };
      }
      if (nowMs - acctRec.firstFailedAt > lockMs) {
        deleteLoginAttemptRecord(`acct:${email}`);
      }
    }
  }

  return { allowed: true };
}

export function recordFailedLoginAttempt(email: string, clientIp: string): {
  accountLocked: boolean;
  lockedUntil: number | null;
  failedCount: number;
} {
  const nowMs = Date.now();
  const maxAcct = getMaxAccountAttempts();
  const maxIp = getIpWindowMaxAttempts();
  const lockMs = getLockoutDurationMs();

  let accountLocked = false;
  let lockedUntil: number | null = null;
  let failedCount = 1;

  if (email) {
    const key = `acct:${email}`;
    const prev = getLoginAttemptRecord(key);
    const windowExpired = !prev || nowMs - prev.firstFailedAt > lockMs;
    const nextCount = windowExpired ? 1 : prev.failedCount + 1;
    const nextLockedUntil = nextCount >= maxAcct ? nowMs + lockMs : 0;
    saveLoginAttemptRecord({
      attemptKey: key,
      failedCount: nextCount,
      firstFailedAt: windowExpired ? nowMs : prev.firstFailedAt,
      lastAttemptAt: nowMs,
      lockedUntil: nextLockedUntil,
    });
    failedCount = nextCount;
    if (nextLockedUntil > 0) {
      accountLocked = true;
      lockedUntil = nextLockedUntil;
    }
  }

  if (clientIp) {
    const ipKey = `ip:${clientIp}`;
    const prevIp = getLoginAttemptRecord(ipKey);
    const windowExpired = !prevIp || nowMs - prevIp.firstFailedAt > lockMs;
    const nextCount = windowExpired ? 1 : prevIp.failedCount + 1;
    const nextLockedUntil = nextCount >= maxIp ? nowMs + lockMs : 0;
    saveLoginAttemptRecord({
      attemptKey: ipKey,
      failedCount: nextCount,
      firstFailedAt: windowExpired ? nowMs : prevIp.firstFailedAt,
      lastAttemptAt: nowMs,
      lockedUntil: nextLockedUntil,
    });
  }

  return { accountLocked, lockedUntil, failedCount };
}

export function clearAccountLockout(email: string): void {
  if (email) {
    deleteLoginAttemptRecord(`acct:${email.trim().toLowerCase()}`);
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
