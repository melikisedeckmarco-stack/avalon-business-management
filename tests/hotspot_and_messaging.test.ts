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

async function withProdServer(
  fn: (ctx: { baseUrl: string; bootstrapToken: string }) => Promise<void>
): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avalon-hs-msg-'));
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

test('Hotspot Wi-Fi (Halotel Router), Direct Messaging Outbox (0613601119 & avalonpossystem@gmail.com), and Electrical Hardware Preset', async () => {
  await withProdServer(async ({ baseUrl, bootstrapToken }) => {
    // 1. Public company profile advertises Hotspot Wi-Fi & 0613601119
    const pubRes = await fetch(`${baseUrl}/api/public/company-profile`);
    assert.equal(pubRes.status, 200);
    const pubJson = (await pubRes.json()) as {
      hotspotPlans?: Array<{ name: string; durationMinutes: number; priceTzs: number }>;
      hotspotSupportPhone?: string;
    };
    assert.equal(pubJson.hotspotSupportPhone, '0613601119');
    assert.ok(
      Array.isArray(pubJson.hotspotPlans) &&
        pubJson.hotspotPlans.some((p) => p.durationMinutes === 120 && p.priceTzs === 500)
    );

    // 2. Bootstrap Owner
    const bootRes = await fetch(`${baseUrl}/api/auth/bootstrap-owner`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        'X-Avalon-Client': 'avalon-web',
        'X-Avalon-Device-Id': 'DEV-OWNER-1',
      },
      body: JSON.stringify({
        bootstrapToken,
        name: 'Owner Hotspot',
        email: 'owner.hs@avalon.tz',
        accessCode: 'OwnerStrong#2026',
      }),
    });
    assert.equal(bootRes.status, 201);
    const ownerCookie = parseSessionCookie(bootRes.headers.get('set-cookie'));
    const ownerHeaders = {
      'Content-Type': 'application/json',
      Cookie: `avalon_session=${ownerCookie}`,
      Origin: baseUrl,
      'X-Avalon-Client': 'avalon-web',
      'X-Avalon-Device-Id': 'DEV-OWNER-1',
    };

    // 3. Hotspot: register router with bridge token, verify initial plans, issue 2h / 500 TZS voucher + SMS
    const routerRes = await fetch(`${baseUrl}/api/hotspot/routers`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        name: 'Halotel Duka Kuu',
        routerType: 'HALOTEL_ROUTER',
        ssid: 'AVALON-HALOTEL-4G',
        ipOrHost: '192.168.1.1',
        rotateToken: true,
      }),
    });
    assert.equal(routerRes.status, 201);
    const routerJson = (await routerRes.json()) as {
      router: { id: string; ssid: string };
      plainBridgeToken?: string;
    };
    assert.ok(routerJson.router.id);
    assert.ok(routerJson.plainBridgeToken);

    const hsStateRes = await fetch(`${baseUrl}/api/hotspot/state`, { headers: ownerHeaders });
    assert.equal(hsStateRes.status, 200);
    const hsState = (await hsStateRes.json()) as {
      plans: Array<{ id: string; priceTzs: number; durationMinutes: number }>;
    };
    const twoHourPlan = hsState.plans.find((p) => p.priceTzs === 500);
    assert.ok(twoHourPlan);

    const sessionRes = await fetch(`${baseUrl}/api/hotspot/sessions`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        planId: twoHourPlan.id,
        routerId: routerJson.router.id,
        customerName: 'Baraka Wi-Fi',
        customerPhone: '0712000111',
        customerMac: 'aa:bb:cc:dd:ee:01',
        paymentMethod: 'CASH',
        sendVoucherSms: true,
      }),
    });
    assert.equal(sessionRes.status, 201);
    const sessionJson = (await sessionRes.json()) as {
      session: { id: string; voucherCode: string; status: string; amountTzs: number; customerMac: string };
      voucherMessage?: { id: string; channel: string; status: string; senderPhone: string };
    };
    assert.equal(sessionJson.session.status, 'ACTIVE');
    assert.equal(sessionJson.session.amountTzs, 500);
    assert.equal(sessionJson.session.customerMac, 'AA:BB:CC:DD:EE:01');
    assert.equal(sessionJson.voucherMessage?.channel, 'SMS');
    assert.equal(sessionJson.voucherMessage?.senderPhone, '0613601119');

    // Router sync requires valid bridge token
    const badSync = await fetch(`${baseUrl}/api/hotspot/router-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong-token' },
      body: JSON.stringify({ routerId: routerJson.router.id }),
    });
    assert.equal(badSync.status, 401);

    const goodSync = await fetch(`${baseUrl}/api/hotspot/router-sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${routerJson.plainBridgeToken}`,
      },
      body: JSON.stringify({ routerId: routerJson.router.id }),
    });
    assert.equal(goodSync.status, 200);
    const syncBody = (await goodSync.json()) as {
      activeMacs: string[];
      disconnectList: Array<{ id: string }>;
    };
    assert.ok(syncBody.activeMacs.includes('AA:BB:CC:DD:EE:01'));
    assert.equal(syncBody.disconnectList.length, 0);

    // Revoke session & verify it shows in router disconnectList and clears on ACK
    const revokeRes = await fetch(
      `${baseUrl}/api/hotspot/sessions/${sessionJson.session.id}/revoke`,
      {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({ reason: 'Test disconnect' }),
      }
    );
    assert.equal(revokeRes.status, 200);

    const syncAfterRevoke = await fetch(`${baseUrl}/api/hotspot/router-sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${routerJson.plainBridgeToken}`,
      },
      body: JSON.stringify({ routerId: routerJson.router.id }),
    });
    const syncRevokeBody = (await syncAfterRevoke.json()) as {
      disconnectList: Array<{ id: string }>;
    };
    assert.ok(syncRevokeBody.disconnectList.some((d) => d.id === sessionJson.session.id));

    // 4. Messaging: check defaults, send direct SMS receipt + thank-you, test SIM Bridge Pull & Ack (no bundle retry + sent)
    const msgStateRes = await fetch(`${baseUrl}/api/messages/state`, { headers: ownerHeaders });
    assert.equal(msgStateRes.status, 200);
    const msgState = (await msgStateRes.json()) as {
      settings: { systemEmail: string; businessPhone: string };
    };
    assert.equal(msgState.settings.systemEmail, 'avalonpossystem@gmail.com');
    assert.equal(msgState.settings.businessPhone, '0613601119');

    const sendDirectRes = await fetch(`${baseUrl}/api/messages/send`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        channel: 'SMS',
        recipient: '0755111222',
        subject: 'Risiti POS-001',
        body: 'Asante kwa ununuzi TZS 25,000',
        messageKind: 'RECEIPT',
        alsoQueueThankYou: true,
        customerName: 'Neema',
        amountLabel: 'TZS 25,000',
        receiptRef: 'POS-001',
      }),
    });
    assert.equal(sendDirectRes.status, 201);
    const sentJson = (await sendDirectRes.json()) as {
      message: { id: string; status: string };
      thankYouMessage?: { id: string; messageKind: string };
    };
    assert.equal(sentJson.thankYouMessage?.messageKind, 'THANK_YOU');

    const tokenRes = await fetch(`${baseUrl}/api/messages/device-bridge-token`, {
      method: 'POST',
      headers: ownerHeaders,
    });
    assert.equal(tokenRes.status, 200);
    const tokenJson = (await tokenRes.json()) as { bridgeToken: string };
    assert.ok(tokenJson.bridgeToken);

    const pullRes = await fetch(
      `${baseUrl}/api/messages/device-pull?channel=SMS`,
      {
        headers: { Authorization: `Bearer ${tokenJson.bridgeToken}` },
      }
    );
    assert.equal(pullRes.status, 200);
    const pullJson = (await pullRes.json()) as {
      messages: Array<{ id: string; toE164: string; senderPhone: string }>;
    };
    assert.ok(pullJson.messages.length >= 2);
    assert.equal(pullJson.messages[0].senderPhone, '0613601119');

    // Verify MacroDroid zero-JSON plain-text endpoints
    const pullIdText = await (
      await fetch(
        `${baseUrl}/api/messages/device-pull?token=${tokenJson.bridgeToken}&channel=SMS&field=id`
      )
    ).text();
    assert.ok(pullIdText && pullIdText !== 'NONE');
    const pullToText = await (
      await fetch(
        `${baseUrl}/api/messages/device-pull?token=${tokenJson.bridgeToken}&id=${encodeURIComponent(pullIdText)}&field=to`
      )
    ).text();
    assert.ok(pullToText.startsWith('+255'));
    const pullBodyText = await (
      await fetch(
        `${baseUrl}/api/messages/device-pull?token=${tokenJson.bridgeToken}&id=${encodeURIComponent(pullIdText)}&field=body`
      )
    ).text();
    assert.ok(pullBodyText.length > 0);
    const ackGetRes = await fetch(
      `${baseUrl}/api/messages/device-ack?token=${tokenJson.bridgeToken}&id=${encodeURIComponent(sentJson.thankYouMessage!.id)}&status=SENT`
    );
    assert.equal(ackGetRes.status, 200);

    // Simulate out-of-bundle ACK -> FAILED kept in outbox
    const ackFailRes = await fetch(`${baseUrl}/api/messages/device-ack`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenJson.bridgeToken}`,
      },
      body: JSON.stringify({
        id: sentJson.message.id,
        status: 'FAILED',
        error: 'Haina SMS bundle kwenye laini 0613601119',
      }),
    });
    assert.equal(ackFailRes.status, 200);
    const ackFailJson = (await ackFailRes.json()) as {
      message: { status: string; lastError: string };
    };
    assert.equal(ackFailJson.message.status, 'FAILED');
    assert.ok(ackFailJson.message.lastError.includes('0613601119'));

    // 5. Create ELECTRICAL_HARDWARE business -> auto-seeds electrical categories & catalog
    const createBizRes = await fetch(`${baseUrl}/api/business/businesses`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        name: 'AVALON ELECTRICAL HARDWARE',
        code: 'BIZ-ELEC',
        industry: 'ELECTRICAL_HARDWARE',
        description: 'Vifaa vya Umeme na Hardware',
        initialBranchName: 'Tawi la Kariakoo',
        initialBranchCode: 'KRO-E',
        region: 'Dar es Salaam',
      }),
    });
    assert.equal(createBizRes.status, 201);
    const createBizJson = (await createBizRes.json()) as {
      business: { id: string; industry: string };
      initialBranch: { id: string };
    };
    assert.equal(createBizJson.business.industry, 'ELECTRICAL_HARDWARE');

    const catalogRes = await fetch(`${baseUrl}/api/business/ai-auto-catalog`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        businessId: createBizJson.business.id,
        branchId: createBizJson.initialBranch.id,
      }),
    });
    assert.equal(catalogRes.status, 200);
    const catalogJson = (await catalogRes.json()) as { addedProducts: number };
    assert.ok(catalogJson.addedProducts >= 5);
  });
});
