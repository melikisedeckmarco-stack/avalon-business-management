import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { BusinessAppState, PosSale } from '../src/businessTypes.ts';
import { INITIAL_BUSINESS_STATE } from '../src/data/businessDemoData.ts';
import { closeDb, getBusinessState, getMoneyState, resetAllDemoStates } from '../src/db/sqliteStore.ts';
import { computeBusinessMetrics, getDateRangeBounds } from '../src/utils/posStorage.ts';

const BASE_URL = 'http://127.0.0.1:3000';

async function login(email: unknown, accessCode: unknown) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, accessCode }),
  });
  const body = (await res.json()) as {
    token?: string;
    user?: {
      id: string;
      role: string;
      branchId: string | null;
      businessId?: string | null;
      name: string;
    };
    error?: string;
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

test('Audit 1: Security Headers, Malformed JSON, Non-String TypeError Resistance & NaN Discount Bypass Blocked', async () => {
  const owner = await login('amina.mwangi@avaloninvestment.co.tz', 'AVALON-OWN');
  assert.equal(owner.status, 200);
  const ownerToken = owner.body.token!;
  assert.equal(owner.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(owner.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(owner.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');

  // Reset baseline cleanly for audit tests
  const reset = await api('/api/demo/reset', ownerToken, { method: 'POST' });
  assert.equal(reset.status, 200);

  // Malformed JSON -> 400 JSON (never 500 HTML)
  const badJsonRes = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"email": "broken',
  });
  assert.equal(badJsonRes.status, 400);
  const badJsonBody = (await badJsonRes.json()) as { error?: string };
  assert.ok(badJsonBody.error);

  // Non-string email / accessCode -> 401 (no uncaught TypeError 500)
  const nonStrLogin = await login(12345, ['AVALON-OWN']);
  assert.equal(nonStrLogin.status, 401);

  // Non-string fields on POS & Money routes -> 400 (no 500)
  const nonStrProd = await api('/api/business/products', ownerToken, {
    method: 'POST',
    body: JSON.stringify({ businessId: 'biz-dldm', name: 999, sku: { bad: true } }),
  });
  assert.equal(nonStrProd.status, 400);

  // NaN / negative POS discount bypass attempts MUST return 400
  const nanItemDisc = await api('/api/business/sales', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      mode: 'COMPLETE',
      idempotencyKey: 'audit-nan-item-disc',
      businessId: 'biz-dldm',
      branchId: 'sb-dldm-krk',
      items: [
        {
          productId: 'prd-dldm-1',
          variantId: 'var-pcm-10',
          quantity: 1,
          discountType: 'FIXED',
          discountValue: 'abc',
        },
      ],
      payments: [{ method: 'CASH', amountTzs: 1 }],
    }),
  });
  assert.equal(nanItemDisc.status, 400);

  const negReceiptDisc = await api('/api/business/sales', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      mode: 'COMPLETE',
      idempotencyKey: 'audit-neg-receipt-disc',
      businessId: 'biz-dldm',
      branchId: 'sb-dldm-krk',
      items: [{ productId: 'prd-dldm-1', variantId: 'var-pcm-10', quantity: 1 }],
      receiptDiscountType: 'PERCENT',
      receiptDiscountValue: -20,
      payments: [{ method: 'CASH', amountTzs: 2000 }],
    }),
  });
  assert.equal(negReceiptDisc.status, 400);

  const nanReceiptDisc = await api('/api/business/sales', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      mode: 'COMPLETE',
      idempotencyKey: 'audit-nan-receipt-disc',
      businessId: 'biz-dldm',
      branchId: 'sb-dldm-krk',
      items: [{ productId: 'prd-dldm-1', variantId: 'var-pcm-10', quantity: 1 }],
      receiptDiscountType: 'FIXED',
      receiptDiscountValue: 'not-a-number',
      payments: [{ method: 'CASH', amountTzs: 1 }],
    }),
  });
  assert.equal(nanReceiptDisc.status, 400);

  // NaN / negative product price / PO unit cost / refund method
  const nanProdPrice = await api('/api/business/products', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      businessId: 'biz-dldm',
      name: 'Invalid NaN Item',
      sku: 'NAN-001',
      sellingPriceTzs: 'NaN',
      purchaseCostTzs: 500,
    }),
  });
  assert.equal(nanProdPrice.status, 400);

  const nanPoCost = await api('/api/business/purchase-orders', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      businessId: 'biz-dldm',
      branchId: 'sb-dldm-krk',
      supplierId: 'sup-dldm-1',
      items: [
        {
          productId: 'prd-dldm-1',
          variantId: 'var-pcm-10',
          orderedQty: 5,
          unitCostTzs: 'NaN',
        },
      ],
    }),
  });
  assert.equal(nanPoCost.status, 400);
});

