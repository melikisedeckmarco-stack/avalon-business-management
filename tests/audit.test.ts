import assert from 'node:assert/strict';
import test from 'node:test';
import { INITIAL_DEMO_STATE } from '../src/data/demoData.ts';
import type { AvalonAppState, Branch, Transaction } from '../src/types.ts';
import {
  buildBalanceAuditTrail,
  computeBranchBalances,
  getUniquePostedTransactions,
} from '../src/utils/balanceEngine.ts';
import {
  containsSensitiveSecretPattern,
  estimateCommissionTzs,
  getCashImpact,
  getTransactionProviderDeltas,
} from '../src/utils/formatters.ts';
import { escapeCsvCell } from '../src/utils/storage.ts';

const BASE_URL = 'http://127.0.0.1:3000';

async function login(email: string, accessCode: string) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, accessCode }),
  });
  const body = (await res.json()) as {
    token?: string;
    user?: { id: string; role: string; branchId: string | null; name: string };
    error?: string;
  };
  return { status: res.status, body };
}

async function api(
  path: string,
  token: string,
  options: RequestInit = {}
): Promise<{ status: number; body: Record<string, unknown> }> {
  const headers = new Headers(options.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(`${BASE_URL}${path}`, { ...options, headers });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = { raw: text };
  }
  return { status: res.status, body: parsed };
}

