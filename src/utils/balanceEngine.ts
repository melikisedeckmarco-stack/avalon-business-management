import type {
  BalanceAuditRecord,
  Branch,
  BranchCalculatedBalances,
  FloatAdjustment,
  ProviderBalanceBreakdown,
  ProviderId,
  Transaction,
} from '../types.ts';
import {
  ALL_PROVIDER_IDS,
  BANK_AGENCY_PROVIDERS,
  getCashImpact,
  getTransactionProviderDeltas,
  MOBILE_MONEY_PROVIDERS,
  PROVIDER_NAMES,
  TRANSACTION_TYPE_LABELS,
} from './formatters.ts';

/**
 * Deduplicate posted transactions (CONFIRMED or REVERSED) by idempotencyKey and id
 * so every confirmed transaction updates the ledger at most once.
 */
export function getUniquePostedTransactions(
  transactions: Transaction[],
  branchId?: string
): Transaction[] {
  const seenKeys = new Set<string>();
  const seenIds = new Set<string>();
  const result: Transaction[] = [];

  for (const tx of transactions) {
    if (branchId && tx.branchId !== branchId) continue;
    if (tx.status !== 'CONFIRMED' && tx.status !== 'REVERSED') continue;
    if (seenKeys.has(tx.idempotencyKey) || seenIds.has(tx.id)) continue;
    seenKeys.add(tx.idempotencyKey);
    seenIds.add(tx.id);
    result.push(tx);
  }
  return result;
}

/**
 * Deterministic balance engine:
 * Current Cash & Provider Balances = Opening Balance + Verified Adjustments + Posted Transactions (and Reversals).
 * Pending & Failed transactions NEVER affect available balances.
 */
export function computeBranchBalances(
  branch: Branch,
  transactions: Transaction[],
  adjustments: FloatAdjustment[]
): BranchCalculatedBalances {
  const providers = {} as Record<ProviderId, ProviderBalanceBreakdown>;

  for (const pid of ALL_PROVIDER_IDS) {
    providers[pid] = {
      providerId: pid,
      openingTzs: branch.openingFloats[pid] ?? 0,
      confirmedTxDeltaTzs: 0,
      adjustmentDeltaTzs: 0,
      currentBalanceTzs: branch.openingFloats[pid] ?? 0,
      confirmedTxCount: 0,
      pendingAmountTzs: 0,
    };
  }

  let confirmedCashDeltaTzs = 0;
  let cashAdjustmentDeltaTzs = 0;
  let pendingTransactionsCount = 0;
  let failedTransactionsCount = 0;
  let reversedTransactionsCount = 0;

  for (const tx of transactions) {
    if (tx.branchId !== branch.id) continue;
    if (tx.status === 'PENDING') {
      pendingTransactionsCount += 1;
      providers[tx.provider].pendingAmountTzs += tx.amountTzs;
    } else if (tx.status === 'FAILED') {
      failedTransactionsCount += 1;
    } else if (tx.status === 'REVERSED') {
      reversedTransactionsCount += 1;
    }
  }

  const posted = getUniquePostedTransactions(transactions, branch.id);
  for (const tx of posted) {
    const cashDelta = getCashImpact(
      tx.type,
      tx.amountTzs,
      tx.reversedOriginalType,
      tx.payoutCashTzs
    );
    confirmedCashDeltaTzs += cashDelta;

    const deltas = getTransactionProviderDeltas(tx);
    for (const d of deltas) {
      providers[d.provider].confirmedTxDeltaTzs += d.delta;
      if (tx.type !== 'REVERSAL') {
        providers[d.provider].confirmedTxCount += 1;
      }
    }
  }

  const seenAdjIds = new Set<string>();
  for (const adj of adjustments) {
    if (adj.branchId !== branch.id || seenAdjIds.has(adj.id)) continue;
    seenAdjIds.add(adj.id);
    const signed = adj.direction === 'TOP_UP' ? adj.amountTzs : -adj.amountTzs;
    if (adj.target === 'CASH_VAULT') {
      cashAdjustmentDeltaTzs += signed;
    } else {
      providers[adj.target].adjustmentDeltaTzs += signed;
    }
  }

  for (const pid of ALL_PROVIDER_IDS) {
    const p = providers[pid];
    p.currentBalanceTzs =
      p.openingTzs + p.confirmedTxDeltaTzs + p.adjustmentDeltaTzs;
  }

  const currentCashTzs =
    branch.openingCashTzs + confirmedCashDeltaTzs + cashAdjustmentDeltaTzs;

  const totalMobileFloatTzs = MOBILE_MONEY_PROVIDERS.reduce(
    (sum, pid) => sum + providers[pid].currentBalanceTzs,
    0
  );
  const totalBankBalanceTzs = BANK_AGENCY_PROVIDERS.reduce(
    (sum, pid) => sum + providers[pid].currentBalanceTzs,
    0
  );

  return {
    branchId: branch.id,
    openingCashTzs: branch.openingCashTzs,
    confirmedCashDeltaTzs,
    cashAdjustmentDeltaTzs,
    currentCashTzs,
    providers,
    totalMobileFloatTzs,
    totalBankBalanceTzs,
    totalChannelFloatTzs: totalMobileFloatTzs + totalBankBalanceTzs,
    pendingTransactionsCount,
    failedTransactionsCount,
    reversedTransactionsCount,
  };
}

