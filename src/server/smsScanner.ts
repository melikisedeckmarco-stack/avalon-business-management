import { GoogleGenAI } from '@google/genai';
import {
  isPersonalPhoneSenderLabel,
  parseAgentSmsText,
} from '../utils/smsParser.ts';
import type { ProviderId, TransactionType } from '../types.ts';

export type SmsScanProvider = ProviderId | 'UNKNOWN';
export type SmsScanTxType = TransactionType | 'UNKNOWN';

export interface SmsCameraScanResult {
  rawText: string;
  senderLabel: string;
  isSuspiciousPersonalSender: boolean;
  suspiciousReason: string;
  provider: SmsScanProvider;
  txType: SmsScanTxType;
  amountTzs: number;
  reference: string;
  customerIdentifier: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
}

const VALID_PROVIDERS = new Set<SmsScanProvider>([
  'M_PESA',
  'AIRTEL_MONEY',
  'YAS_TIGO_PESA',
  'HALOPESA',
  'CRDB',
  'NMB',
  'UNKNOWN',
]);

const VALID_TX_TYPES = new Set<SmsScanTxType>([
  'CASH_IN',
  'CASH_OUT',
  'MONEY_TRANSFER',
  'BANK_DEPOSIT',
  'BANK_WITHDRAWAL',
  'FLOAT_TRANSFER',
  'UNKNOWN',
]);

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export class SmsScannerError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'SmsScannerError';
    this.statusCode = statusCode;
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new SmsScannerError(
      'AI SMS Scanner haijawashwa kwenye server (GEMINI_API_KEY haipo). Tumia Bandika SMS kwa sasa.',
      503
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const SMS_EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    rawText: {
      type: 'string',
      description:
        'Full transcribed SMS message text visible in the image or screenshot.',
    },
    senderLabel: {
      type: 'string',
      description:
        'The SMS sender header shown at the top of the message thread (e.g., M-PESA, Mixx by Yas, TigoPesa, AirtelMoney, HaloPesa, CRDB, NMB, or a phone number like 0712345678 / +255712345678 if sent from a normal line). Empty string if not visible.',
    },
    isSuspiciousPersonalSender: {
      type: 'boolean',
      description:
        'True ONLY if the SMS sender header at the top is a regular personal phone number (starting with 07, 06, +2557, +2556, 2557, 2556) instead of an official telecom/bank Sender ID, OR if the message shows signs of a spoofed personal SMS.',
    },
    suspiciousReason: {
      type: 'string',
      description:
        'Short explanation in Swahili if isSuspiciousPersonalSender is true, otherwise empty string.',
    },
    provider: {
      type: 'string',
      enum: [
        'M_PESA',
        'AIRTEL_MONEY',
        'YAS_TIGO_PESA',
        'HALOPESA',
        'CRDB',
        'NMB',
        'UNKNOWN',
      ],
      description: 'Detected Tanzanian mobile money operator or bank agency.',
    },
    txType: {
      type: 'string',
      enum: [
        'CASH_IN',
        'CASH_OUT',
        'MONEY_TRANSFER',
        'BANK_DEPOSIT',
        'BANK_WITHDRAWAL',
        'FLOAT_TRANSFER',
        'UNKNOWN',
      ],
      description:
        'Wakala transaction type: CASH_IN when customer deposits physical cash with Wakala (weka pesa / umetuma kwa mteja / deposit), CASH_OUT when customer withdraws cash from Wakala (umepokea kutoka kwa mteja / toa pesa / kutoa / withdraw), BANK_DEPOSIT for CRDB/NMB cash deposit, BANK_WITHDRAWAL for CRDB/NMB cash withdrawal, FLOAT_TRANSFER for agent float transfer.',
    },
    amountTzs: {
      type: 'integer',
      description:
        'Main transaction amount in Tanzanian Shillings (excluding fee/commission unless only one figure exists). 0 if unreadable.',
    },
    reference: {
      type: 'string',
      description:
        'Transaction ID / Reference / RRN code from the SMS, uppercase without spaces. Empty string if not visible.',
    },
    customerIdentifier: {
      type: 'string',
      description:
        'Customer phone number (normalized e.g. 0754123456) or masked bank account from the SMS body (not the agent sender header). Empty string if not visible.',
    },
    confidence: {
      type: 'string',
      enum: ['HIGH', 'MEDIUM', 'LOW'],
      description: 'OCR confidence level for the extracted transaction details.',
    },
  },
  required: [
    'rawText',
    'senderLabel',
    'isSuspiciousPersonalSender',
    'suspiciousReason',
    'provider',
    'txType',
    'amountTzs',
    'reference',
    'customerIdentifier',
    'confidence',
  ],
};

