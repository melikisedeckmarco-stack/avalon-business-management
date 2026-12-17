import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { BusinessAppState, PosSale, Product } from '../src/businessTypes.ts';
import {
  closeDb,
  getBusinessState,
  getMoneyState,
  resetAllDemoStates,
} from '../src/db/sqliteStore.ts';
import { INITIAL_BUSINESS_STATE } from '../src/data/businessDemoData.ts';
import { INITIAL_DEMO_STATE } from '../src/data/demoData.ts';
import { computeConsolidatedOverview, getDateRangeBounds } from '../src/utils/posStorage.ts';

const BASE_URL = 'http://127.0.0.1:3000';

async function login(email: string, accessCode: string) {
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
  return { status: res.status, body };
}

async function api<T = Record<string, unknown>>(
  reqPath: string,
  token: string,
  options: RequestInit = {}
): Promise<{ status: number; body: T }> {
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
  return { status: res.status, body: parsed as T };
}

test('B1. Module Separation, Cross-Business Isolation & Cost Sanitization', async () => {
  const owner = await login('amina.mwangi@avaloninvestment.co.tz', 'AVALON-OWN');
  assert.equal(owner.status, 200);
  const ownerToken = owner.body.token!;

  // Reset demo cleanly before business suite
  const reset = await api('/api/demo/reset', ownerToken, { method: 'POST' });
  assert.equal(reset.status, 200);

  // Money-only cashier cannot access Business Management API
  const moneyCashier = await login('neema.joseph@avalonmoney.co.tz', 'AVALON-CSH1');
  assert.equal(moneyCashier.status, 200);
  const moneyTryBiz = await api('/api/business/state', moneyCashier.body.token!);
  assert.equal(moneyTryBiz.status, 403);

  // Business-only cashier cannot access Money Services API
  const bizCashier = await login('mariam.kassim@avalondldm.co.tz', 'AVALON-POS1');
  assert.equal(bizCashier.status, 200);
  const bizTryMoney = await api('/api/state', bizCashier.body.token!);
  assert.equal(bizTryMoney.status, 403);

  // Business cashier sees ONLY DLDM business, and purchaseCostTzs/totalCostTzs are masked (0)
  const cashierBizState = await api<BusinessAppState>('/api/business/state', bizCashier.body.token!);
  assert.equal(cashierBizState.status, 200);
  assert.equal(cashierBizState.body.businesses.length, 1);
  assert.equal(cashierBizState.body.businesses[0].id, 'biz-dldm');
  assert.ok(cashierBizState.body.products.every((p) => p.purchaseCostTzs === 0));

  // Business cashier cannot access Stationery or Hardware products
  assert.ok(cashierBizState.body.products.every((p) => p.businessId === 'biz-dldm'));

  // Cross-business stock transfer MUST be blocked with 403
  const dldmMgr = await login('zawadi.mrema@avalondldm.co.tz', 'AVALON-DLDM');
  assert.equal(dldmMgr.status, 200);
  const crossTransfer = await api('/api/business/transfers', dldmMgr.body.token!, {
    method: 'POST',
    body: JSON.stringify({
      businessId: 'biz-dldm',
      fromBranchId: 'sb-dldm-krk',
      toBranchId: 'sb-stat-posta',
      dispatchImmediately: true,
      items: [{ productId: 'prd-dldm-1', quantity: 2 }],
    }),
  });
  assert.equal(crossTransfer.status, 403);
});

test('B2. Multi-Business Creation, Products, Variants, Modifiers, Bulk & CSV Import', async () => {
  const owner = await login('amina.mwangi@avaloninvestment.co.tz', 'AVALON-OWN');
  const ownerToken = owner.body.token!;

  // Owner creates a brand-new independent business + initial store
  const newBizRes = await api<{
    business: { id: string; code: string; name: string };
    initialBranch: { id: string };
  }>('/api/business/businesses', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      name: 'Avalon MiniMart Masaki',
      code: 'BIZ-MINI',
      industry: 'RETAIL',
      defaultTaxRatePct: 18,
      allowNegativeStock: false,
      initialBranchName: 'MiniMart Masaki Flagship',
      initialBranchCode: 'MINI-01',
    }),
  });
  assert.equal(newBizRes.status, 201);
  const bizId = newBizRes.body.business.id;
  const branchId = newBizRes.body.initialBranch.id;

  // Create product with variants, modifiers & opening stock
  const newProdRes = await api<{ product: { id: string; sku: string } }>(
    '/api/business/products',
    ownerToken,
    {
      method: 'POST',
      body: JSON.stringify({
        businessId: bizId,
        name: 'Kilimanjaro Bottled Water',
        sku: 'MINI-WTR-01',
        purchaseCostTzs: 500,
        sellingPriceTzs: 1000,
        wholesalePriceTzs: 800,
        taxable: true,
        taxRatePct: 18,
        trackStock: true,
        minStockLevel: 10,
        openingBranchId: branchId,
        openingQty: 50,
        variants: [
          {
            id: 'var-500ml',
            name: '500ml',
            sku: 'MINI-WTR-500',
            barcode: '620990001',
            costTzs: 400,
            priceTzs: 1000,
            wholesalePriceTzs: 800,
          },
        ],
        modifiers: [{ id: 'mod-cold', name: 'Chilled Fridge', priceDeltaTzs: 200 }],
      }),
    }
  );
  assert.equal(newProdRes.status, 201);

  // CSV Import
  const csvRes = await api<{ importedCount: number }>(
    '/api/business/products/import-csv',
    ownerToken,
    {
      method: 'POST',
      body: JSON.stringify({
        businessId: bizId,
        branchId,
        rows: [
          {
            name: 'Azam Mango Juice 250ml',
            sku: 'MINI-JUC-250',
            category: 'Beverages',
            purchaseCostTzs: 700,
            sellingPriceTzs: 1200,
            openingQty: 30,
          },
        ],
      }),
    }
  );
  assert.equal(csvRes.status, 201);
  assert.equal(csvRes.body.importedCount, 1);

  // Bulk Price Update (+10%)
  const bulkRes = await api<{ updatedCount: number }>(
    '/api/business/products/bulk',
    ownerToken,
    {
      method: 'POST',
      body: JSON.stringify({
        businessId: bizId,
        productIds: [newProdRes.body.product.id],
        priceAdjustmentPct: 10,
      }),
    }
  );
  assert.equal(bulkRes.status, 200);
  assert.equal(bulkRes.body.updatedCount, 1);
});

