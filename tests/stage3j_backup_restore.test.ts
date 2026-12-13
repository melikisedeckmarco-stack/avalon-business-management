import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { closeDb, resetAllDemoStates } from '../src/db/sqliteStore.ts';
import { resolveOffsiteBackupDir } from '../src/server/backupManager.ts';

const REPO_ROOT = path.resolve(process.cwd());

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Could not allocate port.')));
        return;
      }
      const p = addr.port;
      srv.close((err) => (err ? reject(err) : resolve(p)));
    });
  });
}

async function waitForHealth(baseUrl: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/health`);
}

function seedIsolatedDb(dbPath: string): void {
  const prev = process.env.AVALON_DB_PATH;
  process.env.AVALON_DB_PATH = dbPath;
  try {
    closeDb();
    resetAllDemoStates();
  } finally {
    closeDb();
    if (prev === undefined) delete process.env.AVALON_DB_PATH;
    else process.env.AVALON_DB_PATH = prev;
  }
}

function parseSessionCookie(setCookieHeader: string | null): string {
  if (!setCookieHeader) return '';
  const match = setCookieHeader.match(/avalon_session=([^;]+)/);
  return match ? match[1] : '';
}

test('Stage 3J: Offsite backup path containment rejects live DB and local backup folders', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avalon-3j-path-'));
  const dbDir = path.join(tmpDir, 'live-db');
  const backupDir = path.join(tmpDir, 'local-backups');
  const offsiteDir = path.join(tmpDir, 'offsite-mirror');
  fs.mkdirSync(dbDir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });
  fs.mkdirSync(offsiteDir, { recursive: true });

  const prevEnv = {
    NODE_ENV: process.env.NODE_ENV,
    AVALON_PERSISTENT_ROOT: process.env.AVALON_PERSISTENT_ROOT,
    AVALON_DB_PATH: process.env.AVALON_DB_PATH,
    AVALON_BACKUP_DIR: process.env.AVALON_BACKUP_DIR,
    AVALON_OFFSITE_BACKUP_DIR: process.env.AVALON_OFFSITE_BACKUP_DIR,
  };

  try {
    process.env.NODE_ENV = 'development';
    process.env.AVALON_PERSISTENT_ROOT = tmpDir;
    process.env.AVALON_DB_PATH = path.join(dbDir, 'avalon.sqlite');
    process.env.AVALON_BACKUP_DIR = backupDir;

    // 1. Inside live DB directory -> must throw
    process.env.AVALON_OFFSITE_BACKUP_DIR = path.join(dbDir, 'nested');
    assert.throws(() => resolveOffsiteBackupDir(), /live database directory/i);

    // 2. Inside local backup directory -> must throw
    process.env.AVALON_OFFSITE_BACKUP_DIR = path.join(backupDir, 'nested');
    assert.throws(() => resolveOffsiteBackupDir(), /local backup directory/i);

    // 3. Separate offsite directory -> succeeds
    process.env.AVALON_OFFSITE_BACKUP_DIR = offsiteDir;
    assert.equal(resolveOffsiteBackupDir(), path.resolve(offsiteDir));
  } finally {
    closeDb();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Stage 3J: Encrypted backup creation, offsite replication, and non-destructive isolated restore verification drill', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avalon-3j-restore-'));
  const liveDir = path.join(tmpDir, 'live');
  const dbPath = path.join(liveDir, 'avalon.sqlite');
  const backupDir = path.join(tmpDir, 'backups');
  const offsiteDir = path.join(tmpDir, 'offsite');
  fs.mkdirSync(liveDir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });
  fs.mkdirSync(offsiteDir, { recursive: true });
  seedIsolatedDb(dbPath);

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const bootstrapToken = `boot_${crypto.randomBytes(16).toString('hex')}`;

  const child = spawn(process.execPath, ['server.ts'], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      AVALON_DB_PATH: dbPath,
      AVALON_BACKUP_DIR: backupDir,
      AVALON_OFFSITE_BACKUP_DIR: offsiteDir,
      AVALON_PERSISTENT_ROOT: tmpDir,
      AVALON_SESSION_SECRET: crypto.randomBytes(32).toString('hex'),
      AVALON_BACKUP_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
      AVALON_BOOTSTRAP_TOKEN: bootstrapToken,
      AVALON_DISABLE_DEMO_LOGIN: 'true',
      AVALON_BACKUP_INTERVAL_MS: '0',
      AVALON_TRUST_PROXY: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderr = '';
  child.stderr.on('data', (d) => {
    stderr += d.toString();
  });

  try {
    await waitForHealth(baseUrl);

    // 1. Bootstrap Owner
    const bootRes = await fetch(`${baseUrl}/api/auth/bootstrap-owner`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        'X-Avalon-Client': 'avalon-web',
        'X-Avalon-Device-Id': 'DEV-OWNER-BACKUP',
      },
      body: JSON.stringify({
        bootstrapToken,
        name: 'Amina Owner',
        email: 'amina.backup@avalon.tz',
        accessCode: 'OwnerBackup#2026',
      }),
    });
    assert.equal(bootRes.status, 201);
    const ownerCookie = parseSessionCookie(bootRes.headers.get('set-cookie'));
    assert.ok(ownerCookie);

    const ownerHeaders = {
      'Content-Type': 'application/json',
      Cookie: `avalon_session=${ownerCookie}`,
      Origin: baseUrl,
      'X-Avalon-Client': 'avalon-web',
      'X-Avalon-Device-Id': 'DEV-OWNER-BACKUP',
    };

    // 2. Create encrypted backup snapshot + offsite mirror
    const runRes = await fetch(`${baseUrl}/api/admin/backups/run`, {
      method: 'POST',
      headers: ownerHeaders,
    });
    assert.equal(runRes.status, 201);
    const backup = ((await runRes.json()) as {
      backup: { id: string; fileName: string; encrypted: boolean; offSiteTarget: string | null };
    }).backup;
    assert.equal(backup.encrypted, true);
    assert.ok(backup.offSiteTarget && fs.existsSync(backup.offSiteTarget));

    // 3. Mutate live database AFTER backup (create new branch) to verify restore test does NOT touch live DB
    const branchRes = await fetch(`${baseUrl}/api/branches`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        name: 'Post-Backup Arusha Branch',
        code: 'ARS-POST',
        region: 'Arusha',
        address: 'Sokoine Rd',
        managerName: 'Amina Owner',
        openingCashTzs: 500000,
      }),
    });
    assert.equal(branchRes.status, 201);

    // 4. Run isolated restore drill against backup snapshot
    const restoreRes = await fetch(`${baseUrl}/api/admin/backups/restore-test`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ backupId: backup.id }),
    });
    assert.equal(restoreRes.status, 200);
    const restoreResult = ((await restoreRes.json()) as {
      result: {
        valid: boolean;
        integrityCheck: string;
        foreignKeyViolations: number;
        checksumMatched: boolean;
        tableCounts: Record<string, number>;
      };
    }).result;
    assert.equal(restoreResult.valid, true);
    assert.equal(restoreResult.integrityCheck, 'ok');
    assert.equal(restoreResult.foreignKeyViolations, 0);
    assert.equal(restoreResult.checksumMatched, true);
    assert.ok(restoreResult.tableCounts.app_users >= 1);

    // 5. Confirm live database still retains post-backup branch untouched!
    const stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: `avalon_session=${ownerCookie}`, 'X-Avalon-Client': 'avalon-web' },
    });
    assert.equal(stateRes.status, 200);
    const state = (await stateRes.json()) as { branches: Array<{ code: string }> };
    assert.ok(state.branches.some((b) => b.code === 'ARS-POST'));
  } catch (err) {
    if (err instanceof Error && stderr.trim()) {
      err.message = `${err.message}\nServer stderr:\n${stderr}`;
    }
    throw err;
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 250));
    if (!child.killed) child.kill('SIGKILL');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
