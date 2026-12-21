import type { ProviderId, TransactionType } from '../types';

export interface ParsedSmsResult {
  provider: ProviderId | null;
  txType: TransactionType | null;
  txTypeConfidence: 'HIGH' | 'MEDIUM' | 'LOW';
  amountTzs: number | null;
  commissionTzs: number | null;
  reference: string;
  customerIdentifier: string;
  senderLabel: string;
  isSuspiciousPersonalSender: boolean;
  suspiciousReason: string;
  isPromotionalOrOtp: boolean;
}

const OFFICIAL_SENDER_PATTERNS = [
  /^m-?pesa(\s+wakala)?$/i,
  /^vodacom$/i,
  /^airtel\s*money(\s+wakala)?$/i,
  /^airtel$/i,
  /^tigo\s*pesa(\s+wakala)?$/i,
  /^tigopesa(\s+wakala)?$/i,
  /^mixx(\s+by\s+yas)?(\s+wakala)?$/i,
  /^yas(\s+wakala)?$/i,
  /^halo\s*pesa(\s+wakala)?$/i,
  /^halopesa(\s+wakala)?$/i,
  /^halotel$/i,
  /^crdb(\s+bank|\s+wakala)?$/i,
  /^fahari\s*huduma$/i,
  /^nmb(\s+bank|\s+wakala|\s+mkononi)?$/i,
];

const PERSONAL_PHONE_SENDER_REGEX = /^(?:\+?255|0)[67]\d{7,9}$/;
const TZ_PHONE_PURE_REGEX = /^(?:0[67]\d{8}|255[67]\d{8}|00255[67]\d{8})$/;

// Distinctive transaction reference fingerprints for Tanzanian operators
const AIRTEL_DOTTED_REF_REGEX = /\b([A-Z]{2}\d{6}\.\d{3,4}\.[A-Z0-9]{4,10})\b/i;
const BANK_FT_REF_REGEX = /\b(FT\d{5}[A-Z0-9]{3,14})\b/i;
const MPESA_LEADING_REF_REGEX =
  /(?:^|\n)\s*([A-Z]{1,4}[0-9][A-Z0-9]{4,14})(?=\s*[.,\-:]?\s+(?:imethibitishwa|confirmed|umepokea|umetuma|umeweka|umetoa|umemwekea|umemtolea|umelipa|kiasi|tzs|tsh|hongera|ndugu|salio|kumbukumbu|mteja))/i;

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
  'FAHARIHUDUMA',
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
  if (/^(?:TZS|TSH|SHS?)\d+$/i.test(candidate)) return false;
  const digitsOnly = candidate.replace(/\D/g, '');
  if (TZ_PHONE_PURE_REGEX.test(candidate)) return false;
  if (/^\+?255[67]\d{8}$/.test(candidate)) return false;
  if (/^\d{1,3},\d{3}/.test(candidate)) return false;
  if (/^\d{1,2}[/\-]\d{1,2}[/\-]\d{2,4}$/.test(candidate)) return false;
  if (/^20\d{2}[/\-]\d{2}[/\-]\d{2}$/.test(candidate)) return false;
  if (/^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(digitsOnly) && candidate.length === 8) {
    return false;
  }
  if (/^\d+$/.test(candidate) && candidate.length < 8) return false;
  if (!/^[A-Z0-9][A-Z0-9.\-/]*[A-Z0-9]$/.test(candidate)) return false;
  return true;
}

function parseAmountValue(raw: string, allowSmall = false): number | null {
  const normalized = raw.trim().replace(/,/g, '');
  const n = Math.round(Number(normalized));
  const minVal = allowSmall ? 10 : 100;
  if (Number.isFinite(n) && n >= minVal && n <= 500_000_000) {
    return n;
  }
  return null;
}

function extractCommissionAmount(text: string): number | null {
  const match = text.match(
    /(?:kamisheni(?:\s+yako|\s+ni)?|commission(?:\s+earned|\s+is)?|tume(?:\s+yako)?|agent\s+fee)\s*[:\-]?\s*(?:ni\s+)?(?:tzs|tsh|shs?|shilingi)?\.?\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{2,})(?:\.[0-9]{1,2})?/i
  );
  if (match?.[1]) {
    return parseAmountValue(match[1], true);
  }
  return null;
}