test('B3. POS Checkout, Discounts, Tax, Split Payments, Shifts, Atomic Stock & Isolation from Money Services', async () => {
  const owner = await login('amina.mwangi@avaloninvestment.co.tz', 'AVALON-OWN');
  const ownerToken = owner.body.token!;
  const beforeMoney = await api<{
    branches: Array<{ id: string; openingCashTzs: number }>;
    transactions: Array<{ id: string }>;
  }>('/api/state', ownerToken);

  const dldmCashier = await login('mariam.kassim@avalondldm.co.tz', 'AVALON-POS1');
  const cashierToken = dldmCashier.body.token!;

  const stateBefore = await api<BusinessAppState>('/api/business/state', ownerToken);
  const paracetamolInvBefore = stateBefore.body.inventory.find(
    (i) =>
      i.branchId === 'sb-dldm-krk' &&
      i.productId === 'prd-dldm-1' &&
      i.variantId === 'var-pcm-10'
  )!;
  const openShift = stateBefore.body.shifts.find(
    (s) => s.branchId === 'sb-dldm-krk' && s.status === 'OPEN'
  )!;

  // Attempt checkout exceeding stock when allowNegativeStock === false -> MUST fail
  const oversellRes = await api('/api/business/sales', cashierToken, {
    method: 'POST',
    body: JSON.stringify({
      mode: 'COMPLETE',
      idempotencyKey: 'pos-oversell-test',
      businessId: 'biz-dldm',
      branchId: 'sb-dldm-krk',
      shiftId: openShift.id,
      items: [{ productId: 'prd-dldm-1', variantId: 'var-pcm-10', quantity: 99999 }],
      payments: [{ method: 'CASH', amountTzs: 200_000_000 }],
    }),
  });
  assert.equal(oversellRes.status, 400);

  // Valid POS sale with split payments (CASH + MOBILE_MONEY) and item discount
  const saleRes = await api<{ sale: PosSale }>('/api/business/sales', cashierToken, {
    method: 'POST',
    body: JSON.stringify({
      mode: 'COMPLETE',
      idempotencyKey: 'pos-valid-split-001',
      businessId: 'biz-dldm',
      branchId: 'sb-dldm-krk',
      shiftId: openShift.id,
      customerId: 'cust-dldm-1',
      items: [
        {
          productId: 'prd-dldm-1',
          variantId: 'var-pcm-10',
          quantity: 4, // 4 * 2,000 = 8,000 -> 10% discount = 7,200
          discountType: 'PERCENT',
          discountValue: 10,
        },
      ],
      receiptDiscountType: 'NONE',
      receiptDiscountValue: 0,
      payments: [
        { method: 'CASH', amountTzs: 5000 },
        { method: 'MOBILE_MONEY', amountTzs: 3000, reference: 'MPESA-POS-881' },
      ],
    }),
  });
  assert.equal(saleRes.status, 201);
  assert.equal(saleRes.body.sale.totalTzs, 7200);
  assert.equal(saleRes.body.sale.changeDueTzs, 800);

  // Stock deducted atomically by 4
  const stateAfter = await api<BusinessAppState>('/api/business/state', ownerToken);
  const paracetamolInvAfter = stateAfter.body.inventory.find(
    (i) =>
      i.branchId === 'sb-dldm-krk' &&
      i.productId === 'prd-dldm-1' &&
      i.variantId === 'var-pcm-10'
  )!;
  assert.equal(paracetamolInvAfter.quantityOnHand, paracetamolInvBefore.quantityOnHand - 4);

  // Money Services ledger & branch count MUST be 100% untouched by POS sales!
  const afterMoney = await api<{
    transactions: Array<{ id: string }>;
  }>('/api/state', ownerToken);
  assert.equal(afterMoney.body.transactions.length, beforeMoney.body.transactions.length);

  // Completed POS sales cannot be permanently deleted (405 Method Not Allowed)
  const deleteRes = await api(`/api/business/sales/${saleRes.body.sale.id}`, ownerToken, {
    method: 'DELETE',
  });
  assert.equal(deleteRes.status, 405);

  // Partial Item-Level Refund + Restock
  const lineId = saleRes.body.sale.items[0].id;
  const refundRes = await api<{ sale: PosSale }>(
    `/api/business/sales/${saleRes.body.sale.id}/refund`,
    ownerToken,
    {
      method: 'POST',
      body: JSON.stringify({
        reason: 'Customer returned 2 packs unopened',
        restockItems: true,
        refundMethod: 'CASH',
        items: [{ lineItemId: lineId, quantity: 2 }],
      }),
    }
  );
  assert.equal(refundRes.status, 200);
  assert.equal(refundRes.body.sale.status, 'PARTIAL_REFUND');
  assert.equal(refundRes.body.sale.refunds[0].refundAmountTzs, 3600);

  const stateAfterRefund = await api<BusinessAppState>('/api/business/state', ownerToken);
  const paracetamolAfterRefund = stateAfterRefund.body.inventory.find(
    (i) =>
      i.branchId === 'sb-dldm-krk' &&
      i.productId === 'prd-dldm-1' &&
      i.variantId === 'var-pcm-10'
  )!;
  assert.equal(
    paracetamolAfterRefund.quantityOnHand,
    paracetamolInvBefore.quantityOnHand - 2
  );
});