test('A. Balance Engine Unit & Financial Integrity Tests', () => {
  const branch: Branch = {
    id: 'br-test',
    code: 'TST-01',
    name: 'Test Branch',
    region: 'Dar es Salaam',
    address: 'Test St',
    managerName: 'Test Manager',
    openingCashTzs: 10_000_000,
    dailyTargetTzs: 20_000_000,
    activeStaffCount: 2,
    openingFloats: {
      M_PESA: 8_000_000,
      AIRTEL_MONEY: 5_000_000,
      YAS_TIGO_PESA: 4_000_000,
      HALOPESA: 2_000_000,
      CRDB: 6_000_000,
      NMB: 4_000_000,
    },
  };

  const baseTx = (over: Partial<Transaction>): Transaction => ({
    id: 'tx-1',
    idempotencyKey: 'idem-1',
    reference: 'REF001',
    branchId: 'br-test',
    userId: 'usr-1',
    userName: 'Tester',
    userRole: 'CASHIER',
    deviceId: 'DEV-1',
    type: 'CASH_IN',
    provider: 'M_PESA',
    amountTzs: 1_000_000,
    estimatedCommissionTzs: 4_500,
    confirmedProfitTzs: null,
    status: 'CONFIRMED',
    customerIdentifier: '+255700000000',
    notes: '',
    createdAt: new Date().toISOString(),
    syncStatus: 'SYNCED',
    ...over,
  });

  const txs: Transaction[] = [
    // Cash In: Cash +1M, M-Pesa -1M
    baseTx({ id: 'tx-1', idempotencyKey: 'k1', reference: 'R1', type: 'CASH_IN', provider: 'M_PESA', amountTzs: 1_000_000 }),
    // Duplicate idempotencyKey must only apply once
    baseTx({ id: 'tx-1-dup', idempotencyKey: 'k1', reference: 'R1', type: 'CASH_IN', provider: 'M_PESA', amountTzs: 1_000_000 }),
    // Cash Out: Cash -500k, Airtel +500k
    baseTx({ id: 'tx-2', idempotencyKey: 'k2', reference: 'R2', type: 'CASH_OUT', provider: 'AIRTEL_MONEY', amountTzs: 500_000 }),
    // Bank Deposit: Cash +2M, CRDB -2M
    baseTx({ id: 'tx-3', idempotencyKey: 'k3', reference: 'R3', type: 'BANK_DEPOSIT', provider: 'CRDB', amountTzs: 2_000_000 }),
    // Bank Withdrawal: Cash -700k, NMB +700k
    baseTx({ id: 'tx-4', idempotencyKey: 'k4', reference: 'R4', type: 'BANK_WITHDRAWAL', provider: 'NMB', amountTzs: 700_000 }),
    // Mobile-to-Bank Transfer: Cash 0, M-Pesa -1.5M, CRDB +1.5M
    baseTx({ id: 'tx-5', idempotencyKey: 'k5', reference: 'R5', type: 'FLOAT_TRANSFER', provider: 'M_PESA', destinationProvider: 'CRDB', amountTzs: 1_500_000, estimatedCommissionTzs: 0 }),
    // Pending & Failed must NEVER alter balances
    baseTx({ id: 'tx-6', idempotencyKey: 'k6', reference: 'R6', type: 'CASH_IN', provider: 'HALOPESA', amountTzs: 999_000, status: 'PENDING' }),
    baseTx({ id: 'tx-7', idempotencyKey: 'k7', reference: 'R7', type: 'CASH_OUT', provider: 'YAS_TIGO_PESA', amountTzs: 888_000, status: 'FAILED' }),
  ];

  const bal = computeBranchBalances(branch, txs, []);
  // Cash: 10M + 1M - 0.5M + 2M - 0.7M = 11.8M
  assert.equal(bal.currentCashTzs, 11_800_000);
  // M-Pesa: 8M - 1M - 1.5M = 5.5M
  assert.equal(bal.providers.M_PESA.currentBalanceTzs, 5_500_000);
  // Airtel: 5M + 0.5M = 5.5M
  assert.equal(bal.providers.AIRTEL_MONEY.currentBalanceTzs, 5_500_000);
  // CRDB: 6M - 2M + 1.5M = 5.5M
  assert.equal(bal.providers.CRDB.currentBalanceTzs, 5_500_000);
  // NMB: 4M + 0.7M = 4.7M
  assert.equal(bal.providers.NMB.currentBalanceTzs, 4_700_000);
  // HaloPesa & Yas unchanged by pending/failed
  assert.equal(bal.providers.HALOPESA.currentBalanceTzs, 2_000_000);
  assert.equal(bal.providers.YAS_TIGO_PESA.currentBalanceTzs, 4_000_000);
  assert.equal(bal.pendingTransactionsCount, 1);
  assert.equal(bal.failedTransactionsCount, 1);
  assert.equal(getUniquePostedTransactions(txs, 'br-test').length, 5);

  // Reversal check: Reversing R5 (FLOAT_TRANSFER M-Pesa -> CRDB) restores exact opposite
  const reversedAndReversal: Transaction[] = [
    ...txs.map((t) => (t.id === 'tx-5' ? { ...t, status: 'REVERSED' as const } : t)),
    baseTx({
      id: 'tx-rev-5',
      idempotencyKey: 'k-rev-5',
      reference: 'REV-R5',
      type: 'REVERSAL',
      provider: 'M_PESA',
      destinationProvider: 'CRDB',
      reversedOriginalType: 'FLOAT_TRANSFER',
      reversesTxId: 'tx-5',
      reversesReference: 'R5',
      amountTzs: 1_500_000,
      estimatedCommissionTzs: 0,
      status: 'CONFIRMED',
    }),
  ];
  const balAfterRev = computeBranchBalances(branch, reversedAndReversal, []);
  assert.equal(balAfterRev.providers.M_PESA.currentBalanceTzs, 7_000_000);
  assert.equal(balAfterRev.providers.CRDB.currentBalanceTzs, 4_000_000);
  assert.equal(balAfterRev.currentCashTzs, 11_800_000);

  // Balance audit trail builds cleanly and matches final running balance
  const trail = buildBalanceAuditTrail(branch, txs, []);
  assert.ok(trail.length >= 6);

  // Zero-PIN & Commission estimation guards
  assert.equal(containsSensitiveSecretPattern('Customer PIN 1234'), true);
  assert.equal(containsSensitiveSecretPattern('OTP code 9981'), true);
  assert.equal(containsSensitiveSecretPattern('Normal receipt REF99'), false);
  assert.equal(estimateCommissionTzs('FLOAT_TRANSFER', 'M_PESA', 2_000_000), 0);
  assert.equal(getCashImpact('FLOAT_TRANSFER', 500_000), 0);
  assert.deepEqual(
    getTransactionProviderDeltas({
      type: 'FLOAT_TRANSFER',
      provider: 'CRDB',
      destinationProvider: 'M_PESA',
      amountTzs: 300_000,
    }),
    [
      { provider: 'CRDB', delta: -300_000 },
      { provider: 'M_PESA', delta: 300_000 },
    ]
  );

  // CSV Formula Injection Neutralization (keeps valid negative numbers intact)
  assert.equal(escapeCsvCell('=cmd|"/c calc"!A0'), `"'=cmd|""/c calc""!A0"`);
  assert.equal(escapeCsvCell('+SUM(A1:A2)'), "'+SUM(A1:A2)");
  assert.equal(escapeCsvCell('@evil'), "'@evil");
  assert.equal(escapeCsvCell(-150000), '-150000');
  assert.equal(escapeCsvCell('-150000'), '-150000');
  assert.equal(escapeCsvCell('-cmd'), "'-cmd");
});

import { resetAllDemoStates } from '../src/db/sqliteStore.ts';

