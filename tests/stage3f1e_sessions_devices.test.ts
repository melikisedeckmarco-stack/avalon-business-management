import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { closeDb, resetAllDemoStates } from '../src/db/sqliteStore.ts';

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

async function withProdSessionsServer(
  fn: (ctx: { baseUrl: string; bootstrapToken: string }) => Promise<void>
): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avalon-3f1e-'));
  const dbPath = path.join(tmpDir, 'avalon.sqlite');
  const backupDir = path.join(tmpDir, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  seedIsolatedDb(dbPath);

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const bootstrapToken = `boot_${crypto.randomBytes(18).toString('hex')}`;

  const child = spawn(process.execPath, ['server.ts'], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      AVALON_DB_PATH: dbPath,
      AVALON_BACKUP_DIR: backupDir,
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
    await fn({ baseUrl, bootstrapToken });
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
}

function parseSessionCookie(setCookieHeader: string | null): string {
  if (!setCookieHeader) return '';
  const match = setCookieHeader.match(/avalon_session=([^;]+)/);
  return match ? match[1] : '';
}

test('Stage 3F-1E: Cookie hydration without Bearer, multi-device active sessions, Owner fleet inspection, remote device revocation, and self-revocation', async () => {
  await withProdSessionsServer(async ({ baseUrl, bootstrapToken }) => {
    // 1. Bootstrap Owner from laptop
    const bootRes = await fetch(`${baseUrl}/api/auth/bootstrap-owner`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        'X-Avalon-Client': 'avalon-web',
        'X-Avalon-Device-Id': 'DEV-OWNER-LAPTOP',
      },
      body: JSON.stringify({
        bootstrapToken,
        name: 'Amina Marco',
        email: 'amina.marco@avalon-audit.tz',
        accessCode: 'OwnerPassword#2026',
      }),
    });
    assert.equal(bootRes.status, 201);
    const ownerCookie = parseSessionCookie(bootRes.headers.get('set-cookie'));
    assert.ok(ownerCookie);

    // 2. Cookie-only hydration (/api/auth/me) without Bearer header succeeds
    const hydrateRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        Cookie: `avalon_session=${ownerCookie}`,
        'X-Avalon-Client': 'avalon-web',
        'X-Avalon-Device-Id': 'DEV-OWNER-LAPTOP',
      },
    });
    assert.equal(hydrateRes.status, 200);
    const hydrateData = (await hydrateRes.json()) as {
      user: { id: string; role: string };
      sessionId: string;
      deviceId: string;
    };
    assert.equal(hydrateData.user.role, 'OWNER');
    assert.ok(hydrateData.sessionId);
    assert.equal(hydrateData.deviceId, 'DEV-OWNER-LAPTOP');

    // 3. Owner creates a cashier (Neema)
    const createCashierRes = await fetch(`${baseUrl}/api/admin/staff`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `avalon_session=${ownerCookie}`,
        Origin: baseUrl,
        'X-Avalon-Client': 'avalon-web',
        'X-Avalon-Device-Id': 'DEV-OWNER-LAPTOP',
      },
      body: JSON.stringify({
        name: 'Neema Cashier',
        username: 'neema.mwanza',
        email: 'neema.csh@avalon-audit.tz',
        role: 'CASHIER',
        moduleAccess: 'MONEY_SERVICES',
        branchId: 'br-mwanza',
        accessCode: 'NeemaPass#1234',
      }),
    });
    assert.equal(createCashierRes.status, 201);
    const cashier = ((await createCashierRes.json()) as { staff: { id: string } }).staff;

    // 4. Cashier logs in from PHONE (Device 1)
    const phoneLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        'User-Agent': 'Mozilla/5.0 (Linux; Android 14; SM-S918B) Chrome/120.0 Mobile Safari/537.36',
        'X-Avalon-Client': 'avalon-web',
        'X-Avalon-Device-Id': 'DEV-CSH-PHONE',
      },
      body: JSON.stringify({
        email: 'neema.mwanza',
        accessCode: 'NeemaPass#1234',
      }),
    });
    assert.equal(phoneLogin.status, 200);
    const phoneCookie = parseSessionCookie(phoneLogin.headers.get('set-cookie'));
    assert.ok(phoneCookie);

    // 5. Cashier logs in from POS TABLET (Device 2)
    const tabletLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        'User-Agent': 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
        'X-Avalon-Client': 'avalon-web',
        'X-Avalon-Device-Id': 'DEV-CSH-TABLET',
      },
      body: JSON.stringify({
        email: 'neema.mwanza',
        accessCode: 'NeemaPass#1234',
      }),
    });
    assert.equal(tabletLogin.status, 200);
    const tabletCookie = parseSessionCookie(tabletLogin.headers.get('set-cookie'));
    assert.ok(tabletCookie);

    // 6. Cashier inspects own active devices
    const mySessionsRes = await fetch(`${baseUrl}/api/auth/sessions`, {
      headers: {
        Cookie: `avalon_session=${phoneCookie}`,
        'X-Avalon-Client': 'avalon-web',
      },
    });
    assert.equal(mySessionsRes.status, 200);
    const mySessions = ((await mySessionsRes.json()) as {
      sessions: Array<{ sid: string; deviceId: string; isCurrent: boolean; deviceLabel: string }>;
    }).sessions;
    assert.equal(mySessions.length, 2);
    const phoneSession = mySessions.find((s) => s.deviceId === 'DEV-CSH-PHONE');
    const tabletSession = mySessions.find((s) => s.deviceId === 'DEV-CSH-TABLET');
    assert.ok(phoneSession);
    assert.ok(tabletSession);
    assert.equal(phoneSession.isCurrent, true);
    assert.equal(tabletSession.isCurrent, false);

    // 7. Cashier cannot inspect all fleet sessions across other employees (HTTP 403)
    const forbiddenFleet = await fetch(`${baseUrl}/api/auth/sessions?all=true`, {
      headers: {
        Cookie: `avalon_session=${phoneCookie}`,
        'X-Avalon-Client': 'avalon-web',
      },
    });
    assert.equal(forbiddenFleet.status, 403);

    // 8. Owner inspects all active sessions across entire fleet
    const fleetRes = await fetch(`${baseUrl}/api/auth/sessions?all=true`, {
      headers: {
        Cookie: `avalon_session=${ownerCookie}`,
        'X-Avalon-Client': 'avalon-web',
      },
    });
    assert.equal(fleetRes.status, 200);
    const fleetSessions = ((await fleetRes.json()) as {
      sessions: Array<{ sid: string; deviceId: string; userRole?: string; isCurrent: boolean }>;
    }).sessions;
    assert.ok(fleetSessions.length >= 3); // Owner laptop + Cashier phone + Cashier tablet

    // 9. Owner remotely revokes Cashier's PHONE session
    const revokeRes = await fetch(`${baseUrl}/api/auth/sessions/${phoneSession.sid}/revoke`, {
      method: 'POST',
      headers: {
        Cookie: `avalon_session=${ownerCookie}`,
        Origin: baseUrl,
        'X-Avalon-Client': 'avalon-web',
      },
    });
    assert.equal(revokeRes.status, 200);
    const revokeData = (await revokeRes.json()) as { ok: boolean; sid: string };
    assert.equal(revokeData.ok, true);

    // 10. Cashier's PHONE cookie is now rejected immediately (HTTP 401)
    const phoneCheck = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        Cookie: `avalon_session=${phoneCookie}`,
        'X-Avalon-Client': 'avalon-web',
      },
    });
    assert.equal(phoneCheck.status, 401);

    // 11. Cashier's TABLET cookie remains valid (HTTP 200)
    const tabletCheck = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        Cookie: `avalon_session=${tabletCookie}`,
        'X-Avalon-Client': 'avalon-web',
      },
    });
    assert.equal(tabletCheck.status, 200);

    // 12. Cashier revokes own current session -> receives clear session cookie
    const selfRevoke = await fetch(`${baseUrl}/api/auth/sessions/${tabletSession.sid}/revoke`, {
      method: 'POST',
      headers: {
        Cookie: `avalon_session=${tabletCookie}`,
        Origin: baseUrl,
        'X-Avalon-Client': 'avalon-web',
      },
    });
    assert.equal(selfRevoke.status, 200);
    const selfRevokeData = (await selfRevoke.json()) as { revokedCurrent: boolean };
    assert.equal(selfRevokeData.revokedCurrent, true);
    const clearCookieHeader = selfRevoke.headers.get('set-cookie') || '';
    assert.match(clearCookieHeader, /avalon_session=;/);
    assert.match(clearCookieHeader, /Max-Age=0/);

    // 13. Owner's laptop session is still intact
    const ownerCheck = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        Cookie: `avalon_session=${ownerCookie}`,
        'X-Avalon-Client': 'avalon-web',
      },
    });
    assert.equal(ownerCheck.status, 200);
  });
});