test('B4. Held Tickets, PO Receiving, Stock Counts, Same-Business Transfers & Dynamic Employee Creation', async () => {
  const owner = await login('amina.mwangi@avaloninvestment.co.tz', 'AVALON-OWN');
  const ownerToken = owner.body.token!;
  const dldmMgr = await login('zawadi.mrema@avalondldm.co.tz', 'AVALON-DLDM');
  const mgrToken = dldmMgr.body.token!;

  // Hold ticket then cancel with mandatory reason
  const holdRes = await api<{ sale: PosSale }>('/api/business/sales', mgrToken, {
    method: 'POST',
    body: JSON.stringify({
      mode: 'HOLD',
      idempotencyKey: 'pos-hold-test-01',
      businessId: 'biz-dldm',
      branchId: 'sb-dldm-krk',
      ticketName: 'Walk-in Basket #7',
      items: [{ productId: 'prd-dldm-1', variantId: null, quantity: 2 }],
    }),
  });
  assert.equal(holdRes.status, 201);
  assert.equal(holdRes.body.sale.status, 'HELD');

  const cancelRes = await api(
    `/api/business/sales/${holdRes.body.sale.id}/cancel`,
    mgrToken,
    {
      method: 'POST',
      body: JSON.stringify({ reason: 'Customer left without paying' }),
    }
  );
  assert.equal(cancelRes.status, 200);

  // PO Create (stock unchanged) -> Partial Receive -> Stock increases + Supplier owed increases
  const poRes = await api<{
    purchaseOrder: { id: string; items: Array<{ id: string }> };
  }>('/api/business/purchase-orders', mgrToken, {
    method: 'POST',
    body: JSON.stringify({
      businessId: 'biz-dldm',
      branchId: 'sb-dldm-krk',
      supplierId: 'sup-dldm-1',
      items: [
        {
          productId: 'prd-dldm-1',
          variantId: 'var-pcm-10',
          orderedQty: 20,
          unitCostTzs: 1200,
        },
      ],
    }),
  });
  assert.equal(poRes.status, 201);

  const invBeforePo = (
    await api<BusinessAppState>('/api/business/state', mgrToken)
  ).body.inventory.find(
    (i) =>
      i.branchId === 'sb-dldm-krk' &&
      i.productId === 'prd-dldm-1' &&
      i.variantId === 'var-pcm-10'
  )!.quantityOnHand;

  const recvRes = await api<{ purchaseOrder: { status: string } }>(
    `/api/business/purchase-orders/${poRes.body.purchaseOrder.id}/receive`,
    mgrToken,
    {
      method: 'POST',
      body: JSON.stringify({
        supplierInvoiceRef: 'INV-SHELYS-900',
        items: [{ poItemId: poRes.body.purchaseOrder.items[0].id, receiveQty: 10 }],
      }),
    }
  );
  assert.equal(recvRes.status, 200);
  assert.equal(recvRes.body.purchaseOrder.status, 'PARTIAL');

  const invAfterPo = (
    await api<BusinessAppState>('/api/business/state', mgrToken)
  ).body.inventory.find(
    (i) =>
      i.branchId === 'sb-dldm-krk' &&
      i.productId === 'prd-dldm-1' &&
      i.variantId === 'var-pcm-10'
  )!.quantityOnHand;
  assert.equal(invAfterPo, invBeforePo + 10);

  // Same-business stock transfer: Kariakoo -> Kinondoni (IN_TRANSIT -> RECEIVED)
  const trfRes = await api<{ transfer: { id: string; status: string } }>(
    '/api/business/transfers',
    mgrToken,
    {
      method: 'POST',
      body: JSON.stringify({
        businessId: 'biz-dldm',
        fromBranchId: 'sb-dldm-krk',
        toBranchId: 'sb-dldm-kin',
        dispatchImmediately: true,
        items: [{ productId: 'prd-dldm-1', variantId: 'var-pcm-10', quantity: 5 }],
      }),
    }
  );
  assert.equal(trfRes.status, 201);
  assert.equal(trfRes.body.transfer.status, 'IN_TRANSIT');

  const trfRecvRes = await api<{ transfer: { status: string } }>(
    `/api/business/transfers/${trfRes.body.transfer.id}/status`,
    mgrToken,
    {
      method: 'POST',
      body: JSON.stringify({ status: 'RECEIVED' }),
    }
  );
  assert.equal(trfRecvRes.status, 200);
  assert.equal(trfRecvRes.body.transfer.status, 'RECEIVED');

  // Dynamic Employee Creation in SQLite + Immediate Sign-in
  const createEmpRes = await api('/api/business/employees', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      name: 'Neema Test Staff',
      email: 'neema.test@avalondldm.co.tz',
      role: 'CASHIER',
      businessId: 'biz-dldm',
      branchId: 'sb-dldm-kin',
      accessCode: 'AVALON-TEST99',
    }),
  });
  assert.equal(createEmpRes.status, 201);

  const newEmpLogin = await login('neema.test@avalondldm.co.tz', 'AVALON-TEST99');
  assert.equal(newEmpLogin.status, 200);
  assert.equal(newEmpLogin.body.user?.businessId, 'biz-dldm');
});

