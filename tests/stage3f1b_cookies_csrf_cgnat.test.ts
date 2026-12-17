import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  closeDb,
  listUserAuthSessions,
  resetAllDemoStates,
  upsertStoredUser,
} from '../src/db/sqliteStore.ts';
import { DEMO_USERS } from '../src/data/demoData.ts';
import { resolveSanitizedDeviceContext } from '../src/server/authSecurity.ts';
import type { UserAccount } from '../src/types.ts';

const REPO_ROOT = path.resolve(process.cwd());

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Could not allocate free port.')));
        return;
      }
      const p = addr.port;
      srv.close((err) => (err ? reject(err) : resolve(p)));
    });
  });
}

async function withSpawnedServer(
  options: {
    production?: boolean;
    extraEnv?: Record<string, string | undefined>;
    seedDb?: (dbPath: string) => void;
  },
  run: (ctx: { baseUrl: string; dbPath: string }) => Promise<void>
): Promise<void> {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'avalon-3f1b-'));
  const dbPath = path.join(tmpRoot, 'test.sqlite');
  const backupDir = path.join(tmpRoot, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });

  if (options.seedDb) {
    const prevDb = process.env.AVALON_DB_PATH;
    process.env.AVALON_DB_PATH = dbPath;
    try {
      closeDb();
      options.seedDb(dbPath);
    } finally {
      closeDb();
      if (prevDb === undefined) delete process.env.AVALON_DB_PATH;
      else process.env.AVALON_DB_PATH = prevDb;
    }
  }

  const port = await getFreePort();
  const env: NodeJS.ProcessEnv = { ...process.env };
  env.PORT = String(port);
  env.AVALON_PERSISTENT_ROOT = tmpRoot;
  env.AVALON_DB_PATH = dbPath;
  env.AVALON_BACKUP_DIR = backupDir;
  env.AVALON_BACKUP_INTERVAL_MS = '0';
  env.AVALON_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
  env.AVALON_BACKUP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
  env.NODE_ENV = options.production ? 'production' : 'development';

  if (options.extraEnv) {
    for (const [k, v] of Object.entries(options.extraEnv)) {
      if (v === undefined) delete env[k];
      else env[k] = v;
    }
  }

  const child = spawn(process.execPath, ['server.ts'], {
    cwd: REPO_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let logs = '';
  child.stdout.on('data', (d) => {
    logs += d.toString();
  });
  child.stderr.on('data', (d) => {
    logs += d.toString();
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    let ready = false;
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(`Child exited (${child.exitCode}): ${logs}`);
      }
      try {
        const res = await fetch(`${baseUrl}/api/health`);
        if (res.status === 200) {
          ready = true;
          break;
        }
      } catch {
        // Still starting
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    assert.equal(ready, true, `Server failed to become ready: ${logs}`);
    await run({ baseUrl, dbPath });
  } finally {
    child.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      child.once('exit', () => resolve());
      setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGKILL');
        resolve();
      }, 2000);
    });
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

function extractSessionCookiePair(setCookieHeader: string | null): string {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header');
  const firstPart = setCookieHeader.split(';')[0].trim();
  assert.ok(firstPart.startsWith('avalon_session='), `Unexpected cookie: ${setCookieHeader}`);
  return firstPart;
}

