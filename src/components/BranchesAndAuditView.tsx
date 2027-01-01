import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Edit3,
  Lock,
  Package,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import { DEMO_USERS } from '../data/demoData';
import type { SecurityIncidentRecord } from '../hotspotAndMessagingTypes';
import { useLanguage } from '../i18n';
import type {
  AuditLogEntry,
  Branch,
  BranchCalculatedBalances,
  ProviderId,
  UserAccount,
} from '../types';
import { ALL_PROVIDER_IDS, formatDateTime, formatTzs, PROVIDER_NAMES } from '../utils/formatters';

const DEMO_BRANCH_IDS = new Set([
  'br-kariakoo',
  'br-arusha',
  'br-mwanza',
  'br-dodoma',
]);

interface BranchesViewProps {
  user: UserAccount;
  branches: Branch[];
  balancesByBranch: Record<string, BranchCalculatedBalances>;
  staffAccounts?: UserAccount[];
  demoModeAllowed?: boolean;
  onAddBranch: (payload: {
    name: string;
    code: string;
    region: string;
    address: string;
    managerName: string;
    openingCashTzs: number;
    openingFloats?: Record<ProviderId, number>;
  }) => Promise<{ ok: boolean; error?: string }>;
  onUpdateBranch?: (
    branchId: string,
    payload: {
      name?: string;
      managerName?: string;
      region?: string;
      address?: string;
      openingCashTzs?: number;
      openingFloats?: Record<ProviderId, number>;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  onDeleteBranch?: (branchId: string) => Promise<{ ok: boolean; error?: string }>;
  onPurgeDemoData?: () => Promise<{ ok: boolean; error?: string }>;
  onFreshStart?: (
    mode: 'MONEY_RESET' | 'FULL_RESET'
  ) => Promise<{ ok: boolean; error?: string }>;
  onOpenBranchAssets?: () => void;
}

export const BranchesView: React.FC<BranchesViewProps> = ({
  user,
  branches,
  balancesByBranch,
  staffAccounts,
  demoModeAllowed = true,
  onAddBranch,
  onUpdateBranch,
  onDeleteBranch,
  onPurgeDemoData,
  onFreshStart,
  onOpenBranchAssets,
}) => {
  const { t } = useLanguage();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [region, setRegion] = useState('Mbeya');
  const [address, setAddress] = useState('');
  const [managerName, setManagerName] = useState('');
  const [openingCash, setOpeningCash] = useState('0');
  const [openingMpesa, setOpeningMpesa] = useState('0');
  const [openingAirtel, setOpeningAirtel] = useState('0');
  const [openingTigo, setOpeningTigo] = useState('0');
  const [openingHalopesa, setOpeningHalopesa] = useState('0');
  const [openingCrdb, setOpeningCrdb] = useState('0');
  const [openingNmb, setOpeningNmb] = useState('0');

  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [editName, setEditName] = useState('');
  const [editManager, setEditManager] = useState('');
  const [editCash, setEditCash] = useState('0');
  const [editFloats, setEditFloats] = useState<Record<ProviderId, string>>({
    M_PESA: '0',
    AIRTEL_MONEY: '0',
    YAS_TIGO_PESA: '0',
    HALOPESA: '0',
    CRDB: '0',
    NMB: '0',
  });

  const [showForm, setShowForm] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [showFreshStartPanel, setShowFreshStartPanel] = useState(false);
  const [freshStartLoading, setFreshStartLoading] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const isOwnerOrAuditor = user.role === 'OWNER' || user.role === 'AUDITOR';
  const visibleBranches = isOwnerOrAuditor
    ? branches
    : branches.filter((b) => b.id === user.branchId);

  const staffSource: UserAccount[] =
    staffAccounts && staffAccounts.length > 0
      ? staffAccounts
      : demoModeAllowed
      ? DEMO_USERS
      : [user];

  const visibleStaff = isOwnerOrAuditor
    ? staffSource
    : staffSource.filter(
        (u) => u.branchId === user.branchId || u.branchId === null
      );

  const hasSampleDemoBranches = branches.some((b) => DEMO_BRANCH_IDS.has(b.id));

  const startEditBranch = (branch: Branch) => {
    setEditingBranch(branch);
    setEditName(branch.name);
    setEditManager(branch.managerName);
    setEditCash(String(branch.openingCashTzs ?? 0));
    const currentFloats: Record<ProviderId, string> = {
      M_PESA: String(branch.openingFloats?.M_PESA ?? 0),
      AIRTEL_MONEY: String(branch.openingFloats?.AIRTEL_MONEY ?? 0),
      YAS_TIGO_PESA: String(branch.openingFloats?.YAS_TIGO_PESA ?? 0),
      HALOPESA: String(branch.openingFloats?.HALOPESA ?? 0),
      CRDB: String(branch.openingFloats?.CRDB ?? 0),
      NMB: String(branch.openingFloats?.NMB ?? 0),
    };
    setEditFloats(currentFloats);
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBranch || !onUpdateBranch) return;
    setActionMsg(null);
    const floats: Record<ProviderId, number> = {
      M_PESA: Math.max(0, Number(editFloats.M_PESA) || 0),
      AIRTEL_MONEY: Math.max(0, Number(editFloats.AIRTEL_MONEY) || 0),
      YAS_TIGO_PESA: Math.max(0, Number(editFloats.YAS_TIGO_PESA) || 0),
      HALOPESA: Math.max(0, Number(editFloats.HALOPESA) || 0),
      CRDB: Math.max(0, Number(editFloats.CRDB) || 0),
      NMB: Math.max(0, Number(editFloats.NMB) || 0),
    };
    const res = await onUpdateBranch(editingBranch.id, {
      name: editName.trim() || editingBranch.name,
      managerName: editManager.trim() || editingBranch.managerName,
      openingCashTzs: Math.max(0, Number(editCash) || 0),
      openingFloats: floats,
    });
    if (res.ok) {
      setEditingBranch(null);
      setActionMsg({
        type: 'ok',
        text: `Updated branch ${editName} baseline floats and details successfully.`,
      });
    } else {
      setActionMsg({ type: 'err', text: res.error || 'Could not update branch.' });
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !code.trim()) return;
    setActionMsg(null);

    const floats: Record<ProviderId, number> = {
      M_PESA: Math.max(0, Number(openingMpesa) || 0),
      AIRTEL_MONEY: Math.max(0, Number(openingAirtel) || 0),
      YAS_TIGO_PESA: Math.max(0, Number(openingTigo) || 0),
      HALOPESA: Math.max(0, Number(openingHalopesa) || 0),
      CRDB: Math.max(0, Number(openingCrdb) || 0),
      NMB: Math.max(0, Number(openingNmb) || 0),
    };

    const res = await onAddBranch({
      name: name.trim(),
      code: code.trim().toUpperCase(),
      region: region.trim(),
      address: address.trim() || `${region.trim()} Town Center`,
      managerName: managerName.trim() || 'Assigned Manager',
      openingCashTzs: Math.max(0, Number(openingCash) || 0),
      openingFloats: floats,
    });
    if (res.ok) {
      setName('');
      setCode('');
      setAddress('');
      setManagerName('');
      setOpeningCash('0');
      setOpeningMpesa('0');
      setOpeningAirtel('0');
      setOpeningTigo('0');
      setOpeningHalopesa('0');
      setOpeningCrdb('0');
      setOpeningNmb('0');
      setShowForm(false);
      setActionMsg({ type: 'ok', text: 'Branch created successfully with exact floats.' });
    } else if (res.error) {
      setActionMsg({ type: 'err', text: res.error });
    }
  };

  const handleDelete = async (branch: Branch) => {
    if (!onDeleteBranch) return;
    setActionMsg(null);
    const res = await onDeleteBranch(branch.id);
    setConfirmDeleteId(null);
    if (res.ok) {
      setActionMsg({ type: 'ok', text: `Deleted branch ${branch.name} (${branch.code}).` });
    } else {
      setActionMsg({ type: 'err', text: res.error || 'Could not delete branch.' });
    }
  };

  const handlePurge = async () => {
    if (!onPurgeDemoData) return;
    setActionMsg(null);
    const res = await onPurgeDemoData();
    setConfirmPurge(false);
    if (res.ok) {
      setActionMsg({
        type: 'ok',
        text: 'Cleared sample demo branches, sample businesses, and demo staff accounts.',
      });
    } else {
      setActionMsg({ type: 'err', text: res.error || 'Could not clear demo data.' });
    }
  };

  const handleFreshStartAction = async (mode: 'MONEY_RESET' | 'FULL_RESET') => {
    if (!onFreshStart) return;
    setFreshStartLoading(true);
    setActionMsg(null);
    const res = await onFreshStart(mode);
    setFreshStartLoading(false);
    setShowFreshStartPanel(false);
    if (res.ok) {
      setActionMsg({
        type: 'ok',
        text:
          mode === 'FULL_RESET'
            ? t(
                'Miamala yote, mauzo ya POS na data za zamani zimefutwa. Cash in Hand na Float zote sasa ni 000! Bonyeza kalamu (Edit) kwenye tawi kuweka Float na Cash mpya.',
                'All transactions, POS sales, and sample data wiped to 000! Click Edit on your branch to enter new Opening Cash and Floats.'
              )
            : t(
                'Miamala yote ya Wakala imefutwa na Cash in Hand + Float za mitandao yote zimerudishwa 000! Bonyeza kalamu (Edit) kwenye tawi kuweka Float na Cash mpya.',
                'All Money transactions wiped and Cash in Hand + Network Floats reset to 000! Click Edit on your branch to set new Opening Cash & Floats.'
              ),
      });
    } else {
      setActionMsg({
        type: 'err',
        text: res.error || t('Imeshindwa kufuta miamala.', 'Could not reset transactions.'),
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-royal-950">
            {t('Matawi, Cash & Float za Kuanzia', 'Branches & Staff Accounts')}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            {user.role === 'OWNER'
              ? t(
                  'Simamia matawi, weka Cash in Hand na Float za kuanzia, au futa miamala yote uanze upya 000',
                  'Manage agency branches, edit Opening Cash & Floats, or reset all transactions to 000'
                )
              : user.role === 'AUDITOR'
              ? 'Read-only oversight of all branches and employee accounts'
              : 'Your assigned branch profile and branch staff'}
          </p>
        </div>

        {(user.role === 'OWNER' || user.role === 'MANAGER' || user.role === 'BUSINESS_MANAGER') && (
          <div className="flex flex-wrap items-center gap-2">
            {onOpenBranchAssets && (
              <button
                type="button"
                onClick={onOpenBranchAssets}
                className="min-h-[42px] px-3.5 py-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-royal-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Package className="w-3.5 h-3.5 text-royal-800" />
                <span>
                  {t('Vifaa vya Tawi & Makabidhiano', 'Branch Equipment & Handover')}
                </span>
              </button>
            )}
            {user.role === 'OWNER' && onFreshStart && (
              <button
                type="button"
                onClick={() => setShowFreshStartPanel((s) => !s)}
                className="min-h-[42px] px-3.5 py-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-amber-700" />
                <span>
                  {t('Futa Miamala & Anza Upya (000)', 'Fresh Start (Reset 000)')}
                </span>
              </button>
            )}
            {user.role === 'OWNER' && hasSampleDemoBranches && onPurgeDemoData && (
              confirmPurge ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handlePurge()}
                    className="min-h-[42px] px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Confirm Clear Sample Data
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmPurge(false)}
                    className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmPurge(true)}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear Sample Demo Data</span>
                </button>
              )
            )}
            {user.role === 'OWNER' && (
              <button
                type="button"
                onClick={() => setShowForm((s) => !s)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-royal-900 hover:bg-royal-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4 text-amber-400" />
                <span>
                  {showForm ? 'Close Form' : 'Add Branch'}
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      {showFreshStartPanel && user.role === 'OWNER' && onFreshStart && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 sm:p-5 space-y-3 text-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-display font-bold text-sm text-red-950">
                {t(
                  'Futa Miamala & Rudisha Salio Kuwa 000 (Anza Upya)',
                  'Wipe Transactions & Reset Balances to 000'
                )}
              </h2>
              <p className="text-red-800 mt-0.5">
                {t(
                  'Chagua unachotaka kufuta. Baada ya kufuta, bonyeza alama ya kalamu (Edit) kwenye tawi lako ili uweke Float mpya na Cash in Hand mpya.',
                  'Choose what to wipe. Afterwards, click the Edit icon on your branch to set fresh Opening Cash and Opening Floats.'
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowFreshStartPanel(false)}
              className="p-1 text-red-500 hover:text-red-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              disabled={freshStartLoading}
              onClick={() => void handleFreshStartAction('MONEY_RESET')}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-royal-950 font-bold cursor-pointer"
            >
              {t(
                '1. Futa Miamala ya Wakala & Weka Cash/Float = 0 (Baki na Matawi & Wafanyakazi)',
                '1. Clear Money Txns & Zero Cash/Floats (Keep Branches & Staff)'
              )}
            </button>
            <button
              type="button"
              disabled={freshStartLoading}
              onClick={() => void handleFreshStartAction('FULL_RESET')}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-bold cursor-pointer"
            >
              {t(
                '2. Futa Kila Kitu 000 (Miamala + Mauzo POS + Data za Majaribio)',
                '2. Full Reset 000 (Money Txns + POS Sales + Sample Data)'
              )}
            </button>
          </div>
        </div>
      )}

      {actionMsg && (
        <div
          className={`rounded-xl px-4 py-2.5 text-xs font-medium border ${
            actionMsg.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {actionMsg.text}
        </div>
      )}

      {showForm && user.role === 'OWNER' && (
        <form
          onSubmit={handleCreate}
          className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4"
        >
          <h2 className="font-display text-base font-bold text-royal-950">
            New Agency Branch
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Branch Name (e.g. Bukoba Central)"
              className="h-10 px-3 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="text"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Code (e.g. BKB-01)"
              className="h-10 px-3 rounded-xl border border-slate-300 font-mono text-sm uppercase"
            />
            <input
              type="text"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              placeholder="Region"
              className="h-10 px-3 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Street / Plaza Address"
              className="h-10 px-3 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="text"
              value={managerName}
              onChange={(e) => setManagerName(e.target.value)}
              placeholder="Branch Manager / Agent Name"
              className="h-10 px-3 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="number"
              min="0"
              value={openingCash}
              onChange={(e) => setOpeningCash(e.target.value)}
              placeholder="Opening Cash TZS (Default: 0)"
              className="h-10 px-3 rounded-xl border border-slate-300 font-mono text-sm"
            />
          </div>

          <div className="pt-2 border-t border-slate-100">
            <div className="text-xs font-semibold text-slate-700 mb-2">
              Starting Mobile Float &amp; Bank Balances (TZS) &mdash; Defaults to 0 TZS
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
              <div>
                <label className="text-[11px] text-slate-500 font-medium block mb-1">M-Pesa Float</label>
                <input
                  type="number"
                  min="0"
                  value={openingMpesa}
                  onChange={(e) => setOpeningMpesa(e.target.value)}
                  placeholder="0 TZS"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 font-mono text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-500 font-medium block mb-1">Airtel Money</label>
                <input
                  type="number"
                  min="0"
                  value={openingAirtel}
                  onChange={(e) => setOpeningAirtel(e.target.value)}
                  placeholder="0 TZS"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 font-mono text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-500 font-medium block mb-1">Tigo Pesa</label>
                <input
                  type="number"
                  min="0"
                  value={openingTigo}
                  onChange={(e) => setOpeningTigo(e.target.value)}
                  placeholder="0 TZS"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 font-mono text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-500 font-medium block mb-1">HaloPesa</label>
                <input
                  type="number"
                  min="0"
                  value={openingHalopesa}
                  onChange={(e) => setOpeningHalopesa(e.target.value)}
                  placeholder="0 TZS"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 font-mono text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-500 font-medium block mb-1">CRDB Wakala</label>
                <input
                  type="number"
                  min="0"
                  value={openingCrdb}
                  onChange={(e) => setOpeningCrdb(e.target.value)}
                  placeholder="0 TZS"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 font-mono text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-500 font-medium block mb-1">NMB Wakala</label>
                <input
                  type="number"
                  min="0"
                  value={openingNmb}
                  onChange={(e) => setOpeningNmb(e.target.value)}
                  placeholder="0 TZS"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 font-mono text-xs"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              className="min-h-[42px] px-5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-bold cursor-pointer"
            >
              Create Branch
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {visibleBranches.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-royal-50 text-royal-900 flex items-center justify-center mx-auto">
            <Building2 className="w-6 h-6" />
          </div>
          <h2 className="font-display text-lg font-bold text-royal-950">
            No Agency Branches Yet
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto">
            Click &ldquo;Add Branch&rdquo; above to create your first real agency location and assign your staff.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleBranches.map((branch) => {
            const bal = balancesByBranch[branch.id];
            return (
              <div
                key={branch.id}
                className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-royal-50 text-royal-900 flex items-center justify-center shrink-0">
                      <Building2 className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="font-display font-bold text-base text-royal-950">
                        {branch.name}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {branch.region} · {branch.address}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="font-mono text-xs font-semibold text-royal-900 bg-blue-50 px-2 py-0.5 rounded">
                      {branch.code}
                    </span>
                    {user.role === 'OWNER' && onUpdateBranch && (
                      <button
                        type="button"
                        onClick={() => startEditBranch(branch)}
                        aria-label={`Edit branch ${branch.name}`}
                        title="Rekebisha Float na Taarifa za Tawi"
                        className="p-1.5 rounded-lg border border-slate-200 text-royal-700 hover:bg-royal-50 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {user.role === 'OWNER' && onDeleteBranch && (
                      confirmDeleteId === branch.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleDelete(branch)}
                            className="px-2 py-1 rounded bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 rounded border border-slate-200 text-slate-600 text-[11px] font-semibold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(branch.id)}
                          aria-label={`Delete branch ${branch.name}`}
                          className="p-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3 pt-3 border-t border-slate-100 text-xs">
                  <div>
                    <div className="text-slate-500">Current Cash</div>
                    <div className="font-mono font-bold text-sm text-slate-900 tabular-nums mt-0.5">
                      {formatTzs(bal?.currentCashTzs ?? 0, true)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Mobile Float</div>
                    <div className="font-mono font-bold text-sm text-royal-900 tabular-nums mt-0.5">
                      {formatTzs(bal?.totalMobileFloatTzs ?? 0, true)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Bank Agency</div>
                    <div className="font-mono font-bold text-sm text-amber-800 tabular-nums mt-0.5">
                      {formatTzs(bal?.totalBankBalanceTzs ?? 0, true)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Branch Manager</div>
                    <div className="font-semibold text-slate-800 mt-0.5">
                      {branch.managerName}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Active Devices</div>
                    <div className="font-mono font-semibold text-slate-800 mt-0.5">
                      {branch.activeStaffCount} tellers
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Pending Excluded</div>
                    <div className="font-mono font-semibold text-amber-700 mt-0.5">
                      {bal?.pendingTransactionsCount ?? 0} tx
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Individual Employee Accounts & Role Permissions */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
          <Users className="w-4 h-4 text-royal-800" />
          <h2 className="font-display text-base font-bold text-royal-950">
            Employee Device Accounts &amp; Backend Role Scope
          </h2>
        </div>

        <div className="divide-y divide-slate-100">
          {visibleStaff.map((staff) => (
            <div
              key={staff.id}
              className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
            >
              <div>
                <div className="font-semibold text-royal-950">
                  {staff.name} ·{' '}
                  <span className="font-mono text-royal-800">{staff.role}</span>
                  {staff.active === false && (
                    <span className="ml-1.5 text-red-700 font-bold">· DEACTIVATED</span>
                  )}
                </div>
                <div className="text-slate-500 mt-0.5">
                  {staff.email} · {staff.branchName}
                </div>
              </div>
              <div className="font-mono text-[11px] text-slate-500">
                Bound Device: {staff.deviceId}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Edit Branch & Baseline Floats Modal */}
      {editingBranch && (
        <div className="fixed inset-0 z-50 bg-royal-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 sm:p-6 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="font-display font-bold text-royal-950 text-base">
                  Rekebisha Tawi &amp; Float za Msingi
                </h3>
                <p className="text-xs text-slate-500">
                  {editingBranch.name} &bull; <span className="font-mono">{editingBranch.code}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingBranch(null)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
                aria-label="Funga"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleUpdate} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="font-medium text-slate-700 block mb-1">Jina la Tawi</label>
                  <input
                    type="text"
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="font-medium text-slate-700 block mb-1">Meneja / Wakala</label>
                  <input
                    type="text"
                    value={editManager}
                    onChange={(e) => setEditManager(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="font-medium text-slate-700 block mb-1">
                    Cash ya Kuanzia Tawi (Opening Cash TZS)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={editCash}
                    onChange={(e) => setEditCash(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <div className="text-xs font-semibold text-slate-700 mb-2">
                  Salio la Float za Msingi (Baseline Floats TZS)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                  {ALL_PROVIDER_IDS.map((provId) => (
                    <div key={provId}>
                      <label className="text-[11px] text-slate-500 font-medium block mb-1">
                        {PROVIDER_NAMES[provId]}
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={editFloats[provId] ?? '0'}
                        onChange={(e) =>
                          setEditFloats((prev) => ({ ...prev, [provId]: e.target.value }))
                        }
                        className="w-full h-9 px-3 rounded-lg border border-slate-300 font-mono text-xs"
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingBranch(null)}
                  className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Ghairi
                </button>
                <button
                  type="submit"
                  className="min-h-[38px] px-5 py-2 rounded-xl bg-royal-900 hover:bg-royal-800 text-white text-xs font-bold cursor-pointer"
                >
                  Hifadhi Marekebisho
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

interface AuditLogsViewProps {
  user: UserAccount;
  branches: Branch[];
  logs: AuditLogEntry[];
  demoModeAllowed?: boolean;
  onResetDemo: () => Promise<void>;
  authFetch?: (url: string, options?: RequestInit) => Promise<Response>;
  securityAlertVersion?: number;
  onStaffUnlocked?: () => void;
}

export const AuditLogsView: React.FC<AuditLogsViewProps> = ({
  user,
  branches,
  logs,
  demoModeAllowed = true,
  onResetDemo,
  authFetch,
  securityAlertVersion = 0,
  onStaffUnlocked,
}) => {
  const branchNameMap = Object.fromEntries(branches.map((b) => [b.id, b.name]));
  const isOwnerOrAuditor = user.role === 'OWNER' || user.role === 'AUDITOR';
  const scopedLogs = isOwnerOrAuditor
    ? logs
    : logs.filter((l) => l.branchId === user.branchId || l.branchId === 'ALL');

  const [incidents, setIncidents] = useState<SecurityIncidentRecord[]>([]);
  const [alertPhones, setAlertPhones] = useState<string[]>([]);
  const [loadingShield, setLoadingShield] = useState(false);
  const [sendingTestSms, setSendingTestSms] = useState(false);
  const [shieldNotice, setShieldNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [filterMode, setFilterMode] = useState<'UNRESOLVED' | 'ALL'>('UNRESOLVED');

  const loadSecurityShield = useCallback(async () => {
    if (user.role !== 'OWNER' || !authFetch) return;
    setLoadingShield(true);
    try {
      const res = await authFetch(
        `/api/admin/security-incidents?limit=80${filterMode === 'UNRESOLVED' ? '&unresolvedOnly=true' : ''}`
      );
      if (res.ok) {
        const data = (await res.json()) as {
          incidents?: SecurityIncidentRecord[];
          alertPhones?: string[];
        };
        setIncidents(Array.isArray(data.incidents) ? data.incidents : []);
        setAlertPhones(Array.isArray(data.alertPhones) ? data.alertPhones : []);
      }
    } catch {
      // Offline / transient
    } finally {
      setLoadingShield(false);
    }
  }, [user.role, authFetch, filterMode]);

  useEffect(() => {
    void loadSecurityShield();
  }, [loadSecurityShield, securityAlertVersion]);

  const handleTestSecuritySms = async () => {
    if (!authFetch) return;
    setSendingTestSms(true);
    setShieldNotice(null);
    try {
      const res = await authFetch('/api/admin/security-incidents/test-sms', {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        smsSent?: boolean;
        whatsappSent?: boolean;
        alertPhones?: string[];
        error?: string;
      };
      if (!res.ok) {
        setShieldNotice({
          type: 'err',
          text: data.error || 'Imeshindwa kutuma SMS ya jaribio.',
        });
        return;
      }
      setShieldNotice({
        type: 'ok',
        text: `Tahadhari ya jaribio imetumwa kwenda ${(data.alertPhones || []).join(', ')} (SMS ya Kawaida: ${
          data.smsSent ? 'IMEWEKWA/IMETUMWA' : 'HAINA SIM/GATEWAY'
        } · WhatsApp: ${data.whatsappSent ? 'IMETUMWA' : 'HAIJAUNGANISHWA'}).`,
      });
      void loadSecurityShield();
    } finally {
      setSendingTestSms(false);
    }
  };

  const handleResolveIncident = async (id: string) => {
    if (!authFetch) return;
    const res = await authFetch(`/api/admin/security-incidents/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
    });
    if (res.ok) {
      void loadSecurityShield();
    }
  };

  const handleResolveAllIncidents = async () => {
    if (!authFetch) return;
    const res = await authFetch('/api/admin/security-incidents/resolve-all', {
      method: 'POST',
    });
    if (res.ok) {
      void loadSecurityShield();
    }
  };

  const handleUnlockStaff = async (userId: string) => {
    if (!authFetch) return;
    setShieldNotice(null);
    const res = await authFetch(`/api/admin/staff/${encodeURIComponent(userId)}/security-unlock`, {
      method: 'POST',
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; staff?: UserAccount };
    if (!res.ok) {
      setShieldNotice({ type: 'err', text: data.error || 'Imeshindwa kufungua akaunti.' });
      return;
    }
    setShieldNotice({
      type: 'ok',
      text: `Akaunti ya ${data.staff?.name || 'mfanyakazi'} imefunguliwa upya na kufutiwa vizuizi vyote.`,
    });
    onStaffUnlocked?.();
    void loadSecurityShield();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-royal-950">
            Employee Activity &amp; Audit Logs
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            Backend-recorded trail of sign-ins, transactions, edits, reversals,
            sync failures, permission blocks, and reconciliations
          </p>
        </div>

        {demoModeAllowed && (user.role === 'OWNER' || user.role === 'MANAGER') && (
          <button
            type="button"
            onClick={() => void onResetDemo()}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Demo Data</span>
          </button>
        )}
      </div>

      {/* OWNER-ONLY ANTI-HACKING & SMS INTRUSION SHIELD PANEL */}
      {user.role === 'OWNER' && authFetch && (
        <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-royal-950 text-amber-400 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display text-base font-bold text-royal-950">
                  Kituo cha Ulinzi wa Mfumo &amp; Tahadhari za SMS (Anti-Hack Shield)
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Huzuia hacking (SQLi/XSS/Scanners), njama za kujipandisha cheo, na kuingia kwa kifaa kigeni — kisha hutuma SMS ya kawaida &amp; WhatsApp moja kwa moja kwa Owner.
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                  <span className="px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 flex items-center gap-1">
                    <Smartphone className="w-3.5 h-3.5" />
                    Namba za Tahadhari za Owner:{' '}
                    {alertPhones.length > 0 ? alertPhones.join(' · ') : 'Haijawekwa (Weka kwenye Wasifu au Ujumbe)'}
                  </span>
                  <span className="px-2.5 py-1 rounded-md bg-blue-50 text-royal-900 border border-blue-200">
                    Auto-Lockout: Majaribio 2 ya kuiba cheo au 5 ya 403
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleTestSecuritySms()}
                disabled={sendingTestSms}
                className="min-h-[38px] px-3.5 py-2 rounded-xl bg-royal-950 hover:bg-royal-900 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Smartphone className="w-3.5 h-3.5 text-amber-400" />
                <span>{sendingTestSms ? 'Inatuma...' : 'Jaribu SMS ya Tahadhari'}</span>
              </button>
              {incidents.some((i) => !i.resolved) && (
                <button
                  type="button"
                  onClick={() => void handleResolveAllIncidents()}
                  className="min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Thibitisha Zote
                </button>
              )}
            </div>
          </div>

          {shieldNotice && (
            <div
              className={`rounded-xl px-3.5 py-2.5 text-xs font-semibold border ${
                shieldNotice.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-900'
              }`}
            >
              {shieldNotice.text}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
              <button
                type="button"
                onClick={() => setFilterMode('UNRESOLVED')}
                className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
                  filterMode === 'UNRESOLVED'
                    ? 'bg-white text-royal-950 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Zinazosubiri Ukaguzi
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('ALL')}
                className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
                  filterMode === 'ALL'
                    ? 'bg-white text-royal-950 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Historia Yote
              </button>
            </div>
            <button
              type="button"
              onClick={() => void loadSecurityShield()}
              disabled={loadingShield}
              className="text-xs font-semibold text-royal-800 hover:text-royal-950 cursor-pointer"
            >
              {loadingShield ? 'Inasafisha...' : 'Onyesha Upya'}
            </button>
          </div>

          {incidents.length === 0 ? (
            <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 p-4 text-xs text-emerald-900 flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                Hakuna jaribio lolote la hacking au uvunjaji wa ruhusa linalosubiri ukaguzi. Ulinzi wa mfumo upo macho 24/7.
              </span>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {incidents.map((inc) => (
                <div
                  key={inc.id}
                  className={`p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                    inc.severity === 'CRITICAL' && !inc.resolved ? 'bg-red-50/50' : 'bg-white'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                        inc.severity === 'CRITICAL'
                          ? 'bg-red-100 text-red-700'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {inc.autoLocked ? <Lock className="w-4 h-4" /> : <ShieldAlert className="w-4 h-4" />}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                        <span
                          className={`px-2 py-0.5 rounded ${
                            inc.severity === 'CRITICAL'
                              ? 'bg-red-700 text-white'
                              : 'bg-amber-200 text-amber-950'
                          }`}
                        >
                          {inc.incidentType}
                        </span>
                        {inc.autoLocked && (
                          <span className="px-2 py-0.5 rounded bg-royal-950 text-amber-300">
                            AKAUNTI IMEFUNGWA KIOTOMATIKI
                          </span>
                        )}
                        {inc.blocked && !inc.autoLocked && (
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-white">
                            IMEZUIWA
                          </span>
                        )}
                        {inc.smsSent && (
                          <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900">
                            SMS Imetumwa
                          </span>
                        )}
                        {inc.whatsappSent && (
                          <span className="px-2 py-0.5 rounded bg-green-100 text-green-900">
                            WhatsApp Imetumwa
                          </span>
                        )}
                      </div>
                      <div className="text-xs sm:text-sm font-semibold text-slate-900">
                        {inc.summary}
                      </div>
                      <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-2 gap-y-0.5">
                        <span>
                          Mhusika: <strong>{inc.actorName || inc.actorEmail || 'Unknown'}</strong>
                          {inc.actorRole ? ` (${inc.actorRole})` : ''}
                        </span>
                        <span>· IP: <span className="font-mono">{inc.ipAddress || 'N/A'}</span></span>
                        <span>· Kifaa: <span className="font-mono">{inc.deviceId || 'N/A'}</span></span>
                        <span>· <span className="font-mono">{inc.method} {inc.route}</span></span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                      {formatDateTime(inc.createdAt)}
                    </span>
                    {inc.autoLocked && inc.actorUserId && (
                      <button
                        type="button"
                        onClick={() => void handleUnlockStaff(inc.actorUserId!)}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Unlock className="w-3 h-3" />
                        <span>Fungua Akaunti</span>
                      </button>
                    )}
                    {!inc.resolved ? (
                      <button
                        type="button"
                        onClick={() => void handleResolveIncident(inc.id)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-[11px] font-semibold text-slate-700 cursor-pointer"
                      >
                        Thibitisha
                      </button>
                    ) : (
                      <span className="text-[11px] font-semibold text-emerald-700">
                        Imethibitishwa ({inc.resolvedBy || 'Owner'})
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
        {scopedLogs.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No audit events recorded yet.
          </div>
        ) : (
          scopedLogs.map((entry) => (
            <div
              key={entry.id}
              className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div className="flex items-start gap-3">
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                    entry.severity === 'WARNING' || entry.severity === 'CRITICAL'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-blue-50 text-royal-800'
                  }`}
                >
                  <ShieldAlert className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {entry.summary}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {entry.userName} ({entry.userRole}) ·{' '}
                    {branchNameMap[entry.branchId] || 'Global'} ·{' '}
                    <span className="font-mono">{entry.deviceId}</span>
                  </div>
                </div>
              </div>
              <div className="text-xs font-mono text-slate-400 shrink-0 tabular-nums">
                {formatDateTime(entry.timestamp)}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