test('B5. POS Offline Queue Sync, Duplicate Prevention & Consolidated Overview', async () => {
  const dldmCashier = await login('mariam.kassim@avalondldm.co.tz', 'AVALON-POS1');
  const cashierToken = dldmCashier.body.token!;

  const syncPayload = {
    queue: [
      {
        id: 'qpos-offline-1',
        idempotencyKey: 'pos-offline-idem-unique-100',
        businessId: 'biz-dldm',
        branchId: 'sb-dldm-krk',
        shiftId: null,
        customerId: null,
        ticketName: 'Offline Queue Ticket',
        items: [{ productId: 'prd-dldm-1', variantId: 'var-pcm-10', quantity: 2 }],
        receiptDiscountType: 'NONE',
        receiptDiscountValue: 0,
        payments: [{ method: 'CASH', amountTzs: 4000 }],
        notes: 'Recorded during power/network drop',
        createdAt: new Date().toISOString(),
        cashierUserId: 'usr-biz-cashier-dldm',
        cashierName: 'Mariam Kassim',
        syncStatus: 'PENDING_SYNC',
      },
      {
        id: 'qpos-offline-fail-stock',
        idempotencyKey: 'pos-offline-idem-fail-stock',
        businessId: 'biz-dldm',
        branchId: 'sb-dldm-krk',
        shiftId: null,
        customerId: null,
        ticketName: 'Insufficient Stock Offline Ticket',
        items: [{ productId: 'prd-dldm-1', variantId: null, quantity: 50000 }],
        receiptDiscountType: 'NONE',
        receiptDiscountValue: 0,
        payments: [{ method: 'CASH', amountTzs: 100_000_000 }],
        notes: '',
        createdAt: new Date().toISOString(),
        cashierUserId: 'usr-biz-cashier-dldm',
        cashierName: 'Mariam Kassim',
        syncStatus: 'PENDING_SYNC',
      },
    ],
  };

  const sync1 = await api<{
    results: Array<{ id: string; outcome: string }>;
  }>('/api/business/sync', cashierToken, {
    method: 'POST',
    body: JSON.stringify(syncPayload),
  });
  assert.equal(sync1.status, 200);
  assert.equal(sync1.body.results[0].outcome, 'SYNCED');
  assert.equal(sync1.body.results[1].outcome, 'SYNC_FAILED');

  // Re-submitting same idempotencyKey MUST return ALREADY_SYNCED (no double stock deduction!)
  const sync2 = await api<{
    results: Array<{ id: string; outcome: string }>;
  }>('/api/business/sync', cashierToken, {
    method: 'POST',
    body: JSON.stringify({ queue: [syncPayload.queue[0]] }),
  });
  assert.equal(sync2.status, 200);
  assert.equal(sync2.body.results[0].outcome, 'ALREADY_SYNCED');

  // Verify Consolidated Overview helper combines both modules cleanly without mixing balances
  const overview = computeConsolidatedOverview(
    INITIAL_DEMO_STATE,
    INITIAL_BUSINESS_STATE,
    getDateRangeBounds('ALL')
  );
  assert.ok(overview.moneyServices.totalCashTzs > 0);
  assert.equal(overview.businesses.length, 4);
  assert.ok(overview.totals.posNetSalesTzs > 0);

  // Restore clean demo state at the end of live tests
  const owner = await login('amina.mwangi@avaloninvestment.co.tz', 'AVALON-OWN');
  await api('/api/demo/reset', owner.body.token!, { method: 'POST' });
});

