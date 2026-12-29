import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Calculator,
  CheckCircle2,
  Clock,
  Loader2,
  ShieldCheck,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import { useLanguage } from '../i18n.tsx';
import { formatTzs } from '../utils/formatters.ts';
import { calculateAvalonPayFee } from './AvalonPayBlueprintView.tsx';

interface PublicAvalonPayPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: 'PREVIEW' | 'OPEN_ACCOUNT';
}

interface AvalonPayPublicStatus {
  mode: 'PRE_LICENSED' | 'LICENSED_LIVE';
  isRegistered: boolean;
  licenseRef: string;
  activatedAt: string | null;
  accountCount: number;
}

export const PublicAvalonPayPreviewModal: React.FC<PublicAvalonPayPreviewModalProps> = ({
  isOpen,
  onClose,
  initialTab = 'OPEN_ACCOUNT',
}) => {
  const { t, lang } = useLanguage();
  const [innerTab, setInnerTab] = useState<'PREVIEW' | 'OPEN_ACCOUNT'>(initialTab);
  const [liveStatus, setLiveStatus] = useState<AvalonPayPublicStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);

  // Read-only Fee Preview state
  const [sampleAmount, setSampleAmount] = useState(10_000);
  const [feeMode, setFeeMode] = useState<'SENDER_PAYS' | 'DEDUCT_FROM_AMOUNT'>('SENDER_PAYS');

  // Action feedback (from server 403/503 gate)
  const [actionBusy, setActionBusy] = useState(false);
  const [actionNotice, setActionNotice] = useState<{
    type: 'ok' | 'blocked' | 'err';
    text: string;
  } | null>(null);

  // Trial Account Registration Form
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [nidaNumber, setNidaNumber] = useState('');
  const [pin, setPin] = useState('');
  const [acceptedTrialTerms, setAcceptedTrialTerms] = useState(true);
  const [submittingAccount, setSubmittingAccount] = useState(false);
  const [createdAccount, setCreatedAccount] = useState<{
    accountNo: string;
    fullName: string;
    status: string;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setInnerTab(initialTab);
    setStatusLoading(true);
    setActionNotice(null);
    fetch('/api/public/avalon-pay/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: AvalonPayPublicStatus | null) => {
        if (active && data) setLiveStatus(data);
      })
      .catch(() => {
        // Keep safe default (PRE_LICENSED) on error
      })
      .finally(() => {
        if (active) setStatusLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, initialTab]);

  if (!isOpen) return null;

  const isRegistered = Boolean(liveStatus?.isRegistered);
  const feeMeta = calculateAvalonPayFee(sampleAmount);
  const senderDebit = feeMode === 'SENDER_PAYS' ? sampleAmount + feeMeta.fee : sampleAmount;
  const receiverGets =
    feeMode === 'SENDER_PAYS' ? sampleAmount : Math.max(0, sampleAmount - feeMeta.fee);

  const handleServerGatedAction = async (
    endpoint: 'deposit' | 'withdraw' | 'transfer'
  ) => {
    setActionBusy(true);
    setActionNotice(null);
    try {
      const res = await fetch(`/api/public/avalon-pay/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: sampleAmount }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setActionNotice({
        type: 'blocked',
        text:
          data.error ||
          t(
            'Huduma ya Avalon Pay bado haijasajiliwa rasmi na Benki Kuu ya Tanzania (BoT).',
            'Avalon Pay is not yet licensed by the Bank of Tanzania (BoT).'
          ),
      });
    } catch {
      setActionNotice({
        type: 'err',
        text: t(
          'Imeshindwa kuwasiliana na seva. Tafadhali jaribu tena.',
          'Unable to reach server. Please try again.'
        ),
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleOpenAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionNotice(null);
    setSubmittingAccount(true);
    try {
      const res = await fetch('/api/public/avalon-pay/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: fullName.trim(),
          phone: phone.trim(),
          nidaNumber: nidaNumber.trim(),
          pin: pin.trim(),
          acceptedTrialTerms,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
        account?: { accountNo: string; fullName: string; status: string };
      };
      if (!res.ok || !data.account) {
        setActionNotice({
          type: 'err',
          text:
            data.error ||
            t('Imeshindwa kufungua akaunti ya majaribio.', 'Failed to open account.'),
        });
        return;
      }
      setCreatedAccount({
        accountNo: data.account.accountNo,
        fullName: data.account.fullName,
        status: data.account.status,
        message: data.message || '',
      });
      setFullName('');
      setPhone('');
      setNidaNumber('');
      setPin('');
      setLiveStatus((prev) =>
        prev ? { ...prev, accountCount: prev.accountCount + 1 } : prev
      );
    } catch {
      setActionNotice({
        type: 'err',
        text: t('Hitilafu ya mtandao. Jaribu tena.', 'Network error. Please retry.'),
      });
    } finally {
      setSubmittingAccount(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[130] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-[#071942] text-white px-5 py-4 flex items-center justify-between gap-3 shrink-0">
          <div>
            <div className="font-mono text-[11px] font-semibold text-amber-300 uppercase tracking-wider">
              {statusLoading
                ? 'AVALON PAY · ...'
                : isRegistered
                  ? t(
                      `AVALON PAY · IMESAJILIWA (${liveStatus?.licenseRef || 'BoT'})`,
                      `AVALON PAY · REGISTERED (${liveStatus?.licenseRef || 'BoT'})`
                    )
                  : t(
                      'AVALON PAY · MAJARIBIO (HAIJASAJILIWA BADO)',
                      'AVALON PAY · TRIAL MODE (NOT YET LICENSED)'
                    )}
            </div>
            <h2 className="font-display font-bold text-lg text-white">
              {t(
                'Mtandao wa Kutuma & Kupokea Pesa — Avalon-to-Avalon',
                'Avalon-to-Avalon Money Transfer Network'
              )}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Inner Tabs */}
        <div className="px-5 bg-white border-b border-slate-200 flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setInnerTab('PREVIEW');
              setActionNotice(null);
            }}
            className={`px-3.5 py-3 text-xs font-semibold border-b-2 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
              innerTab === 'PREVIEW'
                ? 'border-[#071942] text-[#071942]'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Calculator className="w-3.5 h-3.5" />
            <span>{t('Bei & Huduma', 'Fees & Actions')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setInnerTab('OPEN_ACCOUNT');
              setActionNotice(null);
            }}
            className={`px-3.5 py-3 text-xs font-semibold border-b-2 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
              innerTab === 'OPEN_ACCOUNT'
                ? 'border-[#071942] text-[#071942]'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>
              {isRegistered
                ? t('Fungua Akaunti', 'Open Account')
                : t('Fungua Akaunti (Majaribio)', 'Open Trial Account')}
            </span>
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs bg-slate-50 flex-1">
          {/* Status Banner */}
          {!isRegistered ? (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="text-slate-800 leading-relaxed">
                <strong>{t('Modi ya Majaribio:', 'Trial Mode:')}</strong>{' '}
                {t(
                  'Unaweza kufungua akaunti ya majaribio sasa ili uhifadhi nafasi yako. Kuweka pesa (Deposit), Kutuma na Kutoa pesa (Withdraw) bado zimefungwa kwa sababu Avalon Pay haijasajiliwa rasmi na Benki Kuu (BoT).',
                  'You can open a trial account now. Deposit, Send, and Withdraw remain blocked by the server until BoT licensing is complete.'
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div className="text-emerald-900 leading-relaxed">
                <strong>{t('Imesajiliwa:', 'Registered:')}</strong>{' '}
                {t(
                  `Avalon Pay imewashwa rasmi na Mmiliki (${liveStatus?.licenseRef || 'BoT'}).`,
                  `Avalon Pay has been officially activated by the Owner (${liveStatus?.licenseRef || 'BoT'}).`
                )}
              </div>
            </div>
          )}

          {actionNotice && (
            <div
              className={`rounded-xl border p-3.5 flex items-start justify-between gap-2.5 ${
                actionNotice.type === 'err'
                  ? 'border-rose-200 bg-rose-50 text-rose-900'
                  : actionNotice.type === 'ok'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-[#071942]/30 bg-white text-[#071942]'
              }`}
            >
              <div className="flex items-start gap-2 leading-relaxed">
                <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span className="font-semibold">{actionNotice.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setActionNotice(null)}
                className="text-[11px] underline shrink-0 cursor-pointer"
              >
                {t('Funga', 'Dismiss')}
              </button>
            </div>
          )}

          {/* TAB 1: PREVIEW + GATED ACTIONS */}
          {innerTab === 'PREVIEW' && (
            <div className="space-y-4">
              {/* Two Planned Ways */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1.5">
                  <div className="font-bold text-[#071942] inline-flex items-center gap-1.5">
                    <ArrowLeftRight className="w-4 h-4 text-amber-600" />
                    <span>{t('Bila Akaunti (PIN + NIDA)', 'Cash-to-Cash (PIN + ID)')}</span>
                  </div>
                  <p className="text-slate-600 leading-relaxed">
                    {t(
                      'Mtumaji anakwenda kwa wakala na cash, anapewa namba ya muamala + PIN ya siri. Mpokeaji anaenda kwa wakala mwingine na PIN + kitambulisho halisi.',
                      'Sender pays cash at an agent and receives a Ref + secret PIN. Receiver collects cash with PIN + matching original ID.'
                    )}
                  </p>
                </div>
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1.5">
                  <div className="font-bold text-[#071942] inline-flex items-center gap-1.5">
                    <Wallet className="w-4 h-4 text-amber-600" />
                    <span>{t('Akaunti ya Avalon (Wallet)', 'Avalon Customer Wallet')}</span>
                  </div>
                  <p className="text-slate-600 leading-relaxed">
                    {t(
                      'Fungua akaunti ya majaribio sasa; ikishasajiliwa utaweza ku-deposit bure, kutuma akaunti kwenda akaunti, na ku-withdraw cash kwa wakala.',
                      'Open a trial wallet today; once licensed, deposit free, send wallet-to-wallet, and withdraw cash at any Avalon agent.'
                    )}
                  </p>
                </div>
              </div>

              {/* Fee Preview Calculator */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-[#071942]">
                    {t('Kikokotoo cha Ada (1,000 / 2,000 / 5,000)', 'Flat-Fee Calculator')}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {liveStatus?.accountCount || 0} {t('akaunti za majaribio', 'accounts')}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                      {t('Kiasi Cha Mfano (TZS)', 'Sample Amount (TZS)')}
                    </label>
                    <input
                      type="number"
                      min={1000}
                      max={10000000}
                      step={1000}
                      value={sampleAmount}
                      onChange={(e) =>
                        setSampleAmount(
                          Math.min(10_000_000, Math.max(0, Number(e.target.value) || 0))
                        )
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold text-[#071942] tabular-nums"
                    />
                  </div>
                  <div className="flex flex-col justify-end">
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setFeeMode('SENDER_PAYS')}
                        className={`px-2 py-2 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                          feeMode === 'SENDER_PAYS'
                            ? 'bg-[#071942] text-amber-300 border-[#071942]'
                            : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        {t('Mtumaji Alipe', 'Sender Pays')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setFeeMode('DEDUCT_FROM_AMOUNT')}
                        className={`px-2 py-2 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                          feeMode === 'DEDUCT_FROM_AMOUNT'
                            ? 'bg-[#071942] text-amber-300 border-[#071942]'
                            : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        {t('Kata Kwenye Kiasi', 'Deduct Fee')}
                      </button>
                    </div>
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 grid grid-cols-3 gap-2 text-center">
                  <div>
                    <div className="text-[10px] text-slate-500">{t('Mtumaji Anakatwa', 'Sender Debit')}</div>
                    <div className="font-mono font-bold text-slate-900 tabular-nums">
                      {formatTzs(senderDebit)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">{t('Ada', 'Fee')}</div>
                    <div className="font-mono font-bold text-amber-700 tabular-nums">
                      {formatTzs(feeMeta.fee)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">{t('Mpokeaji Anapata', 'Receiver Gets')}</div>
                    <div className="font-mono font-bold text-emerald-700 tabular-nums">
                      {formatTzs(receiverGets)}
                    </div>
                  </div>
                </div>
                <div className="text-[10px] text-slate-500">
                  {lang === 'sw' ? feeMeta.tierSw : feeMeta.tierEn}
                </div>
              </div>

              {/* Action Buttons (Server-Gated Deposit / Send / Withdraw) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleServerGatedAction('deposit')}
                  className="py-2.5 px-3 rounded-xl border border-emerald-200 bg-white hover:bg-emerald-50 text-emerald-800 font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <ArrowDownLeft className="w-4 h-4 shrink-0" />
                  <span>{t('Weka Pesa (Deposit)', 'Deposit')}</span>
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleServerGatedAction('transfer')}
                  className="py-2.5 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-[#071942] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <ArrowLeftRight className="w-4 h-4 shrink-0" />
                  <span>{t('Tuma Pesa (Send)', 'Send Money')}</span>
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleServerGatedAction('withdraw')}
                  className="py-2.5 px-3 rounded-xl border border-blue-200 bg-white hover:bg-blue-50 text-blue-800 font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <ArrowUpRight className="w-4 h-4 shrink-0" />
                  <span>{t('Toa Pesa (Withdraw)', 'Withdraw')}</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setInnerTab('OPEN_ACCOUNT')}
                className="w-full py-3 rounded-xl bg-[#071942] hover:bg-[#0d2763] text-amber-300 font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <UserPlus className="w-4 h-4 shrink-0" />
                <span>
                  {isRegistered
                    ? t('Fungua Akaunti Yako Sasa', 'Open Your Account Now')
                    : t('Fungua Akaunti ya Majaribio Sasa', 'Open Trial Account Now')}
                </span>
              </button>
            </div>
          )}

          {/* TAB 2: REAL PERSISTENT TRIAL ACCOUNT REGISTRATION */}
          {innerTab === 'OPEN_ACCOUNT' && (
            <div className="space-y-4">
              {createdAccount ? (
                <div className="bg-white rounded-xl border border-emerald-200 p-5 space-y-3 text-center">
                  <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
                  <h3 className="font-display font-bold text-lg text-[#071942]">
                    {t('Akaunti Imefunguliwa!', 'Account Created!')}
                  </h3>
                  <div className="font-mono font-bold text-xl text-[#071942] tracking-wider tabular-nums">
                    {createdAccount.accountNo}
                  </div>
                  <div className="text-slate-700 font-semibold">{createdAccount.fullName}</div>
                  <p className="text-slate-600 leading-relaxed max-w-md mx-auto">
                    {createdAccount.message}
                  </p>
                  <div className="pt-2 flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCreatedAccount(null);
                        setInnerTab('PREVIEW');
                      }}
                      className="px-4 py-2 rounded-lg bg-[#071942] text-amber-300 font-semibold cursor-pointer"
                    >
                      {t('Rudi Kwenye Huduma', 'Back to Services')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCreatedAccount(null)}
                      className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                    >
                      {t('Fungua Nyingine', 'Open Another')}
                    </button>
                  </div>
                </div>
              ) : (
                <form
                  onSubmit={handleOpenAccount}
                  className="bg-white rounded-xl border border-slate-200 p-5 space-y-3.5"
                >
                  <div>
                    <h3 className="font-display font-bold text-base text-[#071942]">
                      {isRegistered
                        ? t('Fungua Akaunti ya Avalon Pay', 'Open Avalon Pay Account')
                        : t(
                            'Fungua Akaunti ya Majaribio (Avalon Pay)',
                            'Open Trial Avalon Pay Account'
                          )}
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {t(
                        'PIN yako inahifadhiwa kwa usalama wa hali ya juu (hashed) na haiwezi kusomwa na mtu yeyote.',
                        'Your PIN is securely hashed on the server and never stored in plain text.'
                      )}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                        {t('Jina Kamili *', 'Full Name *')}
                      </label>
                      <input
                        required
                        minLength={3}
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Mfano: Juma Mwinyi"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                        {t('Namba ya Simu *', 'Phone Number *')}
                      </label>
                      <input
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="0712345678"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                        {t('Namba ya NIDA (Si lazima sasa)', 'NIDA Number (Optional)')}
                      </label>
                      <input
                        value={nidaNumber}
                        onChange={(e) => setNidaNumber(e.target.value)}
                        placeholder="19950101-..."
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                        {t('PIN ya Siri (Tarakimu 4–6) *', 'Secret PIN (4–6 digits) *')}
                      </label>
                      <input
                        required
                        type="password"
                        inputMode="numeric"
                        pattern="\d{4,6}"
                        maxLength={6}
                        value={pin}
                        onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="••••"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono tracking-widest text-slate-900"
                      />
                    </div>
                  </div>
                  <label className="flex items-start gap-2.5 cursor-pointer rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2.5">
                    <input
                      type="checkbox"
                      required
                      checked={acceptedTrialTerms}
                      onChange={(e) => setAcceptedTrialTerms(e.target.checked)}
                      className="mt-0.5 accent-[#071942]"
                    />
                    <span className="text-[11px] text-slate-700 leading-snug">
                      {isRegistered
                        ? t(
                            'Nakubali masharti ya huduma ya Avalon Pay.',
                            'I accept Avalon Pay terms of service.'
                          )
                        : t(
                            'Naelewa kuwa akaunti hii ni ya MAJARIBIO kwa sasa. Avalon Pay haijasajiliwa rasmi na BoT bado — kuweka na kutoa pesa vitafunguliwa punde usajili utakapokamilika.',
                            'I understand this is a TRIAL account. Deposit and withdrawal stay disabled until BoT licensing is complete.'
                          )}
                    </span>
                  </label>
                  <button
                    type="submit"
                    disabled={submittingAccount}
                    className="w-full py-3 rounded-xl bg-[#071942] hover:bg-[#0d2763] disabled:opacity-60 text-amber-300 font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {submittingAccount ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <UserPlus className="w-4 h-4" />
                    )}
                    <span>
                      {isRegistered
                        ? t('Fungua Akaunti', 'Create Account')
                        : t('Fungua Akaunti ya Majaribio', 'Create Trial Account')}
                    </span>
                  </button>
                </form>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="bg-white border-t border-slate-200 px-5 py-3 flex items-center justify-between gap-3 shrink-0 text-[11px] text-slate-500">
          <div className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>
              {isRegistered
                ? t('Leseni imethibitishwa na Mmiliki.', 'License verified by Owner.')
                : t(
                    'Hakuna pesa inayochukuliwa mpaka usajili wa BoT ukamilike.',
                    'Zero funds accepted until BoT registration completes.'
                  )}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold cursor-pointer shrink-0"
          >
            {t('Funga', 'Close')}
          </button>
        </div>
      </div>
    </div>
  );
};