test('Stage 3F-1B.1: HttpOnly cookie authentication, CSRF Origin+Header checks, Bearer fallback & logout revocation', async () => {
  await withSpawnedServer(
    {
      production: false,
      extraEnv: { AVALON_TRUST_PROXY: 'false' },
    },
    async ({ baseUrl }) => {
      // Cross-site Origin on /api/auth/login MUST be rejected with 403
      const badLoginOrigin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil-phishing.example',
        },
        body: JSON.stringify({
          email: 'amina.mwangi@avaloninvestment.co.tz',
          accessCode: 'AVALON-OWN',
        }),
      });
      assert.equal(badLoginOrigin.status, 403);

      // Valid login sets HttpOnly SameSite=Lax cookie on local HTTP
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          'X-Avalon-Device-Id': 'DEV-DAR-LAPTOP1',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0',
        },
        body: JSON.stringify({
          email: 'amina.mwangi@avaloninvestment.co.tz',
          accessCode: 'AVALON-OWN',
        }),
      });
      assert.equal(loginRes.status, 200);
      const setCookie = loginRes.headers.get('set-cookie');
      assert.ok(setCookie);
      assert.match(setCookie, /HttpOnly/i);
      assert.match(setCookie, /SameSite=Lax/i);
      assert.equal(/; Secure\b/i.test(setCookie), false);

      const cookiePair = extractSessionCookiePair(setCookie);
      const loginJson = (await loginRes.json()) as {
        token: string;
        sessionId: string;
        deviceId: string;
      };
      assert.ok(loginJson.token);
      assert.ok(loginJson.sessionId);
      assert.equal(loginJson.deviceId, 'DEV-DAR-LAPTOP1');

      // 1. Cookie-only GET /api/auth/me works (simulating page reload with no Bearer token)
      const meCookieRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Cookie: cookiePair },
      });
      assert.equal(meCookieRes.status, 200);
      const meJson = (await meCookieRes.json()) as {
        user: { email: string };
        sessionId: string;
        deviceId: string;
      };
      assert.equal(meJson.user.email, 'amina.mwangi@avaloninvestment.co.tz');
      assert.equal(meJson.sessionId, loginJson.sessionId);

      // 2. Bearer-only GET /api/auth/me still works for existing API/test clients
      const meBearerRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${loginJson.token}` },
      });
      assert.equal(meBearerRes.status, 200);

      // 3. Invalid Bearer header MUST NOT silently fall back to valid cookie
      const badBearerRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: {
          Authorization: 'Bearer invalid.token.sig',
          Cookie: cookiePair,
        },
      });
      assert.equal(badBearerRes.status, 401);

      // 4. CSRF protection on cookie-authenticated mutations
      // 4a. Missing X-Avalon-Client header -> 403
      const noHeaderCsrf = await fetch(`${baseUrl}/api/branches`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookiePair,
          Origin: baseUrl,
        },
        body: JSON.stringify({ name: 'Test Branch', code: 'TST' }),
      });
      assert.equal(noHeaderCsrf.status, 403);

      // 4b. Missing Origin AND Referer -> 403
      const noOriginCsrf = await fetch(`${baseUrl}/api/branches`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookiePair,
          'X-Avalon-Client': '1',
        },
        body: JSON.stringify({ name: 'Test Branch', code: 'TST' }),
      });
      assert.equal(noOriginCsrf.status, 403);

      // 4c. Cross-site Origin / prefix-spoofed Origin / null Origin -> 403
      for (const badOrigin of [
        'https://evil.example',
        `${baseUrl}.attacker.tld`,
        'null',
      ]) {
        const badOriginRes = await fetch(`${baseUrl}/api/branches`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: cookiePair,
            Origin: badOrigin,
            'X-Avalon-Client': '1',
          },
          body: JSON.stringify({ name: 'Test Branch', code: 'TST' }),
        });
        assert.equal(badOriginRes.status, 403, `Expected 403 for Origin=${badOrigin}`);
      }

      // 4d. Valid cookie + Origin + X-Avalon-Client -> 201
      const validCookieMutation = await fetch(`${baseUrl}/api/branches`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookiePair,
          Origin: baseUrl,
          'X-Avalon-Client': '1',
        },
        body: JSON.stringify({
          name: 'Geita Gold Branch',
          code: 'GTA1',
          region: 'Geita',
        }),
      });
      assert.equal(validCookieMutation.status, 201);

      // 5. Logout via cookie clears cookie and revokes session for BOTH cookie & Bearer
      const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Cookie: cookiePair,
          Origin: baseUrl,
          'X-Avalon-Client': '1',
        },
      });
      assert.equal(logoutRes.status, 200);
      const clearedCookie = logoutRes.headers.get('set-cookie') || '';
      assert.match(clearedCookie, /Max-Age=0/i);

      const postLogoutCookie = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Cookie: cookiePair },
      });
      assert.equal(postLogoutCookie.status, 401);

      const postLogoutBearer = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${loginJson.token}` },
      });
      assert.equal(postLogoutBearer.status, 401);
    }
  );
});