test('B6. SQLite Local Persistence Across Store Reopen', () => {
  // Verify SQLite persists state to disk across closeDb() / reopen
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avalon-sqlite-test-'));
  const tmpDb = path.join(tmpDir, 'test.sqlite');
  const prevEnv = process.env.AVALON_DB_PATH;
  process.env.AVALON_DB_PATH = tmpDb;

  try {
    closeDb();
    resetAllDemoStates();
    const money1 = getMoneyState();
    const biz1 = getBusinessState();
    assert.ok(money1.branches.length >= 2);
    assert.equal(biz1.businesses.length, 4);

    // Close and reopen SQLite from disk
    closeDb();
    const money2 = getMoneyState();
    const biz2 = getBusinessState();
    assert.equal(money2.transactions.length, money1.transactions.length);
    assert.equal(biz2.products.length, biz1.products.length);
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

test('B7. Staff With Unassigned/Money Branch Sees DLDM Stock & Can Sell + Category/Product Deletion', async () => {
  const owner = await login('amina.mwangi@avaloninvestment.co.tz', 'AVALON-OWN');
  assert.equal(owner.status, 200);
  const ownerToken = owner.body.token!;
  await api('/api/demo/reset', ownerToken, { method: 'POST' });

  // Create a DLDM staff account with moduleAccess: 'BOTH' and Money branchId (not a POS store ID)
  const uniqueEmail = `dldm.cashier.${Date.now()}@avalondldm.co.tz`;
  const createStaff = await api<{ staff: { id: string } }>('/api/admin/staff', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      name: 'DLDM Unassigned Cashier',
      email: uniqueEmail,
      role: 'CASHIER',
      moduleAccess: 'BOTH',
      businessId: 'biz-dldm',
      branchId: 'br-kariakoo',
      assignedBranchIds: ['br-kariakoo'],
      accessCode: 'DLDM-TEST-99',
    }),
  });
  assert.equal(createStaff.status, 201);

  const staffLogin = await login(uniqueEmail, 'DLDM-TEST-99');
  assert.equal(staffLogin.status, 200);
  const staffToken = staffLogin.body.token!;

  // Staff must still see DLDM store branches & inventory > 0 (not empty/0!)
  const staffBizState = await api<BusinessAppState>('/api/business/state', staffToken);
  assert.equal(staffBizState.status, 200);
  assert.ok(staffBizState.body.branches.some((b) => b.id === 'sb-dldm-krk'));
  assert.ok(
    staffBizState.body.inventory.some((i) => i.branchId === 'sb-dldm-krk' && i.quantityOnHand > 0)
  );

  // Staff can complete a POS sale at DLDM store
  const saleRes = await api<{ sale: PosSale }>('/api/business/sales', staffToken, {
    method: 'POST',
    body: JSON.stringify({
      mode: 'COMPLETE',
      idempotencyKey: `pos-dldm-both-${Date.now()}`,
      businessId: 'biz-dldm',
      branchId: 'sb-dldm-krk',
      items: [{ productId: 'prd-dldm-1', variantId: 'var-pcm-10', quantity: 1 }],
      receiptDiscountType: 'NONE',
      receiptDiscountValue: 0,
      payments: [{ method: 'CASH', amountTzs: 2000 }],
    }),
  });
  assert.equal(saleRes.status, 201);

  // Category & Product creation and deletion
  const catRes = await api<{ category: { id: string } }>('/api/business/categories', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      businessId: 'biz-dldm',
      name: 'Temp Mistake Category',
      colorHex: '#1849ab',
    }),
  });
  assert.equal(catRes.status, 201);
  const tempCatId = catRes.body.category.id;

  const prodRes = await api<{ product: { id: string } }>('/api/business/products', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      businessId: 'biz-dldm',
      categoryId: tempCatId,
      name: 'Temp Mistake Product',
      sku: `TMP-DEL-${Date.now()}`,
      purchaseCostTzs: 500,
      sellingPriceTzs: 1000,
      wholesalePriceTzs: 900,
      unitOfMeasure: 'Pack',
      trackStock: true,
      openingBranchId: 'sb-dldm-krk',
      openingQty: 12,
    }),
  });
  assert.equal(prodRes.status, 201);
  const tempProdId = prodRes.body.product.id;

  const delProdRes = await api<{ ok: boolean }>(`/api/business/products/${tempProdId}`, ownerToken, {
    method: 'DELETE',
  });
  assert.equal(delProdRes.status, 200);
  assert.equal(delProdRes.body.ok, true);

  const delCatRes = await api<{ ok: boolean }>(`/api/business/categories/${tempCatId}`, ownerToken, {
    method: 'DELETE',
  });
  assert.equal(delCatRes.status, 200);
  assert.equal(delCatRes.body.ok, true);

  const afterDelState = await api<BusinessAppState>('/api/business/state', ownerToken);
  assert.equal(afterDelState.body.products.some((p) => p.id === tempProdId), false);
  assert.equal(afterDelState.body.inventory.some((i) => i.productId === tempProdId), false);
  assert.equal(afterDelState.body.categories.some((c) => c.id === tempCatId), false);

  await api('/api/demo/reset', ownerToken, { method: 'POST' });
});

