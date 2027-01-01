import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calculator,
  Camera,
  CheckCircle2,
  ClipboardPaste,
  Inbox,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import { Download, Share2 } from 'lucide-react';
import { AvalonSmartCalculatorModal } from './AvalonSmartCalculatorModal';
import { PROVIDERS } from '../data/demoData';
import { getTxTypeLabel, useLanguage } from '../i18n';
import { parseAgentSmsText } from '../utils/smsParser';
import type {
  DirectMessagePayload,
  DirectMessageResult,
} from '../utils/messagingClient';
import {
  generateMoneyTxReceiptMedia,
  shareReceiptFileOrDownload,
  triggerDownloadBlob,
} from '../utils/receiptMedia';
import { SuccessNoticeBanner } from './SuccessNoticeBanner';
import { ContactPickerButton } from './ContactPickerButton';
import type {
  Branch,
  BranchCalculatedBalances,
  ProviderId,
  Transaction,
  TransactionStatus,
  TransactionType,
  UserAccount,
  WakalaSmsInboxItem,
} from '../types';
import {
  ALL_PROVIDER_IDS,
  containsSensitiveSecretPattern,
  estimateCommissionTzs,
  formatTzs,
  getCashImpact,
  getFloatImpact,
  isBankTransactionType,
  isProviderAllowedForType,
  PROVIDER_NAMES,
  TRANSACTION_TYPE_LABELS,
} from '../utils/formatters';
import { isDuplicateTransaction } from '../utils/storage';

export interface SmsImageScanResponse {
  rawText: string;
  senderLabel: string;
  isSuspiciousPersonalSender: boolean;
  suspiciousReason: string;
  provider: ProviderId | 'UNKNOWN';
  txType: TransactionType | 'UNKNOWN';
  txTypeConfidence?: 'HIGH' | 'MEDIUM' | 'LOW';
  amountTzs: number;
  reference: string;
  customerIdentifier: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
}

interface TransactionFormViewProps {
  user: UserAccount;
  branches: Branch[];
  balancesByBranch: Record<string, BranchCalculatedBalances>;
  selectedBranchId?: string;
  existingTransactions: Transaction[];
  initialType?: TransactionType;
  isOffline: boolean;
  onRecordTransaction: (payload: {
    branchId: string;
    type: TransactionType;
    provider: ProviderId;
    destinationProvider?: ProviderId;
    amountTzs: number;
    payoutCashTzs?: number;
    estimatedCommissionTzs: number;
    status: 'CONFIRMED' | 'PENDING' | 'FAILED';
    reference: string;
    customerIdentifier: string;
    notes: string;
  }) => Promise<{ ok: boolean; error?: string; tx?: Transaction }>;
  onScanSmsImage?: (payload: {
    imageBase64: string;
    mimeType: string;
  }) => Promise<{ ok: boolean; scan?: SmsImageScanResponse; error?: string }>;
  onParseSmsTextAI?: (
    text: string
  ) => Promise<{ ok: boolean; scan?: SmsImageScanResponse; error?: string }>;
  onSendDirectMessage?: (payload: DirectMessagePayload) => Promise<DirectMessageResult>;
  authFetch?: (url: string, options?: RequestInit) => Promise<Response>;
  onWakalaPosted?: () => void;
  onDone: () => void;
}

async function compressImageForOcr(
  file: File
): Promise<{ imageBase64: string; mimeType: string }> {
  const fallbackRead = () =>
    new Promise<{ imageBase64: string; mimeType: string }>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = result.indexOf(',');
        const rawBase64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
        const allowedMime = ['image/jpeg', 'image/png', 'image/webp'].includes(
          file.type.toLowerCase()
        )
          ? file.type.toLowerCase()
          : 'image/jpeg';
        if (!rawBase64) {
          reject(new Error('Could not read selected image.'));
          return;
        }
        resolve({ imageBase64: rawBase64, mimeType: allowedMime });
      };
      reader.onerror = () => reject(new Error('Failed to read image file.'));
      reader.readAsDataURL(file);
    });

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return fallbackRead();
  }

  return new Promise<{ imageBase64: string; mimeType: string }>((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 1400;
        const scale = Math.min(
          1,
          maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1)
        );
        const width = Math.max(1, Math.round((img.naturalWidth || 800) * scale));
        const height = Math.max(1, Math.round((img.naturalHeight || 600) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          void fallbackRead().then(resolve);
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        URL.revokeObjectURL(objectUrl);
        const commaIdx = dataUrl.indexOf(',');
        resolve({
          imageBase64: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
          mimeType: 'image/jpeg',
        });
      } catch {
        URL.revokeObjectURL(objectUrl);
        void fallbackRead().then(resolve);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      void fallbackRead().then(resolve);
    };
    img.src = objectUrl;
  });
}

const QUICK_AMOUNTS = [50_000, 100_000, 250_000, 500_000, 1_000_000];

const RECORDABLE_TYPES: TransactionType[] = [
  'CASH_IN',
  'CASH_OUT',
  'LIPA_CASHOUT',
  'MONEY_TRANSFER',
  'BANK_DEPOSIT',
  'BANK_WITHDRAWAL',
  'FLOAT_TRANSFER',
];

