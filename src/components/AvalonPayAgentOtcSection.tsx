import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  History,
  KeyRound,
  Loader2,
  Lock,
  Search,
  ShieldCheck,
  Undo2,
} from 'lucide-react';
import { formatTzs } from '../utils/formatters.ts';

export interface AgentOtcTransferItem {
  id: string;
  refCode: string;
  senderAgentId: string;
  senderAgentCode: string;
  senderBusinessName: string;
  senderName: string;
  receiverName: string;
  receiverPhone: string;
  receiverIdNumber: string;
  amountTzs: number;
  feeTzs: number;
  senderDebitTzs: number;
  senderCommissionTzs: number;
  receiverCommissionTzs: number;
  pinAttempts: number;
  status: 'PENDING' | 'PAID_OUT' | 'LOCKED' | 'CANCELLED';
  isTrial: boolean;
  receivingAgentCode: string | null;
  receivingBusinessName: string | null;
  createdAt: string;
  paidOutAt: string | null;
}

export interface AgentFloatLedgerItem {
  id: string;
  refCode: string;
  entryType: string;
  deltaTzs: number;
  beforeTzs: number;
  afterTzs: number;
  summary: string;
  createdAt: string;
}

interface LookupTransfer {
  refCode: string;
  senderAgentCode: string;
  senderBusinessName: string;
  receiverName: string;
  receiverPhoneMasked: string;
  idRequired: boolean;
  amountTzs: number;
  feeTzs: number;
  receiverCommissionTzs: number;
  pinAttempts: number;
  status: 'PENDING' | 'PAID_OUT' | 'LOCKED' | 'CANCELLED';
  isTrial: boolean;
}

interface AvalonPayAgentOtcSectionProps {
  agentToken: string;
  agentCode: string;
  floatBalanceTzs: number;
  t: (sw: string, en: string) => string;
  onNotice: (notice: { type: 'ok' | 'blocked' | 'err'; text: string } | null) => void;
  onAgentUpdated: (updated: Record<string, unknown>) => void;
}