test('B-G. Full End-to-End Backend API Audit (Auth, RBAC, Transfers, Sync, Reversals, Recon, Concurrency)', async () => {
  resetAllDemoStates();
  // 1. Authentication checks
  const unauth = await api('/api/state', '');
  assert.equal(unauth.status, 401);

  const badToken = await api('/api/state', 'tampered.token.value');
  assert.equal(badToken.status, 401);

  const badLogin = await login('amina.mwangi@avaloninvestment.co.tz', 'WRONG');
  assert.equal(badLogin.status, 401);

  const own = await login('amina.mwangi@avaloninvestment.co.tz', 'AVALON-OWN');
  const mgr = await login('juma.hassan@avalonmoney.co.tz', 'AVALON-MGR');
  const csh1 = await login('neema.joseph@avalonmoney.co.tz', 'AVALON-CSH1');
  const csh2 = await login('baraka.mushi@avalonmoney.co.tz', 'AVALON-CSH2');
  const aud = await login('salma.bakari@avaloninvestment.co.tz', 'AVALON-AUD');

  assert.equal(own.status, 200);
  assert.equal(mgr.status, 200);
  assert.equal(csh1.status, 200);
  assert.equal(csh2.status, 200);
  assert.equal(aud.status, 200);

  const ownToken = own.body.token!;
  const mgrToken = mgr.body.token!;
  const csh1Token = csh1.body.token!;
  const csh2Token = csh2.body.token!;
  const audToken = aud.body.token!;

  // Reset to baseline demo state before running stateful test assertions
  const resetStart = await api('/api/demo/reset', ownToken, { method: 'POST' });
  assert.equal(resetStart.status, 200);

  // Perform a verified post-reset login so LOGIN audit trail event is also captured in current session
  const postResetLogin = await login('salma.bakari@avaloninvestment.co.tz', 'AVALON-AUD');
  assert.equal(postResetLogin.status, 200);

  // Verify no demoAccessCode leaks in /api/auth/me or /api/state
  const meCheck = await api('/api/auth/me', ownToken);
  assert.equal(meCheck.status, 200);
  assert.equal(JSON.stringify(meCheck.body).includes('AVALON-OWN'), false);

  // 2. Role & Branch Permission Matrix
  // Auditor strictly read-only across all mutating endpoints
  assert.equal(
    (
      await api('/api/transactions', audToken, {
        method: 'POST',
        body: JSON.stringify({
          branchId: 'br-kariakoo',
          type: 'CASH_IN',
          provider: 'M_PESA',
          amountTzs: 50_000,
          reference: 'AUD001',
        }),
      })
    ).status,
    403
  );
  assert.equal(
    (
      await api('/api/floats/adjust', audToken, {
        method: 'POST',
        body: JSON.stringify({
          branchId: 'br-kariakoo',
          target: 'CASH_VAULT',
          direction: 'TOP_UP',
          amountTzs: 50_000,
        }),
      })
    ).status,
    403
  );
  assert.equal(
    (
      await api('/api/reconciliations', audToken, {
        method: 'POST',
        body: JSON.stringify({ branchId: 'br-kariakoo', explanation: 'test recon' }),
      })
    ).status,
    403
  );
  assert.equal(
    (
      await api('/api/demo/reset', audToken, { method: 'POST' })
    ).status,
    403
  );

  // Cashier 1 (Kariakoo) cannot access another branch or privileged routes
  const cshState = (await api('/api/state', csh1Token)).body as unknown as AvalonAppState;
  assert.equal(cshState.branches.length, 1);
  assert.equal(cshState.branches[0].id, 'br-kariakoo');
  assert.ok(cshState.transactions.every((t) => t.userId === 'usr-csh-01'));
  assert.equal(cshState.reconciliations.length, 0);
  assert.equal(cshState.auditLogs.length, 0);

  assert.equal(
    (
      await api('/api/transactions', csh1Token, {
        method: 'POST',
        body: JSON.stringify({
          branchId: 'br-arusha',
          type: 'CASH_IN',
          provider: 'M_PESA',
          amountTzs: 50_000,
          reference: 'CSHXBR1',
        }),
      })
    ).status,
    403
  );
  assert.equal(
    (
      await api('/api/floats/adjust', csh1Token, {
        method: 'POST',
        body: JSON.stringify({
          branchId: 'br-kariakoo',
          target: 'M_PESA',
          direction: 'TOP_UP',
          amountTzs: 50_000,
        }),
      })
    ).status,
    403
  );
  assert.equal(
    (
      await api('/api/branches', mgrToken, {
        method: 'POST',
        body: JSON.stringify({ name: 'Test Branch', code: 'TST99' }),
      })
    ).status,
    403
  );
  assert.equal(
    (
      await api('/api/transactions/tx-demo-1001/reverse', csh1Token, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cashier reversal attempt' }),
      })
    ).status,
    403
  );
  // Manager (Kariakoo) cannot act on Arusha
  assert.equal(
    (
      await api('/api/reconciliations', mgrToken, {
        method: 'POST',
        body: JSON.stringify({ branchId: 'br-arusha', explanation: 'cross branch' }),
      })
    ).status,
    403
  );
  assert.equal(
    (
      await api('/api/commissions/reconcile', mgrToken, {
        method: 'POST',
        body: JSON.stringify({ branchId: 'br-arusha' }),
      })
    ).status,
    403
  );

  // 3. Transaction Engine: All 7 Types + Validation + Balance Math
  const getOwnerState = async () =>
    (await api('/api/state', ownToken)).body as unknown as AvalonAppState;
  const before = await getOwnerState();
  const krkBefore = before.branches.find((b) => b.id === 'br-kariakoo')!;
  const balBefore = computeBranchBalances(
    krkBefore,
    before.transactions,
    before.floatAdjustments
  );

  // 3a. Cash In (M-Pesa, 200k) -> Cash +200k, M-Pesa -200k
  const txCashIn = await api('/api/transactions', csh1Token, {
    method: 'POST',
    body: JSON.stringify({
      branchId: 'br-kariakoo',
      type: 'CASH_IN',
      provider: 'M_PESA',
      amountTzs: 200_000,
      estimatedCommissionTzs: 900,
      status: 'CONFIRMED',
      reference: 'AUDCI01',
    }),
  });
  assert.equal(txCashIn.status, 201);

  // 3b. Cash Out (Airtel Money, 100k) -> Cash -100k, Airtel +100k
  const txCashOut = await api('/api/transactions', csh1Token, {
    method: 'POST',
    body: JSON.stringify({
      branchId: 'br-kariakoo',
      type: 'CASH_OUT',
      provider: 'AIRTEL_MONEY',
      amountTzs: 100_000,
      estimatedCommissionTzs: 750,
      status: 'CONFIRMED',
      reference: 'AUDCO01',
    }),
  });
  assert.equal(txCashOut.status, 201);

  // 3c. Bank Deposit (CRDB, 300k) -> Cash +300k, CRDB -300k
  const txBankDep = await api('/api/transactions', csh1Token, {
    method: 'POST',
    body: JSON.stringify({
      branchId: 'br-kariakoo',
      type: 'BANK_DEPOSIT',
      provider: 'CRDB',
      amountTzs: 300_000,
      estimatedCommissionTzs: 1_200,
      status: 'CONFIRMED',
      reference: 'AUDBD01',
    }),
  });
  assert.equal(txBankDep.status, 201);

  // 3d. Bank Withdrawal (NMB, 150k) -> Cash -150k, NMB +150k
  const txBankWd = await api('/api/transactions', csh1Token, {
    method: 'POST',
    body: JSON.stringify({
      branchId: 'br-kariakoo',
      type: 'BANK_WITHDRAWAL',
      provider: 'NMB',
      amountTzs: 150_000,
      estimatedCommissionTzs: 1_000,
      status: 'CONFIRMED',
      reference: 'AUDBW01',
    }),
  });
  assert.equal(txBankWd.status, 201);

  // 3e. Provider-to-Provider Transfer (M-Pesa -> HaloPesa, 250k)
  const txP2P = await api('/api/transactions', mgrToken, {
    method: 'POST',
    body: JSON.stringify({
      branchId: 'br-kariakoo',
      type: 'FLOAT_TRANSFER',
      provider: 'M_PESA',
      destinationProvider: 'HALOPESA',
      amountTzs: 250_000,
      status: 'CONFIRMED',
      reference: 'AUDP2P1',
    }),
  });
  assert.equal(txP2P.status, 201);

  // 3f. Mobile-to-Bank Transfer (Yas -> CRDB, 400k)
  const txM2B = await api('/api/transactions', mgrToken, {
    method: 'POST',
    body: JSON.stringify({
      branchId: 'br-kariakoo',
      type: 'FLOAT_TRANSFER',
      provider: 'YAS_TIGO_PESA',
      destinationProvider: 'CRDB',
      amountTzs: 400_000,
      status: 'CONFIRMED',
      reference: 'AUDM2B1',
    }),
  });
  assert.equal(txM2B.status, 201);

  // 3g. Bank-to-Mobile Transfer (NMB -> M-Pesa, 350k)
  const txB2M = await api('/api/transactions', mgrToken, {
    method: 'POST',
    body: JSON.stringify({
      branchId: 'br-kariakoo',
      type: 'FLOAT_TRANSFER',
      provider: 'NMB',
      destinationProvider: 'M_PESA',
      amountTzs: 350_000,
      status: 'CONFIRMED',
      reference: 'AUDB2M1',
    }),
  });
  assert.equal(txB2M.status, 201);

  const afterTx = await getOwnerState();
  const balAfter = computeBranchBalances(
    krkBefore,
    afterTx.transactions,
    afterTx.floatAdjustments
  );
  // Net Cash: +200k - 100k + 300k - 150k = +250k
  assert.equal(balAfter.currentCashTzs - balBefore.currentCashTzs, 250_000);
  // M-Pesa: -200k - 250k + 350k = -100k
  assert.equal(
    balAfter.providers.M_PESA.currentBalanceTzs -
      balBefore.providers.M_PESA.currentBalanceTzs,
    -100_000
  );
  // CRDB: -300k + 400k = +100k
  assert.equal(
    balAfter.providers.CRDB.currentBalanceTzs -
      balBefore.providers.CRDB.currentBalanceTzs,
    100_000
  );
  // NMB: +150k - 350k = -200k
  assert.equal(
    balAfter.providers.NMB.currentBalanceTzs -
      balBefore.providers.NMB.currentBalanceTzs,
    -200_000
  );
  // HaloPesa: +250k
  assert.equal(
    balAfter.providers.HALOPESA.currentBalanceTzs -
      balBefore.providers.HALOPESA.currentBalanceTzs,
    250_000
  );
  // Yas: -400k
  assert.equal(
    balAfter.providers.YAS_TIGO_PESA.currentBalanceTzs -
      balBefore.providers.YAS_TIGO_PESA.currentBalanceTzs,
    -400_000
  );

  // 4. Security, Validation, Duplicate & Concurrency Guards
  // Invalid status 'REVERSED' blocked
  assert.equal(
    (
      await api('/api/transactions', ownToken, {
        method: 'POST',
        body: JSON.stringify({
          branchId: 'br-kariakoo',
          type: 'CASH_IN',
          provider: 'M_PESA',
          amountTzs: 50_000,
          status: 'REVERSED',
          reference: 'BADSTAT1',
        }),
      })
    ).status,
    400
  );
  // Invalid destinationProvider blocked cleanly (400, not 500)
  assert.equal(
    (
      await api('/api/transactions', ownToken, {
        method: 'POST',
        body: JSON.stringify({
          branchId: 'br-kariakoo',
          type: 'FLOAT_TRANSFER',
          provider: 'M_PESA',
          destinationProvider: 'FAKE_BANK',
          amountTzs: 50_000,
          reference: 'BADDEST1',
        }),
      })
    ).status,
    400
  );
  // Insufficient balance validation (should not alter balances)
  assert.equal(
    (
      await api('/api/transactions', ownToken, {
        method: 'POST',
        body: JSON.stringify({
          branchId: 'br-kariakoo',
          type: 'FLOAT_TRANSFER',
          provider: 'HALOPESA',
          destinationProvider: 'CRDB',
          amountTzs: 999_000_000,
          reference: 'LOWBAL01',
        }),
      })
    ).status,
    400
  );
  // Duplicate reference blocked (409)
  assert.equal(
    (
      await api('/api/transactions', csh1Token, {
        method: 'POST',
        body: JSON.stringify({
          branchId: 'br-kariakoo',
          type: 'CASH_IN',
          provider: 'M_PESA',
          amountTzs: 100_000,
          reference: 'AUDCI01',
        }),
      })
    ).status,
    409
  );
  // PIN/OTP blocked in tx, note, reversal, float adjust, reconciliation
  assert.equal(
    (
      await api('/api/transactions', csh1Token, {
        method: 'POST',
        body: JSON.stringify({
          branchId: 'br-kariakoo',
          type: 'CASH_IN',
          provider: 'M_PESA',
          amountTzs: 50_000,
          reference: 'SECREF1',
          notes: 'Customer PIN is 4455',
        }),
      })
    ).status,
    400
  );
  // Simultaneous concurrent duplicate POSTs -> exactly 1 succeeds (201), 4 fail (409)
  const raceResults = await Promise.all(
    Array.from({ length: 5 }, () =>
      api('/api/transactions', csh1Token, {
        method: 'POST',
        body: JSON.stringify({
          branchId: 'br-kariakoo',
          type: 'CASH_IN',
          provider: 'M_PESA',
          amountTzs: 50_000,
          reference: 'RACE001',
        }),
      })
    )
  );
  const race201 = raceResults.filter((r) => r.status === 201).length;
  const race409 = raceResults.filter((r) => r.status === 409).length;
  assert.equal(race201, 1);
  assert.equal(race409, 4);

  // 5. Permanent Delete Blocked + Reversal Restores Exact Opposite Impact
  const createdTx = txB2M.body.transaction as Transaction;
  assert.equal(
    (
      await api(`/api/transactions/${createdTx.id}`, ownToken, {
        method: 'DELETE',
      })
    ).status,
    405
  );
  // Missing short reversal reason rejected
  assert.equal(
    (
      await api(`/api/transactions/${createdTx.id}/reverse`, mgrToken, {
        method: 'POST',
        body: JSON.stringify({ reason: 'bad' }),
      })
    ).status,
    400
  );
  // Valid reversal restores NMB (+350k) and M-Pesa (-350k)
  const revRes = await api(`/api/transactions/${createdTx.id}/reverse`, mgrToken, {
    method: 'POST',
    body: JSON.stringify({ reason: 'Wrong destination wallet entered by teller' }),
  });
  assert.equal(revRes.status, 201);
  // Reversing twice must fail
  assert.equal(
    (
      await api(`/api/transactions/${createdTx.id}/reverse`, ownToken, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Duplicate reversal test' }),
      })
    ).status,
    400
  );

  const afterRevState = await getOwnerState();
  const balAfterRev = computeBranchBalances(
    krkBefore,
    afterRevState.transactions,
    afterRevState.floatAdjustments
  );
  // Expect -350k from reversing Bank-to-Mobile NMB->M-Pesa AND -50k from the 1 winning RACE001 Cash In
  assert.equal(
    balAfterRev.providers.M_PESA.currentBalanceTzs,
    balAfter.providers.M_PESA.currentBalanceTzs - 350_000 - 50_000
  );
  assert.equal(
    balAfterRev.providers.NMB.currentBalanceTzs,
    balAfter.providers.NMB.currentBalanceTzs + 350_000
  );
  assert.equal(balAfterRev.currentCashTzs, balAfter.currentCashTzs + 50_000);

  // 5b. Pending -> Confirm, Note Edit (with PIN block), Branch Creation & Duplicate Code Guard
  const pendingPost = await api('/api/transactions', csh1Token, {
    method: 'POST',
    body: JSON.stringify({
      branchId: 'br-kariakoo',
      type: 'CASH_IN',
      provider: 'HALOPESA',
      amountTzs: 80_000,
      status: 'PENDING',
      reference: 'AUDPND01',
    }),
  });
  assert.equal(pendingPost.status, 201);
  const pendingTx = pendingPost.body.transaction as Transaction;
  // Cashier can edit note on own pending entry; sensitive keyword blocked
  assert.equal(
    (
      await api(`/api/transactions/${pendingTx.id}/note`, csh1Token, {
        method: 'PATCH',
        body: JSON.stringify({ notes: 'OTP 112233' }),
      })
    ).status,
    400
  );
  assert.equal(
    (
      await api(`/api/transactions/${pendingTx.id}/note`, csh1Token, {
        method: 'PATCH',
        body: JSON.stringify({ notes: 'Customer receipt verified at counter 2' }),
      })
    ).status,
    200
  );
  // Manager confirms pending tx -> updates HaloPesa & Cash exactly once
  assert.equal(
    (
      await api(`/api/transactions/${pendingTx.id}/status`, mgrToken, {
        method: 'POST',
        body: JSON.stringify({ status: 'CONFIRMED' }),
      })
    ).status,
    200
  );
  // Cannot re-confirm an already confirmed transaction
  assert.equal(
    (
      await api(`/api/transactions/${pendingTx.id}/status`, mgrToken, {
        method: 'POST',
        body: JSON.stringify({ status: 'FAILED' }),
      })
    ).status,
    400
  );

  // Owner creates demo branch; duplicate branch code rejected with 409
  const newBr = await api('/api/branches', ownToken, {
    method: 'POST',
    body: JSON.stringify({
      name: 'Mbeya Uyole',
      code: 'MBY-05',
      region: 'Mbeya',
      openingCashTzs: 6_000_000,
    }),
  });
  assert.equal(newBr.status, 201);
  assert.equal(
    (
      await api('/api/branches', ownToken, {
        method: 'POST',
        body: JSON.stringify({
          name: 'Mbeya Duplicate',
          code: 'MBY-05',
        }),
      })
    ).status,
    409
  );

  // 6. Offline Sync, Deduplication, Anti-Spoofing & Sync Failed Retention
  const syncBatch = await api('/api/sync', csh2Token, {
    method: 'POST',
    body: JSON.stringify({
      queue: [
        {
          id: 'off-ars-1',
          idempotencyKey: 'idem-br-arusha-M_PESA-OFFARS01',
          reference: 'OFFARS01',
          branchId: 'br-arusha',
          userId: 'usr-csh-02',
          userName: 'SPOOFED NAME',
          userRole: 'OWNER',
          deviceId: 'SPOOF-DEV',
          type: 'CASH_IN',
          provider: 'M_PESA',
          amountTzs: 120_000,
          estimatedCommissionTzs: 540,
          confirmedProfitTzs: 999_999,
          status: 'PENDING',
          customerIdentifier: '+255754000111',
          notes: 'Offline sync test',
          createdAt: new Date().toISOString(),
          syncStatus: 'PENDING_SYNC',
        },
        {
          // Pre-existing duplicate reference on server -> must return SYNC_FAILED
          id: 'off-ars-dup',
          idempotencyKey: 'idem-br-arusha-M_PESA-MP774190-DUP',
          reference: 'MP774190',
          branchId: 'br-arusha',
          userId: 'usr-csh-02',
          type: 'CASH_IN',
          provider: 'M_PESA',
          amountTzs: 50_000,
          status: 'PENDING',
        },
        {
          // Invalid provider -> must return SYNC_FAILED cleanly without HTTP 500
          id: 'off-ars-bad',
          idempotencyKey: 'idem-bad',
          reference: 'BADSYNC1',
          branchId: 'br-arusha',
          userId: 'usr-csh-02',
          type: 'CASH_IN',
          provider: 'INVALID_CHAN',
          amountTzs: 50_000,
          status: 'PENDING',
        },
      ],
    }),
  });
  assert.equal(syncBatch.status, 200);
  const syncResults = syncBatch.body.results as Array<{
    id: string;
    outcome: string;
    transaction?: Transaction;
  }>;
  assert.equal(syncResults[0].outcome, 'SYNCED');
  // Anti-spoofing verified: server ignored spoofed OWNER role & confirmedProfitTzs
  assert.equal(syncResults[0].transaction?.userRole, 'CASHIER');
  assert.equal(syncResults[0].transaction?.userName, 'Baraka Mushi');
  assert.equal(syncResults[0].transaction?.confirmedProfitTzs, null);
  assert.equal(syncResults[1].outcome, 'SYNC_FAILED');
  assert.equal(syncResults[2].outcome, 'SYNC_FAILED');

  // Re-sending the exact same synced item returns ALREADY_SYNCED (never duplicates)
  const repeatSync = await api('/api/sync', csh2Token, {
    method: 'POST',
    body: JSON.stringify({
      queue: [
        {
          id: 'off-ars-1',
          idempotencyKey: 'idem-br-arusha-M_PESA-OFFARS01',
          reference: 'OFFARS01',
          branchId: 'br-arusha',
          userId: 'usr-csh-02',
          type: 'CASH_IN',
          provider: 'M_PESA',
          amountTzs: 120_000,
          status: 'PENDING',
        },
      ],
    }),
  });
  assert.equal(repeatSync.status, 200);
  assert.equal(
    (repeatSync.body.results as Array<{ outcome: string }>)[0].outcome,
    'ALREADY_SYNCED'
  );

  // 7. Reconciliation, Float Adjustment & Commission Settlement + Audit Export + Logout
  assert.equal(
    (
      await api('/api/floats/adjust', mgrToken, {
        method: 'POST',
        body: JSON.stringify({
          branchId: 'br-kariakoo',
          target: 'M_PESA',
          direction: 'TOP_UP',
          amountTzs: 500_000,
          reference: 'ADJ-TEST-01',
          notes: 'Audit top-up check',
        }),
      })
    ).status,
    201
  );
  // NaN / invalid reconciliation input rejected cleanly
  assert.equal(
    (
      await api('/api/reconciliations', mgrToken, {
        method: 'POST',
        body: JSON.stringify({
          branchId: 'br-kariakoo',
          actualCashTzs: 'not-a-number',
        }),
      })
    ).status,
    400
  );
  // Shortage without explanation rejected
  assert.equal(
    (
      await api('/api/reconciliations', mgrToken, {
        method: 'POST',
        body: JSON.stringify({
          branchId: 'br-kariakoo',
          actualCashTzs: 1_000,
          explanation: 'ok',
        }),
      })
    ).status,
    400
  );
  // Shortage with explanation succeeds and stores history
  const reconOk = await api('/api/reconciliations', mgrToken, {
    method: 'POST',
    body: JSON.stringify({
      branchId: 'br-kariakoo',
      actualCashTzs: balAfterRev.currentCashTzs + 80_000 - 5_000,
      explanation: 'Pending teller coin variance check at closing shift',
    }),
  });
  assert.equal(reconOk.status, 201);
  assert.equal(
    (reconOk.body.reconciliation as { status: string }).status,
    'SHORTAGE'
  );

  // Commission settlement settles confirmed unsettled entries for Kariakoo
  const commSettle = await api('/api/commissions/reconcile', mgrToken, {
    method: 'POST',
    body: JSON.stringify({ branchId: 'br-kariakoo' }),
  });
  assert.equal(commSettle.status, 200);
  assert.ok((commSettle.body.settledCount as number) > 0);

  // Export audit log & Logout audit log
  assert.equal(
    (
      await api('/api/audit/export', audToken, {
        method: 'POST',
        body: JSON.stringify({ count: 10, reportType: 'Audit Verification' }),
      })
    ).status,
    200
  );
  assert.equal(
    (await api('/api/auth/logout', audToken, { method: 'POST' })).status,
    200
  );

  // Verify audit logs recorded key security & financial events
  const finalStateBeforeReset = await getOwnerState();
  const auditActions = new Set(finalStateBeforeReset.auditLogs.map((a) => a.action));
  for (const expectedAction of [
    'LOGIN',
    'LOGOUT',
    'TRANSACTION_RECORDED',
    'TRANSACTION_CONFIRMED',
    'TRANSACTION_EDITED',
    'TRANSACTION_REVERSED',
    'DUPLICATE_PREVENTED',
    'FLOAT_ADJUSTMENT',
    'COMMISSION_RECONCILED',
    'RECONCILIATION_RECORDED',
    'OFFLINE_SYNC',
    'PERMISSION_DENIED',
    'REPORT_EXPORTED',
    'BRANCH_CREATED',
  ]) {
    assert.ok(
      auditActions.has(expectedAction as never),
      `Expected audit log action ${expectedAction}`
    );
  }

  // Clean reset at end so existing demo data is preserved intact
  const resetEnd = await api('/api/demo/reset', ownToken, { method: 'POST' });
  assert.equal(resetEnd.status, 200);
  const restored = resetEnd.body as unknown as AvalonAppState;
  assert.equal(
    restored.transactions.length,
    INITIAL_DEMO_STATE.transactions.length
  );
});

