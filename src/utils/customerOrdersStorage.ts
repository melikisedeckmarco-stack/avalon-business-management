export interface SavedCustomerOrder {
  trackingCode: string;
  orderId?: string;
  totalAmountTzs: number;
  status?: string;
  paymentStatus?: string;
  storeName?: string;
  createdAt: string;
  expiresAt?: string | null;
  savedAt: number;
}

const STORAGE_KEY = 'avalon.customer.recentOrders.v1';
const SEVENTY_TWO_HOURS_MS = 72 * 60 * 60 * 1000;
const MAX_SAVED_ORDERS = 10;

export function buildOrderTrackUrl(trackingCode: string): string {
  const clean = (trackingCode || '').trim().toUpperCase();
  if (typeof window === 'undefined') {
    return `https://avalon-tz.duckdns.org/?track=${encodeURIComponent(clean)}`;
  }
  return `${window.location.origin}/?track=${encodeURIComponent(clean)}`;
}

export function normalizeWhatsappTzPhone(phone: string): string {
  const digits = String(phone || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('255') && digits.length >= 12) return digits;
  if (digits.startsWith('0') && digits.length >= 10) return `255${digits.slice(1)}`;
  if ((digits.startsWith('6') || digits.startsWith('7')) && digits.length === 9) {
    return `255${digits}`;
  }
  return digits;
}

function isOrderExpired(item: SavedCustomerOrder, nowMs: number): boolean {
  if (item.expiresAt) {
    const expMs = Date.parse(item.expiresAt);
    if (Number.isFinite(expMs) && expMs <= nowMs) return true;
  }
  const baseMs = Date.parse(item.createdAt) || item.savedAt || nowMs;
  return nowMs - baseMs > SEVENTY_TWO_HOURS_MS;
}

export function loadRecentCustomerOrders(): SavedCustomerOrder[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const nowMs = Date.now();
    const valid = (parsed as SavedCustomerOrder[])
      .filter(
        (item) =>
          item &&
          typeof item.trackingCode === 'string' &&
          item.trackingCode.trim().length >= 4 &&
          !isOrderExpired(item, nowMs)
      )
      .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
      .slice(0, MAX_SAVED_ORDERS);

    if (valid.length !== parsed.length) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(valid));
    }
    return valid;
  } catch {
    return [];
  }
}

export function saveRecentCustomerOrder(
  entry: Omit<SavedCustomerOrder, 'savedAt'> & { savedAt?: number }
): SavedCustomerOrder[] {
  if (typeof window === 'undefined') return [];
  const code = (entry.trackingCode || '').trim().toUpperCase();
  if (!code) return loadRecentCustomerOrders();

  const existing = loadRecentCustomerOrders();
  const nextItem: SavedCustomerOrder = {
    ...entry,
    trackingCode: code,
    savedAt: entry.savedAt || Date.now(),
  };

  const merged = [
    nextItem,
    ...existing.filter((it) => it.trackingCode.toUpperCase() !== code),
  ].slice(0, MAX_SAVED_ORDERS);

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // Ignore storage quota errors
  }
  return merged;
}

export function removeRecentCustomerOrder(trackingCode: string): SavedCustomerOrder[] {
  if (typeof window === 'undefined') return [];
  const clean = (trackingCode || '').trim().toUpperCase();
  const remaining = loadRecentCustomerOrders().filter(
    (it) => it.trackingCode.toUpperCase() !== clean
  );
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(remaining));
  } catch {
    // Ignore
  }
  return remaining;
}