function extractPrincipalAmount(text: string): number | null {
  const beforeBalanceOrFee = text
    .split(
      /\b(?:salio\s+(?:lako|jipya|la\s+sasa|la\s+wakala|ni)|new\s+balance|balance(?:\s+is|\s*[:\-])|available\s+balance|ada\s+(?:ni|ya|tzs|tsh|[:\-])|fee\s*[:\-]|charge\s*[:\-]|makato\s*[:\-]|kamisheni\s*[:\-]|commission\s*[:\-]|tozo\s*[:\-])/i
    )[0]
    ?.trim();

  const scopes = [beforeBalanceOrFee, text].filter((s): s is string => Boolean(s && s.trim()));

  const patterns = [
    /(?:umepokea|umetuma|umeweka|umetoa|umemwekea|umemtolea|umelipa|ameweka|ametoa|imetumwa|imewekwa|imelipwa|received|sent|deposited|withdrew|paid|credited|debited)\s+(?:mteja\s+\S+\s+)?(?:kiasi\s+cha\s+|amount\s+(?:of\s+)?)?(?:tzs|tsh|shs?|shilingi)?\.?\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{3,})(?:\.[0-9]{1,2})?/i,
    /(?:kiasi(?:\s+cha)?|amount|sum\s+of)\s*[:\-]?\s*(?:tzs|tsh|shs?|shilingi)?\.?\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{3,})(?:\.[0-9]{1,2})?/i,
    /(?:tzs|tsh|shilingi|shs?)\s*\.?:?\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{3,})(?:\.[0-9]{1,2})?/i,
    /([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{4,})(?:\.[0-9]{1,2})?\s*(?:\/=|tzs|tsh)\b/i,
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

  const airtelDot = text.match(AIRTEL_DOTTED_REF_REGEX);
  if (airtelDot?.[1]) {
    const cand = cleanRefCandidate(airtelDot[1]);
    if (isValidRefCandidate(cand)) return cand;
  }

  const bankFt = text.match(BANK_FT_REF_REGEX);
  if (bankFt?.[1]) {
    const cand = cleanRefCandidate(bankFt[1]);
    if (isValidRefCandidate(cand)) return cand;
  }

  const mpesaLead = text.match(MPESA_LEADING_REF_REGEX);
  if (mpesaLead?.[1]) {
    const cand = cleanRefCandidate(mpesaLead[1]);
    if (isValidRefCandidate(cand)) return cand;
  }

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

  const mixedRegex = /\b([A-Z0-9]{7,16})\b/gi;
  let mixedMatch: RegExpExecArray | null;
  while ((mixedMatch = mixedRegex.exec(text)) !== null) {
    const cand = cleanRefCandidate(mixedMatch[1] || '');
    if (/[A-Z]/.test(cand) && /\d/.test(cand) && isValidRefCandidate(cand)) {
      return cand;
    }
  }

  const numericRegex = /(?:^|[^\d+.,])(\d{10,18})(?:$|[^\d.,])/g;
  let numMatch: RegExpExecArray | null;
  while ((numMatch = numericRegex.exec(text)) !== null) {
    const cand = cleanRefCandidate(numMatch[1] || '');
    if (!isValidRefCandidate(cand)) continue;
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
  if (/^m-?pesa|^vodacom/i.test(senderLabel)) return 'M_PESA';
  if (/airtel/i.test(senderLabel)) return 'AIRTEL_MONEY';
  if (/tigo|mixx|yas/i.test(senderLabel)) return 'YAS_TIGO_PESA';
  if (/halo/i.test(senderLabel)) return 'HALOPESA';
  if (/crdb|fahari/i.test(senderLabel)) return 'CRDB';
  if (/nmb/i.test(senderLabel)) return 'NMB';

  if (/\bm-?pesa\b|\bvodacom\b|\bm\s+pesa\b/i.test(text)) return 'M_PESA';
  if (/\bairtel\s*money\b|\bairtelmoney\b|\bairtel\b/i.test(text)) return 'AIRTEL_MONEY';
  if (/\btigo\s*pesa\b|\btigopesa\b|\bmixx\b|\byas\b|\btigo\b/i.test(text)) return 'YAS_TIGO_PESA';
  if (/\bhalo\s*pesa\b|\bhalopesa\b|\bhalotel\b/i.test(text)) return 'HALOPESA';
  if (/\bcrdb\b|\bsimbanking\b|\bfahari\s*huduma\b/i.test(text)) return 'CRDB';
  if (/\bnmb\b|\bnmb\s*mkononi\b/i.test(text)) return 'NMB';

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
  fallbackType: TransactionType = 'CASH_IN',
  hintProvider?: ProviderId | null
): ParsedSmsResult {
  const text = rawText.trim();
  if (!text) {
    return {
      provider: null,
      txType: null,
      txTypeConfidence: 'LOW',
      amountTzs: null,
      commissionTzs: null,
      reference: '',
      customerIdentifier: '',
      senderLabel: '',
      isSuspiciousPersonalSender: false,
      suspiciousReason: '',
      isPromotionalOrOtp: false,
    };
  }

  const lower = text.toLowerCase();
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  // Detect OTP, PIN alerts, or promotional/bundle spam that are NOT agency transactions
  const isOtpMessage =
    /\b(otp|verification\s+code|one[\s\-]+time\s+pass|usimpe\s+mtu\s+namba|namba\s+ya\s+siri|msimbo\s+wa\s+uthibitisho|secret\s+pin)\b/i.test(
      text
    );
  const isPromoWithoutRef =
    /\b(kifurushi|bundle|dk\s+\d+|mb\s+\d+|gb\s+\d+|piga\s+\*14|bonasi|o[f]{1,2}a\s+maalum|jiunge\s+sasa|buy\s+data)\b/i.test(
      text
    ) && !/\b(imethibitishwa|confirmed|umepokea|umeweka|umetoa|deposited|withdrew|kumbukumbu|ref)\b/i.test(text);
  const isPromotionalOrOtp = isOtpMessage || isPromoWithoutRef;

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

  const reference = extractReferenceCode(text);
  const detectedProvider = detectProvider(text, senderLabel, reference) || hintProvider || null;
  const effectiveProvider = detectedProvider || fallbackProvider;
  const isBank = effectiveProvider === 'CRDB' || effectiveProvider === 'NMB';

  const amountTzs = extractPrincipalAmount(text);
  const commissionTzs = extractCommissionAmount(text);

  let detectedType: TransactionType | null = null;
  let txTypeConfidence: 'HIGH' | 'MEDIUM' | 'LOW' = 'LOW';

  const isTransferCue =
    lower.includes('float transfer') ||
    lower.includes('uhamisho wa float') ||
    lower.includes('hamisha float') ||
    lower.includes('umeongeza float') ||
    lower.includes('float recharge');

  // Wakala perspective:
  // Customer Withdraws Cash (Cash Out / Bank Withdrawal) -> Customer sends e-money to Wakala ("Umeweka float / Umepokea kutoka kwa mteja / Ametoa pesa / Cash Out / Withdraw") -> Wakala pays physical cash (-) & gets float (+).
  const isStrongWithdrawCue =
    lower.includes('kutoa pesa') ||
    lower.includes('ametoa') ||
    lower.includes('umemtolea') ||
    lower.includes('toa pesa') ||
    lower.includes('cash out') ||
    lower.includes('cash-out') ||
    lower.includes('withdrawal') ||
    lower.includes('withdrew') ||
    lower.includes('agent withdrawal') ||
    (lower.includes('umepokea') &&
      (lower.includes('kutoka kwa') || lower.includes('from') || lower.includes('mteja') || lower.includes('wakala')));

  // Customer Deposits Cash (Cash In / Bank Deposit) -> Wakala sends float to customer ("Umemwekea mteja / Ameweka pesa / Deposit / Cash In") -> Wakala collects physical cash (+) & loses float (-).
  const isStrongDepositCue =
    lower.includes('kuweka pesa') ||
    lower.includes('ameweka') ||
    lower.includes('umemwekea') ||
    lower.includes('umeweka') ||
    lower.includes('weka pesa') ||
    lower.includes('cash in') ||
    lower.includes('cash-in') ||
    lower.includes('deposit') ||
    lower.includes('agent deposit') ||
    (lower.includes('umetuma') && (lower.includes('kwenda') || lower.includes('kwa') || lower.includes('to') || lower.includes('mteja')));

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
    } else {
      detectedType = fallbackType;
      txTypeConfidence = 'LOW';
    }
  }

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
    commissionTzs,
    reference,
    customerIdentifier,
    senderLabel,
    isSuspiciousPersonalSender,
    suspiciousReason,
    isPromotionalOrOtp,
  };
}