test('Stage 3F-1B.2: Production HTTPS proxy emits HttpOnly; Secure; SameSite=None; Partitioned, HSTS & SameSite=Lax option', async () => {
  const seedProdOwner = () => {
    resetAllDemoStates();
    const prodOwner: UserAccount = {
      id: 'usr-prod-owner-3f1b',
      name: 'Production Owner',
      email: 'owner.prod@avalon.co.tz',
      role: 'OWNER',
      branchId: null,
      branchName: 'All Branches',
      deviceId: 'DEV-OWN-HQ',
      title: 'Director',
      moduleAccess: 'BOTH',
      active: true,
    };
    upsertStoredUser(prodOwner, 'PROD-OWNER-9988', {
      isDemoAccount: false,
      createdBy: 'TEST_SEED',
    });
  };

  // Default HTTPS mode: SameSite=None; Secure; Partitioned (AI Studio iframe + Render HTTPS)
  await withSpawnedServer(
    {
      production: true,
      extraEnv: { AVALON_TRUST_PROXY: '1' },
      seedDb: seedProdOwner,
    },
    async ({ baseUrl }) => {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': 'avalon-cloud.onrender.com',
          'X-Forwarded-For': '197.250.22.10',
          Origin: 'https://avalon-cloud.onrender.com',
        },
        body: JSON.stringify({
          email: 'owner.prod@avalon.co.tz',
          accessCode: 'PROD-OWNER-9988',
        }),
      });
      assert.equal(res.status, 200);
      assert.match(
        res.headers.get('strict-transport-security') || '',
        /max-age=31536000/i
      );
      const setCookie = res.headers.get('set-cookie') || '';
      assert.match(setCookie, /HttpOnly/i);
      assert.match(setCookie, /Secure/i);
      assert.match(setCookie, /SameSite=None/i);
      assert.match(setCookie, /Partitioned/i);

      const cookiePair = extractSessionCookiePair(setCookie);
      const csrfOk = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Cookie: cookiePair,
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': 'avalon-cloud.onrender.com',
          Origin: 'https://avalon-cloud.onrender.com',
          'X-Avalon-Client': '1',
        },
      });
      assert.equal(csrfOk.status, 200);
    }
  );

  // Explicit AVALON_COOKIE_SAMESITE=lax mode
  await withSpawnedServer(
    {
      production: true,
      extraEnv: {
        AVALON_TRUST_PROXY: '1',
        AVALON_COOKIE_SAMESITE: 'lax',
      },
      seedDb: seedProdOwner,
    },
    async ({ baseUrl }) => {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-Host': 'avalon-cloud.onrender.com',
          Origin: 'https://avalon-cloud.onrender.com',
        },
        body: JSON.stringify({
          email: 'owner.prod@avalon.co.tz',
          accessCode: 'PROD-OWNER-9988',
        }),
      });
      assert.equal(res.status, 200);
      const setCookie = res.headers.get('set-cookie') || '';
      assert.match(setCookie, /HttpOnly/i);
      assert.match(setCookie, /Secure/i);
      assert.match(setCookie, /SameSite=Lax/i);
      assert.equal(/Partitioned/i.test(setCookie), false);
    }
  );
});