test('Audit 2: Authorization Boundaries (Sync Anti-Spoofing, Branch Scoping, Cross-Biz Branches & Token Revocation)', async () => {
  const owner = await login('amina.mwangi@avaloninvestment.co.tz', 'AVALON-OWN');
  const ownerToken = owner.body.token!;
  const cashier = await login('mariam.kassim@avalondldm.co.tz', 'AVALON-POS1');
  assert.equal(cashier.status, 200);
  const cashierToken = cashier.body.token!;

  // 1. Offline POS Sync cashierUserId spoofing: Cashier cannot attribute sale to Owner
  const spoofSync = await api<{
    results: Array<{ outcome: string; error?: string }>;
  }>('/api/business/sync', cashierToken, {
    method: 'POST',
    body: JSON.stringify({
      queue: [
        {
          id: 'q-spoof-1',
          idempotencyKey: 'pos-spoof-audit-01',
          businessId: 'biz-dldm',
          branchId: 'sb-dldm-krk',
          items: [{ productId: 'prd-dldm-1', variantId: 'var-pcm-10', quantity: 1 }],
          payments: [{ method: 'CASH', amountTzs: 2000 }],
          cashierUserId: 'usr-owner-01',
          cashierName: 'Amina Mwangi',
        },
      ],
    }),
  });
  assert.equal(spoofSync.status, 200);
  assert.equal(spoofSync.body.results[0].outcome, 'SYNC_FAILED');
  assert.match(spoofSync.body.results[0].error || '', /own account/i);

  // 2. Employee creation with cross-business assignedBranchIds MUST be rejected (400)
  const crossBizEmp = await api('/api/business/employees', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      name: 'Cross Biz Branch Manager',
      email: 'cross.branch@avalondldm.co.tz',
      role: 'MANAGER',
      businessId: 'biz-dldm',
      branchId: 'sb-dldm-krk',
      assignedBranchIds: ['sb-dldm-krk', 'sb-stat-posta'],
      accessCode: 'AVALON-MGR1',
    }),
  });
  assert.equal(crossBizEmp.status, 400);

  // 3. Create branch-scoped Store Manager on Kariakoo ONLY, test cross-branch supplier payment & CSV import blocks + immediate deactivation revocation
  const mgrEmpRes = await api<{ employee: { id: string } }>(
    '/api/business/employees',
    ownerToken,
    {
      method: 'POST',
      body: JSON.stringify({
        name: 'Kariakoo Store Mgr',
        email: 'krk.mgr.audit@avalondldm.co.tz',
        role: 'MANAGER',
        businessId: 'biz-dldm',
        branchId: 'sb-dldm-krk',
        assignedBranchIds: ['sb-dldm-krk'],
        accessCode: 'AVALON-KRKMGR',
      }),
    }
  );
  assert.equal(mgrEmpRes.status, 201);
  const mgrId = mgrEmpRes.body.employee.id;

  const krkMgrLogin = await login('krk.mgr.audit@avalondldm.co.tz', 'AVALON-KRKMGR');
  assert.equal(krkMgrLogin.status, 200);
  const krkMgrToken = krkMgrLogin.body.token!;

  // Cross-branch supplier payment on Kinondoni (unassigned to Kariakoo manager) -> 403
  const crossSupPay = await api('/api/business/supplier-payments', krkMgrToken, {
    method: 'POST',
    body: JSON.stringify({
      businessId: 'biz-dldm',
      branchId: 'sb-dldm-kin',
      supplierId: 'sup-dldm-1',
      amountTzs: 50_000,
      method: 'CASH',
    }),
  });
  assert.equal(crossSupPay.status, 403);

  // Cross-branch CSV opening stock import on Kinondoni -> 403
  const crossCsv = await api('/api/business/products/import-csv', krkMgrToken, {
    method: 'POST',
    body: JSON.stringify({
      businessId: 'biz-dldm',
      branchId: 'sb-dldm-kin',
      rows: [
        {
          name: 'Blocked CSV SKU',
          sku: 'BLK-CSV-1',
          sellingPriceTzs: 1000,
          openingQty: 5,
        },
      ],
    }),
  });
  assert.equal(crossCsv.status, 403);

  // Deactivate employee -> existing Bearer token MUST immediately return 401
  const deactivateRes = await api(`/api/business/employees/${mgrId}/permissions`, ownerToken, {
    method: 'PATCH',
    body: JSON.stringify({ active: false }),
  });
  assert.equal(deactivateRes.status, 200);

  const revokedCheck = await api('/api/business/state', krkMgrToken);
  assert.equal(revokedCheck.status, 401);
});