export async function scanAgentSmsImage(input: {
  imageBase64: string;
  mimeType: string;
}): Promise<SmsCameraScanResult> {
  const mimeType = input.mimeType.trim().toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new SmsScannerError(
      'Unsupported image format. Please capture or upload a JPEG, PNG, or WebP photo.',
      400
    );
  }

  const cleanBase64 = input.imageBase64
    .replace(/^data:[^;]+;base64,/i, '')
    .replace(/\s+/g, '');
  if (!cleanBase64 || cleanBase64.length < 64) {
    throw new SmsScannerError('Image data is empty or invalid.', 400);
  }
  if (cleanBase64.length > 3_500_000) {
    throw new SmsScannerError(
      'Image is too large. Please take a closer or smaller photo of the SMS.',
      413
    );
  }

  const ai = getGeminiClient();

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: [
        {
          type: 'image',
          mime_type: mimeType,
          data: cleanBase64,
        },
        {
          type: 'text',
          text:
            'Read this mobile money or bank agency SMS photo/screenshot from Tanzania (Vodacom M-Pesa, Yas/Tigo Pesa/Mixx, Airtel Money, HaloPesa, CRDB Wakala, or NMB Wakala). Extract the exact SMS text, top sender ID/number, provider, Wakala transaction type, principal amount in TZS, transaction reference/RRN, and customer phone/account. Check carefully whether the top SMS sender header is a normal phone number (07xx/06xx/+2557xx/+2556xx) instead of an official operator Sender ID.',
        },
      ],
      system_instruction:
        'You are a precise Tanzanian mobile money & bank Wakala SMS OCR extractor. Be accurate with numbers, reference codes, and Swahili/English wording. Never invent transaction references or amounts that are not visible in the image.',
      generation_config: {
        thinking_level: 'low',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: SMS_EXTRACTION_SCHEMA,
      },
      store: false,
    });

    const rawJson = interaction.output_text?.trim();
    if (!rawJson) {
      throw new SmsScannerError(
        'AI haikuweza kusoma maandishi kwenye picha hiyo. Tafadhali piga picha iliyo wazi zaidi.',
        502
      );
    }

    const parsed = JSON.parse(rawJson) as Partial<SmsCameraScanResult>;
    const rawText = String(parsed.rawText || '').trim();
    const senderLabel = String(parsed.senderLabel || '').trim();
    const heuristic = parseAgentSmsText(
      senderLabel ? `${senderLabel}\n${rawText}` : rawText
    );

    const provider: SmsScanProvider =
      parsed.provider && VALID_PROVIDERS.has(parsed.provider)
        ? parsed.provider
        : heuristic.provider || 'UNKNOWN';

    const txType: SmsScanTxType =
      parsed.txType && VALID_TX_TYPES.has(parsed.txType)
        ? parsed.txType
        : heuristic.txType || 'UNKNOWN';

    const rawAmount = Number(parsed.amountTzs);
    const amountTzs =
      Number.isFinite(rawAmount) && rawAmount > 0
        ? Math.round(rawAmount)
        : heuristic.amountTzs || 0;

    const reference =
      String(parsed.reference || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '') || heuristic.reference;

    const customerIdentifier =
      String(parsed.customerIdentifier || '').trim() ||
      heuristic.customerIdentifier;

    const deterministicSuspicious = isPersonalPhoneSenderLabel(senderLabel);
    const isSuspiciousPersonalSender =
      Boolean(parsed.isSuspiciousPersonalSender) || deterministicSuspicious;

    const suspiciousReason = isSuspiciousPersonalSender
      ? String(parsed.suspiciousReason || '').trim() ||
        `TAHADHARI: Mtumaji wa SMS hii (${senderLabel || '07/06'}) anaonekana ni namba ya kawaida badala ya msimbo rasmi wa mtandao!`
      : '';

    const confidence =
      parsed.confidence === 'HIGH' ||
      parsed.confidence === 'MEDIUM' ||
      parsed.confidence === 'LOW'
        ? parsed.confidence
        : rawText && amountTzs > 0
        ? 'MEDIUM'
        : 'LOW';

    const lowerRaw = rawText.toLowerCase();
    const hasFinancialCue =
      lowerRaw.includes('imethibitishwa') ||
      lowerRaw.includes('confirmed') ||
      lowerRaw.includes('umepokea') ||
      lowerRaw.includes('umetuma') ||
      lowerRaw.includes('umeweka') ||
      lowerRaw.includes('received') ||
      lowerRaw.includes('sent') ||
      lowerRaw.includes('deposit') ||
      lowerRaw.includes('withdraw') ||
      lowerRaw.includes('tzs') ||
      lowerRaw.includes('tsh') ||
      lowerRaw.includes('ref') ||
      lowerRaw.includes('rrn');

    if (
      provider === 'UNKNOWN' ||
      amountTzs <= 0 ||
      !reference ||
      reference.length < 4 ||
      !hasFinancialCue
    ) {
      throw new SmsScannerError(
        'FAILED: Picha iliyopigwa siyo ujumbe halisi wa SMS ya muamala (M-Pesa, Tigo/Yas, Airtel, HaloPesa, CRDB, NMB). Tafadhali piga picha ya SMS halisi ya muamala.',
        422
      );
    }

    return {
      rawText,
      senderLabel,
      isSuspiciousPersonalSender,
      suspiciousReason,
      provider,
      txType,
      amountTzs,
      reference,
      customerIdentifier,
      confidence,
    };
  } catch (err) {
    if (err instanceof SmsScannerError) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    const upper = msg.toUpperCase();
    if (upper.includes('PERMISSION_DENIED') || upper.includes('API_KEY_INVALID')) {
      throw new SmsScannerError(
        'Gemini API key haijakubaliwa kwenye server. Hakikisha GEMINI_API_KEY kwenye Settings > Secrets.',
        502
      );
    }
    if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('429')) {
      throw new SmsScannerError(
        'Huduma ya AI imepata maombi mengi kwa sasa. Subiri sekunde chache au tumia Bandika SMS.',
        429
      );
    }
    throw new SmsScannerError(
      'Imeshindwa kuchambua picha ya SMS kwa AI. Jaribu kupiga picha iliyo wazi au tumia Bandika SMS.',
      502
    );
  }
}