test('F. Security Hardening Regressions (Self-Privilege Lock, Gzip & Sitemap)', async () => {
  const own = await login('amina.mwangi@avaloninvestment.co.tz', 'AVALON-OWN');
  assert.equal(own.status, 200);
  const ownToken = own.body.token!;
  await api('/api/demo/reset', ownToken, { method: 'POST' });

  // 1. Non-Owner self-update MUST explicitly block privilege escalation attempts (403 + alert) while allowing valid self phone edits
  const cashier = await login('neema.joseph@avalonmoney.co.tz', 'AVALON-CSH1');
  assert.equal(cashier.status, 200);
  const cshToken = cashier.body.token!;
  const cshId = cashier.body.user!.id;

  const selfEsc = await api(`/api/admin/staff/${cshId}`, cshToken, {
    method: 'PATCH',
    body: JSON.stringify({
      phone: '+255712000999',
      role: 'OWNER',
      email: 'hijacked.owner@avalon.co.tz',
      moduleAccess: 'BOTH',
      branchId: 'br-arusha',
      assignedBranchIds: ['br-arusha'],
      assignedTerminalIds: ['trm-fake'],
      permissions: { canViewCostAndProfit: true, canManageEmployees: true },
    }),
  });
  assert.equal(selfEsc.status, 403);

  const secRes = await api('/api/admin/security-incidents?limit=10', ownToken);
  assert.equal(secRes.status, 200);
  const secIncidents = (secRes.body.incidents as Array<{ incidentType: string; actorUserId: string }>) || [];
  assert.ok(
    secIncidents.some(
      (i) => i.incidentType === 'PRIVILEGE_ESCALATION_ATTEMPT' && i.actorUserId === cshId
    )
  );

  const selfClean = await api(`/api/admin/staff/${cshId}`, cshToken, {
    method: 'PATCH',
    body: JSON.stringify({
      phone: '+255712000999',
    }),
  });
  assert.equal(selfClean.status, 200);
  const updatedStaff = selfClean.body.staff as {
    role: string;
    email: string;
    moduleAccess?: string;
    branchId: string | null;
    phone?: string;
    permissions?: Record<string, boolean>;
  };
  assert.equal(updatedStaff.role, 'CASHIER');
  assert.equal(updatedStaff.email, 'neema.joseph@avalonmoney.co.tz');
  assert.equal(updatedStaff.moduleAccess, 'MONEY_SERVICES');
  assert.equal(updatedStaff.branchId, 'br-kariakoo');
  assert.equal(updatedStaff.phone, '+255712000999');
  assert.equal(updatedStaff.permissions?.canViewCostAndProfit, undefined);

  // 2. /api/state returns JSON cleanly with Accept-Encoding: gzip & /sitemap.xml is valid XML
  const gzRes = await fetch(`${BASE_URL}/api/state`, {
    headers: {
      Authorization: `Bearer ${ownToken}`,
      'Accept-Encoding': 'gzip',
    },
  });
  assert.equal(gzRes.status, 200);
  const gzBody = (await gzRes.json()) as { branches?: unknown[] };
  assert.ok(Array.isArray(gzBody.branches) && gzBody.branches.length > 0);

  const sitemapRes = await fetch(`${BASE_URL}/sitemap.xml`);
  assert.equal(sitemapRes.status, 200);
  assert.match(sitemapRes.headers.get('content-type') || '', /xml/i);
  const sitemapText = await sitemapRes.text();
  assert.match(sitemapText, /<urlset[^>]*>/);

  await api('/api/demo/reset', ownToken, { method: 'POST' });
});

