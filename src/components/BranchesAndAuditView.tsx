import React, { useState } from 'react';
import { Building2, Plus, RotateCcw, ShieldAlert, Users } from 'lucide-react';
import { DEMO_USERS } from '../data/demoData';
import type {
  AuditLogEntry,
  Branch,
  BranchCalculatedBalances,
  UserAccount,
} from '../types';
import { formatDateTime, formatTzs } from '../utils/formatters';

interface BranchesViewProps {
  user: UserAccount;
  branches: Branch[];
  balancesByBranch: Record<string, BranchCalculatedBalances>;
  onAddBranch: (payload: {
    name: string;
    code: string;
    region: string;
    address: string;
    managerName: string;
    openingCashTzs: number;
  }) => Promise<{ ok: boolean; error?: string }>;
}

export const BranchesView: React.FC<BranchesViewProps> = ({
  user,
  branches,
  balancesByBranch,
  onAddBranch,
}) => {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [region, setRegion] = useState('Mbeya');
  const [address, setAddress] = useState('');
  const [managerName, setManagerName] = useState('');
  const [openingCash, setOpeningCash] = useState('8000000');
  const [showForm, setShowForm] = useState(false);

  const isOwnerOrAuditor = user.role === 'OWNER' || user.role === 'AUDITOR';
  const visibleBranches = isOwnerOrAuditor
    ? branches
    : branches.filter((b) => b.id === user.branchId);

  const visibleStaff = isOwnerOrAuditor
    ? DEMO_USERS
    : DEMO_USERS.filter(
        (u) => u.branchId === user.branchId || u.branchId === null
      );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !code.trim()) return;
    const res = await onAddBranch({
      name: name.trim(),
      code: code.trim().toUpperCase(),
      region: region.trim(),
      address: address.trim() || `${region.trim()} Town Center`,
      managerName: managerName.trim() || 'Assigned Manager',
      openingCashTzs: Math.max(0, Number(openingCash) || 5_000_000),
    });
    if (res.ok) {
      setName('');
      setCode('');
      setAddress('');
      setManagerName('');
      setShowForm(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-royal-950">
            Branches &amp; Staff Accounts
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            {user.role === 'OWNER'
              ? 'Manage all AVALON MONEY Tanzania agency locations and staff access'
              : user.role === 'AUDITOR'
              ? 'Read-only oversight of all branches and employee accounts'
              : 'Your assigned branch profile and branch staff'}
          </p>
        </div>

        {user.role === 'OWNER' && (
          <button
            type="button"
            onClick={() => setShowForm((s) => !s)}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-royal-900 hover:bg-royal-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4 text-amber-400" />
            <span>{showForm ? 'Close Form' : 'Add Demo Branch'}</span>
          </button>
        )}
      </div>

      {showForm && user.role === 'OWNER' && (
        <form
          onSubmit={handleCreate}
          className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4"
        >
          <h2 className="font-display text-base font-bold text-royal-950">
            New Agency Branch (Demo)
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Branch Name (e.g. Mbeya Uyole)"
              className="h-10 px-3 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="text"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Code (e.g. MBY-05)"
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
              placeholder="Branch Manager Name"
              className="h-10 px-3 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="number"
              value={openingCash}
              onChange={(e) => setOpeningCash(e.target.value)}
              placeholder="Opening Cash (TZS)"
              className="h-10 px-3 rounded-xl border border-slate-300 font-mono text-sm"
            />
          </div>
          <button
            type="submit"
            className="min-h-[42px] px-5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-bold cursor-pointer"
          >
            Create Demo Branch
          </button>
        </form>
      )}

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
                <span className="font-mono text-xs font-semibold text-royal-900 bg-blue-50 px-2 py-0.5 rounded">
                  {branch.code}
                </span>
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
    </div>
  );
};

interface AuditLogsViewProps {
  user: UserAccount;
  branches: Branch[];
  logs: AuditLogEntry[];
  onResetDemo: () => Promise<void>;
}

export const AuditLogsView: React.FC<AuditLogsViewProps> = ({
  user,
  branches,
  logs,
  onResetDemo,
}) => {
  const branchNameMap = Object.fromEntries(branches.map((b) => [b.id, b.name]));
  const isOwnerOrAuditor = user.role === 'OWNER' || user.role === 'AUDITOR';
  const scopedLogs = isOwnerOrAuditor
    ? logs
    : logs.filter((l) => l.branchId === user.branchId || l.branchId === 'ALL');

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

        {(user.role === 'OWNER' || user.role === 'MANAGER') && (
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

      <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
        {scopedLogs.map((entry) => (
          <div
            key={entry.id}
            className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
          >
            <div className="flex items-start gap-3">
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                  entry.severity === 'WARNING'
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
        ))}
      </div>
    </div>
  );
};