export const TransactionFormView: React.FC<TransactionFormViewProps> = ({
  user,
  branches,
  balancesByBranch,
  selectedBranchId,
  existingTransactions,
  initialType = 'CASH_IN',
  isOffline,
  onRecordTransaction,
  onScanSmsImage,
  onParseSmsTextAI,
  onSendDirectMessage,
  authFetch,
  onWakalaPosted,
  onDone,
}) => {
  const { lang, t } = useLanguage();
  const defaultBranchId =
    user.role === 'OWNER' && selectedBranchId && selectedBranchId !== 'ALL' && branches.some((b) => b.id === selectedBranchId)
      ? selectedBranchId
      : user.branchId || branches[0]?.id || '';
  const safeInitialType = RECORDABLE_TYPES.includes(initialType)
    ? initialType
    : 'CASH_IN';

  const [branchId, setBranchId] = useState(defaultBranchId);

  useEffect(() => {
    if (user.role === 'OWNER' && selectedBranchId && selectedBranchId !== 'ALL') {
      if (branches.some((b) => b.id === selectedBranchId)) {
        setBranchId(selectedBranchId);
      }
    }
  }, [user.role, selectedBranchId, branches]);

  useEffect(() => {
    setBranchId((prev) => {
      if (branches.some((b) => b.id === prev)) return prev;
      return user.branchId || branches[0]?.id || '';
    });
  }, [user.branchId, branches]);
  const [txType, setTxType] = useState<TransactionType>(safeInitialType);
  const [provider, setProvider] = useState<ProviderId>(
    isBankTransactionType(safeInitialType) ? 'CRDB' : 'M_PESA'
  );
  const [destinationProvider, setDestinationProvider] =
    useState<ProviderId>('CRDB');
  const [status, setStatus] = useState<'CONFIRMED' | 'PENDING' | 'FAILED'>(
    isOffline ? 'PENDING' : 'CONFIRMED'
  );
  const [amountInput, setAmountInput] = useState<string>('');
  const [lipaFeePercent, setLipaFeePercent] = useState<number>(5);
  const [payoutCashInput, setPayoutCashInput] = useState<string>('');
  const [commissionOverride, setCommissionOverride] = useState<string>('');
  const [reference, setReference] = useState<string>('');
  const [customerIdentifier, setCustomerIdentifier] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [successTx, setSuccessTx] = useState<Transaction | null>(null);
  const [receiptPhone, setReceiptPhone] = useState('');
  const [receiptEmail, setReceiptEmail] = useState('');
  const [receiptContactName, setReceiptContactName] = useState('');
  const [receiptSendState, setReceiptSendState] = useState<{
    busy: string | null;
    notice: { type: 'ok' | 'err'; text: string } | null;
  }>({ busy: null, notice: null });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showSmsModal, setShowSmsModal] = useState(false);
  const [smsRawInput, setSmsRawInput] = useState('');
  const [smsParseMsg, setSmsParseMsg] = useState<string | null>(null);
  const [smsScanError, setSmsScanError] = useState<string | null>(null);
  const [smsFraudWarning, setSmsFraudWarning] = useState<string | null>(null);
  const [isAiScanning, setIsAiScanning] = useState(false);
  const [isAiTextParsing, setIsAiTextParsing] = useState(false);
  const [autoDetectTxType, setAutoDetectTxType] = useState(false);
  const [suggestedTxType, setSuggestedTxType] = useState<{
    type: TransactionType;
    confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  } | null>(null);
  const [smsMissingRefHint, setSmsMissingRefHint] = useState(false);
  const [smsAiNote, setSmsAiNote] = useState<string | null>(null);
  const [showTxCalculator, setShowTxCalculator] = useState(false);

  // Live Wakala SMS Bridge Inbox (all 6 channels)
  const [wakalaInbox, setWakalaInbox] = useState<WakalaSmsInboxItem[]>([]);
  const [loadingWakalaInbox, setLoadingWakalaInbox] = useState(false);
  const [postingInboxId, setPostingInboxId] = useState<string | null>(null);
  const [inboxFeedback, setInboxFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const loadWakalaInbox = useCallback(async () => {
    if (!authFetch || isOffline || user.role === 'AUDITOR') return;
    setLoadingWakalaInbox(true);
    try {
      const res = await authFetch('/api/wakala/bridge-status?status=PENDING_REVIEW');
      if (res.ok) {
        const data = (await res.json()) as { inbox?: WakalaSmsInboxItem[] };
        setWakalaInbox(data.inbox || []);
      }
    } catch {
      // ignore transient poll error
    } finally {
      setLoadingWakalaInbox(false);
    }
  }, [authFetch, isOffline, user.role]);

  useEffect(() => {
    void loadWakalaInbox();
  }, [loadWakalaInbox]);

  const handlePrefillFromInbox = (item: WakalaSmsInboxItem) => {
    if (user.role === 'OWNER' && branches.some((b) => b.id === item.branchId)) {
      setBranchId(item.branchId);
    }
    setProvider(item.provider);
    setTxType(item.txType);
    setAmountInput(item.amountTzs > 0 ? String(item.amountTzs) : '');
    setCommissionOverride(item.commissionTzs > 0 ? String(item.commissionTzs) : '');
    setReference(item.reference || '');
    setCustomerIdentifier(item.customerIdentifier || '');
    setNotes(
      `Kutoka Wakala SMS (${item.receivedLine || item.senderLabel})`
    );
    setSmsParseMsg(
      t(
        `Fomu imejazwa kutoka Inbox ya Wakala (${PROVIDER_NAMES[item.provider]} · Ref ${item.reference || 'N/A'}). Hakiki kisha hifadhi.`,
        `Form filled from Wakala SMS Inbox (${PROVIDER_NAMES[item.provider]} · Ref ${item.reference || 'N/A'}). Verify and save.`
      )
    );
    setFormError(null);
  };

  const handleOneTapPostInbox = async (item: WakalaSmsInboxItem) => {
    if (!authFetch || isOffline) return;
    setPostingInboxId(item.id);
    setInboxFeedback(null);
    try {
      const res = await authFetch(`/api/wakala/sms-inbox/${item.id}/post`, {
        method: 'POST',
        body: JSON.stringify({ branchId: user.role === 'OWNER' ? item.branchId : branchId }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        tx?: Transaction;
        error?: string;
      };
      if (!res.ok || !data.tx) {
        setInboxFeedback({
          type: 'err',
          msg: data.error || t('Imeshindwa kurekodi muamala.', 'Failed to post transaction.'),
        });
        return;
      }
      setSuccessTx(data.tx);
      setInboxFeedback({
        type: 'ok',
        msg: t(
          `Muamala ${data.tx.reference} (${formatTzs(data.tx.amountTzs)}) umethibitishwa kwenye Ledger!`,
          `Transaction ${data.tx.reference} (${formatTzs(data.tx.amountTzs)}) recorded to Ledger!`
        ),
      });
      await loadWakalaInbox();
      onWakalaPosted?.();
    } finally {
      setPostingInboxId(null);
    }
  };

  const handleDismissInboxItem = async (id: string) => {
    if (!authFetch || isOffline) return;
    const res = await authFetch(`/api/wakala/sms-inbox/${id}/dismiss`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    if (res.ok) {
      await loadWakalaInbox();
    }
  };

  const applyExtractedSmsFields = (opts: {
    nextProvider: ProviderId | null;
    nextType: TransactionType | null;
    txTypeConfidence?: 'HIGH' | 'MEDIUM' | 'LOW';
    amountTzs: number | null;
    reference: string;
    customerIdentifier: string;
    senderLabel: string;
    isSuspiciousPersonalSender: boolean;
    suspiciousReason: string;
    sourceLabel: string;
    clearAiNote?: boolean;
  }) => {
    const resolvedProvider = opts.nextProvider || provider;
    const isBank = resolvedProvider === 'CRDB' || resolvedProvider === 'NMB';
    const typeConf = opts.txTypeConfidence || 'MEDIUM';

    let resolvedType = txType;
    let nextSuggestion: { type: TransactionType; confidence: 'HIGH' | 'MEDIUM' | 'LOW' } | null = null;

    if (autoDetectTxType && opts.nextType && typeConf !== 'LOW') {
      resolvedType = opts.nextType;
      if (!isProviderAllowedForType(resolvedProvider, resolvedType)) {
        resolvedType = isBank ? 'BANK_DEPOSIT' : 'CASH_IN';
      }
    } else {
      // Leave Cash In / Cash Out to the teller unless switching between Bank & Mobile requires a compatible type
      if (!isProviderAllowedForType(resolvedProvider, resolvedType)) {
        if (opts.nextType && isProviderAllowedForType(resolvedProvider, opts.nextType)) {
          resolvedType = opts.nextType;
        } else {
          resolvedType = isBank ? 'BANK_DEPOSIT' : 'CASH_IN';
        }
      } else if (
        opts.nextType &&
        opts.nextType !== resolvedType &&
        isProviderAllowedForType(resolvedProvider, opts.nextType) &&
        typeConf !== 'LOW'
      ) {
        nextSuggestion = { type: opts.nextType, confidence: typeConf };
      }
    }

    setProvider(resolvedProvider);
    setTxType(resolvedType);
    setSuggestedTxType(nextSuggestion);

    if (opts.amountTzs && opts.amountTzs > 0) {
      setAmountInput(String(opts.amountTzs));
    }
    const cleanRef = opts.reference ? opts.reference.trim().toUpperCase() : '';
    if (cleanRef) {
      setReference(cleanRef);
      setSmsMissingRefHint(false);
    } else {
      setSmsMissingRefHint(true);
    }
    if (opts.customerIdentifier) {
      setCustomerIdentifier(opts.customerIdentifier);
    }

    setSmsScanError(null);
    setFormError(null);
    if (opts.clearAiNote) {
      setSmsAiNote(null);
    }

    if (opts.isSuspiciousPersonalSender) {
      setSmsFraudWarning(
        opts.suspiciousReason ||
          t(
            `TAHADHARI YA UTAPELI: Ujumbe huu umetumwa na namba ya kawaida (${opts.senderLabel || '07/06'}) badala ya msimbo rasmi wa mtandao! USITOE PESA kabla ya kuhakiki salio lako la Float!`,
            `FRAUD WARNING: This SMS came from a personal number (${opts.senderLabel || '07/06'}) instead of an official network shortcode! Do NOT pay out cash before verifying your Float balance!`
          )
      );
    } else {
      setSmsFraudWarning(null);
    }

    const parts: string[] = [];
    parts.push(
      opts.nextProvider
        ? `${t('Mtandao', 'Network')}: ${PROVIDER_NAMES[resolvedProvider]}`
        : `${t('Mtandao (chagua)', 'Network (check)')}: ${PROVIDER_NAMES[resolvedProvider]}`
    );
    parts.push(
      opts.amountTzs && opts.amountTzs > 0
        ? `${t('Kiasi', 'Amount')}: TZS ${opts.amountTzs.toLocaleString('en-US')}`
        : t('Kiasi: haijapatikana', 'Amount: not found')
    );
    parts.push(
      cleanRef
        ? `Ref: ${cleanRef}`
        : t('Ref: haijapatikana (weka kwa mkono)', 'Ref: not found (enter manually)')
    );
    if (opts.customerIdentifier) {
      parts.push(`${t('Mteja', 'Customer')}: ${opts.customerIdentifier}`);
    }
    if (opts.senderLabel) {
      parts.push(`${t('Mtumaji', 'Sender')}: ${opts.senderLabel}`);
    }

    setSmsParseMsg(`${opts.sourceLabel} · ${parts.join(' · ')}`);
  };

  const handleParseSmsText = async (
    textToParse: string,
    sourceLabel = t('Usomaji wa haraka', 'Quick Parse')
  ) => {
    const clean = textToParse.trim();
    if (!clean) {
      setSmsScanError(
        t(
          'Hakuna maandishi ya SMS yaliyopatikana. Nakili (Copy) ujumbe wa muamala kisha ubandike hapa.',
          'No SMS text provided. Copy the transaction SMS and paste it here.'
        )
      );
      return false;
    }

    // 1. Instant local parsing (0ms, works offline too)
    const parsed = parseAgentSmsText(clean, provider, txType);
    applyExtractedSmsFields({
      nextProvider: parsed.provider,
      nextType: parsed.txType,
      txTypeConfidence: parsed.txTypeConfidence,
      amountTzs: parsed.amountTzs,
      reference: parsed.reference,
      customerIdentifier: parsed.customerIdentifier,
      senderLabel: parsed.senderLabel,
      isSuspiciousPersonalSender: parsed.isSuspiciousPersonalSender,
      suspiciousReason: parsed.suspiciousReason,
      sourceLabel,
      clearAiNote: true,
    });
    setShowSmsModal(false);
    setSmsRawInput('');

    // 2. Server-side Gemini AI refinement when online (improves network, dotted refs, principal vs balance/fee)
    if (!isOffline && onParseSmsTextAI) {
      setIsAiTextParsing(true);
      try {
        const aiRes = await onParseSmsTextAI(clean);
        if (aiRes.ok && aiRes.scan) {
          const scan = aiRes.scan;
          applyExtractedSmsFields({
            nextProvider: scan.provider === 'UNKNOWN' ? parsed.provider : scan.provider,
            nextType: scan.txType === 'UNKNOWN' ? parsed.txType : scan.txType,
            txTypeConfidence: scan.txTypeConfidence || parsed.txTypeConfidence,
            amountTzs: scan.amountTzs > 0 ? scan.amountTzs : parsed.amountTzs,
            reference: scan.reference || parsed.reference,
            customerIdentifier: scan.customerIdentifier || parsed.customerIdentifier,
            senderLabel: scan.senderLabel || parsed.senderLabel,
            isSuspiciousPersonalSender:
              scan.isSuspiciousPersonalSender || parsed.isSuspiciousPersonalSender,
            suspiciousReason: scan.suspiciousReason || parsed.suspiciousReason,
            sourceLabel: t(`AI Tambuzi (${scan.confidence})`, `AI Smart Fill (${scan.confidence})`),
            clearAiNote: true,
          });
        } else {
          setSmsAiNote(
            aiRes.error ||
              t(
                'AI haikupatikana kwa sasa — fomu imejazwa kwa usomaji wa haraka wa kifaa. Kagua mtandao na namba ya muamala.',
                'AI is currently unavailable — fields filled via quick local parser. Double-check network and reference.'
              )
          );
        }
      } finally {
        setIsAiTextParsing(false);
      }
    }
    return true;
  };

  const handleSmartClipboardPaste = async () => {
    setSmsScanError(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.clipboard ||
      typeof navigator.clipboard.readText !== 'function'
    ) {
      setShowSmsModal(true);
      return;
    }
    try {
      const clipText = await navigator.clipboard.readText();
      if (!clipText || !clipText.trim()) {
        setSmsScanError(
          t(
            'Clipboard ipo wazi. Nakili (Copy) SMS ya muamala kwanza au ubandike hapa chini.',
            'Clipboard is empty. Copy the transaction SMS first or paste it manually below.'
          )
        );
        setShowSmsModal(true);
        return;
      }
      void handleParseSmsText(clipText, t('Clipboard (haraka)', 'Clipboard (quick)'));
    } catch {
      setSmsScanError(
        t(
          'Ruhusa ya kusoma Clipboard haikutolewa. Bandika (Paste) SMS kwenye kisanduku hapa chini.',
          'Clipboard permission was declined. Paste the SMS inside the box below.'
        )
      );
      setShowSmsModal(true);
    }
  };

  const handleAiCameraScan = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setSmsScanError(null);
    setSmsFraudWarning(null);
    setSmsAiNote(null);

    if (!onScanSmsImage) {
      setSmsScanError(
        t(
          'Huduma ya AI Camera haijaunganishwa. Tumia Bandika SMS.',
          'AI Camera service is unavailable. Use Paste SMS instead.'
        )
      );
      return;
    }

    setIsAiScanning(true);
    try {
      const compressed = await compressImageForOcr(file);
      const res = await onScanSmsImage(compressed);
      if (!res.ok || !res.scan) {
        setSmsScanError(
          res.error ||
            t(
              'Imeshindwa kusoma picha ya SMS. Hakikisha mwanga upo vizuri na jaribu tena.',
              'Could not read SMS photo. Ensure clear focus and try again.'
            )
        );
        return;
      }

      const scan = res.scan;
      if (scan.rawText) {
        setSmsRawInput(scan.rawText);
      }

      applyExtractedSmsFields({
        nextProvider: scan.provider === 'UNKNOWN' ? null : scan.provider,
        nextType: scan.txType === 'UNKNOWN' ? null : scan.txType,
        txTypeConfidence: scan.txTypeConfidence || 'MEDIUM',
        amountTzs: scan.amountTzs > 0 ? scan.amountTzs : null,
        reference: scan.reference,
        customerIdentifier: scan.customerIdentifier,
        senderLabel: scan.senderLabel,
        isSuspiciousPersonalSender: scan.isSuspiciousPersonalSender,
        suspiciousReason: scan.suspiciousReason,
        sourceLabel: t(`AI Camera (${scan.confidence})`, `AI Camera (${scan.confidence})`),
        clearAiNote: true,
      });
      setShowSmsModal(false);
    } catch {
      setSmsScanError(
        t(
          'Imeshindwa kuchambua picha. Jaribu kupiga picha iliyo karibu au tumia Bandika SMS.',
          'Failed to process image. Try a closer shot or use Paste SMS.'
        )
      );
    } finally {
      setIsAiScanning(false);
    }
  };

  const handleParseSms = () => {
    void handleParseSmsText(smsRawInput, t('SMS (haraka)', 'SMS (quick)'));
  };

  const selectedBranch = useMemo(
    () => branches.find((b) => b.id === branchId) || branches[0],
    [branches, branchId]
  );
  const effectiveBranchId = selectedBranch?.id || '';
  const branchBal = selectedBranch ? balancesByBranch[selectedBranch.id] : undefined;
  const isFloatTransfer = txType === 'FLOAT_TRANSFER';
  const isLipaCashout = txType === 'LIPA_CASHOUT';

  const providerCashStats = useMemo(() => {
    const stats: Record<
      ProviderId,
      { netCashFlowTzs: number; cashInTzs: number; cashOutTzs: number; txCount: number }
    > = {
      M_PESA: { netCashFlowTzs: 0, cashInTzs: 0, cashOutTzs: 0, txCount: 0 },
      AIRTEL_MONEY: { netCashFlowTzs: 0, cashInTzs: 0, cashOutTzs: 0, txCount: 0 },
      YAS_TIGO_PESA: { netCashFlowTzs: 0, cashInTzs: 0, cashOutTzs: 0, txCount: 0 },
      HALOPESA: { netCashFlowTzs: 0, cashInTzs: 0, cashOutTzs: 0, txCount: 0 },
      CRDB: { netCashFlowTzs: 0, cashInTzs: 0, cashOutTzs: 0, txCount: 0 },
      NMB: { netCashFlowTzs: 0, cashInTzs: 0, cashOutTzs: 0, txCount: 0 },
    };
    if (!selectedBranch) return stats;
    const seen = new Set<string>();
    for (const tx of existingTransactions) {
      if (tx.branchId !== selectedBranch.id) continue;
      if (tx.status !== 'CONFIRMED' && tx.status !== 'REVERSED') continue;
      if (seen.has(tx.id) || seen.has(tx.idempotencyKey)) continue;
      seen.add(tx.id);
      seen.add(tx.idempotencyKey);
      const impact = getCashImpact(tx.type, tx.amountTzs, tx.reversedOriginalType, tx.payoutCashTzs);
      const bucket = stats[tx.provider];
      if (!bucket) continue;
      bucket.txCount += 1;
      bucket.netCashFlowTzs += impact;
      if (impact > 0) bucket.cashInTzs += impact;
      if (impact < 0) bucket.cashOutTzs += Math.abs(impact);
      if (
        tx.type === 'FLOAT_TRANSFER' &&
        tx.destinationProvider &&
        tx.destinationProvider !== tx.provider &&
        stats[tx.destinationProvider]
      ) {
        stats[tx.destinationProvider].txCount += 1;
      }
    }
    return stats;
  }, [existingTransactions, selectedBranch]);

  if (!selectedBranch) {
    return (
      <div className="max-w-xl mx-auto bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
        <h1 className="font-display text-lg font-bold text-royal-950">
          No Agency Branches Available
        </h1>
        <p className="text-sm text-slate-600">
          Please create an agency branch in the Branches section before recording Money Services transactions.
        </p>
        <button
          type="button"
          onClick={onDone}
          className="min-h-[42px] px-4 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer"
        >
          Back to Dashboard
        </button>
      </div>
    );
  }

  const effectiveStatus: 'CONFIRMED' | 'PENDING' | 'FAILED' = isOffline
    ? 'PENDING'
    : status;

  const parsedAmount = Math.max(0, Number(amountInput.replace(/,/g, '')) || 0);
  const defaultLipaFee =
    parsedAmount > 0 ? Math.max(0, Math.round((parsedAmount * lipaFeePercent) / 100)) : 0;
  const resolvedLipaPayoutCash = isLipaCashout
    ? payoutCashInput.trim() !== ''
      ? Math.max(0, Math.min(parsedAmount, Math.round(Number(payoutCashInput) || 0)))
      : commissionOverride.trim() !== ''
      ? Math.max(0, parsedAmount - Math.min(parsedAmount, Math.round(Number(commissionOverride) || 0)))
      : Math.max(0, parsedAmount - defaultLipaFee)
    : undefined;
  const suggestedCommission = isLipaCashout
    ? defaultLipaFee
    : estimateCommissionTzs(txType, provider, parsedAmount);
  const finalEstimatedCommission =
    isFloatTransfer
      ? 0
      : isLipaCashout && resolvedLipaPayoutCash !== undefined
      ? Math.max(0, parsedAmount - resolvedLipaPayoutCash)
      : commissionOverride.trim() !== ''
      ? Math.max(0, Number(commissionOverride) || 0)
      : suggestedCommission;

  const currentCash = branchBal?.currentCashTzs ?? 0;
  const currentSourceBal = branchBal?.providers[provider]?.currentBalanceTzs ?? 0;
  const currentDestBal =
    branchBal?.providers[destinationProvider]?.currentBalanceTzs ?? 0;

  const altersBalances = effectiveStatus === 'CONFIRMED';
  const cashDelta = altersBalances
    ? getCashImpact(txType, parsedAmount, undefined, resolvedLipaPayoutCash)
    : 0;
  const sourceDelta = altersBalances ? getFloatImpact(txType, parsedAmount) : 0;
  const destDelta = altersBalances && isFloatTransfer ? parsedAmount : 0;

  const projectedCash = currentCash + cashDelta;
  const projectedSourceBal = currentSourceBal + sourceDelta;
  const projectedDestBal = currentDestBal + destDelta;

  const txDirectionHint = (() => {
    switch (txType) {
      case 'CASH_IN':
      case 'BANK_DEPOSIT':
        return t(
          'Mteja anakupa Fedha Taslimu (Cash +), na Float ya mtandao/benki inapungua (-).',
          'Customer hands you Physical Cash (+), and network/bank float goes down (-).'
        );
      case 'CASH_OUT':
      case 'BANK_WITHDRAWAL':
        return t(
          'Unampa mteja Fedha Taslimu (Cash -), na Float ya mtandao/benki inaongezeka (+).',
          'You pay out Physical Cash (-), and network/bank float goes up (+).'
        );
      case 'LIPA_CASHOUT':
        return t(
          'Mteja analipa kwa Lipa Namba (+Gross), unampa Cash iliyokatwa ada (-Net), na makato ni Faida yako papo hapo!',
          'Customer pays your Lipa Namba (+Gross), you hand out Net Cash (-), and the fee is instant profit!'
        );
      case 'MONEY_TRANSFER':
        return t(
          'Unapokea Fedha Taslimu (Cash +), na Float ya mtandao inapungua (-).',
          'You receive Physical Cash (+), and mobile network float goes down (-).'
        );
      case 'FLOAT_TRANSFER':
        return t(
          'Mtaji unahama kutoka chanzo kwenda mtandao/benki lengwa. Fedha Taslimu haibadiliki (0).',
          'Liquidity moves from Source channel to Destination channel. Physical Cash stays unchanged (0).'
        );
      default:
        return '';
    }
  })();

  const duplicateDetected =
    reference.trim().length >= 3 &&
    isDuplicateTransaction(existingTransactions, reference, provider, effectiveBranchId);

  const handleTypeChange = (nextType: TransactionType) => {
    setTxType(nextType);
    setFormError(null);
    if (!isProviderAllowedForType(provider, nextType)) {
      setProvider(isBankTransactionType(nextType) ? 'CRDB' : 'M_PESA');
    }
    if (nextType === 'FLOAT_TRANSFER' && destinationProvider === provider) {
      setDestinationProvider(provider === 'CRDB' ? 'M_PESA' : 'CRDB');
    }
  };

  const handleSourceProviderChange = (nextPid: ProviderId) => {
    setProvider(nextPid);
    setFormError(null);
    if (isFloatTransfer && destinationProvider === nextPid) {
      const alt = ALL_PROVIDER_IDS.find((id) => id !== nextPid) || 'CRDB';
      setDestinationProvider(alt);
    }
  };

  const handleGenerateDemoRef = () => {
    const prefixMap: Record<ProviderId, string> = {
      M_PESA: 'MP',
      AIRTEL_MONEY: 'AIR',
      YAS_TIGO_PESA: 'YAS',
      HALOPESA: 'HLP',
      CRDB: 'CRDB',
      NMB: 'NMB',
    };
    const prefix = isFloatTransfer ? 'FTX' : prefixMap[provider];
    const num = Math.floor(100000 + Math.random() * 899999);
    setReference(`${prefix}${num}`);
    setFormError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSuccessTx(null);

    if (user.role === 'AUDITOR') {
      setFormError('Auditor accounts are strictly read-only.');
      return;
    }

    if (parsedAmount <= 0) {
      setFormError('Enter a valid transaction amount in TZS greater than 0.');
      return;
    }

    if (!isProviderAllowedForType(provider, txType)) {
      setFormError(
        `${TRANSACTION_TYPE_LABELS[txType]} must use a ${
          isBankTransactionType(txType)
            ? 'bank agency channel (CRDB or NMB)'
            : 'mobile money provider'
        }.`
      );
      return;
    }

    if (isFloatTransfer && destinationProvider === provider) {
      setFormError(
        'Source and destination channels must be different for a Provider/Bank transfer.'
      );
      return;
    }

    if (reference.trim().length < 4) {
      setFormError(
        'Transaction reference is required (at least 4 characters, e.g., MP904128).'
      );
      return;
    }

    if (
      containsSensitiveSecretPattern(reference) ||
      containsSensitiveSecretPattern(customerIdentifier) ||
      containsSensitiveSecretPattern(notes)
    ) {
      setFormError(
        'Security policy violation: Never enter mobile money PINs, bank passwords, or OTPs into any field.'
      );
      return;
    }

    if (altersBalances && projectedCash < 0) {
      setFormError(
        `Insufficient physical cash at ${selectedBranch.name}. Available: ${formatTzs(
          currentCash
        )}.`
      );
      return;
    }

    if (altersBalances && projectedSourceBal < 0) {
      setFormError(
        `Insufficient ${PROVIDER_NAMES[provider]} balance at ${selectedBranch.name}. Available: ${formatTzs(
          currentSourceBal
        )}.`
      );
      return;
    }

    if (isLipaCashout && (!resolvedLipaPayoutCash || resolvedLipaPayoutCash <= 0)) {
      setFormError(
        t(
          'Kiasi cha Cash unachompa mteja kwa Lipa Namba Cash-Out lazima kiwe kikubwa kuliko TZS 0.',
          'Cash payout to customer for Lipa Namba Cash-Out must be greater than TZS 0.'
        )
      );
      return;
    }

    setIsSubmitting(true);
    const res = await onRecordTransaction({
      branchId: effectiveBranchId,
      type: txType,
      provider,
      destinationProvider: isFloatTransfer ? destinationProvider : undefined,
      amountTzs: parsedAmount,
      payoutCashTzs: isLipaCashout ? resolvedLipaPayoutCash : undefined,
      estimatedCommissionTzs: finalEstimatedCommission,
      status: effectiveStatus,
      reference: reference.trim().toUpperCase(),
      customerIdentifier:
        customerIdentifier.trim() ||
        (isFloatTransfer ? 'Internal Liquidity Transfer' : 'Walk-in Customer'),
      notes: notes.trim(),
    });
    setIsSubmitting(false);

    if (!res.ok) {
      setFormError(res.error || 'Could not save transaction.');
      return;
    }

    if (res.tx) {
      const idLooksPhone = /^(\+?255|0)[67]\d{8}$/.test(
        res.tx.customerIdentifier.replace(/\s+/g, '')
      );
      setReceiptPhone(idLooksPhone ? res.tx.customerIdentifier.replace(/\s+/g, '') : '');
      setReceiptEmail('');
      setReceiptSendState({ busy: null, notice: null });
      setSuccessTx(res.tx);
      setAmountInput('');
      setPayoutCashInput('');
      setReference('');
      setCustomerIdentifier('');
      setNotes('');
      setCommissionOverride('');
      setSmsParseMsg(null);
      setSmsFraudWarning(null);
      setSmsScanError(null);
      setSmsAiNote(null);
      setSuggestedTxType(null);
      setSmsMissingRefHint(false);
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  };

  if (user.role === 'AUDITOR') {
    return (
      <div className="max-w-2xl mx-auto bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-3">
        <ShieldAlert className="w-8 h-8 text-royal-800 mx-auto" />
        <h1 className="font-display text-lg font-bold text-royal-950">
          Read-Only Auditor Access
        </h1>
        <p className="text-sm text-slate-600">
          Auditor accounts cannot create, edit, confirm, or reverse financial
          transactions.
        </p>
        <button
          type="button"
          onClick={onDone}
          className="min-h-[42px] px-4 py-2 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer"
        >
          Return to Dashboard
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-royal-950">
            Record Agency Transaction
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            Device {user.deviceId} · {user.name} ·{' '}
            {isOffline
              ? 'Offline Mode (stored locally as Pending Sync)'
              : 'Online Demo Backend'}
          </p>
        </div>

        <button
          type="button"
          onClick={onDone}
          className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
        >
          Back to Dashboard
        </button>
      </div>

      <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 flex items-start gap-3 text-xs text-royal-950">
        <ShieldAlert className="w-4 h-4 text-royal-800 shrink-0 mt-0.5" />
        <div>
          <strong>Zero-PIN Security Policy:</strong> Never record customer or
          agent mobile money PINs, CRDB/NMB passwords, or OTPs. Backend rules
          enforce branch permissions and reject sensitive credential strings.
        </div>
      </div>

      {smsFraudWarning && (
        <div
          role="alert"
          className="rounded-2xl border-2 border-red-500 bg-red-50 p-4 text-xs sm:text-sm text-red-950 flex items-start gap-3 shadow-sm"
        >
          <ShieldAlert className="w-6 h-6 text-red-600 shrink-0 mt-0.5" />
          <div className="space-y-1 flex-1">
            <div className="font-display font-extrabold text-red-700 uppercase tracking-wide">
              TAHADHARI YA UTAPELI (FAKE SMS ALERT)
            </div>
            <p className="font-semibold leading-relaxed">{smsFraudWarning}</p>
          </div>
          <button
            type="button"
            onClick={() => setSmsFraudWarning(null)}
            className="text-xs font-semibold text-red-700 hover:underline shrink-0 cursor-pointer"
          >
            Funga
          </button>
        </div>
      )}

      {smsScanError && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border border-red-200 p-3.5 text-xs font-semibold text-red-900 flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{smsScanError}</span>
          </div>
          <button
            type="button"
            onClick={() => setSmsScanError(null)}
            className="text-red-700 hover:underline shrink-0 cursor-pointer"
          >
            Funga
          </button>
        </div>
      )}

      {smsParseMsg && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 text-xs text-emerald-950 space-y-2">
          <div className="flex items-start justify-between gap-2 font-semibold">
            <div className="flex items-start gap-2">
              {isAiTextParsing ? (
                <Loader2 className="w-4 h-4 text-royal-800 shrink-0 mt-0.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              )}
              <div className="space-y-0.5">
                <div>{smsParseMsg}</div>
                {isAiTextParsing && (
                  <div className="text-[11px] font-medium text-royal-800">
                    {t(
                      'AI Tambuzi inahakiki mtandao, kiasi halisi na namba ya muamala...',
                      'AI is verifying the network, principal amount, and reference code...'
                    )}
                  </div>
                )}
                {smsAiNote && !isAiTextParsing && (
                  <div className="text-[11px] font-medium text-amber-800">{smsAiNote}</div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSmsParseMsg(null);
                setSmsAiNote(null);
                setSuggestedTxType(null);
                setSmsMissingRefHint(false);
              }}
              className="text-emerald-700 hover:underline shrink-0 cursor-pointer"
            >
              {t('Funga', 'Close')}
            </button>
          </div>

          {suggestedTxType && suggestedTxType.type !== txType && (
            <div className="pl-6 flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-slate-700">
                {t('Pendekezo la aina ya muamala:', 'Suggested type:')}{' '}
                <strong className="text-royal-950">
                  {getTxTypeLabel(suggestedTxType.type, lang)}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  handleTypeChange(suggestedTxType.type);
                  setSuggestedTxType(null);
                }}
                className="px-2.5 py-1 rounded-lg bg-royal-900 hover:bg-royal-800 text-white text-[11px] font-semibold cursor-pointer"
              >
                {t('Tumia', 'Apply')}
              </button>
              <button
                type="button"
                onClick={() => setSuggestedTxType(null)}
                className="text-[11px] text-slate-500 hover:underline cursor-pointer"
              >
                {t('Acha nilivyochagua', 'Keep mine')}
              </button>
            </div>
          )}

          {smsMissingRefHint && (
            <div className="pl-6 text-[11px] font-semibold text-amber-800">
              {t(
                'Kumbuka: Namba ya muamala (Ref) haikuonekana kwenye SMS — tafadhali ijaze mwenyewe kabla ya kuhifadhi.',
                'Note: No reference code was found in the SMS — please enter it manually before saving.'
              )}
            </div>
          )}

          <div className="text-[11px] text-emerald-800 pl-6">
            {t(
              'Kagua Mtumaji juu ya SMS ni Msimbo Rasmi (mfano M-PESA / Mixx by Yas / AirtelMoney / HaloPesa), siyo namba ya 07/06.',
              'Verify SMS Sender ID is an official network/bank shortcode, not a personal 07/06 phone number.'
            )}
          </div>
        </div>
      )}

      {authFetch && !isOffline && (wakalaInbox.length > 0 || inboxFeedback) && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50/80 p-4 space-y-3 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Inbox className="w-4 h-4 text-amber-700" />
              <h2 className="font-display text-sm font-bold text-royal-950">
                {t(
                  `SMS za Wakala Zilizopokelewa (${wakalaInbox.length} zinasubiri)`,
                  `Incoming Wakala SMS Queue (${wakalaInbox.length} pending)`
                )}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => void loadWakalaInbox()}
              className="min-h-[30px] px-2.5 rounded-lg bg-white border border-amber-200 text-[11px] font-semibold text-royal-950 inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${loadingWakalaInbox ? 'animate-spin' : ''}`} />
              <span>{t('Sasisha', 'Refresh')}</span>
            </button>
          </div>

          {inboxFeedback && (
            <div
              className={`rounded-lg px-3 py-2 text-xs font-semibold ${
                inboxFeedback.type === 'ok'
                  ? 'bg-emerald-100 text-emerald-900'
                  : 'bg-red-100 text-red-900'
              }`}
            >
              {inboxFeedback.msg}
            </div>
          )}

          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
            {wakalaInbox.map((item) => (
              <div
                key={item.id}
                className="rounded-xl bg-white border border-amber-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-royal-950">
                      {PROVIDER_NAMES[item.provider]}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-semibold text-slate-700">
                      {getTxTypeLabel(item.txType, lang)}
                    </span>
                    <span className="font-mono font-bold text-royal-900">
                      {formatTzs(item.amountTzs)}
                    </span>
                    {item.reference && (
                      <span className="font-mono text-[11px] text-slate-600">
                        Ref: {item.reference}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {item.customerIdentifier || 'Wakala'}
                    {item.receivedLine ? ` · SIM ${item.receivedLine}` : ''}
                    {item.errorNote ? ` · ${item.errorNote}` : ''}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handlePrefillFromInbox(item)}
                    className="min-h-[32px] px-2.5 rounded-lg border border-royal-900/20 bg-slate-50 hover:bg-slate-100 text-royal-950 text-[11px] font-semibold cursor-pointer"
                  >
                    {t('Jaza Fomu', 'Fill Form')}
                  </button>
                  <button
                    type="button"
                    disabled={postingInboxId === item.id}
                    onClick={() => void handleOneTapPostInbox(item)}
                    className="min-h-[32px] px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer"
                  >
                    {postingInboxId === item.id
                      ? t('Inarikodi...', 'Posting...')
                      : t('Kubali & Rekodi', 'Approve & Post')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDismissInboxItem(item.id)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 cursor-pointer"
                    title={t('Puuza', 'Ignore')}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-gradient-to-r from-royal-950 to-royal-900 rounded-2xl p-4 sm:p-5 text-white flex flex-col gap-4 shadow-md">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-400 text-royal-950 flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="font-display font-bold text-sm sm:text-base text-amber-300">
              {t(
                'Smart SMS Auto-Fill (AI Tambuzi)',
                'Smart SMS Auto-Fill (AI Enhanced)'
              )}
            </h2>
            <p className="text-xs text-blue-100/85 mt-0.5 leading-relaxed">
              {t(
                'Inatambua Mtandao (M-Pesa, Mixx/Yas, Airtel, HaloPesa, CRDB, NMB), Kiasi halisi (bila ada/salio) na Namba ya Muamala kiotomatiki. Cash In / Cash Out inabaki kwako isipokuwa ukiiwasha hapa chini.',
                'Automatically detects Network (M-Pesa, Mixx/Yas, Airtel, HaloPesa, CRDB, NMB), principal Amount (ignoring fee/balance), and Reference code. Cash In / Cash Out stays manual unless toggled on below.'
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleSmartClipboardPaste()}
            disabled={isAiScanning || isAiTextParsing}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-royal-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            {isAiTextParsing ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <ClipboardPaste className="w-4 h-4 shrink-0" />
            )}
            <span>
              {isAiTextParsing
                ? t('AI Inachambua SMS...', 'AI Parsing SMS...')
                : t('Bandika Haraka (Clipboard)', 'Quick Paste (Clipboard)')}
            </span>
          </button>

          <label
            className={`min-h-[42px] px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
              isAiScanning ? 'opacity-70 cursor-wait' : 'cursor-pointer'
            }`}
          >
            {isAiScanning ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0 text-amber-300" />
            ) : (
              <Camera className="w-4 h-4 shrink-0 text-amber-300" />
            )}
            <span>
              {isAiScanning
                ? t('AI Inasoma Picha...', 'AI Scanning Photo...')
                : t('Piga Picha / Scan SMS', 'Take Photo / Scan SMS')}
            </span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => void handleAiCameraScan(e)}
              disabled={isAiScanning}
            />
          </label>

          <button
            type="button"
            onClick={() => {
              setSmsScanError(null);
              setShowSmsModal(true);
            }}
            className="min-h-[42px] px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-blue-100 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <span>{t('Bandika Kwa Mkono', 'Paste Manually')}</span>
          </button>
        </div>

        <label className="inline-flex items-center gap-2 text-[11px] text-blue-100/90 cursor-pointer select-none self-start">
          <input
            type="checkbox"
            checked={autoDetectTxType}
            onChange={(e) => setAutoDetectTxType(e.target.checked)}
            className="rounded border-white/40 accent-amber-400"
          />
          <span>
            {t(
              'Tambua Cash In / Cash Out kiotomatiki (ikizimwa, mhudumu anachagua mwenyewe)',
              'Auto-select Cash In / Cash Out (when off, teller chooses manually)'
            )}
          </span>
        </label>
      </div>

      {showSmsModal && (
        <div className="fixed inset-0 z-50 bg-royal-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="font-display font-bold text-royal-950 text-base">
                {t('Bandika au Scan Ujumbe wa Muamala (SMS)', 'Paste or Scan Transaction SMS')}
              </h3>
              <button
                type="button"
                onClick={() => setShowSmsModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer text-xs"
              >
                {t('Funga', 'Close')}
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-slate-600">
                  {t(
                    'Bandika SMS nzima — AI itatambua mtandao, kiasi na namba ya muamala:',
                    'Paste the full SMS — AI extracts network, amount, and reference:'
                  )}
                </p>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-royal-900 text-xs font-semibold cursor-pointer border border-blue-200">
                  {isAiScanning ? (
                    <Loader2 className="w-4 h-4 animate-spin text-royal-800" />
                  ) : (
                    <Camera className="w-4 h-4 text-royal-800" />
                  )}
                  <span>
                    {isAiScanning
                      ? t('AI Inachambua Picha...', 'AI Scanning Photo...')
                      : t('Piga Picha / Scan SMS', 'Take Photo / Scan SMS')}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => void handleAiCameraScan(e)}
                    disabled={isAiScanning}
                  />
                </label>
              </div>
              <textarea
                rows={4}
                value={smsRawInput}
                onChange={(e) => setSmsRawInput(e.target.value)}
                autoFocus
                placeholder={t(
                  'Mfano: UA94K21LMN Imethibitishwa. Umepokea TZS 50,000 kutoka kwa 0762XXXXXX...',
                  'Example: CO241218.1930.H12345 Confirmed. You received TZS 50,000 from 0784XXXXXX...'
                )}
                className="w-full p-3 rounded-xl border border-slate-300 font-mono text-xs focus:ring-2 focus:ring-royal-900 focus:outline-hidden"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowSmsModal(false)}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={handleParseSms}
                disabled={isAiScanning || isAiTextParsing || !smsRawInput.trim()}
                className="min-h-[38px] px-5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-royal-950 text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{t('Chambua kwa AI & Jaza Fomu', 'Analyze with AI & Auto-Fill')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {successTx && (
        <SuccessNoticeBanner
          title="SUCCESSFUL"
          subtitle={`${PROVIDER_NAMES[successTx.provider]} · ${TRANSACTION_TYPE_LABELS[successTx.type]} (${successTx.reference})`}
          message={`${t('Muamala umehifadhiwa vizuri kwa kiasi cha', 'Transaction saved cleanly for')} ${formatTzs(successTx.amountTzs)}.`}
          onDismiss={() => setSuccessTx(null)}
          rightAction={
            <button
              type="button"
              onClick={onDone}
              className="min-h-[38px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer shrink-0"
            >
              Done / Dashboard
            </button>
          }
        >
          <div className="pt-3 border-t border-emerald-200/70 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-emerald-900">
                  {t('Tuma Risiti & Shukrani Moja kwa Moja:', 'Send Receipt & Thank-You Directly:')}
                </span>
                {receiptContactName && (
                  <span className="text-[11px] font-medium text-emerald-800 bg-white/80 border border-emerald-200 px-2 py-0.5 rounded-md">
                    {receiptContactName}
                  </span>
                )}
              </div>
              {authFetch && (
                <ContactPickerButton
                  authFetch={authFetch}
                  userRole={user.role}
                  label={t('Namba kwenye Contact', 'Pick from Contacts')}
                  onSelect={(c) => {
                    setReceiptContactName(c.name);
                    if (c.phone) setReceiptPhone(c.phone);
                    if (c.email) setReceiptEmail(c.email);
                    setReceiptSendState({ busy: null, notice: null });
                  }}
                />
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="tel"
                value={receiptPhone}
                onChange={(e) => setReceiptPhone(e.target.value)}
                placeholder="Simu ya mteja (07XX / 06XX)"
                className="h-9 px-3 rounded-lg border border-emerald-300 bg-white font-mono text-xs"
              />
              <input
                type="email"
                value={receiptEmail}
                onChange={(e) => setReceiptEmail(e.target.value)}
                placeholder="Email ya mteja (hiari)"
                className="h-9 px-3 rounded-lg border border-emerald-300 bg-white text-xs"
              />
            </div>
            {receiptSendState.notice && (
              <div
                className={`px-3 py-2 rounded-lg border font-medium ${
                  receiptSendState.notice.type === 'ok'
                    ? 'bg-white border-emerald-300 text-emerald-900'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {receiptSendState.notice.text}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { ch: 'WHATSAPP' as const, label: 'WhatsApp Picha', cls: 'bg-emerald-600 hover:bg-emerald-700 text-white' },
                  { ch: 'SMS' as const, label: 'SMS Direct (0613)', cls: 'bg-royal-900 hover:bg-royal-800 text-white' },
                  { ch: 'EMAIL' as const, label: 'Email Picha', cls: 'bg-blue-700 hover:bg-blue-800 text-white' },
                ]
              ).map((btn) => (
                <button
                  key={btn.ch}
                  type="button"
                  disabled={receiptSendState.busy !== null}
                  onClick={async () => {
                    if (!onSendDirectMessage) return;
                    const recipient =
                      btn.ch === 'EMAIL' ? receiptEmail.trim() : receiptPhone.trim();
                    if (!recipient) {
                      setReceiptSendState({
                        busy: null,
                        notice: {
                          type: 'err',
                          text:
                            btn.ch === 'EMAIL'
                              ? 'Weka email ya mteja kwanza.'
                              : 'Weka namba ya simu ya mteja kwanza.',
                        },
                      });
                      return;
                    }
                    setReceiptSendState({ busy: btn.ch, notice: null });
                    const body =
                      `AVALON MONEY RECEIPT\n` +
                      `Ref: ${successTx.reference}\n` +
                      `Aina: ${TRANSACTION_TYPE_LABELS[successTx.type]}\n` +
                      `Mtandao: ${PROVIDER_NAMES[successTx.provider]}\n` +
                      `Kiasi: ${formatTzs(successTx.amountTzs)}\n` +
                      `Hali: ${successTx.status}\n` +
                      `Asante kwa kufanya muamala na AVALON!`;
                    let mediaPayload:
                      | {
                          mediaBase64: string;
                          mediaMimeType: 'image/png';
                          mediaFileName: string;
                        }
                      | undefined;
                    if (btn.ch === 'WHATSAPP' || btn.ch === 'EMAIL') {
                      try {
                        const txBranch = branches.find((b) => b.id === successTx.branchId);
                        const media = await generateMoneyTxReceiptMedia({
                          tx: successTx,
                          branchName: txBranch?.name,
                          customerName: receiptContactName || undefined,
                        });
                        mediaPayload = {
                          mediaBase64: media.base64,
                          mediaMimeType: media.mimeType,
                          mediaFileName: media.fileName,
                        };
                      } catch {
                        // Fall back cleanly to text if Canvas is unavailable
                      }
                    }
                    const result = await onSendDirectMessage({
                      channel: btn.ch,
                      recipient,
                      subject: `AVALON Money Receipt - ${successTx.reference}`,
                      body,
                      relatedEntityType: 'MONEY_TX',
                      relatedEntityId: successTx.id,
                      messageKind: 'RECEIPT',
                      alsoQueueThankYou: true,
                      customerName: receiptContactName || successTx.customerIdentifier,
                      amountLabel: formatTzs(successTx.amountTzs),
                      receiptRef: successTx.reference,
                      ...mediaPayload,
                    });
                    setReceiptSendState({
                      busy: null,
                      notice: {
                        type: result.ok ? 'ok' : 'err',
                        text: result.notice,
                      },
                    });
                  }}
                  className={`min-h-[38px] px-3 py-1.5 rounded-xl font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ${btn.cls}`}
                >
                  <span>
                    {receiptSendState.busy === btn.ch ? 'Inatuma...' : btn.label}
                  </span>
                </button>
              ))}
              <button
                type="button"
                disabled={receiptSendState.busy !== null}
                onClick={async () => {
                  setReceiptSendState({ busy: 'SHARE', notice: null });
                  try {
                    const txBranch = branches.find((b) => b.id === successTx.branchId);
                    const media = await generateMoneyTxReceiptMedia({
                      tx: successTx,
                      branchName: txBranch?.name,
                      customerName: receiptContactName || undefined,
                    });
                    const outcome = await shareReceiptFileOrDownload(
                      media,
                      `Risiti ya AVALON · ${successTx.reference} (${formatTzs(successTx.amountTzs)})`
                    );
                    setReceiptSendState({
                      busy: null,
                      notice: {
                        type: 'ok',
                        text:
                          outcome === 'SHARED'
                            ? 'Picha ya risiti yenye Muhuri wa AVALON imetumwa kupitia Share.'
                            : `${media.fileName} imepakuliwa ikiwa na Muhuri wa AVALON.`,
                      },
                    });
                  } catch {
                    setReceiptSendState({
                      busy: null,
                      notice: { type: 'err', text: 'Imeshindwa kuandaa picha ya risiti.' },
                    });
                  }
                }}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-900 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>{receiptSendState.busy === 'SHARE' ? '...' : 'Shiriki Picha'}</span>
              </button>
              <button
                type="button"
                disabled={receiptSendState.busy !== null}
                onClick={async () => {
                  setReceiptSendState({ busy: 'DL', notice: null });
                  try {
                    const txBranch = branches.find((b) => b.id === successTx.branchId);
                    const media = await generateMoneyTxReceiptMedia({
                      tx: successTx,
                      branchName: txBranch?.name,
                      customerName: receiptContactName || undefined,
                    });
                    triggerDownloadBlob(media.blob, media.fileName);
                    setReceiptSendState({
                      busy: null,
                      notice: {
                        type: 'ok',
                        text: `${media.fileName} imepakuliwa ikiwa na Muhuri wa AVALON.`,
                      },
                    });
                  } catch {
                    setReceiptSendState({
                      busy: null,
                      notice: { type: 'err', text: 'Imeshindwa kupakua picha ya risiti.' },
                    });
                  }
                }}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-royal-950 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{receiptSendState.busy === 'DL' ? '...' : 'Pakua PNG'}</span>
              </button>
            </div>
          </div>
        </SuccessNoticeBanner>
      )}

      <form
        onSubmit={handleSubmit}
        className="grid grid-cols-1 lg:grid-cols-12 gap-6"
      >
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-6">
          {/* 1. Branch */}
          <div>
            <label
              htmlFor="tx-branch"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Operating Branch
            </label>
            {user.role === 'OWNER' ? (
              <select
                id="tx-branch"
                value={effectiveBranchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-royal-700"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.code}) — Cash:{' '}
                    {formatTzs(balancesByBranch[b.id]?.currentCashTzs ?? 0)}
                  </option>
                ))}
              </select>
            ) : (
              <div className="h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between text-sm font-medium text-slate-800">
                <span>{selectedBranch?.name}</span>
                <span className="text-xs font-mono text-slate-500">
                  {selectedBranch?.code} (Assigned)
                </span>
              </div>
            )}
          </div>

          {/* 2. Transaction Type (including Provider / Bank Float Transfer) */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="text-xs font-semibold text-slate-700">
                {t('Aina ya Muamala', 'Transaction Type')}
              </span>
              {txDirectionHint && (
                <span className="text-[11px] font-medium text-royal-800">
                  {txDirectionHint}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {RECORDABLE_TYPES.map((typeKey) => {
                const active = txType === typeKey;
                return (
                  <button
                    key={typeKey}
                    type="button"
                    onClick={() => handleTypeChange(typeKey)}
                    className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-royal-900 border-royal-900 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:border-royal-700'
                    }`}
                  >
                    {getTxTypeLabel(typeKey, lang)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Source Channel Selector — Self-contained Float & Cash in Hand per Network */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="text-xs font-semibold text-slate-700">
                {isFloatTransfer
                  ? t('Chagua Chanzo (Punguza Float / Benki)', 'Source Channel (Debit Float / Bank)')
                  : isBankTransactionType(txType)
                  ? t('Chagua Benki ya Wakala (CRDB / NMB)', 'Bank Agency Channel (CRDB / NMB)')
                  : t('Chagua Mtandao (Float & Cash in Hand)', 'Mobile Money Provider (Float & Cash in Hand)')}
              </span>
              <span className="text-[11px] text-slate-500">
                {t('Kila mtandao unaonyesha Float na Cash Mkononi', 'Each channel shows Float & Cash in Hand')}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {PROVIDERS.map((p) => {
                const allowed = isProviderAllowedForType(p.id, txType);
                const active = provider === p.id;
                const avail =
                  branchBal?.providers[p.id]?.currentBalanceTzs ?? 0;
                const pCashStat = providerCashStats[p.id];
                const showDraftImpact = active && parsedAmount > 0 && altersBalances;

                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={!allowed}
                    onClick={() => handleSourceProviderChange(p.id)}
                    className={`p-3 rounded-xl border text-left transition-colors space-y-1.5 ${
                      !allowed
                        ? 'opacity-40 cursor-not-allowed border-slate-200 bg-slate-50'
                        : active
                        ? 'border-royal-800 bg-blue-50/70 ring-2 ring-royal-800 cursor-pointer'
                        : 'border-slate-200 bg-white hover:border-slate-300 cursor-pointer'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-royal-950 flex items-center gap-1.5">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${p.accentBg}`} />
                        <span>{p.name}</span>
                      </span>
                      <span className="text-[10px] text-slate-500 font-medium">
                        {p.category === 'BANK_AGENCY' ? 'Bank' : 'Mobile'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-100">
                      <span className="text-slate-500">{t('Float Sasa:', 'Float Now:')}</span>
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          avail < 0 ? 'text-red-700' : 'text-royal-950'
                        }`}
                      >
                        {formatTzs(avail)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-500">
                        {t('Cash Mkononi:', 'Cash in Hand:')}
                      </span>
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          currentCash < 0 ? 'text-red-700' : 'text-emerald-800'
                        }`}
                      >
                        {formatTzs(currentCash)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-slate-500 pt-0.5">
                      <span>{t('Cash ya Miamala:', 'Channel Cash Flow:')}</span>
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          pCashStat.netCashFlowTzs > 0
                            ? 'text-emerald-700'
                            : pCashStat.netCashFlowTzs < 0
                            ? 'text-amber-700'
                            : 'text-slate-500'
                        }`}
                      >
                        {pCashStat.netCashFlowTzs > 0
                          ? `+${formatTzs(pCashStat.netCashFlowTzs)}`
                          : formatTzs(pCashStat.netCashFlowTzs)}
                      </span>
                    </div>

                    {showDraftImpact && (
                      <div className="pt-1 border-t border-royal-200/70 text-[10px] font-mono text-royal-800 flex items-center justify-between">
                        <span>{t('Baada ya huu:', 'After submit:')}</span>
                        <span className="font-bold">
                          {formatTzs(projectedSourceBal, true)}
                        </span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3b. Destination Channel Selector for Provider / Bank Transfer */}
          {isFloatTransfer && (
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-slate-700">
                  Destination Channel (Credit Float / Bank)
                </span>
                <span className="text-[11px] text-royal-800 font-medium inline-flex items-center gap-1">
                  <span>{PROVIDER_NAMES[provider]}</span>
                  <ArrowRight className="w-3 h-3" />
                  <span>{PROVIDER_NAMES[destinationProvider]}</span>
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {PROVIDERS.map((p) => {
                  const isSameAsSource = p.id === provider;
                  const active = destinationProvider === p.id;
                  const avail =
                    branchBal?.providers[p.id]?.currentBalanceTzs ?? 0;
                  const showDestPreview = active && parsedAmount > 0 && altersBalances;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={isSameAsSource}
                      onClick={() => {
                        setDestinationProvider(p.id);
                        setFormError(null);
                      }}
                      className={`p-3 rounded-xl border text-left transition-colors space-y-1.5 ${
                        isSameAsSource
                          ? 'opacity-40 cursor-not-allowed border-slate-200 bg-slate-50'
                          : active
                          ? 'border-amber-500 bg-amber-50/70 ring-2 ring-amber-500 cursor-pointer'
                          : 'border-slate-200 bg-white hover:border-slate-300 cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold text-royal-950 flex items-center gap-1.5">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${p.accentBg}`} />
                          <span>{p.name}</span>
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {p.category === 'BANK_AGENCY' ? 'Bank' : 'Mobile'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-100">
                        <span className="text-slate-500">{t('Float Sasa:', 'Float Now:')}</span>
                        <span className="font-mono font-bold text-royal-950 tabular-nums">
                          {formatTzs(avail)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-500">{t('Cash Mkononi:', 'Cash in Hand:')}</span>
                        <span className="font-mono font-semibold text-emerald-800 tabular-nums">
                          {formatTzs(currentCash)}
                        </span>
                      </div>
                      {showDestPreview && (
                        <div className="pt-1 border-t border-amber-200/70 text-[10px] font-mono text-amber-900 flex items-center justify-between">
                          <span>{t('Baada ya huu:', 'After submit:')}</span>
                          <span className="font-bold">
                            {formatTzs(projectedDestBal, true)}
                          </span>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 4. Transaction Status */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-slate-700">
                Settlement / Verification Status
              </span>
              {isOffline && (
                <span className="text-[11px] font-semibold text-amber-800">
                  Offline mode saves as Pending Sync
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'CONFIRMED', label: 'Confirmed' },
                  { id: 'PENDING', label: 'Pending' },
                  { id: 'FAILED', label: 'Failed' },
                ] as Array<{
                  id: 'CONFIRMED' | 'PENDING' | 'FAILED';
                  label: string;
                }>
              ).map((opt) => {
                const disabled = isOffline && opt.id === 'CONFIRMED';
                const active = effectiveStatus === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => setStatus(opt.id)}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold transition-colors ${
                      disabled
                        ? 'opacity-40 cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400'
                        : active
                        ? opt.id === 'CONFIRMED'
                          ? 'bg-emerald-700 border-emerald-700 text-white cursor-pointer'
                          : opt.id === 'PENDING'
                          ? 'bg-amber-500 border-amber-500 text-royal-950 cursor-pointer'
                          : 'bg-red-700 border-red-700 text-white cursor-pointer'
                        : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 cursor-pointer'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5. Amount */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="tx-amount"
                className="block text-xs font-semibold text-slate-700"
              >
                {isLipaCashout
                  ? t('Kiasi Alicholipa Kwenye Lipa Namba (Gross TZS)', 'Amount Paid to Lipa Namba (Gross TZS)')
                  : 'Amount (TZS)'}
              </label>
              <button
                type="button"
                onClick={() => setShowTxCalculator(true)}
                className="min-h-[32px] px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-royal-950 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Calculator className="w-3.5 h-3.5 text-royal-900 shrink-0" />
                <span>{t('Kokotoa Muamala & Chenji', 'Pro Calculator')}</span>
              </button>
            </div>
            <input
              id="tx-amount"
              type="number"
              min="100"
              step="100"
              inputMode="numeric"
              value={amountInput}
              onChange={(e) => {
                setAmountInput(e.target.value);
                if (isLipaCashout) {
                  setPayoutCashInput('');
                  setCommissionOverride('');
                }
              }}
              className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white font-mono text-lg font-bold text-royal-950 tabular-nums focus:outline-none focus:ring-2 focus:ring-royal-700"
              placeholder={isLipaCashout ? 'e.g. 10000' : 'e.g. 250000'}
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(isLipaCashout ? [10_000, 20_000, 50_000, 100_000, 200_000] : QUICK_AMOUNTS).map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => {
                    setAmountInput(String(amt));
                    if (isLipaCashout) {
                      setPayoutCashInput('');
                      setCommissionOverride('');
                    }
                  }}
                  className="min-h-[44px] px-3 py-2 rounded-xl bg-slate-100 hover:bg-amber-100 text-slate-800 font-mono text-xs font-semibold transition-colors cursor-pointer inline-flex items-center"
                >
                  {formatTzs(amt, true)}
                </button>
              ))}
            </div>
          </div>

          {isLipaCashout && (
            <div className="rounded-2xl border-2 border-amber-300 bg-amber-50/70 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-xs sm:text-sm font-bold text-royal-950">
                    {t('Hesabu ya Lipa Namba Cash-Out (Maokoto Papo Hapo)', 'Lipa Namba Cash-Out Split (Instant Profit)')}
                  </h3>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    {t(
                      'Mfano: Mteja akituma 10,000 kwa Lipa Namba (5% makato), anapewa Cash 9,500 na Faida ya TZS 500 inarekodiwa moja kwa moja.',
                      'Example: Customer sends 10,000 to Lipa Namba (5% fee), gets 9,500 Cash, and 500 TZS instant profit is recorded.'
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  {[3, 5, 7, 10].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => {
                        setLipaFeePercent(pct);
                        setPayoutCashInput('');
                        setCommissionOverride('');
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer border ${
                        lipaFeePercent === pct && payoutCashInput === '' && commissionOverride === ''
                          ? 'bg-royal-900 text-white border-royal-900'
                          : 'bg-white text-slate-700 border-amber-300 hover:bg-amber-100'
                      }`}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {t('Cash Unayompa Mteja Mkononi (Net TZS)', 'Net Cash Handed to Customer (TZS)')}
                  </label>
                  <input
                    type="number"
                    min="0"
                    max={parsedAmount || undefined}
                    inputMode="numeric"
                    value={payoutCashInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPayoutCashInput(val);
                      const num = Math.max(0, Math.min(parsedAmount, Math.round(Number(val) || 0)));
                      if (val.trim() !== '' && parsedAmount > 0) {
                        setCommissionOverride(String(Math.max(0, parsedAmount - num)));
                      } else {
                        setCommissionOverride('');
                      }
                    }}
                    placeholder={String(resolvedLipaPayoutCash ?? 0)}
                    className="w-full h-10 px-3 rounded-xl border border-amber-300 bg-white font-mono text-sm font-bold text-royal-950 tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-emerald-900 mb-1">
                    {t('Makato / Faida Yetu (Maokoto TZS)', 'Our Fee / Instant Profit (TZS)')}
                  </label>
                  <input
                    type="number"
                    min="0"
                    max={parsedAmount || undefined}
                    inputMode="numeric"
                    value={commissionOverride}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCommissionOverride(val);
                      const feeNum = Math.max(0, Math.min(parsedAmount, Math.round(Number(val) || 0)));
                      if (val.trim() !== '' && parsedAmount > 0) {
                        setPayoutCashInput(String(Math.max(0, parsedAmount - feeNum)));
                      } else {
                        setPayoutCashInput('');
                      }
                    }}
                    placeholder={String(finalEstimatedCommission)}
                    className="w-full h-10 px-3 rounded-xl border border-emerald-300 bg-white font-mono text-sm font-bold text-emerald-800 tabular-nums"
                  />
                </div>
              </div>

              {parsedAmount > 0 && (
                <div className="rounded-xl bg-white border border-amber-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                  <span className="text-slate-700">
                    Lipa In: <strong>+{formatTzs(parsedAmount)}</strong>
                  </span>
                  <span className="text-red-700">
                    Cash Out: <strong>-{formatTzs(resolvedLipaPayoutCash ?? 0)}</strong>
                  </span>
                  <span className="text-emerald-700 font-bold">
                    {t('Faida Halisi', 'Instant Profit')}: +{formatTzs(finalEstimatedCommission)}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* 6. Reference & Estimated Commission */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="tx-reference"
                  className="text-xs font-semibold text-slate-700"
                >
                  Transaction Reference *
                </label>
                <button
                  type="button"
                  onClick={handleGenerateDemoRef}
                  className="text-[11px] font-semibold text-royal-800 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Demo Ref</span>
                </button>
              </div>
              <input
                id="tx-reference"
                type="text"
                required
                value={reference}
                onChange={(e) => {
                  setReference(e.target.value);
                  if (e.target.value.trim()) setSmsMissingRefHint(false);
                }}
                className={`w-full h-11 px-3.5 rounded-xl border font-mono text-sm uppercase focus:outline-none focus:ring-2 ${
                  duplicateDetected
                    ? 'border-red-400 bg-red-50 focus:ring-red-500 text-red-900'
                    : smsMissingRefHint
                    ? 'border-amber-400 bg-amber-50 focus:ring-amber-500 text-royal-950'
                    : 'border-slate-300 bg-white focus:ring-royal-700 text-slate-900'
                }`}
                placeholder="e.g. UA94K21LMN / CO241218.1930.H12345"
              />
              {duplicateDetected && (
                <p className="mt-1 text-xs text-red-700 font-medium">
                  Duplicate reference detected for {PROVIDER_NAMES[provider]}.
                  Backend rejects duplicate references.
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="tx-commission"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Estimated Commission (Unconfirmed · TZS)
              </label>
              <input
                id="tx-commission"
                type="number"
                min="0"
                inputMode="numeric"
                disabled={isFloatTransfer}
                value={isFloatTransfer ? '0' : commissionOverride}
                onChange={(e) => setCommissionOverride(e.target.value)}
                className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white disabled:bg-slate-50 font-mono text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-royal-700"
                placeholder={`Auto est: ${suggestedCommission.toLocaleString(
                  'en-US'
                )}`}
              />
              <p className="mt-1 text-[11px] text-slate-500">
                {isFloatTransfer
                  ? 'Internal float/bank transfers earn TZS 0 commission'
                  : 'Estimate only — excluded from balances & confirmed profit'}
              </p>
            </div>
          </div>

          {/* 7. Customer & Notes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="tx-customer"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                {isFloatTransfer
                  ? 'Settlement Account / Memo'
                  : 'Customer Phone or Masked Account'}
              </label>
              <input
                id="tx-customer"
                type="text"
                value={customerIdentifier}
                onChange={(e) => setCustomerIdentifier(e.target.value)}
                className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-royal-700"
                placeholder={
                  isFloatTransfer
                    ? 'Internal Agency Liquidity Sweep'
                    : '+255 7XX ••• XXX or Acct •••• 1234'
                }
              />
            </div>

            <div>
              <label
                htmlFor="tx-notes"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Teller Notes (Optional)
              </label>
              <input
                id="tx-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-royal-700"
                placeholder="Merchant deposit, ID verified, etc."
              />
            </div>
          </div>

          {formError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={duplicateDetected || isSubmitting}
            className="w-full min-h-[50px] rounded-xl bg-royal-900 hover:bg-royal-800 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            {isOffline && <WifiOff className="w-4 h-4 text-amber-300" />}
            <span>
              {isSubmitting
                ? 'Validating & Posting...'
                : isOffline
                ? 'Save Locally (Pending Sync)'
                : effectiveStatus === 'CONFIRMED'
                ? 'Confirm & Update Ledger Balances'
                : effectiveStatus === 'PENDING'
                ? 'Record as Pending (No Balance Change)'
                : 'Log Failed Attempt (No Balance Change)'}
            </span>
          </button>
        </div>

        {/* Live Balance Impact Preview + Full Physical Cash & All-Network Float Table */}
        <aside className="lg:col-span-4 space-y-4">
          <div className="bg-royal-950 text-white rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-amber-300 uppercase tracking-wider">
                {t('Hesabu ya Muamala Huu', 'Transaction Math Preview')}
              </span>
              <span className="text-[11px] font-mono text-blue-200">
                {selectedBranch?.code}
              </span>
            </div>

            {!altersBalances && (
              <div className="rounded-xl bg-amber-400/15 border border-amber-300/30 px-3 py-2 text-xs text-amber-200">
                {t(
                  `Hali ya ${effectiveStatus} haibadilishi Fedha Taslimu wala Float.`,
                  `${effectiveStatus} transactions do not alter Physical Cash or Floats.`
                )}
              </div>
            )}

            <div className="space-y-3 text-xs">
              {parsedAmount > 0 && altersBalances && (
                <div className="rounded-lg bg-amber-400/15 border border-amber-300/30 px-2.5 py-1.5 text-[11px] text-amber-200 font-medium">
                  {t(
                    'Makadirio tu kabla ya kubonyeza Confirm (haijahifadhiwa bado).',
                    'Live preview only — balances update after you click Confirm.'
                  )}
                </div>
              )}

              {/* Physical Cash Card */}
              <div className="rounded-xl bg-white/5 border border-white/10 p-3 space-y-1.5">
                <div className="flex items-center justify-between font-semibold text-amber-300">
                  <span>{t('Fedha Taslimu (Physical Cash)', 'Physical Cash')}</span>
                  {cashDelta !== 0 && (
                    <span className={`font-mono ${cashDelta > 0 ? 'text-emerald-300' : 'text-red-300'}`}>
                      {cashDelta > 0 ? `+${formatTzs(cashDelta)}` : formatTzs(cashDelta)}
                    </span>
                  )}
                </div>
                <div className="flex justify-between text-blue-200/80">
                  <span>{t('Salio la Sasa:', 'Current Balance:')}</span>
                  <span className="font-mono tabular-nums">{formatTzs(currentCash)}</span>
                </div>
                {parsedAmount > 0 && altersBalances && (
                  <div className="flex justify-between font-bold text-sm pt-1 border-t border-white/10">
                    <span>{t('Baada ya Huu:', 'After Submit:')}</span>
                    <span className={`font-mono tabular-nums ${projectedCash < 0 ? 'text-red-300' : 'text-white'}`}>
                      {formatTzs(projectedCash)}
                    </span>
                  </div>
                )}
              </div>

              {/* Source Network Card */}
              <div className="rounded-xl bg-white/5 border border-white/10 p-3 space-y-1.5">
                <div className="flex items-center justify-between font-semibold text-amber-300">
                  <span>
                    {isFloatTransfer
                      ? t(`Chanzo: ${PROVIDER_NAMES[provider]}`, `Source: ${PROVIDER_NAMES[provider]}`)
                      : `${PROVIDER_NAMES[provider]} Float`}
                  </span>
                  {sourceDelta !== 0 && (
                    <span className={`font-mono ${sourceDelta > 0 ? 'text-emerald-300' : 'text-red-300'}`}>
                      {sourceDelta > 0 ? `+${formatTzs(sourceDelta)}` : formatTzs(sourceDelta)}
                    </span>
                  )}
                </div>
                <div className="flex justify-between text-blue-200/80">
                  <span>{t('Salio la Sasa:', 'Current Float:')}</span>
                  <span className="font-mono tabular-nums">{formatTzs(currentSourceBal)}</span>
                </div>
                {parsedAmount > 0 && altersBalances && (
                  <div className="flex justify-between font-bold text-sm pt-1 border-t border-white/10">
                    <span>{t('Baada ya Huu:', 'After Submit:')}</span>
                    <span className={`font-mono tabular-nums ${projectedSourceBal < 0 ? 'text-red-300' : 'text-amber-300'}`}>
                      {formatTzs(projectedSourceBal)}
                    </span>
                  </div>
                )}
              </div>

              {isFloatTransfer && (
                <div className="rounded-xl bg-white/5 border border-white/10 p-3 space-y-1.5">
                  <div className="flex items-center justify-between font-semibold text-emerald-300">
                    <span>{t(`Lengwa: ${PROVIDER_NAMES[destinationProvider]}`, `Dest: ${PROVIDER_NAMES[destinationProvider]}`)}</span>
                    {destDelta !== 0 && (
                      <span className="font-mono text-emerald-300">
                        +{formatTzs(destDelta)}
                      </span>
                    )}
                  </div>
                  <div className="flex justify-between text-blue-200/80">
                    <span>{t('Salio la Sasa:', 'Current Float:')}</span>
                    <span className="font-mono tabular-nums">{formatTzs(currentDestBal)}</span>
                  </div>
                  {parsedAmount > 0 && altersBalances && (
                    <div className="flex justify-between font-bold text-sm pt-1 border-t border-white/10">
                      <span>{t('Baada ya Huu:', 'After Submit:')}</span>
                      <span className="font-mono tabular-nums text-emerald-300">
                        {formatTzs(projectedDestBal)}
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div className="pt-1">
                <div className="text-[11px] text-blue-200/80">
                  {t('Kamisheni Kadiriwa (Haichanganywi na Float)', 'Estimated Commission (Unconfirmed)')}
                </div>
                <div className="mt-0.5 font-mono font-bold text-base text-amber-300 tabular-nums">
                  {formatTzs(finalEstimatedCommission)}
                </div>
              </div>
            </div>
          </div>

          {/* All Networks + Physical Cash Actual Saved Ledger Breakdown */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <span className="font-display font-bold text-sm text-royal-950">
                {t('Salio Halisi Sasa (Cash & Mitandao)', 'Current Saved Balances (Cash & Channels)')}
              </span>
              <span className="font-mono text-[11px] font-semibold text-royal-800">
                {selectedBranch?.name}
              </span>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between p-2.5 rounded-xl bg-amber-50 border border-amber-200 font-semibold text-royal-950">
                <span>{t('Cash in Hand ya Tawi (Physical Cash)', 'Branch Physical Cash in Hand')}</span>
                <span className="font-mono tabular-nums">
                  {formatTzs(currentCash)}
                </span>
              </div>

              {PROVIDERS.map((p) => {
                const cur = branchBal?.providers[p.id]?.currentBalanceTzs ?? 0;
                const proj =
                  p.id === provider
                    ? projectedSourceBal
                    : isFloatTransfer && p.id === destinationProvider
                    ? projectedDestBal
                    : cur;
                const hasPreviewChange = parsedAmount > 0 && altersBalances && proj !== cur;
                const pCashStat = providerCashStats[p.id];

                return (
                  <div
                    key={p.id}
                    className={`p-2.5 rounded-xl border space-y-1 ${
                      p.id === provider
                        ? 'border-royal-300 bg-blue-50/70'
                        : 'border-slate-100 bg-slate-50/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0 font-bold text-royal-950">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${p.accentBg}`} />
                        <span className="truncate">{p.name}</span>
                      </div>
                      <span className="text-[10px] font-mono text-slate-500">
                        {pCashStat.txCount} {t('miamala', 'txns')}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-600">{t('Float Iliyopo Sasa:', 'Current Float:')}</span>
                      <span className={`font-mono font-bold tabular-nums ${cur < 0 ? 'text-red-700' : 'text-royal-950'}`}>
                        {formatTzs(cur)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-600">{t('Cash in Hand:', 'Cash in Hand:')}</span>
                      <span className={`font-mono font-semibold tabular-nums ${currentCash < 0 ? 'text-red-700' : 'text-emerald-800'}`}>
                        {formatTzs(currentCash)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-slate-500">
                      <span>{t(`Mtiririko Cash (${p.shortName}):`, `${p.shortName} Net Cash:`)}</span>
                      <span className="font-mono tabular-nums">
                        {pCashStat.netCashFlowTzs > 0
                          ? `+${formatTzs(pCashStat.netCashFlowTzs)}`
                          : formatTzs(pCashStat.netCashFlowTzs)}
                      </span>
                    </div>

                    {hasPreviewChange && (
                      <div className="text-[10px] text-royal-800 font-mono text-right pt-0.5 border-t border-royal-100">
                        {t('Kadirio baada ya kuthibitisha', 'Preview after confirm')}: {formatTzs(proj)}
                      </div>
                    )}
                  </div>
                );
              })}

              <div className="flex items-center justify-between pt-2 mt-1 border-t border-slate-200 font-bold text-royal-950">
                <span>{t('Mtaji Wote (Cash + Float)', 'Total Liquidity (Cash + Float)')}</span>
                <span className="font-mono tabular-nums">
                  {formatTzs(currentCash + ALL_PROVIDER_IDS.reduce((s, pid) => {
                    return s + (branchBal?.providers[pid]?.currentBalanceTzs ?? 0);
                  }, 0))}
                </span>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 text-xs text-slate-600 space-y-2">
            <div className="font-semibold text-royal-950">
              Immutable Audit &amp; Reversal Policy
            </div>
            <p className="leading-relaxed">
              Confirmed transactions are protected against permanent deletion.
              If a correction is ever required, authorized Managers or the Owner
              issue a linked Reversal Entry preserving the full audit history.
            </p>
          </div>
        </aside>
      </form>

      <AvalonSmartCalculatorModal
        isOpen={showTxCalculator}
        onClose={() => setShowTxCalculator(false)}
        initialTab="MIAMALA"
        initialAmount={parsedAmount > 0 ? parsedAmount : undefined}
        initialTxType={txType}
        initialProvider={provider}
        expectedCashTzs={currentCash}
        applyButtonLabel={t('Weka Kiasi Kwenye Fomu', 'Apply to Transaction')}
        onApplyAmount={(amt, ctx) => {
          setAmountInput(String(amt));
          if (isLipaCashout && ctx?.netCashTzs && ctx.netCashTzs > 0) {
            setPayoutCashInput(String(ctx.netCashTzs));
          }
          if (typeof ctx?.feeTzs === 'number' && ctx.feeTzs > 0) {
            setCommissionOverride(String(ctx.feeTzs));
          }
        }}
      />
    </div>
  );
};
