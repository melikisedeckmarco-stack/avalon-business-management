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

async function withProdStaffServer(
  fn: (ctx: { baseUrl: string; bootstrapToken: string }) => Promise<void>
): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avalon-3f1d-'));
  const dbPath = path.join(tmpDir, 'avalon.sqlite');
  const backupDir = path.join(tmpDir, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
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

test('Stage 3F-1D: Unified staff provisioning, photo URL sanitization, permission edits, deactivation/reactivation, and access code reset', async () => {
  await withProdStaffServer(async ({ baseUrl, bootstrapToken }) => {
    // 1. Bootstrap Owner
    const bootRes = await fetch(`${baseUrl}/api/auth/bootstrap-owner`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        'X-Avalon-Client': 'avalon-web',
        'X-Avalon-Device-Id': 'DEV-OWNER-HQ',
      },
      body: JSON.stringify({
        bootstrapToken,
        name: 'Amina Owner',
        email: 'amina.owner@avalon.tz',
        accessCode: 'OwnerStrong#2026',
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
      'X-Avalon-Device-Id': 'DEV-OWNER-HQ',
    };

    // 2. Reject unsafe javascript: avatar URL
    const unsafeAvatarRes = await fetch(`${baseUrl}/api/admin/staff`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        name: 'Bad Avatar Staff',
        email: 'bad.avatar@avalon.tz',
        avatarUrl: 'javascript:alert(1)',
        role: 'CASHIER',
        moduleAccess: 'MONEY_SERVICES',
        branchId: 'br-kariakoo',
        accessCode: 'StaffStrong#1234',
      }),
    });
    assert.equal(unsafeAvatarRes.status, 400);

    // 3. Provision unified BUSINESS cashier with username, phone, https avatar, and terminal assignment
    const createBizStaffRes = await fetch(`${baseUrl}/api/admin/staff`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        name: 'Juma POS',
        email: 'juma.pos@avalon.tz',
        username: 'juma.krk2',
        phone: '+255712345678',
        avatarUrl: 'https://cdn.avalon.tz/avatars/juma.png',
        title: 'Express Counter Cashier',
        role: 'CASHIER',
        moduleAccess: 'BUSINESS',
        businessId: 'biz-dldm',
        branchId: 'sb-dldm-krk',
        assignedBranchIds: ['sb-dldm-krk'],
        assignedTerminalIds: ['trm-dldm-krk-02'],
        accessCode: 'JumaInit#2026',
      }),
    });
    assert.equal(createBizStaffRes.status, 201);
    const juma = ((await createBizStaffRes.json()) as {
      staff: {
        id: string;
        username?: string;
        avatarUrl?: string;
        moduleAccess?: string;
        assignedTerminalIds?: string[];
      };
    }).staff;
    assert.equal(juma.username, 'juma.krk2');
    assert.equal(juma.avatarUrl, 'https://cdn.avalon.tz/avatars/juma.png');
    assert.equal(juma.moduleAccess, 'BUSINESS');
    assert.deepEqual(juma.assignedTerminalIds, ['trm-dldm-krk-02']);

    // 4. Staff logs in with username
    const jumaLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        'X-Avalon-Client': 'avalon-web',
        'X-Avalon-Device-Id': 'DEV-JUMA-ANDROID',
      },
      body: JSON.stringify({
        email: 'juma.krk2',
        accessCode: 'JumaInit#2026',
      }),
    });
    assert.equal(jumaLoginRes.status, 200);
    const jumaCookie = parseSessionCookie(jumaLoginRes.headers.get('set-cookie'));
    assert.ok(jumaCookie);

    // 5. Cashier cannot list admin staff (HTTP 403)
    const cashierListStaff = await fetch(`${baseUrl}/api/admin/staff`, {
      headers: {
        Cookie: `avalon_session=${jumaCookie}`,
        'X-Avalon-Client': 'avalon-web',
      },
    });
    assert.equal(cashierListStaff.status, 403);

    // 6. Business-only cashier cannot access Money Services endpoints (HTTP 403)
    const crossModuleRes = await fetch(`${baseUrl}/api/state`, {
      headers: {
        Cookie: `avalon_session=${jumaCookie}`,
        'X-Avalon-Client': 'avalon-web',
      },
    });
    assert.equal(crossModuleRes.status, 403);

    // 7. Owner updates staff to BOTH modules and adds a permission
    const patchRes = await fetch(`${baseUrl}/api/admin/staff/${juma.id}`, {
      method: 'PATCH',
      headers: ownerHeaders,
      body: JSON.stringify({
        moduleAccess: 'BOTH',
        title: 'Senior Dual-Module Officer',
        permissions: { canApplyDiscounts: true },
      }),
    });
    assert.equal(patchRes.status, 200);
    const updatedJuma = ((await patchRes.json()) as {
      staff: { moduleAccess?: string; title?: string };
    }).staff;
    assert.equal(updatedJuma.moduleAccess, 'BOTH');
    assert.equal(updatedJuma.title, 'Senior Dual-Module Officer');

    // 8. Owner deactivates staff -> active session immediately revoked (HTTP 401) and login blocked
    const deactivateRes = await fetch(`${baseUrl}/api/admin/staff/${juma.id}`, {
      method: 'PATCH',
      headers: ownerHeaders,
      body: JSON.stringify({ active: false }),
    });
    assert.equal(deactivateRes.status, 200);

    const checkRevoked = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        Cookie: `avalon_session=${jumaCookie}`,
        'X-Avalon-Client': 'avalon-web',
      },
    });
    assert.equal(checkRevoked.status, 401);

    const blockedLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ email: 'juma.krk2', accessCode: 'JumaInit#2026' }),
    });
    assert.equal(blockedLogin.status, 401);

    // 9. Owner reactivates and resets access code -> old code fails, new code succeeds
    const reactivateRes = await fetch(`${baseUrl}/api/admin/staff/${juma.id}`, {
      method: 'PATCH',
      headers: ownerHeaders,
      body: JSON.stringify({ active: true }),
    });
    assert.equal(reactivateRes.status, 200);

    const resetRes = await fetch(`${baseUrl}/api/admin/staff/${juma.id}/reset-access-code`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ newAccessCode: 'JumaRotated#9999' }),
    });
    assert.equal(resetRes.status, 200);

    const oldCodeLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ email: 'juma.krk2', accessCode: 'JumaInit#2026' }),
    });
    assert.equal(oldCodeLogin.status, 401);

    const newCodeLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ email: 'juma.krk2', accessCode: 'JumaRotated#9999' }),
    });
    assert.equal(newCodeLogin.status, 200);

    // 10. Owner can see all unified staff accounts including updated Juma
    const ownerStaffRes = await fetch(`${baseUrl}/api/admin/staff`, {
      headers: ownerHeaders,
    });
    assert.equal(ownerStaffRes.status, 200);
    const staffBody = (await ownerStaffRes.json()) as {
      staff: Array<{ id: string; active: boolean }>;
    };
    const listedJuma = staffBody.staff.find((s) => s.id === juma.id);
    assert.ok(listedJuma);
    assert.equal(listedJuma.active, true);

    // 11. Dual-module staff (moduleAccess: 'BOTH') confined strictly to assigned Money branch & POS store
    const dualRes = await fetch(`${baseUrl}/api/admin/staff`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        name: 'Dual Agent Hassan',
        email: 'dual.hassan@avalon.tz',
        role: 'CASHIER',
        moduleAccess: 'BOTH',
        branchId: 'br-kariakoo',
        businessId: 'biz-dldm',
        assignedBranchIds: ['sb-dldm-krk'],
        accessCode: 'DualPass#1234',
        title: 'Agency & POS Cashier',
      }),
    });
    assert.equal(dualRes.status, 201);
    const dualBody = (await dualRes.json()) as { staff: { id: string; branchId: string; assignedBranchIds: string[] } };
    assert.equal(dualBody.staff.branchId, 'br-kariakoo');
    assert.deepEqual(dualBody.staff.assignedBranchIds, ['sb-dldm-krk']);

    // Log in as Dual Agent
    const dualLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ email: 'dual.hassan@avalon.tz', accessCode: 'DualPass#1234' }),
    });
    assert.equal(dualLogin.status, 200);
    const dualToken = ((await dualLogin.json()) as { token: string }).token;
    const dualHeaders = {
      Authorization: `Bearer ${dualToken}`,
      Origin: baseUrl,
      'X-Avalon-Client': 'avalon-web',
    };

    // Money state: dual agent sees ONLY their assigned Money Services branch
    const dualMoneyRes = await fetch(`${baseUrl}/api/state`, { headers: dualHeaders });
    assert.equal(dualMoneyRes.status, 200);
    const dualMoneyState = (await dualMoneyRes.json()) as { branches: Array<{ id: string }> };
    assert.equal(dualMoneyState.branches.length, 1);
    assert.equal(dualMoneyState.branches[0].id, 'br-kariakoo');

    // POS state: dual agent sees ONLY their assigned POS store branch
    const dualBizRes = await fetch(`${baseUrl}/api/business/state`, { headers: dualHeaders });
    assert.equal(dualBizRes.status, 200);
    const dualBizState = (await dualBizRes.json()) as { branches: Array<{ id: string }> };
    assert.equal(dualBizState.branches.length, 1);
    assert.equal(dualBizState.branches[0].id, 'sb-dldm-krk');

    // Owner checks: Owner sees ALL money branches AND all POS branches
    const ownerMoneyRes = await fetch(`${baseUrl}/api/state`, { headers: ownerHeaders });
    assert.equal(ownerMoneyRes.status, 200);
    const ownerMoneyState = (await ownerMoneyRes.json()) as { branches: Array<{ id: string }> };
    assert.ok(ownerMoneyState.branches.length >= 2, 'Owner must see all Money Services branches');

    const ownerBizRes = await fetch(`${baseUrl}/api/business/state`, { headers: ownerHeaders });
    assert.equal(ownerBizRes.status, 200);
    const ownerBizState = (await ownerBizRes.json()) as { branches: Array<{ id: string }> };
    assert.ok(ownerBizState.branches.length >= 2, 'Owner must see all POS store branches');
  });
});
