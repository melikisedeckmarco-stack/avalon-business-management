import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Coins,
  Copy,
  Download,
  EyeOff,
  FileText,
  KeyRound,
  Loader2,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
} from 'lucide-react';
import { formatTzs } from '../utils/formatters.ts';
import { downloadAvalonPayReceiptPng } from '../utils/avalonPayReceiptPng.ts';

export interface CustomerSafeInfo {
  id: string;
  accountNo: string;
  fullName: string;
  phoneMasked: string;
  status: 'ACTIVE' | 'TRIAL' | 'FROZEN';
  hasNida: boolean;
  createdAt: string;
}

export interface AgentServedTx {
  id: string;
  refCode: string;
  txType: 'AGENT_DEPOSIT' | 'AGENT_WITHDRAW';
  accountNo: string;
  customerName: string;
  customerPhone: string;
  agentCode: string;
  tillNumber: string;
  agentBusinessName: string;
  amountTzs: number;
  feeTzs: number;
  agentCommissionTzs: number;
  balanceBeforeTzs: number;
  balanceAfterTzs: number;
  status: string;
  isTrial: boolean;
  summary: string;
  createdAt: string;
}

interface AvalonPayAgentCustomerServiceSectionProps {
  agentToken: string;
  agentCode: string;
  tillNumber: string;
  floatBalanceTzs: number;
  t: (sw: string, en: string) => string;
  onNotice?: (notice: { type: 'ok' | 'blocked' | 'err'; text: string }) => void;
  onAgentUpdated?: (agent: Record<string, unknown>) => void;
}

export const AvalonPayAgentCustomerServiceSection: React.FC<
  AvalonPayAgentCustomerServiceSectionProps
