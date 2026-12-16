import type { ProviderId, TransactionType } from '../types';

export interface ParsedSmsResult {
  provider: ProviderId | null;
  txType: TransactionType | null;
  amountTzs: number | null;
  reference: string;
  customerIdentifier: string;
  senderLabel: string;
  isSuspiciousPersonalSender: boolean;
  suspiciousReason: string;
}

const OFFICIAL_SENDER_PATTERNS = [
  /^m-?pesa$/i,
  /^vodacom$/i,
  /^airtel\s*money$/i,
  /^airtel$/i,
  /^tigo\s*pesa$/i,
  /^tigopesa$/i,
  /^mixx(\s+by\s+yas)?$/i,
  /^yas$/i,
  /^halo\s*pesa$/i,
  /^halopesa$/i,
  /^halotel$/i,
  /^crdb(\s+bank|\s+wakala)?$/i,
  /^nmb(\s+bank|\s+wakala)?$/i,
];

const PERSONAL_PHONE_SENDER_REGEX = /^(?:\+?255|0)[67]\d{7,9}$/;

export function normalizeTzPhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, '');
  if (/^\+?255([67]\d{8})$/.test(digits)) {
    return `0${digits.replace(/^\+?255/, '')}`;
  }
  if (/^0[67]\d{8}$/.test(digits)) {
    return digits;
  }
  return raw.trim();
}

export function isPersonalPhoneSenderLabel(senderLabel: string): boolean {
  const cleaned = senderLabel.trim().replace(/[\s()-]/g, '');
  if (!cleaned) return false;
  if (OFFICIAL_SENDER_PATTERNS.some((re) => re.test(senderLabel.trim()))) {
    return false;
  }
  return PERSONAL_PHONE_SENDER_REGEX.test(cleaned);
}

