import React, { useMemo, useState } from 'react';
import { Award, CreditCard, Receipt, Search, UserPlus, Users, X } from 'lucide-react';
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
  }) => Promise<{ ok: boolean; error?: string }>;
  onRepayCredit: (customerId: string, amountTzs: number) => Promise<{ ok: boolean; error?: string }>;
}

export const CustomersAndLoyaltyView: React.FC<CustomersAndLoyaltyViewProps> = ({
  user,
  business,
  state,
  onCreateCustomer,
  onRepayCredit,
}) => {
  const { t } = useLanguage();
  const canManage =
    user.role === 'OWNER' ||
    user.role === 'BUSINESS_MANAGER' ||
    user.role === 'MANAGER' ||
    Boolean(user.permissions?.canManageCustomers);
  const canAuthorizeCredit =
    user.role === 'OWNER' || user.role === 'BUSINESS_MANAGER' || user.role === 'MANAGER';

  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [inspectCustomer, setInspectCustomer] = useState<Customer | null>(null);
  const [repayTarget, setRepayTarget] = useState<Customer | null>(null);
  const [repayAmount, setRepayAmount] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Form
  const [cName, setCName] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cEmail, setCEmail] = useState('');
  const [cNotes, setCNotes] = useState('');
  const [cDiscount, setCDiscount] = useState('0');
  const [cAllowCredit, setCAllowCredit] = useState(false);
  const [cCreditLimit, setCCreditLimit] = useState('0');

  const bizCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.customers.filter((c) => {
      if (c.businessId !== business.id) return false;
      if (
        q &&
        !c.name.toLowerCase().includes(q) &&
        !c.phone.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [state.customers, business.id, search]);

  const totalPoints = bizCustomers.reduce((acc, c) => acc + c.loyaltyPoints, 0);
  const totalCreditReceivable = bizCustomers.reduce((acc, c) => acc + c.creditBalanceTzs, 0);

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
    setFeedback({ type: 'ok', text: t('Mteja amesajiliwa.', 'Customer registered.') });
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

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-royal-950">
            {t('Wateja & Pointi za Uaminifu', 'Customers & Loyalty')} · {business.name}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            {t(
              `Wasifu wa wateja, pointi za uaminifu (${business.loyaltyEarnTzsPerPoint.toLocaleString()} TZS = pointi 1), na ufuatiliaji wa mikopo iliyoidhinishwa.`,
              `Customer profiles, loyalty points (${business.loyaltyEarnTzsPerPoint.toLocaleString()} TZS = 1 pt), and authorized credit tracking.`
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
            {bizCustomers.length}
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
            <CreditCard className="w-3.5 h-3.5 text-emerald-700" /> {t('Madeni ya Wateja', 'Credit Receivables')}
          </div>
          <div className="mt-1 font-display text-xl font-bold text-amber-800 tabular-nums">
            {formatTzs(totalCreditReceivable)}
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
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {bizCustomers.map((c) => (
          <div key={c.id} className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display font-bold text-sm text-royal-950">{c.name}</h3>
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
                <div className="font-mono font-semibold text-amber-800">
                  {c.allowCreditSales ? formatTzs(c.creditBalanceTzs) : t('Imezimwa', 'Disabled')}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setInspectCustomer(c)}
                className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-xs font-semibold text-royal-900 inline-flex items-center gap-1 cursor-pointer"
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>{t('Historia ya Manunuzi', 'Purchase History')}</span>
              </button>

              {canManage && c.allowCreditSales && c.creditBalanceTzs > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setRepayTarget(c);
                    setRepayAmount(String(c.creditBalanceTzs));
                  }}
                  className="min-h-[44px] px-3.5 rounded-xl bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                >
                  {t('Rekodi Malipo ya Mkopo', 'Record Credit Repayment')}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Create Customer Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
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
                  <input
                    type="number"
                    min={0}
                    placeholder={t('Ukomo wa Mkopo (TZS)', 'Credit Limit (TZS)')}
                    value={cCreditLimit}
                    onChange={(e) => setCCreditLimit(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs font-mono bg-white"
                  />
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