> = ({
  agentToken,
  agentCode,
  tillNumber,
  floatBalanceTzs,
  t,
  onNotice,
  onAgentUpdated,
}) => {
  // Customer verification state
  const [identifierInput, setIdentifierInput] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifiedCustomer, setVerifiedCustomer] = useState<CustomerSafeInfo | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  // Operations tab
  const [activeAction, setActiveAction] = useState<'DEPOSIT' | 'WITHDRAW'>('DEPOSIT');
  const [depositAmount, setDepositAmount] = useState('');
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawCustomerPin, setWithdrawCustomerPin] = useState('');
  const [txBusy, setTxBusy] = useState(false);
  const [txError, setTxError] = useState<string | null>(null);
  const [lastSuccessTx, setLastSuccessTx] = useState<AgentServedTx | null>(null);

  // Served customer history ledger
  const [servedTxs, setServedTxs] = useState<AgentServedTx[]>([]);
  const [loadingTxs, setLoadingTxs] = useState(false);

  const loadServedTxs = useCallback(async () => {
    if (!agentToken) return;
    setLoadingTxs(true);
    try {
      const res = await fetch('/api/public/avalon-pay/agent/customer-txs?limit=40', {
        headers: { Authorization: `Bearer ${agentToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.txs)) {
          setServedTxs(data.txs);
        }
      }
    } catch {
      // Ignore
    } finally {
      setLoadingTxs(false);
    }
  }, [agentToken]);

  useEffect(() => {
    void loadServedTxs();
  }, [loadServedTxs]);

  const handleVerifyCustomer = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = identifierInput.trim();
    if (!clean) return;
    setVerifying(true);
    setVerifyError(null);
    setTxError(null);
    try {
      const res = await fetch(
        `/api/public/avalon-pay/agent/verify-customer?identifier=${encodeURIComponent(clean)}`,
        { headers: { Authorization: `Bearer ${agentToken}` } }
      );
      const data = await res.json();
      if (!res.ok || !data.customer) {
        setVerifiedCustomer(null);
        setVerifyError(data.error || t('Mteja hajapatikana kwa namba au akaunti hii.', 'Customer not found.'));
      } else {
        setVerifiedCustomer(data.customer);
        setVerifyError(null);
      }
    } catch {
      setVerifyError(t('Hitilafu ya mtandao.', 'Network error.'));
    } finally {
      setVerifying(false);
    }
  };

  const handleDepositSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifiedCustomer) return;
    const amt = Number(depositAmount);
    if (!amt || amt < 1000) {
      setTxError(t('Weka kiasi halali kuanzia TZS 1,000.', 'Enter valid amount from TZS 1,000.'));
      return;
    }
    if (amt > floatBalanceTzs) {
      setTxError(t('Float yako haitoshi kuweka kiasi hiki kwa mteja.', 'Insufficient float balance.'));
      return;
    }

    setTxBusy(true);
    setTxError(null);
    try {
      const res = await fetch('/api/public/avalon-pay/agent/customer-deposit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${agentToken}`,
        },
        body: JSON.stringify({
          customerIdentifier: verifiedCustomer.accountNo,
          amountTzs: amt,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTxError(data.error || t('Imeshindwa kuweka pesa kwa mteja.', 'Deposit failed.'));
      } else {
        setLastSuccessTx(data.tx);
        setDepositAmount('');
        if (data.agent && onAgentUpdated) {
          onAgentUpdated(data.agent);
        }
        if (onNotice) {
          onNotice({
            type: 'ok',
            text: t(
              `Pesa TZS ${amt.toLocaleString()} zimewekwa kikamilifu kwa ${verifiedCustomer.fullName}!`,
              `Deposited TZS ${amt.toLocaleString()} to ${verifiedCustomer.fullName} successfully!`
            ),
          });
        }
        void loadServedTxs();
      }
    } catch {
      setTxError(t('Hitilafu ya mtandao.', 'Network error.'));
    } finally {
      setTxBusy(false);
    }
  };

  const handleWithdrawSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifiedCustomer) return;
    const amt = Number(withdrawAmount);
    if (!amt || amt < 1000) {
      setTxError(t('Weka kiasi halali kuanzia TZS 1,000.', 'Enter valid amount from TZS 1,000.'));
      return;
    }
    if (!withdrawCustomerPin || withdrawCustomerPin.length < 4) {
      setTxError(t('Mteja lazima aweke PIN yake ya tarakimu 4 hadi 6.', 'Customer PIN required (4-6 digits).'));
      return;
    }

    setTxBusy(true);
    setTxError(null);
    try {
      const res = await fetch('/api/public/avalon-pay/agent/customer-withdraw', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${agentToken}`,
        },
        body: JSON.stringify({
          customerIdentifier: verifiedCustomer.accountNo,
          customerPin: withdrawCustomerPin.trim(),
          amountTzs: amt,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTxError(data.error || t('Imeshindwa kumlipa mteja kutoa pesa.', 'Withdrawal failed.'));
      } else {
        setLastSuccessTx(data.tx);
        setWithdrawAmount('');
        setWithdrawCustomerPin('');
        if (data.agent && onAgentUpdated) {
          onAgentUpdated(data.agent);
        }
        if (onNotice) {
          onNotice({
            type: 'ok',
            text: t(
              `Umemlipa mteja ${verifiedCustomer.fullName} TZS ${amt.toLocaleString()} taslimu! Float imeongezwa.`,
              `Paid ${verifiedCustomer.fullName} TZS ${amt.toLocaleString()} cash! Float credited.`
            ),
          });
        }
        void loadServedTxs();
      }
    } catch {
      setTxError(t('Hitilafu ya mtandao.', 'Network error.'));
    } finally {
      setTxBusy(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-5 shadow-xs">
      {/* Title & Privacy Policy Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-slate-200">
        <div>
          <div className="font-mono text-[10px] font-bold text-emerald-800 uppercase tracking-wider inline-flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-emerald-700" />
            <span>{t('Huduma za Wateja · Avalon Pay', 'Customer Services · Avalon Pay')}</span>
          </div>
          <h3 className="font-display font-bold text-lg text-[#071942]">
            {t('Weka na Toa Pesa kwa Wateja (Cash-In / Cash-Out)', 'Deposit & Payout Cash to Customers')}
          </h3>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-blue-50 text-blue-900 border border-blue-200 inline-flex items-center gap-1">
            <EyeOff className="w-3.5 h-3.5 text-blue-700" />
            <span>{t('Faragha Imelindwa', 'Privacy Protected')}</span>
          </span>
        </div>
      </div>

      {/* Step 1: Customer Lookup & Safe Verification */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-[#071942] uppercase tracking-wide inline-flex items-center gap-1.5">
            <UserCheck className="w-4 h-4 text-emerald-600" />
            <span>{t('Hatua 1: Hakiki Mteja Kabla ya Muamala', 'Step 1: Verify Customer Before Transacting')}</span>
          </span>
          <span className="text-[10px] text-slate-500">
            {t('Akaunti, Simu au QR', 'Account, Phone or QR')}
          </span>
        </div>

        <form onSubmit={handleVerifyCustomer} className="flex flex-col sm:flex-row gap-2">
          <input
            value={identifierInput}
            onChange={(e) => setIdentifierInput(e.target.value)}
            placeholder={t(
              'Weka AV-W-... au 07XXXXXXXX au Scan QR',
              'Enter AV-W-... or 07XXXXXXXX or Scan QR'
            )}
            className="flex-1 px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#071942]"
          />
          <button
            type="submit"
            disabled={verifying || !identifierInput.trim()}
            className="px-4 py-2 rounded-lg bg-[#071942] hover:bg-[#0d2763] text-amber-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            {verifying ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Search className="w-3.5 h-3.5" />
            )}
            <span>{t('Hakiki Mteja', 'Verify Customer')}</span>
          </button>
        </form>

        {verifyError && (
          <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{verifyError}</span>
          </div>
        )}

        {/* Safe Verified Customer Details */}
        {verifiedCustomer && (
          <div className="p-4 rounded-xl bg-emerald-50/90 border border-emerald-300 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="text-[10px] uppercase font-bold text-emerald-800 tracking-wider inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>{t('Taarifa za Mteja Zilizohakikiwa', 'Verified Customer Identity')}</span>
                </div>
                <div className="font-display font-bold text-base text-[#071942]">
                  {verifiedCustomer.fullName}
                </div>
                <div className="text-xs text-slate-700 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>Akaunti: <strong className="font-mono text-slate-900">{verifiedCustomer.accountNo}</strong></span>
                  <span>•</span>
                  <span>Simu: <strong className="font-mono text-slate-900">{verifiedCustomer.phoneMasked}</strong></span>
                </div>
              </div>
              <div className="flex flex-col items-end gap-1">
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-200 text-emerald-900">
                  {verifiedCustomer.status}
                </span>
                {verifiedCustomer.hasNida && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-blue-100 text-blue-900">
                    <ShieldCheck className="w-3 h-3 text-blue-700" />
                    <span>NIDA Verified</span>
                  </span>
                )}
              </div>
            </div>

            {/* Explicit Privacy Statement for Agent */}
            <div className="text-[11px] text-slate-700 bg-white/80 rounded-lg p-2.5 border border-emerald-200/70 flex items-start gap-2">
              <EyeOff className="w-4 h-4 shrink-0 text-slate-500 mt-0.5" />
              <div>
                <strong className="text-slate-900 font-semibold">
                  {t('Sera ya Faragha ya Salio la Mteja:', 'Customer Balance Privacy Policy:')}
                </strong>{' '}
                {t(
                  'Salio la akaunti ya mteja limefichwa kiusalama na wakala haruhusiwi kuliona. Unaona jina lake kamili na akaunti yake tu ili kuhakikisha pesa zinamfikia mtu sahihi.',
                  'The customer’s private wallet balance is strictly hidden from agent view. You see their verified name and account to prevent misdirected deposits.'
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Step 2: Choose Operation (Deposit / Cash-In vs Payout / Cash-Out) */}
      {verifiedCustomer && (
        <div className="space-y-4 pt-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#071942] uppercase tracking-wide">
              {t('Hatua 2: Chagua Huduma ya Kumpa Mteja Huyu', 'Step 2: Choose Action for This Customer')}
            </span>
            <div className="inline-flex p-1 rounded-xl bg-slate-100 border border-slate-200 text-xs">
              <button
                type="button"
                onClick={() => {
                  setActiveAction('DEPOSIT');
                  setTxError(null);
                }}
                className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer transition-all ${
                  activeAction === 'DEPOSIT'
                    ? 'bg-emerald-700 text-white shadow-xs'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                {t('Weka Pesa (Deposit)', 'Deposit (Cash-In)')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveAction('WITHDRAW');
                  setTxError(null);
                }}
                className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer transition-all ${
                  activeAction === 'WITHDRAW'
                    ? 'bg-blue-800 text-white shadow-xs'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                {t('Lipa Mteja (Cash-Out)', 'Payout (Cash-Out)')}
              </button>
            </div>
          </div>

          {/* ACTION A: DEPOSIT CASH-IN FORM */}
          {activeAction === 'DEPOSIT' && (
            <form onSubmit={handleDepositSubmit} className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/40 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold text-emerald-950 inline-flex items-center gap-1.5">
                  <ArrowDownLeft className="w-4 h-4 text-emerald-700" />
                  <span>{t('Weka Pesa Kwenye Akaunti ya Mteja', 'Deposit Cash to Customer Account')}</span>
                </div>
                <span className="text-xs text-slate-600">
                  Float Yako: <strong className="font-mono text-slate-900">{formatTzs(floatBalanceTzs)}</strong>
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {t('Kiasi cha Kuweka (TZS) — Kutoka kwenye Float yako', 'Deposit Amount (TZS) — Deducted from Float')}
                </label>
                <input
                  required
                  type="number"
                  min="1000"
                  max="10000000"
                  step="500"
                  value={depositAmount}
                  onChange={(e) => setDepositAmount(e.target.value)}
                  placeholder="mfano 50000"
                  className="w-full sm:w-2/3 px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
              </div>

              {Number(depositAmount) >= 1000 && (
                <div className="p-2.5 rounded-lg bg-white border border-emerald-200 text-xs space-y-1">
                  <div className="flex justify-between text-slate-700">
                    <span>Mteja anapokea kwenye akaunti:</span>
                    <span className="font-mono font-bold text-emerald-700">+{formatTzs(Number(depositAmount))}</span>
                  </div>
                  <div className="flex justify-between text-slate-700">
                    <span>Float yako itakayopungua:</span>
                    <span className="font-mono font-bold text-rose-700">-{formatTzs(Number(depositAmount))}</span>
                  </div>
                  <div className="flex justify-between font-bold text-[#071942] pt-1 border-t border-slate-100">
                    <span>Kamisheni utakayopata (Inaongezwa kwako):</span>
                    <span className="font-mono text-amber-700">
                      +{formatTzs(Number(depositAmount) < 100_000 ? 400 : Number(depositAmount) < 1_000_000 ? 800 : 2000)}
                    </span>
                  </div>
                </div>
              )}

              {txError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                  <span>{txError}</span>
                </div>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={txBusy || !depositAmount || Number(depositAmount) < 1000}
                  className="px-5 py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-xs"
                >
                  {txBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                  <span>{t('Thibitisha Kuweka Pesa', 'Confirm Customer Deposit')}</span>
                </button>
              </div>
            </form>
          )}

          {/* ACTION B: WITHDRAW CASH-OUT FORM */}
          {activeAction === 'WITHDRAW' && (
            <form onSubmit={handleWithdrawSubmit} className="p-4 rounded-xl border border-blue-200 bg-blue-50/40 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold text-blue-950 inline-flex items-center gap-1.5">
                  <ArrowUpRight className="w-4 h-4 text-blue-800" />
                  <span>{t('Lipa Fedha Taslimu kwa Mteja Anayetoa', 'Cash Payout for Customer Withdrawal')}</span>
                </div>
                <span className="text-[11px] text-blue-900 font-semibold">
                  {t('Float yako itaongezeka', 'Float will replenish')}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {t('Kiasi cha Kutoa (TZS) — Unachompa Taslimu', 'Amount to Pay Out (TZS)')}
                  </label>
                  <input
                    required
                    type="number"
                    min="1000"
                    max="10000000"
                    step="500"
                    value={withdrawAmount}
                    onChange={(e) => setWithdrawAmount(e.target.value)}
                    placeholder="mfano 20000"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-800"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    {t('PIN ya Siri ya Mteja (Mteja Aweke)', 'Customer Secret PIN (Customer Types)')}
                  </label>
                  <input
                    required
                    type="password"
                    inputMode="numeric"
                    pattern="\d{4,6}"
                    maxLength={6}
                    value={withdrawCustomerPin}
                    onChange={(e) => setWithdrawCustomerPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="••••"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-800"
                  />
                </div>
              </div>

              {Number(withdrawAmount) >= 1000 && (
                <div className="p-2.5 rounded-lg bg-white border border-blue-200 text-xs space-y-1">
                  <div className="flex justify-between text-slate-700">
                    <span>Pesa taslimu unayompa mteja:</span>
                    <span className="font-mono font-bold text-slate-900">{formatTzs(Number(withdrawAmount))}</span>
                  </div>
                  <div className="flex justify-between text-slate-700">
                    <span>Float yako itakavyoongezeka:</span>
                    <span className="font-mono font-bold text-emerald-700">+{formatTzs(Number(withdrawAmount))}</span>
                  </div>
                  <div className="flex justify-between font-bold text-blue-950 pt-1 border-t border-slate-100">
                    <span>Kamisheni yako ya kutoa:</span>
                    <span className="font-mono text-amber-700">+TZS 400</span>
                  </div>
                </div>
              )}

              {txError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                  <span>{txError}</span>
                </div>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={txBusy || !withdrawAmount || !withdrawCustomerPin || withdrawCustomerPin.length < 4}
                  className="px-5 py-2.5 rounded-lg bg-blue-800 hover:bg-blue-900 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-xs"
                >
                  {txBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                  <span>{t('Thibitisha & Lipa Mteja', 'Confirm & Pay Customer')}</span>
                </button>
              </div>
            </form>
          )}

          {/* Success Card with PNG Receipt Download */}
          {lastSuccessTx && (
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-300 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-emerald-900 inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>{t('Muamala wa Mteja Umekamilika!', 'Customer Transaction Completed!')}</span>
                </div>
                <span className="font-mono text-xs font-bold text-emerald-800">
                  {lastSuccessTx.refCode}
                </span>
              </div>
              <div className="text-xs text-slate-700">
                {lastSuccessTx.txType === 'AGENT_DEPOSIT' ? (
                  <span>
                    Imewekwa <strong>{formatTzs(lastSuccessTx.amountTzs)}</strong> kwa{' '}
                    <strong>{lastSuccessTx.customerName}</strong> ({lastSuccessTx.accountNo}).
                    Kamisheni iliyopatikana: <strong className="text-amber-800">+{formatTzs(lastSuccessTx.agentCommissionTzs)}</strong>.
                  </span>
                ) : (
                  <span>
                    Imelipwa <strong>{formatTzs(lastSuccessTx.amountTzs)}</strong> taslimu kwa{' '}
                    <strong>{lastSuccessTx.customerName}</strong>. Float yako imeongezwa na kamisheni:{' '}
                    <strong className="text-amber-800">+{formatTzs(lastSuccessTx.agentCommissionTzs)}</strong>.
                  </span>
                )}
              </div>
              <div className="pt-1 flex items-center justify-between">
                <span className="text-[11px] text-slate-500">
                  Float Mpya: <strong className="font-mono text-slate-800">{formatTzs(floatBalanceTzs)}</strong>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    downloadAvalonPayReceiptPng({
                      refCode: lastSuccessTx.refCode,
                      txType: lastSuccessTx.txType,
                      amountTzs: lastSuccessTx.amountTzs,
                      feeTzs: lastSuccessTx.feeTzs,
                      customerName: lastSuccessTx.customerName,
                      customerAccountNo: lastSuccessTx.accountNo,
                      customerPhoneMasked: lastSuccessTx.customerPhone,
                      agentBusinessName: lastSuccessTx.agentBusinessName,
                      tillNumber: lastSuccessTx.tillNumber,
                      agentCode: lastSuccessTx.agentCode,
                      createdAt: lastSuccessTx.createdAt,
                      isTrial: lastSuccessTx.isTrial,
                    })
                  }
                  className="px-3 py-1.5 rounded-lg bg-[#071942] hover:bg-[#0d2763] text-amber-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t('Pakua Risiti ya Muamala (PNG)', 'Download PNG Receipt')}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Served Customers Transaction History Ledger */}
      <div className="pt-4 border-t border-slate-200 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="font-bold text-[#071942] text-sm inline-flex items-center gap-1.5">
            <FileText className="w-4 h-4 text-emerald-700" />
            <span>{t('Daftari la Wateja Waliohudumiwa (Served Customers Ledger)', 'Served Customers Ledger')}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadServedTxs()}
            disabled={loadingTxs}
            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer disabled:opacity-50"
            title={t('Sasisha Daftari', 'Refresh Ledger')}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingTxs ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {loadingTxs && servedTxs.length === 0 ? (
          <div className="text-center py-4 text-xs text-slate-500 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-[#071942]" />
            <span>{t('Inapakia daftari la wateja...', 'Loading customer transactions...')}</span>
          </div>
        ) : servedTxs.length === 0 ? (
          <div className="text-center py-5 text-xs text-slate-500 bg-slate-50 rounded-lg border border-slate-200">
            {t(
              'Bado hujamhudumia mteja yeyote. Ukiweka au kutoa pesa kwa wateja, kumbukumbu zitaonekana hapa.',
              'No customers served yet. Deposits and withdrawals you process will appear here.'
            )}
          </div>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {servedTxs.map((tx) => (
              <div
                key={tx.id || tx.refCode}
                className="p-3 rounded-lg border border-slate-200 hover:border-slate-300 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        tx.txType === 'AGENT_DEPOSIT'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-blue-100 text-blue-800'
                      }`}
                    >
                      {tx.txType === 'AGENT_DEPOSIT' ? 'KUWEKA PESA' : 'KUTOA PESA'}
                    </span>
                    <span className="font-mono text-slate-600">{tx.refCode}</span>
                    <span className="font-bold text-[#071942]">{tx.customerName}</span>
                    <span className="font-mono text-[11px] text-slate-500">({tx.accountNo})</span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {new Date(tx.createdAt).toLocaleString('en-GB', {
                      timeZone: 'Africa/Dar_es_Salaam',
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })}
                    {' · '}
                    Kamisheni: <span className="font-mono font-bold text-amber-700">+{formatTzs(tx.agentCommissionTzs)}</span>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pt-1 sm:pt-0 border-t sm:border-0 border-slate-200">
                  <div className="text-right">
                    <div
                      className={`font-mono font-bold text-sm ${
                        tx.txType === 'AGENT_DEPOSIT' ? 'text-emerald-700' : 'text-blue-800'
                      }`}
                    >
                      {formatTzs(tx.amountTzs)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      downloadAvalonPayReceiptPng({
                        refCode: tx.refCode,
                        txType: tx.txType,
                        amountTzs: tx.amountTzs,
                        feeTzs: tx.feeTzs,
                        customerName: tx.customerName,
                        customerAccountNo: tx.accountNo,
                        customerPhoneMasked: tx.customerPhone,
                        agentBusinessName: tx.agentBusinessName,
                        tillNumber: tx.tillNumber,
                        agentCode: tx.agentCode,
                        createdAt: tx.createdAt,
                        isTrial: tx.isTrial,
                      })
                    }
                    className="p-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 cursor-pointer shadow-2xs"
                    title={t('Pakua Risiti (PNG)', 'Download Receipt (PNG)')}
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
