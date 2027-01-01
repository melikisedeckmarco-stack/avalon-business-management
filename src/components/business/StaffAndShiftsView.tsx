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
import type { BusinessPermissionSet, OfficialIdType, UserAccount, UserRole } from '../../types.ts';
import {
  formatDateTime,
  formatTzs,
} from '../../utils/formatters.ts';
import type {
  DirectMessagePayload,
  DirectMessageResult,
} from '../../utils/messagingClient.ts';
import { CashDenominationCalculator } from '../CashDenominationCalculator.tsx';
import { useLanguage } from '../../i18n.tsx';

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
    phone?: string;
    idType?: OfficialIdType;
    idNumber?: string;
    address?: string;
    guarantorName?: string;
    guarantorPhone?: string;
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
  const { t, lang } = useLanguage();
  const permLabels = useMemo<Array<{ key: keyof BusinessPermissionSet; label: string }>>(
    () => [
      { key: 'canProcessPosSales', label: t('Kufanya Mauzo ya POS', 'Process POS Sales') },
      { key: 'canApplyDiscounts', label: t('Kutoa Punguzo', 'Apply Discounts') },
      { key: 'canProcessRefunds', label: t('Kurejesha Fedha', 'Issue Refunds') },
      { key: 'canManageProducts', label: t('Kusimamia Bidhaa', 'Manage Products') },
      { key: 'canAdjustStock', label: t('Rekebisha & Hesabu Stoki', 'Adjust Stock & Counts') },
      { key: 'canApproveTransfers', label: t('Uhamisho wa Stoki', 'Stock Transfers') },
      { key: 'canManagePurchases', label: t('Manunuzi & Wasambazaji', 'Purchasing & Suppliers') },
      { key: 'canManageCustomers', label: t('Kusimamia Wateja', 'Manage Customers') },
      { key: 'canManageShifts', label: t('Kusimamia Zamu za POS', 'Manage POS Cash Shifts') },
      { key: 'canViewCostAndProfit', label: t('Kuona Gharama & Faida', 'View Cost & Profit') },
      { key: 'canManageEmployees', label: t('Wafanyakazi & Ruhusa', 'Manage Staff & Perms') },
      { key: 'canExportReports', label: t('Kutoa Ripoti', 'Export Business Reports') },
    ],
    [t]
  );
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
  const [empPhone, setEmpPhone] = useState('');
  const [empIdType, setEmpIdType] = useState<OfficialIdType>('NIDA');
  const [empIdNumber, setEmpIdNumber] = useState('');
  const [empAddress, setEmpAddress] = useState('');
  const [empGuarantorName, setEmpGuarantorName] = useState('');
  const [empGuarantorPhone, setEmpGuarantorPhone] = useState('');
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
        (trm) =>
          trm.businessId === business.id &&
          trm.branchId === effectiveBranchId &&
          trm.status === 'ACTIVE'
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
      prev && branchTerminals.some((trm) => trm.id === prev)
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
        setFeedback({ type: 'err', text: res.error || t('Imeshindwa kufungua zamu.', 'Could not open shift.') });
        return;
      }
      setFeedback({ type: 'ok', text: t('Zamu ya droo ya fedha za POS imefunguliwa.', 'POS cash drawer shift opened.') });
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
        setFeedback({ type: 'err', text: res.error || t('Mwenendo umeshindikana.', 'Movement failed.') });
        return;
      }
      setMoveAmount('');
      setMoveReason('');
      setFeedback({ type: 'ok', text: t(`Droo ya POS ${moveType === 'CASH_IN' ? 'Fedha Zimeingia' : 'Fedha Zimetoka'} imerekodiwa.`, `POS Drawer ${moveType} recorded.`) });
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
        setFeedback({ type: 'err', text: res.error || t('Imeshindwa kufunga zamu.', 'Close shift failed.') });
        return;
      }
      setShowCloseModal(false);
      setCountedCash('');
      setCloseReason('');
      setFeedback({ type: 'ok', text: t('Zamu ya fedha za POS imefungwa na kusawazishwa.', 'POS cash shift closed and reconciled.') });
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
        setFeedback({ type: 'err', text: res.error || t('Kitendo cha muda kimeshindikana.', 'Clock action failed.') });
        return;
      }
      setFeedback({
        type: 'ok',
        text: action === 'CLOCK_IN' ? t('Umeingia zamuni.', 'Clocked in to store shift.') : t('Umetoka zamuni kikamilifu.', 'Clocked out cleanly.'),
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
      setFeedback({ type: 'err', text: t('Msimbo wa kuingia lazima uwe na herufi/namba angalau 8.', 'Access code must be at least 8 characters long.') });
      return;
    }
    setSubmitting(true);
    try {
      const res = await onCreateEmployee({
        name: empName.trim(),
        email: empEmail.trim(),
        phone: empPhone.trim() || undefined,
        idType: empIdType,
        idNumber: empIdNumber.trim() || undefined,
        address: empAddress.trim() || undefined,
        guarantorName: empGuarantorName.trim() || undefined,
        guarantorPhone: empGuarantorPhone.trim() || undefined,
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
        setFeedback({ type: 'err', text: res.error || t('Imeshindwa kuunda akaunti ya mfanyakazi.', 'Failed to create employee.') });
        return;
      }
      const createdName = empName.trim();
      setShowEmpModal(false);
      setEmpName('');
      setEmpEmail('');
      setEmpPhone('');
      setEmpIdType('NIDA');
      setEmpIdNumber('');
      setEmpAddress('');
      setEmpGuarantorName('');
      setEmpGuarantorPhone('');
      setEmpTitle('');
      setEmpAccessCode('');
      setFeedback({
        type: 'ok',
        text: t(
          `Akaunti ya mfanyakazi "${createdName}" imeundwa. Anaweza kuingia mara moja kwa msimbo uliompa.`,
          `Staff account for "${createdName}" created cleanly. They can sign in immediately with the assigned access code.`
        ),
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
        setFeedback({ type: 'err', text: res.error || t('Imeshindwa kusasisha ruhusa.', 'Could not update permissions.') });
        return;
      }
      setEditingPermsUser(null);
      setFeedback({ type: 'ok', text: t('Ruhusa za mfanyakazi zimesasishwa.', 'Employee permissions updated.') });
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
        setFeedback({ type: 'err', text: res.error || t('Imeshindwa kurekodi gharama.', 'Could not record expense.') });
        return;
      }
      setShowExpModal(false);
      setExpDesc('');
      setExpAmount('');
      setExpRef('');
      setFeedback({ type: 'ok', text: t('Gharama ya biashara imerekodiwa.', 'Business expense recorded.') });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-royal-950">
            {t('Wafanyakazi, Zamu za POS & Gharama', 'Staff, POS Shifts & Expenses')} · {business.name}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            {t('Droo za fedha za POS zimetenganishwa kabisa na fedha na floati za huduma za wakala.', 'POS cash drawers are strictly separated from Money Services agency cash & floats.')}
          </p>
        </div>

        <select
          aria-label={t('Chagua duka', 'Select store')}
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
            title={t('IMEFANIKIWA', 'SUCCESSFUL')}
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
          { id: 'SHIFTS' as const, label: t('Zamu za Fedha POS', 'POS Cash Shifts'), icon: Wallet },
          { id: 'CLOCK' as const, label: t('Ingia / Toka', 'Clock In / Out'), icon: Clock },
          { id: 'EMPLOYEES' as const, label: t(`Wafanyakazi & Ruhusa (${bizEmployees.length})`, `Staff & Permissions (${bizEmployees.length})`), icon: Users },
          { id: 'EXPENSES' as const, label: t(`Gharama (${bizExpenses.length})`, `Expenses (${bizExpenses.length})`), icon: Receipt },
        ].map((tabItem) => {
          const Icon = tabItem.icon;
          return (
            <button
              key={tabItem.id}
              type="button"
              onClick={() => setTab(tabItem.id)}
              className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                tab === tabItem.id
                  ? 'bg-royal-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tabItem.label}</span>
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
                {t(`Mashine / Kituo Hai (${branchTerminals.length})`, `Active Register / Terminal (${branchTerminals.length})`)}
              </span>
              <select
                aria-label={t('Chagua kituo cha POS kwa zamu', 'Select POS terminal for cash shift')}
                value={openShiftTerminalId}
                onChange={(e) => setOpenShiftTerminalId(e.target.value)}
                className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 font-semibold text-royal-950"
              >
                {branchTerminals.map((trm) => {
                  const isOpen = openBranchShifts.some((s) => s.terminalId === trm.id);
                  return (
                    <option key={trm.id} value={trm.id}>
                      {trm.name} ({trm.code}) · {isOpen ? t('Zamu Wazi', 'Shift Open') : t('Imefungwa', 'Closed')}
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
                    {t('ZAMU YA POS IKO WAZI', 'OPEN POS SHIFT')}
                  </span>
                  <h2 className="mt-1 font-display text-lg font-bold text-royal-950">
                    {branchMap.get(activeShift.branchId)}
                    {activeShift.terminalName ? ` · ${activeShift.terminalName}` : ''} · {t('Imefunguliwa na', 'Opened by')}{' '}
                    {activeShift.openedByName}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {t('Ilianza', 'Started')} {formatDateTime(activeShift.openedAt)}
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
                    {t('Funga Zamu & Sawazisha Droo', 'Close Shift & Reconcile Drawer')}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs tabular-nums">
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-slate-500">{t('Fedha za Kufungulia', 'Opening Cash')}</div>
                  <div className="font-mono font-bold text-royal-950 mt-0.5">
                    {formatTzs(activeShift.openingCashTzs)}
                  </div>
                </div>
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-slate-500">{t('Mauzo Taslimu', 'Cash Sales')}</div>
                  <div className="font-mono font-bold text-emerald-700 mt-0.5">
                    +{formatTzs(activeShift.cashSalesTzs)}
                  </div>
                </div>
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-slate-500">{t('Fedha Zilizoingia', 'Cash In')}</div>
                  <div className="font-mono font-bold text-emerald-700 mt-0.5">
                    +{formatTzs(activeShift.cashInTotalTzs)}
                  </div>
                </div>
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-slate-500">{t('Fedha Zilizotoka / Marejesho', 'Cash Out / Refunds')}</div>
                  <div className="font-mono font-bold text-red-700 mt-0.5">
                    -{formatTzs(activeShift.cashOutTotalTzs + activeShift.cashRefundsTzs)}
                  </div>
                </div>
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-slate-500">{t('Malipo Mengine', 'Other Payments')}</div>
                  <div className="font-mono font-bold text-slate-700 mt-0.5">
                    {formatTzs(activeShift.otherPaymentsTotalTzs)}
                  </div>
                </div>
                <div className="bg-royal-950 text-white rounded-xl p-3">
                  <div className="text-blue-200">{t('Fedha Tarajiwa', 'Expected Cash')}</div>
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
                      {t('Kitendo cha Droo', 'Drawer Action')}
                    </label>
                    <select
                      value={moveType}
                      onChange={(e) => setMoveType(e.target.value as 'CASH_IN' | 'CASH_OUT')}
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs font-semibold bg-white"
                    >
                      <option value="CASH_IN">{t('Weka Fedha (Ongeza Chenji)', 'Cash In (Float Top-up)')}</option>
                      <option value="CASH_OUT">{t('Toa Fedha (Weka Kwenye Safe)', 'Cash Out (Safe Drop / Petty)')}</option>
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {t('Kiasi (TZS)', 'Amount (TZS)')}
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
                      {t('Sababu ya Lazima', 'Mandatory Reason')}
                    </label>
                    <input
                      type="text"
                      required
                      minLength={4}
                      value={moveReason}
                      onChange={(e) => setMoveReason(e.target.value)}
                      placeholder={t('mf., Fedha zimepelekwa safe au chenji imeongezwa', 'e.g., Safe drop or change coins added')}
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="sm:col-span-2 min-h-[40px] rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? t('Inatuma...', 'Posting...') : t('Weka', 'Post')}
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
                    {t('Hakuna Zamu Wazi', 'No Open Shift at')} {branchMap.get(effectiveBranchId)}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {t('Fungua zamu ya droo ya POS kwa fedha zilizohesabiwa kabla ya kupokea malipo taslimu.', 'Open a POS cash drawer shift with counted opening cash before accepting cash checkout.')}
                  </p>
                </div>
                <div className="flex items-end gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {t('Fedha za Kufungulia Droo (TZS)', 'Opening Drawer Cash (TZS)')}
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
                    {submitting ? t('Inafungua...', 'Opening...') : t('Fungua Zamu ya POS', 'Open POS Shift')}
                  </button>
                </div>
              </form>
            )
          )}

          {/* Shift History */}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 font-display font-bold text-sm text-royal-950">
              {t(`Historia ya Zamu (${bizShifts.length})`, `Shift History (${bizShifts.length})`)}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                    <th className="py-3 px-4">{t('Duka & Mfanyakazi', 'Store & Staff')}</th>
                    <th className="py-3 px-4">{t('Hali', 'Status')}</th>
                    <th className="py-3 px-4 text-right">{t('Kufungulia', 'Opening')}</th>
                    <th className="py-3 px-4 text-right">{t('Mauzo Taslimu', 'Cash Sales')}</th>
                    <th className="py-3 px-4 text-right">{t('Fedha Tarajiwa', 'Expected Cash')}</th>
                    <th className="py-3 px-4 text-right">{t('Iliyohesabiwa / Tofauti', 'Counted / Variance')}</th>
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
                          {sh.status === 'OPEN' ? t('WAZI', 'OPEN') : t('IMEFUNGWA', 'CLOSED')}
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
                              {t('Tofauti:', 'Var:')} {formatTzs(sh.varianceTzs ?? 0)}
                            </div>
                          </div>
                        ) : (
                          t('Hai', 'Active')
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
                  {t('Kadi Yako ya Muda', 'Your Store Timecard')} · {user.name}
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  {myOpenAttendance
                    ? t(
                        `Umeingia zamuni tangu ${formatDateTime(myOpenAttendance.clockInAt)} (${myOpenAttendance.shiftLabel})`,
                        `Clocked in since ${formatDateTime(myOpenAttendance.clockInAt)} (${myOpenAttendance.shiftLabel})`
                      )
                    : t('Haujaingia zamuni kwa sasa. Chagua jina la zamu na uingie.', 'Currently clocked out. Select a shift label and clock in.')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!myOpenAttendance ? (
                  <>
                    <input
                      type="text"
                      value={shiftLabel}
                      onChange={(e) => setShiftLabel(e.target.value)}
                      placeholder={t('Jina la zamu', 'Shift label')}
                      className="h-11 px-3 rounded-xl border border-slate-200 text-xs"
                    />
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleClock('CLOCK_IN')}
                      className="min-h-[44px] px-4 rounded-xl bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <LogIn className="w-4 h-4" />
                      <span>{t('Ingia Zamuni', 'Clock In')}</span>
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
                    <span>{t('Toka Zamuni', 'Clock Out')}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                  <th className="py-3 px-4">{t('Mfanyakazi', 'Employee')}</th>
                  <th className="py-3 px-4">{t('Duka', 'Store')}</th>
                  <th className="py-3 px-4">{t('Zamu', 'Shift')}</th>
                  <th className="py-3 px-4">{t('Aliingia', 'Clock In')}</th>
                  <th className="py-3 px-4">{t('Alitoka', 'Clock Out')}</th>
                  <th className="py-3 px-4 text-right">{t('Masaa', 'Hours')}</th>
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
                      {att.clockOutAt ? formatDateTime(att.clockOutAt) : t('Hai', 'Active')}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">
                      {att.hoursWorked ? `${att.hoursWorked} ${t('saa', 'hrs')}` : '-'}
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
                <span>{t('Ongeza Akaunti ya Mfanyakazi', 'Add Staff Account')}</span>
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
                    <div className="text-xs text-slate-600">
                      {emp.email}
                      {emp.phone ? ` · ${emp.phone}` : ''}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {emp.title} · {emp.branchName}
                    </div>
                    <div className="flex flex-wrap gap-1.5 mt-1.5 text-[10px]">
                      {emp.idNumber ? (
                        <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono font-semibold">
                          {emp.idType || 'NIDA'}: {emp.idNumber}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                          {t('Hajaweka ID', 'No ID')}
                        </span>
                      )}
                      {emp.guarantorName && (
                        <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 font-medium">
                          {t('Mdhamini:', 'Guarantor:')} {emp.guarantorName}
                          {emp.guarantorPhone ? ` (${emp.guarantorPhone})` : ''}
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-blue-100 text-royal-900">
                    {emp.role}
                  </span>
                </div>

                {emp.permissions && (
                  <div className="flex flex-wrap gap-1.5 text-[10px]">
                    {permLabels.filter((p) => emp.permissions?.[p.key]).map((p) => (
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
                      <span>{t('Hariri Ruhusa', 'Edit Permissions')}</span>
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
                {t('Jumla ya Gharama Hapa:', 'Total Expenses in View:')}{' '}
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
                <span>{t('Rekodi Gharama', 'Record Expense')}</span>
              </button>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                  <th className="py-3 px-4">{t('Tarehe', 'Date')}</th>
                  <th className="py-3 px-4">{t('Duka', 'Store')}</th>
                  <th className="py-3 px-4">{t('Aina', 'Category')}</th>
                  <th className="py-3 px-4">{t('Maelezo', 'Description')}</th>
                  <th className="py-3 px-4">{t('Njia / Kumb', 'Method / Ref')}</th>
                  <th className="py-3 px-4 text-right">{t('Kiasi', 'Amount')}</th>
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
          `${t('Duka', 'Store')}: ${branchMap.get(activeShift.branchId) || activeShift.branchId}${activeShift.terminalName ? ` (${activeShift.terminalName})` : ''}`,
          `${t('Keshia', 'Cashier')}: ${user.name}`,
          `${t('Muda wa Kufunga', 'Closed At')}: ${new Date().toLocaleString('en-GB', {
            timeZone: 'Africa/Dar_es_Salaam',
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          })}`,
          `---`,
          `${t('Fedha za Kufungulia', 'Opening Cash')}: ${formatTzs(activeShift.openingCashTzs)}`,
          `${t('Mauzo Taslimu', 'Cash Sales')}: +${formatTzs(activeShift.cashSalesTzs)}`,
          `${t('Fedha Zilizoingia', 'Cash In')}: +${formatTzs(activeShift.cashInTotalTzs)}`,
          `${t('Fedha Zilizotoka/Marejesho', 'Cash Out/Refunds')}: -${formatTzs(activeShift.cashOutTotalTzs + activeShift.cashRefundsTzs)}`,
          `${t('Malipo Mengine (Benki/Simu)', 'Other Payments (Bank/Mobile)')}: ${formatTzs(activeShift.otherPaymentsTotalTzs)}`,
          `---`,
          `${t('Fedha Tarajiwa', 'Expected Cash')}: ${formatTzs(activeShift.expectedCashTzs)}`,
          `${t('Fedha Zilizohesabiwa', 'Counted Cash')}: ${formatTzs(numericCounted)}`,
          `${t('Tofauti', 'Variance')}: ${shiftVariance === 0 ? t('SAWA (TZS 0)', 'BALANCED (TZS 0)') : `${shiftVariance > 0 ? '+' : ''}${formatTzs(shiftVariance)}`}`,
          ...(closeReason.trim() ? [`${t('Maelezo', 'Notes')}: ${closeReason.trim()}`] : []),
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
                    {t('Z-Report · Funga Zamu & Hesabu Fedha', 'Z-Report · Close Shift & Count Cash')}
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
                  <div className="text-[11px] text-slate-500">{t('Fedha za Kufungulia', 'Opening Cash')}</div>
                  <div className="font-mono font-bold text-royal-950">
                    {formatTzs(activeShift.openingCashTzs)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">{t('Mauzo Taslimu', 'Cash Sales')}</div>
                  <div className="font-mono font-bold text-emerald-700">
                    +{formatTzs(activeShift.cashSalesTzs)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">{t('Fedha Zilizoingia', 'Cash In')}</div>
                  <div className="font-mono font-bold text-emerald-700">
                    +{formatTzs(activeShift.cashInTotalTzs)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">{t('Zilizotoka / Marejesho', 'Cash Out / Refunds')}</div>
                  <div className="font-mono font-bold text-red-700">
                    -{formatTzs(activeShift.cashOutTotalTzs + activeShift.cashRefundsTzs)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">{t('Mengine (Benki/Simu)', 'Other (Bank/Mobile)')}</div>
                  <div className="font-mono font-bold text-slate-700">
                    {formatTzs(activeShift.otherPaymentsTotalTzs)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">{t('Droo Tarajiwa', 'Expected Drawer')}</div>
                  <div className="font-mono font-bold text-royal-950">
                    {formatTzs(activeShift.expectedCashTzs)}
                  </div>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    {t('Fedha Halisi Zilizohesabiwa (TZS)', 'Actual Counted Drawer Cash (TZS)')}
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowShiftCounter((prev) => !prev)}
                    className="text-xs font-bold text-royal-900 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Calculator className="w-3.5 h-3.5" />
                    <span>{showShiftCounter ? t('Funga Kikokotoo', 'Hide Counter') : t('Kokotoa Noti (Cash Counter)', 'Count Notes (Cash Counter)')}</span>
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
                    ? t('Tofauti: SAWA (TZS 0)', 'Variance: BALANCED (TZS 0)')
                    : shiftVariance < 0
                    ? t(`Upungufu: ${formatTzs(shiftVariance)}`, `Shortage: ${formatTzs(shiftVariance)}`)
                    : t(`Ziada: +${formatTzs(shiftVariance)}`, `Excess: +${formatTzs(shiftVariance)}`)}
                </div>
              </div>

              {showShiftCounter && (
                <CashDenominationCalculator
                  compact
                  expectedCashTzs={activeShift.expectedCashTzs}
                  onApplyTotal={(totalTzs, breakdown) => {
                    setCountedCash(String(totalTzs));
                    if (breakdown && !closeReason.trim()) {
                      setCloseReason(`${t('Noti', 'Notes')}: ${breakdown}`);
                    }
                    setShowShiftCounter(false);
                  }}
                />
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Maelezo ya Tofauti (lazima kama hesabu imetofautiana)', 'Variance Explanation (mandatory if counted differs from expected)')}
                </label>
                <textarea
                  rows={2}
                  value={closeReason}
                  onChange={(e) => setCloseReason(e.target.value)}
                  placeholder={t('Eleza upungufu au ziada yoyote...', 'Explain any shortage or excess...')}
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
                      { ch: 'WHATSAPP' as const, label: t('WhatsApp Z-Report', 'WhatsApp Z-Report'), Icon: MessageCircle, cls: 'bg-emerald-600 hover:bg-emerald-700 text-white' },
                      { ch: 'SMS' as const, label: 'SMS', Icon: Smartphone, cls: 'border border-slate-200 bg-white hover:bg-slate-50 text-royal-950' },
                      { ch: 'EMAIL' as const, label: t('Barua pepe', 'Email'), Icon: Mail, cls: 'border border-blue-200 bg-blue-50 hover:bg-blue-100 text-royal-950' },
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
                        <span>{sendingZReport === btn.ch ? t('Inatuma...', 'Sending...') : btn.label}</span>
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
                    {t('Ghairi', 'Cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[42px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? t('Inafunga...', 'Closing...') : t('Thibitisha Kufunga Zamu', 'Confirm Close Shift')}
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
                {t('Unda Akaunti ya Mfanyakazi', 'Create Employee Account')} · {business.name}
              </h2>
              <button type="button" onClick={() => setShowEmpModal(false)} className="cursor-pointer">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                placeholder={t('Jina Kamili *', 'Full Name *')}
                value={empName}
                onChange={(e) => setEmpName(e.target.value)}
                className="h-11 px-3 rounded-xl border border-slate-200 text-xs"
              />
              <input
                type="email"
                required
                placeholder={t('Barua pepe ya Mfanyakazi *', 'Staff Email *')}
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
                <option value="CASHIER">{t('Keshia wa POS', 'POS Cashier')}</option>
                <option value="MANAGER">{t('Meneja wa Duka', 'Store Manager')}</option>
                {user.role === 'OWNER' && (
                  <option value="BUSINESS_MANAGER">{t('Meneja wa Biashara', 'Business Manager')}</option>
                )}
                <option value="AUDITOR">{t('Mkaguzi (Kusoma Pekee)', 'Business Auditor (Read-only)')}</option>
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
                  placeholder={t('Msimbo wa Kuingia (angalau 8) *', 'Access Code (min 8 chars) *')}
                  value={empAccessCode}
                  onChange={(e) => setEmpAccessCode(e.target.value)}
                  className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-200 text-xs font-mono"
                />
              </div>
              <input
                type="text"
                placeholder={t('Cheo cha Kazi', 'Job Title')}
                value={empTitle}
                onChange={(e) => setEmpTitle(e.target.value)}
                className="h-11 px-3 rounded-xl border border-slate-200 text-xs"
              />
              <input
                type="tel"
                placeholder={t('Simu ya Mfanyakazi (+255...)', 'Staff Phone (+255...)')}
                value={empPhone}
                onChange={(e) => setEmpPhone(e.target.value)}
                className="h-11 px-3 rounded-xl border border-slate-200 text-xs font-mono"
              />
              <select
                value={empIdType}
                onChange={(e) => setEmpIdType(e.target.value as OfficialIdType)}
                className="h-11 px-3 rounded-xl border border-slate-200 text-xs bg-white font-semibold"
              >
                <option value="NIDA">NIDA (Kitambulisho cha Taifa)</option>
                <option value="VOTER_ID">{t('Kitambulisho cha Mpiga Kura', 'Voter ID')}</option>
                <option value="DRIVING_LICENSE">{t('Leseni ya Udereva', 'Driving License')}</option>
                <option value="PASSPORT">{t('Pasipoti', 'Passport')}</option>
                <option value="ZANZIBAR_ID">{t('Kitambulisho cha Mzanzibari', 'Zanzibar ID')}</option>
              </select>
              <input
                type="text"
                placeholder={t('Namba ya Kitambulisho (NIDA/Kura/Leseni)', 'ID Number')}
                value={empIdNumber}
                onChange={(e) => setEmpIdNumber(e.target.value)}
                className="h-11 px-3 rounded-xl border border-slate-200 text-xs font-mono"
              />
              <input
                type="text"
                placeholder={t('Makazi / Anwani Halisi', 'Physical Address')}
                value={empAddress}
                onChange={(e) => setEmpAddress(e.target.value)}
                className="h-11 px-3 rounded-xl border border-slate-200 text-xs"
              />
              <input
                type="text"
                placeholder={t('Jina la Mdhamini', 'Guarantor Name')}
                value={empGuarantorName}
                onChange={(e) => setEmpGuarantorName(e.target.value)}
                className="h-11 px-3 rounded-xl border border-slate-200 text-xs"
              />
              <input
                type="tel"
                placeholder={t('Simu ya Mdhamini', 'Guarantor Phone')}
                value={empGuarantorPhone}
                onChange={(e) => setEmpGuarantorPhone(e.target.value)}
                className="h-11 px-3 rounded-xl border border-slate-200 text-xs font-mono sm:col-span-2"
              />
            </div>

            <div className="border-t border-slate-100 pt-3">
              <div className="text-xs font-bold text-royal-950 mb-2">{t('Ruhusa za Kazi', 'Role Permissions')}</div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {permLabels.map((p) => (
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
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {submitting ? t('Inaunda...', 'Creating...') : t('Unda Akaunti', 'Create Account')}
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
                {t('Ruhusa', 'Permissions')} · {editingPermsUser.name}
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
              {permLabels.map((p) => (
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
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {submitting ? t('Inahifadhi...', 'Saving...') : t('Hifadhi Ruhusa', 'Save Permissions')}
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
                {t('Rekodi Gharama ya Biashara', 'Record Business Expense')}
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
              <option value="Utilities & Power">{t('Umeme, Maji & Intaneti', 'Utilities & Power')}</option>
              <option value="Store Supplies">{t('Vifaa vya Duka', 'Store Supplies')}</option>
              <option value="Rent & Cleaning">{t('Kodi & Usafi', 'Rent & Cleaning')}</option>
              <option value="Transport & Delivery">{t('Usafiri & Uwasilishaji', 'Transport & Delivery')}</option>
              <option value="Staff Welfare">{t('Maslahi ya Wafanyakazi', 'Staff Welfare')}</option>
              <option value="Other Operating">{t('Gharama Nyingine za Uendeshaji', 'Other Operating')}</option>
            </select>
            <input
              type="text"
              required
              placeholder={t('Maelezo ya Gharama *', 'Expense Description *')}
              value={expDesc}
              onChange={(e) => setExpDesc(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
            />
            <input
              type="number"
              min={1}
              required
              placeholder={t('Kiasi (TZS) *', 'Amount (TZS) *')}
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
                <option value="CASH">{t('Taslimu ya Biashara', 'Business Cash')}</option>
                <option value="MOBILE_MONEY">{t('Fedha za Simu', 'Mobile Money')}</option>
                <option value="BANK">{t('Akaunti ya Benki', 'Bank Account')}</option>
              </select>
              <input
                type="text"
                placeholder={t('Kumb ya Risiti / Vocha', 'Receipt / Voucher Ref')}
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
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {submitting ? t('Inahifadhi...', 'Saving...') : t('Hifadhi Gharama', 'Save Expense')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