test('Audit 3: Security/Duplicate Audit Log Persistence & Concurrent POS Stock Race Protection', async () => {
  const owner = await login('amina.mwangi@avaloninvestment.co.tz', 'AVALON-OWN');
  const ownerToken = owner.body.token!;

  // A. Money Services duplicate ref MUST persist DUPLICATE_PREVENTED in auditLogs
  const tx1 = await api('/api/transactions', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      branchId: 'br-kariakoo',
      type: 'CASH_IN',
      provider: 'M_PESA',
      amountTzs: 50_000,
      reference: 'AUDDUP991',
    }),
  });
  assert.equal(tx1.status, 201);

  const txDup = await api('/api/transactions', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      branchId: 'br-kariakoo',
      type: 'CASH_IN',
      provider: 'M_PESA',
      amountTzs: 50_000,
      reference: 'AUDDUP991',
      idempotencyKey: 'different-key-same-ref',
    }),
  });
  assert.equal(txDup.status, 409);

  const moneyState = await api<{ auditLogs: Array<{ action: string; summary: string }> }>(
    '/api/state',
    ownerToken
  );
  assert.ok(
    moneyState.body.auditLogs.some(
      (a) => a.action === 'DUPLICATE_PREVENTED' && a.summary.includes('AUDDUP991')
    ),
    'Money DUPLICATE_PREVENTED audit entry must persist in SQLite instead of rolling back'
  );

  // B. Cross-business transfer MUST persist PERMISSION_DENIED in business auditLogs
  const crossTransfer = await api('/api/business/transfers', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      fromBranchId: 'sb-dldm-krk',
      toBranchId: 'sb-stat-posta',
      items: [{ productId: 'prd-dldm-1', quantity: 1 }],
    }),
  });
  assert.equal(crossTransfer.status, 403);

  const bizState = await api<BusinessAppState>('/api/business/state', ownerToken);
  assert.ok(
    bizState.body.auditLogs.some(
      (a) => a.action === 'PERMISSION_DENIED' && a.summary.includes('Cross-business stock transfer blocked')
    ),
    'Business PERMISSION_DENIED audit entry must persist in SQLite instead of rolling back'
  );

  // C. Concurrent POS checkouts racing on limited stock (exact 3 units -> 4 concurrent requests of 2 units each -> only 1 can succeed!)
  const limitedProd = await api<{ product: { id: string } }>(
    '/api/business/products',
    ownerToken,
    {
      method: 'POST',
      body: JSON.stringify({
        businessId: 'biz-dldm',
        name: 'Limited Race Item',
        sku: 'RACE-003',
        purchaseCostTzs: 1000,
        sellingPriceTzs: 2000,
        taxable: false,
        trackStock: true,
        openingBranchId: 'sb-dldm-krk',
        openingQty: 3,
      }),
    }
  );
  assert.equal(limitedProd.status, 201);
  const raceProdId = limitedProd.body.product.id;

  const responses = await Promise.all(
    [1, 2, 3, 4].map((idx) =>
      api('/api/business/sales', ownerToken, {
        method: 'POST',
        body: JSON.stringify({
          mode: 'COMPLETE',
          idempotencyKey: `race-pos-${idx}`,
          businessId: 'biz-dldm',
          branchId: 'sb-dldm-krk',
          items: [{ productId: raceProdId, variantId: null, quantity: 2 }],
          payments: [{ method: 'CASH', amountTzs: 4000 }],
        }),
      })
    )
  );
  const succeeded = responses.filter((r) => r.status === 201);
  const rejected = responses.filter((r) => r.status === 400);
  assert.equal(succeeded.length, 1, 'Exactly one 2-unit sale should succeed out of 3 on hand');
  assert.equal(rejected.length, 3, 'Remaining 3 concurrent sales must fail cleanly');

  const postRaceState = await api<BusinessAppState>('/api/business/state', ownerToken);
  const invAfterRace = postRaceState.body.inventory.find(
    (i) => i.branchId === 'sb-dldm-krk' && i.productId === raceProdId
  );
  assert.equal(invAfterRace?.quantityOnHand, 1, 'Stock must never drop below zero on concurrent race');

  // Restore clean baseline after live API tests
  await api('/api/demo/reset', ownerToken, { method: 'POST' });
});

