import type { Transaction } from '../types.ts';
import {
  PROVIDER_NAMES,
  SYNC_STATUS_LABELS,
  TRANSACTION_STATUS_LABELS,
  TRANSACTION_TYPE_LABELS,
} from './formatters.ts';

const OFFLINE_QUEUE_KEY = 'avalon_money_offline_queue_v3';
const CLIENT_DEVICE_ID_KEY = 'avalon_client_device_id_v1';

export function getOrCreateClientDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(CLIENT_DEVICE_ID_KEY);
    if (existing && /^DEV-WEB-[A-Z0-9]{6,12}$/.test(existing)) {
      return existing;
    }
    const bytes = new Uint8Array(4);
    if (window.crypto?.getRandomValues) {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    const suffix = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    const created = `DEV-WEB-${suffix}`;
    window.localStorage.setItem(CLIENT_DEVICE_ID_KEY, created);
    return created;
  } catch {
    return 'DEV-WEB-BROWSER';
  }
}

export function loadOfflineQueue(): Transaction[] {
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Transaction[]) : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(queue: Transaction[]): void {
  try {
    window.localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearOfflineQueue(): void {
  try {
    window.localStorage.removeItem(OFFLINE_QUEUE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function normalizeReference(ref: string): string {
  return ref.trim().toUpperCase().replace(/\s+/g, '');
}

export function buildIdempotencyKey(
  branchId: string,
  provider: string,
  reference: string,
  nonce?: string
): string {
  const base = `idem-${branchId}-${provider}-${normalizeReference(reference)}`;
  return nonce ? `${base}-${nonce}` : base;
}

export function isDuplicateTransaction(
  existing: Transaction[],
  reference: string,
  provider: string,
  branchId: string
): boolean {
  const normRef = normalizeReference(reference);
  const candidateKey = buildIdempotencyKey(branchId, provider, normRef);
  return existing.some(
    (tx) =>
      tx.idempotencyKey === candidateKey ||
      (normalizeReference(tx.reference) === normRef && tx.provider === provider)
  );
}

export function escapeCsvCell(val: string | number | null | undefined): string {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? String(val) : '0';
  }
  let s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s) && !/^-\d+(\.\d+)?$/.test(s)) {
    s = `'${s}`;
  }
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportTransactionsCsv(
  transactions: Transaction[],
  branchLookup: Record<string, string>,
  filenamePrefix = 'avalon-money-demo-report'
): void {
  const headers = [
    'Timestamp',
    'Branch',
    'Reference',
    'Idempotency Key',
    'Status',
    'Sync Status',
    'Type',
    'Source Channel',
    'Destination Channel',
    'Amount (TZS)',
    'Estimated Commission - Unconfirmed (TZS)',
    'Confirmed Profit (TZS)',
    'Customer / Account',
    'Recorded By',
    'Confirmed By',
    'Edited By',
    'Reversed By',
    'Reversal Reason',
    'Device ID',
    'Notes',
  ];

  const rows = transactions.map((tx) => [
    tx.createdAt,
    branchLookup[tx.branchId] || tx.branchId,
    tx.reference,
    tx.idempotencyKey,
    TRANSACTION_STATUS_LABELS[tx.status],
    SYNC_STATUS_LABELS[tx.syncStatus],
    TRANSACTION_TYPE_LABELS[tx.type],
    PROVIDER_NAMES[tx.provider],
    tx.destinationProvider ? PROVIDER_NAMES[tx.destinationProvider] : '',
    tx.amountTzs,
    tx.estimatedCommissionTzs,
    tx.confirmedProfitTzs ?? 0,
    tx.customerIdentifier,
    tx.userName,
    tx.confirmedBy || '',
    tx.editedBy || '',
    tx.reversedBy || '',
    tx.reversalReason || '',
    tx.deviceId,
    tx.notes,
  ]);

  const csvContent = [headers, ...rows]
    .map((row) => row.map(escapeCsvCell).join(','))
    .join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const dateStr = new Date().toISOString().slice(0, 10);
  link.download = `${filenamePrefix}-${dateStr}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportGenericCsv(
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
  filenamePrefix: string
): void {
  const csvContent = [headers, ...rows]
    .map((row) => row.map(escapeCsvCell).join(','))
    .join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filenamePrefix}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
