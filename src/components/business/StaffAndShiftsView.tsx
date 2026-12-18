import React, { useEffect, useMemo, useState } from 'react';
import { SuccessNoticeBanner } from '../SuccessNoticeBanner';
import {
  Calculator,
  Clock,
  DollarSign,
  LockKeyhole,
  LogIn,
  LogOut,
  Mail,
  MessageCircle,
  Plus,
  Receipt,
  ShieldCheck,
  Smartphone,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type { Business, BusinessAppState, BusinessBranch } from '../../businessTypes.ts';
import { getDefaultPermissionsForRole } from '../../data/businessDemoData.ts';
import type { BusinessPermissionSet, UserAccount, UserRole } from '../../types.ts';
import {
  formatDateTime,
  formatTzs,
} from '../../utils/formatters.ts';
import type {
  DirectMessagePayload,
  DirectMessageResult,
} from '../../utils/messagingClient.ts';
import { CashDenominationCalculator } from '../CashDenominationCalculator.tsx';

interface StaffAndShiftsViewProps {
  user: UserAccount;
  business: Business;
  branches: BusinessBranch[];
  selectedBranchId: string;
  onSelectBranch: (id: string) => void;
  state: BusinessAppState;
  onOpenShift: (payload: {
    businessId: string;
    branchId: string;
    terminalId?: string;
    openingCashTzs: number;
  }) => Promise<{ ok: boolean; error?: string }>;
  onShiftMovement: (
    shiftId: string,
    payload: { type: 'CASH_IN' | 'CASH_OUT'; amountTzs: number; reason: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  onCloseShift: (
    shiftId: string,
    payload: { actualCountedCashTzs: number; varianceExplanation: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  onClockEvent: (payload: {
    action: 'CLOCK_IN' | 'CLOCK_OUT';
    businessId: string;
    branchId: string;
    shiftLabel?: string;
    notes?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onCreateEmployee: (payload: {
    name: string;
    email: string;
    role: UserRole;
    businessId: string;
    branchId: string;
    assignedBranchIds: string[];
    accessCode: string;
    title: string;
    permissions: BusinessPermissionSet;
  }) => Promise<{ ok: boolean; error?: string }>;
  onUpdateEmployeePermissions: (
    employeeId: string,
    payload: { permissions: Partial<BusinessPermissionSet>; active?: boolean }
  ) => Promise<{ ok: boolean; error?: string }>;
  onRecordExpense: (payload: {
    businessId: string;
    branchId: string;
    category: string;
    description: string;
    amountTzs: number;
    paymentMethod: 'CASH' | 'BANK' | 'MOBILE_MONEY';
    reference: string;
    expenseDate: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onSendDirectMessage?: (payload: DirectMessagePayload) => Promise<DirectMessageResult>;
}

const PERM_LABELS: Array<{ key: keyof BusinessPermissionSet; label: string }> = [
  { key: 'canProcessPosSales', label: 'Process POS Sales' },
  { key: 'canApplyDiscounts', label: 'Apply Discounts' },
  { key: 'canProcessRefunds', label: 'Issue Refunds' },
  { key: 'canManageProducts', label: 'Manage Products' },
  { key: 'canAdjustStock', label: 'Adjust Stock & Counts' },
  { key: 'canApproveTransfers', label: 'Stock Transfers' },
  { key: 'canManagePurchases', label: 'Purchasing & Suppliers' },
  { key: 'canManageCustomers', label: 'Manage Customers' },
  { key: 'canManageShifts', label: 'Manage POS Cash Shifts' },
  { key: 'canViewCostAndProfit', label: 'View Cost & Profit' },
  { key: 'canManageEmployees', label: 'Manage Staff & Perms' },
  { key: 'canExportReports', label: 'Export Business Reports' },
];

export const StaffAndShiftsView: React.FC<StaffAndShiftsViewProps> = ({
  user,
  business,
  branches,
  selectedBranchId,
  onSelectBranch,
  state,
  onOpenShift,
  onShiftMovement,
  onCloseShift,
  onClockEvent,
  onCreateEmployee,
  onUpdateEmployeePermissions,
  onRecordExpense,
  onSendDirectMessage,
}) => {
  const effectiveBranchId =
    selectedBranchId !== 'ALL' && branches.some((b) => b.id === selectedBranchId)
      ? selectedBranchId
      : branches[0]?.id || '';

  const canManageShifts =
    user.role === 'OWNER' ||
    user.role === 'BUSINESS_MANAGER' ||
    Boolean(user.permissions?.canManageShifts);
  const canManageEmployees =
    user.role === 'OWNER' ||
    user.role === 'BUSINESS_MANAGER' ||
    Boolean(user.permissions?.canManageEmployees);
  const isReadOnly = user.role === 'AUDITOR';

  const [tab, setTab] = useState<'SHIFTS' | 'CLOCK' | 'EMPLOYEES' | 'EXPENSES'>('SHIFTS');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [zReportNotice, setZReportNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [sendingZReport, setSendingZReport] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Open Shift
  const [openCash, setOpenCash] = useState('200000');
  // Movement
  const [moveType, setMoveType] = useState<'CASH_IN' | 'CASH_OUT'>('CASH_IN');
  const [moveAmount, setMoveAmount] = useState('');
  const [moveReason, setMoveReason] = useState('');
  // Close Shift Modal
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [countedCash, setCountedCash] = useState('');
  const [closeReason, setCloseReason] = useState('');
  const [showShiftCounter, setShowShiftCounter] = useState(false);

  // Clock In/Out
  const [shiftLabel, setShiftLabel] = useState('Morning Shift');

  // Create Employee Modal
  const [showEmpModal, setShowEmpModal] = useState(false);
  const [empName, setEmpName] = useState('');
  const [empEmail, setEmpEmail] = useState('');
  const [empRole, setEmpRole] = useState<UserRole>('CASHIER');
  const [empBranchId, setEmpBranchId] = useState(effectiveBranchId);
  const [empAccessCode, setEmpAccessCode] = useState('');
  const [empTitle, setEmpTitle] = useState('');
  const [empPerms, setEmpPerms] = useState<BusinessPermissionSet>(
    getDefaultPermissionsForRole('CASHIER')
  );
  const [editingPermsUser, setEditingPermsUser] = useState<UserAccount | null>(null);

  // Expense Modal
  const [showExpModal, setShowExpModal] = useState(false);
  const [expCategory, setExpCategory] = useState('Utilities & Power');
  const [expDesc, setExpDesc] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expMethod, setExpMethod] = useState<'CASH' | 'BANK' | 'MOBILE_MONEY'>('CASH');
  const [expRef, setExpRef] = useState('');

  const branchMap = useMemo(
    () => new Map(branches.map((b) => [b.id, b.name])),
    [branches]
  );

  const branchTerminals = useMemo(
    () =>
      (state.terminals || []).filter(
        (t) =>
          t.businessId === business.id &&
          t.branchId === effectiveBranchId &&
          t.status === 'ACTIVE'
      ),
    [state.terminals, business.id, effectiveBranchId]
  );

  const [openShiftTerminalId, setOpenShiftTerminalId] = useState<string>('');
  useEffect(() => {
    if (branchTerminals.length === 0) {
      setOpenShiftTerminalId('');
      return;
    }
    setOpenShiftTerminalId((prev) =>
      prev && branchTerminals.some((t) => t.id === prev)
        ? prev
        : branchTerminals[0].id
    );
  }, [branchTerminals]);

  const bizShifts = useMemo(
    () =>
      state.shifts.filter(
        (s) =>
          s.businessId === business.id &&
          (selectedBranchId === 'ALL' || s.branchId === selectedBranchId)
      ),
    [state.shifts, business.id, selectedBranchId]
  );

  const openBranchShifts = state.shifts.filter(
    (s) => s.branchId === effectiveBranchId && s.status === 'OPEN'
  );
  const activeShift =
    (openShiftTerminalId
      ? openBranchShifts.find((s) => s.terminalId === openShiftTerminalId)
      : undefined) ||
    (branchTerminals.length === 0 ? openBranchShifts[0] : openBranchShifts.find((s) => !s.terminalId));

  const myOpenAttendance = state.attendance.find(
    (a) => a.userId === user.id && !a.clockOutAt
  );

  const bizAttendance = useMemo(
    () => state.attendance.filter((a) => a.businessId === business.id),
    [state.attendance, business.id]
  );

  const bizEmployees = useMemo(
    () => state.employees.filter((e) => e.businessId === business.id),
    [state.employees, business.id]
  );

  const bizExpenses = useMemo(
    () =>
      state.expenses.filter(
        (e) =>
          e.businessId === business.id &&
          (selectedBranchId === 'ALL' || e.branchId === selectedBranchId)
      ),
    [state.expenses, business.id, selectedBranchId]
  );

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const res = await onOpenShift({
        businessId: business.id,
        branchId: effectiveBranchId,
        ...(openShiftTerminalId ? { terminalId: openShiftTerminalId } : {}),
        openingCashTzs: Number(openCash || 0),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Could not open shift.' });
        return;
      }
      setFeedback({ type: 'ok', text: 'POS cash drawer shift opened.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDrawerMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift || submitting) return;
    setSubmitting(true);
    try {
      const res = await onShiftMovement(activeShift.id, {
        type: moveType,
        amountTzs: Number(moveAmount),
        reason: moveReason.trim(),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Movement failed.' });
        return;
      }
      setMoveAmount('');
      setMoveReason('');
      setFeedback({ type: 'ok', text: `POS Drawer ${moveType} recorded.` });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift || submitting) return;
    setSubmitting(true);
    try {
      const res = await onCloseShift(activeShift.id, {
        actualCountedCashTzs: Number(countedCash),
        varianceExplanation: closeReason.trim(),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Close shift failed.' });
        return;
      }
      setShowCloseModal(false);
      setCountedCash('');
      setCloseReason('');
      setFeedback({ type: 'ok', text: 'POS cash shift closed and reconciled.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleClock = async (action: 'CLOCK_IN' | 'CLOCK_OUT') => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const res = await onClockEvent({
        action,
        businessId: business.id,
        branchId: effectiveBranchId,
        shiftLabel,
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Clock action failed.' });
        return;
      }
      setFeedback({
        type: 'ok',
        text: action === 'CLOCK_IN' ? 'Clocked in to store shift.' : 'Clocked out cleanly.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const trimmedCode = empAccessCode.trim();
    if (trimmedCode.length < 8) {
      setFeedback({ type: 'err', text: 'Access code lazima iwe na herufi/namba angalau 8.' });
      return;
    }
    setSubmitting(true);
    try {
      const res = await onCreateEmployee({
        name: empName.trim(),
        email: empEmail.trim(),
        role: empRole,
        businessId: business.id,
        branchId: empBranchId,
        assignedBranchIds:
          empRole === 'BUSINESS_MANAGER' ? branches.map((b) => b.id) : [empBranchId],
        accessCode: trimmedCode,
        title: empTitle.trim() || `${empRole} · ${business.name}`,
        permissions: empPerms,
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Failed to create employee.' });
        return;
      }
      const createdName = empName.trim();
      setShowEmpModal(false);
      setEmpName('');
      setEmpEmail('');
      setEmpTitle('');
      setEmpAccessCode('');
      setFeedback({
        type: 'ok',
        text: `Staff account for "${createdName}" created cleanly. They can sign in immediately with the assigned access code.`,
      });
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEditedPerms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPermsUser || !editingPermsUser.permissions || submitting) return;
    setSubmitting(true);
    try {
      const res = await onUpdateEmployeePermissions(editingPermsUser.id, {
        permissions: editingPermsUser.permissions,
        active: editingPermsUser.active,
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Could not update permissions.' });
        return;
      }
      setEditingPermsUser(null);
      setFeedback({ type: 'ok', text: 'Employee permissions updated.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecordExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const res = await onRecordExpense({
        businessId: business.id,
        branchId: effectiveBranchId,
        category: expCategory,
        description: expDesc.trim(),
        amountTzs: Number(expAmount),
        paymentMethod: expMethod,
        reference: expRef.trim(),
        expenseDate: new Date().toISOString().slice(0, 10),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Could not record expense.' });
        return;
      }
      setShowExpModal(false);
      setExpDesc('');
      setExpAmount('');
      setExpRef('');
      setFeedback({ type: 'ok', text: 'Business expense recorded.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-royal-950">
            Staff, POS Shifts &amp; Expenses · {business.name}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            POS cash drawers are strictly separated from Money Services agency cash &amp; floats.
          </p>
        </div>

        <select
          aria-label="Select store"
          value={effectiveBranchId}
          onChange={(e) => onSelectBranch(e.target.value)}
          className="h-11 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-royal-950"
        >
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} ({b.code})
            </option>
          ))}
        </select>
      </div>

      {feedback && (
        feedback.type === 'ok' ? (
          <SuccessNoticeBanner
            title="SUCCESSFUL"
            subtitle={business.name}
            message={feedback.text}
            onDismiss={() => setFeedback(null)}
          />
        ) : (
          <div
            role="alert"
            className="px-4 py-3 rounded-xl border text-xs font-medium flex items-center justify-between bg-red-50 border-red-200 text-red-800"
          >
            <span>{feedback.text}</span>
            <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { id: 'SHIFTS' as const, label: 'POS Cash Shifts', icon: Wallet },
          { id: 'CLOCK' as const, label: 'Clock In / Out', icon: Clock },
          { id: 'EMPLOYEES' as const, label: `Staff & Permissions (${bizEmployees.length})`, icon: Users },
          { id: 'EXPENSES' as const, label: `Expenses (${bizExpenses.length})`, icon: Receipt },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                tab === t.id
                  ? 'bg-royal-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab 1: POS Cash Shifts */}
      {tab === 'SHIFTS' && (
        <div className="space-y-5">
          {branchTerminals.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-royal-950">
                Active Register / Terminal ({branchTerminals.length})
              </span>
              <select
                aria-label="Select POS terminal for cash shift"
                value={openShiftTerminalId}
                onChange={(e) => setOpenShiftTerminalId(e.target.value)}
                className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 font-semibold text-royal-950"
              >
                {branchTerminals.map((trm) => {
                  const isOpen = openBranchShifts.some((s) => s.terminalId === trm.id);
                  return (
                    <option key={trm.id} value={trm.id}>
                      {trm.name} ({trm.code}) · {isOpen ? 'Shift Open' : 'Closed'}
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          {activeShift ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">
                    OPEN POS SHIFT
                  </span>
                  <h2 className="mt-1 font-display text-lg font-bold text-royal-950">
                    {branchMap.get(activeShift.branchId)}
                    {activeShift.terminalName ? ` · ${activeShift.terminalName}` : ''} · Opened by{' '}
                    {activeShift.openedByName}
                  </h2>
                  <p className="text-xs text-slate-500">
                    Started {formatDateTime(activeShift.openedAt)}
                  </p>
                </div>

                {canManageShifts && (
                  <button
                    type="button"
                    onClick={() => {
                      setCountedCash(String(activeShift.expectedCashTzs));
                      setShowCloseModal(true);
                    }}
                    className="min-h-[44px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-bold cursor-pointer"
                  >
                    Close Shift &amp; Reconcile Drawer
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs tabular-nums">
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-slate-500">Opening Cash</div>
                  <div className="font-mono font-bold text-royal-950 mt-0.5">
                    {formatTzs(activeShift.openingCashTzs)}
                  </div>
                </div>
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-slate-500">Cash Sales</div>
                  <div className="font-mono font-bold text-emerald-700 mt-0.5">
                    +{formatTzs(activeShift.cashSalesTzs)}
                  </div>
                </div>
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-slate-500">Cash In</div>
                  <div className="font-mono font-bold text-emerald-700 mt-0.5">
                    +{formatTzs(activeShift.cashInTotalTzs)}
                  </div>
                </div>
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-slate-500">Cash Out / Refunds</div>
                  <div className="font-mono font-bold text-red-700 mt-0.5">
                    -{formatTzs(activeShift.cashOutTotalTzs + activeShift.cashRefundsTzs)}
                  </div>
                </div>
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-slate-500">Other Payments</div>
                  <div className="font-mono font-bold text-slate-700 mt-0.5">
                    {formatTzs(activeShift.otherPaymentsTotalTzs)}
                  </div>
                </div>
                <div className="bg-royal-950 text-white rounded-xl p-3">
                  <div className="text-blue-200">Expected Cash</div>
                  <div className="font-mono font-bold text-amber-300 mt-0.5">
                    {formatTzs(activeShift.expectedCashTzs)}
                  </div>
                </div>
              </div>

              {canManageShifts && (
                <form
                  onSubmit={handleDrawerMovement}
                  className="border-t border-slate-100 pt-4 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
                >
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Drawer Action
                    </label>
                    <select
                      value={moveType}
                      onChange={(e) => setMoveType(e.target.value as 'CASH_IN' | 'CASH_OUT')}
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs font-semibold bg-white"
                    >
                      <option value="CASH_IN">Cash In (Float Top-up)</option>
                      <option value="CASH_OUT">Cash Out (Safe Drop / Petty)</option>
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Amount (TZS)
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={moveAmount}
                      onChange={(e) => setMoveAmount(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs font-mono"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Mandatory Reason
                    </label>
                    <input
                      type="text"
                      required
                      minLength={4}
                      value={moveReason}
                      onChange={(e) => setMoveReason(e.target.value)}
                      placeholder="e.g., Safe drop or change coins added"
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="sm:col-span-2 min-h-[40px] rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? 'Posting...' : 'Post'}
                  </button>
                </form>
              )}
            </div>
          ) : (
            canManageShifts && (
              <form
                onSubmit={handleOpenShift}
                className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4"
              >
                <div>
                  <h2 className="font-display text-base font-bold text-royal-950">
                    No Open Shift at {branchMap.get(effectiveBranchId)}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Open a POS cash drawer shift with counted opening cash before accepting cash checkout.
                  </p>
                </div>
                <div className="flex items-end gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Opening Drawer Cash (TZS)
                    </label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={openCash}
                      onChange={(e) => setOpenCash(e.target.value)}
                      className="h-11 w-40 px-3 rounded-xl border border-slate-200 text-sm font-mono"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[44px] px-4 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? 'Opening...' : 'Open POS Shift'}
                  </button>
                </div>
              </form>
            )
          )}

          {/* Shift History */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 font-display font-bold text-sm text-royal-950">
              Shift History ({bizShifts.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                    <th className="py-3 px-4">Store &amp; Staff</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Opening</th>
                    <th className="py-3 px-4 text-right">Cash Sales</th>
                    <th className="py-3 px-4 text-right">Expected Cash</th>
                    <th className="py-3 px-4 text-right">Counted / Variance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {bizShifts.map((sh) => (
                    <tr key={sh.id}>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-royal-950">
                          {branchMap.get(sh.branchId)}
                          {sh.terminalName ? ` · ${sh.terminalName}` : ''}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {sh.openedByName} · {formatDateTime(sh.openedAt)}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`px-2 py-0.5 rounded-md font-bold text-[11px] ${
                            sh.status === 'OPEN'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {sh.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {formatTzs(sh.openingCashTzs)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {formatTzs(sh.cashSalesTzs)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">
                        {formatTzs(sh.expectedCashTzs)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {sh.status === 'CLOSED' ? (
                          <div>
                            <div>{formatTzs(sh.actualCountedCashTzs ?? 0)}</div>
                            <div
                              className={`text-[11px] font-bold ${
                                (sh.varianceTzs ?? 0) === 0
                                  ? 'text-emerald-700'
                                  : 'text-red-700'
                              }`}
                            >
                              Var: {formatTzs(sh.varianceTzs ?? 0)}
                            </div>
                          </div>
                        ) : (
                          'Active'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Clock In / Clock Out */}
      {tab === 'CLOCK' && (
        <div className="space-y-4">
          {!isReadOnly && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-base font-bold text-royal-950">
                  Your Store Timecard · {user.name}
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  {myOpenAttendance
                    ? `Clocked in since ${formatDateTime(myOpenAttendance.clockInAt)} (${myOpenAttendance.shiftLabel})`
                    : 'Currently clocked out. Select a shift label and clock in.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!myOpenAttendance ? (
                  <>
                    <input
                      type="text"
                      value={shiftLabel}
                      onChange={(e) => setShiftLabel(e.target.value)}
                      placeholder="Shift label"
                      className="h-11 px-3 rounded-xl border border-slate-200 text-xs"
                    />
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleClock('CLOCK_IN')}
                      className="min-h-[44px] px-4 rounded-xl bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <LogIn className="w-4 h-4" />
                      <span>Clock In</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleClock('CLOCK_OUT')}
                    className="min-h-[44px] px-4 rounded-xl bg-royal-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <LogOut className="w-4 h-4 text-amber-400" />
                    <span>Clock Out</span>
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                  <th className="py-3 px-4">Employee</th>
                  <th className="py-3 px-4">Store</th>
                  <th className="py-3 px-4">Shift</th>
                  <th className="py-3 px-4">Clock In</th>
                  <th className="py-3 px-4">Clock Out</th>
                  <th className="py-3 px-4 text-right">Hours</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {bizAttendance.map((att) => (
                  <tr key={att.id}>
                    <td className="py-3 px-4 font-semibold text-royal-950">
                      {att.userName}{' '}
                      <span className="text-[11px] font-normal text-slate-500">
                        ({att.userRole})
                      </span>
                    </td>
                    <td className="py-3 px-4">{branchMap.get(att.branchId) || att.branchId}</td>
                    <td className="py-3 px-4">{att.shiftLabel}</td>
                    <td className="py-3 px-4 text-slate-600">{formatDateTime(att.clockInAt)}</td>
                    <td className="py-3 px-4 text-slate-600">
                      {att.clockOutAt ? formatDateTime(att.clockOutAt) : 'Active'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">
                      {att.hoursWorked ? `${att.hoursWorked} hrs` : '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: Employees & Permission Matrix */}
      {tab === 'EMPLOYEES' && (
        <div className="space-y-4">
          {canManageEmployees && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setEmpBranchId(effectiveBranchId);
                  setShowEmpModal(true);
                }}
                className="min-h-[44px] px-4 rounded-xl bg-royal-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <UserPlus className="w-4 h-4 text-amber-400" />
                <span>Add Staff Account</span>
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {bizEmployees.map((emp) => (
              <div
                key={emp.id}
                className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-display font-bold text-sm text-royal-950">
                      {emp.name}
                    </div>
                    <div className="text-xs text-slate-600">{emp.email}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {emp.title} · {emp.branchName}
                    </div>
                  </div>
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-blue-100 text-royal-900">
                    {emp.role}
                  </span>
                </div>

                {emp.permissions && (
                  <div className="flex flex-wrap gap-1.5 text-[10px]">
                    {PERM_LABELS.filter((p) => emp.permissions?.[p.key]).map((p) => (
                      <span
                        key={p.key}
                        className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium"
                      >
                        {p.label}
                      </span>
                    ))}
                  </div>
                )}

                {canManageEmployees && (
                  <div className="pt-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        setEditingPermsUser({
                          ...emp,
                          permissions: {
                            ...getDefaultPermissionsForRole(emp.role),
                            ...(emp.permissions || {}),
                          },
                        })
                      }
                      className="min-h-[36px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-royal-900 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Edit Permissions</span>
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tab 4: Business Expenses */}
      {tab === 'EXPENSES' && (
        <div className="space-y-4">
          {!isReadOnly && (
            <div className="flex justify-between items-center">
              <div className="text-xs text-slate-600">
                Total Expenses in View:{' '}
                <strong className="font-mono text-royal-950">
                  {formatTzs(bizExpenses.reduce((acc, e) => acc + e.amountTzs, 0))}
                </strong>
              </div>
              <button
                type="button"
                onClick={() => setShowExpModal(true)}
                className="min-h-[44px] px-4 rounded-xl bg-royal-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4 text-amber-400" />
                <span>Record Expense</span>
              </button>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Store</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Description</th>
                  <th className="py-3 px-4">Method / Ref</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {bizExpenses.map((ex) => (
                  <tr key={ex.id}>
                    <td className="py-3 px-4 text-slate-500">{ex.expenseDate}</td>
                    <td className="py-3 px-4">{branchMap.get(ex.branchId) || ex.branchId}</td>
                    <td className="py-3 px-4 font-semibold text-royal-950">{ex.category}</td>
                    <td className="py-3 px-4 text-slate-700">{ex.description}</td>
                    <td className="py-3 px-4 font-mono text-[11px]">
                      {ex.paymentMethod} · {ex.reference}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-red-700 tabular-nums">
                      {formatTzs(ex.amountTzs)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Close Shift Modal + End-of-Day Z-Report */}
      {showCloseModal && activeShift && (() => {
        const numericCounted = Number(countedCash || 0);
        const shiftVariance = numericCounted - activeShift.expectedCashTzs;
        const zPhone = (user.phone || '').trim() || '0613601119';
        const zEmail = (user.email || '').trim();
        const zReportText = [
          `AVALON POS Z-REPORT · ${business.name}`,
          `Duka: ${branchMap.get(activeShift.branchId) || activeShift.branchId}${activeShift.terminalName ? ` (${activeShift.terminalName})` : ''}`,
          `Keshia: ${user.name}`,
          `Muda wa Kufunga: ${new Date().toLocaleString('en-GB')}`,
          `---`,
          `Opening Cash: ${formatTzs(activeShift.openingCashTzs)}`,
          `Cash Sales: +${formatTzs(activeShift.cashSalesTzs)}`,
          `Cash In: +${formatTzs(activeShift.cashInTotalTzs)}`,
          `Cash Out/Refunds: -${formatTzs(activeShift.cashOutTotalTzs + activeShift.cashRefundsTzs)}`,
          `Other Payments (Bank/Mobile): ${formatTzs(activeShift.otherPaymentsTotalTzs)}`,
          `---`,
          `Expected Cash: ${formatTzs(activeShift.expectedCashTzs)}`,
          `Counted Cash: ${formatTzs(numericCounted)}`,
          `Variance: ${shiftVariance === 0 ? 'BALANCED (TZS 0)' : `${shiftVariance > 0 ? '+' : ''}${formatTzs(shiftVariance)}`}`,
          ...(closeReason.trim() ? [`Maelezo: ${closeReason.trim()}`] : []),
        ].join('\n');

        return (
          <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
            <form
              onSubmit={handleCloseShift}
              className="bg-white rounded-2xl border border-slate-200 w-full max-w-xl max-h-[92vh] overflow-y-auto p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-lg font-bold text-royal-950">
                    Z-Report · Funga Shift &amp; Hesabu Fedha
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    {branchMap.get(activeShift.branchId)}
                    {activeShift.terminalName ? ` · ${activeShift.terminalName}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowCloseModal(false);
                    setShowShiftCounter(false);
                  }}
                  className="cursor-pointer"
                >
                  <X className="w-5 h-5 text-slate-400" />
                </button>
              </div>

              {/* Live Z-Report Summary */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs tabular-nums">
                <div>
                  <div className="text-[11px] text-slate-500">Opening Cash</div>
                  <div className="font-mono font-bold text-royal-950">
                    {formatTzs(activeShift.openingCashTzs)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Cash Sales</div>
                  <div className="font-mono font-bold text-emerald-700">
                    +{formatTzs(activeShift.cashSalesTzs)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Cash In</div>
                  <div className="font-mono font-bold text-emerald-700">
                    +{formatTzs(activeShift.cashInTotalTzs)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Cash Out / Refunds</div>
                  <div className="font-mono font-bold text-red-700">
                    -{formatTzs(activeShift.cashOutTotalTzs + activeShift.cashRefundsTzs)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Other (Bank/Mobile)</div>
                  <div className="font-mono font-bold text-slate-700">
                    {formatTzs(activeShift.otherPaymentsTotalTzs)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Expected Drawer</div>
                  <div className="font-mono font-bold text-royal-950">
                    {formatTzs(activeShift.expectedCashTzs)}
                  </div>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Actual Counted Drawer Cash (TZS)
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowShiftCounter((prev) => !prev)}
                    className="text-xs font-bold text-royal-900 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Calculator className="w-3.5 h-3.5" />
                    <span>{showShiftCounter ? 'Funga Kikokotoo' : 'Kokotoa Noti (Cash Counter)'}</span>
                  </button>
                </div>
                <input
                  type="number"
                  min={0}
                  required
                  value={countedCash}
                  onChange={(e) => setCountedCash(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono font-bold"
                />
                <div
                  className={`mt-1.5 text-xs font-mono font-bold ${
                    shiftVariance === 0
                      ? 'text-emerald-700'
                      : shiftVariance < 0
                      ? 'text-red-700'
                      : 'text-amber-800'
                  }`}
                >
                  {shiftVariance === 0
                    ? 'Tofauti (Variance): BALANCED (TZS 0)'
                    : shiftVariance < 0
                    ? `Upungufu (Shortage): ${formatTzs(shiftVariance)}`
                    : `Ziada (Excess): +${formatTzs(shiftVariance)}`}
                </div>
              </div>

              {showShiftCounter && (
                <CashDenominationCalculator
                  compact
                  expectedCashTzs={activeShift.expectedCashTzs}
                  onApplyTotal={(totalTzs, breakdown) => {
                    setCountedCash(String(totalTzs));
                    if (breakdown && !closeReason.trim()) {
                      setCloseReason(`Noti: ${breakdown}`);
                    }
                    setShowShiftCounter(false);
                  }}
                />
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Variance Explanation (mandatory if counted differs from expected)
                </label>
                <textarea
                  rows={2}
                  value={closeReason}
                  onChange={(e) => setCloseReason(e.target.value)}
                  placeholder="Explain any shortage or excess..."
                  className="w-full p-3 rounded-xl border border-slate-200 text-xs"
                />
              </div>

              {/* Z-Report Direct Dispatch via WhatsApp / SMS / Email */}
              {zReportNotice && (
                <div
                  className={`text-xs rounded-xl px-3 py-2 border font-medium ${
                    zReportNotice.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {zReportNotice.text}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      { ch: 'WHATSAPP' as const, label: 'WhatsApp Z-Report', Icon: MessageCircle, cls: 'bg-emerald-600 hover:bg-emerald-700 text-white' },
                      { ch: 'SMS' as const, label: 'SMS', Icon: Smartphone, cls: 'border border-slate-200 bg-white hover:bg-slate-50 text-royal-950' },
                      { ch: 'EMAIL' as const, label: 'Email', Icon: Mail, cls: 'border border-blue-200 bg-blue-50 hover:bg-blue-100 text-royal-950' },
                    ]
                  ).map((btn) => {
                    const Icon = btn.Icon;
                    return (
                      <button
                        key={btn.ch}
                        type="button"
                        disabled={sendingZReport !== null}
                        onClick={async () => {
                          if (!onSendDirectMessage) return;
                          setSendingZReport(btn.ch);
                          setZReportNotice(null);
                          const res = await onSendDirectMessage({
                            channel: btn.ch,
                            recipient: btn.ch === 'EMAIL' ? zEmail : zPhone,
                            subject: `AVALON POS Z-Report · ${business.name}`,
                            body: zReportText,
                            relatedEntityType: 'POS_SHIFT',
                            relatedEntityId: activeShift.id,
                            messageKind: 'REPORT',
                          });
                          setSendingZReport(null);
                          setZReportNotice({
                            type: res.ok ? 'ok' : 'err',
                            text: res.notice,
                          });
                        }}
                        className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ${btn.cls}`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{sendingZReport === btn.ch ? 'Inatuma...' : btn.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => {
                      setShowCloseModal(false);
                      setShowShiftCounter(false);
                    }}
                    className="min-h-[42px] px-4 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[42px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? 'Closing...' : 'Confirm Close Shift'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Create Employee Modal */}
      {showEmpModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateEmployee}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-lg p-6 space-y-3.5 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950">
                Create Employee Account · {business.name}
              </h2>
              <button type="button" onClick={() => setShowEmpModal(false)} className="cursor-pointer">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                placeholder="Full Name *"
                value={empName}
                onChange={(e) => setEmpName(e.target.value)}
                className="h-11 px-3 rounded-xl border border-slate-200 text-xs"
              />
              <input
                type="email"
                required
                placeholder="Staff Email *"
                value={empEmail}
                onChange={(e) => setEmpEmail(e.target.value)}
                className="h-11 px-3 rounded-xl border border-slate-200 text-xs"
              />
              <select
                value={empRole}
                onChange={(e) => {
                  const r = e.target.value as UserRole;
                  setEmpRole(r);
                  setEmpPerms(getDefaultPermissionsForRole(r));
                }}
                className="h-11 px-3 rounded-xl border border-slate-200 text-xs bg-white font-semibold"
              >
                <option value="CASHIER">POS Cashier</option>
                <option value="MANAGER">Store Manager</option>
                {user.role === 'OWNER' && (
                  <option value="BUSINESS_MANAGER">Business Manager</option>
                )}
                <option value="AUDITOR">Business Auditor (Read-only)</option>
              </select>
              <select
                value={empBranchId}
                onChange={(e) => setEmpBranchId(e.target.value)}
                className="h-11 px-3 rounded-xl border border-slate-200 text-xs bg-white"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              <div className="relative">
                <LockKeyhole className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  minLength={8}
                  placeholder="Access Code (min 8 chars) *"
                  value={empAccessCode}
                  onChange={(e) => setEmpAccessCode(e.target.value)}
                  className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-200 text-xs font-mono"
                />
              </div>
              <input
                type="text"
                placeholder="Job Title"
                value={empTitle}
                onChange={(e) => setEmpTitle(e.target.value)}
                className="h-11 px-3 rounded-xl border border-slate-200 text-xs"
              />
            </div>

            <div className="border-t border-slate-100 pt-3">
              <div className="text-xs font-bold text-royal-950 mb-2">Role Permissions</div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {PERM_LABELS.map((p) => (
                  <label key={p.key} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={empPerms[p.key]}
                      onChange={(e) =>
                        setEmpPerms((prev) => ({ ...prev, [p.key]: e.target.checked }))
                      }
                      className="w-4 h-4 accent-royal-900"
                    />
                    <span>{p.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowEmpModal(false)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Creating...' : 'Create Account'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Employee Permissions Modal */}
      {editingPermsUser && editingPermsUser.permissions && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditedPerms}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950">
                Permissions · {editingPermsUser.name}
              </h2>
              <button
                type="button"
                onClick={() => setEditingPermsUser(null)}
                className="cursor-pointer"
              >
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              {PERM_LABELS.map((p) => (
                <label key={p.key} className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(editingPermsUser.permissions?.[p.key])}
                    onChange={(e) =>
                      setEditingPermsUser((prev) =>
                        prev && prev.permissions
                          ? {
                              ...prev,
                              permissions: {
                                ...prev.permissions,
                                [p.key]: e.target.checked,
                              },
                            }
                          : prev
                      )
                    }
                    className="w-4 h-4 accent-royal-900"
                  />
                  <span>{p.label}</span>
                </label>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingPermsUser(null)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Saving...' : 'Save Permissions'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Record Expense Modal */}
      {showExpModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleRecordExpense}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-6 space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950 inline-flex items-center gap-2">
                <DollarSign className="w-5 h-5 text-amber-600" />
                Record Business Expense
              </h2>
              <button type="button" onClick={() => setShowExpModal(false)} className="cursor-pointer">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <select
              value={expCategory}
              onChange={(e) => setExpCategory(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs bg-white"
            >
              <option value="Utilities & Power">Utilities &amp; Power</option>
              <option value="Store Supplies">Store Supplies</option>
              <option value="Rent & Cleaning">Rent &amp; Cleaning</option>
              <option value="Transport & Delivery">Transport &amp; Delivery</option>
              <option value="Staff Welfare">Staff Welfare</option>
              <option value="Other Operating">Other Operating</option>
            </select>
            <input
              type="text"
              required
              placeholder="Expense Description *"
              value={expDesc}
              onChange={(e) => setExpDesc(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
            />
            <input
              type="number"
              min={1}
              required
              placeholder="Amount (TZS) *"
              value={expAmount}
              onChange={(e) => setExpAmount(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <select
                value={expMethod}
                onChange={(e) =>
                  setExpMethod(e.target.value as 'CASH' | 'BANK' | 'MOBILE_MONEY')
                }
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs bg-white"
              >
                <option value="CASH">Business Cash</option>
                <option value="MOBILE_MONEY">Mobile Money</option>
                <option value="BANK">Bank Account</option>
              </select>
              <input
                type="text"
                placeholder="Receipt / Voucher Ref"
                value={expRef}
                onChange={(e) => setExpRef(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs font-mono"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowExpModal(false)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Saving...' : 'Save Expense'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
