import type {
  ProviderId,
  SyncStatus,
  Transaction,
  TransactionStatus,
  TransactionType,
} from '../types.ts';

export function formatTzs(amount: number, compact = false): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (compact) {
    if (abs >= 1_000_000_000) {
      return `${sign}TZS ${(abs / 1_000_000_000).toFixed(2)}B`;
    }
    if (abs >= 1_000_000) {
      return `${sign}TZS ${(abs / 1_000_000).toFixed(2)}M`;
    }
    if (abs >= 1_000) {
      return `${sign}TZS ${(abs / 1_000).toFixed(0)}K`;
    }
  }
  return `${sign}TZS ${Math.round(abs).toLocaleString('en-US')}`;
}

export const EAST_AFRICA_TZ = 'Africa/Dar_es_Salaam';

export function formatTimeShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('en-GB', {
    timeZone: EAST_AFRICA_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-GB', {
    timeZone: EAST_AFRICA_TZ,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export const TRANSACTION_TYPE_LABELS: Record<TransactionType, string> = {
  CASH_IN: 'Cash In',
  CASH_OUT: 'Cash Out',
  LIPA_CASHOUT: 'Lipa Namba Cash-Out',
  MONEY_TRANSFER: 'Customer Transfer',
  BANK_DEPOSIT: 'Bank Deposit',
  BANK_WITHDRAWAL: 'Bank Withdrawal',
  FLOAT_TRANSFER: 'Provider / Bank Transfer',
  REVERSAL: 'Reversal Entry',
};

export const TRANSACTION_STATUS_LABELS: Record<TransactionStatus, string> = {
  CONFIRMED: 'Confirmed',
  PENDING: 'Pending',
  FAILED: 'Failed',
  REVERSED: 'Reversed',
};

export const SYNC_STATUS_LABELS: Record<SyncStatus, string> = {
  SYNCED: 'Synced',
  PENDING_SYNC: 'Pending Sync',
  SYNC_FAILED: 'Sync Failed',
};

export const PROVIDER_NAMES: Record<ProviderId, string> = {
  M_PESA: 'M-Pesa',
  AIRTEL_MONEY: 'Airtel Money',
  YAS_TIGO_PESA: 'Yas / Tigo Pesa',
  HALOPESA: 'HaloPesa',
  CRDB: 'CRDB',
  NMB: 'NMB',
};

export const MOBILE_MONEY_PROVIDERS: ProviderId[] = [
  'M_PESA',
  'AIRTEL_MONEY',
  'YAS_TIGO_PESA',
  'HALOPESA',
];

export const BANK_AGENCY_PROVIDERS: ProviderId[] = ['CRDB', 'NMB'];

export const ALL_PROVIDER_IDS: ProviderId[] = [
  ...MOBILE_MONEY_PROVIDERS,
  ...BANK_AGENCY_PROVIDERS,
];

export function isBankTransactionType(type: TransactionType): boolean {
  return type === 'BANK_DEPOSIT' || type === 'BANK_WITHDRAWAL';
}

export function isProviderAllowedForType(
  provider: ProviderId,
  type: TransactionType
): boolean {
  if (type === 'FLOAT_TRANSFER' || type === 'REVERSAL') {
    return ALL_PROVIDER_IDS.includes(provider);
  }
  if (isBankTransactionType(type)) {
    return BANK_AGENCY_PROVIDERS.includes(provider);
  }
  return MOBILE_MONEY_PROVIDERS.includes(provider);
}

export function estimateCommissionTzs(
  type: TransactionType,
  provider: ProviderId,
  amountTzs: number
): number {
  if (!amountTzs || amountTzs <= 0) return 0;
  if (type === 'FLOAT_TRANSFER' || type === 'REVERSAL') return 0;
  // Demo tariff estimation only — NEVER treated as confirmed profit
  if (provider === 'CRDB' || provider === 'NMB') {
    if (type === 'BANK_DEPOSIT') {
      return Math.min(12_000, Math.max(800, Math.round(amountTzs * 0.004)));
    }
    return Math.min(15_000, Math.max(1_000, Math.round(amountTzs * 0.005)));
  }
  if (type === 'LIPA_CASHOUT') {
    // Typical 5% Wakala fee on Lipa Namba cash-outs (e.g., 500 TZS on 10,000 TZS)
    return Math.max(200, Math.round(amountTzs * 0.05));
  }
  if (type === 'CASH_OUT') {
    return Math.min(18_000, Math.max(500, Math.round(amountTzs * 0.0075)));
  }
  if (type === 'CASH_IN') {
    return Math.min(10_000, Math.max(400, Math.round(amountTzs * 0.0045)));
  }
  return Math.min(11_000, Math.max(500, Math.round(amountTzs * 0.0055)));
}

export function containsSensitiveSecretPattern(input: string): boolean {
  const lower = input.toLowerCase();
  const keywords = ['pin', 'otp', 'password', 'passcode', 'secret', 'cvv'];
  return keywords.some((word) => lower.includes(word));
}

export function getCashImpact(
  type: TransactionType,
  amount: number,
  reversedOriginalType?: TransactionType,
  payoutCashTzs?: number
): number {
  if (type === 'REVERSAL' && reversedOriginalType) {
    return -getCashImpact(reversedOriginalType, amount, undefined, payoutCashTzs);
  }
  switch (type) {
    case 'CASH_IN':
    case 'BANK_DEPOSIT':
    case 'MONEY_TRANSFER':
      return amount;
    case 'CASH_OUT':
    case 'BANK_WITHDRAWAL':
      return -amount;
    case 'LIPA_CASHOUT':
      return -(
        typeof payoutCashTzs === 'number' && Number.isFinite(payoutCashTzs) && payoutCashTzs > 0
          ? payoutCashTzs
          : amount
      );
    case 'FLOAT_TRANSFER':
    case 'REVERSAL':
      return 0;
  }
}

export function getFloatImpact(
  type: TransactionType,
  amount: number,
  reversedOriginalType?: TransactionType
): number {
  if (type === 'REVERSAL' && reversedOriginalType) {
    return -getFloatImpact(reversedOriginalType, amount);
  }
  switch (type) {
    case 'CASH_IN':
    case 'BANK_DEPOSIT':
    case 'MONEY_TRANSFER':
    case 'FLOAT_TRANSFER':
      return -amount;
    case 'CASH_OUT':
    case 'LIPA_CASHOUT':
    case 'BANK_WITHDRAWAL':
      return amount;
    case 'REVERSAL':
      return 0;
  }
}

export function getTransactionProviderDeltas(tx: Pick<Transaction, 'type' | 'provider' | 'destinationProvider' | 'amountTzs' | 'reversedOriginalType'>): Array<{
  provider: ProviderId;
  delta: number;
}> {
  if (tx.type === 'REVERSAL' && tx.reversedOriginalType) {
    const forward = getTransactionProviderDeltas({
      type: tx.reversedOriginalType,
      provider: tx.provider,
      destinationProvider: tx.destinationProvider,
      amountTzs: tx.amountTzs,
    });
    return forward.map((item) => ({ provider: item.provider, delta: -item.delta }));
  }

  if (tx.type === 'FLOAT_TRANSFER') {
    const deltas: Array<{ provider: ProviderId; delta: number }> = [
      { provider: tx.provider, delta: -tx.amountTzs },
    ];
    if (tx.destinationProvider && tx.destinationProvider !== tx.provider) {
      deltas.push({ provider: tx.destinationProvider, delta: tx.amountTzs });
    }
    return deltas;
  }

  return [
    {
      provider: tx.provider,
      delta: getFloatImpact(tx.type, tx.amountTzs),
    },
  ];
}

export function formatPhoneForWhatsApp(rawPhone?: string | null): string {
  if (!rawPhone) return '';
  const digits = rawPhone.replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('0') && digits.length >= 9) {
    return `255${digits.slice(1)}`;
  }
  if (digits.startsWith('255')) {
    return digits;
  }
  if (digits.length === 9 && (digits.startsWith('6') || digits.startsWith('7'))) {
    return `255${digits}`;
  }
  return digits;
}

export function formatPhoneForSms(rawPhone?: string | null): string {
  if (!rawPhone) return '';
  const cleaned = rawPhone.trim().replace(/[^\d+]/g, '');
  return cleaned;
}

export function isPlaceholderPhoneNumber(rawPhone?: string | null): boolean {
  if (!rawPhone) return true;
  const digits = String(rawPhone).replace(/\D+/g, '');
  if (!digits) return true;
  if (/^(?:255|0)?70+$/.test(digits)) return true;
  if (/^(?:255|0)?0+$/.test(digits)) return true;
  return false;
}

export function resolveDisplayBranchPhone(
  rawBranchPhone?: string | null,
  fallbackBusinessPhone?: string | null
): string {
  if (rawBranchPhone && !isPlaceholderPhoneNumber(rawBranchPhone)) {
    return rawBranchPhone.trim();
  }
  if (fallbackBusinessPhone && !isPlaceholderPhoneNumber(fallbackBusinessPhone)) {
    return fallbackBusinessPhone.trim();
  }
  return '';
}