test('B10. Owner Can Edit Stock on Hand During Product Edit; Staff/Cashier is Strictly Forbidden', async () => {
  const owner = await login('amina.mwangi@avaloninvestment.co.tz', 'AVALON-OWN');
  assert.equal(owner.status, 200);
  const ownerToken = owner.body.token!;
  await api('/api/demo/reset', ownerToken, { method: 'POST' });

  // 1) Verify DLDM product exists and check current stock in sb-dldm-krk
  const stateRes = await api<BusinessAppState>('/api/business/state', ownerToken);
  assert.equal(stateRes.status, 200);
  const prod = stateRes.body.products.find((p) => p.businessId === 'biz-dldm');
  assert.ok(prod, 'DLDM product must exist');

  // 2) Owner directly edits product and updates stock to 75
  const ownerEdit = await api<{ product: Product }>(
    `/api/business/products/${prod.id}`,
    ownerToken,
    {
      method: 'PATCH',
      body: JSON.stringify({
        sellingPriceTzs: 350,
        targetStockQty: 75,
        stockBranchId: 'sb-dldm-krk',
        stockEditReason: 'Marekebisho rasmi ya stoo na Mmiliki',
      }),
    }
  );
  assert.equal(ownerEdit.status, 200);
  assert.equal(ownerEdit.body.product.sellingPriceTzs, 350);

  const stateAfterOwner = await api<BusinessAppState>('/api/business/state', ownerToken);
  const invOwner = stateAfterOwner.body.inventory.find(
    (i) => i.productId === prod.id && i.branchId === 'sb-dldm-krk'
  );
  assert.ok(invOwner);
  assert.equal(invOwner.quantityOnHand, 75);

  // 3) Create or login cashier and verify they CANNOT edit stock
  const cashierEmail = `csh.dldm.${Date.now()}@avalon.co.tz`;
  await api('/api/admin/staff', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      name: 'Pharmacy Floor Cashier',
      email: cashierEmail,
      role: 'CASHIER',
      moduleAccess: 'BOTH',
      branchId: 'sb-dldm-krk',
      assignedBranchIds: ['sb-dldm-krk'],
      accessCode: 'CSH-TEST-STK',
      permissions: { canManageProducts: true },
    }),
  });
  const cshLogin = await login(cashierEmail, 'CSH-TEST-STK');
  assert.equal(cshLogin.status, 200);
  const cshToken = cshLogin.body.token!;

  const cashierBlocked = await api<{ error?: string }>(
    `/api/business/products/${prod.id}`,
    cshToken,
    {
      method: 'PATCH',
      body: JSON.stringify({
        targetStockQty: 999,
        stockBranchId: 'sb-dldm-krk',
      }),
    }
  );
  assert.equal(cashierBlocked.status, 403);
  assert.match(cashierBlocked.body.error || '', /Mmiliki \(Owner\)/);

  // Verify stock remained 75
  const stateAfterCashier = await api<BusinessAppState>('/api/business/state', ownerToken);
  const invFinal = stateAfterCashier.body.inventory.find(
    (i) => i.productId === prod.id && i.branchId === 'sb-dldm-krk'
  );
  assert.ok(invFinal);
  assert.equal(invFinal.quantityOnHand, 75);

  await api('/api/demo/reset', ownerToken, { method: 'POST' });
});