export const AvalonPayAgentOtcSection: React.FC<AvalonPayAgentOtcSectionProps> = ({
  agentToken,
  agentCode,
  floatBalanceTzs,
  t,
  onNotice,
  onAgentUpdated,
}) => {
  const [subTab, setSubTab] = useState<'REDEEM' | 'ISSUE' | 'HISTORY'>('REDEEM');
  const [transfers, setTransfers] = useState<AgentOtcTransferItem[]>([]);
  const [ledger, setLedger] = useState<AgentFloatLedgerItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Redeem (Pay Out with Secret PIN + ID) state
  const [lookupRef, setLookupRef] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookedUp, setLookedUp] = useState<LookupTransfer | null>(null);
  const [redeemPin, setRedeemPin] = useState('');
  const [redeemIdNo, setRedeemIdNo] = useState('');
  const [faceVerified, setFaceVerified] = useState(false);
  const [redeeming, setRedeeming] = useState(false);

  // Issue (Create Secret PIN) state
  const [senderName, setSenderName] = useState('');
  const [senderPhone, setSenderPhone] = useState('');
  const [receiverName, setReceiverName] = useState('');
  const [receiverPhone, setReceiverPhone] = useState('');
  const [receiverIdNumber, setReceiverIdNumber] = useState('');
  const [amountInput, setAmountInput] = useState('50000');
  const [issuing, setIssuing] = useState(false);
  const [issuedReceipt, setIssuedReceipt] = useState<{
    refCode: string;
    secretPin: string;
    receiverName: string;
    amountTzs: number;
    feeTzs: number;
    senderDebitTzs: number;
    isTrial: boolean;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const parsedAmount = Math.max(0, Math.round(Number(amountInput) || 0));
  const previewFee = parsedAmount < 100_000 ? 1_000 : parsedAmount < 1_000_000 ? 2_000 : 5_000;
  const previewDebit = parsedAmount + previewFee;

  const loadHistory = useCallback(async () => {
    if (!agentToken) return;
    setLoadingHistory(true);
    try {
      const res = await fetch('/api/public/avalon-pay/agent/otc-transfers', {
        headers: { Authorization: `Bearer ${agentToken}` },
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        transfers?: AgentOtcTransferItem[];
        floatLedger?: AgentFloatLedgerItem[];
        agent?: Record<string, unknown>;
      };
      if (Array.isArray(data.transfers)) setTransfers(data.transfers);
      if (Array.isArray(data.floatLedger)) setLedger(data.floatLedger);
      if (data.agent) onAgentUpdated(data.agent);
    } catch {
      // Ignore transient errors
    } finally {
      setLoadingHistory(false);
    }
  }, [agentToken, onAgentUpdated]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const handleCopy = (key: string, value: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(value).catch(() => {});
    }
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const handleLookup = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!lookupRef.trim()) return;
    onNotice(null);
    setLookingUp(true);
    setLookedUp(null);
    try {
      const res = await fetch(
        `/api/public/avalon-pay/agent/otc-transfers/lookup?refCode=${encodeURIComponent(lookupRef.trim())}`,
        { headers: { Authorization: `Bearer ${agentToken}` } }
      );
      const data = (await res.json().catch(() => ({}))) as {
        transfer?: LookupTransfer;
        error?: string;
      };
      if (!res.ok || !data.transfer) {
        onNotice({
          type: 'err',
          text: data.error || t('Muamala haujapatikana.', 'Transfer not found.'),
        });
        return;
      }
      setLookedUp(data.transfer);
    } catch {
      onNotice({ type: 'err', text: t('Tatizo la mtandao.', 'Network error.') });
    } finally {
      setLookingUp(false);
    }
  };

  const handleRedeem = async (e: React.FormEvent) => {
    e.preventDefault();
    const refToUse = lookedUp?.refCode || lookupRef.trim();
    if (!refToUse) return;
    onNotice(null);
    setRedeeming(true);
    try {
      const res = await fetch('/api/public/avalon-pay/agent/otc-transfers/redeem', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${agentToken}`,
        },
        body: JSON.stringify({
          refCode: refToUse,
          secretPin: redeemPin.trim(),
          receiverIdNumber: redeemIdNo.trim(),
          faceVerified,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        transfer?: AgentOtcTransferItem;
        agent?: Record<string, unknown>;
      };
      if (!res.ok || !data.transfer) {
        onNotice({
          type: 'err',
          text: data.error || t('Uthibitishaji wa Secret PIN umeshindwa.', 'Verification failed.'),
        });
        if (lookedUp) void handleLookup();
        return;
      }
      if (data.agent) onAgentUpdated(data.agent);
      setRedeemPin('');
      setRedeemIdNo('');
      setFaceVerified(false);
      setLookedUp(null);
      setLookupRef('');
      onNotice({
        type: 'ok',
        text: t(
          `Imethibitishwa! ${data.transfer.refCode} imelipwa kwa ${data.transfer.receiverName}. Float yako imeongezeka kwa ${formatTzs(data.transfer.amountTzs)} (+ kamisheni ${formatTzs(data.transfer.receiverCommissionTzs)}).`,
          `Verified! ${data.transfer.refCode} paid out to ${data.transfer.receiverName}. Your float increased by ${formatTzs(data.transfer.amountTzs)} (+ commission ${formatTzs(data.transfer.receiverCommissionTzs)}).`
        ),
      });
      void loadHistory();
    } catch {
      onNotice({ type: 'err', text: t('Tatizo la mtandao.', 'Network error.') });
    } finally {
      setRedeeming(false);
    }
  };

  const handleIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    onNotice(null);
    setIssuedReceipt(null);
    setIssuing(true);
    try {
      const res = await fetch('/api/public/avalon-pay/agent/otc-transfers/issue', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${agentToken}`,
        },
        body: JSON.stringify({
          senderName: senderName.trim(),
          senderPhone: senderPhone.trim(),
          receiverName: receiverName.trim(),
          receiverPhone: receiverPhone.trim(),
          receiverIdNumber: receiverIdNumber.trim(),
          amountTzs: parsedAmount,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        secretPin?: string;
        transfer?: AgentOtcTransferItem;
        agent?: Record<string, unknown>;
      };
      if (!res.ok || !data.transfer || !data.secretPin) {
        onNotice({
          type: 'err',
          text: data.error || t('Imeshindwa kutoa Secret PIN.', 'Failed to issue Secret PIN.'),
        });
        return;
      }
      if (data.agent) onAgentUpdated(data.agent);
      setIssuedReceipt({
        refCode: data.transfer.refCode,
        secretPin: data.secretPin,
        receiverName: data.transfer.receiverName,
        amountTzs: data.transfer.amountTzs,
        feeTzs: data.transfer.feeTzs,
        senderDebitTzs: data.transfer.senderDebitTzs,
        isTrial: data.transfer.isTrial,
      });
      setSenderName('');
      setSenderPhone('');
      setReceiverName('');
      setReceiverPhone('');
      setReceiverIdNumber('');
      onNotice({
        type: 'ok',
        text: t(
          `Secret PIN imetolewa! Float yako imepungua kwa ${formatTzs(data.transfer.senderDebitTzs)} (kwenda Escrow). Mpe mtumaji Ref Code & PIN amtumie mpokeaji.`,
          `Secret PIN issued! Your float decreased by ${formatTzs(data.transfer.senderDebitTzs)} (moved to Escrow).`
        ),
      });
      void loadHistory();
    } catch {
      onNotice({ type: 'err', text: t('Tatizo la mtandao.', 'Network error.') });
    } finally {
      setIssuing(false);
    }
  };

  const handleCancel = async (id: string) => {
    setCancellingId(id);
    onNotice(null);
    try {
      const res = await fetch(`/api/public/avalon-pay/agent/otc-transfers/${encodeURIComponent(id)}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${agentToken}` },
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        transfer?: AgentOtcTransferItem;
        agent?: Record<string, unknown>;
      };
      if (!res.ok) {
        onNotice({ type: 'err', text: data.error || t('Imeshindwa kughairi.', 'Could not cancel.') });
        return;
      }
      if (data.agent) onAgentUpdated(data.agent);
      onNotice({
        type: 'ok',
        text: t(
          `Muamala ${data.transfer?.refCode || ''} umeghairiwa na float imerejeshwa.`,
          `Transfer ${data.transfer?.refCode || ''} cancelled and float refunded.`
        ),
      });
      void loadHistory();
    } catch {
      onNotice({ type: 'err', text: t('Tatizo la mtandao.', 'Network error.') });
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
      <div className="bg-slate-50 border-b border-slate-200 px-3 py-2 flex items-center gap-1 overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => setSubTab('REDEEM')}
          className={`px-3 py-2 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
            subTab === 'REDEEM'
              ? 'bg-emerald-700 text-white'
              : 'text-slate-600 hover:bg-slate-200/70'
          }`}
        >
          <ArrowDownLeft className="w-3.5 h-3.5" />
          <span>{t('Pokea Secret PIN (Lipa Mteja)', 'Redeem Secret PIN (Pay Out)')}</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('ISSUE')}
          className={`px-3 py-2 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
            subTab === 'ISSUE'
              ? 'bg-[#071942] text-amber-300'
              : 'text-slate-600 hover:bg-slate-200/70'
          }`}
        >
          <ArrowUpRight className="w-3.5 h-3.5" />
          <span>{t('Tuma (Toa Secret PIN)', 'Issue Secret PIN')}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setSubTab('HISTORY');
            void loadHistory();
          }}
          className={`px-3 py-2 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
            subTab === 'HISTORY'
              ? 'bg-slate-800 text-white'
              : 'text-slate-600 hover:bg-slate-200/70'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          <span>{t('Historia & Leja ya Float', 'History & Float Ledger')} ({transfers.length})</span>
        </button>
      </div>

      <div className="p-4 space-y-4">
        {subTab === 'REDEEM' && (
          <div className="space-y-3">
            <div className="text-[11px] text-slate-600 leading-relaxed">
              {t(
                'Mteja akifika na Secret PIN na Kitambulisho (ID/NIDA): tafuta Ref Code yake hapa, linganisha uso wake na ID, kisha weka Secret PIN. Float yako itaongezeka mara moja na kamisheni kuingia.',
                'When a customer arrives with a Secret PIN and ID: look up their Ref Code, verify their face matches the ID, then enter the Secret PIN. Your float increases immediately.'
              )}
            </div>

            <form onSubmit={handleLookup} className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  required
                  value={lookupRef}
                  onChange={(e) => setLookupRef(e.target.value.toUpperCase())}
                  placeholder="mf. AV-TX-2026-A1B2C3"
                  className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-300 font-mono text-slate-900"
                />
              </div>
              <button
                type="submit"
                disabled={lookingUp}
                className="px-4 py-2 rounded-xl bg-[#071942] hover:bg-[#0d2763] text-amber-300 font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
              >
                {lookingUp ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                <span>{t('Hakiki Ref', 'Look Up')}</span>
              </button>
            </form>

            {lookedUp && (
              <form
                onSubmit={handleRedeem}
                className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-mono text-[11px] font-bold text-[#071942]">
                      {lookedUp.refCode} · {lookedUp.senderAgentCode} ({lookedUp.senderBusinessName})
                    </div>
                    <div className="font-display font-bold text-sm text-slate-900 mt-0.5">
                      {t('Mpokeaji:', 'Recipient:')} {lookedUp.receiverName} ({lookedUp.receiverPhoneMasked})
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                      lookedUp.status === 'PENDING'
                        ? 'bg-amber-100 text-amber-800'
                        : lookedUp.status === 'PAID_OUT'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-red-100 text-red-800'
                    }`}
                  >
                    {lookedUp.status}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
                  <div className="rounded-lg bg-white border border-emerald-200 px-3 py-2">
                    <div className="text-[10px] text-slate-500">{t('Kiasi cha Kulipa', 'Cash to Hand Over')}</div>
                    <div className="font-mono font-extrabold text-sm text-[#071942]">{formatTzs(lookedUp.amountTzs)}</div>
                  </div>
                  <div className="rounded-lg bg-white border border-emerald-200 px-3 py-2">
                    <div className="text-[10px] text-slate-500">{t('Kamisheni Yako', 'Your Commission')}</div>
                    <div className="font-mono font-bold text-emerald-700">+{formatTzs(lookedUp.receiverCommissionTzs)}</div>
                  </div>
                  <div className="rounded-lg bg-white border border-emerald-200 px-3 py-2 col-span-2 sm:col-span-1">
                    <div className="text-[10px] text-slate-500">{t('Majaribio ya PIN', 'PIN Attempts')}</div>
                    <div className="font-mono font-bold text-slate-800">{lookedUp.pinAttempts} / 3</div>
                  </div>
                </div>

                {lookedUp.status === 'PENDING' ? (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-slate-700">
                          {t('Secret PIN (kutoka kwa mteja) *', 'Secret PIN (6 digits) *')}
                        </label>
                        <input
                          required
                          type="password"
                          inputMode="numeric"
                          maxLength={6}
                          value={redeemPin}
                          onChange={(e) => setRedeemPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          placeholder="••••••"
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-slate-900 tracking-widest"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-slate-700">
                          {lookedUp.idRequired
                            ? t('Namba ya ID / NIDA ya Mpokeaji *', 'Recipient ID / NIDA Number *')
                            : t('Namba ya ID / NIDA (si lazima)', 'Recipient ID / NIDA (optional)')}
                        </label>
                        <input
                          required={lookedUp.idRequired}
                          value={redeemIdNo}
                          onChange={(e) => setRedeemIdNo(e.target.value)}
                          placeholder="19900101-..."
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-slate-900"
                        />
                      </div>
                    </div>

                    <label className="flex items-start gap-2 text-[11px] text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={faceVerified}
                        onChange={(e) => setFaceVerified(e.target.checked)}
                        className="mt-0.5 accent-emerald-700"
                      />
                      <span>
                        {t(
                          'Ninathibitisha nimelinganisha uso wa mpokeaji na kitambulisho chake halisi kabla ya kumpa pesa.',
                          'I confirm I matched the recipient face to their physical ID card before handing over cash.'
                        )}
                      </span>
                    </label>

                    <button
                      type="submit"
                      disabled={redeeming || !faceVerified}
                      className="w-full min-h-[42px] rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {redeeming ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                      <span>
                        {t(
                          `Thibitisha & Ongeza Float (+${formatTzs(lookedUp.amountTzs)})`,
                          `Confirm & Credit Float (+${formatTzs(lookedUp.amountTzs)})`
                        )}
                      </span>
                    </button>
                  </>
                ) : (
                  <div className="rounded-lg bg-white border border-slate-200 px-3 py-2 text-[11px] font-semibold text-slate-600 inline-flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-amber-600" />
                    <span>
                      {lookedUp.status === 'LOCKED'
                        ? t('Muamala huu umefungwa (LOCKED). Wasiliana na Owner.', 'Transfer is LOCKED. Contact Owner.')
                        : lookedUp.status === 'PAID_OUT'
                          ? t('Muamala huu tayari umelipwa.', 'Transfer already paid out.')
                          : t('Muamala huu umeghairiwa.', 'Transfer cancelled.')}
                    </span>
                  </div>
                )}
              </form>
            )}
          </div>
        )}

        {subTab === 'ISSUE' && (
          <div className="space-y-4">
            {issuedReceipt && (
              <div className="rounded-xl bg-gradient-to-br from-[#071942] to-[#0c2761] text-white p-4 border border-amber-400/50 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 text-amber-300 font-extrabold text-xs">
                    <KeyRound className="w-4 h-4" />
                    <span>{t('Risiti ya Secret PIN (Mpe Mtumaji Mara Moja)', 'Secret PIN Receipt (Share Once)')}</span>
                  </div>
                  {issuedReceipt.isTrial && (
                    <span className="px-2 py-0.5 rounded bg-amber-400/20 text-amber-200 text-[9px] font-bold uppercase">
                      {t('Majaribio', 'Trial')}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg bg-black/25 px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] text-blue-200">Ref Code</div>
                      <div className="font-mono font-bold text-xs">{issuedReceipt.refCode}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy('ref', issuedReceipt.refCode)}
                      className="p-1.5 rounded bg-white/15 hover:bg-white/25 text-amber-300 cursor-pointer"
                    >
                      {copiedKey === 'ref' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <div className="rounded-lg bg-black/25 px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] text-blue-200">Secret PIN</div>
                      <div className="font-mono font-extrabold text-base text-amber-300 tracking-widest">
                        {issuedReceipt.secretPin}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy('pin', issuedReceipt.secretPin)}
                      className="p-1.5 rounded bg-white/15 hover:bg-white/25 text-amber-300 cursor-pointer"
                    >
                      {copiedKey === 'pin' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
                <div className="text-[11px] text-blue-100">
                  {t(
                    `Mpokeaji: ${issuedReceipt.receiverName} · Float imepunguzwa: ${formatTzs(issuedReceipt.senderDebitTzs)} (kiasi ${formatTzs(issuedReceipt.amountTzs)} + ada ${formatTzs(issuedReceipt.feeTzs)}).`,
                    `Recipient: ${issuedReceipt.receiverName} · Float debited: ${formatTzs(issuedReceipt.senderDebitTzs)}.`
                  )}
                </div>
              </div>
            )}

            <form onSubmit={handleIssue} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  required
                  value={senderName}
                  onChange={(e) => setSenderName(e.target.value)}
                  placeholder={t('Jina la Mtumaji *', 'Sender Full Name *')}
                  className="px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                />
                <input
                  value={senderPhone}
                  onChange={(e) => setSenderPhone(e.target.value)}
                  placeholder={t('Simu ya Mtumaji', 'Sender Phone')}
                  className="px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                />
                <input
                  required
                  value={receiverName}
                  onChange={(e) => setReceiverName(e.target.value)}
                  placeholder={t('Jina la Mpokeaji *', 'Recipient Full Name *')}
                  className="px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                />
                <input
                  required
                  value={receiverPhone}
                  onChange={(e) => setReceiverPhone(e.target.value)}
                  placeholder={t('Simu ya Mpokeaji *', 'Recipient Phone *')}
                  className="px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                />
                <input
                  value={receiverIdNumber}
                  onChange={(e) => setReceiverIdNumber(e.target.value)}
                  placeholder={t('Namba ya ID / NIDA ya Mpokeaji', 'Recipient ID / NIDA Number')}
                  className="px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                />
                <input
                  required
                  type="number"
                  min={1000}
                  max={10000000}
                  step={1000}
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder={t('Kiasi (TZS) *', 'Amount (TZS) *')}
                  className="px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                />
              </div>

              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-600">
                  {t('Float yako:', 'Your float:')}{' '}
                  <strong className="font-mono text-[#071942]">{formatTzs(floatBalanceTzs)}</strong>
                </span>
                <span className="text-slate-700">
                  {t('Jumla itakayokatwa:', 'Total debit:')}{' '}
                  <strong className={`font-mono ${floatBalanceTzs < previewDebit ? 'text-red-700' : 'text-emerald-800'}`}>
                    {formatTzs(previewDebit)}
                  </strong>{' '}
                  <span className="text-slate-500">(ada {formatTzs(previewFee)})</span>
                </span>
              </div>

              <button
                type="submit"
                disabled={issuing || floatBalanceTzs < previewDebit || parsedAmount < 1000}
                className="w-full min-h-[42px] rounded-xl bg-[#071942] hover:bg-[#0d2763] disabled:opacity-50 text-amber-300 font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {issuing ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                <span>{t('Tengeneza Secret PIN & Kata Float', 'Issue Secret PIN & Debit Float')}</span>
              </button>
              {floatBalanceTzs < previewDebit && (
                <p className="text-[11px] text-red-700 font-semibold">
                  {t(
                    'Float yako haitoshi. Mwombe Owner akuongezee float kwenye Mawakala ili ujaribu kutoa Secret PIN.',
                    'Insufficient float. Ask the Owner to top up your float in the Agent Registry.'
                  )}
                </p>
              )}
            </form>
          </div>
        )}

        {subTab === 'HISTORY' && (
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="font-bold text-[#071942] text-[11px] uppercase tracking-wider">
                {t('Miamala ya Secret PIN', 'Secret PIN Transfers')}
              </div>
              {loadingHistory && transfers.length === 0 ? (
                <div className="text-center py-4 text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin inline mr-1.5" />
                  {t('Inapakia...', 'Loading...')}
                </div>
              ) : transfers.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-center text-slate-500">
                  {t('Hakuna miamala ya Secret PIN bado.', 'No Secret PIN transfers yet.')}
                </div>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
                  {transfers.map((tr) => {
                    const isSender = tr.senderAgentCode === agentCode;
                    return (
                      <div
                        key={tr.id}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-[#071942]">{tr.refCode}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                                isSender ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {isSender ? t('Umetuma', 'Sent') : t('Umelipa', 'Paid Out')}
                            </span>
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-slate-200 text-slate-800">
                              {tr.status}
                            </span>
                          </div>
                          <div className="text-slate-600 truncate">
                            {tr.receiverName} · {formatTzs(tr.amountTzs)}
                            {tr.receiverIdNumber ? ` · ID: ${tr.receiverIdNumber}` : ''}
                          </div>
                        </div>
                        {isSender && tr.status === 'PENDING' && (
                          <button
                            type="button"
                            disabled={cancellingId === tr.id}
                            onClick={() => void handleCancel(tr.id)}
                            className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-800 font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                          >
                            <Undo2 className="w-3 h-3" />
                            <span>{t('Ghairi', 'Cancel')}</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="space-y-2 border-t border-slate-200 pt-3">
              <div className="font-bold text-[#071942] text-[11px] uppercase tracking-wider">
                {t('Leja ya Float (Kuingia & Kutoka)', 'Float Movement Ledger')}
              </div>
              {ledger.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-center text-slate-500">
                  {t('Hakuna mabadiliko ya float bado.', 'No float ledger entries yet.')}
                </div>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                  {ledger.map((en) => (
                    <div
                      key={en.id}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-2 flex items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-[10px] text-slate-500">{en.refCode} · {en.entryType}</div>
                        <div className="text-slate-800 truncate">{en.summary}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <div
                          className={`font-mono font-extrabold ${
                            en.deltaTzs >= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {en.deltaTzs >= 0 ? '+' : ''}
                          {formatTzs(en.deltaTzs)}
                        </div>
                        <div className="font-mono text-[9px] text-slate-500">
                          {formatTzs(en.afterTzs)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