test('Stage 3F-1B.3: Trusted proxy spoofing guard, device audit sanitization & CGNAT-safe layered rate limiting', async () => {
  // 1. Untrusted proxy ignores spoofed X-Forwarded-For
  await withSpawnedServer(
    {
      production: false,
      extraEnv: { AVALON_TRUST_PROXY: 'false' },
    },
    async ({ baseUrl, dbPath }) => {
      const expectedFallbackDeviceId =
        DEMO_USERS.find((u) => u.id === 'usr-csh-01')?.deviceId || 'DEV-KRK-02';
      const crlfSanitized = resolveSanitizedDeviceContext(
        { 'x-avalon-device-id': 'DEV-BAD\r\nINJECT<script>' },
        expectedFallbackDeviceId
      );
      assert.equal(crlfSanitized.hasClientDeviceId, false);
      assert.equal(crlfSanitized.deviceId, expectedFallbackDeviceId);

      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.99',
          // Malicious invalid device ID MUST NOT be stored verbatim
          'X-Avalon-Device-Id': 'DEV-BAD;INJECT<script>',
        },
        body: JSON.stringify({
          email: 'neema.joseph@avalonmoney.co.tz',
          accessCode: 'AVALON-CSH1',
        }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { deviceId: string };
      // Falls back cleanly to user's profile deviceId when header fails strict format
      assert.equal(body.deviceId, expectedFallbackDeviceId);

      const prevDb = process.env.AVALON_DB_PATH;
      process.env.AVALON_DB_PATH = dbPath;
      try {
        closeDb();
        const sessions = listUserAuthSessions('usr-csh-01');
        assert.equal(sessions.length, 1);
        assert.equal(sessions[0].ipAddress, '127.0.0.1');
        assert.equal(sessions[0].deviceId, expectedFallbackDeviceId);
      } finally {
        closeDb();
        if (prevDb === undefined) delete process.env.AVALON_DB_PATH;
        else process.env.AVALON_DB_PATH = prevDb;
      }
    }
  );

  // 2. Trusted proxy + CGNAT isolation: locking Cashier 1 does NOT lock Cashier 2 on same carrier NAT IP
  await withSpawnedServer(
    {
      production: false,
      extraEnv: {
        AVALON_TRUST_PROXY: '1',
        AVALON_LOGIN_MAX_ATTEMPTS: '5',
        AVALON_LOGIN_IP_MAX_ATTEMPTS: '120',
      },
    },
    async ({ baseUrl, dbPath }) => {
      const cgnatIp = '197.250.77.77';

      // 5 bad attempts for Cashier 1 -> locks Cashier 1 account (423)
      for (let i = 1; i <= 4; i++) {
        const bad = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': cgnatIp,
          },
          body: JSON.stringify({
            email: 'neema.joseph@avalonmoney.co.tz',
            accessCode: `WRONG-${i}`,
          }),
        });
        assert.equal(bad.status, 401);
      }
      const locked = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': cgnatIp,
        },
        body: JSON.stringify({
          email: 'neema.joseph@avalonmoney.co.tz',
          accessCode: 'WRONG-5',
        }),
      });
      assert.equal(locked.status, 423);

      // Cashier 2 on the EXACT SAME CGNAT IP signs in cleanly -> 200
      const cashier2Ok = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': cgnatIp,
          'X-Avalon-Device-Id': 'DEV-GEITA-PHONE9',
        },
        body: JSON.stringify({
          email: 'baraka.mushi@avalonmoney.co.tz',
          accessCode: 'AVALON-CSH2',
        }),
      });
      assert.equal(cashier2Ok.status, 200);
      const c2Json = (await cashier2Ok.json()) as { deviceId: string };
      assert.equal(c2Json.deviceId, 'DEV-GEITA-PHONE9');

      const prevDb = process.env.AVALON_DB_PATH;
      process.env.AVALON_DB_PATH = dbPath;
      try {
        closeDb();
        const sessions = listUserAuthSessions('usr-csh-02');
        assert.equal(sessions.length, 1);
        assert.equal(sessions[0].ipAddress, cgnatIp);
        assert.equal(sessions[0].deviceId, 'DEV-GEITA-PHONE9');
      } finally {
        closeDb();
        if (prevDb === undefined) delete process.env.AVALON_DB_PATH;
        else process.env.AVALON_DB_PATH = prevDb;
      }
    }
  );
});
