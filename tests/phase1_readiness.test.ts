import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import {
  archiveOperationalLogsBefore,
  closeDb,
  findStoredUserById,
  getBusinessState,
  getDbIntegrityReport,
  getMoneyState,
  resetAllDemoStates,
  saveBusinessState,
  saveMoneyState,
  withDbTransaction,
} from '../src/db/sqliteStore.ts';
import {
  generateTotpCode,
  isDemoLoginAllowed,
  redactForLog,
  validateStartupSecurityConfig,
} from '../src/server/authSecurity.ts';
import {
  createDatabaseBackup,
  restoreDatabaseFromBackup,
  verifyDatabaseBackup,
} from '../src/server/backupManager.ts';

const BASE_URL = 'http://127.0.0.1:3000';

async function login(email: unknown, accessCode: unknown, mfaCode?: string) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      accessCode,
      ...(mfaCode ? { mfaCode } : {}),
    }),
  });
  const body = (await res.json()) as {
    token?: string;
    mfaRequired?: boolean;
    error?: string;
    user?: { id: string; role: string; email: string; name: string };
  };
  return { status: res.status, body, headers: res.headers };
}

async function api<T = Record<string, unknown>>(
  reqPath: string,
  token: string,
  options: RequestInit = {}
): Promise<{ status: number; body: T; headers: Headers }> {
  const headers = new Headers(options.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(`${BASE_URL}${reqPath}`, { ...options, headers });
  const text = await res.text();
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { raw: text };
  }
  return { status: res.status, body: parsed as T, headers: res.headers };
}

