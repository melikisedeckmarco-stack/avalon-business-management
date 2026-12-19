import type { ProviderId, TransactionType } from '../types';

export interface ParsedSmsResult {
  provider: ProviderId | null;
  txType: TransactionType | null;
  txTypeConfidence: 'HIGH' | 'MEDIUM' | 'LOW';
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
const TZ_PHONE_PURE_REGEX = /^(?:0[67]\d{8}|255[67]\d{8}|00255[67]\d{8})$/;

// Distinctive transaction reference fingerprints for Tanzanian operators
const AIRTEL_DOTTED_REF_REGEX = /\b([A-Z]{2}\d{6}\.\d{3,4}\.[A-Z0-9]{4,10})\b/i;
const BANK_FT_REF_REGEX = /\b(FT\d{5}[A-Z0-9]{3,14})\b/i;
const MPESA_LEADING_REF_REGEX =
  /(?:^|\n)\s*([A-Z]{1,4}[0-9][A-Z0-9]{4,14})(?=\s*[.,\-:]?\s+(?:imethibitishwa|confirmed|umepokea|umetuma|umeweka|umetoa|umelipa|kiasi|tzs|tsh|hongera|ndugu|salio|kumbukumbu|mteja))/i;

const NON_REF_WORDS = new Set([
  'IMETHIBITISHWA',
  'CONFIRMED',
  'HALOPESA',
  'TIGOPESA',
  'AIRTELMONEY',
  'TRANSACTION',
  'KUMBUKUMBU',
  'WAKALA',
  'SHILINGI',
  'BALANCE',
  'CUSTOMER',
  'RECEIVED',
  'ACCOUNT',
  'AKAUNTI',
  'TANZANIA',
  'VODACOM',
  'HALOTEL',
  'SIMBANKING',
  'MKONONI',
]);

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

function cleanRefCandidate(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/^[#:\-.\s]+|[.,;:\-)\]\s]+$/g, '');
}

function isValidRefCandidate(candidate: string): boolean {
  if (!candidate || candidate.length < 5 || candidate.length > 26) return false;
  if (NON_REF_WORDS.has(candidate)) return false;
  if (!/\d/.test(candidate)) return false;
  // Reject currency tokens like TZS50000 / TSH10000
  if (/^(?:TZS|TSH|SHS?)\d+$/i.test(candidate)) return false;
  // Reject Tanzanian phone numbers (with or without country code)
  const digitsOnly = candidate.replace(/\D/g, '');
  if (TZ_PHONE_PURE_REGEX.test(candidate)) return false;
  if (/^\+?255[67]\d{8}$/.test(candidate)) return false;
  // Reject comma-formatted amounts that accidentally slipped in
  if (/^\d{1,3},\d{3}/.test(candidate)) return false;
  // Reject plain dates like 18/12/2026 or 2026-12-18 or 18122026
  if (/^\d{1,2}[/\-]\d{1,2}[/\-]\d{2,4}$/.test(candidate)) return false;
  if (/^20\d{2}[/\-]\d{2}[/\-]\d{2}$/.test(candidate)) return false;
  if (/^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(digitsOnly) && candidate.length === 8) {
    return false;
  }
  // Reject small plain numbers (e.g. fees/short codes like 15000 or 2026)
  if (/^\d+$/.test(candidate) && candidate.length < 8) return false;
  // Require allowed chars only
  if (!/^[A-Z0-9][A-Z0-9.\-/]*[A-Z0-9]$/.test(candidate)) return false;
  return true;
}

function parseAmountValue(raw: string): number | null {
  const normalized = raw.trim().replace(/,/g, '');
  const n = Math.round(Number(normalized));
  if (Number.isFinite(n) && n >= 100 && n <= 500_000_000) {
    return n;
  }
  return null;
}

function extractPrincipalAmount(text: string): number | null {
  // Strip trailing balance / fee / commission clauses first so we don't pick them over principal amount
  const beforeBalanceOrFee = text
    .split(
      /\b(?:salio\s+(?:lako|jipya|la\s+sasa|la\s+wakala|ni)|new\s+balance|balance(?:\s+is|\s*[:\-])|available\s+balance|ada\s+(?:ni|ya|tzs|tsh|[:\-])|fee\s*[:\-]|charge\s*[:\-]|makato\s*[:\-]|kamisheni\s*[:\-]|commission\s*[:\-]|tozo\s*[:\-])/i
    )[0]
    ?.trim();

  const scopes = [beforeBalanceOrFee, text].filter((s): s is string => Boolean(s && s.trim()));

  const patterns = [
    // Explicit action verbs followed by amount: "Umepokea TZS 50,000" / "Umetuma Tsh.50,000.00"
    /(?:umepokea|umetuma|umeweka|umetoa|umelipa|ameweka|ametoa|imetumwa|imewekwa|imelipwa|received|sent|deposited|withdrew|paid|credited|debited)\s+(?:kiasi\s+cha\s+|amount\s+(?:of\s+)?)?(?:tzs|tsh|shs?|shilingi)?\.?\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{3,})(?:\.[0-9]{1,2})?/i,
    // Explicit label: "Kiasi: TZS 50,000" / "Amount: 50000"
    /(?:kiasi(?:\s+cha)?|amount|sum\s+of)\s*[:\-]?\s*(?:tzs|tsh|shs?|shilingi)?\.?\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{3,})(?:\.[0-9]{1,2})?/i,
    // Currency prefix: "TZS 50,000" / "TSh50,000.00"
    /(?:tzs|tsh|shilingi|shs?)\s*\.?:?\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{3,})(?:\.[0-9]{1,2})?/i,
    // Currency suffix: "50,000/=" / "50,000.00 TZS"
    /([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{4,})(?:\.[0-9]{1,2})?\s*(?:\/=|tzs|tsh)\b/i,
    // Comma-separated figure fallback
    /\b([0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]{1,2})?\b/,
  ];