/**
 * Chronological audit trail of every balance-changing event
 * (confirmed transactions, reversals, and vault/float adjustments).
 */
export function buildBalanceAuditTrail(
  branch: Branch,
  transactions: Transaction[],
  adjustments: FloatAdjustment[]
): BalanceAuditRecord[] {
  interface RawEvent {
    id: string;
    timestamp: string;
    channel: ProviderId | 'CASH_VAULT';
    sourceType: 'CONFIRMED_TX' | 'FLOAT_ADJUSTMENT' | 'REVERSAL';
    reference: string;
    description: string;
    deltaTzs: number;
    actor: string;
    deviceId: string;
  }

  const rawEvents: RawEvent[] = [];

  const posted = getUniquePostedTransactions(transactions, branch.id);
  for (const tx of posted) {
    const ts = tx.confirmedAt || tx.createdAt;
    const cashDelta = getCashImpact(
      tx.type,
      tx.amountTzs,
      tx.reversedOriginalType,
      tx.payoutCashTzs
    );
    const sourceType =
      tx.type === 'REVERSAL' ? 'REVERSAL' : 'CONFIRMED_TX';

    if (cashDelta !== 0) {
      rawEvents.push({
        id: `bal-cash-${tx.id}`,
        timestamp: ts,
        channel: 'CASH_VAULT',
        sourceType,
        reference: tx.reference,
        description:
          tx.type === 'REVERSAL'
            ? `Reversal of ${tx.reversesReference || tx.reference}`
            : `${PROVIDER_NAMES[tx.provider]} ${TRANSACTION_TYPE_LABELS[tx.type]}`,
        deltaTzs: cashDelta,
        actor: tx.userName,
        deviceId: tx.deviceId,
      });
    }

    const deltas = getTransactionProviderDeltas(tx);
    for (const d of deltas) {
      const desc =
        tx.type === 'FLOAT_TRANSFER'
          ? d.delta < 0
            ? `Transfer Debit (${PROVIDER_NAMES[tx.provider]} → ${
                tx.destinationProvider
                  ? PROVIDER_NAMES[tx.destinationProvider]
                  : 'Channel'
              })`
            : `Transfer Credit (${PROVIDER_NAMES[tx.provider]} → ${PROVIDER_NAMES[d.provider]})`
          : tx.type === 'REVERSAL'
          ? `Reversal of ${tx.reversesReference || tx.reference} (${PROVIDER_NAMES[d.provider]})`
          : `${TRANSACTION_TYPE_LABELS[tx.type]} (${PROVIDER_NAMES[d.provider]})`;

      rawEvents.push({
        id: `bal-flt-${tx.id}-${d.provider}`,
        timestamp: ts,
        channel: d.provider,
        sourceType,
        reference: tx.reference,
        description: desc,
        deltaTzs: d.delta,
        actor: tx.userName,
        deviceId: tx.deviceId,
      });
    }
  }

  const seenAdj = new Set<string>();
  for (const adj of adjustments) {
    if (adj.branchId !== branch.id || seenAdj.has(adj.id)) continue;
    seenAdj.add(adj.id);
    const signed = adj.direction === 'TOP_UP' ? adj.amountTzs : -adj.amountTzs;
    rawEvents.push({
      id: `bal-adj-${adj.id}`,
      timestamp: adj.createdAt,
      channel: adj.target,
      sourceType: 'FLOAT_ADJUSTMENT',
      reference: adj.reference,
      description: `${adj.direction === 'TOP_UP' ? 'Top-Up' : 'Sweep'}: ${adj.notes}`,
      deltaTzs: signed,
      actor: adj.recordedBy,
      deviceId: adj.deviceId,
    });
  }

  rawEvents.sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );

  const running: Record<string, number> = {
    CASH_VAULT: branch.openingCashTzs,
  };
  for (const pid of ALL_PROVIDER_IDS) {
    running[pid] = branch.openingFloats[pid] ?? 0;
  }

  const trail: BalanceAuditRecord[] = rawEvents.map((ev) => {
    running[ev.channel] = (running[ev.channel] ?? 0) + ev.deltaTzs;
    return {
      ...ev,
      branchId: branch.id,
      balanceAfterTzs: running[ev.channel],
    };
  });

  return trail.reverse();
}