export function parseAgentSmsText(
  rawText: string,
  fallbackProvider: ProviderId = 'M_PESA',
  fallbackType: TransactionType = 'CASH_IN'
): ParsedSmsResult {
  const text = rawText.trim();
  if (!text) {
    return {
      provider: null,
      txType: null,
      amountTzs: null,
      reference: '',
      customerIdentifier: '',
      senderLabel: '',
      isSuspiciousPersonalSender: false,
      suspiciousReason: '',
    };
  }

  const lower = text.toLowerCase();
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  // Detect explicit sender header if copied from an SMS app or OCR header line
  let senderLabel = '';
  const explicitFromMatch = text.match(
    /(?:^|\n)\s*(?:from|sender|mtumaji|kutoka\s*namba|address)\s*[:\-]\s*([^\n]+)/i
  );
  if (explicitFromMatch?.[1]) {
    senderLabel = explicitFromMatch[1].trim().slice(0, 48);
  } else if (lines.length >= 2 && lines[0].length <= 32) {
    const firstLineCleaned = lines[0].replace(/[\s()-]/g, '');
    if (
      PERSONAL_PHONE_SENDER_REGEX.test(firstLineCleaned) ||
      OFFICIAL_SENDER_PATTERNS.some((re) => re.test(lines[0]))
    ) {
      senderLabel = lines[0];
    }
  }

  const isSuspiciousPersonalSender = isPersonalPhoneSenderLabel(senderLabel);
  const suspiciousReason = isSuspiciousPersonalSender
    ? `Ujumbe unaonekana umetoka kwa namba ya kawaida (${senderLabel}) badala ya msimbo rasmi wa mtandao/benki.`
    : '';

  // 1. Detect Provider
  let detectedProvider: ProviderId | null = null;
  if (
    /\bm-?pesa\b|\bvodacom\b/i.test(text) ||
    /^m-?pesa/i.test(senderLabel)
  ) {
    detectedProvider = 'M_PESA';
  } else if (
    /\bairtel\s*money\b|\bairtel\b/i.test(text) ||
    /airtel/i.test(senderLabel)
  ) {
    detectedProvider = 'AIRTEL_MONEY';
  } else if (
    /\btigo\s*pesa\b|\btigopesa\b|\bmixx\b|\byas\b/i.test(text) ||
    /tigo|mixx|yas/i.test(senderLabel)
  ) {
    detectedProvider = 'YAS_TIGO_PESA';
  } else if (
    /\bhalo\s*pesa\b|\bhalopesa\b|\bhalotel\b/i.test(text) ||
    /halo/i.test(senderLabel)
  ) {
    detectedProvider = 'HALOPESA';
  } else if (/\bcrdb\b/i.test(text) || /crdb/i.test(senderLabel)) {
    detectedProvider = 'CRDB';
  } else if (/\bnmb\b/i.test(text) || /nmb/i.test(senderLabel)) {
    detectedProvider = 'NMB';
  }

  const effectiveProvider = detectedProvider || fallbackProvider;
  const isBank = effectiveProvider === 'CRDB' || effectiveProvider === 'NMB';

  // 2. Detect Amount in TZS
  let amountTzs: number | null = null;
  const amountPatterns = [
    /(?:tzs|tsh|shilingi|shs?)\s*\.?:?\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{3,})(?:\.[0-9]{1,2})?/i,
    /([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{4,})(?:\.[0-9]{1,2})?\s*(?:\/=|tzs|tsh)\b/i,
    /(?:kiasi(?:\s+cha)?|amount|sum\s+of)\s*[:\-]?\s*(?:tzs|tsh)?\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{3,})/i,
    /\b([0-9]{1,3}(?:,[0-9]{3})+)\b/,
  ];
  for (const regex of amountPatterns) {
    const match = text.match(regex);
    if (match?.[1]) {
      const n = Math.round(Number(match[1].replace(/,/g, '')));
      if (Number.isFinite(n) && n >= 100 && n <= 500_000_000) {
        amountTzs = n;
        break;
      }
    }
  }

  // 3. Detect Transaction Type from Wakala perspective
  let detectedType: TransactionType | null = null;
  const isWithdrawCue =
    lower.includes('kutoa') ||
    lower.includes('toa pesa') ||
    lower.includes('ametoa') ||
    lower.includes('withdraw') ||
    lower.includes('cash out') ||
    lower.includes('cash-out') ||
    (lower.includes('umepokea') &&
      (lower.includes('kutoka kwa') || lower.includes('from')));

  const isDepositCue =
    lower.includes('kuweka') ||
    lower.includes('weka pesa') ||
    lower.includes('umeweka') ||
    lower.includes('ameweka') ||
    lower.includes('deposit') ||
    lower.includes('cash in') ||
    lower.includes('cash-in') ||
    lower.includes('wamesajiliwa') ||
    lower.includes('umetuma') ||
    lower.includes('umelipa');

  const isTransferCue =
    lower.includes('float transfer') ||
    lower.includes('uhamisho wa float');

  if (isTransferCue) {
    detectedType = 'FLOAT_TRANSFER';
  } else if (isWithdrawCue && !isDepositCue) {
    detectedType = isBank ? 'BANK_WITHDRAWAL' : 'CASH_OUT';
  } else if (isDepositCue) {
    detectedType = isBank ? 'BANK_DEPOSIT' : 'CASH_IN';
  } else if (lower.includes('umepokea') || lower.includes('received')) {
    detectedType = isBank ? 'BANK_WITHDRAWAL' : 'CASH_OUT';
  } else if (detectedProvider) {
    if (isBank && !fallbackType.startsWith('BANK_')) {
      detectedType = 'BANK_DEPOSIT';
    } else if (!isBank && fallbackType.startsWith('BANK_')) {
      detectedType = 'CASH_IN';
    }
  }

  // 4. Detect Reference Code (M-Pesa / Tigo / Airtel / HaloPesa / CRDB / NMB)
  let reference = '';
  const refPatterns = [
    /\b(?:ref(?:\s*no)?|rrn|tid|txn\s*id|kumbukumbu|muamala(?:\s*na)?|transaction\s*(?:id|no|ref)|confirmation\s*(?:id|code)|namba\s*ya\s*muamala)\s*[:#.\-]?\s*([A-Z0-9]{6,18})\b/i,
    /(?:^|\n|\.\s+|\s)([A-Z]{2,4}[0-9][A-Z0-9]{5,12})(?=\s+(?:imethibitishwa|confirmed|umepokea|umetuma|umeweka|kiasi|tzs|tsh)|\b)/i,
    /\b([0-9]{2}[A-Z0-9]{7,12})\b/,
    /\b([A-Z0-9]{9,14})\b/,
  ];
  for (const regex of refPatterns) {
    const match = text.match(regex);
    if (match?.[1]) {
      const candidate = match[1].toUpperCase();
      // Skip pure phone numbers (e.g., 0754123456 or 255754123456)
      if (/^(?:0[67]\d{8}|255[67]\d{8})$/.test(candidate)) continue;
      // Require at least one digit or length >= 8 alphanumeric mixed
      if (!/\d/.test(candidate)) continue;
      reference = candidate;
      break;
    }
  }

  // 5. Detect Customer Phone / Account (skip sender header if personal)
  let customerIdentifier = '';
  const bodyWithoutHeader = senderLabel
    ? text.replace(senderLabel, ' ')
    : text;
  const phoneMatch =
    bodyWithoutHeader.match(/\b(0[67]\d{8})\b/) ||
    bodyWithoutHeader.match(/\b(\+?255[67]\d{8})\b/);
  if (phoneMatch?.[1]) {
    customerIdentifier = normalizeTzPhone(phoneMatch[1]);
  } else {
    const acctMatch = bodyWithoutHeader.match(
      /\b(?:akaunti|account|acc(?:t)?)\s*[:#.\-]?\s*([0-9X*]{4,16})/i
    );
    if (acctMatch?.[1]) {
      customerIdentifier = acctMatch[1];
    }
  }

  return {
    provider: detectedProvider,
    txType: detectedType,
    amountTzs,
    reference,
    customerIdentifier,
    senderLabel,
    isSuspiciousPersonalSender,
    suspiciousReason,
  };
}