test('Phase 1.1: SQLite Migration 002, Non-Truncating Audit/Stock History, Archival & Rollback', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avalon-p1-db-'));
  const tmpDb = path.join(tmpDir, 'p1.sqlite');
  const prevDbEnv = process.env.AVALON_DB_PATH;
  process.env.AVALON_DB_PATH = tmpDb;

  try {
    closeDb();
    resetAllDemoStates();

    const health = getDbIntegrityReport();
    assert.equal(health.journalMode, 'wal');
    assert.equal(health.integrityCheck, 'ok');
    assert.equal(health.foreignKeyViolations, 0);
    assert.ok(health.appliedMigrations.includes('001_initial_money_and_business'));
    assert.ok(health.appliedMigrations.includes('002_phase1_integrity_auth_backups'));

    // Verify 350+ money audit logs are NOT truncated at 250/300
    const mState = getMoneyState();
    const baseMoneyAuditCount = mState.auditLogs.length;
    const oldTs = new Date(Date.now() - 120 * 86_400_000).toISOString();
    const extraAudit = Array.from({ length: 340 }, (_, i) => ({
      id: `aud-bulk-${i}`,
      timestamp: i < 40 ? oldTs : new Date().toISOString(),
      userId: 'usr-owner-01',
      userName: 'Owner',
      userRole: 'OWNER' as const,
      branchId: 'br-kariakoo',
      deviceId: 'DEV-1',
      action: 'LOGIN' as const,
      summary: `Audit ${i}`,
      severity: 'INFO' as const,
    }));
    mState.auditLogs = [...extraAudit, ...mState.auditLogs];
    saveMoneyState(mState);

    closeDb();
    const mReloaded = getMoneyState();
    assert.equal(
      mReloaded.auditLogs.length,
      baseMoneyAuditCount + 340,
      'SQLite must never silently truncate audit logs beyond 300 entries'
    );

    // Verify 650+ business stock movements are NOT truncated at 600
    const bState = getBusinessState();
    const baseMovCount = bState.stockMovements.length;
    const extraMov = Array.from({ length: 650 }, (_, i) => ({
      id: `mov-bulk-${i}`,
      businessId: 'biz-dldm',
      branchId: 'sb-dldm-krk',
      productId: 'prd-dldm-1',
      variantId: null,
      productName: 'Paracetamol',
      sku: 'MED-PARA-100',
      referenceId: `ref-bulk-${i}`,
      type: 'SALE_DEDUCTION' as const,
      quantityDelta: -1,
      balanceAfter: 10,
      unitCostTzs: 500,
      referenceCode: `BULK-${i}`,
      reason: 'Bulk volume test',
      performedByUserId: 'usr-owner-01',
      performedByName: 'Owner',
      createdAt: i < 50 ? oldTs : new Date().toISOString(),
    }));
    bState.stockMovements = [...extraMov, ...bState.stockMovements];
    saveBusinessState(bState);

    closeDb();
    const bReloaded = getBusinessState();
    assert.equal(
      bReloaded.stockMovements.length,
      baseMovCount + 650,
      'SQLite must never silently truncate stock movements beyond 600 entries'
    );

    // Test safe archival (moves old records into *_archive without losing total count)
    const cutoffIso = new Date(Date.now() - 90 * 86_400_000).toISOString();
    const archResult = archiveOperationalLogsBefore(cutoffIso);
    assert.equal(archResult.moneyAuditArchived, 40);
    assert.equal(archResult.stockMovementsArchived, 50);

    const postArchHealth = getDbIntegrityReport();
    assert.equal(postArchHealth.tableCounts.money_audit_logs_archive, 40);
    assert.equal(postArchHealth.tableCounts.biz_stock_movements_archive, 50);
    assert.equal(
      postArchHealth.tableCounts.money_audit_logs +
        postArchHealth.tableCounts.money_audit_logs_archive,
      baseMoneyAuditCount + 340
    );

    // Test transaction rollback atomicity
    assert.throws(() => {
      withDbTransaction(() => {
        const s = getMoneyState();
        s.branches[0].name = 'SHOULD_ROLLBACK';
        saveMoneyState(s);
        throw new Error('Forced abort');
      });
    }, /Forced abort/);

    const afterRollback = getMoneyState();
    assert.notEqual(afterRollback.branches[0].name, 'SHOULD_ROLLBACK');

    // Verify demo flag is preserved cleanly on seeded users
    const ownerAuth = findStoredUserById('usr-owner-01');
    assert.equal(ownerAuth?.isDemoAccount, true);
    closeDb();
  } finally {
    if (prevDbEnv === undefined) delete process.env.AVALON_DB_PATH;
    else process.env.AVALON_DB_PATH = prevDbEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 1.2: Production Secret Guard, Demo Block Policy & Log Redaction', () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevSecret = process.env.AVALON_SESSION_SECRET;
  const prevBakKey = process.env.AVALON_BACKUP_ENCRYPTION_KEY;
  const prevDisableDemo = process.env.AVALON_DISABLE_DEMO_LOGIN;

  try {
    process.env.NODE_ENV = 'production';
    delete process.env.AVALON_SESSION_SECRET;
    delete process.env.AVALON_BACKUP_ENCRYPTION_KEY;
    assert.throws(
      () => validateStartupSecurityConfig(),
      /AVALON_SESSION_SECRET/,
      'Production boot MUST refuse missing AVALON_SESSION_SECRET'
    );
    assert.equal(isDemoLoginAllowed(), false, 'Demo logins MUST be disabled in production');

    process.env.AVALON_SESSION_SECRET = 'short-secret';
    assert.throws(
      () => validateStartupSecurityConfig(),
      /32 characters/,
      'Production boot MUST reject weak short AVALON_SESSION_SECRET'
    );

    process.env.AVALON_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
    assert.throws(
      () => validateStartupSecurityConfig(),
      /AVALON_BACKUP_ENCRYPTION_KEY/,
      'Production boot MUST refuse missing AVALON_BACKUP_ENCRYPTION_KEY'
    );

    process.env.AVALON_BACKUP_ENCRYPTION_KEY = 'short-backup-key';
    assert.throws(
      () => validateStartupSecurityConfig(),
      /32 characters/,
      'Production boot MUST reject weak short AVALON_BACKUP_ENCRYPTION_KEY'
    );

    process.env.AVALON_BACKUP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
    assert.doesNotThrow(() => validateStartupSecurityConfig());

    const redacted = redactForLog({
      user: 'amina',
      accessCode: 'SECRET123',
      totpSecret: 'ABCDEF',
      nested: { otp: '123456', note: 'safe' },
    }) as {
      user: string;
      accessCode: string;
      totpSecret: string;
      nested: { otp: string; note: string };
    };
    assert.equal(redacted.user, 'amina');
    assert.equal(redacted.accessCode, '[REDACTED]');
    assert.equal(redacted.totpSecret, '[REDACTED]');
    assert.equal(redacted.nested.otp, '[REDACTED]');
    assert.equal(redacted.nested.note, 'safe');
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevSecret === undefined) delete process.env.AVALON_SESSION_SECRET;
    else process.env.AVALON_SESSION_SECRET = prevSecret;
    if (prevBakKey === undefined) delete process.env.AVALON_BACKUP_ENCRYPTION_KEY;
    else process.env.AVALON_BACKUP_ENCRYPTION_KEY = prevBakKey;
    if (prevDisableDemo === undefined) delete process.env.AVALON_DISABLE_DEMO_LOGIN;
    else process.env.AVALON_DISABLE_DEMO_LOGIN = prevDisableDemo;
  }
});

