import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Bell,
  Calendar,
  CreditCard,
  Edit3,
  MessageCircle,
  Receipt,
  Search,
  Smartphone,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { Business, BusinessAppState, Customer } from '../../businessTypes.ts';
import type { UserAccount } from '../../types.ts';
import { formatDateTime, formatTzs } from '../../utils/formatters.ts';
import { useLanguage } from '../../i18n.tsx';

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
  onRepayCredit: (customerId: string, amountTzs: number) => Promise<{ ok: boolean; error?: string }>;
  onSendCreditReminder?: (
    customerId: string,
    channel: 'WHATSAPP' | 'SMS'
  ) => Promise<{ ok: boolean; error?: string }>;
  onBulkCreditReminders?: (
    businessId: string,
    channel: 'WHATSAPP' | 'SMS',
    overdueOnly: boolean
  ) => Promise<{ ok: boolean; sentCount?: number; targeted?: number; error?: string }>;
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
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [editTarget, setEditTarget] = useState<Customer | null>(null);
  const [inspectCustomer, setInspectCustomer] = useState<Customer | null>(null);
  const [repayTarget, setRepayTarget] = useState<Customer | null>(null);
  const [repayAmount, setRepayAmount] = useState('');
  const [sendingReminderKey, setSendingReminderKey] = useState<string | null>(null);
  const [bulkSending, setBulkSending] = useState<'WHATSAPP' | 'SMS' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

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

  const allBizCustomers = useMemo(
    () => state.customers.filter((c) => c.businessId === business.id),
    [state.customers, business.id]
  );

  const visibleCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = allBizCustomers.filter((c) => {
      if (tab === 'CREDIT_BOOK' && c.creditBalanceTzs <= 0) return false;
      if (
        q &&
        !c.name.toLowerCase().includes(q) &&
        !c.phone.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    if (tab === 'CREDIT_BOOK') {
      return [...list].sort((a, b) => {
        const aOver = a.creditDueDate && a.creditDueDate < todayEatIso ? 1 : 0;
        const bOver = b.creditDueDate && b.creditDueDate < todayEatIso ? 1 : 0;
        if (aOver !== bOver) return bOver - aOver;
        return b.creditBalanceTzs - a.creditBalanceTzs;
      });
    }
    return list;
  }, [allBizCustomers, tab, search, todayEatIso]);

  const debtors = useMemo(
    () => allBizCustomers.filter((c) => c.creditBalanceTzs > 0),
    [allBizCustomers]
  );
  const overdueDebtors = useMemo(
    () => debtors.filter((c) => Boolean(c.creditDueDate && c.creditDueDate < todayEatIso)),
    [debtors, todayEatIso]
  );

  const totalPoints = allBizCustomers.reduce((acc, c) => acc + c.loyaltyPoints, 0);
  const totalCreditReceivable = debtors.reduce((acc, c) => acc + c.creditBalanceTzs, 0);

  const customerHistory = useMemo(() => {
    if (!inspectCustomer) return [];
    return state.sales.filter(
      (s) => s.businessId === business.id && s.customerId === inspectCustomer.id
    );
  }, [inspectCustomer, state.sales, business.id]);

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
      setFeedback({ type: 'err', text: res.error || t('Imeshindwa kusajili mteja.', 'Could not register customer.') });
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
        setFeedback({ type: 'err', text: res.error || t('Imeshindwa kusasisha mteja.', 'Failed to update customer.') });
        return;
      }
      setEditTarget(null);
      setFeedback({ type: 'ok', text: t('Taarifa za mteja na masharti ya mkopo zimehifadhiwa.', 'Customer details and credit terms saved.') });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleRepay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayTarget) return;
    const res = await onRepayCredit(repayTarget.id, Number(repayAmount));
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.error || t('Malipo yameshindikana.', 'Repayment failed.') });
      return;
    }
    setRepayTarget(null);
    setRepayAmount('');
    setFeedback({ type: 'ok', text: t('Salio la mkopo wa mteja limepunguzwa.', 'Customer credit balance reduced.') });
  };

  const handleSingleReminder = async (c: Customer, channel: 'WHATSAPP' | 'SMS') => {
    if (!onSendCreditReminder || sendingReminderKey) return;
    const key = `${c.id}:${channel}`;
    setSendingReminderKey(key);
    setFeedback(null);
    try {
      const res = await onSendCreditReminder(c.id, channel);
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || t('Imeshindwa kutuma ukumbusho wa deni.', 'Could not send debt reminder.') });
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
        setFeedback({ type: 'err', text: res.error || t('Imeshindwa kutuma vikumbusho vya jumla.', 'Failed to dispatch bulk reminders.') });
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

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-royal-950">
            {t('Wateja, Pointi & Daftari la Madeni', 'Customers, Loyalty & Credit Book')} · {business.name}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            {t(
              `Wasifu wa wateja, pointi za uaminifu (${business.loyaltyEarnTzsPerPoint.toLocaleString()} TZS = pointi 1), tarehe za ahadi za mkopo, na vikumbusho vya WhatsApp/SMS.`,
              `Customer profiles, loyalty points (${business.loyaltyEarnTzsPerPoint.toLocaleString()} TZS = 1 pt), credit due dates, and WhatsApp/SMS debt reminders.`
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
          <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            {debtors.length} {t('wadaiwa', 'debtors')}
            {overdueDebtors.length > 0 && (
              <span className="text-red-700 font-semibold">
                {' · '}
                {overdueDebtors.length} {t('wamechelewa', 'overdue')}
              </span>
            )}
          </div>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-medium flex items-center justify-between ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Tabs + Bulk Credit Reminders */}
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

        {tab === 'CREDIT_BOOK' && canAuthorizeCredit && onBulkCreditReminders && debtors.length > 0 && (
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
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('Tafuta mteja kwa jina au simu...', 'Search customer by name or phone...')}
          className="w-full h-11 pl-10 pr-3 rounded-xl border border-slate-200 bg-white text-sm"
        />
      </div>

      {/* Customer Cards */}
      {visibleCustomers.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
          {tab === 'CREDIT_BOOK'
            ? t('Hakuna mteja mwenye deni la mkopo kwa sasa.', 'No customers currently have an outstanding credit balance.')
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

            return (
              <div
                key={c.id}
                className={`bg-white border rounded-2xl p-4 space-y-3 ${
                  isOverdue
                    ? 'border-red-300 bg-red-50/20'
                    : isDueSoon
                    ? 'border-amber-300'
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
                    </div>
                    <div className="text-xs text-slate-600">
                      {c.phone || t('Hakuna simu', 'No phone')} {c.email ? `· ${c.email}` : ''}
                    </div>
                    {c.notes && <p className="text-[11px] text-slate-500 mt-1">{c.notes}</p>}
                  </div>
                  <div className="text-right">
                    <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900">
                      {c.loyaltyPoints} {t('pt', 'pts')}
                    </span>
                    {c.discountPct > 0 && (
                      <div className="text-[11px] text-emerald-700 font-semibold mt-1">
                        {t(`Punguzo la Mwanachama ${c.discountPct}%`, `${c.discountPct}% Member Discount`)}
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
                    <div className={`font-mono font-semibold ${isOverdue ? 'text-red-700' : 'text-amber-800'}`}>
                      {c.allowCreditSales || c.creditBalanceTzs > 0
                        ? formatTzs(c.creditBalanceTzs)
                        : t('Imezimwa', 'Disabled')}
                    </div>
                  </div>
                </div>

                {(c.creditDueDate || c.lastCreditReminderAt) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 px-1">
                    {c.creditDueDate && (
                      <span className={isOverdue ? 'text-red-700 font-semibold' : ''}>
                        {t('Ahadi ya Kulipa:', 'Due Date:')} <strong className="font-mono">{c.creditDueDate}</strong>
                      </span>
                    )}
                    {c.lastCreditReminderAt && (
                      <span className="text-slate-500">
                        {t('Ukumbusho wa Mwisho:', 'Last Reminded:')} {formatDateTime(c.lastCreditReminderAt)}
                      </span>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setInspectCustomer(c)}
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
                        onClick={() => {
                          setRepayTarget(c);
                          setRepayAmount(String(c.creditBalanceTzs));
                        }}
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
              <h2 className="font-display text-lg font-bold text-royal-950">{t('Sajili Mteja', 'Register Customer')}</h2>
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

      {/* Credit Repayment Modal */}
      {repayTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleRepay}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-sm p-6 space-y-4"
          >
            <h2 className="font-display text-lg font-bold text-royal-950">
              {t('Lipa Mkopo', 'Repay Credit')} · {repayTarget.name}
            </h2>
            <p className="text-xs text-slate-600">
              {t('Salio la Mkopo Sasa:', 'Current Credit Balance:')}{' '}
              <strong>{formatTzs(repayTarget.creditBalanceTzs)}</strong>
            </p>
            <input
              type="number"
              min={1}
              max={repayTarget.creditBalanceTzs}
              required
              value={repayAmount}
              onChange={(e) => setRepayAmount(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRepayTarget(null)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-5 rounded-xl bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
              >
                {t('Thibitisha Malipo', 'Confirm Repayment')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Customer Purchase History Modal */}
      {inspectCustomer && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-lg p-6 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950">
                {t('Historia ya Manunuzi', 'Purchase History')} · {inspectCustomer.name}
              </h2>
              <button
                type="button"
                onClick={() => setInspectCustomer(null)}
                className="cursor-pointer"
              >
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>

            {customerHistory.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                {t('Hakuna risiti za POS zilizokamilika kwa mteja huyu bado.', 'No completed POS receipts for this customer yet.')}
              </p>
            ) : (
              <div className="space-y-2.5">
                {customerHistory.map((s) => (
                  <div
                    key={s.id}
                    className="p-3 rounded-xl border border-slate-200 flex items-center justify-between text-xs"
                  >
                    <div>
                      <div className="font-mono font-bold text-royal-950">
                        {s.receiptNumber} · {s.status}
                      </div>
                      <div className="text-slate-500">
                        {formatDateTime(s.completedAt || s.createdAt)} · {s.items.length} {t('bidhaa', 'item(s)')}
                      </div>
                    </div>
                    <div className="text-right font-mono font-bold text-royal-950 tabular-nums">
                      {formatTzs(s.totalTzs)}
                    </div>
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
