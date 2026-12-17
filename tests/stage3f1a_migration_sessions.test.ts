import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  closeDb,
  countNonDemoOwners,
  createAuthSession,
  findAuthSessionBySid,
  findStoredUserById,
  getDbIntegrityReport,
  listUserAuthSessions,
  purgeExpiredAuthSessions,
  resetAllDemoStates,
  revokeAllUserAuthSessions,
  revokeAuthSessionBySid,
  sanitizeDeviceIdForStorage,
  sanitizeDeviceLabelForStorage,
  touchAuthSessionLastSeen,
  upsertStoredUser,
} from '../src/db/sqliteStore.ts';
import { INITIAL_BUSINESS_STATE } from '../src/data/businessDemoData.ts';
import { INITIAL_DEMO_STATE } from '../src/data/demoData.ts';
import type { UserAccount } from '../src/types.ts';

function withIsolatedDb(fn: (dbPath: string) => void): void {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avalon-3f1a-'));
  const tmpDb = path.join(tmpDir, 'stage3f1a.sqlite');
  const prevDbEnv = process.env.AVALON_DB_PATH;
  process.env.AVALON_DB_PATH = tmpDb;
  try {
    closeDb();
    fn(tmpDb);
  } finally {
    closeDb();
    if (prevDbEnv === undefined) delete process.env.AVALON_DB_PATH;
    else process.env.AVALON_DB_PATH = prevDbEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

test('Stage 3F-1A.1: Migration 004 upgrades an existing pre-004 DB non-destructively and idempotently', () => {
  withIsolatedDb((tmpDb) => {
    // Seed a complete current DB first, then simulate pre-004 state cleanly by stripping 004 artifacts
    resetAllDemoStates();

    const inactiveUser: UserAccount = {
      id: 'usr-legacy-inactive',
      name: 'Legacy Inactive Cashier',
      email: 'legacy.inactive@avalon.tz',
      role: 'CASHIER',
      branchId: 'br-kariakoo',
      branchName: 'Kariakoo Main',
      deviceId: 'DEV-LEG-01',
      title: 'Cashier',
      moduleAccess: 'MONEY_SERVICES',
      active: false,
    };
    upsertStoredUser(inactiveUser, 'LEGACY-CODE-1', { isDemoAccount: false });
    const beforeRecord = findStoredUserById('usr-legacy-inactive');
    assert.ok(beforeRecord);

    closeDb();

    // Simulate pre-004 schema: drop auth_sessions + remove 004 migration marker while preserving all rows
    const rawDb = new DatabaseSync(tmpDb);
    try {
      rawDb.exec(`DROP TABLE IF EXISTS auth_sessions;`);
      rawDb
        .prepare(`DELETE FROM schema_migrations WHERE version = ?`)
        .run('004_device_sessions_and_staff_lifecycle');
    } finally {
      rawDb.close();
    }

    // Reopen through sqliteStore -> triggers Migration 004 cleanly
    const health = getDbIntegrityReport();
    assert.equal(health.integrityCheck, 'ok');
    assert.equal(health.foreignKeyViolations, 0);
    assert.ok(
      health.appliedMigrations.includes('004_device_sessions_and_staff_lifecycle'),
      'Migration 004 should be recorded in schema_migrations'
    );
    assert.equal(health.tableCounts.auth_sessions, 0);
    assert.equal(health.tableCounts.money_transactions, INITIAL_DEMO_STATE.transactions.length);
    assert.equal(health.tableCounts.biz_sales, INITIAL_BUSINESS_STATE.sales.length);

    const afterRecord = findStoredUserById('usr-legacy-inactive');
    assert.ok(afterRecord);
    assert.equal(afterRecord.profile.active, false);
    assert.equal(afterRecord.salt, beforeRecord.salt);
    assert.equal(afterRecord.codeHash, beforeRecord.codeHash);
    assert.ok(afterRecord.createdAt, 'Migration 004 should backfill created_at');

    // Verify idempotency on second boot
    closeDb();
    const health2 = getDbIntegrityReport();
    assert.equal(health2.integrityCheck, 'ok');
    assert.equal(health2.foreignKeyViolations, 0);
  });
});

test('Stage 3F-1A.2: countNonDemoOwners and app_users lifecycle columns preserve creator & active state', () => {
  withIsolatedDb(() => {
    resetAllDemoStates();

    // Seeded demo owner has is_demo_account = 1, so non-demo owner count must start at 0
    assert.equal(countNonDemoOwners(), 0);

    const prodOwner: UserAccount = {
      id: 'usr-prod-owner-1',
      name: 'Avalon Director',
      email: 'director@avalon.co.tz',
      role: 'OWNER',
      branchId: null,
      branchName: 'All Branches',
      deviceId: 'DEV-OWN-HQ',
      title: 'Managing Director',
      moduleAccess: 'BOTH',
      active: true,
    };

    upsertStoredUser(prodOwner, 'STRONG-OWNER-CODE-99', {
      isDemoAccount: false,
      createdBy: 'BOOTSTRAP',
    });
    assert.equal(countNonDemoOwners(), 1);

    const stored1 = findStoredUserById('usr-prod-owner-1');
    assert.ok(stored1);
    assert.equal(stored1.createdBy, 'BOOTSTRAP');
    assert.ok(stored1.createdAt);

    // Updating profile preserves original createdBy & createdAt
    upsertStoredUser({ ...prodOwner, title: 'Group Owner' }, undefined, {
      createdBy: 'SHOULD_NOT_OVERWRITE',
    });
    const stored2 = findStoredUserById('usr-prod-owner-1');
    assert.ok(stored2);
    assert.equal(stored2.createdBy, 'BOOTSTRAP');
    assert.equal(stored2.createdAt, stored1.createdAt);

    // Deactivating owner updates active column and countNonDemoOwners
    upsertStoredUser({ ...prodOwner, active: false });
    assert.equal(countNonDemoOwners(), 0);
    const stored3 = findStoredUserById('usr-prod-owner-1');
    assert.equal(stored3?.profile.active, false);
  });
});

test('Stage 3F-1A.3: auth_sessions device sanitization, throttled touch, single/bulk revocation, and expiry purge', () => {
  withIsolatedDb(() => {
    resetAllDemoStates();

    // Device metadata sanitization rejects control chars & invalid device IDs
    assert.equal(sanitizeDeviceIdForStorage('DEV-GEITA-01'), 'DEV-GEITA-01');
    assert.equal(
      sanitizeDeviceIdForStorage('invalid; DROP TABLE app_users;--', 'DEV-FALLBACK1'),
      'DEV-FALLBACK1'
    );
    const cleanLabel = sanitizeDeviceLabelForStorage(
      'Android\r\n\tChrome 130   Mobile\x00' + 'X'.repeat(200)
    );
    assert.ok(!cleanLabel.includes('\n') && !cleanLabel.includes('\r'));
    assert.equal(cleanLabel.length, 120);

    assert.throws(
      () =>
        createAuthSession({
          userId: 'usr-does-not-exist',
          deviceId: 'DEV-BAD-01',
          deviceLabel: 'Unknown',
          ipAddress: '127.0.0.1',
          expiresAtMs: Date.now() + 60_000,
        }),
      /FOREIGN KEY constraint failed/
    );

    const cashierId = 'usr-csh-01';
    const futureExp = Date.now() + 8 * 60 * 60 * 1000;

    const geitaSess = createAuthSession({
      sid: 'sid-geita-phone',
      userId: cashierId,
      deviceId: 'DEV-GEITA-PHONE',
      deviceLabel: 'Android · Chrome',
      ipAddress: '197.250.10.20',
      expiresAtMs: futureExp,
    });
    const darSess = createAuthSession({
      sid: 'sid-dar-laptop',
      userId: cashierId,
      deviceId: 'DEV-DAR-LAPTOP',
      deviceLabel: 'Windows · Edge',
      ipAddress: '41.59.100.12',
      expiresAtMs: futureExp,
    });

    assert.equal(findAuthSessionBySid(geitaSess.sid)?.deviceId, 'DEV-GEITA-PHONE');
    assert.equal(listUserAuthSessions(cashierId).length, 2);

    // Throttled last_seen_at does not rewrite within 60s window
    const skipped = touchAuthSessionLastSeen(geitaSess.sid, {
      minIntervalMs: 60_000,
      nowMs: Date.now() + 1_000,
    });
    assert.equal(skipped, false);

    // Touch succeeds once interval passes (or minIntervalMs = 0)
    const touched = touchAuthSessionLastSeen(geitaSess.sid, {
      minIntervalMs: 60_000,
      nowMs: Date.now() + 120_000,
      ipAddress: '197.250.10.99',
    });
    assert.equal(touched, true);
    assert.equal(findAuthSessionBySid(geitaSess.sid)?.ipAddress, '197.250.10.99');

    // Single-device revocation keeps the second device active
    assert.equal(revokeAuthSessionBySid(geitaSess.sid, 'LOST_PHONE'), true);
    assert.equal(revokeAuthSessionBySid(geitaSess.sid, 'LOST_PHONE'), false);
    assert.equal(findAuthSessionBySid(geitaSess.sid)?.revokedReason, 'LOST_PHONE');
    assert.equal(
      touchAuthSessionLastSeen(geitaSess.sid, { minIntervalMs: 0 }),
      false,
      'Revoked session must not be touched'
    );

    const activeAfterSingle = listUserAuthSessions(cashierId);
    assert.equal(activeAfterSingle.length, 1);
    assert.equal(activeAfterSingle[0].sid, darSess.sid);
    assert.equal(listUserAuthSessions(cashierId, { includeRevoked: true }).length, 2);

    // Add a third session + an expired session, verify exceptSid & purgeExpiredAuthSessions
    const tabletSess = createAuthSession({
      sid: 'sid-tablet-03',
      userId: cashierId,
      deviceId: 'DEV-TAB-03',
      deviceLabel: 'Android · PWA',
      ipAddress: '197.250.11.45',
      expiresAtMs: futureExp,
    });
    createAuthSession({
      sid: 'sid-expired-04',
      userId: cashierId,
      deviceId: 'DEV-OLD-04',
      deviceLabel: 'Old Browser',
      ipAddress: '10.0.0.1',
      expiresAtMs: Date.now() - 5_000,
    });

    const revokedOthers = revokeAllUserAuthSessions(cashierId, 'REVOKE_OTHER_DEVICES', {
      exceptSid: darSess.sid,
    });
    assert.equal(revokedOthers, 2); // tabletSess + expired-04 (not yet revoked)
    assert.equal(listUserAuthSessions(cashierId).length, 1);
    assert.equal(listUserAuthSessions(cashierId)[0].sid, darSess.sid);
    assert.equal(findAuthSessionBySid(tabletSess.sid)?.revokedReason, 'REVOKE_OTHER_DEVICES');

    const purged = purgeExpiredAuthSessions(Date.now());
    assert.equal(purged, 1);
    assert.equal(findAuthSessionBySid('sid-expired-04'), null);
    assert.ok(findAuthSessionBySid(darSess.sid));
  });
});