test('Phase 1.3: Live Auth Security (Logout Revocation, Session Revoke, Lockout, Unlock, MFA & Access Code Rotation)', async () => {
  const owner = await login('amina.mwangi@avaloninvestment.co.tz', 'AVALON-OWN');
  assert.equal(owner.status, 200);
  const ownerToken = owner.body.token!;

  const reset = await api('/api/demo/reset', ownerToken, { method: 'POST' });
  assert.equal(reset.status, 200);

  // Runtime mode endpoint
  const modeRes = await api<{ productionMode: boolean; demoModeAllowed: boolean }>(
    '/api/auth/runtime-mode',
    ''
  );
  assert.equal(modeRes.status, 200);
  assert.equal(modeRes.body.demoModeAllowed, true);

  // Create dedicated temp employee for security tests
  const empEmail = 'sec.audit.staff@avalondldm.co.tz';
  const createEmp = await api<{ employee: { id: string } }>(
    '/api/business/employees',
    ownerToken,
    {
      method: 'POST',
      body: JSON.stringify({
        name: 'Security Audit Staff',
        email: empEmail,
        role: 'CASHIER',
        businessId: 'biz-dldm',
        branchId: 'sb-dldm-krk',
        accessCode: 'SEC-STAFF-1',
      }),
    }
  );
  assert.equal(createEmp.status, 201);
  const empId = createEmp.body.employee.id;
  await api('/api/auth/unlock-account', ownerToken, {
    method: 'POST',
    body: JSON.stringify({ email: empEmail }),
  });

  // 1. Logout immediately revokes token JTI
  const empLogin1 = await login(empEmail, 'SEC-STAFF-1');
  assert.equal(empLogin1.status, 200);
  const tok1 = empLogin1.body.token!;
  const logoutRes = await api('/api/auth/logout', tok1, { method: 'POST' });
  assert.equal(logoutRes.status, 200);

  const reuseRevoked = await api('/api/auth/me', tok1);
  assert.equal(reuseRevoked.status, 401, 'Logged-out token must fail immediately');

  // 2. Owner revokes all sessions for employee
  const empLogin2 = await login(empEmail, 'SEC-STAFF-1');
  assert.equal(empLogin2.status, 200);
  const tok2 = empLogin2.body.token!;
  const revokeAll = await api('/api/auth/revoke-sessions', ownerToken, {
    method: 'POST',
    body: JSON.stringify({ userId: empId }),
  });
  assert.equal(revokeAll.status, 200);
  const checkAfterRevokeAll = await api('/api/auth/me', tok2);
  assert.equal(checkAfterRevokeAll.status, 401);

  // 3. MFA Setup -> Enable -> Login Enforcement -> Recovery Code -> Disable
  const empLogin3 = await login(empEmail, 'SEC-STAFF-1');
  assert.equal(empLogin3.status, 200);
  const tok3 = empLogin3.body.token!;

  const mfaSetup = await api<{ secret: string; otpauthUrl: string }>(
    '/api/auth/mfa/setup',
    tok3,
    { method: 'POST' }
  );
  assert.equal(mfaSetup.status, 200);
  assert.ok(mfaSetup.body.secret.length >= 16);
  assert.ok(mfaSetup.body.otpauthUrl.startsWith('otpauth://totp/'));

  const validTotp = generateTotpCode(mfaSetup.body.secret);
  const mfaEnable = await api<{ ok: boolean; recoveryCodes: string[] }>(
    '/api/auth/mfa/enable',
    tok3,
    {
      method: 'POST',
      body: JSON.stringify({ code: validTotp }),
    }
  );
  assert.equal(mfaEnable.status, 200);
  assert.equal(mfaEnable.body.recoveryCodes.length, 8);

  // Login without MFA code must prompt mfaRequired
  const noMfaLogin = await login(empEmail, 'SEC-STAFF-1');
  assert.equal(noMfaLogin.status, 401);
  assert.equal(noMfaLogin.body.mfaRequired, true);

  // Login with valid TOTP succeeds
  const totpLogin = await login(empEmail, 'SEC-STAFF-1', generateTotpCode(mfaSetup.body.secret));
  assert.equal(totpLogin.status, 200);

  // Login with single-use recovery code succeeds once, then fails on reuse
  const recoveryCode = mfaEnable.body.recoveryCodes[0];
  const recLogin1 = await login(empEmail, 'SEC-STAFF-1', recoveryCode);
  assert.equal(recLogin1.status, 200);
  const recLogin2 = await login(empEmail, 'SEC-STAFF-1', recoveryCode);
  assert.equal(recLogin2.status, 401);

  // Disable MFA cleanly
  const mfaDisable = await api('/api/auth/mfa/disable', totpLogin.body.token!, {
    method: 'POST',
    body: JSON.stringify({
      accessCode: 'SEC-STAFF-1',
      code: generateTotpCode(mfaSetup.body.secret),
    }),
  });
  assert.equal(mfaDisable.status, 200);

  // 4. Access code rotation revokes old token and clears is_demo_account
  const rotRes = await api<{ ok: boolean; token: string }>(
    '/api/auth/change-access-code',
    totpLogin.body.token!,
    {
      method: 'POST',
      body: JSON.stringify({
        currentAccessCode: 'SEC-STAFF-1',
        newAccessCode: 'NEW-STRONG-CODE-99',
      }),
    }
  );
  assert.equal(rotRes.status, 200);
  const oldTokCheck = await api('/api/auth/me', totpLogin.body.token!);
  assert.equal(oldTokCheck.status, 401);
  const newTokCheck = await api('/api/auth/me', rotRes.body.token);
  assert.equal(newTokCheck.status, 200);

  // 5. Login rate limiting / account lockout after 5 bad attempts -> 423 -> Owner unlock
  await api('/api/auth/unlock-account', ownerToken, {
    method: 'POST',
    body: JSON.stringify({ email: empEmail }),
  });
  for (let i = 0; i < 4; i++) {
    const bad = await login(empEmail, `BAD-CODE-${i}`);
    assert.equal(bad.status, 401);
  }
  const lockedAttempt = await login(empEmail, 'BAD-CODE-5');
  assert.equal(lockedAttempt.status, 423);

  // Even valid password is blocked while locked
  const blockedValid = await login(empEmail, 'NEW-STRONG-CODE-99');
  assert.equal(blockedValid.status, 423);

  // Owner unlocks account
  const unlockRes = await api('/api/auth/unlock-account', ownerToken, {
    method: 'POST',
    body: JSON.stringify({ email: empEmail }),
  });
  assert.equal(unlockRes.status, 200);
  const afterUnlock = await login(empEmail, 'NEW-STRONG-CODE-99');
  assert.equal(afterUnlock.status, 200);

  // Clean demo baseline
  await api('/api/demo/reset', ownerToken, { method: 'POST' });
});

