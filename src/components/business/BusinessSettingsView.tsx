import React, { useMemo, useState } from 'react';
import {
  Building2,
  Pencil,
  Plus,
  Settings2,
  ShieldAlert,
  Store,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Business,
  BusinessAppState,
  BusinessBranch,
  BusinessIndustry,
} from '../../businessTypes.ts';
import { useLanguage } from '../../i18n.tsx';
import type { UserAccount } from '../../types.ts';
import {
  formatDateTime,
  formatTzs,
  resolveDisplayBranchPhone,
} from '../../utils/formatters.ts';

interface BusinessSettingsViewProps {
  user: UserAccount;
  business: Business | null;
  branches: BusinessBranch[];
  state: BusinessAppState;
  onCreateBusiness: (payload: {
    name: string;
    code: string;
    industry: BusinessIndustry;
    description: string;
    allowNegativeStock: boolean;
    defaultTaxRatePct: number;
    initialBranchName: string;
    initialBranchCode: string;
    initialBranchRegion: string;
    initialBranchPhone?: string;
  }) => Promise<{ ok: boolean; business?: Business; error?: string }>;
  onUpdateBusinessSettings: (
    businessId: string,
    payload: Partial<Business>
  ) => Promise<{ ok: boolean; error?: string }>;
  onCreateBranch: (payload: {
    businessId: string;
    name: string;
    code: string;
    region: string;
    address: string;
    phone: string;
    managerName: string;
    openingPosCashTzs: number;
  }) => Promise<{ ok: boolean; error?: string }>;
  onUpdateBranch?: (
    branchId: string,
    payload: {
      name?: string;
      region?: string;
      address?: string;
      phone?: string;
      managerName?: string;
      openingPosCashTzs?: number;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  onDeleteBusiness?: (
    businessId: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onDeleteBranch?: (
    branchId: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onSelectBusiness: (businessId: string) => void;
}

export const BusinessSettingsView: React.FC<BusinessSettingsViewProps> = ({
  user,
  business,
  branches,
  state,
  onCreateBusiness,
  onUpdateBusinessSettings,
  onCreateBranch,
  onUpdateBranch,
  onDeleteBusiness,
  onDeleteBranch,
  onSelectBusiness,
}) => {
  const { lang, t } = useLanguage();
  const canEditSettings =
    Boolean(business) &&
    (user.role === 'OWNER' ||
      (user.role === 'BUSINESS_MANAGER' && user.businessId === business?.id));
  const canCreateBusiness = user.role === 'OWNER';

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Settings form
  const [allowNegativeStock, setAllowNegativeStock] = useState(
    business?.allowNegativeStock ?? false
  );
  const [defaultTaxRatePct, setDefaultTaxRatePct] = useState(
    String(business?.defaultTaxRatePct ?? 18)
  );
  const [loyaltyEnabled, setLoyaltyEnabled] = useState(business?.loyaltyEnabled ?? true);
  const [earnTzs, setEarnTzs] = useState(String(business?.loyaltyEarnTzsPerPoint ?? 1000));
  const [redeemTzs, setRedeemTzs] = useState(
    String(business?.loyaltyRedeemTzsPerPoint ?? 20)
  );

  // New Store Modal
  const [showStoreModal, setShowStoreModal] = useState(false);
  const [stName, setStName] = useState('');
  const [stCode, setStCode] = useState('');
  const [stRegion, setStRegion] = useState('Dar es Salaam');
  const [stAddress, setStAddress] = useState('');
  const [stPhone, setStPhone] = useState('');
  const [stManager, setStManager] = useState(user.name);
  const [stOpeningCash, setStOpeningCash] = useState('250000');

  // Edit Store Modal
  const [editBranch, setEditBranch] = useState<BusinessBranch | null>(null);
  const [edName, setEdName] = useState('');
  const [edRegion, setEdRegion] = useState('');
  const [edAddress, setEdAddress] = useState('');
  const [edPhone, setEdPhone] = useState('');
  const [edManager, setEdManager] = useState('');
  const [edOpeningCash, setEdOpeningCash] = useState('0');
  const [savingEditBranch, setSavingEditBranch] = useState(false);

  // New Business Modal (Owner only)
  const [showBizModal, setShowBizModal] = useState(false);
  const [bzName, setBzName] = useState('');
  const [bzCode, setBzCode] = useState('');
  const [bzIndustry, setBzIndustry] = useState<BusinessIndustry>('RETAIL');
  const [bzDesc, setBzDesc] = useState('');
  const [bzTax, setBzTax] = useState('18');
  const [bzBranchName, setBzBranchName] = useState('');
  const [bzBranchCode, setBzBranchCode] = useState('');
  const [bzRegion, setBzRegion] = useState('Dar es Salaam');
  const [bzBranchPhone, setBzBranchPhone] = useState('');

  // Delete confirmation state (no window.confirm inside iframe)
  const [confirmDeleteBranch, setConfirmDeleteBranch] = useState<BusinessBranch | null>(null);
  const [confirmDeleteBiz, setConfirmDeleteBiz] = useState<boolean>(false);
  const [deleting, setDeleting] = useState<boolean>(false);

  const bizAuditLogs = useMemo(
    () =>
      business
        ? state.auditLogs
            .filter((l) => l.businessId === business.id || l.businessId === 'ALL')
            .slice(0, 40)
        : [],
    [state.auditLogs, business]
  );

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business) return;
    const res = await onUpdateBusinessSettings(business.id, {
      allowNegativeStock,
      defaultTaxRatePct: Number(defaultTaxRatePct || 0),
      loyaltyEnabled,
      loyaltyEarnTzsPerPoint: Number(earnTzs || 1000),
      loyaltyRedeemTzsPerPoint: Number(redeemTzs || 20),
    });
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.error || t('Imeshindikana kusasisha mipangilio.', 'Could not update settings.') });
      return;
    }
    setFeedback({ type: 'ok', text: t(`Mipangilio imehifadhiwa kwa ${business.name}.`, `Saved settings for ${business.name}.`) });
  };

  const handleCreateStore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business) return;
    const res = await onCreateBranch({
      businessId: business.id,
      name: stName.trim(),
      code: stCode.trim(),
      region: stRegion.trim(),
      address: stAddress.trim(),
      phone: stPhone.trim(),
      managerName: stManager.trim(),
      openingPosCashTzs: Number(stOpeningCash || 0),
    });
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.error || t('Imeshindikana kuunda duka.', 'Could not create store.') });
      return;
    }
    setShowStoreModal(false);
    setStName('');
    setStCode('');
    setStAddress('');
    setStPhone('');
    setFeedback({ type: 'ok', text: t(`Duka jipya limeundwa chini ya ${business.name}.`, `Created new store under ${business.name}.`) });
  };

  const openEditBranchModal = (br: BusinessBranch) => {
    setEditBranch(br);
    setEdName(br.name || '');
    setEdRegion(br.region || '');
    setEdAddress(br.address || '');
    setEdPhone(resolveDisplayBranchPhone(br.phone));
    setEdManager(br.managerName || '');
    setEdOpeningCash(String(br.openingPosCashTzs ?? 0));
  };

  const handleSaveEditBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editBranch || !onUpdateBranch) return;
    setSavingEditBranch(true);
    try {
      const res = await onUpdateBranch(editBranch.id, {
        name: edName.trim(),
        region: edRegion.trim(),
        address: edAddress.trim(),
        phone: edPhone.trim(),
        managerName: edManager.trim(),
        openingPosCashTzs: Number(edOpeningCash || 0),
      });
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.error || t('Imeshindikana kusasisha taarifa za duka.', 'Could not update store.'),
        });
        return;
      }
      setFeedback({
        type: 'ok',
        text: t(`Taarifa za duka "${edName.trim()}" zimehifadhiwa.`, `Saved updates for "${edName.trim()}".`),
      });
      setEditBranch(null);
    } finally {
      setSavingEditBranch(false);
    }
  };

  const handleCreateBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await onCreateBusiness({
      name: bzName.trim(),
      code: bzCode.trim(),
      industry: bzIndustry,
      description: bzDesc.trim(),
      allowNegativeStock: false,
      defaultTaxRatePct: Number(bzTax || 18),
      initialBranchName: bzBranchName.trim(),
      initialBranchCode: bzBranchCode.trim(),
      initialBranchRegion: bzRegion.trim(),
      initialBranchPhone: bzBranchPhone.trim() || undefined,
    });
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.error || t('Imeshindikana kuunda biashara.', 'Could not create business.') });
      return;
    }
    setShowBizModal(false);
    setBzName('');
    setBzCode('');
    setBzDesc('');
    setBzBranchName('');
    setBzBranchCode('');
    setBzBranchPhone('');
    if (res.business) {
      onSelectBusiness(res.business.id);
    }
    setFeedback({ type: 'ok', text: t('Biashara mpya huru imeundwa.', 'Created new independent business.') });
  };

  const handleConfirmDeleteBranch = async () => {
    if (!confirmDeleteBranch || !onDeleteBranch) return;
    setDeleting(true);
    try {
      const res = await onDeleteBranch(confirmDeleteBranch.id);
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || t('Imeshindikana kufuta duka.', 'Could not delete store.') });
        return;
      }
      setFeedback({
        type: 'ok',
        text: t(`Duka "${confirmDeleteBranch.name}" limefutwa.`, `Store "${confirmDeleteBranch.name}" deleted.`),
      });
      setConfirmDeleteBranch(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmDeleteBusiness = async () => {
    if (!business || !onDeleteBusiness) return;
    setDeleting(true);
    try {
      const deletedName = business.name;
      const res = await onDeleteBusiness(business.id);
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || t('Imeshindikana kufuta biashara.', 'Could not delete business.') });
        return;
      }
      setConfirmDeleteBiz(false);
      setFeedback({
        type: 'ok',
        text: t(
          `Biashara "${deletedName}" na rekodi zake zote zimefutwa.`,
          `Business "${deletedName}" and all related records deleted.`
        ),
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-royal-950">
            {t('Maduka & Mipangilio ya Biashara', 'Stores & Business Settings')}
            {business ? ` · ${business.name}` : ''}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            {t(
              'Weka maduka, sheria za usalama wa stoo, kodi/VAT, mfumo wa pointi za wateja na biashara mpya.',
              'Configure stores, inventory safety rules, VAT/tax defaults, loyalty rates, and new businesses.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {canEditSettings && (
            <button
              type="button"
              onClick={() => setShowStoreModal(true)}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-royal-950 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Store className="w-4 h-4 text-royal-800" />
              <span>{t('Ongeza Duka / Tawi', 'Add Store / Branch')}</span>
            </button>
          )}
          {canCreateBusiness && (
            <button
              type="button"
              onClick={() => setShowBizModal(true)}
              className="min-h-[44px] px-4 rounded-xl bg-royal-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4 text-amber-400" />
              <span>{t('Unda Biashara Mpya', 'Create New Business')}</span>
            </button>
          )}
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

      {!business ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-royal-50 text-royal-900 flex items-center justify-center mx-auto">
            <Store className="w-6 h-6" />
          </div>
          <h2 className="font-display text-lg font-bold text-royal-950">
            {t('Hakuna Biashara Huru Iliyowekwa Bado', 'No Independent Business Configured Yet')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto">
            {t(
              'Unda duka lako la kwanza la rejareja, duka la dawa, hardware au mgahawa ili kusimamia stoo, zamu za wafanyakazi na mauzo ya POS.',
              'Create your first retail shop, pharmacy, hardware store, or restaurant to manage inventory, staff shifts, and POS sales.'
            )}
          </p>
          {canCreateBusiness && (
            <button
              type="button"
              onClick={() => setShowBizModal(true)}
              className="min-h-[44px] px-5 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{t('Unda Biashara Mpya', 'Create New Business')}</span>
            </button>
          )}
        </div>
      ) : (
      <>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Stores List */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <h2 className="font-display text-base font-bold text-royal-950 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-royal-800" />
            {t(`Maduka Chini ya ${business.name} (${branches.length})`, `Stores Under ${business.name} (${branches.length})`)}
          </h2>
          <div className="space-y-2.5">
            {branches.map((br) => {
              const cleanPhone = resolveDisplayBranchPhone(br.phone);
              return (
              <div
                key={br.id}
                className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 flex items-start justify-between gap-2 text-xs"
              >
                <div>
                  <div className="font-bold text-royal-950">
                    {br.name}{' '}
                    <span className="font-mono text-[11px] text-royal-800">({br.code})</span>
                  </div>
                  <div className="text-slate-600 mt-0.5">
                    {br.address}, {br.region}
                  </div>
                  <div className="text-slate-500 mt-0.5">
                    {t('Meneja', 'Manager')}: {br.managerName}
                    {cleanPhone ? ` · ${cleanPhone}` : ''}
                  </div>
                </div>
                <div className="flex items-start gap-2 shrink-0">
                  <div className="text-right font-mono tabular-nums">
                    <div className="text-[10px] text-slate-500">{t('Taslimu ya Kufungulia POS', 'Opening POS Cash')}</div>
                    <div className="font-bold text-royal-950">
                      {formatTzs(br.openingPosCashTzs)}
                    </div>
                  </div>
                  {canEditSettings && onUpdateBranch && (
                    <button
                      type="button"
                      onClick={() => openEditBranchModal(br)}
                      title={t(`Hariri ${br.name}`, `Edit store ${br.name}`)}
                      className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-royal-900 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>{t('Hariri', 'Edit')}</span>
                    </button>
                  )}
                  {canCreateBusiness && onDeleteBranch && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteBranch(br)}
                      title={t(`Futa duka ${br.name}`, `Delete store ${br.name}`)}
                      className="min-h-[34px] px-2.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t('Futa', 'Delete')}</span>
                    </button>
                  )}
                </div>
              </div>
              );
            })}
          </div>
        </div>

        {/* Business Policy Settings */}
        <form
          onSubmit={handleSaveSettings}
          className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-5 space-y-4"
        >
          <h2 className="font-display text-base font-bold text-royal-950 flex items-center gap-2">
            <Settings2 className="w-4 h-4 text-royal-800" />
            {t('Sheria za POS & Stoo za Biashara', 'Business POS & Inventory Rules')}
          </h2>

          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs cursor-pointer">
            <input
              type="checkbox"
              disabled={!canEditSettings}
              checked={allowNegativeStock}
              onChange={(e) => setAllowNegativeStock(e.target.checked)}
              className="w-4 h-4 mt-0.5 accent-royal-900"
            />
            <div>
              <div className="font-bold text-royal-950">{t('Ruhusu Kuuza Hata Stoo Ikifikia Sifuri', 'Allow Selling When Stock Reaches Zero')}</div>
              <div className="text-slate-600">
                {t(
                  'Isipowekwa tiki (inapendekezwa), POS huzuia mauzo iwapo idadi inayoombwa inazidi stoo iliyopo kwenye tawi.',
                  'When unchecked (recommended), POS blocks checkout if requested units exceed available branch stock.'
                )}
              </div>
            </div>
          </label>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {t('Kiwango cha Kodi / VAT (%)', 'Default VAT / Tax Rate (%)')}
              </label>
              <input
                type="number"
                min={0}
                max={30}
                disabled={!canEditSettings}
                value={defaultTaxRatePct}
                onChange={(e) => setDefaultTaxRatePct(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-200 font-mono"
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canEditSettings}
                  checked={loyaltyEnabled}
                  onChange={(e) => setLoyaltyEnabled(e.target.checked)}
                  className="w-4 h-4 accent-royal-900"
                />
                <span>{t('Washa Pointi za Wateja', 'Enable Customer Loyalty')}</span>
              </label>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {t('Pata Pointi 1 Kwa (TZS)', 'Earn 1 Pt Per (TZS)')}
              </label>
              <input
                type="number"
                min={100}
                disabled={!canEditSettings || !loyaltyEnabled}
                value={earnTzs}
                onChange={(e) => setEarnTzs(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-200 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                {t('Thamani ya Pointi 1 (TZS)', 'Redeem Value / Pt (TZS)')}
              </label>
              <input
                type="number"
                min={1}
                disabled={!canEditSettings || !loyaltyEnabled}
                value={redeemTzs}
                onChange={(e) => setRedeemTzs(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-200 font-mono"
              />
            </div>
          </div>

          {canEditSettings && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              {canCreateBusiness && onDeleteBusiness ? (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteBiz(true)}
                  className="min-h-[44px] px-4 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>{t('Futa Biashara', 'Delete Business')}</span>
                </button>
              ) : (
                <span />
              )}
              <button
                type="submit"
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer"
              >
                {t('Hifadhi Mipangilio', 'Save Business Settings')}
              </button>
            </div>
          )}
        </form>
      </div>

      {/* Business Audit Log */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-royal-800" />
          <h2 className="font-display font-bold text-sm text-royal-950">
            {t(`Historia ya Ukaguzi wa Biashara (${bizAuditLogs.length})`, `Business Audit Trail (${bizAuditLogs.length})`)}
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500">
                <th className="py-2.5 px-4">{t('Muda', 'Timestamp')}</th>
                <th className="py-2.5 px-4">{t('Mtumiaji & Kifaa', 'Actor & Device')}</th>
                <th className="py-2.5 px-4">{t('Kitendo', 'Action')}</th>
                <th className="py-2.5 px-4">{t('Muhtasari', 'Summary')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {bizAuditLogs.map((log) => (
                <tr key={log.id} className={log.severity === 'WARNING' ? 'bg-amber-50/40' : ''}>
                  <td className="py-2.5 px-4 text-slate-500 whitespace-nowrap">
                    {formatDateTime(log.timestamp)}
                  </td>
                  <td className="py-2.5 px-4">
                    <div className="font-semibold text-royal-950">
                      {log.userName} ({log.userRole})
                    </div>
                    <div className="text-[11px] font-mono text-slate-400">{log.deviceId}</div>
                  </td>
                  <td className="py-2.5 px-4 font-mono text-[11px] text-royal-800">
                    {log.action}
                  </td>
                  <td className="py-2.5 px-4 text-slate-700">{log.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      </>
      )}

      {/* Create Store Modal */}
      {showStoreModal && business && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateStore}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-6 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950">
                {t('Ongeza Duka', 'Add Store')} · {business.name}
              </h2>
              <button type="button" onClick={() => setShowStoreModal(false)} className="cursor-pointer">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <input
              type="text"
              required
              placeholder={t('Jina la Duka *', 'Store Name *')}
              value={stName}
              onChange={(e) => setStName(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="text"
                required
                placeholder={t('Msimbo wa Duka (mf. DLDM-03) *', 'Store Code (e.g. DLDM-03) *')}
                value={stCode}
                onChange={(e) => setStCode(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs font-mono"
              />
              <input
                type="text"
                placeholder={t('Mkoa', 'Region')}
                value={stRegion}
                onChange={(e) => setStRegion(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
              />
            </div>
            <input
              type="text"
              placeholder={t('Anuani / Mtaa', 'Street Address')}
              value={stAddress}
              onChange={(e) => setStAddress(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="text"
                placeholder={t('Simu ya Duka (mf. 0613 601 119)', 'Store Phone (e.g. 0613 601 119)')}
                value={stPhone}
                onChange={(e) => setStPhone(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
              />
              <input
                type="text"
                placeholder={t('Meneja wa Duka', 'Store Manager')}
                value={stManager}
                onChange={(e) => setStManager(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                {t('Taslimu ya Kufungulia Droo ya POS (TZS)', 'Opening POS Cash Drawer (TZS)')}
              </label>
              <input
                type="number"
                min={0}
                value={stOpeningCash}
                onChange={(e) => setStOpeningCash(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs font-mono"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowStoreModal(false)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer"
              >
                {t('Unda Duka', 'Create Store')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Store Modal */}
      {editBranch && business && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditBranch}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-6 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950">
                {t('Hariri Duka / Tawi', 'Edit Store / Branch')} · {editBranch.code}
              </h2>
              <button type="button" onClick={() => setEditBranch(null)} className="cursor-pointer">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                {t('Jina la Duka *', 'Store Name *')}
              </label>
              <input
                type="text"
                required
                value={edName}
                onChange={(e) => setEdName(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {t('Mkoa', 'Region')}
                </label>
                <input
                  type="text"
                  value={edRegion}
                  onChange={(e) => setEdRegion(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {t('Simu ya Duka (Kwenye Risiti)', 'Store Phone (On Receipts)')}
                </label>
                <input
                  type="text"
                  placeholder={t('mf. 0613 601 119', 'e.g. 0613 601 119')}
                  value={edPhone}
                  onChange={(e) => setEdPhone(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                {t('Anuani / Mtaa', 'Street Address')}
              </label>
              <input
                type="text"
                value={edAddress}
                onChange={(e) => setEdAddress(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {t('Meneja wa Duka', 'Store Manager')}
                </label>
                <input
                  type="text"
                  value={edManager}
                  onChange={(e) => setEdManager(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {t('Taslimu ya Kufungulia POS', 'Opening POS Cash')}
                </label>
                <input
                  type="number"
                  min={0}
                  value={edOpeningCash}
                  onChange={(e) => setEdOpeningCash(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={savingEditBranch}
                onClick={() => setEditBranch(null)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={savingEditBranch}
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer"
              >
                {savingEditBranch ? t('Inahifadhi...', 'Saving...') : t('Hifadhi Mabadiliko', 'Save Changes')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create New Independent Business Modal (Owner) */}
      {showBizModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateBusiness}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-lg p-6 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950">
                {t('Unda Biashara Mpya Huru', 'Create New Independent Business')}
              </h2>
              <button type="button" onClick={() => setShowBizModal(false)} className="cursor-pointer">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 pb-1">
              <button
                type="button"
                onClick={() => {
                  setBzIndustry('ELECTRICAL_HARDWARE');
                  if (!bzName.trim()) setBzName('AVALON Electrical & Hardware');
                  if (!bzCode.trim()) setBzCode('BIZ-ELEC');
                  if (!bzDesc.trim()) {
                    setBzDesc('Vifaa vya umeme, nyaya, swichi, taa za LED, breakers na hardware');
                  }
                  if (!bzBranchName.trim()) setBzBranchName('Tawi la Vifaa vya Umeme');
                  if (!bzBranchCode.trim()) setBzBranchCode('ELEC-01');
                }}
                className="min-h-[34px] px-3 rounded-lg bg-amber-50 border border-amber-300 hover:bg-amber-100 text-amber-950 text-[11px] font-semibold cursor-pointer"
              >
                {t(
                  '⚡ Jaza Kiotomatiki: Vifaa vya Umeme & Hardware',
                  '⚡ Autofill: Electricity Accessories & Hardware'
                )}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                required
                placeholder={t('Jina la Biashara (mf. AVALON Electrical & Hardware) *', 'Business Name (e.g. AVALON Electrical & Hardware) *')}
                value={bzName}
                onChange={(e) => setBzName(e.target.value)}
                className="sm:col-span-2 h-11 px-3 rounded-xl border border-slate-200 text-xs"
              />
              <input
                type="text"
                required
                placeholder={t('Msimbo wa Biashara (mf. BIZ-ELEC) *', 'Business Code (e.g. BIZ-ELEC) *')}
                value={bzCode}
                onChange={(e) => setBzCode(e.target.value)}
                className="h-11 px-3 rounded-xl border border-slate-200 text-xs font-mono"
              />
              <select
                value={bzIndustry}
                onChange={(e) => setBzIndustry(e.target.value as BusinessIndustry)}
                className="h-11 px-3 rounded-xl border border-slate-200 text-xs bg-white"
              >
                <option value="PHARMACY_DLDM">{t('Duka la Dawa / DLDM', 'Pharmacy / DLDM')}</option>
                <option value="STATIONERY">{t('Vifaa vya Ofisi & Kuchapisha', 'Stationery & Print')}</option>
                <option value="ELECTRICAL_HARDWARE">{t('Vifaa vya Umeme & Hardware', 'Electricity Accessories & Hardware')}</option>
                <option value="HARDWARE">{t('Hardware & Vifaa vya Ujenzi', 'Hardware & Building')}</option>
                <option value="SALON">{t('Saluni & Urembo', 'Salon & Grooming')}</option>
                <option value="RETAIL">{t('Duka la Rejareja / MiniMart', 'General Retail / Mart')}</option>
                <option value="OTHER">{t('Biashara Nyingine', 'Other Business')}</option>
              </select>
              <input
                type="text"
                placeholder={t('Maelezo', 'Description')}
                value={bzDesc}
                onChange={(e) => setBzDesc(e.target.value)}
                className="sm:col-span-2 h-11 px-3 rounded-xl border border-slate-200 text-xs"
              />
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {t('Kodi ya Kawaida %', 'Default Tax %')}
                </label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={bzTax}
                  onChange={(e) => setBzTax(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {t('Jina la Duka la Kwanza', 'Initial Store Name')}
                </label>
                <input
                  type="text"
                  required
                  placeholder={t('mf. MiniMart Masaki', 'e.g. MiniMart Masaki')}
                  value={bzBranchName}
                  onChange={(e) => setBzBranchName(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs"
                />
              </div>
              <input
                type="text"
                placeholder={t('Msimbo wa Duka la Kwanza (mf. MINI-01)', 'Initial Store Code (e.g. MINI-01)')}
                value={bzBranchCode}
                onChange={(e) => setBzBranchCode(e.target.value)}
                className="h-10 px-3 rounded-xl border border-slate-200 text-xs font-mono"
              />
              <input
                type="text"
                placeholder={t('Mkoa (Dar es Salaam)', 'Region (Dar es Salaam)')}
                value={bzRegion}
                onChange={(e) => setBzRegion(e.target.value)}
                className="h-10 px-3 rounded-xl border border-slate-200 text-xs"
              />
              <input
                type="text"
                placeholder={t('Simu ya Duka la Kwanza (mf. 0613 601 119)', 'Initial Store Phone (e.g. 0613 601 119)')}
                value={bzBranchPhone}
                onChange={(e) => setBzBranchPhone(e.target.value)}
                className="sm:col-span-2 h-10 px-3 rounded-xl border border-slate-200 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowBizModal(false)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer"
              >
                {t('Unda Biashara', 'Create Business')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Delete Store Modal */}
      {confirmDeleteBranch && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-6 space-y-4">
            <h2 className="font-display text-lg font-bold text-red-700">
              {t('Futa Tawi / Duka?', 'Delete Store / Branch?')}
            </h2>
            <p className="text-xs text-slate-700 leading-relaxed">
              {lang === 'en' ? (
                <>
                  Are you sure you want to delete store <strong>{confirmDeleteBranch.name}</strong> (
                  <span className="font-mono">{confirmDeleteBranch.code}</span>)? POS terminals and
                  inventory balances for this store will be removed.
                </>
              ) : (
                <>
                  Una uhakika unataka kufuta tawi <strong>{confirmDeleteBranch.name}</strong> (
                  <span className="font-mono">{confirmDeleteBranch.code}</span>)? Vifaa vya POS na
                  hesabu ya stoo ya tawi hili vitaondolewa.
                </>
              )}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeleteBranch(null)}
                className="min-h-[42px] px-4 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDeleteBranch()}
                className="min-h-[42px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
              >
                {deleting ? t('Inafuta...', 'Deleting...') : t('Ndiyo, Futa Tawi', 'Yes, Delete Store')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Business Modal */}
      {confirmDeleteBiz && business && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-6 space-y-4">
            <h2 className="font-display text-lg font-bold text-red-700">
              {t('Futa Biashara Yote?', 'Delete Entire Business?')}
            </h2>
            <p className="text-xs text-slate-700 leading-relaxed">
              {lang === 'en' ? (
                <>
                  Are you sure you want to permanently delete <strong>{business.name}</strong> (
                  <span className="font-mono">{business.code}</span>)? All stores, products, stock,
                  sales, customers, and records for this business will be permanently removed.
                </>
              ) : (
                <>
                  Una uhakika unataka kufuta kabisa biashara <strong>{business.name}</strong> (
                  <span className="font-mono">{business.code}</span>)? Matawi yote, bidhaa, stoo,
                  mauzo, wateja, na rekodi zote za biashara hii zitafutwa kabisa.
                </>
              )}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeleteBiz(false)}
                className="min-h-[42px] px-4 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDeleteBusiness()}
                className="min-h-[42px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
              >
                {deleting ? t('Inafuta...', 'Deleting...') : t('Ndiyo, Futa Biashara', 'Yes, Delete Business')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