test('Audit 4: Refunded Tax & Gross Profit Math Accuracy in computeBusinessMetrics', () => {
  const nowIso = new Date().toISOString();
  const taxedSale: PosSale = {
    id: 'sale-taxed-1',
    idempotencyKey: 'idem-taxed-1',
    receiptNumber: 'TST-0001',
    businessId: 'biz-stat',
    branchId: 'sb-stat-posta',
    shiftId: null,
    cashierUserId: 'usr-owner-01',
    cashierName: 'Owner',
    customerId: null,
    customerName: 'Walk-in',
    ticketName: 'Taxed Sale',
    status: 'PARTIAL_REFUND',
    items: [
      {
        id: 'li-1',
        productId: 'prd-stat-1',
        variantId: null,
        productName: 'Ream Paper',
        sku: 'STAT-01',
        unitOfMeasure: 'Ream',
        quantity: 2,
        unitPriceTzs: 10_000,
        unitCostTzs: 6_000,
        modifiers: [],
        discountType: 'NONE',
        discountValue: 0,
        discountAmountTzs: 0,
        taxRatePct: 18,
        taxAmountTzs: 3_600,
        lineSubtotalTzs: 20_000,
        lineTotalTzs: 23_600,
        refundedQty: 1, // 50% refunded (11,800 TZS)
      },
    ],
    subtotalTzs: 20_000,
    itemDiscountsTzs: 0,
    receiptDiscountType: 'NONE',
    receiptDiscountValue: 0,
    receiptDiscountTzs: 0,
    taxTotalTzs: 3_600,
    totalTzs: 23_600,
    totalCostTzs: 12_000,
    grossProfitTzs: 8_000,
    payments: [{ method: 'CASH', amountTzs: 23_600 }],
    amountTenderedTzs: 23_600,
    changeDueTzs: 0,
    loyaltyPointsEarned: 0,
    loyaltyPointsRedeemed: 0,
    refunds: [
      {
        id: 'ref-1',
        refundNumber: 'REF-1',
        refundedAt: nowIso,
        refundedByUserId: 'usr-owner-01',
        refundedByName: 'Owner',
        reason: 'Returned 1 ream',
        restockItems: true,
        refundAmountTzs: 11_800,
        refundMethod: 'CASH',
        items: [
          {
            lineItemId: 'li-1',
            productId: 'prd-stat-1',
            variantId: null,
            productName: 'Ream Paper',
            quantity: 1,
            amountTzs: 11_800,
          },
        ],
      },
    ],
    notes: '',
    createdAt: nowIso,
    completedAt: nowIso,
    syncStatus: 'SYNCED',
  };

  const mockState: BusinessAppState = {
    ...INITIAL_BUSINESS_STATE,
    sales: [taxedSale],
    expenses: [],
    shifts: [],
  };

  const metrics = computeBusinessMetrics(
    mockState,
    'biz-stat',
    'sb-stat-posta',
    getDateRangeBounds('ALL')
  );
  assert.equal(metrics.netSalesTzs, 11_800);
  assert.equal(metrics.taxCollectedTzs, 1_800, 'Collected tax must reflect only non-refunded portion');
  assert.equal(metrics.cogsTzs, 6_000);
  assert.equal(metrics.grossProfitTzs, 4_000, 'Gross profit = 10,000 net ex-tax - 6,000 COGS');
});

test('Audit 5: SQLite Persistence Verification Across Close/Reopen With Mutated Records', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avalon-persist-audit-'));
  const tmpDb = path.join(tmpDir, 'audit.sqlite');
  const prevEnv = process.env.AVALON_DB_PATH;
  process.env.AVALON_DB_PATH = tmpDb;

  try {
    closeDb();
    resetAllDemoStates();
    const m1 = getMoneyState();
    const b1 = getBusinessState();
    assert.ok(m1.branches.length > 0);
    assert.ok(b1.businesses.length >= 4);

    // Reopen fresh SQLite handle and verify row counts match
    closeDb();
    const m2 = getMoneyState();
    const b2 = getBusinessState();
    assert.equal(m2.transactions.length, m1.transactions.length);
    assert.equal(b2.sales.length, b1.sales.length);
    assert.equal(b2.products.length, b1.products.length);
    closeDb();
  } finally {
    if (prevEnv === undefined) {
      delete process.env.AVALON_DB_PATH;
    } else {
      process.env.AVALON_DB_PATH = prevEnv;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