test('Phase 1.4: Encrypted Backups, Tamper Rejection, Off-Site Replication, Restore Verification & Admin Endpoints', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avalon-bak-test-'));
  const tmpLiveDir = path.join(tmpDir, 'live');
  fs.mkdirSync(tmpLiveDir, { recursive: true });
  const tmpDb = path.join(tmpLiveDir, 'live.sqlite');
  const tmpBakDir = path.join(tmpDir, 'backups');
  const tmpOffsiteDir = path.join(tmpDir, 'offsite');
  const prevDb = process.env.AVALON_DB_PATH;
  const prevBak = process.env.AVALON_BACKUP_DIR;
  const prevOffsite = process.env.AVALON_OFFSITE_BACKUP_DIR;
  const prevKey = process.env.AVALON_BACKUP_ENCRYPTION_KEY;

  process.env.AVALON_DB_PATH = tmpDb;
  process.env.AVALON_BACKUP_DIR = tmpBakDir;
  process.env.AVALON_OFFSITE_BACKUP_DIR = tmpOffsiteDir;
  process.env.AVALON_BACKUP_ENCRYPTION_KEY = 'Avalon-Test-Backup-Encryption-Key-2026!';

  try {
    closeDb();
    resetAllDemoStates();

    const mBefore = getMoneyState();
    const bBefore = getBusinessState();

    // Create AES-256-GCM encrypted backup + off-site copy
    const created = createDatabaseBackup({ backupType: 'MANUAL' });
    assert.equal(created.record.encrypted, true);
    assert.ok(fs.existsSync(created.backupPath));
    assert.ok(fs.existsSync(created.manifestPath));
    assert.ok(created.record.offSiteTarget && fs.existsSync(created.record.offSiteTarget));

    // Verify encrypted backup integrity
    const verifyOk = verifyDatabaseBackup({ backupId: created.record.id });
    assert.equal(verifyOk.valid, true);
    assert.equal(verifyOk.integrityCheck, 'ok');
    assert.equal(verifyOk.foreignKeyViolations, 0);
    assert.equal(verifyOk.checksumMatched, true);

    // Wrong key MUST fail verification
    assert.throws(() => {
      verifyDatabaseBackup({
        fileName: created.record.fileName,
        encryptionKey: 'Wrong-Encryption-Key-123456',
      });
    });

    // Mutate DB after backup, then restore and verify exact original state returns
    const mMut = getMoneyState();
    mMut.branches = mMut.branches.slice(0, 1);
    saveMoneyState(mMut);
    assert.equal(getMoneyState().branches.length, 1);

    const restored = restoreDatabaseFromBackup({
      backupPath: created.backupPath,
    });
    assert.equal(restored.verification.valid, true);
    assert.ok(restored.preRestoreBackupPath);

    const mRestored = getMoneyState();
    const bRestored = getBusinessState();
    assert.equal(mRestored.branches.length, mBefore.branches.length);
    assert.equal(mRestored.transactions.length, mBefore.transactions.length);
    assert.equal(bRestored.sales.length, bBefore.sales.length);

    // Tampered backup MUST be rejected before touching live DB
    const tamperedPath = path.join(tmpDir, 'tampered.sqlite.enc');
    const bytes = fs.readFileSync(created.backupPath);
    bytes[bytes.length - 5] ^= 0xff;
    fs.writeFileSync(tamperedPath, bytes);
    assert.throws(() => {
      restoreDatabaseFromBackup({ backupPath: tamperedPath, targetDbPath: tmpDb });
    });

    closeDb();
  } finally {
    if (prevDb === undefined) delete process.env.AVALON_DB_PATH;
    else process.env.AVALON_DB_PATH = prevDb;
    if (prevBak === undefined) delete process.env.AVALON_BACKUP_DIR;
    else process.env.AVALON_BACKUP_DIR = prevBak;
    if (prevOffsite === undefined) delete process.env.AVALON_OFFSITE_BACKUP_DIR;
    else process.env.AVALON_OFFSITE_BACKUP_DIR = prevOffsite;
    if (prevKey === undefined) delete process.env.AVALON_BACKUP_ENCRYPTION_KEY;
    else process.env.AVALON_BACKUP_ENCRYPTION_KEY = prevKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Also test live Owner DB health & backup HTTP endpoints + Cashier RBAC denial
  const owner = await login('amina.mwangi@avaloninvestment.co.tz', 'AVALON-OWN');
  const cashier = await login('mariam.kassim@avalondldm.co.tz', 'AVALON-POS1');

  const healthRes = await api<{
    integrityCheck: string;
    foreignKeyViolations: number;
    appliedMigrations: string[];
  }>('/api/admin/db-health', owner.body.token!);
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.body.integrityCheck, 'ok');
  assert.equal(healthRes.body.foreignKeyViolations, 0);
  assert.ok(healthRes.body.appliedMigrations.includes('002_phase1_integrity_auth_backups'));

  const cashierBackupsDenied = await api('/api/admin/backups', cashier.body.token!);
  assert.equal(cashierBackupsDenied.status, 403);

  const ownerBakRun = await api<{ backup: { id: string; status: string } }>(
    '/api/admin/backups/run',
    owner.body.token!,
    { method: 'POST' }
  );
  assert.equal(ownerBakRun.status, 201);
  assert.equal(ownerBakRun.body.backup.status, 'VERIFIED');

  const ownerBakVerify = await api<{ verification: { valid: boolean } }>(
    '/api/admin/backups/verify',
    owner.body.token!,
    {
      method: 'POST',
      body: JSON.stringify({ backupId: ownerBakRun.body.backup.id }),
    }
  );
  assert.equal(ownerBakVerify.status, 200);
  assert.equal(ownerBakVerify.body.verification.valid, true);
});

test('Phase 1.5: PostgreSQL Schema Blueprint & Read-Only Pre-Migration Validator', () => {
  const schemaPath = path.resolve(process.cwd(), 'src/db/postgres/schema.sql');
  assert.ok(fs.existsSync(schemaPath));
  const sql = fs.readFileSync(schemaPath, 'utf8');
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS money_transactions'));
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS biz_sales'));
  assert.ok(sql.includes('uq_money_tx_branch_provider_ref'));

  const out = execFileSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/export-sqlite-to-pg-bundle.ts'],
    { encoding: 'utf8' }
  );
  const parsed = JSON.parse(out) as {
    sqliteIntegrity: string;
    foreignKeyViolations: number;
    readyForPostgresMigration: boolean;
    anomalies: string[];
  };
  assert.equal(parsed.sqliteIntegrity, 'ok');
  assert.equal(parsed.foreignKeyViolations, 0);
  assert.equal(parsed.readyForPostgresMigration, true);
  assert.equal(parsed.anomalies.length, 0);
});
