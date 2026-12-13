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

async function withDemoServer(
  fn: (ctx: { baseUrl: string }) => Promise<void>
): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avalon-3i-'));
  const dbPath = path.join(tmpDir, 'avalon.sqlite');
  const backupDir = path.join(tmpDir, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  seedIsolatedDb(dbPath);

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  const child = spawn(process.execPath, ['server.ts'], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      DISABLE_HMR: 'true',
      PORT: String(port),
      AVALON_DB_PATH: dbPath,
      AVALON_BACKUP_DIR: backupDir,
      AVALON_SESSION_SECRET: crypto.randomBytes(32).toString('hex'),
      AVALON_BACKUP_INTERVAL_MS: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderr = '';
  child.stderr.on('data', (d) => {
    stderr += d.toString();
  });

  try {
    await waitForHealth(baseUrl);
    await fn({ baseUrl });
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

async function loginBearer(baseUrl: string, email: string, accessCode: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, accessCode }),
  });
  assert.equal(res.status, 200, `Login failed for ${email}`);
  const body = (await res.json()) as { token: string };
  return body.token;
}

test('Stage 3I: Live sync pulse revisions, bounded pagination, and multi-terminal concurrent POS shifts', async () => {
  await withDemoServer(async ({ baseUrl }) => {
    const ownerToken = await loginBearer(
      baseUrl,
      'amina.mwangi@avaloninvestment.co.tz',
      'AVALON-OWN'
    );
    const bizCashierToken = await loginBearer(
      baseUrl,
      'mariam.kassim@avalondldm.co.tz',
      'AVALON-POS1'
    );
    const moneyCashierToken = await loginBearer(
      baseUrl,
      'neema.joseph@avalonmoney.co.tz',
      'AVALON-CSH1'
    );

    const ownerHeaders = {
      Authorization: `Bearer ${ownerToken}`,
      'Content-Type': 'application/json',
    };

    // 1. Initial sync pulse baseline
    const pulse0Res = await fetch(`${baseUrl}/api/sync/pulse`, { headers: ownerHeaders });
    assert.equal(pulse0Res.status, 200);
    const pulse0 = (await pulse0Res.json()) as {
      moneyVersion: number;
      businessVersion: number;
    };

    // 2. Record a Money Services transaction -> advances moneyVersion only
    const txRes = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${moneyCashierToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        branchId: 'br-kariakoo',
        type: 'CASH_IN',
        provider: 'M_PESA',
        amountTzs: 25000,
        estimatedCommissionTzs: 500,
        status: 'CONFIRMED',
        reference: `PULSE-TX-${Date.now()}`,
        customerIdentifier: '+255700000111',
      }),
    });
    assert.equal(txRes.status, 201);

    const pulse1Res = await fetch(`${baseUrl}/api/sync/pulse`, { headers: ownerHeaders });
    const pulse1 = (await pulse1Res.json()) as {
      moneyVersion: number;
      businessVersion: number;
    };
    assert.ok(pulse1.moneyVersion > pulse0.moneyVersion);
    assert.equal(pulse1.businessVersion, pulse0.businessVersion);

    // 3. Bounded pagination on /api/transactions + module denial for BUSINESS-only user
    const txPageRes = await fetch(`${baseUrl}/api/transactions?limit=2&offset=0`, {
      headers: ownerHeaders,
    });
    assert.equal(txPageRes.status, 200);
    const txPage = (await txPageRes.json()) as {
      transactions: Array<unknown>;
      totalCount: number;
      limit: number;
      offset: number;
      hasMore: boolean;
    };
    assert.equal(txPage.transactions.length, 2);
    assert.equal(txPage.limit, 2);
    assert.ok(txPage.totalCount > 2);
    assert.equal(txPage.hasMore, true);

    const bizDeniedMoneyTx = await fetch(`${baseUrl}/api/transactions?limit=2`, {
      headers: { Authorization: `Bearer ${bizCashierToken}` },
    });
    assert.equal(bizDeniedMoneyTx.status, 403);

    const moneyDeniedBizSales = await fetch(`${baseUrl}/api/business/sales?limit=2`, {
      headers: { Authorization: `Bearer ${moneyCashierToken}` },
    });
    assert.equal(moneyDeniedBizSales.status, 403);

    // 4. Open second isolated POS shift on Terminal 2 (trm-dldm-krk-02) while Terminal 1 (trm-dldm-krk-01) already has an open shift
    const openT2Res = await fetch(`${baseUrl}/api/business/shifts/open`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        businessId: 'biz-dldm',
        branchId: 'sb-dldm-krk',
        terminalId: 'trm-dldm-krk-02',
        openingCashTzs: 150000,
      }),
    });
    assert.equal(openT2Res.status, 201);
    const shift2 = ((await openT2Res.json()) as {
      shift: { id: string; terminalId: string; terminalName: string };
    }).shift;
    assert.equal(shift2.terminalId, 'trm-dldm-krk-02');
    assert.ok(shift2.terminalName.includes('Express'));

    // Opening duplicate shift on same terminal must return 409
    const dupT2Res = await fetch(`${baseUrl}/api/business/shifts/open`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        businessId: 'biz-dldm',
        branchId: 'sb-dldm-krk',
        terminalId: 'trm-dldm-krk-02',
        openingCashTzs: 100000,
      }),
    });
    assert.equal(dupT2Res.status, 409);

    // 5. Complete a POS sale on Terminal 2 -> advances businessVersion and isolates terminal drawer totals
    const saleRes = await fetch(`${baseUrl}/api/business/sales`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        mode: 'COMPLETE',
        businessId: 'biz-dldm',
        branchId: 'sb-dldm-krk',
        terminalId: 'trm-dldm-krk-02',
        shiftId: shift2.id,
        customerId: null,
        ticketName: 'Express Sale',
        items: [
          {
            productId: 'prd-dldm-2',
            variantId: null,
            quantity: 1,
            modifiers: [],
            discountType: 'NONE',
            discountValue: 0,
          },
        ],
        receiptDiscountType: 'NONE',
        receiptDiscountValue: 0,
        payments: [{ method: 'CASH', amountTzs: 16500 }],
        notes: 'Terminal 2 test sale',
        idempotencyKey: `idem-t2-${Date.now()}`,
      }),
    });
    assert.equal(saleRes.status, 201);
    const saleBody = (await saleRes.json()) as {
      sale: { receiptNumber: string; terminalId?: string; totalTzs: number };
    };
    assert.equal(saleBody.sale.terminalId, 'trm-dldm-krk-02');
    assert.equal(saleBody.sale.totalTzs, 16500);

    const pulse2Res = await fetch(`${baseUrl}/api/sync/pulse`, { headers: ownerHeaders });
    const pulse2 = (await pulse2Res.json()) as {
      moneyVersion: number;
      businessVersion: number;
    };
    assert.ok(pulse2.businessVersion > pulse1.businessVersion);

    // 6. Paginated POS sales endpoint returns terminal-tagged sale cleanly
    const salesPageRes = await fetch(
      `${baseUrl}/api/business/sales?businessId=biz-dldm&branchId=sb-dldm-krk&limit=2&offset=0`,
      { headers: ownerHeaders }
    );
    assert.equal(salesPageRes.status, 200);
    const salesPage = (await salesPageRes.json()) as {
      sales: Array<{ id: string; terminalId?: string | null }>;
      totalCount: number;
      limit: number;
    };
    assert.ok(salesPage.sales.length >= 1 && salesPage.sales.length <= 2);
    assert.equal(salesPage.sales[0].terminalId, 'trm-dldm-krk-02');
  });
});