  for (const scope of scopes) {
    for (const regex of patterns) {
      const match = scope.match(regex);
      if (match?.[1]) {
        const val = parseAmountValue(match[1]);
        if (val !== null) return val;
      }
    }
  }
  return null;
}

function extractReferenceCode(text: string): string {
  // 1. Explicit labeled reference (supports Airtel dotted IDs, Yas/Tigo numeric IDs, HaloPesa, CRDB/NMB RRN/FT)
  const labeledPatterns = [
    /(?:namba\s+ya\s+muamala|namba\s+ya\s+kumbukumbu|kumbukumbu\s+ya\s+muamala|kumb\.?\s*ya\s*muamala|kumbukumbu\s*(?:na|no|id)?|kumb\.?\s*(?:na|no)?|muamala\s*(?:na|no|id|ref)|id\s+ya\s+muamala|namba\s+ya\s+risiti|risiti\s*(?:na|no)?|transaction\s*(?:id|no|ref|number|code)|trans\.?\s*(?:id|no|ref)|tran\.?\s*(?:id|no|ref)|txn\s*(?:id|no|ref)|tid|rrn|stan|ft\s*ref|confirmation\s*(?:id|code)|receipt\s*(?:no|id|number)?|ref\.?\s*(?:no|id|number|code)?|trace\s*(?:no|id)?|auth\s*code)\s*[:#.\-]?\s*([A-Z0-9][A-Z0-9.\-/]{4,24})/gi,
  ];
  for (const regex of labeledPatterns) {
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      const cand = cleanRefCandidate(m[1] || '');
      if (isValidRefCandidate(cand)) return cand;
    }
  }

  // 2. Airtel Money dotted ID anywhere in text (e.g., CO241218.1930.H12345)
  const airtelDot = text.match(AIRTEL_DOTTED_REF_REGEX);
  if (airtelDot?.[1]) {
    const cand = cleanRefCandidate(airtelDot[1]);
    if (isValidRefCandidate(cand)) return cand;
  }

  // 3. Bank FT reference (CRDB / NMB)
  const bankFt = text.match(BANK_FT_REF_REGEX);
  if (bankFt?.[1]) {
    const cand = cleanRefCandidate(bankFt[1]);
    if (isValidRefCandidate(cand)) return cand;
  }

  // 4. M-Pesa leading confirmation code before Swahili/English confirmation words
  const mpesaLead = text.match(MPESA_LEADING_REF_REGEX);
  if (mpesaLead?.[1]) {
    const cand = cleanRefCandidate(mpesaLead[1]);
    if (isValidRefCandidate(cand)) return cand;
  }

  // 5. Generic leading token on line 1 or line 2 (after sender header) that looks like an alphanumeric ref
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines.slice(0, 3)) {
    const firstToken = line.match(/^([A-Z]{1,4}[0-9][A-Z0-9]{5,14})(?:[\s.,\-:]|$)/i);
    if (firstToken?.[1]) {
      const cand = cleanRefCandidate(firstToken[1]);
      if (isValidRefCandidate(cand)) return cand;
    }
  }

  // 6. Mixed alphanumeric reference anywhere in body (letters + digits, 7-16 chars)
  const mixedRegex = /\b([A-Z0-9]{7,16})\b/gi;
  let mixedMatch: RegExpExecArray | null;
  while ((mixedMatch = mixedRegex.exec(text)) !== null) {
    const cand = cleanRefCandidate(mixedMatch[1] || '');
    if (/[A-Z]/.test(cand) && /\d/.test(cand) && isValidRefCandidate(cand)) {
      return cand;
    }
  }

  // 7. Long pure-numeric transaction ID (common on Mixx by Yas / Tigo Pesa & HaloPesa, 10-18 digits)
  const numericRegex = /(?:^|[^\d+.,])(\d{10,18})(?:$|[^\d.,])/g;
  let numMatch: RegExpExecArray | null;
  while ((numMatch = numericRegex.exec(text)) !== null) {
    const cand = cleanRefCandidate(numMatch[1] || '');
    if (!isValidRefCandidate(cand)) continue;
    // Skip numbers immediately preceded by currency or phone labels
    const startIdx = numMatch.index;
    const prefix = text.slice(Math.max(0, startIdx - 18), startIdx + 2).toLowerCase();
    if (/(?:tzs|tsh|simu|phone|tel|kutoka kwa|kwenda kwa|akaunti|account|acc|till|wakala)\s*[:\-]?\s*$/.test(prefix)) {
      continue;
    }
    return cand;
  }

  return '';
}

