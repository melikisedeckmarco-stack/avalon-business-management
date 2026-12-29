import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Bell,
  Calendar,
  CheckCircle2,
  CreditCard,
  Download,
  Edit3,
  MessageCircle,
  Printer,
  Receipt,
  Search,
  Smartphone,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  Business,
  BusinessAppState,
  Customer,
  CustomerCreditRepayment,
} from '../../businessTypes.ts';
import type { UserAccount } from '../../types.ts';
import { formatDateTime, formatTzs } from '../../utils/formatters.ts';
import { exportGenericCsv } from '../../utils/storage.ts';
import { Mail } from 'lucide-react';
import {
  printCreditRepaymentThermalReceipt,
  type ThermalPaperWidth,
} from '../../utils/thermalReceipt.ts';
import {
  generateCreditRepaymentReceiptMedia,
  generatePosReceiptMedia,
  triggerDownloadBlob,
} from '../../utils/receiptMedia.ts';
import type {
  DirectMessagePayload,
  DirectMessageResult,
} from '../../utils/messagingClient.ts';
import { SmsPaymentPasteBox } from './SmsPaymentPasteBox.tsx';
import { useLanguage } from '../../i18n.tsx';

type RepaymentMethod = 'CASH' | 'BANK' | 'MOBILE_MONEY';
type CreditBookSubTab = 'UNPAID' | 'PAID' | 'PAYMENTS';

interface CustomersAndLoyaltyViewProps {
  user: UserAccount;
  business: Business;
  state: BusinessAppState;
  onCreateCustomer: (payload: {
    businessId: string;
    name: string;
    phone: string;
    email: string;
    notes: string;
    discountPct: number;
    allowCreditSales: boolean;
    creditLimitTzs: number;
    creditDueDate?: string | null;
  }) => Promise<{ ok: boolean; error?: string }>;
  onUpdateCustomer?: (
    customerId: string,
    payload: {
      name?: string;
      phone?: string;
      email?: string;
      notes?: string;
      discountPct?: number;
      allowCreditSales?: boolean;
      creditLimitTzs?: number;
      creditDueDate?: string | null;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  onRepayCredit: (
    customerId: string,
    payload: {
      amountTzs: number;
      method?: RepaymentMethod;
      reference?: string;
      notes?: string;
      branchId?: string;
      shiftId?: string;
    }
  ) => Promise<{
    ok: boolean;
    error?: string;
    customer?: Customer;
    repayment?: CustomerCreditRepayment;
    paidInFull?: boolean;
    linkedShiftUpdated?: boolean;
  }>;
  onSendCreditReminder?: (
    customerId: string,
    channel: 'WHATSAPP' | 'SMS'
  ) => Promise<{ ok: boolean; error?: string }>;
  onBulkCreditReminders?: (
    businessId: string,
    channel: 'WHATSAPP' | 'SMS',
    overdueOnly: boolean
  ) => Promise<{ ok: boolean; sentCount?: number; targeted?: number; error?: string }>;
  onSendDirectMessage?: (payload: DirectMessagePayload) => Promise<DirectMessageResult>;
}

function getEatTodayIso(offsetDays = 0): string {
  return new Date(Date.now() + 3 * 3600_000 + offsetDays * 86400_000)
    .toISOString()
    .slice(0, 10);
}

export const CustomersAndLoyaltyView: React.FC<CustomersAndLoyaltyViewProps> = ({
  user,
  business,
  state,
  onCreateCustomer,
  onUpdateCustomer,
  onRepayCredit,
  onSendCreditReminder,
  onBulkCreditReminders,
  onSendDirectMessage,
}) => {
  const { t } = useLanguage();
  const canManage =
    user.role === 'OWNER' ||
    user.role === 'BUSINESS_MANAGER' ||
    user.role === 'MANAGER' ||
    Boolean(user.permissions?.canManageCustomers);
  const canAuthorizeCredit =
    user.role === 'OWNER' || user.role === 'BUSINESS_MANAGER' || user.role === 'MANAGER';

  const [tab, setTab] = useState<'ALL' | 'CREDIT_BOOK'>('ALL');
  const [creditSubTab, setCreditSubTab] = useState<CreditBookSubTab>('UNPAID');
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [editTarget, setEditTarget] = useState<Customer | null>(null);
  const [inspectCustomer, setInspectCustomer] = useState<Customer | null>(null);
  const [inspectTab, setInspectTab] = useState<'SALES' | 'REPAYMENTS'>('SALES');

  // Repay Credit Modal State
  const [repayTarget, setRepayTarget] = useState<Customer | null>(null);
  const [repayAmount, setRepayAmount] = useState('');
  const [repayMethod, setRepayMethod] = useState<RepaymentMethod>('CASH');
  const [repayReference, setRepayReference] = useState('');
  const [repayNotes, setRepayNotes] = useState('');
  const [submittingRepay, setSubmittingRepay] = useState(false);

  const [sendingReminderKey, setSendingReminderKey] = useState<string | null>(null);
  const [bulkSending, setBulkSending] = useState<'WHATSAPP' | 'SMS' | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
    repayment?: CustomerCreditRepayment;
  } | null>(null);
  const [thermalWidth, setThermalWidth] = useState<ThermalPaperWidth>(80);

  // Create Form
  const [cName, setCName] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cEmail, setCEmail] = useState('');
  const [cNotes, setCNotes] = useState('');
  const [cDiscount, setCDiscount] = useState('0');
  const [cAllowCredit, setCAllowCredit] = useState(false);
  const [cCreditLimit, setCCreditLimit] = useState('0');
  const [cCreditDueDate, setCCreditDueDate] = useState('');

  // Edit Form
  const [eName, setEName] = useState('');
  const [ePhone, setEPhone] = useState('');
  const [eEmail, setEEmail] = useState('');
  const [eNotes, setENotes] = useState('');
  const [eDiscount, setEDiscount] = useState('0');
  const [eAllowCredit, setEAllowCredit] = useState(false);
  const [eCreditLimit, setECreditLimit] = useState('0');
  const [eCreditDueDate, setECreditDueDate] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const todayEatIso = getEatTodayIso(0);
  const soonEatIso = getEatTodayIso(3);

  const formatMethodLabel = (method: RepaymentMethod): string => {
    if (method === 'MOBILE_MONEY') return t('Simu (M-Pesa/Tigo)', 'Mobile Money');
    if (method === 'BANK') return t('Benki', 'Bank');
    return t('Taslimu (Cash)', 'Cash');
  };

  const allBizCustomers = useMemo(
    () => state.customers.filter((c) => c.businessId === business.id),
    [state.customers, business.id]
  );

  const bizRepayments = useMemo(
    () =>
      (state.creditRepayments || [])
        .filter((r) => r.businessId === business.id)
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
    [state.creditRepayments, business.id]
  );

  const repaymentMetaByCustId = useMemo(() => {
    const grouped: Record<string, CustomerCreditRepayment[]> = {};
    const totalByCust: Record<string, number> = {};
    const lastByCust: Record<string, CustomerCreditRepayment> = {};
    for (const r of bizRepayments) {
      if (!grouped[r.customerId]) {
        grouped[r.customerId] = [];
        lastByCust[r.customerId] = r;
      }
      grouped[r.customerId].push(r);
      totalByCust[r.customerId] = (totalByCust[r.customerId] || 0) + r.amountTzs;
    }
    return { grouped, totalByCust, lastByCust };
  }, [bizRepayments]);