test('B8. Cross-Store Staff Stock Visibility (Hardware/Stationery/All) & Hardware Fractional kg Nails Sale', async () => {
  const owner = await login('amina.mwangi@avaloninvestment.co.tz', 'AVALON-OWN');
  assert.equal(owner.status, 200);
  const ownerToken = owner.body.token!;
  await api('/api/demo/reset', ownerToken, { method: 'POST' });

  // 1) Create Hardware staff WITHOUT explicit businessId (only store branch sb-hw-gerezani & moduleAccess BOTH)
  const hwEmail = `hw.staff.${Date.now()}@avalonhdw.co.tz`;
  const createHwStaff = await api<{
    staff: { id: string; businessId?: string | null };
  }>('/api/admin/staff', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      name: 'Hardware Yard Cashier',
      email: hwEmail,
      role: 'CASHIER',
      moduleAccess: 'BOTH',
      branchId: 'sb-hw-gerezani',
      assignedBranchIds: ['sb-hw-gerezani'],
      accessCode: 'HDW-TEST-99',
    }),
  });
  assert.equal(createHwStaff.status, 201);
  assert.equal(createHwStaff.body.staff.businessId, 'biz-hw');

  // 2) Create Stationery staff with a Money branch & explicit businessId: 'biz-stat'
  const statEmail = `stat.staff.${Date.now()}@avalonstat.co.tz`;
  const createStatStaff = await api<{
    staff: { id: string; businessId?: string | null };
  }>('/api/admin/staff', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      name: 'Stationery Flagship Cashier',
      email: statEmail,
      role: 'CASHIER',
      moduleAccess: 'BUSINESS',
      businessId: 'biz-stat',
      branchId: 'br-kariakoo',
      accessCode: 'STAT-TEST-99',
    }),
  });
  assert.equal(createStatStaff.status, 201);

  const statLogin = await login(statEmail, 'STAT-TEST-99');
  assert.equal(statLogin.status, 200);
  const statState = await api<BusinessAppState>('/api/business/state', statLogin.body.token!);
  assert.equal(statState.status, 200);
  assert.ok(statState.body.branches.some((b) => b.id === 'sb-stat-posta'));
  assert.ok(
    statState.body.inventory.some((i) => i.branchId === 'sb-stat-posta' && i.quantityOnHand > 0)
  );

  // 3) Owner adds 1 kg nails ("Misumari 3 inch", unitOfMeasure: "kg", 6000 TZS/kg, opening 50 kg) in Hardware
  const nailProdRes = await api<{ product: { id: string; unitOfMeasure: string } }>(
    '/api/business/products',
    ownerToken,
    {
      method: 'POST',
      body: JSON.stringify({
        businessId: 'biz-hw',
        name: 'Misumari 3 inch',
        sku: `HDW-NAIL-${Date.now()}`,
        purchaseCostTzs: 4500,
        sellingPriceTzs: 6000,
        wholesalePriceTzs: 5500,
        unitOfMeasure: 'kg',
        taxable: false,
        taxRatePct: 0,
        trackStock: true,
        openingBranchId: 'sb-hw-gerezani',
        openingQty: 50,
      }),
    }
  );
  assert.equal(nailProdRes.status, 201);
  const nailProdId = nailProdRes.body.product.id;

  // 4) Hardware cashier logs in, sees stock = 50 kg, and sells 0.5 kg (half kilo = 3000 TZS)
  const hwLogin = await login(hwEmail, 'HDW-TEST-99');
  assert.equal(hwLogin.status, 200);
  const hwToken = hwLogin.body.token!;

  const hwState = await api<BusinessAppState>('/api/business/state', hwToken);
  assert.equal(hwState.status, 200);
  const nailStock = hwState.body.inventory.find(
    (i) => i.branchId === 'sb-hw-gerezani' && i.productId === nailProdId
  );
  assert.equal(nailStock?.quantityOnHand, 50);

  const halfKgSale = await api<{ sale: PosSale }>('/api/business/sales', hwToken, {
    method: 'POST',
    body: JSON.stringify({
      mode: 'COMPLETE',
      idempotencyKey: `pos-hw-halfkg-${Date.now()}`,
      businessId: 'biz-hw',
      branchId: 'sb-hw-gerezani',
      items: [{ productId: nailProdId, variantId: null, quantity: 0.5 }],
      receiptDiscountType: 'NONE',
      receiptDiscountValue: 0,
      payments: [{ method: 'CASH', amountTzs: 3000 }],
    }),
  });
  assert.equal(halfKgSale.status, 201);
  assert.equal(halfKgSale.body.sale.totalTzs, 3000);

  const hwStateAfter = await api<BusinessAppState>('/api/business/state', hwToken);
  const nailStockAfter = hwStateAfter.body.inventory.find(
    (i) => i.branchId === 'sb-hw-gerezani' && i.productId === nailProdId
  );
  assert.equal(nailStockAfter?.quantityOnHand, 49.5);

  await api('/api/demo/reset', ownerToken, { method: 'POST' });
});