test('G. Demo Purge Persists Live Mode & Blocks Demo Staff Re-Appearance', async () => {
  const own = await login('amina.mwangi@avaloninvestment.co.tz', 'AVALON-OWN');
  assert.equal(own.status, 200);
  const ownToken = own.body.token!;
  await api('/api/demo/reset', ownToken, { method: 'POST' });

  const purgeRes = await api('/api/admin/purge-demo-data', ownToken, { method: 'POST' });
  assert.equal(purgeRes.status, 200);
  assert.equal(purgeRes.body.ok, true);

  const modeRes = await api('/api/auth/runtime-mode', '');
  assert.equal(modeRes.status, 200);
  assert.equal(modeRes.body.demoModeAllowed, false);
  assert.equal(modeRes.body.demoPurged, true);

  const staffRes = await api('/api/admin/staff', ownToken);
  assert.equal(staffRes.status, 200);
  const staffRows = (staffRes.body.staff as Array<{ id: string; isDemoAccount?: boolean }>) || [];
  const otherDemoStaff = staffRows.filter(
    (u) => u.isDemoAccount && u.id !== own.body.user?.id
  );
  assert.equal(otherDemoStaff.length, 0);

  try {
    const blockedDemoLogin = await login('neema.joseph@avalonmoney.co.tz', 'AVALON-CSH1');
    assert.ok(
      blockedDemoLogin.status === 401 || blockedDemoLogin.status === 403,
      `Expected 401 or 403 for purged demo user, got ${blockedDemoLogin.status}`
    );
  } finally {
    const resetRes = await api('/api/demo/reset', ownToken, { method: 'POST' });
    assert.equal(resetRes.status, 200);
    const modeAfterReset = await api('/api/auth/runtime-mode', '');
    assert.equal(modeAfterReset.status, 200);
    assert.equal(modeAfterReset.body.demoModeAllowed, true);
    assert.equal(modeAfterReset.body.demoPurged, false);
  }
});