  const debtors = useMemo(
    () => allBizCustomers.filter((c) => c.creditBalanceTzs > 0),
    [allBizCustomers]
  );

  const paidCustomers = useMemo(
    () =>
      allBizCustomers
        .filter(
          (c) =>
            c.creditBalanceTzs <= 0 &&
            Boolean(repaymentMetaByCustId.grouped[c.id]?.length)
        )
        .sort((a, b) => {
          const aTime = repaymentMetaByCustId.lastByCust[a.id]?.createdAt || '';
          const bTime = repaymentMetaByCustId.lastByCust[b.id]?.createdAt || '';
          return bTime.localeCompare(aTime);
        }),
    [allBizCustomers, repaymentMetaByCustId]
  );

  const overdueDebtors = useMemo(
    () => debtors.filter((c) => Boolean(c.creditDueDate && c.creditDueDate < todayEatIso)),
    [debtors, todayEatIso]
  );

  const visibleCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base =
      tab === 'CREDIT_BOOK'
        ? creditSubTab === 'PAID'
          ? paidCustomers
          : debtors
        : allBizCustomers;

    const list = base.filter((c) => {
      if (
        q &&
        !c.name.toLowerCase().includes(q) &&
        !c.phone.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    if (tab === 'CREDIT_BOOK' && creditSubTab === 'UNPAID') {
      return [...list].sort((a, b) => {
        const aOver = a.creditDueDate && a.creditDueDate < todayEatIso ? 1 : 0;
        const bOver = b.creditDueDate && b.creditDueDate < todayEatIso ? 1 : 0;
        if (aOver !== bOver) return bOver - aOver;
        return b.creditBalanceTzs - a.creditBalanceTzs;
      });
    }
    return list;
  }, [allBizCustomers, debtors, paidCustomers, tab, creditSubTab, search, todayEatIso]);

  const visibleRepayments = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return bizRepayments;
    return bizRepayments.filter(
      (r) =>
        r.customerName.toLowerCase().includes(q) ||
        r.reference.toLowerCase().includes(q) ||
        r.notes.toLowerCase().includes(q) ||
        r.recordedByName.toLowerCase().includes(q)
    );
  }, [bizRepayments, search]);

  const totalPoints = allBizCustomers.reduce((acc, c) => acc + c.loyaltyPoints, 0);
  const totalCreditReceivable = debtors.reduce((acc, c) => acc + c.creditBalanceTzs, 0);
  const totalRepaidAllTime = bizRepayments.reduce((acc, r) => acc + r.amountTzs, 0);

  const customerHistory = useMemo(() => {
    if (!inspectCustomer) return [];
    return state.sales.filter(
      (s) => s.businessId === business.id && s.customerId === inspectCustomer.id
    );
  }, [inspectCustomer, state.sales, business.id]);

  const inspectCustomerRepayments = useMemo(() => {
    if (!inspectCustomer) return [];
    return repaymentMetaByCustId.grouped[inspectCustomer.id] || [];
  }, [inspectCustomer, repaymentMetaByCustId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await onCreateCustomer({
      businessId: business.id,
      name: cName.trim(),
      phone: cPhone.trim(),
      email: cEmail.trim(),
      notes: cNotes.trim(),
      discountPct: Number(cDiscount || 0),
      allowCreditSales: canAuthorizeCredit ? cAllowCredit : false,
      creditLimitTzs: canAuthorizeCredit && cAllowCredit ? Number(cCreditLimit || 0) : 0,
      creditDueDate:
        canAuthorizeCredit && cAllowCredit && cCreditDueDate.trim()
          ? cCreditDueDate.trim()
          : null,
    });
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.error || t('Imeshindwa kusajili mteja.', 'Could not register customer.'),
      });
      return;
    }
    setShowCreate(false);
    setCName('');
    setCPhone('');
    setCEmail('');
    setCNotes('');
    setCDiscount('0');
    setCAllowCredit(false);
    setCCreditLimit('0');
    setCCreditDueDate('');
    setFeedback({ type: 'ok', text: t('Mteja amesajiliwa.', 'Customer registered.') });
  };

  const openEditModal = (c: Customer) => {
    setEditTarget(c);
    setEName(c.name);
    setEPhone(c.phone);
    setEEmail(c.email);
    setENotes(c.notes);
    setEDiscount(String(c.discountPct || 0));
    setEAllowCredit(Boolean(c.allowCreditSales));
    setECreditLimit(String(c.creditLimitTzs || 0));
    setECreditDueDate(c.creditDueDate || '');
  };

  const handleUpdateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || !onUpdateCustomer || savingEdit) return;
    setSavingEdit(true);
    try {
      const res = await onUpdateCustomer(editTarget.id, {
        name: eName.trim(),
        phone: ePhone.trim(),
        email: eEmail.trim(),
        notes: eNotes.trim(),
        discountPct: Number(eDiscount || 0),
        creditDueDate: eCreditDueDate.trim() || null,
        ...(canAuthorizeCredit
          ? {
              allowCreditSales: eAllowCredit,
              creditLimitTzs: eAllowCredit ? Number(eCreditLimit || 0) : 0,
            }
          : {}),
      });
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.error || t('Imeshindwa kusasisha mteja.', 'Failed to update customer.'),
        });
        return;
      }
      setEditTarget(null);
      setFeedback({
        type: 'ok',
        text: t(
          'Taarifa za mteja na masharti ya mkopo zimehifadhiwa.',
          'Customer details and credit terms saved.'
        ),
      });
    } finally {
      setSavingEdit(false);
    }
  };

  const openCashShift = useMemo(() => {
    const openShifts = state.shifts.filter(
      (s) => s.businessId === business.id && s.status === 'OPEN'
    );
    return (
      openShifts.find((s) => s.openedByUserId === user.id) ||
      (user.branchId ? openShifts.find((s) => s.branchId === user.branchId) : undefined) ||
      openShifts[0] ||
      null
    );
  }, [state.shifts, business.id, user.id, user.branchId]);

  const openRepayModal = (c: Customer) => {
    setRepayTarget(c);
    setRepayAmount(String(c.creditBalanceTzs));
    setRepayMethod('CASH');
    setRepayReference('');
    setRepayNotes('');
  };

  const handleRepay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayTarget || submittingRepay) return;
    const numericAmount = Number(repayAmount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setFeedback({
        type: 'err',
        text: t('Weka kiasi sahihi cha malipo.', 'Enter a valid repayment amount.'),
      });
      return;
    }

    setSubmittingRepay(true);
    try {
      const targetName = repayTarget.name;
      const beforeBalance = repayTarget.creditBalanceTzs;
      const res = await onRepayCredit(repayTarget.id, {
        amountTzs: numericAmount,
        method: repayMethod,
        reference: repayReference.trim(),
        notes: repayNotes.trim(),
        ...(repayMethod === 'CASH' && openCashShift
          ? { branchId: openCashShift.branchId, shiftId: openCashShift.id }
          : {}),
      });
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.error || t('Malipo yameshindikana.', 'Repayment failed.'),
        });
        return;
      }

      const applied = res.repayment?.amountTzs ?? Math.min(numericAmount, beforeBalance);
      const afterBalance =
        res.repayment?.balanceAfterTzs ??
        res.customer?.creditBalanceTzs ??
        Math.max(0, beforeBalance - applied);
      const isPaidInFull = Boolean(res.paidInFull ?? afterBalance === 0);
      const shiftTail = res.linkedShiftUpdated
        ? t(' · Imeongezwa kwenye droo ya zamu ya POS.', ' · Added to open POS cash drawer.')
        : '';

      setRepayTarget(null);
      setRepayAmount('');
      setRepayReference('');
      setRepayNotes('');
      setFeedback({
        type: 'ok',
        repayment: res.repayment,
        text: isPaidInFull
          ? t(
              `${targetName} amekamilisha deni lote (${formatTzs(applied)})! Hali: AMELIPA KAMILI (Salio: TZS 0).${shiftTail}`,
              `${targetName} has paid off the entire debt (${formatTzs(applied)})! Status: PAID IN FULL (Balance: TZS 0).${shiftTail}`
            )
          : t(
              `Malipo ya ${formatTzs(applied)} yamerekodiwa kwa ${targetName}. Salio lililobaki ni ${formatTzs(afterBalance)}.${shiftTail}`,
              `Repayment of ${formatTzs(applied)} recorded for ${targetName}. Remaining balance: ${formatTzs(afterBalance)}.${shiftTail}`
            ),
      });
    } finally {
      setSubmittingRepay(false);
    }
  };

  const handleSingleReminder = async (c: Customer, channel: 'WHATSAPP' | 'SMS') => {
    if (!onSendCreditReminder || sendingReminderKey) return;
    const key = `${c.id}:${channel}`;
    setSendingReminderKey(key);
    setFeedback(null);
    try {
      const res = await onSendCreditReminder(c.id, channel);
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.error || t('Imeshindwa kutuma ukumbusho wa deni.', 'Could not send debt reminder.'),
        });
        return;
      }
      setFeedback({
        type: 'ok',
        text: t(
          `Ukumbusho wa deni (${channel}) umetumwa/kuwekwa foleni kwa ${c.name}.`,
          `Debt reminder (${channel}) sent/queued for ${c.name}.`
        ),
      });
    } finally {
      setSendingReminderKey(null);
    }
  };

  const handleBulkReminder = async (channel: 'WHATSAPP' | 'SMS', overdueOnly: boolean) => {
    if (!onBulkCreditReminders || bulkSending) return;
    setBulkSending(channel);
    setFeedback(null);
    try {
      const res = await onBulkCreditReminders(business.id, channel, overdueOnly);
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.error || t('Imeshindwa kutuma vikumbusho vya jumla.', 'Failed to dispatch bulk reminders.'),
        });
        return;
      }
      setFeedback({
        type: 'ok',
        text: t(
          `Vikumbusho ${res.sentCount ?? 0} kati ya ${res.targeted ?? 0} vimetumwa kupitia ${channel}.`,
          `${res.sentCount ?? 0} of ${res.targeted ?? 0} debt reminder(s) dispatched via ${channel}.`
        ),
      });
    } finally {
      setBulkSending(null);
    }
  };

  const handleExportRepaymentsCsv = () => {
    const headers = [
      'Tarehe',
      'Mteja',
      'Kiasi Alicholipa (TZS)',
      'Njia ya Malipo',
      'Kumbukumbu',
      'Salio Kabla (TZS)',
      'Salio Baada (TZS)',
      'Hali ya Deni',
      'Maelezo',
      'Aliyepokea',
    ];
    const rows = visibleRepayments.map((r) => [
      formatDateTime(r.createdAt),
      r.customerName,
      r.amountTzs,
      formatMethodLabel(r.method),
      r.reference || '',
      r.balanceBeforeTzs,
      r.balanceAfterTzs,
      r.paidInFull ? 'AMELIPA KAMILI' : 'MALIPO YA SEHEMU',
      r.notes || '',
      r.recordedByName,
    ]);
    exportGenericCsv(headers, rows, `daftari-madeni-malipo-${business.code.toLowerCase()}`);
  };

  const parsedRepayNum = Number(repayAmount);
  const projectedBalance = repayTarget
    ? Math.max(0, repayTarget.creditBalanceTzs - (Number.isFinite(parsedRepayNum) ? Math.max(0, parsedRepayNum) : 0))
    : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-royal-950">
            {t('Wateja, Pointi & Daftari la Madeni', 'Customers, Loyalty & Credit Book')} · {business.name}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            {t(
              `Wasifu wa wateja, pointi za uaminifu (${business.loyaltyEarnTzsPerPoint.toLocaleString()} TZS = pointi 1), tarehe za ahadi za mkopo, historia ya malipo na vikumbusho vya WhatsApp/SMS.`,
              `Customer profiles, loyalty points (${business.loyaltyEarnTzsPerPoint.toLocaleString()} TZS = 1 pt), credit due dates, repayment ledger, and WhatsApp/SMS debt reminders.`
            )}
          </p>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="min-h-[44px] px-4 rounded-xl bg-royal-900 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer self-start"
          >
            <UserPlus className="w-4 h-4 text-amber-400" />
            <span>{t('Sajili Mteja', 'Register Customer')}</span>
          </button>
        )}
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500 font-medium flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-royal-800" /> {t('Wateja Waliosajiliwa', 'Registered Customers')}
          </div>
          <div className="mt-1 font-display text-xl font-bold text-royal-950 tabular-nums">
            {allBizCustomers.length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500 font-medium flex items-center gap-1.5">
            <Award className="w-3.5 h-3.5 text-amber-600" /> {t('Pointi Zilizobaki', 'Outstanding Loyalty Points')}
          </div>
          <div className="mt-1 font-display text-xl font-bold text-royal-950 tabular-nums">
            {totalPoints.toLocaleString()} {t('pt', 'pts')}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500 font-medium flex items-center gap-1.5">
            <CreditCard className="w-3.5 h-3.5 text-emerald-700" /> {t('Daftari la Madeni', 'Credit Receivables')}
          </div>
          <div className="mt-1 font-display text-xl font-bold text-amber-800 tabular-nums">
            {formatTzs(totalCreditReceivable)}
          </div>
          <div className="text-[11px] text-slate-600 mt-0.5 tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span>
              {debtors.length} {t('wadaiwa', 'debtors')}
            </span>
            {overdueDebtors.length > 0 && (
              <span className="text-red-700 font-semibold">
                · {overdueDebtors.length} {t('wamechelewa', 'overdue')}
              </span>
            )}
            {bizRepayments.length > 0 && (
              <span className="text-emerald-800 font-medium">
                · {t('Yamekusanywa:', 'Collected:')} {formatTzs(totalRepaidAllTime)} ({paidCustomers.length}{' '}
                {t('wamemaliza', 'settled')})
              </span>
            )}
          </div>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-medium flex flex-wrap items-center justify-between gap-3 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <span>{feedback.text}</span>
          <div className="flex items-center gap-2 shrink-0">
            {feedback.repayment && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    printCreditRepaymentThermalReceipt({
                      business,
                      customer: allBizCustomers.find(
                        (c) => c.id === feedback.repayment?.customerId
                      ),
                      repayment: feedback.repayment!,
                      widthMm: 58,
                    })
                  }
                  className="px-2.5 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-900 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer hover:bg-emerald-100"
                >
                  <Printer className="w-3 h-3" />
                  <span>58mm</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    printCreditRepaymentThermalReceipt({
                      business,
                      customer: allBizCustomers.find(
                        (c) => c.id === feedback.repayment?.customerId
                      ),
                      repayment: feedback.repayment!,
                      widthMm: 80,
                    })
                  }
                  className="px-2.5 py-1.5 rounded-lg bg-royal-900 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Printer className="w-3 h-3 text-amber-300" />
                  <span>80mm</span>
                </button>
              </>
            )}
            <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Primary Tabs + Bulk Credit Reminders */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setTab('ALL')}
            className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold cursor-pointer ${
              tab === 'ALL'
                ? 'bg-royal-900 text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {t(`Wateja Wote (${allBizCustomers.length})`, `All Customers (${allBizCustomers.length})`)}
          </button>
          <button
            type="button"
            onClick={() => setTab('CREDIT_BOOK')}
            className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              tab === 'CREDIT_BOOK'
                ? 'bg-amber-500 text-royal-950 font-bold'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <CreditCard className="w-3.5 h-3.5" />
            <span>
              {t(`Daftari la Madeni (${debtors.length})`, `Credit Book (${debtors.length})`)}
            </span>
          </button>
        </div>

        {tab === 'CREDIT_BOOK' && creditSubTab === 'UNPAID' && canAuthorizeCredit && onBulkCreditReminders && debtors.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={bulkSending !== null}
              onClick={() => void handleBulkReminder('WHATSAPP', overdueDebtors.length > 0)}
              className="min-h-[40px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>
                {bulkSending === 'WHATSAPP'
                  ? t('Inatuma...', 'Sending...')
                  : overdueDebtors.length > 0
                  ? t(`Kumbusha Waliochelewa WA (${overdueDebtors.length})`, `Remind Overdue WA (${overdueDebtors.length})`)
                  : t('Kumbusha Wadaiwa Wote WA', 'Remind All Debtors WA')}
              </span>
            </button>
            <button
              type="button"
              disabled={bulkSending !== null}
              onClick={() => void handleBulkReminder('SMS', overdueDebtors.length > 0)}
              className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 text-royal-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>
                {bulkSending === 'SMS'
                  ? t('Inatuma...', 'Sending...')
                  : t('Kumbusha kwa SMS', 'Remind via SMS')}
              </span>
            </button>
          </div>
        )}

        {tab === 'CREDIT_BOOK' && creditSubTab === 'PAYMENTS' && visibleRepayments.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg text-[11px] font-semibold">
              {([58, 80] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setThermalWidth(w)}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    thermalWidth === w ? 'bg-white text-royal-950 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {w}mm
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleExportRepaymentsCsv}
              className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-royal-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('Pakua CSV ya Malipo', 'Export Repayments CSV')}</span>
            </button>
          </div>
        )}
      </div>

      {/* Credit Book Sub-Tabs */}
      {tab === 'CREDIT_BOOK' && (
        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-xl w-fit">
          <button
            type="button"
            onClick={() => setCreditSubTab('UNPAID')}
            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              creditSubTab === 'UNPAID'
                ? 'bg-white text-royal-950 shadow-sm'
                : 'text-slate-600 hover:text-royal-950'
            }`}
          >
            {t(`Wanaodaiwa Sasa (${debtors.length})`, `Unpaid Debtors (${debtors.length})`)}
          </button>
          <button
            type="button"
            onClick={() => setCreditSubTab('PAID')}
            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              creditSubTab === 'PAID'
                ? 'bg-white text-emerald-800 shadow-sm'
                : 'text-slate-600 hover:text-royal-950'
            }`}
          >
            {t(`Waliolipa Kamili (${paidCustomers.length})`, `Settled / Paid (${paidCustomers.length})`)}
          </button>
          <button
            type="button"
            onClick={() => setCreditSubTab('PAYMENTS')}
            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              creditSubTab === 'PAYMENTS'
                ? 'bg-white text-royal-950 shadow-sm'
                : 'text-slate-600 hover:text-royal-950'
            }`}
          >
            {t(`Historia ya Malipo (${bizRepayments.length})`, `Repayment Ledger (${bizRepayments.length})`)}
          </button>
        </div>
      )}

      {/* Search */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={
            tab === 'CREDIT_BOOK' && creditSubTab === 'PAYMENTS'
              ? t(
                  'Tafuta malipo kwa jina la mteja, kumbukumbu au aliyepokea...',
                  'Search repayments by customer, reference or staff...'
                )
              : t('Tafuta mteja kwa jina au simu...', 'Search customer by name or phone...')
          }
          className="w-full h-11 pl-10 pr-3 rounded-xl border border-slate-200 bg-white text-sm"
        />
      </div>

      {/* Content Area: Repayment Ledger Table vs Customer Cards */}
      {tab === 'CREDIT_BOOK' && creditSubTab === 'PAYMENTS' ? (
        visibleRepayments.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
            {t(
              'Hakuna malipo ya madeni yaliyorekodiwa bado.',
              'No credit repayments have been recorded yet.'
            )}
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <th className="py-3 px-4">{t('Tarehe', 'Date')}</th>
                    <th className="py-3 px-4">{t('Mteja', 'Customer')}</th>
                    <th className="py-3 px-4 text-right">{t('Alicholipa', 'Paid Amount')}</th>
                    <th className="py-3 px-4">{t('Njia & Kumbukumbu', 'Method & Ref')}</th>
                    <th className="py-3 px-4 text-right">{t('Salio Kabla → Baada', 'Balance Before → After')}</th>
                    <th className="py-3 px-4">{t('Hali', 'Status')}</th>
                    <th className="py-3 px-4">{t('Aliyepokea', 'Recorded By')}</th>
                    <th className="py-3 px-4 text-right">{t('Risiti', 'Print')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs tabular-nums">
                  {visibleRepayments.map((r) => {
                    const matchedCustomer = allBizCustomers.find((c) => c.id === r.customerId);
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                          {formatDateTime(r.createdAt)}
                        </td>
                        <td className="py-3 px-4 font-semibold text-royal-950">
                          {matchedCustomer ? (
                            <button
                              type="button"
                              onClick={() => {
                                setInspectCustomer(matchedCustomer);
                                setInspectTab('REPAYMENTS');
                              }}
                              className="hover:underline text-left cursor-pointer"
                            >
                              {r.customerName}
                            </button>
                          ) : (
                            r.customerName
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-emerald-800 whitespace-nowrap">
                          {formatTzs(r.amountTzs)}
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          <div className="font-medium text-royal-950">{formatMethodLabel(r.method)}</div>
                          {(r.reference || r.notes) && (
                            <div className="text-[11px] text-slate-500 truncate max-w-[200px]">
                              {[r.reference, r.notes].filter(Boolean).join(' · ')}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-slate-700 whitespace-nowrap">
                          {formatTzs(r.balanceBeforeTzs)} →{' '}
                          <span className={r.balanceAfterTzs === 0 ? 'text-emerald-700 font-bold' : 'text-amber-800 font-semibold'}>
                            {formatTzs(r.balanceAfterTzs)}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`text-[11px] font-bold ${
                              r.paidInFull ? 'text-emerald-700' : 'text-amber-800'
                            }`}
                          >
                            {r.paidInFull
                              ? t('AMELIPA KAMILI', 'PAID IN FULL')
                              : t('MALIPO YA SEHEMU', 'PARTIAL PAYMENT')}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">{r.recordedByName}</td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              printCreditRepaymentThermalReceipt({
                                business,
                                customer: matchedCustomer,
                                repayment: r,
                                widthMm: thermalWidth,
                              })
                            }
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-[11px] font-semibold text-royal-900 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Printer className="w-3 h-3" />
                            <span>{thermalWidth}mm</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile List */}
            <div className="md:hidden divide-y divide-slate-100">
              {visibleRepayments.map((r) => (
                <div key={r.id} className="p-4 space-y-1.5 text-xs tabular-nums">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-royal-950">{r.customerName}</div>
                      <div className="text-[11px] text-slate-500">{formatDateTime(r.createdAt)}</div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-bold text-emerald-800">{formatTzs(r.amountTzs)}</div>
                      <div
                        className={`text-[11px] font-bold ${
                          r.paidInFull ? 'text-emerald-700' : 'text-amber-800'
                        }`}
                      >
                        {r.paidInFull
                          ? t('AMELIPA KAMILI', 'PAID IN FULL')
                          : t('MALIPO YA SEHEMU', 'PARTIAL PAYMENT')}
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-600">
                    {formatMethodLabel(r.method)}
                    {r.reference ? ` · ${r.reference}` : ''}
                    {r.notes ? ` · ${r.notes}` : ''}
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
                    <span className="font-mono">
                      {formatTzs(r.balanceBeforeTzs)} → {formatTzs(r.balanceAfterTzs)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        printCreditRepaymentThermalReceipt({
                          business,
                          customer: allBizCustomers.find((c) => c.id === r.customerId),
                          repayment: r,
                          widthMm: thermalWidth,
                        })
                      }
                      className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-royal-900 font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Printer className="w-3 h-3" />
                      <span>{thermalWidth}mm</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )
      ) : visibleCustomers.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
          {tab === 'CREDIT_BOOK' && creditSubTab === 'UNPAID'
            ? t('Hakuna mteja mwenye deni la mkopo kwa sasa.', 'No customers currently have an outstanding credit balance.')
            : tab === 'CREDIT_BOOK' && creditSubTab === 'PAID'
            ? t('Hakuna mteja aliyekamilisha malipo ya deni bado.', 'No customers have completed credit repayments yet.')
            : t('Hakuna mteja anayelingana na utafutaji huu.', 'No customers match this search.')}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {visibleCustomers.map((c) => {
            const hasDebt = c.creditBalanceTzs > 0;
            const isOverdue = hasDebt && Boolean(c.creditDueDate && c.creditDueDate < todayEatIso);
            const isDueSoon =
              hasDebt &&
              !isOverdue &&
              Boolean(c.creditDueDate && c.creditDueDate <= soonEatIso);
            const hasValidPhone = (c.phone || '').replace(/\D+/g, '').length >= 9;
            const lastRepayment = repaymentMetaByCustId.lastByCust[c.id];
            const totalRepaid = repaymentMetaByCustId.totalByCust[c.id] || 0;
            const isSettled = !hasDebt && Boolean(lastRepayment);

            return (
              <div
                key={c.id}
                className={`bg-white border rounded-2xl p-4 space-y-3 ${
                  isOverdue
                    ? 'border-red-300 bg-red-50/20'
                    : isDueSoon
                    ? 'border-amber-300'
                    : isSettled && tab === 'CREDIT_BOOK'
                    ? 'border-emerald-200 bg-emerald-50/15'
                    : 'border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display font-bold text-sm text-royal-950">{c.name}</h3>
                      {isOverdue && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-100 text-red-800 text-[10px] font-bold">
                          <AlertTriangle className="w-3 h-3" />
                          <span>{t('Deni Limechelewa', 'Overdue')}</span>
                        </span>
                      )}
                      {isDueSoon && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                          <Calendar className="w-3 h-3" />
                          <span>{t('Ahadi Karibu', 'Due Soon')}</span>
                        </span>
                      )}
                      {isSettled && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>{t('AMELIPA DENI', 'PAID IN FULL')}</span>
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {c.phone || t('Hakuna simu', 'No phone')} {c.email ? `· ${c.email}` : ''}
                    </div>
                    {c.notes && <p className="text-[11px] text-slate-500 mt-1">{c.notes}</p>}
                  </div>
                  <div className="text-right tabular-nums">
                    <span className="text-xs font-mono font-bold text-amber-900">
                      {c.loyaltyPoints} {t('pt', 'pts')}
                    </span>
                    {c.discountPct > 0 && (
                      <div className="text-[11px] text-emerald-700 font-semibold mt-0.5">
                        {t(`Punguzo ${c.discountPct}%`, `${c.discountPct}% Discount`)}
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs bg-slate-50 rounded-xl p-2.5 tabular-nums">
                  <div>
                    <div className="text-[10px] text-slate-500">{t('Jumla Manunuzi', 'Total Spent')}</div>
                    <div className="font-mono font-semibold text-royal-950">
                      {formatTzs(c.totalSpentTzs)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">{t('Ziara', 'Visits')}</div>
                    <div className="font-mono font-semibold text-royal-950">{c.visitCount}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">{t('Deni la Mkopo', 'Credit Owed')}</div>
                    <div
                      className={`font-mono font-semibold ${
                        isOverdue
                          ? 'text-red-700'
                          : isSettled
                          ? 'text-emerald-700'
                          : hasDebt
                          ? 'text-amber-800'
                          : 'text-slate-600'
                      }`}
                    >
                      {isSettled
                        ? t('TZS 0 · Amelipa', 'TZS 0 · Paid')
                        : c.allowCreditSales || c.creditBalanceTzs > 0
                        ? formatTzs(c.creditBalanceTzs)
                        : t('Imezimwa', 'Disabled')}
                    </div>
                  </div>
                </div>

                {(c.creditDueDate || c.lastCreditReminderAt || lastRepayment) && (
                  <div className="space-y-1 text-[11px] text-slate-600 px-1 tabular-nums">
                    {(c.creditDueDate || c.lastCreditReminderAt) && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {c.creditDueDate && (
                          <span className={isOverdue ? 'text-red-700 font-semibold' : ''}>
                            {t('Ahadi ya Kulipa:', 'Due Date:')}{' '}
                            <strong className="font-mono">{c.creditDueDate}</strong>
                          </span>
                        )}
                        {c.lastCreditReminderAt && (
                          <span className="text-slate-500">
                            {t('Ukumbusho wa Mwisho:', 'Last Reminded:')}{' '}
                            {formatDateTime(c.lastCreditReminderAt)}
                          </span>
                        )}
                      </div>
                    )}
                    {lastRepayment && (
                      <div className="text-emerald-800">
                        {hasDebt
                          ? t('Malipo ya sehemu ya mwisho:', 'Last partial payment:')
                          : t('Malipo ya mwisho:', 'Last settlement:')}{' '}
                        <strong className="font-mono">{formatTzs(lastRepayment.amountTzs)}</strong>{' '}
                        ({formatDateTime(lastRepayment.createdAt)}) ·{' '}
                        {t('Jumla aliyolipa:', 'Total repaid:')}{' '}
                        <strong className="font-mono">{formatTzs(totalRepaid)}</strong>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setInspectCustomer(c);
                        setInspectTab(
                          tab === 'CREDIT_BOOK' && lastRepayment ? 'REPAYMENTS' : 'SALES'
                        );
                      }}
                      className="min-h-[40px] px-3 rounded-xl border border-slate-200 text-xs font-semibold text-royal-900 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      <span>{t('Historia', 'History')}</span>
                    </button>
                    {canManage && onUpdateCustomer && (
                      <button
                        type="button"
                        onClick={() => openEditModal(c)}
                        className="min-h-[40px] px-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>{t('Hariri', 'Edit')}</span>
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {canManage && hasDebt && hasValidPhone && onSendCreditReminder && (
                      <>
                        <button
                          type="button"
                          disabled={sendingReminderKey !== null}
                          onClick={() => void handleSingleReminder(c, 'WHATSAPP')}
                          className="min-h-[40px] px-3 rounded-xl bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                          title={t('Tuma ukumbusho WhatsApp', 'Send WhatsApp debt reminder')}
                        >
                          <Bell className="w-3.5 h-3.5" />
                          <span>{sendingReminderKey === `${c.id}:WHATSAPP` ? '...' : 'WA'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={sendingReminderKey !== null}
                          onClick={() => void handleSingleReminder(c, 'SMS')}
                          className="min-h-[40px] px-3 rounded-xl bg-slate-50 border border-slate-200 hover:bg-slate-100 text-royal-950 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                          title={t('Tuma ukumbusho SMS', 'Send SMS debt reminder')}
                        >
                          <Smartphone className="w-3.5 h-3.5" />
                          <span>{sendingReminderKey === `${c.id}:SMS` ? '...' : 'SMS'}</span>
                        </button>
                      </>
                    )}

                    {canManage && hasDebt && (
                      <button
                        type="button"
                        onClick={() => openRepayModal(c)}
                        className="min-h-[40px] px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
                      >
                        {t('Lipa Mkopo', 'Repay Credit')}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Customer Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleCreate}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-6 space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950">
                {t('Sajili Mteja', 'Register Customer')}
              </h2>
              <button type="button" onClick={() => setShowCreate(false)} className="cursor-pointer">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <input
              type="text"
              required
              placeholder={t('Jina Kamili la Mteja *', 'Customer Full Name *')}
              value={cName}
              onChange={(e) => setCName(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm"
            />
            <input
              type="text"
              placeholder={t('Simu (+255 ...)', 'Phone (+255 ...)')}
              value={cPhone}
              onChange={(e) => setCPhone(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
            />
            <input
              type="email"
              placeholder={t('Barua pepe (hiari)', 'Email (optional)')}
              value={cEmail}
              onChange={(e) => setCEmail(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
            />
            <input
              type="text"
              placeholder={t('Maelezo ya mteja / mapendeleo', 'Customer notes / preferences')}
              value={cNotes}
              onChange={(e) => setCNotes(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
            />
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('Punguzo la Kawaida la Mteja (%)', 'Default Customer Discount (%)')}
              </label>
              <input
                type="number"
                min={0}
                max={50}
                value={cDiscount}
                onChange={(e) => setCDiscount(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs font-mono"
              />
            </div>

            {canAuthorizeCredit && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-royal-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cAllowCredit}
                    onChange={(e) => setCAllowCredit(e.target.checked)}
                    className="w-4 h-4 accent-royal-900"
                  />
                  <span>{t('Idhinisha Mauzo ya Mkopo', 'Authorize Credit Sales')}</span>
                </label>
                {cAllowCredit && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {t('Ukomo wa Mkopo (TZS)', 'Credit Limit (TZS)')}
                      </label>
                      <input
                        type="number"
                        min={0}
                        placeholder="TZS"
                        value={cCreditLimit}
                        onChange={(e) => setCCreditLimit(e.target.value)}
                        className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {t('Tarehe ya Ahadi (Hiari)', 'Due Date (Optional)')}
                      </label>
                      <input
                        type="date"
                        value={cCreditDueDate}
                        onChange={(e) => setCCreditDueDate(e.target.value)}
                        className="w-full h-10 px-2.5 rounded-lg border border-slate-200 text-xs bg-white"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer"
              >
                {t('Hifadhi Mteja', 'Save Customer')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Customer & Credit Terms Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleUpdateCustomer}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-6 space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950">
                {t('Hariri Mteja & Masharti ya Mkopo', 'Edit Customer & Credit Terms')}
              </h2>
              <button type="button" onClick={() => setEditTarget(null)} className="cursor-pointer">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <input
              type="text"
              required
              placeholder={t('Jina Kamili *', 'Full Name *')}
              value={eName}
              onChange={(e) => setEName(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm"
            />
            <input
              type="text"
              placeholder={t('Simu (+255 ...)', 'Phone (+255 ...)')}
              value={ePhone}
              onChange={(e) => setEPhone(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
            />
            <input
              type="email"
              placeholder={t('Barua pepe (hiari)', 'Email (optional)')}
              value={eEmail}
              onChange={(e) => setEEmail(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
            />
            <input
              type="text"
              placeholder={t('Maelezo ya mteja', 'Customer notes')}
              value={eNotes}
              onChange={(e) => setENotes(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
            />
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Punguzo (%)', 'Discount (%)')}
                </label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={eDiscount}
                  onChange={(e) => setEDiscount(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Tarehe ya Ahadi ya Deni', 'Credit Due Date')}
                </label>
                <input
                  type="date"
                  value={eCreditDueDate}
                  onChange={(e) => setECreditDueDate(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-xl border border-slate-200 text-xs"
                />
              </div>
            </div>

            {canAuthorizeCredit && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-royal-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={eAllowCredit}
                    onChange={(e) => setEAllowCredit(e.target.checked)}
                    className="w-4 h-4 accent-royal-900"
                  />
                  <span>{t('Idhinisha Mauzo ya Mkopo', 'Authorize Credit Sales')}</span>
                </label>
                {eAllowCredit && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {t('Ukomo wa Mkopo (TZS)', 'Credit Limit (TZS)')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={eCreditLimit}
                      onChange={(e) => setECreditLimit(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs font-mono bg-white"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {savingEdit ? t('Inahifadhi...', 'Saving...') : t('Hifadhi Mabadiliko', 'Save Changes')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Upgraded Credit Repayment Modal */}
      {repayTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleRepay}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950">
                {t('Lipa Mkopo', 'Repay Credit')} · {repayTarget.name}
              </h2>
              <button type="button" onClick={() => setRepayTarget(null)} className="cursor-pointer">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs tabular-nums">
              <span className="text-slate-600">{t('Salio la Mkopo Sasa:', 'Current Credit Balance:')}</span>
              <strong className="font-mono text-sm text-amber-800">
                {formatTzs(repayTarget.creditBalanceTzs)}
              </strong>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700">
                  {t('Kiasi Anacholipa (TZS)', 'Payment Amount (TZS)')}
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setRepayAmount(String(repayTarget.creditBalanceTzs))}
                    className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-800 cursor-pointer hover:bg-emerald-100"
                  >
                    {t('Lipa Yote', 'Pay Full')}
                  </button>
                  {repayTarget.creditBalanceTzs > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setRepayAmount(String(Math.max(1, Math.round(repayTarget.creditBalanceTzs / 2))))
                      }
                      className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-700 cursor-pointer hover:bg-slate-200"
                    >
                      {t('Nusu (50%)', 'Half (50%)')}
                    </button>
                  )}
                </div>
              </div>
              <input
                type="number"
                min={1}
                max={repayTarget.creditBalanceTzs}
                required
                value={repayAmount}
                onChange={(e) => setRepayAmount(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono"
              />
              {Number.isFinite(parsedRepayNum) && parsedRepayNum > 0 && (
                <div
                  className={`text-[11px] font-semibold tabular-nums ${
                    projectedBalance === 0 ? 'text-emerald-700' : 'text-amber-800'
                  }`}
                >
                  {projectedBalance === 0
                    ? t('Hali baada ya malipo: AMELIPA DENI LOTE (Salio TZS 0)', 'After payment: PAID IN FULL (Balance TZS 0)')
                    : t(`Salio litakalobaki: ${formatTzs(projectedBalance)}`, `Remaining balance after payment: ${formatTzs(projectedBalance)}`)}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                {t('Njia ya Malipo', 'Payment Method')}
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(['CASH', 'MOBILE_MONEY', 'BANK'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setRepayMethod(m)}
                    className={`min-h-[40px] px-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                      repayMethod === m
                        ? 'bg-royal-900 border-royal-900 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {m === 'CASH'
                      ? t('Taslimu', 'Cash')
                      : m === 'MOBILE_MONEY'
                      ? t('Simu', 'Mobile')
                      : t('Benki', 'Bank')}
                  </button>
                ))}
              </div>
              {repayMethod === 'CASH' && openCashShift && (
                <div className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                  {t(
                    'Malipo ya taslimu yataingizwa moja kwa moja kwenye droo ya zamu ya POS iliyowazi.',
                    'Cash repayment will automatically sync to the open POS cash shift drawer.'
                  )}
                </div>
              )}
            </div>

            <SmsPaymentPasteBox
              compact
              onApply={(parsed) => {
                setRepayMethod(parsed.method);
                if (parsed.amountTzs && parsed.amountTzs > 0) {
                  const bounded = Math.min(parsed.amountTzs, repayTarget.creditBalanceTzs);
                  setRepayAmount(String(bounded));
                }
                if (parsed.reference) {
                  setRepayReference(parsed.reference);
                }
                if (parsed.customerPhone && !repayNotes.trim()) {
                  setRepayNotes(`${parsed.providerLabel} · ${parsed.customerPhone}`);
                }
              }}
            />

            <input
              type="text"
              value={repayReference}
              onChange={(e) => setRepayReference(e.target.value)}
              placeholder={t('Kumbukumbu / Risiti ya Simu/Benki (hiari)', 'Receipt / Transaction Reference (optional)')}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
            />
            <input
              type="text"
              value={repayNotes}
              onChange={(e) => setRepayNotes(e.target.value)}
              placeholder={t('Maelezo ya malipo (hiari)', 'Payment notes (optional)')}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
            />

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setRepayTarget(null)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={submittingRepay}
                className="min-h-[44px] px-5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                {submittingRepay
                  ? t('Inarekodi...', 'Recording...')
                  : t('Thibitisha Malipo', 'Confirm Repayment')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Customer History Modal (POS Receipts + Credit Repayments) */}
      {inspectCustomer && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-xl p-6 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-bold text-royal-950">
                  {t('Historia ya Mteja', 'Customer History')} · {inspectCustomer.name}
                </h2>
                <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {t('Deni la Sasa:', 'Current Debt:')}{' '}
                  <strong className={inspectCustomer.creditBalanceTzs > 0 ? 'text-amber-800' : 'text-emerald-700'}>
                    {formatTzs(inspectCustomer.creditBalanceTzs)}
                  </strong>
                  {' · '}
                  {t('Jumla Aliyolipa Madeni:', 'Total Credit Repaid:')}{' '}
                  <strong className="text-royal-950">
                    {formatTzs(repaymentMetaByCustId.totalByCust[inspectCustomer.id] || 0)}
                  </strong>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectCustomer(null)}
                className="cursor-pointer shrink-0"
              >
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>

            <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-xl w-fit">
              <button
                type="button"
                onClick={() => setInspectTab('SALES')}
                className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  inspectTab === 'SALES' ? 'bg-white text-royal-950 shadow-sm' : 'text-slate-600'
                }`}
              >
                {t(`Manunuzi POS (${customerHistory.length})`, `POS Purchases (${customerHistory.length})`)}
              </button>
              <button
                type="button"
                onClick={() => setInspectTab('REPAYMENTS')}
                className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  inspectTab === 'REPAYMENTS' ? 'bg-white text-royal-950 shadow-sm' : 'text-slate-600'
                }`}
              >
                {t(
                  `Malipo ya Madeni (${inspectCustomerRepayments.length})`,
                  `Credit Repayments (${inspectCustomerRepayments.length})`
                )}
              </button>
            </div>

            {inspectTab === 'SALES' ? (
              customerHistory.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  {t(
                    'Hakuna risiti za POS zilizokamilika kwa mteja huyu bado.',
                    'No completed POS receipts for this customer yet.'
                  )}
                </p>
              ) : (
                <div className="space-y-2.5">
                  {customerHistory.map((s) => (
                    <div
                      key={s.id}
                      className="p-3 rounded-xl border border-slate-200 space-y-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="font-mono font-bold text-royal-950">
                            {s.receiptNumber} · {s.status}
                          </div>
                          <div className="text-slate-500">
                            {formatDateTime(s.completedAt || s.createdAt)} · {s.items.length}{' '}
                            {t('bidhaa', 'item(s)')}
                          </div>
                        </div>
                        <div className="text-right font-mono font-bold text-royal-950 tabular-nums">
                          {formatTzs(s.totalTzs)}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1 border-t border-slate-100">
                        {onSendDirectMessage && inspectCustomer.phone && (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                const branch = state.branches.find((b) => b.id === s.branchId);
                                const media = await generatePosReceiptMedia({
                                  business,
                                  branch,
                                  sale: s,
                                  customerPhone: inspectCustomer.phone,
                                  format: 'PNG',
                                });
                                const res = await onSendDirectMessage({
                                  channel: 'WHATSAPP',
                                  recipient: inspectCustomer.phone,
                                  subject: `Risiti ${s.receiptNumber} · ${business.name}`,
                                  body: `RISITI YA AVALON · ${business.name}\nRisiti: ${s.receiptNumber}\nJumla: ${formatTzs(s.totalTzs)}\nAsante!`,
                                  relatedEntityType: 'POS_SALE',
                                  relatedEntityId: s.id,
                                  messageKind: 'RECEIPT',
                                  mediaBase64: media.base64,
                                  mediaMimeType: media.mimeType,
                                  mediaFileName: media.fileName,
                                });
                                setFeedback({ type: res.ok ? 'ok' : 'err', text: res.notice });
                              }}
                              className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <MessageCircle className="w-3 h-3" />
                              <span>WA Picha</span>
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await onSendDirectMessage({
                                  channel: 'SMS',
                                  recipient: inspectCustomer.phone,
                                  subject: `Risiti ${s.receiptNumber} · ${business.name}`,
                                  body: `RISITI AVALON · ${business.name} | ${s.receiptNumber} | Jumla: ${formatTzs(s.totalTzs)}. Asante!`,
                                  relatedEntityType: 'POS_SALE',
                                  relatedEntityId: s.id,
                                  messageKind: 'RECEIPT',
                                });
                                setFeedback({ type: res.ok ? 'ok' : 'err', text: res.notice });
                              }}
                              className="px-2 py-1 rounded bg-royal-900 hover:bg-royal-800 text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Smartphone className="w-3 h-3 text-amber-300" />
                              <span>SMS</span>
                            </button>
                          </>
                        )}
                        {onSendDirectMessage && inspectCustomer.email && (
                          <button
                            type="button"
                            onClick={async () => {
                              const branch = state.branches.find((b) => b.id === s.branchId);
                              const media = await generatePosReceiptMedia({
                                business,
                                branch,
                                sale: s,
                                customerPhone: inspectCustomer.phone,
                                format: 'PNG',
                              });
                              const res = await onSendDirectMessage({
                                channel: 'EMAIL',
                                recipient: inspectCustomer.email,
                                subject: `Risiti ${s.receiptNumber} · ${business.name}`,
                                body: `RISITI YA AVALON · ${business.name}\nRisiti: ${s.receiptNumber}\nJumla: ${formatTzs(s.totalTzs)}\nAsante!`,
                                relatedEntityType: 'POS_SALE',
                                relatedEntityId: s.id,
                                messageKind: 'RECEIPT',
                                mediaBase64: media.base64,
                                mediaMimeType: media.mimeType,
                                mediaFileName: media.fileName,
                              });
                              setFeedback({ type: res.ok ? 'ok' : 'err', text: res.notice });
                            }}
                            className="px-2 py-1 rounded border border-blue-200 bg-blue-50 hover:bg-blue-100 text-royal-950 font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Mail className="w-3 h-3" />
                            <span>Email Picha</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            const branch = state.branches.find((b) => b.id === s.branchId);
                            const media = await generatePosReceiptMedia({
                              business,
                              branch,
                              sale: s,
                              customerPhone: inspectCustomer.phone,
                              format: 'PNG',
                            });
                            triggerDownloadBlob(media.blob, media.fileName);
                          }}
                          className="px-2 py-1 rounded border border-slate-200 text-royal-900 font-semibold inline-flex items-center gap-1 cursor-pointer hover:bg-slate-50"
                        >
                          <Download className="w-3 h-3" />
                          <span>PNG</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : inspectCustomerRepayments.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                {t(
                  'Hakuna malipo ya mkopo yaliyorekodiwa kwa mteja huyu bado.',
                  'No credit repayments have been recorded for this customer yet.'
                )}
              </p>
            ) : (
              <div className="space-y-2.5">
                {inspectCustomerRepayments.map((r) => (
                  <div
                    key={r.id}
                    className="p-3 rounded-xl border border-slate-200 space-y-1.5 text-xs tabular-nums"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`font-bold ${
                          r.paidInFull ? 'text-emerald-700' : 'text-amber-800'
                        }`}
                      >
                        {r.paidInFull
                          ? t('AMELIPA KAMILI', 'PAID IN FULL')
                          : t('MALIPO YA SEHEMU', 'PARTIAL PAYMENT')}
                      </span>
                      <span className="font-mono font-bold text-emerald-800">
                        +{formatTzs(r.amountTzs)}
                      </span>
                    </div>
                    <div className="text-slate-600">
                      {formatDateTime(r.createdAt)} · {formatMethodLabel(r.method)}
                      {r.reference ? ` · ${r.reference}` : ''}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1">
                      <span className="font-mono">
                        {t('Salio:', 'Balance:')} {formatTzs(r.balanceBeforeTzs)} →{' '}
                        {formatTzs(r.balanceAfterTzs)}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>{r.recordedByName}</span>
                        {onSendDirectMessage && inspectCustomer.phone && (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                const media = await generateCreditRepaymentReceiptMedia({
                                  businessName: business.name,
                                  customerName: inspectCustomer.name,
                                  customerPhone: inspectCustomer.phone,
                                  repayment: r,
                                });
                                const res = await onSendDirectMessage({
                                  channel: 'WHATSAPP',
                                  recipient: inspectCustomer.phone,
                                  subject: `Risiti ya Malipo ya Deni · ${business.name}`,
                                  body: `RISITI YA MALIPO YA DENI (${business.name})\nMteja: ${inspectCustomer.name}\nAmelipa: ${formatTzs(r.amountTzs)}\nSalio: ${formatTzs(r.balanceAfterTzs)}\nAsante!`,
                                  relatedEntityType: 'CREDIT_REPAYMENT',
                                  relatedEntityId: r.id,
                                  messageKind: 'RECEIPT',
                                  mediaBase64: media.base64,
                                  mediaMimeType: media.mimeType,
                                  mediaFileName: media.fileName,
                                });
                                setFeedback({ type: res.ok ? 'ok' : 'err', text: res.notice });
                              }}
                              className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <MessageCircle className="w-3 h-3" />
                              <span>WA Picha</span>
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await onSendDirectMessage({
                                  channel: 'SMS',
                                  recipient: inspectCustomer.phone,
                                  subject: `Malipo ya Deni · ${business.name}`,
                                  body: `RISITI DENI (${business.name}): ${inspectCustomer.name} amelipa ${formatTzs(r.amountTzs)}. Salio jipya: ${formatTzs(r.balanceAfterTzs)}. Asante!`,
                                  relatedEntityType: 'CREDIT_REPAYMENT',
                                  relatedEntityId: r.id,
                                  messageKind: 'RECEIPT',
                                });
                                setFeedback({ type: res.ok ? 'ok' : 'err', text: res.notice });
                              }}
                              className="px-2 py-1 rounded bg-royal-900 hover:bg-royal-800 text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Smartphone className="w-3 h-3 text-amber-300" />
                              <span>SMS</span>
                            </button>
                          </>
                        )}
                        {onSendDirectMessage && inspectCustomer.email && (
                          <button
                            type="button"
                            onClick={async () => {
                              const media = await generateCreditRepaymentReceiptMedia({
                                businessName: business.name,
                                customerName: inspectCustomer.name,
                                customerPhone: inspectCustomer.phone,
                                repayment: r,
                              });
                              const res = await onSendDirectMessage({
                                channel: 'EMAIL',
                                recipient: inspectCustomer.email,
                                subject: `Risiti ya Malipo ya Deni · ${business.name}`,
                                body: `RISITI YA MALIPO YA DENI (${business.name})\nMteja: ${inspectCustomer.name}\nAmelipa: ${formatTzs(r.amountTzs)}\nSalio: ${formatTzs(r.balanceAfterTzs)}\nAsante!`,
                                relatedEntityType: 'CREDIT_REPAYMENT',
                                relatedEntityId: r.id,
                                messageKind: 'RECEIPT',
                                mediaBase64: media.base64,
                                mediaMimeType: media.mimeType,
                                mediaFileName: media.fileName,
                              });
                              setFeedback({ type: res.ok ? 'ok' : 'err', text: res.notice });
                            }}
                            className="px-2 py-1 rounded border border-blue-200 bg-blue-50 hover:bg-blue-100 text-royal-950 font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Mail className="w-3 h-3" />
                            <span>Email Picha</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            const media = await generateCreditRepaymentReceiptMedia({
                              businessName: business.name,
                              customerName: inspectCustomer.name,
                              customerPhone: inspectCustomer.phone,
                              repayment: r,
                            });
                            triggerDownloadBlob(media.blob, media.fileName);
                          }}
                          className="px-2 py-1 rounded border border-slate-200 text-royal-900 font-semibold inline-flex items-center gap-1 cursor-pointer hover:bg-slate-50"
                        >
                          <Download className="w-3 h-3" />
                          <span>PNG</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            printCreditRepaymentThermalReceipt({
                              business,
                              customer: inspectCustomer,
                              repayment: r,
                              widthMm: thermalWidth,
                            })
                          }
                          className="px-2 py-1 rounded border border-slate-200 text-royal-900 font-semibold inline-flex items-center gap-1 cursor-pointer hover:bg-slate-50"
                        >
                          <Printer className="w-3 h-3" />
                          <span>{thermalWidth}mm</span>
                        </button>
                      </div>
                    </div>
                    {r.notes && <div className="text-[11px] text-slate-500">{r.notes}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