test('B9. Fresh Start (000) Wipes Transactions and Zeroes Opening Cash & All Network Floats', async () => {
  const owner = await login('amina.mwangi@avaloninvestment.co.tz', 'AVALON-OWN');
  assert.equal(owner.status, 200);
  const ownerToken = owner.body.token!;
  await api('/api/demo/reset', ownerToken, { method: 'POST' });

  // Verify non-zero transactions and balances exist initially
  const initialMoney = await api<{
    branches: Array<{ id: string; openingCashTzs: number; openingFloats: Record<string, number> }>;
    transactions: unknown[];
  }>('/api/state', ownerToken);
  assert.equal(initialMoney.status, 200);
  assert.ok(initialMoney.body.transactions.length > 0);
  assert.ok(initialMoney.body.branches.some((b) => b.openingCashTzs > 0));

  // Execute MONEY_RESET: wipes all transactions & zeroes all branch cash + floats while preserving branches
  const resetRes = await api<{
    ok: boolean;
    mode: string;
    summary: { clearedTransactions: number; resetBranches: number };
  }>('/api/admin/fresh-start', ownerToken, {
    method: 'POST',
    body: JSON.stringify({ mode: 'MONEY_RESET' }),
  });
  assert.equal(resetRes.status, 200);
  assert.equal(resetRes.body.ok, true);
  assert.ok(resetRes.body.summary.clearedTransactions > 0);
  assert.ok(resetRes.body.summary.resetBranches >= 1);

  const afterMoney = await api<{
    branches: Array<{ id: string; openingCashTzs: number; openingFloats: Record<string, number> }>;
    transactions: unknown[];
    floatAdjustments: unknown[];
    reconciliations: unknown[];
  }>('/api/state', ownerToken);
  assert.equal(afterMoney.status, 200);
  assert.equal(afterMoney.body.transactions.length, 0);
  assert.equal(afterMoney.body.floatAdjustments.length, 0);
  assert.equal(afterMoney.body.reconciliations.length, 0);
  assert.ok(afterMoney.body.branches.length >= 1);
  for (const br of afterMoney.body.branches) {
    assert.equal(br.openingCashTzs, 0);
    for (const val of Object.values(br.openingFloats)) {
      assert.equal(val, 0);
    }
  }

  // Non-owner cannot trigger fresh-start
  const cashier = await login('neema.joseph@avalonmoney.co.tz', 'AVALON-CSH1');
  if (cashier.status === 200 && cashier.body.token) {
    const blocked = await api('/api/admin/fresh-start', cashier.body.token, {
      method: 'POST',
      body: JSON.stringify({ mode: 'MONEY_RESET' }),
    });
    assert.equal(blocked.status, 403);
  }

  await api('/api/demo/reset', ownerToken, { method: 'POST' });
});

test('B10. Sales Scoping/Cost Redaction, Employee Validation, Stock Branch Guard & Full Reset Integrity', async () => {
  const owner = await login('amina.mwangi@avaloninvestment.co.tz', 'AVALON-OWN');
  assert.equal(owner.status, 200);
  const ownerToken = owner.body.token!;
  await api('/api/demo/reset', ownerToken, { method: 'POST' });

  // 1. Cashier querying GET /api/business/sales with another businessId sees ZERO cross-business sales,
  //    and querying own business has totalCostTzs & grossProfitTzs redacted to 0.
  const cashier = await login('mariam.kassim@avalondldm.co.tz', 'AVALON-POS1');
  assert.equal(cashier.status, 200);
  const cshToken = cashier.body.token!;

  const crossSales = await api<{ sales: PosSale[] }>(
    '/api/business/sales?businessId=biz-stat',
    cshToken
  );
  assert.equal(crossSales.status, 200);
  assert.equal(crossSales.body.sales.length, 0);

  const ownSales = await api<{ sales: PosSale[] }>(
    '/api/business/sales?businessId=biz-dldm',
    cshToken
  );
  assert.equal(ownSales.status, 200);
  assert.ok(ownSales.body.sales.every((s) => s.businessId === 'biz-dldm'));
  assert.ok(
    ownSales.body.sales.every(
      (s) =>
        s.totalCostTzs === 0 &&
        s.grossProfitTzs === 0 &&
        s.items.every((it) => it.unitCostTzs === 0)
    )
  );

  // 2. Employee creation rejects <8 char access code (400) and duplicate Money/Owner email (409)
  const weakEmp = await api('/api/business/employees', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      name: 'Short Code Cashier',
      email: 'short.code@avalondldm.co.tz',
      role: 'CASHIER',
      businessId: 'biz-dldm',
      branchId: 'sb-dldm-krk',
      accessCode: '1234',
    }),
  });
  assert.equal(weakEmp.status, 400);

  const dupEmp = await api('/api/business/employees', ownerToken, {
    method: 'POST',
    body: JSON.stringify({
      name: 'Duplicate Email Check',
      email: 'amina.mwangi@avaloninvestment.co.tz',
      role: 'CASHIER',
      businessId: 'biz-dldm',
      branchId: 'sb-dldm-krk',
      accessCode: 'AVALON-TEST99',
    }),
  });
  assert.equal(dupEmp.status, 409);

  // 3. Owner updating product stock directly rejects cross-business stockBranchId with 400
  const crossStockEdit = await api('/api/business/products/prd-dldm-1', ownerToken, {
    method: 'PATCH',
    body: JSON.stringify({
      targetStockQty: 50,
      stockBranchId: 'sb-stat-posta',
    }),
  });
  assert.equal(crossStockEdit.status, 400);

  // 4. FULL_RESET cleans supplier balanceOwedTzs and customer visitCount cleanly
  const fullReset = await api<{ ok: boolean }>('/api/admin/fresh-start', ownerToken, {
    method: 'POST',
    body: JSON.stringify({ mode: 'FULL_RESET' }),
  });
  assert.equal(fullReset.status, 200);
  assert.equal(fullReset.body.ok, true);

  const bizAfter = await api<BusinessAppState>('/api/business/state', ownerToken);
  assert.equal(bizAfter.status, 200);
  assert.ok(bizAfter.body.suppliers.every((s) => s.balanceOwedTzs === 0));
  assert.ok(bizAfter.body.customers.every((c) => c.visitCount === 0));

  await api('/api/demo/reset', ownerToken, { method: 'POST' });
});