function detectProvider(text: string, senderLabel: string, refCode: string): ProviderId | null {
  // Check explicit sender header first
  if (/^m-?pesa|^vodacom/i.test(senderLabel)) return 'M_PESA';
  if (/airtel/i.test(senderLabel)) return 'AIRTEL_MONEY';
  if (/tigo|mixx|yas/i.test(senderLabel)) return 'YAS_TIGO_PESA';
  if (/halo/i.test(senderLabel)) return 'HALOPESA';
  if (/crdb/i.test(senderLabel)) return 'CRDB';
  if (/nmb/i.test(senderLabel)) return 'NMB';

  // Body text keywords
  if (/\bm-?pesa\b|\bvodacom\b|\bm\s+pesa\b/i.test(text)) return 'M_PESA';
  if (/\bairtel\s*money\b|\bairtelmoney\b|\bairtel\b/i.test(text)) return 'AIRTEL_MONEY';
  if (/\btigo\s*pesa\b|\btigopesa\b|\bmixx\b|\byas\b|\btigo\b/i.test(text)) return 'YAS_TIGO_PESA';
  if (/\bhalo\s*pesa\b|\bhalopesa\b|\bhalotel\b/i.test(text)) return 'HALOPESA';
  if (/\bcrdb\b|\bsimbanking\b|\bfahari\s*huduma\b/i.test(text)) return 'CRDB';
  if (/\bnmb\b|\bnmb\s*mkononi\b/i.test(text)) return 'NMB';

  // Operator reference fingerprints when the SMS text omits the network name
  if (AIRTEL_DOTTED_REF_REGEX.test(refCode) || AIRTEL_DOTTED_REF_REGEX.test(text)) {
    return 'AIRTEL_MONEY';
  }
  if (/^[A-Z]{2}\d[A-Z0-9]{7}$/i.test(refCode) && /\bimethibitishwa\b|\bconfirmed\b/i.test(text)) {
    return 'M_PESA';
  }
  if (
    /^(?:[A-Z]{2,3}[0-9][A-Z0-9]{6,9})$/i.test(refCode) &&
    /(?:^|\n)\s*[A-Z]{2,3}[0-9][A-Z0-9]{6,9}\s+imethibitishwa/i.test(text)
  ) {
    return 'M_PESA';
  }

  return null;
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
      txTypeConfidence: 'LOW',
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

  // 1. Reference Code (extracted early so fingerprints can assist provider detection)
  const reference = extractReferenceCode(text);

  // 2. Provider
  const detectedProvider = detectProvider(text, senderLabel, reference);
  const effectiveProvider = detectedProvider || fallbackProvider;
  const isBank = effectiveProvider === 'CRDB' || effectiveProvider === 'NMB';

  // 3. Principal Amount in TZS (skips balance/fee/commission clauses)
  const amountTzs = extractPrincipalAmount(text);

  // 4. Suggested Transaction Type from Wakala perspective (with confidence)
  let detectedType: TransactionType | null = null;
  let txTypeConfidence: 'HIGH' | 'MEDIUM' | 'LOW' = 'LOW';

  const isTransferCue =
    lower.includes('float transfer') ||
    lower.includes('uhamisho wa float') ||
    lower.includes('hamisha float');

  const isStrongWithdrawCue =
    lower.includes('kutoa pesa') ||
    lower.includes('ametoa') ||
    lower.includes('toa pesa') ||
    lower.includes('cash out') ||
    lower.includes('cash-out') ||
    lower.includes('withdrawal') ||
    (lower.includes('umepokea') &&
      (lower.includes('kutoka kwa') || lower.includes('from') || lower.includes('wakala')));

  const isStrongDepositCue =
    lower.includes('kuweka pesa') ||
    lower.includes('ameweka') ||
    lower.includes('umeweka') ||
    lower.includes('weka pesa') ||
    lower.includes('cash in') ||
    lower.includes('cash-in') ||
    lower.includes('deposit') ||
    (lower.includes('umetuma') && (lower.includes('kwenda') || lower.includes('kwa') || lower.includes('to')));

  const isWeakReceive = lower.includes('umepokea') || lower.includes('received') || lower.includes('credited');
  const isWeakSend = lower.includes('umetuma') || lower.includes('umelipa') || lower.includes('debited') || lower.includes('sent');

  if (isTransferCue) {
    detectedType = 'FLOAT_TRANSFER';
    txTypeConfidence = 'HIGH';
  } else if (isStrongWithdrawCue && !isStrongDepositCue) {
    detectedType = isBank ? 'BANK_WITHDRAWAL' : 'CASH_OUT';
    txTypeConfidence = 'HIGH';
  } else if (isStrongDepositCue && !isStrongWithdrawCue) {
    detectedType = isBank ? 'BANK_DEPOSIT' : 'CASH_IN';
    txTypeConfidence = 'HIGH';
  } else if (isWeakReceive && !isWeakSend) {
    detectedType = isBank ? 'BANK_WITHDRAWAL' : 'CASH_OUT';
    txTypeConfidence = 'MEDIUM';
  } else if (isWeakSend && !isWeakReceive) {
    detectedType = isBank ? 'BANK_DEPOSIT' : 'CASH_IN';
    txTypeConfidence = 'MEDIUM';
  } else if (detectedProvider) {
    if (isBank && !fallbackType.startsWith('BANK_')) {
      detectedType = 'BANK_DEPOSIT';
      txTypeConfidence = 'LOW';
    } else if (!isBank && fallbackType.startsWith('BANK_')) {
      detectedType = 'CASH_IN';
      txTypeConfidence = 'LOW';
    }
  }

  // 5. Customer Phone / Account (skip sender header and reference code)
  let customerIdentifier = '';
  let bodyForCustomer = senderLabel ? text.replace(senderLabel, ' ') : text;
  if (reference) {
    bodyForCustomer = bodyForCustomer.replace(reference, ' ');
  }
  const phoneMatch =
    bodyForCustomer.match(/\b(0[67]\d{8})\b/) ||
    bodyForCustomer.match(/\b(\+?255[67]\d{8})\b/);
  if (phoneMatch?.[1]) {
    customerIdentifier = normalizeTzPhone(phoneMatch[1]);
  } else {
    const acctMatch = bodyForCustomer.match(
      /\b(?:akaunti|account|acc(?:t)?)\s*(?:no|na|#)?\s*[:#.\-]?\s*([0-9X*]{4,16})/i
    );
    if (acctMatch?.[1]) {
      customerIdentifier = acctMatch[1];
    }
  }

  return {
    provider: detectedProvider,
    txType: detectedType,
    txTypeConfidence,
    amountTzs,
    reference,
    customerIdentifier,
    senderLabel,
    isSuspiciousPersonalSender,
    suspiciousReason,
  };
}
