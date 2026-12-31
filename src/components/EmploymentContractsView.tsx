import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Eraser,
  Eye,
  FileBadge2,
  FileCheck2,
  FileText,
  Gavel,
  HelpCircle,
  Image as ImageIcon,
  Loader2,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Scale,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  Wallet,
  X,
} from 'lucide-react';
import type { Business, BusinessBranch } from '../businessTypes.ts';
import type {
  CompliancePermitCategory,
  CompliancePermitRecord,
  ContractClauseItem,
  ContractLossIncident,
  ContractLossStatus,
  ContractRecoveryMode,
  EmploymentContract,
  EmploymentContractStatus,
  EmploymentContractTemplate,
  EmploymentContractType,
  JobApplicationRecord,
  JobApplicationStatus,
  OwnerContractsStateResponse,
} from '../contractTypes.ts';
import { useLanguage } from '../i18n.tsx';
import type { Branch, UserAccount, UserRole } from '../types.ts';
import {
  generateEmploymentContractMedia,
  renderContractPages,
  type ContractMediaFormat,
} from '../utils/contractMedia.ts';
import { formatTzs } from '../utils/formatters.ts';
import { generateApplicantCvPdfBlob } from '../utils/jobCvMedia.ts';
import {
  AVALON_TEMP_PO_BOX,
  AVALON_TEMP_SLP,
  detectScreeningSector,
  evaluateJobApplicationReadiness,
  SCREENING_SECTOR_LABELS,
  type ScreeningSectorId,
} from '../utils/jobScreening.ts';
import type {
  DirectMessagePayload,
  DirectMessageResult,
} from '../utils/messagingClient.ts';
import { triggerDownloadBlob } from '../utils/receiptMedia.ts';
import {
  buildDossierFromStaff,
  downloadStaffKycDossierPdf,
} from '../utils/staffDossierMedia.ts';
import { loadUiSubState, saveUiSubState } from '../utils/storage.ts';
import { AvalonOfficialSeal } from './AvalonOfficialSeal.tsx';
import { SuccessNoticeBanner } from './SuccessNoticeBanner.tsx';

interface EmploymentContractsViewProps {
  user: UserAccount;
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
  isOffline: boolean;
  businesses: Business[];
  businessBranches?: BusinessBranch[];
  moneyBranches: Branch[];
  staffAccounts: UserAccount[];
  onStaffProvisioned?: () => void;
  onSendDirectMessage?: (payload: DirectMessagePayload) => Promise<DirectMessageResult>;
}

interface SignaturePadProps {
  label: string;
  value: string | null;
  onChange: (dataUrl: string | null) => void;
  clearLabel: string;
  hintText: string;
}

const SignaturePad: React.FC<SignaturePadProps> = ({
  label,
  value,
  onChange,
  clearLabel,
  hintText,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const hasStrokeRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    hasStrokeRef.current = false;
    if (value) {
      const img = new Image();
      img.onload = () => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        hasStrokeRef.current = true;
      };
      img.src = value;
    }
  }, [value]);

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / (rect.width || 1);
    const scaleY = canvas.height / (rect.height || 1);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.setPointerCapture(e.pointerId);
    const pt = getPoint(e);
    drawingRef.current = true;
    hasStrokeRef.current = true;
    ctx.strokeStyle = '#071942';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !canvasRef.current) return;
    const ctx = canvasRef.current.getContext('2d');
    if (!ctx) return;
    const pt = getPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
  };

  const finishStroke = () => {
    if (!drawingRef.current || !canvasRef.current) return;
    drawingRef.current = false;
    if (hasStrokeRef.current) {
      onChange(canvasRef.current.toDataURL('image/png'));
    }
  };

  const handleClear = () => {
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
    hasStrokeRef.current = false;
    onChange(null);
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-700">{label}</span>
        <button
          type="button"
          onClick={handleClear}
          className="text-[11px] font-semibold text-slate-500 hover:text-rose-700 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Eraser className="w-3 h-3" />
          <span>{clearLabel}</span>
        </button>
      </div>
      <div className="rounded-xl border border-slate-300 bg-slate-50 overflow-hidden">
        <canvas
          ref={canvasRef}
          width={480}
          height={140}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          className="w-full h-[108px] touch-none cursor-crosshair block bg-white"
        />
      </div>
      <p className="text-[11px] text-slate-500">{hintText}</p>
    </div>
  );
};

const CONTRACT_STATUS_LABELS: Record<
  EmploymentContractStatus,
  { sw: string; en: string; cls: string }
> = {
  DRAFT: { sw: 'Rasimu', en: 'Draft', cls: 'text-slate-600' },
  PENDING_SIGNATURE: {
    sw: 'Inasubiri Sahihi',
    en: 'Pending Signature',
    cls: 'text-amber-700',
  },
  ACTIVE: { sw: 'Mkataba Hai', en: 'Active', cls: 'text-emerald-700' },
  SUSPENDED: { sw: 'Amesimamishwa', en: 'Suspended', cls: 'text-amber-800' },
  LEGAL_ACTION: { sw: 'Hatua za Kisheria', en: 'Legal Action', cls: 'text-rose-700' },
  TERMINATED: { sw: 'Umesitishwa', en: 'Terminated', cls: 'text-slate-500' },
};

const LOSS_STATUS_LABELS: Record<
  ContractLossStatus,
  { sw: string; en: string; cls: string }
> = {
  OPEN: { sw: 'Haijaanza Kulipwa', en: 'Open', cls: 'text-amber-700' },
  DEDUCTING_SALARY: {
    sw: 'Makato ya Mshahara',
    en: 'Deducting Salary',
    cls: 'text-blue-700',
  },
  LEGAL_ESCALATED: {
    sw: 'Polisi / Mahakama',
    en: 'Legal Escalated',
    cls: 'text-rose-700',
  },
  SETTLED: { sw: 'Imelipwa Yote', en: 'Settled', cls: 'text-emerald-700' },
};

const LOSS_CATEGORIES: Array<{
  id: ContractLossIncident['category'];
  sw: string;
  en: string;
}> = [
  { id: 'CASH_SHORTAGE', sw: 'Upungufu wa Fedha Taslimu', en: 'Cash Shortage' },
  { id: 'FLOAT_LOSS', sw: 'Upotevu wa Float / Wakala', en: 'Float / Agency Loss' },
  { id: 'STOCK_DEFICIT', sw: 'Upotevu wa Bidhaa / Stoo', en: 'Stock / Inventory Deficit' },
  { id: 'VOUCHER_FRAUD', sw: 'Udanganyifu wa Vocha / POS', en: 'Voucher / POS Fraud' },
  { id: 'ASSET_DAMAGE', sw: 'Uharibifu wa Mali / Vifaa', en: 'Asset / Equipment Damage' },
  { id: 'OTHER', sw: 'Hasara Nyingine', en: 'Other Loss' },
];

const JOB_APP_STATUS_LABELS: Record<
  JobApplicationStatus,
  { sw: string; en: string; cls: string }
> = {
  PENDING: { sw: 'Ombi Jipya', en: 'New / Pending', cls: 'text-amber-700' },
  SHORTLISTED: { sw: 'Orodha Fupi', en: 'Shortlisted', cls: 'text-blue-700' },
  INTERVIEW_CALLED: { sw: 'Ameitwa Usaili', en: 'Called for Interview', cls: 'text-emerald-700' },
  HIRED: { sw: 'Ameajiriwa', en: 'Hired', cls: 'text-emerald-800' },
  REJECTED: { sw: 'Amekataliwa', en: 'Rejected', cls: 'text-rose-700' },
};

const ID_TYPE_LABELS: Record<string, string> = {
  NIDA: 'NIDA (Taifa)',
  VOTER_ID: 'Mpiga Kura',
  DRIVING_LICENSE: 'Leseni ya Udereva',
  PASSPORT: 'Pasipoti',
  ZANZIBAR_ID: 'Zanzibar ID',
};

const PERMIT_CATEGORIES: Array<{
  id: CompliancePermitCategory;
  sw: string;
  en: string;
  defaultIssuer: string;
}> = [
  { id: 'BUSINESS_LICENSE', sw: 'Leseni ya Biashara', en: 'Business License', defaultIssuer: 'Halmashauri / Manispaa' },
  { id: 'TMDA_ADDO_DLDM', sw: 'Kibali cha TMDA / ADDO (DLDM)', en: 'TMDA / ADDO License (DLDM)', defaultIssuer: 'TMDA / Pharmacy Council' },
  { id: 'STAFF_CERTIFICATE', sw: 'Cheti cha Mhudumu / Mfamasia', en: 'Staff Professional License', defaultIssuer: 'Pharmacy Council / Chuo' },
  { id: 'RENT_LEASE', sw: 'Mkataba wa Kodi ya Pango (Fremu)', en: 'Shop / Office Rent Lease', defaultIssuer: 'Mwenye Nyumba' },
  { id: 'TRA_EFD', sw: 'TRA / EFD / Kodi ya Mapato', en: 'TRA / EFD Tax Compliance', defaultIssuer: 'TRA' },
  { id: 'BOT_AGENCY', sw: 'Leseni ya Uwakala / BoT / Benki', en: 'Agency / Financial Permit', defaultIssuer: 'BoT / Bank Partner' },
  { id: 'BRELA_ANNUAL', sw: 'BRELA Usajili & Annual Return', en: 'BRELA Annual Return', defaultIssuer: 'BRELA Tanzania' },
  { id: 'OTHER', sw: 'Kibali / Nyaraka Nyingine', en: 'Other Permit / Certificate', defaultIssuer: 'Mamlaka Husika' },
];

function computePermitStatus(
  expiryDate: string,
  alertDaysBefore = 30
): { daysRemaining: number; status: 'EXPIRED' | 'EXPIRING_SOON' | 'ACTIVE' } {
  const expMs = Date.parse(`${expiryDate}T23:59:59`);
  if (!Number.isFinite(expMs)) {
    return { daysRemaining: 0, status: 'EXPIRED' };
  }
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const diffDays = Math.ceil((expMs - todayStart.getTime()) / 86_400_000);
  if (diffDays <= 0) return { daysRemaining: diffDays, status: 'EXPIRED' };
  if (diffDays <= Math.max(1, alertDaysBefore)) {
    return { daysRemaining: diffDays, status: 'EXPIRING_SOON' };
  }
  return { daysRemaining: diffDays, status: 'ACTIVE' };
}

export const EmploymentContractsView: React.FC<EmploymentContractsViewProps> = ({
  user,
  authFetch,
  isOffline,
  businesses,
  businessBranches = [],
  moneyBranches,
  staffAccounts,
  onStaffProvisioned,
  onSendDirectMessage,
}) => {
  const { t, lang } = useLanguage();
  const [activeTab, setActiveTab] = useState<
    'CONTRACTS' | 'APPLICATIONS' | 'PERMITS' | 'TEMPLATE' | 'LOSS_LEDGER'
  >(() => {
    const saved = loadUiSubState<{ activeTab?: string }>(`contracts_ui:${user.id}`, {});
    if (
      saved.activeTab === 'CONTRACTS' ||
      saved.activeTab === 'APPLICATIONS' ||
      saved.activeTab === 'PERMITS' ||
      saved.activeTab === 'TEMPLATE' ||
      saved.activeTab === 'LOSS_LEDGER'
    ) {
      saveUiSubState(`contracts_ui:${user.id}`, {});
      return saved.activeTab;
    }
    return 'CONTRACTS';
  });
  const [loading, setLoading] = useState(true);
  const [template, setTemplate] = useState<EmploymentContractTemplate | null>(null);
  const [contracts, setContracts] = useState<EmploymentContract[]>([]);
  const [incidents, setIncidents] = useState<ContractLossIncident[]>([]);
  const [applications, setApplications] = useState<JobApplicationRecord[]>([]);
  const [permits, setPermits] = useState<CompliancePermitRecord[]>([]);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | EmploymentContractStatus>('ALL');
  const [appSearchQuery, setAppSearchQuery] = useState('');
  const [appStatusFilter, setAppStatusFilter] = useState<'ALL' | JobApplicationStatus>('ALL');

  // Job Application Review Modals
  const [viewingApplication, setViewingApplication] = useState<JobApplicationRecord | null>(null);
  const [appDossierTab, setAppDossierTab] = useState<'CV' | 'LETTER' | 'QA' | 'DOCS'>('CV');
  const [exportingCvPdfId, setExportingCvPdfId] = useState<string | null>(null);
  const [zoomedAppImage, setZoomedAppImage] = useState<{ title: string; url: string } | null>(null);
  const [appOwnerNoteDraft, setAppOwnerNoteDraft] = useState('');
  const [appActionBusy, setAppActionBusy] = useState(false);

  // Interview Invitation Modal
  const [interviewModalApp, setInterviewModalApp] = useState<JobApplicationRecord | null>(null);
  const [interviewDateInput, setInterviewDateInput] = useState(() =>
    new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
  );
  const [interviewTimeInput, setInterviewTimeInput] = useState('09:30');
  const [interviewVenueInput, setInterviewVenueInput] = useState('Ofisi Kuu AVALON');
  const [interviewNotifyChannels, setInterviewNotifyChannels] = useState<{
    whatsapp: boolean;
    sms: boolean;
    email: boolean;
  }>({ whatsapp: true, sms: true, email: false });

  // Reject Application Modal
  const [rejectModalApp, setRejectModalApp] = useState<JobApplicationRecord | null>(null);
  const [rejectReasonInput, setRejectReasonInput] = useState('');
  const [rejectSendPoliteNotice, setRejectSendPoliteNotice] = useState(false);
  const [sourceApplicationId, setSourceApplicationId] = useState<string | null>(null);
  const [exportingDossierKey, setExportingDossierKey] = useState<string | null>(null);

  // One-Click Hire & Provision Staff Login Account Modal
  const [hireModalApp, setHireModalApp] = useState<JobApplicationRecord | null>(null);
  const [hireRole, setHireRole] = useState<UserRole>('CASHIER');
  const [hireModuleAccess, setHireModuleAccess] = useState<
    'BUSINESS' | 'MONEY_SERVICES' | 'BOTH' | 'HOTSPOT_WIFI'
  >('BUSINESS');
  const [hireBusinessId, setHireBusinessId] = useState('');
  const [hireBranchId, setHireBranchId] = useState('');
  const [hireEmail, setHireEmail] = useState('');
  const [hireUsername, setHireUsername] = useState('');
  const [hireAccessCode, setHireAccessCode] = useState('');
  const [hireAlsoDraftContract, setHireAlsoDraftContract] = useState(true);
  const [hiringStaffBusy, setHiringStaffBusy] = useState(false);

  // Compliance Permits & Leases Vault State
  const [permitSearch, setPermitSearch] = useState('');
  const [permitFilter, setPermitFilter] = useState<'ALL' | 'EXPIRED' | 'EXPIRING_SOON' | 'ACTIVE'>('ALL');
  const [permitFormOpen, setPermitFormOpen] = useState(false);
  const [editingPermitId, setEditingPermitId] = useState<string | null>(null);
  const [savingPermit, setSavingPermit] = useState(false);
  const [permBizBranch, setPermBizBranch] = useState('');
  const [permCategory, setPermCategory] = useState<CompliancePermitCategory>('BUSINESS_LICENSE');
  const [permTitle, setPermTitle] = useState('');
  const [permNumber, setPermNumber] = useState('');
  const [permIssuer, setPermIssuer] = useState('');
  const [permHolderName, setPermHolderName] = useState('');
  const [permHolderPhone, setPermHolderPhone] = useState('');
  const [permIssueDate, setPermIssueDate] = useState('');
  const [permExpiryDate, setPermExpiryDate] = useState(() =>
    new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10)
  );
  const [permAlertDays, setPermAlertDays] = useState('30');
  const [permCostTzs, setPermCostTzs] = useState('');
  const [permNotes, setPermNotes] = useState('');

  // Contract Form Modal (Create / Edit)
  const [formOpen, setFormOpen] = useState(false);
  const [editingContractId, setEditingContractId] = useState<string | null>(null);
  const [savingContract, setSavingContract] = useState(false);

  const [selectedStaffId, setSelectedStaffId] = useState('');
  const [ventureCategory, setVentureCategory] = useState('Wakala wa Fedha');
  const [ventureName, setVentureName] = useState('');
  const [branchName, setBranchName] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [employeeName, setEmployeeName] = useState('');
  const [employeePhone, setEmployeePhone] = useState('');
  const [employeeEmail, setEmployeeEmail] = useState('');
  const [nidaNumber, setNidaNumber] = useState('');
  const [physicalAddress, setPhysicalAddress] = useState('');
  const [guarantorName, setGuarantorName] = useState('');
  const [guarantorPhone, setGuarantorPhone] = useState('');
  const [guarantorNida, setGuarantorNida] = useState('');
  const [guarantorRelation, setGuarantorRelation] = useState('Mzazi / Ndugu');
  const [contractType, setContractType] = useState<EmploymentContractType>('PERMANENT');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState('');
  const [probationMonths, setProbationMonths] = useState('3');
  const [noticeDays, setNoticeDays] = useState('28');
  const [monthlySalaryTzs, setMonthlySalaryTzs] = useState('250000');
  const [deductionConsent, setDeductionConsent] = useState(true);
  const [maxMonthlyDeductionPct, setMaxMonthlyDeductionPct] = useState('33');
  const [customTerms, setCustomTerms] = useState('');
  const [formOwnerSig, setFormOwnerSig] = useState<string | null>(null);
  const [formEmpSig, setFormEmpSig] = useState<string | null>(null);

  // View & Live Sign Modal
  const [viewingContract, setViewingContract] = useState<EmploymentContract | null>(null);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);
  const [signingSaveBusy, setSigningSaveBusy] = useState(false);

  // Master Template Editor state
  const [draftTpl, setDraftTpl] = useState<EmploymentContractTemplate | null>(null);
  const [savingTpl, setSavingTpl] = useState(false);

  // Loss Incident Creation Modal
  const [lossModalContract, setLossModalContract] = useState<EmploymentContract | null>(null);
  const [lossTitle, setLossTitle] = useState('');
  const [lossCategory, setLossCategory] =
    useState<ContractLossIncident['category']>('CASH_SHORTAGE');
  const [lossDate, setLossDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [lossAmount, setLossAmount] = useState('');
  const [lossAuditRef, setLossAuditRef] = useState('');
  const [lossDescription, setLossDescription] = useState('');
  const [lossRecoveryMode, setLossRecoveryMode] =
    useState<ContractRecoveryMode>('SALARY_DEDUCTION');
  const [lossMonthlyDeduction, setLossMonthlyDeduction] = useState('');
  const [lossPoliceRb, setLossPoliceRb] = useState('');
  const [lossCourtRef, setLossCourtRef] = useState('');
  const [lossLegalSummary, setLossLegalSummary] = useState('');
  const [savingLoss, setSavingLoss] = useState(false);

  // Installment Payment / Legal Update Modal
  const [paymentModalIncident, setPaymentModalIncident] =
    useState<ContractLossIncident | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<
    'SALARY_DEDUCTION' | 'CASH_REPAYMENT' | 'MOBILE_MONEY'
  >('SALARY_DEDUCTION');
  const [payPeriod, setPayPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [payNote, setPayNote] = useState('');
  const [savingPayment, setSavingPayment] = useState(false);

  const [legalModalIncident, setLegalModalIncident] =
    useState<ContractLossIncident | null>(null);
  const [editLossStatus, setEditLossStatus] = useState<ContractLossStatus>('OPEN');
  const [editPoliceRb, setEditPoliceRb] = useState('');
  const [editCourtRef, setEditCourtRef] = useState('');
  const [editLegalNote, setEditLegalNote] = useState('');
  const [savingLegalUpdate, setSavingLegalUpdate] = useState(false);

  const loadContractsState = useCallback(async () => {
    if (user.role !== 'OWNER') return;
    setLoading(true);
    try {
      const res = await authFetch('/api/owner/contracts/state');
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setNotice({
          type: 'err',
          text: err.error || t('Imeshindwa kupakia mikataba.', 'Failed to load contracts.'),
        });
        return;
      }
      const data = (await res.json()) as OwnerContractsStateResponse;
      setTemplate(data.template);
      setDraftTpl(data.template);
      setContracts(data.contracts || []);
      setIncidents(data.incidents || []);
      setApplications(data.applications || []);
      setPermits(data.permits || []);
    } catch {
      setNotice({
        type: 'err',
        text: t('Hitilafu ya mtandao kupakia mikataba.', 'Network error loading contracts.'),
      });
    } finally {
      setLoading(false);
    }
  }, [authFetch, t, user.role]);

  useEffect(() => {
    void loadContractsState();
  }, [loadContractsState]);

  const ventureSuggestions = useMemo(() => {
    const list: Array<{ category: string; name: string; branch: string }> = [
      ...moneyBranches.map((b) => ({
        category: 'Wakala wa Fedha',
        name: b.name,
        branch: b.region || b.name,
      })),
      ...businesses.map((biz) => ({
        category: 'Duka / Biashara POS',
        name: biz.name,
        branch: biz.name,
      })),
      { category: 'Wi-Fi Hotspot', name: 'AVALON Wi-Fi Hotspot', branch: 'Kituo Kikuu' },
    ];
    return list;
  }, [businesses, moneyBranches]);

  const kpiSummary = useMemo(() => {
    const activeCount = contracts.filter((c) => c.status === 'ACTIVE').length;
    const pendingCount = contracts.filter(
      (c) => c.status === 'PENDING_SIGNATURE' || c.status === 'DRAFT'
    ).length;
    const activePayrollTzs = contracts
      .filter((c) => c.status === 'ACTIVE')
      .reduce((sum, c) => sum + Number(c.monthlySalaryTzs || 0), 0);
    const totalLossRemainingTzs = incidents.reduce(
      (sum, inc) => sum + Number(inc.remainingBalanceTzs || 0),
      0
    );
    const legalCasesCount = incidents.filter(
      (inc) => inc.status === 'LEGAL_ESCALATED'
    ).length;
    const pendingAppsCount = applications.filter((a) => a.status === 'PENDING').length;
    let permitsExpiredCount = 0;
    let permitsSoonCount = 0;
    for (const p of permits) {
      const st = computePermitStatus(p.expiryDate, p.alertDaysBefore);
      if (st.status === 'EXPIRED') permitsExpiredCount += 1;
      else if (st.status === 'EXPIRING_SOON') permitsSoonCount += 1;
    }
    return {
      activeCount,
      pendingCount,
      activePayrollTzs,
      totalLossRemainingTzs,
      legalCasesCount,
      pendingAppsCount,
      permitsExpiredCount,
      permitsSoonCount,
      permitsAlertsCount: permitsExpiredCount + permitsSoonCount,
    };
  }, [applications, contracts, incidents, permits]);

  const filteredContracts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return contracts.filter((c) => {
      if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.employeeName.toLowerCase().includes(q) ||
        c.contractNumber.toLowerCase().includes(q) ||
        c.ventureName.toLowerCase().includes(q) ||
        c.jobTitle.toLowerCase().includes(q) ||
        c.nidaNumber.toLowerCase().includes(q) ||
        c.employeePhone.toLowerCase().includes(q)
      );
    });
  }, [contracts, searchQuery, statusFilter]);

  const filteredApplications = useMemo(() => {
    const q = appSearchQuery.trim().toLowerCase();
    return applications.filter((a) => {
      if (appStatusFilter !== 'ALL' && a.status !== appStatusFilter) return false;
      if (!q) return true;
      return (
        a.fullName.toLowerCase().includes(q) ||
        a.referenceCode.toLowerCase().includes(q) ||
        a.phone.toLowerCase().includes(q) ||
        a.positionApplied.toLowerCase().includes(q) ||
        a.preferredLocation.toLowerCase().includes(q) ||
        a.skillsSummary.toLowerCase().includes(q) ||
        a.idNumber.toLowerCase().includes(q) ||
        a.regionDistrict.toLowerCase().includes(q) ||
        a.guarantorName.toLowerCase().includes(q)
      );
    });
  }, [appSearchQuery, appStatusFilter, applications]);

  const filteredPermits = useMemo(() => {
    const q = permitSearch.trim().toLowerCase();
    return permits
      .map((p) => ({
        permit: p,
        meta: computePermitStatus(p.expiryDate, p.alertDaysBefore),
      }))
      .filter(({ permit, meta }) => {
        if (permitFilter !== 'ALL' && meta.status !== permitFilter) return false;
        if (!q) return true;
        return (
          permit.title.toLowerCase().includes(q) ||
          permit.businessOrBranchName.toLowerCase().includes(q) ||
          permit.permitNumber.toLowerCase().includes(q) ||
          permit.holderName.toLowerCase().includes(q) ||
          permit.issuer.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.meta.daysRemaining - b.meta.daysRemaining);
  }, [permitFilter, permitSearch, permits]);

  const openNewContractForm = () => {
    setSourceApplicationId(null);
    setEditingContractId(null);
    setSelectedStaffId('');
    setVentureCategory(ventureSuggestions[0]?.category || 'Biashara / Mradi Mpya');
    setVentureName(ventureSuggestions[0]?.name || '');
    setBranchName(ventureSuggestions[0]?.branch || '');
    setJobTitle('');
    setEmployeeName('');
    setEmployeePhone('');
    setEmployeeEmail('');
    setNidaNumber('');
    setPhysicalAddress('');
    setGuarantorName('');
    setGuarantorPhone('');
    setGuarantorNida('');
    setGuarantorRelation('Mzazi / Ndugu');
    setContractType('PERMANENT');
    setStartDate(new Date().toISOString().slice(0, 10));
    setEndDate('');
    setProbationMonths(String(template?.defaultProbationMonths ?? 3));
    setNoticeDays(String(template?.defaultNoticeDays ?? 28));
    setMonthlySalaryTzs('250000');
    setDeductionConsent(true);
    setMaxMonthlyDeductionPct(String(template?.defaultMaxMonthlyDeductionPct ?? 33));
    setCustomTerms('');
    setFormOwnerSig(template?.defaultEmployerSignatureDataUrl || null);
    setFormEmpSig(null);
    setFormOpen(true);
  };

  const openEditContractForm = (c: EmploymentContract) => {
    setEditingContractId(c.id);
    setSelectedStaffId(c.employeeUserId || '');
    setVentureCategory(c.ventureCategory);
    setVentureName(c.ventureName);
    setBranchName(c.branchName);
    setJobTitle(c.jobTitle);
    setEmployeeName(c.employeeName);
    setEmployeePhone(c.employeePhone);
    setEmployeeEmail(c.employeeEmail);
    setNidaNumber(c.nidaNumber);
    setPhysicalAddress(c.physicalAddress);
    setGuarantorName(c.guarantorName);
    setGuarantorPhone(c.guarantorPhone);
    setGuarantorNida(c.guarantorNida);
    setGuarantorRelation(c.guarantorRelation);
    setContractType(c.contractType);
    setStartDate(c.startDate);
    setEndDate(c.endDate || '');
    setProbationMonths(String(c.probationMonths));
    setNoticeDays(String(c.noticeDays));
    setMonthlySalaryTzs(String(c.monthlySalaryTzs));
    setDeductionConsent(c.deductionConsent);
    setMaxMonthlyDeductionPct(String(c.maxMonthlyDeductionPct));
    setCustomTerms(c.customTerms);
    setFormOwnerSig(c.ownerSignatureDataUrl);
    setFormEmpSig(c.employeeSignatureDataUrl);
    setFormOpen(true);
  };

  const handleSelectStaffPrefill = (staffId: string) => {
    setSelectedStaffId(staffId);
    const staff = staffAccounts.find((s) => s.id === staffId);
    if (!staff) return;
    setEmployeeName(staff.name);
    setEmployeePhone(staff.phone || '');
    setEmployeeEmail(staff.email || '');
    setJobTitle(staff.title || staff.role);
    if (staff.businessName) {
      setVentureCategory('Duka / Biashara POS');
      setVentureName(staff.businessName);
      setBranchName(staff.branchName || staff.businessName);
    } else if (staff.branchName) {
      setVentureCategory('Wakala wa Fedha');
      setVentureName(staff.branchName);
      setBranchName(staff.branchName);
    }
  };

  const handleSaveContract = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isOffline) {
      setNotice({
        type: 'err',
        text: t('Unganisha mtandao kuhifadhi mkataba.', 'Connect online to save contracts.'),
      });
      return;
    }
    setSavingContract(true);
    setNotice(null);
    try {
      const payload = {
        employeeUserId: selectedStaffId || null,
        ventureCategory,
        ventureName,
        branchName: branchName || ventureName,
        jobTitle,
        employeeName,
        employeePhone,
        employeeEmail,
        nidaNumber,
        physicalAddress,
        guarantorName,
        guarantorPhone,
        guarantorNida,
        guarantorRelation,
        contractType,
        startDate,
        endDate: endDate || null,
        probationMonths: Number(probationMonths || 0),
        noticeDays: Number(noticeDays || 28),
        monthlySalaryTzs: Number(monthlySalaryTzs || 0),
        deductionConsent,
        maxMonthlyDeductionPct: Number(maxMonthlyDeductionPct || 33),
        customTerms,
        ownerSignatureDataUrl: formOwnerSig,
        employeeSignatureDataUrl: formEmpSig,
      };
      const url = editingContractId
        ? `/api/owner/contracts/${editingContractId}`
        : '/api/owner/contracts';
      const method = editingContractId ? 'PATCH' : 'POST';
      const res = await authFetch(url, {
        method,
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        contract?: EmploymentContract;
        error?: string;
      };
      if (!res.ok || !data.contract) {
        setNotice({
          type: 'err',
          text: data.error || t('Imeshindwa kuhifadhi mkataba.', 'Failed to save contract.'),
        });
        return;
      }
      if (sourceApplicationId && !editingContractId) {
        await authFetch(`/api/owner/contracts/applications/${sourceApplicationId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: 'HIRED',
            linkedContractId: data.contract.id,
          }),
        }).catch(() => null);
        setSourceApplicationId(null);
      }
      setFormOpen(false);
      setNotice({
        type: 'ok',
        text: editingContractId
          ? t(
              `Mkataba ${data.contract.contractNumber} umesasishwa.`,
              `Contract ${data.contract.contractNumber} updated.`
            )
          : t(
              `Mkataba mpya ${data.contract.contractNumber} wa ${data.contract.employeeName} umehifadhiwa.`,
              `New contract ${data.contract.contractNumber} created.`
            ),
      });
      await loadContractsState();
      setViewingContract(data.contract);
    } finally {
      setSavingContract(false);
    }
  };

  const openContractFromApplication = (
    appRecord: JobApplicationRecord,
    provisionedStaffId?: string
  ) => {
    setSourceApplicationId(appRecord.id);
    setEditingContractId(null);
    setSelectedStaffId(provisionedStaffId || appRecord.linkedStaffUserId || '');
    const matchedVenture = ventureSuggestions.find((v) =>
      appRecord.preferredLocation.toLowerCase().includes(v.name.toLowerCase())
    );
    setVentureCategory(matchedVenture?.category || 'Duka / Biashara POS');
    setVentureName(
      matchedVenture?.name ||
        appRecord.preferredLocation ||
        ventureSuggestions[0]?.name ||
        'AVALON'
    );
    setBranchName(
      matchedVenture?.branch ||
        appRecord.preferredLocation ||
        ventureSuggestions[0]?.branch ||
        ''
    );
    setJobTitle(appRecord.positionApplied);
    setEmployeeName(appRecord.fullName);
    setEmployeePhone(appRecord.phone);
    setEmployeeEmail(appRecord.email || '');
    setNidaNumber(`${appRecord.idType}: ${appRecord.idNumber}`);
    setPhysicalAddress(
      [appRecord.physicalAddress, appRecord.wardStreet, appRecord.regionDistrict]
        .filter(Boolean)
        .join(', ')
    );
    setGuarantorName(appRecord.guarantorName);
    setGuarantorPhone(appRecord.guarantorPhone);
    setGuarantorNida(appRecord.guarantorIdNumber || '');
    setGuarantorRelation(appRecord.guarantorRelationship || 'Mdhamini');
    setContractType('PROBATION');
    setStartDate(new Date().toISOString().slice(0, 10));
    setEndDate('');
    setProbationMonths(String(template?.defaultProbationMonths ?? 3));
    setNoticeDays(String(template?.defaultNoticeDays ?? 28));
    setMonthlySalaryTzs('200000');
    setDeductionConsent(true);
    setMaxMonthlyDeductionPct(String(template?.defaultMaxMonthlyDeductionPct ?? 33));
    setCustomTerms('');
    setFormOwnerSig(template?.defaultEmployerSignatureDataUrl || null);
    setFormEmpSig(null);
    setViewingApplication(null);
    setFormOpen(true);
  };

  const patchJobApplication = async (
    appId: string,
    patch: {
      status?: JobApplicationStatus;
      interviewDate?: string;
      interviewTime?: string;
      interviewVenue?: string;
      ownerNotes?: string;
      rejectionReason?: string;
    }
  ): Promise<JobApplicationRecord | null> => {
    setAppActionBusy(true);
    try {
      const res = await authFetch(`/api/owner/contracts/applications/${appId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      const data = (await res.json().catch(() => ({}))) as {
        application?: JobApplicationRecord;
        error?: string;
      };
      if (!res.ok || !data.application) {
        setNotice({
          type: 'err',
          text: data.error || t('Imeshindwa kusasisha ombi la kazi.', 'Failed to update job application.'),
        });
        return null;
      }
      setApplications((prev) =>
        prev.map((item) => (item.id === data.application!.id ? data.application! : item))
      );
      if (viewingApplication?.id === data.application.id) {
        setViewingApplication(data.application);
      }
      return data.application;
    } finally {
      setAppActionBusy(false);
    }
  };

  const handleOpenInterviewModal = (appRecord: JobApplicationRecord) => {
    setInterviewModalApp(appRecord);
    setInterviewDateInput(
      appRecord.interviewDate || new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
    );
    setInterviewTimeInput(appRecord.interviewTime || '09:30');
    setInterviewVenueInput(
      appRecord.interviewVenue || appRecord.preferredLocation || 'Ofisi Kuu AVALON'
    );
    setInterviewNotifyChannels({
      whatsapp: true,
      sms: true,
      email: Boolean(appRecord.email),
    });
  };

  const handleConfirmInterviewCall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!interviewModalApp) return;
    const updated = await patchJobApplication(interviewModalApp.id, {
      status: 'INTERVIEW_CALLED',
      interviewDate: interviewDateInput,
      interviewTime: interviewTimeInput,
      interviewVenue: interviewVenueInput,
    });
    if (!updated) return;

    const sentNotes: string[] = [];
    if (onSendDirectMessage) {
      const inviteBody = [
        `Habari ${updated.fullName},`,
        `Maombi yako ya kazi AVALON (${updated.referenceCode}) kwa nafasi ya ${updated.positionApplied} yamekubaliwa kwa hatua ya USAILI.`,
        `Tarehe: ${updated.interviewDate || '-'} · Muda: ${updated.interviewTime || '-'}`,
        `Mahali: ${updated.interviewVenue || '-'}`,
        `Tafadhali njoo na kitambulisho chako halisi (${updated.idType}: ${updated.idNumber}).`,
      ].join('\n');

      if (interviewNotifyChannels.whatsapp && updated.phone) {
        const r = await onSendDirectMessage({
          channel: 'WHATSAPP',
          recipient: updated.phone,
          subject: `Wito wa Usaili AVALON · ${updated.referenceCode}`,
          body: inviteBody,
          relatedEntityType: 'GENERAL',
          relatedEntityId: updated.id,
          messageKind: 'GENERAL',
        });
        if (r.ok) sentNotes.push('WhatsApp');
      }
      if (interviewNotifyChannels.sms && updated.phone) {
        const r = await onSendDirectMessage({
          channel: 'SMS',
          recipient: updated.phone,
          subject: `Wito wa Usaili AVALON`,
          body: `Habari ${updated.fullName}, umeitwa usaili AVALON (${updated.positionApplied}) tarehe ${updated.interviewDate} saa ${updated.interviewTime} mahali: ${updated.interviewVenue}. Njoo na kitambulisho halisi. Kumb: ${updated.referenceCode}`,
          relatedEntityType: 'GENERAL',
          relatedEntityId: updated.id,
          messageKind: 'GENERAL',
        });
        if (r.ok) sentNotes.push('SMS');
      }
      if (interviewNotifyChannels.email && updated.email) {
        const r = await onSendDirectMessage({
          channel: 'EMAIL',
          recipient: updated.email,
          subject: `Wito wa Usaili AVALON (${updated.referenceCode})`,
          body: inviteBody,
          relatedEntityType: 'GENERAL',
          relatedEntityId: updated.id,
          messageKind: 'GENERAL',
        });
        if (r.ok) sentNotes.push('Email');
      }
    }

    setInterviewModalApp(null);
    setNotice({
      type: 'ok',
      text:
        sentNotes.length > 0
          ? t(
              `${updated.fullName} ameitwa usaili na ujumbe umetumwa (${sentNotes.join(', ')}).`,
              `${updated.fullName} called for interview (${sentNotes.join(', ')} sent).`
            )
          : t(
              `${updated.fullName} amerekodiwa kuwa ameitwa usaili (${updated.interviewDate}).`,
              `${updated.fullName} marked as called for interview.`
            ),
    });
  };

  const handleConfirmRejectApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectModalApp) return;
    const updated = await patchJobApplication(rejectModalApp.id, {
      status: 'REJECTED',
      rejectionReason: rejectReasonInput.trim(),
    });
    if (!updated) return;

    if (rejectSendPoliteNotice && onSendDirectMessage && updated.phone) {
      await onSendDirectMessage({
        channel: 'SMS',
        recipient: updated.phone,
        subject: `Mrejesho wa Maombi AVALON`,
        body: `Habari ${updated.fullName}, asante kwa kuomba kazi AVALON (${updated.referenceCode}). Kwa awamu hii nafasi zimejaa, tutahifadhi wasifu wako kwa fursa zijazo.`,
        relatedEntityType: 'GENERAL',
        relatedEntityId: updated.id,
        messageKind: 'GENERAL',
      });
    }

    setRejectModalApp(null);
    setRejectReasonInput('');
    setNotice({
      type: 'ok',
      text: t(`Ombi la ${updated.fullName} limekataliwa.`, `Application from ${updated.fullName} rejected.`),
    });
  };

  const handleDeleteJobApplication = async (appRecord: JobApplicationRecord) => {
    const res = await authFetch(`/api/owner/contracts/applications/${appRecord.id}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      if (viewingApplication?.id === appRecord.id) setViewingApplication(null);
      setApplications((prev) => prev.filter((item) => item.id !== appRecord.id));
      setNotice({
        type: 'ok',
        text: t(`Ombi ${appRecord.referenceCode} limefutwa.`, `Application ${appRecord.referenceCode} deleted.`),
      });
    }
  };

  const generateRandomAccessCode = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = 'AV';
    for (let i = 0; i < 6; i += 1) {
      out += chars[Math.floor(Math.random() * chars.length)];
    }
    return out;
  };

  const handleOpenHireStaffModal = (appRecord: JobApplicationRecord) => {
    setHireModalApp(appRecord);
    const posLower = `${appRecord.positionApplied} ${appRecord.preferredLocation}`.toLowerCase();
    const isWakala = posLower.includes('wakala') || posLower.includes('cash') || posLower.includes('fedha');
    const isManager = posLower.includes('manager') || posLower.includes('meneja') || posLower.includes('msimamizi');
    setHireModuleAccess(isWakala ? 'MONEY_SERVICES' : 'BUSINESS');
    setHireRole(isManager ? (isWakala ? 'MANAGER' : 'BUSINESS_MANAGER') : 'CASHIER');
    const matchedBiz = businesses.find((b) =>
      appRecord.preferredLocation.toLowerCase().includes(b.name.toLowerCase())
    );
    const firstBizId = matchedBiz?.id || businesses[0]?.id || '';
    setHireBusinessId(firstBizId);
    if (isWakala) {
      const matchedMoneyBr = moneyBranches.find((b) =>
        appRecord.preferredLocation.toLowerCase().includes(b.name.toLowerCase())
      );
      setHireBranchId(matchedMoneyBr?.id || moneyBranches[0]?.id || '');
    } else {
      const matchedBizBr = businessBranches.find(
        (b) =>
          b.businessId === firstBizId &&
          appRecord.preferredLocation.toLowerCase().includes(b.name.toLowerCase())
      );
      const firstBizBr = businessBranches.find((b) => b.businessId === firstBizId);
      setHireBranchId(matchedBizBr?.id || firstBizBr?.id || '');
    }
    const baseUser = appRecord.fullName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '.')
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 18);
    setHireUsername(baseUser || `staff${appRecord.referenceCode.slice(-4).toLowerCase()}`);
    setHireEmail(
      appRecord.email ||
        `${baseUser || appRecord.referenceCode.toLowerCase()}@avalon.tz`
    );
    setHireAccessCode(generateRandomAccessCode());
    setHireAlsoDraftContract(!appRecord.linkedContractId);
  };

  const handleConfirmHireStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hireModalApp) return;
    if (isOffline) {
      setNotice({
        type: 'err',
        text: t('Unganisha mtandao ili kuunda akaunti ya mfanyakazi.', 'Connect online to provision staff login.'),
      });
      return;
    }
    setHiringStaffBusy(true);
    try {
      const res = await authFetch(
        `/api/owner/contracts/applications/${hireModalApp.id}/hire-staff`,
        {
          method: 'POST',
          body: JSON.stringify({
            role: hireRole,
            moduleAccess: hireModuleAccess,
            businessId:
              hireModuleAccess === 'MONEY_SERVICES' || hireModuleAccess === 'HOTSPOT_WIFI'
                ? null
                : hireBusinessId || null,
            branchId: hireBranchId || null,
            assignedBranchIds:
              hireModuleAccess !== 'MONEY_SERVICES' &&
              hireModuleAccess !== 'HOTSPOT_WIFI' &&
              hireBranchId
                ? [hireBranchId]
                : [],
            email: hireEmail.trim(),
            username: hireUsername.trim() || undefined,
            accessCode: hireAccessCode.trim(),
            title: hireModalApp.positionApplied,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        staff?: UserAccount;
        application?: JobApplicationRecord;
        error?: string;
      };
      if (!res.ok || !data.staff || !data.application) {
        setNotice({
          type: 'err',
          text:
            data.error ||
            t('Imeshindwa kuunda akaunti ya mfanyakazi.', 'Failed to provision staff account.'),
        });
        return;
      }

      const provisionedApp = data.application;
      const createdStaff = data.staff;
      setHireModalApp(null);
      setViewingApplication(null);
      onStaffProvisioned?.();
      await loadContractsState();

      setNotice({
        type: 'ok',
        text: t(
          `${createdStaff.name} ameajiriwa na akaunti yake imeundwa (${createdStaff.email} · Namba ya Siri: ${hireAccessCode}). Picha, ID na Mdhamini zimehamishiwa moja kwa moja.`,
          `${createdStaff.name} hired and staff login provisioned (${createdStaff.email}). Full KYC photos and guarantor copied automatically.`
        ),
      });

      if (hireAlsoDraftContract) {
        openContractFromApplication(provisionedApp, createdStaff.id);
      }
    } finally {
      setHiringStaffBusy(false);
    }
  };

  const handleDownloadContractDossier = async (c: EmploymentContract) => {
    setExportingDossierKey(`ctr-${c.id}`);
    try {
      const linkedStaff = staffAccounts.find(
        (s) =>
          (c.employeeUserId && s.id === c.employeeUserId) ||
          (c.employeeEmail && s.email.toLowerCase() === c.employeeEmail.toLowerCase()) ||
          s.name.toLowerCase() === c.employeeName.toLowerCase()
      );
      if (linkedStaff) {
        await downloadStaffKycDossierPdf(buildDossierFromStaff(linkedStaff, c));
      } else {
        await downloadStaffKycDossierPdf({
          fullName: c.employeeName,
          roleOrTitle: c.jobTitle,
          branchOrVenture: `${c.ventureName} (${c.branchName || c.ventureCategory})`,
          phone: c.employeePhone,
          email: c.employeeEmail,
          idType: 'NIDA',
          idNumber: c.nidaNumber,
          address: c.physicalAddress,
          guarantorName: c.guarantorName,
          guarantorPhone: c.guarantorPhone,
          guarantorRelation: c.guarantorRelation,
          guarantorIdNumber: c.guarantorNida,
          contract: c,
        });
      }
      setNotice({
        type: 'ok',
        text: t(
          `Faili kamili la KYC la ${c.employeeName} limepakuliwa (PDF).`,
          `Full KYC dossier for ${c.employeeName} downloaded.`
        ),
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : t('Imeshindwa kupakua faili la KYC.', 'Failed to export KYC dossier.'),
      });
    } finally {
      setExportingDossierKey(null);
    }
  };

  const handleDownloadApplicantDossier = async (appItem: JobApplicationRecord) => {
    setExportingDossierKey(`app-${appItem.id}`);
    try {
      const linkedCtr = appItem.linkedContractId
        ? contracts.find((c) => c.id === appItem.linkedContractId) || null
        : null;
      await downloadStaffKycDossierPdf({
        fullName: appItem.fullName,
        roleOrTitle: appItem.positionApplied,
        branchOrVenture: appItem.preferredLocation || 'AVALON',
        phone: appItem.phone,
        email: appItem.email,
        dob: appItem.dateOfBirth,
        idType: appItem.idType,
        idNumber: appItem.idNumber,
        region: appItem.regionDistrict,
        address: [appItem.physicalAddress, appItem.wardStreet].filter(Boolean).join(', '),
        avatarUrl: appItem.applicantPhotoDataUrl,
        idPhotoUrl: appItem.idPhotoDataUrl,
        certificatePhotoUrl: appItem.certificatePhotoDataUrl,
        guarantorName: appItem.guarantorName,
        guarantorPhone: appItem.guarantorPhone,
        guarantorRelation: appItem.guarantorRelationship,
        guarantorAddress: appItem.guarantorAddress,
        guarantorIdNumber: appItem.guarantorIdNumber,
        contract: linkedCtr,
      });
      setNotice({
        type: 'ok',
        text: t(
          `Faili kamili la KYC la ${appItem.fullName} limepakuliwa (PDF).`,
          `Full KYC dossier for ${appItem.fullName} downloaded.`
        ),
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : t('Imeshindwa kupakua faili la KYC.', 'Failed to export KYC dossier.'),
      });
    } finally {
      setExportingDossierKey(null);
    }
  };

  const openNewPermitModal = (presetCategory?: CompliancePermitCategory) => {
    setEditingPermitId(null);
    const cat = presetCategory || 'BUSINESS_LICENSE';
    const meta = PERMIT_CATEGORIES.find((c) => c.id === cat);
    setPermCategory(cat);
    setPermBizBranch(ventureSuggestions[0]?.name || 'AVALON Kuu');
    setPermTitle(meta ? (lang === 'sw' ? meta.sw : meta.en) : '');
    setPermNumber('');
    setPermIssuer(meta?.defaultIssuer || '');
    setPermHolderName('');
    setPermHolderPhone('');
    setPermIssueDate(new Date().toISOString().slice(0, 10));
    setPermExpiryDate(new Date(Date.now() + 180 * 86_400_000).toISOString().slice(0, 10));
    setPermAlertDays('30');
    setPermCostTzs('');
    setPermNotes('');
    setPermitFormOpen(true);
  };

  const openEditPermitModal = (p: CompliancePermitRecord) => {
    setEditingPermitId(p.id);
    setPermCategory(p.category);
    setPermBizBranch(p.businessOrBranchName);
    setPermTitle(p.title);
    setPermNumber(p.permitNumber);
    setPermIssuer(p.issuer);
    setPermHolderName(p.holderName);
    setPermHolderPhone(p.holderPhone);
    setPermIssueDate(p.issueDate);
    setPermExpiryDate(p.expiryDate);
    setPermAlertDays(String(p.alertDaysBefore || 30));
    setPermCostTzs(p.renewalCostTzs ? String(p.renewalCostTzs) : '');
    setPermNotes(p.notes);
    setPermitFormOpen(true);
  };

  const handleSavePermit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isOffline) {
      setNotice({
        type: 'err',
        text: t('Unganisha mtandao kuhifadhi kibali/pango.', 'Connect online to save permit/lease.'),
      });
      return;
    }
    setSavingPermit(true);
    try {
      const payload = {
        businessOrBranchName: permBizBranch.trim() || 'AVALON Kuu',
        category: permCategory,
        title: permTitle.trim(),
        permitNumber: permNumber.trim(),
        issuer: permIssuer.trim(),
        holderName: permHolderName.trim(),
        holderPhone: permHolderPhone.trim(),
        issueDate: permIssueDate.trim(),
        expiryDate: permExpiryDate.trim(),
        alertDaysBefore: Number(permAlertDays || 30),
        renewalCostTzs: Number(permCostTzs || 0),
        notes: permNotes.trim(),
      };
      const url = editingPermitId
        ? `/api/owner/compliance-permits/${editingPermitId}`
        : '/api/owner/compliance-permits';
      const res = await authFetch(url, {
        method: editingPermitId ? 'PATCH' : 'POST',
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        permit?: CompliancePermitRecord;
        error?: string;
      };
      if (!res.ok || !data.permit) {
        setNotice({
          type: 'err',
          text: data.error || t('Imeshindwa kuhifadhi kibali.', 'Failed to save permit.'),
        });
        return;
      }
      setPermitFormOpen(false);
      setNotice({
        type: 'ok',
        text: editingPermitId
          ? t(`Rekodi ya ${data.permit.title} imesasishwa.`, `${data.permit.title} updated.`)
          : t(`Kibali/Pango kipya (${data.permit.title}) kimehifadhiwa.`, `${data.permit.title} saved.`),
      });
      await loadContractsState();
    } finally {
      setSavingPermit(false);
    }
  };

  const handleDeletePermit = async (p: CompliancePermitRecord) => {
    const res = await authFetch(`/api/owner/compliance-permits/${p.id}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      setPermits((prev) => prev.filter((x) => x.id !== p.id));
      setNotice({
        type: 'ok',
        text: t(`${p.title} kimefutwa.`, `${p.title} deleted.`),
      });
    }
  };

  const handleSendPermitReminder = async (p: CompliancePermitRecord) => {
    if (!onSendDirectMessage) return;
    const recipient = p.holderPhone || user.phone || '';
    if (!recipient) {
      setNotice({
        type: 'err',
        text: t(
          'Weka namba ya simu ya mhusika au yako ili kutuma ukumbusho.',
          'Add a holder phone number or your profile phone to send reminders.'
        ),
      });
      return;
    }
    const meta = computePermitStatus(p.expiryDate, p.alertDaysBefore);
    const body = `KUMBUSHO LA AVALON: "${p.title}" (${p.businessOrBranchName}${
      p.permitNumber ? `, No: ${p.permitNumber}` : ''
    }) ${
      meta.daysRemaining <= 0
        ? `IMEKWISHA MUDA (${p.expiryDate}).`
        : `inaisha muda tarehe ${p.expiryDate} (zimebaki siku ${meta.daysRemaining}).`
    }${p.renewalCostTzs > 0 ? ` Gharama ya makadirio: ${formatTzs(p.renewalCostTzs)}.` : ''}`;
    const res = await onSendDirectMessage({
      channel: 'WHATSAPP',
      recipient,
      subject: `Ukumbusho wa Kibali/Pango: ${p.title}`,
      body,
      relatedEntityType: 'GENERAL',
      relatedEntityId: p.id,
      messageKind: 'GENERAL',
    });
    setNotice({
      type: res.ok ? 'ok' : 'err',
      text: res.ok
        ? t(`Ukumbusho wa WhatsApp umetumwa kwa ${recipient}.`, `WhatsApp reminder sent to ${recipient}.`)
        : res.notice || t('Imeshindwa kutuma ukumbusho.', 'Failed to send reminder.'),
    });
  };

  const handleUpdateContractSignaturesOrStatus = async (
    contract: EmploymentContract,
    patch: {
      ownerSignatureDataUrl?: string | null;
      employeeSignatureDataUrl?: string | null;
      status?: EmploymentContractStatus;
    }
  ) => {
    setSigningSaveBusy(true);
    try {
      const res = await authFetch(`/api/owner/contracts/${contract.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      const data = (await res.json().catch(() => ({}))) as {
        contract?: EmploymentContract;
        error?: string;
      };
      if (!res.ok || !data.contract) {
        setNotice({
          type: 'err',
          text: data.error || t('Imeshindwa kuhifadhi sahihi/hali.', 'Failed to update.'),
        });
        return;
      }
      setViewingContract(data.contract);
      setContracts((prev) =>
        prev.map((item) => (item.id === data.contract!.id ? data.contract! : item))
      );
      setNotice({
        type: 'ok',
        text: t(
          `Mkataba ${data.contract.contractNumber} umehifadhiwa (${CONTRACT_STATUS_LABELS[data.contract.status].sw}).`,
          `Contract ${data.contract.contractNumber} saved.`
        ),
      });
    } finally {
      setSigningSaveBusy(false);
    }
  };

  const handleDeleteContract = async (c: EmploymentContract) => {
    const res = await authFetch(`/api/owner/contracts/${c.id}`, { method: 'DELETE' });
    if (res.ok) {
      if (viewingContract?.id === c.id) setViewingContract(null);
      setNotice({
        type: 'ok',
        text: t(`Mkataba ${c.contractNumber} umefutwa.`, `Contract ${c.contractNumber} deleted.`),
      });
      await loadContractsState();
    }
  };

  const handleDownloadContractMedia = async (
    contract: EmploymentContract,
    format: ContractMediaFormat
  ) => {
    if (!template) return;
    setExportingFormat(`dl-${contract.id}-${format}`);
    try {
      const media = await generateEmploymentContractMedia({
        contract,
        template,
        lang,
        format,
      });
      triggerDownloadBlob(media.blob, media.fileName);
      setNotice({
        type: 'ok',
        text: t(
          `${format} ya mkataba ${contract.contractNumber} yenye Muhuri wa AVALON imepakuliwa.`,
          `Contract ${contract.contractNumber} ${format} downloaded.`
        ),
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Imeshindwa kutengeneza faili.',
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const handlePrintContract = async (contract: EmploymentContract) => {
    if (!template) return;
    setExportingFormat(`print-${contract.id}`);
    try {
      const pages = await renderContractPages({ contract, template, lang });
      const existing = document.getElementById('contract-print-container');
      if (existing) existing.remove();
      const container = document.createElement('div');
      container.id = 'contract-print-container';
      container.style.position = 'fixed';
      container.style.left = '-9999px';
      container.style.top = '0';
      container.style.width = '100%';
      pages.forEach((canvas) => {
        const img = document.createElement('img');
        img.src = canvas.toDataURL('image/jpeg', 0.92);
        container.appendChild(img);
      });
      document.body.appendChild(container);
      document.body.classList.add('printing-contract');
      const cleanup = () => {
        document.body.classList.remove('printing-contract');
        container.remove();
        window.removeEventListener('afterprint', cleanup);
      };
      window.addEventListener('afterprint', cleanup);
      window.setTimeout(() => {
        window.print();
        window.setTimeout(cleanup, 1500);
      }, 150);
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Imeshindwa kuandaa nakala ya kuprint.',
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleDownloadApplicantCvPdf = async (appRecord: JobApplicationRecord) => {
    setExportingCvPdfId(appRecord.id);
    try {
      const { blob, fileName } = await generateApplicantCvPdfBlob(appRecord, lang);
      triggerDownloadBlob(blob, fileName);
      setNotice({
        type: 'ok',
        text: t(
          `CV & Barua ya ${appRecord.fullName} (PDF) imepakuliwa.`,
          `CV & Application Letter PDF for ${appRecord.fullName} downloaded.`
        ),
      });
    } catch (err) {
      setNotice({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : t('Imeshindwa kutengeneza faili la CV (PDF).', 'Failed to generate CV PDF.'),
      });
    } finally {
      setExportingCvPdfId(null);
    }
  };

  const handleSendContractWhatsApp = async (
    contract: EmploymentContract,
    format: ContractMediaFormat
  ) => {
    if (!template || !onSendDirectMessage) return;
    if (!contract.employeePhone || contract.employeePhone.replace(/\D+/g, '').length < 9) {
      setNotice({
        type: 'err',
        text: t(
          'Weka namba sahihi ya simu ya mfanyakazi kwanza ili kutuma WhatsApp.',
          'Add a valid employee phone number before sending via WhatsApp.'
        ),
      });
      return;
    }
    setExportingFormat(`wa-${contract.id}-${format}`);
    try {
      const media = await generateEmploymentContractMedia({
        contract,
        template,
        lang,
        format,
      });
      const caption = [
        `*AVALON INVESTMENT · MKATABA WA AJIRA*`,
        `Namba: ${contract.contractNumber}`,
        `Mfanyakazi: ${contract.employeeName}`,
        `Kazi / Biashara: ${contract.ventureName} (${contract.jobTitle})`,
        `Mshahara: ${formatTzs(contract.monthlySalaryTzs)}/mwezi`,
        `Hali: ${CONTRACT_STATUS_LABELS[contract.status].sw}`,
        ``,
        `Tafadhali soma masharti ya ajira, utunzaji wa mali, makubaliano ya kufidia hasara na sheria za Tanzania yaliyoambatishwa pamoja na Muhuri Rasmi wa AVALON.`,
      ].join('\n');

      const res = await onSendDirectMessage({
        channel: 'WHATSAPP',
        recipient: contract.employeePhone,
        subject: `Mkataba wa Ajira · ${contract.contractNumber}`,
        body: caption,
        relatedEntityType: 'EMPLOYMENT_CONTRACT',
        relatedEntityId: contract.id,
        messageKind: 'GENERAL',
        mediaBase64: media.base64,
        mediaMimeType: media.mimeType,
        mediaFileName: media.fileName,
      });
      setNotice({ type: res.ok ? 'ok' : 'err', text: res.notice });
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Imeshindwa kutuma WhatsApp.',
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleSaveTemplate = async () => {
    if (!draftTpl) return;
    setSavingTpl(true);
    setNotice(null);
    try {
      const res = await authFetch('/api/owner/contracts/template', {
        method: 'PUT',
        body: JSON.stringify(draftTpl),
      });
      const data = (await res.json().catch(() => ({}))) as {
        template?: EmploymentContractTemplate;
        error?: string;
      };
      if (!res.ok || !data.template) {
        setNotice({
          type: 'err',
          text: data.error || t('Imeshindwa kuhifadhi muundo mkuu.', 'Failed to save template.'),
        });
        return;
      }
      setTemplate(data.template);
      setDraftTpl(data.template);
      setNotice({
        type: 'ok',
        text: t(
          'Muundo mkuu wa Mkataba wa Jumla umehifadhiwa.',
          'Master General Contract template saved.'
        ),
      });
    } finally {
      setSavingTpl(false);
    }
  };

  const handleResetTemplate = async () => {
    setSavingTpl(true);
    try {
      const res = await authFetch('/api/owner/contracts/template', {
        method: 'PUT',
        body: JSON.stringify({ resetToDefault: true }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        template?: EmploymentContractTemplate;
      };
      if (res.ok && data.template) {
        setTemplate(data.template);
        setDraftTpl(data.template);
        setNotice({
          type: 'ok',
          text: t(
            'Masharti ya msingi ya sheria za Tanzania yamerejeshwa.',
            'Default Tanzania legal clauses restored.'
          ),
        });
      }
    } finally {
      setSavingTpl(false);
    }
  };

  const openLogLossModal = (c: EmploymentContract) => {
    setLossModalContract(c);
    setLossTitle('');
    setLossCategory('CASH_SHORTAGE');
    setLossDate(new Date().toISOString().slice(0, 10));
    setLossAmount('');
    setLossAuditRef('');
    setLossDescription('');
    setLossRecoveryMode('SALARY_DEDUCTION');
    const suggested =
      c.monthlySalaryTzs > 0
        ? Math.round((c.monthlySalaryTzs * c.maxMonthlyDeductionPct) / 100)
        : 0;
    setLossMonthlyDeduction(suggested > 0 ? String(suggested) : '');
    setLossPoliceRb('');
    setLossCourtRef('');
    setLossLegalSummary('');
  };

  const handleCreateLossIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lossModalContract) return;
    setSavingLoss(true);
    setNotice(null);
    try {
      const res = await authFetch(
        `/api/owner/contracts/${lossModalContract.id}/incidents`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: lossTitle,
            category: lossCategory,
            incidentDate: lossDate,
            lossAmountTzs: Number(lossAmount || 0),
            auditRef: lossAuditRef,
            description: lossDescription,
            recoveryMode: lossRecoveryMode,
            monthlyDeductionTzs: Number(lossMonthlyDeduction || 0),
            policeRbNumber: lossPoliceRb,
            courtCaseRef: lossCourtRef,
            legalActionSummary: lossLegalSummary,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        incident?: ContractLossIncident;
        error?: string;
      };
      if (!res.ok || !data.incident) {
        setNotice({
          type: 'err',
          text: data.error || t('Imeshindwa kurekodi tukio la hasara.', 'Failed to log loss.'),
        });
        return;
      }
      setLossModalContract(null);
      setActiveTab('LOSS_LEDGER');
      setNotice({
        type: 'ok',
        text: t(
          `Tukio la hasara (${formatTzs(data.incident.lossAmountTzs)}) limerekodiwa dhidi ya ${data.incident.employeeName}.`,
          `Loss incident recorded for ${data.incident.employeeName}.`
        ),
      });
      await loadContractsState();
    } finally {
      setSavingLoss(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentModalIncident) return;
    setSavingPayment(true);
    try {
      const res = await authFetch(
        `/api/owner/contracts/incidents/${paymentModalIncident.id}/payments`,
        {
          method: 'POST',
          body: JSON.stringify({
            amountTzs: Number(payAmount || 0),
            method: payMethod,
            periodLabel: payPeriod,
            note: payNote,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        incident?: ContractLossIncident;
        error?: string;
      };
      if (!res.ok || !data.incident) {
        setNotice({
          type: 'err',
          text: data.error || t('Imeshindwa kurekodi makato.', 'Failed to record deduction.'),
        });
        return;
      }
      setPaymentModalIncident(null);
      setNotice({
        type: 'ok',
        text: t(
          `Makato/malipo yamehifadhiwa. Salio lililobaki: ${formatTzs(data.incident.remainingBalanceTzs)}.`,
          `Deduction recorded. Remaining: ${formatTzs(data.incident.remainingBalanceTzs)}.`
        ),
      });
      await loadContractsState();
    } finally {
      setSavingPayment(false);
    }
  };

  const handleSaveLegalUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!legalModalIncident) return;
    setSavingLegalUpdate(true);
    try {
      const res = await authFetch(
        `/api/owner/contracts/incidents/${legalModalIncident.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            status: editLossStatus,
            policeRbNumber: editPoliceRb,
            courtCaseRef: editCourtRef,
            legalActionSummary: editLegalNote,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        incident?: ContractLossIncident;
        error?: string;
      };
      if (!res.ok || !data.incident) {
        setNotice({
          type: 'err',
          text: data.error || t('Imeshindwa kusasisha hatua za sheria.', 'Failed to update.'),
        });
        return;
      }
      setLegalModalIncident(null);
      setNotice({
        type: 'ok',
        text: t(
          'Kumbukumbu za Polisi / Mahakama zimesasishwa.',
          'Police / Court case details updated.'
        ),
      });
      await loadContractsState();
    } finally {
      setSavingLegalUpdate(false);
    }
  };

  if (user.role !== 'OWNER') {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
        <Scale className="w-8 h-8 text-slate-400 mx-auto mb-3" />
        <p className="text-sm font-semibold text-slate-800">
          {t(
            'Ukurasa huu wa Mikataba ya Ajira na Sheria ni kwa matumizi ya Owner pekee.',
            'This Employment Contracts & Legal Registry workspace is restricted to the Owner.'
          )}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Executive Header */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>{template?.companyLegalName || 'AVALON INVESTMENT'}</span>
            <span aria-hidden="true">·</span>
            <span>{t('Sheria za Tanzania (ELRA Cap. 366 & Penal Code Cap. 16)', 'Tanzania Employment & Penal Law')}</span>
            <span aria-hidden="true">·</span>
            <span>{t('Owner Pekee', 'Owner Exclusive')}</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            {t(
              'Mkataba wa Jumla wa Ajira, Fidia ya Mshahara & Sheria',
              'Master Employment Contracts & Liability Ledger'
            )}
          </h1>
          <p className="text-sm text-slate-600 max-w-3xl leading-relaxed">
            {t(
              'Ajiri mfanyakazi kwa biashara au mradi wowote unaoanzisha, hifadhi makubaliano ya kufidia hasara kwa mshahara (ELRA s. 28) na hatua za Polisi/Mahakama, saini mubashara au tuma PDF/PNG yenye Muhuri wa AVALON.',
              'Issue legally structured contracts for any venture, record written salary-deduction consent for verified loss, track repayments or Tanzania Police/Court escalations, and export sealed PDF/PNG copies.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={openNewContractForm}
            className="min-h-[42px] px-4 py-2 rounded-lg bg-[#071942] hover:bg-[#0c265f] text-amber-300 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>{t('Ajiri / Andaa Mkataba Mpya', 'New Employment Contract')}</span>
          </button>
        </div>
      </div>

      {notice && notice.type === 'ok' && (
        <SuccessNoticeBanner
          message={notice.text}
          onDismiss={() => setNotice(null)}
        />
      )}

      {notice && notice.type === 'err' && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs sm:text-sm font-medium text-rose-800 flex items-center justify-between gap-3"
        >
          <span className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="break-words">{notice.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label={t('Funga taarifa ya kosa', 'Dismiss error notice')}
            className="p-1.5 rounded-lg text-rose-700 hover:bg-rose-100 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Clean Single-Elevation KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">{t('Mikataba Hai', 'Active Contracts')}</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {kpiSummary.activeCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {kpiSummary.pendingCount} {t('inasubiri sahihi', 'awaiting signature')}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">{t('Mishahara / Mwezi', 'Active Monthly Payroll')}</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900 tabular-nums">
            {formatTzs(kpiSummary.activePayrollTzs, true)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {t('Wafanyakazi waliosaini', 'Signed contracts')}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">{t('Hasara Isiyolipwa', 'Unrecovered Loss')}</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-rose-700 tabular-nums">
            {formatTzs(kpiSummary.totalLossRemainingTzs, true)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {incidents.length} {t('matukio yote', 'total incidents')}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">{t('Kesi za Kisheria', 'Police / Court Cases')}</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {kpiSummary.legalCasesCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {t('Polisi RB / CMA / Mahakama', 'Active legal files')}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 col-span-2 lg:col-span-1">
          <div className="text-xs text-slate-500">{t('Ukomo wa Makato', 'Default Salary Cap')}</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {template?.defaultMaxMonthlyDeductionPct ?? 33}%
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {t('Kwa mwezi (ELRA Cap. 366)', 'Monthly limit (ELRA Cap. 366)')}
          </div>
        </div>
      </div>

      {/* Functional Segmented Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
          {(
            [
              {
                id: 'CONTRACTS' as const,
                label: t(`Mikataba ya Wafanyakazi (${contracts.length})`, `Contracts (${contracts.length})`),
                Icon: FileCheck2,
              },
              {
                id: 'APPLICATIONS' as const,
                label:
                  kpiSummary.pendingAppsCount > 0
                    ? t(
                        `Maombi ya Kazi (${applications.length}) · ${kpiSummary.pendingAppsCount} Mapya`,
                        `Applications (${applications.length}) · ${kpiSummary.pendingAppsCount} New`
                      )
                    : t(`Maombi ya Kazi (${applications.length})`, `Job Applications (${applications.length})`),
                Icon: Briefcase,
              },
              {
                id: 'PERMITS' as const,
                label:
                  kpiSummary.permitsAlertsCount > 0
                    ? t(
                        `Vibali & Pango (${permits.length}) · ${kpiSummary.permitsAlertsCount} Tahadhari`,
                        `Permits & Leases (${permits.length}) · ${kpiSummary.permitsAlertsCount} Alerts`
                      )
                    : t(`Vibali, Leseni & Pango (${permits.length})`, `Permits & Leases (${permits.length})`),
                Icon: ShieldCheck,
              },
              {
                id: 'TEMPLATE' as const,
                label: t('Muundo Mkuu wa Mkataba', 'Master Contract Template'),
                Icon: Scale,
              },
              {
                id: 'LOSS_LEDGER' as const,
                label: t(`Hasara, Makato & Sheria (${incidents.length})`, `Loss & Legal Ledger (${incidents.length})`),
                Icon: Gavel,
              },
            ]
          ).map((tabItem) => {
            const Icon = tabItem.Icon;
            const active = activeTab === tabItem.id;
            return (
              <button
                key={tabItem.id}
                type="button"
                onClick={() => setActiveTab(tabItem.id)}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tabItem.label}</span>
              </button>
            );
          })}
        </div>

        {activeTab === 'CONTRACTS' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('Tafuta jina, NIDA, kazi...', 'Search name, NIDA, venture...')}
                className="min-h-[38px] pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 w-56 focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'ALL' | EmploymentContractStatus)
              }
              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              <option value="ALL">{t('Hali Zote', 'All Statuses')}</option>
              <option value="ACTIVE">{t('Hai (Active)', 'Active')}</option>
              <option value="PENDING_SIGNATURE">{t('Inasubiri Sahihi', 'Pending Signature')}</option>
              <option value="LEGAL_ACTION">{t('Kesi ya Kisheria', 'Legal Action')}</option>
              <option value="SUSPENDED">{t('Imesimamishwa', 'Suspended')}</option>
              <option value="TERMINATED">{t('Imesitishwa', 'Terminated')}</option>
            </select>
          </div>
        )}

        {activeTab === 'APPLICATIONS' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={appSearchQuery}
                onChange={(e) => setAppSearchQuery(e.target.value)}
                placeholder={t('Tafuta mwombaji, ujuzi, ID, mdhamini...', 'Search applicant, skills, ID, guarantor...')}
                className="min-h-[38px] pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 w-64 focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>
            <select
              value={appStatusFilter}
              onChange={(e) =>
                setAppStatusFilter(e.target.value as 'ALL' | JobApplicationStatus)
              }
              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              <option value="ALL">{t('Maombi Yote', 'All Applications')}</option>
              <option value="PENDING">{t('Mapya (Pending)', 'Pending')}</option>
              <option value="SHORTLISTED">{t('Orodha Fupi', 'Shortlisted')}</option>
              <option value="INTERVIEW_CALLED">{t('Walioitwa Usaili', 'Interview Called')}</option>
              <option value="HIRED">{t('Walioajiriwa', 'Hired')}</option>
              <option value="REJECTED">{t('Yaliyokataliwa', 'Rejected')}</option>
            </select>
          </div>
        )}
      </div>

      {/* Pending Applications Alert Strip when viewing other tabs */}
      {activeTab !== 'APPLICATIONS' && kpiSummary.pendingAppsCount > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-amber-950 font-medium">
            <Briefcase className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              {t(
                `Kuna maombi mapya ${kpiSummary.pendingAppsCount} ya kazi yaliyotumwa kutoka nje (na picha, ID & mdhamini) yanasubiri uamuzi wako.`,
                `${kpiSummary.pendingAppsCount} new public job applications are awaiting your review.`
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('APPLICATIONS')}
            className="px-3.5 py-1.5 rounded-lg bg-[#071942] text-amber-300 font-bold cursor-pointer whitespace-nowrap shrink-0"
          >
            {t('Fungua Maombi ya Kazi', 'Review Applications')}
          </button>
        </div>
      )}

      {/* TAB 1: CONTRACTS REGISTRY */}
      {activeTab === 'CONTRACTS' && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {loading ? (
            <div className="p-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{t('Inapakia mikataba...', 'Loading employment contracts...')}</span>
            </div>
          ) : filteredContracts.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <FileText className="w-9 h-9 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-900">
                {t(
                  'Bado hujaandaa mkataba wa mfanyakazi.',
                  'No employment contracts created yet.'
                )}
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                {t(
                  'Bonyeza kitufe hapo chini kuandaa mkataba wa jumla kwa mfanyakazi wa tawi, duka, mradi mpya au kazi yoyote unayoianzisha — ukiwa na kifungu cha fidia ya mshahara na hatua za kisheria Tanzania.',
                  'Create your first general employment contract for any branch, shop, or newly launched venture with salary loss recovery and Tanzania legal protection.'
                )}
              </p>
              <button
                type="button"
                onClick={openNewContractForm}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-[#071942] text-amber-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{t('Andaa Mkataba wa Kwanza', 'Create First Contract')}</span>
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                    <th className="py-3 px-4">{t('Kumbukumbu & Mfanyakazi', 'Reference & Employee')}</th>
                    <th className="py-3 px-4">{t('Kazi / Biashara & Cheo', 'Venture & Role')}</th>
                    <th className="py-3 px-4 text-right">{t('Mshahara / Mwezi', 'Monthly Salary')}</th>
                    <th className="py-3 px-4">{t('Makato & Sahihi', 'Consent & Signatures')}</th>
                    <th className="py-3 px-4">{t('Hali', 'Status')}</th>
                    <th className="py-3 px-4 text-right">{t('Vitendo', 'Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredContracts.map((c) => {
                    const stMeta = CONTRACT_STATUS_LABELS[c.status];
                    const openLoss = incidents
                      .filter((inc) => inc.contractId === c.id)
                      .reduce((sum, inc) => sum + Number(inc.remainingBalanceTzs || 0), 0);
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-4 align-top">
                          <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                            {c.contractNumber} · {c.startDate}
                          </div>
                          <div className="font-semibold text-slate-900 mt-0.5">{c.employeeName}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {c.employeePhone || '-'}
                            {c.nidaNumber ? ` · NIDA: ${c.nidaNumber}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top">
                          <div className="font-semibold text-slate-900">{c.ventureName}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {c.jobTitle} · {c.ventureCategory}
                          </div>
                          {c.guarantorName && (
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {t('Mdhamini', 'Guarantor')}: {c.guarantorName} ({c.guarantorPhone || '-'})
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right align-top">
                          <div className="font-mono font-bold text-slate-900 tabular-nums">
                            {formatTzs(c.monthlySalaryTzs)}
                          </div>
                          {openLoss > 0 && (
                            <div className="font-mono text-[11px] text-rose-700 tabular-nums mt-0.5">
                              {t('Deni la hasara', 'Loss bal')}: {formatTzs(openLoss)}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top text-[11px] text-slate-600">
                          <div>
                            {c.deductionConsent
                              ? `${t('Makato max', 'Max deduction')}: ${c.maxMonthlyDeductionPct}%`
                              : t('Hakuna ridhaa ya makato', 'No deduction clause')}
                          </div>
                          <div className="mt-0.5">
                            {t('Owner', 'Owner')}: {c.ownerSignatureDataUrl ? t('Imesainiwa', 'Signed') : t('Bado', 'Pending')}
                            {' · '}
                            {t('Mfanyakazi', 'Staff')}: {c.employeeSignatureDataUrl ? t('Amesaini', 'Signed') : t('Bado', 'Pending')}
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top">
                          <span className={`font-semibold ${stMeta.cls}`}>
                            {lang === 'sw' ? stMeta.sw : stMeta.en}
                          </span>
                        </td>
                        <td className="py-3 px-4 align-top">
                          <div className="flex items-center justify-end gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => setViewingContract(c)}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>{t('Fungua / Saini', 'Open / Sign')}</span>
                            </button>
                            <button
                              type="button"
                              disabled={exportingFormat === `dl-${c.id}-PDF`}
                              onClick={() => void handleDownloadContractMedia(c, 'PDF')}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              title={t('Pakua PDF yenye Muhuri', 'Download Sealed PDF')}
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>PDF</span>
                            </button>
                            <button
                              type="button"
                              disabled={exportingDossierKey === `ctr-${c.id}`}
                              onClick={() => void handleDownloadContractDossier(c)}
                              className="px-2.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-900 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-60"
                              title={t('Pakua Faili Kamili la KYC (Picha, ID, Cheti & Mdhamini)', 'Download Full KYC Dossier')}
                            >
                              <FileBadge2 className="w-3.5 h-3.5" />
                              <span>{exportingDossierKey === `ctr-${c.id}` ? '...' : t('Faili KYC', 'KYC PDF')}</span>
                            </button>
                            <button
                              type="button"
                              disabled={exportingFormat === `wa-${c.id}-PDF`}
                              onClick={() => void handleSendContractWhatsApp(c, 'PDF')}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              title={t('Tuma PDF kwa WhatsApp', 'Send PDF via WhatsApp')}
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>WhatsApp</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openLogLossModal(c)}
                              className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            >
                              <AlertTriangle className="w-3.5 h-3.5" />
                              <span>{t('Hasara', 'Log Loss')}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditContractForm(c)}
                              className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer"
                              aria-label={t('Hariri', 'Edit')}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 1B: PUBLIC JOB APPLICATIONS INBOX */}
      {activeTab === 'APPLICATIONS' && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {loading ? (
            <div className="p-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{t('Inapakia maombi ya kazi...', 'Loading job applications...')}</span>
            </div>
          ) : filteredApplications.length === 0 ? (
            <div className="p-10 text-center space-y-2.5">
              <Briefcase className="w-9 h-9 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-900">
                {applications.length === 0
                  ? t(
                      'Hakuna maombi ya kazi yaliyotumwa bado kutoka ukurasa wa nje.',
                      'No public job applications submitted yet.'
                    )
                  : t('Hakuna maombi yanayolingana na utafutaji huu.', 'No matching applications found.')}
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                {t(
                  'Watu wakijaza Sanduku la Kuomba Kazi kwenye ukurasa wa nje (pamoja na picha, NIDA/Mpiga Kura, ujuzi, anwani na mdhamini), maombi yote yatatokea hapa mara moja.',
                  'When candidates submit the Job Application Box on the public landing page, all profiles, IDs, photos, and guarantors appear here immediately.'
                )}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                    <th className="py-3 px-4">{t('Mwombaji & Makazi', 'Applicant & Address')}</th>
                    <th className="py-3 px-4">{t('Nafasi, Elimu & Ujuzi', 'Role & Skills')}</th>
                    <th className="py-3 px-4">{t('Tathmini / CV', 'Readiness / CV')}</th>
                    <th className="py-3 px-4">{t('Kitambulisho & Picha', 'Official ID & Photo')}</th>
                    <th className="py-3 px-4">{t('Mdhamini (Guarantor)', 'Guarantor')}</th>
                    <th className="py-3 px-4">{t('Hali', 'Status')}</th>
                    <th className="py-3 px-4 text-right">{t('Uamuzi wa Owner', 'Owner Decision')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredApplications.map((appItem) => {
                    const stMeta = JOB_APP_STATUS_LABELS[appItem.status];
                    const readiness = evaluateJobApplicationReadiness(appItem);
                    const qaCount = Array.isArray(appItem.screeningAnswers)
                      ? appItem.screeningAnswers.filter((a) => (a.answer || '').trim().length > 0).length
                      : 0;
                    const hasLetter = Boolean((appItem.applicationLetterBody || '').trim());
                    return (
                      <tr key={appItem.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-4 align-top">
                          <div className="flex items-start gap-3">
                            {appItem.applicantPhotoDataUrl ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setZoomedAppImage({
                                    title: `${appItem.fullName} (${t('Picha ya Mwombaji', 'Applicant Photo')})`,
                                    url: appItem.applicantPhotoDataUrl,
                                  })
                                }
                                className="w-11 h-11 rounded-lg border border-slate-200 overflow-hidden shrink-0 cursor-pointer hover:ring-2 hover:ring-amber-400"
                              >
                                <img
                                  src={appItem.applicantPhotoDataUrl}
                                  alt={appItem.fullName}
                                  className="w-full h-full object-cover"
                                />
                              </button>
                            ) : (
                              <div className="w-11 h-11 rounded-lg bg-slate-100 border border-slate-200 shrink-0" />
                            )}
                            <div className="min-w-0">
                              <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                                {appItem.referenceCode} · {appItem.createdAt.slice(0, 10)}
                              </div>
                              <div className="font-semibold text-slate-900 mt-0.5">
                                {appItem.fullName}
                              </div>
                              <div className="font-mono text-[11px] text-slate-700 tabular-nums">
                                {appItem.phone}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {appItem.regionDistrict}
                                {appItem.wardStreet ? ` · ${appItem.wardStreet}` : ''}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-4 align-top max-w-xs">
                          <div className="font-semibold text-slate-900">{appItem.positionApplied}</div>
                          <div className="text-[11px] text-slate-600 mt-0.5">
                            {appItem.preferredLocation || '-'} · {appItem.educationLevel || '-'}
                          </div>
                          <p className="text-[11px] text-slate-500 mt-1 line-clamp-2">
                            {appItem.skillsSummary}
                          </p>
                        </td>

                        <td className="py-3 px-4 align-top whitespace-nowrap">
                          <div className="flex items-baseline gap-1.5">
                            <span className={`font-mono font-bold text-sm tabular-nums ${readiness.cls}`}>
                              {readiness.score}%
                            </span>
                            <span className={`text-[11px] font-semibold ${readiness.cls}`}>
                              {lang === 'sw'
                                ? readiness.verdict === 'STRONG'
                                  ? 'Mzuri Sana'
                                  : readiness.verdict === 'REVIEW'
                                    ? 'Wa Kati'
                                    : 'Hafifu'
                                : readiness.labelEn}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                            {hasLetter ? t('Barua S.L.P. 0', 'Letter ready') : t('Bila barua', 'No letter')} ·{' '}
                            {qaCount} {t('maswali', 'Q&A')}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setViewingApplication(appItem);
                              setAppDossierTab('CV');
                              setAppOwnerNoteDraft(appItem.ownerNotes || '');
                            }}
                            className="mt-1.5 text-[11px] font-semibold text-[#071942] hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5 text-amber-600" />
                            <span>{t('CV / Barua', 'CV / Letter')}</span>
                          </button>
                        </td>

                        <td className="py-3 px-4 align-top">
                          <div className="font-semibold text-slate-800">
                            {ID_TYPE_LABELS[appItem.idType] || appItem.idType}
                          </div>
                          <div className="font-mono text-[11px] text-slate-600 tabular-nums mt-0.5">
                            {appItem.idNumber}
                          </div>
                          {appItem.idPhotoDataUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setZoomedAppImage({
                                  title: `${appItem.fullName} (${ID_TYPE_LABELS[appItem.idType] || appItem.idType}: ${appItem.idNumber})`,
                                  url: appItem.idPhotoDataUrl,
                                })
                              }
                              className="mt-1.5 text-[11px] font-semibold text-[#071942] hover:underline inline-flex items-center gap-1 cursor-pointer"
                            >
                              <FileBadge2 className="w-3.5 h-3.5 text-amber-600" />
                              <span>{t('Tazama Picha ya ID', 'View ID Photo')}</span>
                            </button>
                          )}
                        </td>

                        <td className="py-3 px-4 align-top">
                          <div className="font-semibold text-slate-900">{appItem.guarantorName}</div>
                          <div className="font-mono text-[11px] text-slate-600 tabular-nums">
                            {appItem.guarantorPhone}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {appItem.guarantorRelationship}
                            {appItem.guarantorOccupation ? ` · ${appItem.guarantorOccupation}` : ''}
                          </div>
                        </td>

                        <td className="py-3 px-4 align-top">
                          <div className={`font-semibold ${stMeta.cls}`}>
                            {lang === 'sw' ? stMeta.sw : stMeta.en}
                          </div>
                          {appItem.status === 'INTERVIEW_CALLED' && appItem.interviewDate && (
                            <div className="text-[11px] text-emerald-700 font-mono mt-0.5 tabular-nums">
                              {appItem.interviewDate} {appItem.interviewTime}
                            </div>
                          )}
                          {appItem.status === 'HIRED' && appItem.linkedContractId && (
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {t('Mkataba umeandaliwa', 'Contract drafted')}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-4 align-top">
                          <div className="flex items-center justify-end gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => {
                                setViewingApplication(appItem);
                                setAppDossierTab('CV');
                                setAppOwnerNoteDraft(appItem.ownerNotes || '');
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>{t('Kagua', 'Inspect')}</span>
                            </button>
                            <button
                              type="button"
                              disabled={exportingCvPdfId === appItem.id}
                              onClick={() => void handleDownloadApplicantCvPdf(appItem)}
                              title={t('Pakua CV & Barua (PDF)', 'Download CV & Letter PDF')}
                              className="px-2 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                            >
                              {exportingCvPdfId === appItem.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Download className="w-3.5 h-3.5" />
                              )}
                              <span className="sr-only sm:not-sr-only">PDF</span>
                            </button>
                            <button
                              type="button"
                              disabled={exportingDossierKey === `app-${appItem.id}`}
                              onClick={() => void handleDownloadApplicantDossier(appItem)}
                              title={t('Pakua Faili Kamili la KYC (Passport, ID, Cheti & Mdhamini)', 'Download Full KYC Dossier PDF')}
                              className="px-2 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-900 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                            >
                              <FileBadge2 className="w-3.5 h-3.5" />
                              <span className="sr-only sm:not-sr-only">
                                {exportingDossierKey === `app-${appItem.id}` ? '...' : 'KYC'}
                              </span>
                            </button>
                            {appItem.status !== 'HIRED' && (
                              <button
                                type="button"
                                onClick={() => handleOpenInterviewModal(appItem)}
                                className="px-2.5 py-1.5 rounded-lg bg-[#071942] hover:bg-[#0d2763] text-amber-300 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <Calendar className="w-3.5 h-3.5" />
                                <span>{t('Muite Usaili', 'Invite')}</span>
                              </button>
                            )}
                            {appItem.status !== 'REJECTED' && appItem.status !== 'HIRED' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectModalApp(appItem);
                                  setRejectReasonInput(appItem.rejectionReason || '');
                                  setRejectSendPoliteNotice(false);
                                }}
                                className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <UserX className="w-3.5 h-3.5" />
                                <span>{t('Kataa', 'Reject')}</span>
                              </button>
                            )}
                            {!appItem.linkedStaffUserId && (
                              <button
                                type="button"
                                onClick={() => handleOpenHireStaffModal(appItem)}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                                title={t('Ajiri na Unda Akaunti ya Mfanyakazi moja kwa moja na picha & KYC zake zote', 'Hire & Create Staff Account with all KYC automatically')}
                              >
                                <UserPlus className="w-3.5 h-3.5" />
                                <span>{t('Ajiri + Akaunti', 'Hire + Login')}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openContractFromApplication(appItem)}
                              className="px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                              title={t('Andaa Mkataba wa Ajira', 'Draft Employment Contract')}
                            >
                              <FileCheck2 className="w-3.5 h-3.5" />
                              <span>{t('Mkataba', 'Contract')}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 2: MASTER CONTRACT TEMPLATE EDITOR */}
      {activeTab === 'TEMPLATE' && draftTpl && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                {t(
                  'Muundo Mkuu wa Mkataba wa Jumla (Universal Master Agreement)',
                  'Universal Master Employment Contract Template'
                )}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {t(
                  'Mabadiliko hapa yataingizwa moja kwa moja kwenye kila mkataba mpya wa mfanyakazi wa kazi yoyote.',
                  'Every new employment contract across any business or project inherits these master terms and your saved signature.'
                )}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={savingTpl}
                onClick={() => void handleResetTemplate()}
                className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{t('Rejesha Masharti ya Sheria', 'Restore Legal Defaults')}</span>
              </button>
              <button
                type="button"
                disabled={savingTpl}
                onClick={() => void handleSaveTemplate()}
                className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#071942] hover:bg-[#0c265f] text-amber-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingTpl ? t('Inahifadhi...', 'Saving...') : t('Hifadhi Muundo Mkuu', 'Save Master Template')}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">{t('Jina la Kampuni / Mwajiri', 'Employer Legal Name')}</span>
              <input
                type="text"
                value={draftTpl.companyLegalName}
                onChange={(e) =>
                  setDraftTpl({ ...draftTpl, companyLegalName: e.target.value })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">{t('Cheo cha Mwakilishi (Owner)', 'Employer Representative Title')}</span>
              <input
                type="text"
                value={draftTpl.employerRepresentativeTitle}
                onChange={(e) =>
                  setDraftTpl({ ...draftTpl, employerRepresentativeTitle: e.target.value })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">{t('Mji wa Mamlaka ya Kisheria', 'Legal Jurisdiction City')}</span>
              <input
                type="text"
                value={draftTpl.jurisdictionCity}
                onChange={(e) =>
                  setDraftTpl({ ...draftTpl, jurisdictionCity: e.target.value })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">{t('Muda wa Majaribio (Miezi)', 'Default Probation (Months)')}</span>
              <input
                type="number"
                min={0}
                max={12}
                value={draftTpl.defaultProbationMonths}
                onChange={(e) =>
                  setDraftTpl({
                    ...draftTpl,
                    defaultProbationMonths: Number(e.target.value || 0),
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">{t('Notisi ya Kusitisha (Siku)', 'Default Notice (Days)')}</span>
              <input
                type="number"
                min={1}
                max={90}
                value={draftTpl.defaultNoticeDays}
                onChange={(e) =>
                  setDraftTpl({
                    ...draftTpl,
                    defaultNoticeDays: Number(e.target.value || 28),
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">{t('Kikomo cha Makato ya Mshahara (%)', 'Max Monthly Deduction (%)')}</span>
              <input
                type="number"
                min={5}
                max={100}
                value={draftTpl.defaultMaxMonthlyDeductionPct}
                onChange={(e) =>
                  setDraftTpl({
                    ...draftTpl,
                    defaultMaxMonthlyDeductionPct: Number(e.target.value || 33),
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono tabular-nums"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-2">
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-slate-700">{t('Utangulizi wa Sheria za Tanzania (Kiswahili)', 'Tanzania Governing Law Intro (Swahili)')}</span>
              <textarea
                rows={4}
                value={draftTpl.governingLawTextSw}
                onChange={(e) =>
                  setDraftTpl({ ...draftTpl, governingLawTextSw: e.target.value })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 leading-relaxed"
              />
            </label>

            <SignaturePad
              label={t('Sahihi Chaguomsingi ya Owner (Itajazwa Kiotomatiki)', 'Default Owner Signature (Auto-Applied to New Contracts)')}
              value={draftTpl.defaultEmployerSignatureDataUrl}
              onChange={(sig) =>
                setDraftTpl({ ...draftTpl, defaultEmployerSignatureDataUrl: sig })
              }
              clearLabel={t('Futa Sahihi', 'Clear')}
              hintText={t(
                'Chora sahihi yako mara moja hapa na uhifadhi ili mikataba mipya itoke tayari ina sahihi yako na muhuri wa AVALON.',
                'Draw once and save so newly drafted contracts automatically carry your signature.'
              )}
            />
          </div>

          {/* Clauses Editor */}
          <div className="space-y-4 pt-3 border-t border-slate-200">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold text-sm text-slate-900">
                {t('Vifungu vya Mkataba (Clauses)', 'Contract Clauses')}
              </h3>
              <button
                type="button"
                onClick={() =>
                  setDraftTpl({
                    ...draftTpl,
                    clauses: [
                      ...draftTpl.clauses,
                      {
                        id: `cl-${Date.now()}`,
                        number: String(draftTpl.clauses.length + 1),
                        titleSw: 'Kifungu Kipya',
                        titleEn: 'Additional Clause',
                        bodySw: '',
                        bodyEn: '',
                      },
                    ],
                  })
                }
                className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('Ongeza Kifungu', 'Add Clause')}</span>
              </button>
            </div>

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl">
              {draftTpl.clauses.map((cl, idx) => (
                <div key={cl.id} className="p-4 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 flex-1">
                      <span className="font-mono font-bold text-slate-500 w-7">#{cl.number}</span>
                      <input
                        type="text"
                        value={cl.titleSw}
                        onChange={(e) => {
                          const next = [...draftTpl.clauses];
                          next[idx] = { ...cl, titleSw: e.target.value };
                          setDraftTpl({ ...draftTpl, clauses: next });
                        }}
                        className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 font-semibold text-slate-900"
                      />
                    </div>
                    {draftTpl.clauses.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setDraftTpl({
                            ...draftTpl,
                            clauses: draftTpl.clauses.filter((_, i) => i !== idx),
                          })
                        }
                        className="p-1.5 text-slate-400 hover:text-rose-700 cursor-pointer"
                        aria-label={t('Ondoa Kifungu', 'Remove Clause')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <textarea
                    rows={3}
                    value={cl.bodySw}
                    onChange={(e) => {
                      const next = [...draftTpl.clauses];
                      next[idx] = { ...cl, bodySw: e.target.value };
                      setDraftTpl({ ...draftTpl, clauses: next });
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-800 leading-relaxed"
                  />
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* TAB 3: LOSS RECOVERY, SALARY DEDUCTIONS & LEGAL ACTION LEDGER */}
      {activeTab === 'LOSS_LEDGER' && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {incidents.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Gavel className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-900">
                {t('Hakuna tukio la hasara lililorekodiwa.', 'No loss incidents logged.')}
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {t(
                  'Endapo mfanyakazi atasababisha upotevu wa fedha, float, stoki au mali, bonyeza "Hasara" kwenye mkataba wake kuanza makato ya mshahara au kufungua jalada la Polisi/Mahakama.',
                  'When an employee causes a verified cash, float, stock, or asset loss, click Log Loss on their contract to schedule salary deductions or track legal escalation.'
                )}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                    <th className="py-3 px-4">{t('Tukio & Mfanyakazi', 'Incident & Employee')}</th>
                    <th className="py-3 px-4 text-right">{t('Hasara Halisi', 'Total Loss')}</th>
                    <th className="py-3 px-4 text-right">{t('Imelipwa / Makato', 'Recovered')}</th>
                    <th className="py-3 px-4 text-right">{t('Salio Baki', 'Remaining')}</th>
                    <th className="py-3 px-4">{t('Hatua & Sheria', 'Recovery & Legal')}</th>
                    <th className="py-3 px-4 text-right">{t('Vitendo', 'Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {incidents.map((inc) => {
                    const st = LOSS_STATUS_LABELS[inc.status];
                    const cat = LOSS_CATEGORIES.find((x) => x.id === inc.category);
                    return (
                      <tr key={inc.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 align-top">
                          <div className="font-mono text-[11px] text-slate-500">
                            {inc.incidentDate} · {inc.contractNumber}
                          </div>
                          <div className="font-semibold text-slate-900 mt-0.5">{inc.title}</div>
                          <div className="text-[11px] text-slate-600 mt-0.5">
                            {inc.employeeName} · {inc.ventureName} · {cat ? (lang === 'sw' ? cat.sw : cat.en) : inc.category}
                          </div>
                          {inc.description && (
                            <p className="text-[11px] text-slate-500 mt-1 max-w-md">{inc.description}</p>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right align-top font-mono font-bold text-slate-900 tabular-nums">
                          {formatTzs(inc.lossAmountTzs)}
                        </td>
                        <td className="py-3 px-4 text-right align-top font-mono font-semibold text-emerald-700 tabular-nums">
                          {formatTzs(inc.recoveredAmountTzs)}
                          <div className="text-[10px] text-slate-400 font-sans">
                            {inc.payments.length} {t('awamu', 'entries')}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right align-top font-mono font-bold text-rose-700 tabular-nums">
                          {formatTzs(inc.remainingBalanceTzs)}
                        </td>
                        <td className="py-3 px-4 align-top text-[11px] space-y-0.5">
                          <div className={`font-semibold ${st.cls}`}>
                            {lang === 'sw' ? st.sw : st.en}
                          </div>
                          {inc.monthlyDeductionTzs > 0 && inc.remainingBalanceTzs > 0 && (
                            <div className="text-slate-600 font-mono tabular-nums">
                              {t('Makato/mwezi', 'Monthly')}: {formatTzs(inc.monthlyDeductionTzs)}
                            </div>
                          )}
                          {(inc.policeRbNumber || inc.courtCaseRef) && (
                            <div className="text-rose-700 font-mono">
                              {inc.policeRbNumber ? `RB: ${inc.policeRbNumber}` : ''}
                              {inc.policeRbNumber && inc.courtCaseRef ? ' · ' : ''}
                              {inc.courtCaseRef ? `Case: ${inc.courtCaseRef}` : ''}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top">
                          <div className="flex items-center justify-end gap-1.5 flex-wrap">
                            {inc.remainingBalanceTzs > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPaymentModalIncident(inc);
                                  setPayAmount(
                                    String(
                                      Math.min(
                                        inc.remainingBalanceTzs,
                                        inc.monthlyDeductionTzs || inc.remainingBalanceTzs
                                      )
                                    )
                                  );
                                  setPayMethod('SALARY_DEDUCTION');
                                  setPayPeriod(new Date().toISOString().slice(0, 7));
                                  setPayNote('');
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-[#071942] hover:bg-[#0c265f] text-amber-300 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <Wallet className="w-3.5 h-3.5" />
                                <span>{t('Kata Mshahara / Lipa', 'Record Deduction')}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setLegalModalIncident(inc);
                                setEditLossStatus(inc.status);
                                setEditPoliceRb(inc.policeRbNumber);
                                setEditCourtRef(inc.courtCaseRef);
                                setEditLegalNote(inc.legalActionSummary);
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            >
                              <Gavel className="w-3.5 h-3.5" />
                              <span>{t('Polisi / Sheria', 'Legal / RB')}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 4: COMPLIANCE PERMITS, BUSINESS LICENSES & RENT LEASES VAULT */}
      {activeTab === 'PERMITS' && (
        <section className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-1">
              <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
                <span>
                  {t(
                    'Kabati la Leseni, Vibali (TMDA / DLDM / BRELA / TRA) & Kodi za Pango',
                    'Business Licenses, Permits (TMDA / DLDM / BRELA / TRA) & Rent Leases Vault'
                  )}
                </span>
              </h2>
              <p className="text-xs text-slate-500">
                {t(
                  'Fuatilia tarehe ya kuisha muda kwa leseni za halmashauri, vibali vya duka la dawa (ADDO), vyeti vya wafanyakazi, mikataba ya fremu na TRA ili usipigwe faini ghafla.',
                  'Track expiration dates across business licenses, DLDM/ADDO permits, staff certificates, shop rent leases, and TRA obligations.'
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => openNewPermitModal()}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#071942] hover:bg-[#0c265f] text-amber-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>{t('Sajili Kibali / Leseni / Pango', 'Add Permit / License / Lease')}</span>
            </button>
          </div>

          {/* Summary Strip + Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() => setPermitFilter('EXPIRED')}
              className={`text-left rounded-xl border p-4 cursor-pointer transition-colors ${
                permitFilter === 'EXPIRED'
                  ? 'border-rose-400 bg-rose-50'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="text-xs font-semibold text-rose-700 flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4" />
                <span>{t('Zimekwisha Muda (EXPIRED)', 'Expired')}</span>
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-rose-800 tabular-nums">
                {kpiSummary.permitsExpiredCount}
              </div>
            </button>
            <button
              type="button"
              onClick={() => setPermitFilter('EXPIRING_SOON')}
              className={`text-left rounded-xl border p-4 cursor-pointer transition-colors ${
                permitFilter === 'EXPIRING_SOON'
                  ? 'border-amber-400 bg-amber-50'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="text-xs font-semibold text-amber-700 flex items-center gap-1.5">
                <Clock className="w-4 h-4" />
                <span>{t('Zinakaribia Kuisha Muda', 'Expiring Soon')}</span>
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-amber-800 tabular-nums">
                {kpiSummary.permitsSoonCount}
              </div>
            </button>
            <button
              type="button"
              onClick={() => setPermitFilter('ALL')}
              className={`text-left rounded-xl border p-4 cursor-pointer transition-colors ${
                permitFilter === 'ALL'
                  ? 'border-royal-700 bg-slate-50'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="text-xs font-semibold text-slate-600 flex items-center gap-1.5">
                <Building2 className="w-4 h-4" />
                <span>{t('Rekodi Zote Zilizohifadhiwa', 'Total Stored Permits')}</span>
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {permits.length}
              </div>
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={permitSearch}
                  onChange={(e) => setPermitSearch(e.target.value)}
                  placeholder={t('Tafuta leseni, DLDM, pango, duka...', 'Search license, DLDM, rent, branch...')}
                  className="min-h-[36px] pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 w-64"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-slate-500 font-medium">{t('Ongeza haraka:', 'Quick add:')}</span>
                {(
                  [
                    { id: 'TMDA_ADDO_DLDM' as const, label: 'TMDA / DLDM' },
                    { id: 'BUSINESS_LICENSE' as const, label: t('Leseni ya Biashara', 'Biz License') },
                    { id: 'RENT_LEASE' as const, label: t('Kodi ya Pango', 'Rent Lease') },
                    { id: 'STAFF_CERTIFICATE' as const, label: t('Cheti cha Mhudumu', 'Staff Cert') },
                  ]
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => openNewPermitModal(preset.id)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-amber-50 hover:border-amber-300 font-semibold text-slate-700 cursor-pointer"
                  >
                    + {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredPermits.length === 0 ? (
              <div className="p-10 text-center space-y-2.5">
                <ShieldCheck className="w-9 h-9 text-slate-300 mx-auto" />
                <div className="text-sm font-semibold text-slate-900">
                  {permits.length === 0
                    ? t('Bado hujarekodi leseni, vibali au kodi za pango.', 'No permits or rent leases recorded yet.')
                    : t('Hakuna rekodi zinazolingana na kichujio hiki.', 'No records match this filter.')}
                </div>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  {t(
                    'Weka Leseni ya Halmashauri, Kibali cha TMDA/ADDO cha Duka la Dawa, Vyeti vya Wahudumu, TRA na Mikataba ya Fremu ili upate tahadhari mapema siku 30 kabla ya kuisha.',
                    'Add municipal licenses, TMDA/ADDO pharmacy permits, staff certificates, TRA and rent leases for 30-day early alerts.'
                  )}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold">
                      <th className="py-3 px-4">{t('Kibali / Leseni & Duka', 'Permit / License & Unit')}</th>
                      <th className="py-3 px-4">{t('Mamlaka & Namba', 'Issuer & Number')}</th>
                      <th className="py-3 px-4">{t('Mhusika / Mwenye Nyumba', 'Holder / Landlord')}</th>
                      <th className="py-3 px-4">{t('Muda wa Kuisha', 'Expiry Countdown')}</th>
                      <th className="py-3 px-4 text-right">{t('Gharama Makadirio', 'Est. Renewal')}</th>
                      <th className="py-3 px-4 text-right">{t('Vitendo', 'Actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPermits.map(({ permit, meta }) => {
                      const catMeta = PERMIT_CATEGORIES.find((c) => c.id === permit.category);
                      return (
                        <tr key={permit.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4 align-top">
                            <div className="text-[11px] font-semibold text-amber-800">
                              {catMeta ? (lang === 'sw' ? catMeta.sw : catMeta.en) : permit.category}
                            </div>
                            <div className="font-bold text-slate-900 mt-0.5">{permit.title}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {permit.businessOrBranchName}
                            </div>
                          </td>
                          <td className="py-3 px-4 align-top">
                            <div className="font-semibold text-slate-800">{permit.issuer || '-'}</div>
                            {permit.permitNumber && (
                              <div className="font-mono text-[11px] text-slate-600 mt-0.5">
                                No: {permit.permitNumber}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 align-top">
                            <div className="font-medium text-slate-800">{permit.holderName || '-'}</div>
                            {permit.holderPhone && (
                              <div className="font-mono text-[11px] text-slate-500 tabular-nums mt-0.5">
                                {permit.holderPhone}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 align-top">
                            <div className="font-mono font-semibold text-slate-900 tabular-nums">
                              {permit.expiryDate}
                            </div>
                            <div
                              className={`text-[11px] font-bold mt-0.5 tabular-nums ${
                                meta.status === 'EXPIRED'
                                  ? 'text-rose-700'
                                  : meta.status === 'EXPIRING_SOON'
                                  ? 'text-amber-700'
                                  : 'text-emerald-700'
                              }`}
                            >
                              {meta.daysRemaining <= 0
                                ? t(
                                    `IMEKWISHA (${Math.abs(meta.daysRemaining)} siku zimepita)`,
                                    `EXPIRED (${Math.abs(meta.daysRemaining)}d ago)`
                                  )
                                : t(`Zimebaki siku ${meta.daysRemaining}`, `${meta.daysRemaining}d left`)}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right align-top font-mono font-semibold text-slate-900 tabular-nums">
                            {permit.renewalCostTzs > 0 ? formatTzs(permit.renewalCostTzs) : '—'}
                          </td>
                          <td className="py-3 px-4 align-top">
                            <div className="flex items-center justify-end gap-1.5 flex-wrap">
                              {onSendDirectMessage && (
                                <button
                                  type="button"
                                  onClick={() => void handleSendPermitReminder(permit)}
                                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                  title={t('Tuma Ukumbusho kwa WhatsApp', 'Send WhatsApp Reminder')}
                                >
                                  <MessageCircle className="w-3.5 h-3.5" />
                                  <span>{t('Kumbusha', 'Remind')}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openEditPermitModal(permit)}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>{t('Hariri / Ongeza Muda', 'Edit / Renew')}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeletePermit(permit)}
                                className="p-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700 cursor-pointer"
                                aria-label={t('Futa kibali', 'Delete permit')}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {/* MODAL 1: CREATE / EDIT CONTRACT */}
      {formOpen && (
        <div
          className="fixed inset-0 z-[110] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
          onClick={() => setFormOpen(false)}
        >
          <div
            className="w-full max-w-3xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#071942] text-white px-5 py-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display font-bold text-base text-amber-300">
                  {editingContractId
                    ? t('Hariri Mkataba wa Ajira', 'Edit Employment Contract')
                    : t('Andaa Mkataba wa Jumla wa Mfanyakazi', 'Draft General Employment Contract')}
                </h2>
                <p className="text-[11px] text-blue-100/80">
                  {t(
                    'Inafaa kwa biashara iliyopo au kazi/mradi wowote mpya unaoanzisha.',
                    'Works for any existing branch/store or any brand-new venture you launch.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveContract(e)} className="p-5 space-y-4 overflow-y-auto text-xs">
              {!editingContractId && staffAccounts.length > 0 && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span className="font-semibold text-slate-700">
                    {t('Jaza haraka kutoka wafanyakazi waliopo (Hiari):', 'Prefill from existing staff (Optional):')}
                  </span>
                  <select
                    value={selectedStaffId}
                    onChange={(e) => handleSelectStaffPrefill(e.target.value)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 font-medium"
                  >
                    <option value="">{t('-- Mfanyakazi Mpya Kabisa --', '-- Brand New Hire --')}</option>
                    {staffAccounts
                      .filter((s) => s.role !== 'OWNER')
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.role} · {s.branchName || s.businessName || 'AVALON'})
                        </option>
                      ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Jina Kamili la Mfanyakazi *', 'Employee Full Name *')}</span>
                  <input
                    required
                    type="text"
                    value={employeeName}
                    onChange={(e) => setEmployeeName(e.target.value)}
                    placeholder="Mfano: Neema Joseph Mwakyusa"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Namba ya Simu (WhatsApp/SMS) *', 'Phone Number *')}</span>
                  <input
                    required
                    type="text"
                    value={employeePhone}
                    onChange={(e) => setEmployeePhone(e.target.value)}
                    placeholder="07XX XXX XXX"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Namba ya NIDA / Kitambulisho', 'National ID (NIDA)')}</span>
                  <input
                    type="text"
                    value={nidaNumber}
                    onChange={(e) => setNidaNumber(e.target.value)}
                    placeholder="19990613-XXXXX-XXXXX-XX"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Makazi / Anwani ya Nyumbani', 'Physical Address')}</span>
                  <input
                    type="text"
                    value={physicalAddress}
                    onChange={(e) => setPhysicalAddress(e.target.value)}
                    placeholder="Mtaa, Kata, Wilaya"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Sekta / Aina ya Kazi *', 'Venture Category *')}</span>
                  <input
                    required
                    list="avalon-venture-cats"
                    value={ventureCategory}
                    onChange={(e) => setVentureCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                  />
                  <datalist id="avalon-venture-cats">
                    <option value="Wakala wa Fedha" />
                    <option value="Duka / Biashara POS" />
                    <option value="Wi-Fi Hotspot" />
                    <option value="Usafirishaji / Bodaboda / Delivery" />
                    <option value="Ujenzi / Mradi Mpya" />
                    <option value="Kilimo / Mifugo" />
                  </datalist>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Jina la Kazi / Biashara / Mradi *', 'Specific Venture / Project Name *')}</span>
                  <input
                    required
                    list="avalon-venture-names"
                    value={ventureName}
                    onChange={(e) => setVentureName(e.target.value)}
                    placeholder="Andika biashara au mradi mpya..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                  />
                  <datalist id="avalon-venture-names">
                    {ventureSuggestions.map((v) => (
                      <option key={`${v.category}-${v.name}`} value={v.name} />
                    ))}
                  </datalist>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Cheo / Nafasi ya Kazi *', 'Job Title *')}</span>
                  <input
                    required
                    type="text"
                    value={jobTitle}
                    onChange={(e) => setJobTitle(e.target.value)}
                    placeholder="Mfano: Wakala / Keshia / Dereva"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Mshahara (TZS/Mwezi) *', 'Monthly Salary (TZS) *')}</span>
                  <input
                    required
                    type="number"
                    min={0}
                    value={monthlySalaryTzs}
                    onChange={(e) => setMonthlySalaryTzs(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Aina ya Mkataba', 'Contract Type')}</span>
                  <select
                    value={contractType}
                    onChange={(e) => setContractType(e.target.value as EmploymentContractType)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                  >
                    <option value="PERMANENT">{t('Wa Kudumu', 'Permanent')}</option>
                    <option value="FIXED_TERM">{t('Muda Maalum', 'Fixed Term')}</option>
                    <option value="PROBATION">{t('Majaribio', 'Probation')}</option>
                    <option value="TASK_BASED">{t('Kazi / Mradi Maalum', 'Task-Based')}</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Tarehe ya Kuanza', 'Start Date')}</span>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Kikomo cha Makato (%)', 'Max Deduction %')}</span>
                  <input
                    type="number"
                    min={5}
                    max={100}
                    value={maxMonthlyDeductionPct}
                    onChange={(e) => setMaxMonthlyDeductionPct(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono tabular-nums"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Jina la Mdhamini (Guarantor)', 'Guarantor Name')}</span>
                  <input
                    type="text"
                    value={guarantorName}
                    onChange={(e) => setGuarantorName(e.target.value)}
                    placeholder="Mzazi / Mlezi / Mdhamini"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Simu ya Mdhamini', 'Guarantor Phone')}</span>
                  <input
                    type="text"
                    value={guarantorPhone}
                    onChange={(e) => setGuarantorPhone(e.target.value)}
                    placeholder="07XX XXX XXX"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('NIDA / Uhusiano wa Mdhamini', 'Guarantor NIDA / Relation')}</span>
                  <input
                    type="text"
                    value={guarantorNida}
                    onChange={(e) => setGuarantorNida(e.target.value)}
                    placeholder="NIDA au Mzazi / Kaka"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                  />
                </label>
              </div>

              <label className="flex items-center gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deductionConsent}
                  onChange={(e) => setDeductionConsent(e.target.checked)}
                  className="w-4 h-4 accent-[#071942]"
                />
                <span className="font-medium">
                  {t(
                    'Weka kifungu cha lazima cha ridhaa ya kufidia hasara kupitia mshahara (ELRA Cap. 366 s. 28) na haki ya kuchukua hatua za Polisi / Mahakama.',
                    'Include mandatory written loss recovery via salary deduction (ELRA Cap. 366 s. 28) & Police/Court escalation clauses.'
                  )}
                </span>
              </label>

              <label className="space-y-1 block">
                <span className="font-semibold text-slate-700">{t('Masharti Maalum ya Ziada (Hiari)', 'Additional Custom Terms (Optional)')}</span>
                <textarea
                  rows={2}
                  value={customTerms}
                  onChange={(e) => setCustomTerms(e.target.value)}
                  placeholder={t(
                    'Mfano: Muda wa kufungua ofisi ni saa 2:00 asubuhi, marufuku kuacha duka bila ruhusa...',
                    'Optional job-specific hours, targets, or asset custody notes...'
                  )}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
                <SignaturePad
                  label={t('Sahihi ya Owner (Mwajiri)', 'Owner Signature')}
                  value={formOwnerSig}
                  onChange={setFormOwnerSig}
                  clearLabel={t('Futa', 'Clear')}
                  hintText={t('Chora sahihi ya Owner.', 'Draw Owner signature.')}
                />
                <SignaturePad
                  label={t('Sahihi ya Mfanyakazi (Kama yupo sasa)', 'Employee Signature (If present)')}
                  value={formEmpSig}
                  onChange={setFormEmpSig}
                  clearLabel={t('Futa', 'Clear')}
                  hintText={t('Mfanyakazi anaweza kusaini hapa sasa au baadaye.', 'Employee can sign now or later.')}
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-200 text-slate-700 font-semibold cursor-pointer"
                >
                  {t('Ghairi', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingContract}
                  className="min-h-[40px] px-5 py-2 rounded-lg bg-[#071942] hover:bg-[#0c265f] text-amber-300 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>{savingContract ? t('Inahifadhi...', 'Saving...') : t('Hifadhi Mkataba', 'Save Contract')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: OFFICIAL SEALED CONTRACT VIEW, LIVE SIGNATURE & WHATSAPP / PDF / PNG */}
      {viewingContract && template && (
        <div
          className="fixed inset-0 z-[115] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
          onClick={() => setViewingContract(null)}
        >
          <div
            className="w-full max-w-4xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden max-h-[93vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#071942] text-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-mono text-[11px] text-amber-300">
                  {viewingContract.contractNumber} · {CONTRACT_STATUS_LABELS[viewingContract.status].sw}
                </div>
                <h2 className="font-display font-bold text-base text-white">
                  {viewingContract.employeeName} — {viewingContract.ventureName} ({viewingContract.jobTitle})
                </h2>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={exportingFormat !== null}
                  onClick={() => void handleDownloadContractMedia(viewingContract, 'PDF')}
                  className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#071942] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t('Pakua PDF', 'Download PDF')}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingFormat !== null}
                  onClick={() => void handleDownloadContractMedia(viewingContract, 'PNG')}
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>{t('Pakua PNG', 'Download PNG')}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingFormat !== null}
                  onClick={() => void handlePrintContract(viewingContract)}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{t('Print (A4)', 'Print (A4)')}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingFormat !== null}
                  onClick={() => void handleSendContractWhatsApp(viewingContract, 'PDF')}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>{t('WhatsApp PDF', 'WhatsApp PDF')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewingContract(null)}
                  className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 sm:p-6 overflow-y-auto space-y-6 text-xs bg-slate-50">
              {/* Printable Official Legal Paper */}
              <div className="bg-white border border-slate-300 rounded-xl p-6 sm:p-8 space-y-5 shadow-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b-2 border-[#071942]">
                  <div>
                    <div className="font-display text-xl font-extrabold text-[#071942]">
                      {template.companyLegalName}
                    </div>
                    <div className="text-xs font-semibold text-amber-700 mt-0.5">
                      {t(
                        'MKATABA WA JUMLA WA AJIRA, UAMINIFU NA DHAMANA YA KAZI',
                        'GENERAL EMPLOYMENT & LOSS INDEMNITY AGREEMENT'
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      {template.jurisdictionCity} · Kumb: {viewingContract.contractNumber} · Tarehe: {viewingContract.startDate}
                    </div>
                  </div>
                  <AvalonOfficialSeal variant="gold_navy" size={96} />
                </div>

                {/* Particulars Table */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-4">
                  <div>
                    <div className="text-[11px] text-slate-500">{t('MWAJIRI (OWNER)', 'EMPLOYER')}</div>
                    <div className="font-semibold text-slate-900">{template.companyLegalName}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">{t('KAZI / BIASHARA / MRADI', 'VENTURE / PROJECT')}</div>
                    <div className="font-semibold text-slate-900">
                      {viewingContract.ventureName} ({viewingContract.jobTitle})
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">{t('MFANYAKAZI', 'EMPLOYEE')}</div>
                    <div className="font-semibold text-slate-900">
                      {viewingContract.employeeName} · {viewingContract.employeePhone}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">{t('NIDA & MAKAZI', 'NIDA & ADDRESS')}</div>
                    <div className="font-semibold text-slate-900">
                      {viewingContract.nidaNumber || '-'} · {viewingContract.physicalAddress || '-'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">{t('MSHAHARA WA MWEZI', 'MONTHLY SALARY')}</div>
                    <div className="font-mono font-bold text-slate-900 tabular-nums">
                      {formatTzs(viewingContract.monthlySalaryTzs)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">{t('MDHAMINI & UKOMO WA MAKATO', 'GUARANTOR & CAP')}</div>
                    <div className="font-semibold text-slate-900">
                      {viewingContract.guarantorName || '-'} ({viewingContract.guarantorPhone || '-'}) · Max {viewingContract.maxMonthlyDeductionPct}%/mwezi
                    </div>
                  </div>
                </div>

                <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 leading-relaxed">
                  {lang === 'sw' ? template.governingLawTextSw : template.governingLawTextEn}
                </div>

                {/* Clauses */}
                <div className="space-y-4">
                  {viewingContract.clausesSnapshot.map((cl) => (
                    <div key={cl.id} className="space-y-1">
                      <h3 className="font-bold text-sm text-[#071942]">
                        {t('KIFUNGU', 'CLAUSE')} {cl.number}: {lang === 'sw' ? cl.titleSw : cl.titleEn}
                      </h3>
                      <p className="text-slate-700 leading-relaxed">
                        {lang === 'sw' ? cl.bodySw : cl.bodyEn}
                      </p>
                    </div>
                  ))}
                  {viewingContract.customTerms && (
                    <div className="space-y-1">
                      <h3 className="font-bold text-sm text-[#071942]">
                        {t('MASHARTI MAALUM YA KAZI HII', 'SPECIAL ASSIGNMENT TERMS')}
                      </h3>
                      <p className="text-slate-700 leading-relaxed">{viewingContract.customTerms}</p>
                    </div>
                  )}
                </div>

                {/* Live Signature Capture Row */}
                <div className="pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-5">
                  <SignaturePad
                    label={t('Sahihi ya Owner (Mwajiri)', 'Owner Signature')}
                    value={viewingContract.ownerSignatureDataUrl}
                    onChange={(sig) =>
                      void handleUpdateContractSignaturesOrStatus(viewingContract, {
                        ownerSignatureDataUrl: sig,
                      })
                    }
                    clearLabel={t('Futa', 'Clear')}
                    hintText={
                      viewingContract.ownerSignedAt
                        ? `${t('Imesainiwa', 'Signed')}: ${viewingContract.ownerSignedAt.slice(0, 10)}`
                        : t('Chora sahihi ya Owner hapa.', 'Sign here as Owner.')
                    }
                  />
                  <SignaturePad
                    label={t('Sahihi ya Mfanyakazi', 'Employee Signature')}
                    value={viewingContract.employeeSignatureDataUrl}
                    onChange={(sig) =>
                      void handleUpdateContractSignaturesOrStatus(viewingContract, {
                        employeeSignatureDataUrl: sig,
                      })
                    }
                    clearLabel={t('Futa', 'Clear')}
                    hintText={
                      viewingContract.employeeSignedAt
                        ? `${t('Amesaini', 'Signed')}: ${viewingContract.employeeSignedAt.slice(0, 10)}`
                        : t(
                            'Mpe mfanyakazi asaini kwenye skrini ili mkataba uwe HAI moja kwa moja.',
                            'Have the employee sign here to activate the contract immediately.'
                          )
                    }
                  />
                </div>
              </div>

              {/* Status Controls */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-700">{t('Badili Hali ya Mkataba:', 'Update Contract Status:')}</span>
                  {(['ACTIVE', 'PENDING_SIGNATURE', 'SUSPENDED', 'LEGAL_ACTION', 'TERMINATED'] as const).map(
                    (st) => (
                      <button
                        key={st}
                        type="button"
                        disabled={signingSaveBusy}
                        onClick={() =>
                          void handleUpdateContractSignaturesOrStatus(viewingContract, { status: st })
                        }
                        className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                          viewingContract.status === st
                            ? 'bg-[#071942] text-amber-300 border-[#071942]'
                            : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                        }`}
                      >
                        {CONTRACT_STATUS_LABELS[st].sw}
                      </button>
                    )
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handleDeleteContract(viewingContract)}
                  className="px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t('Futa Mkataba', 'Delete')}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: LOG LOSS / LEGAL ESCALATION INCIDENT */}
      {lossModalContract && (
        <div
          className="fixed inset-0 z-[120] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
          onClick={() => setLossModalContract(null)}
        >
          <div
            className="w-full max-w-xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-rose-900 text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h2 className="font-display font-bold text-base">
                  {t('Rekodi Hasara / Makato ya Mshahara / Sheria', 'Log Loss / Salary Recovery / Legal Action')}
                </h2>
                <p className="text-[11px] text-rose-100">
                  {lossModalContract.employeeName} · {lossModalContract.contractNumber} ·{' '}
                  {t('Mshahara', 'Salary')}: {formatTzs(lossModalContract.monthlySalaryTzs)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLossModalContract(null)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateLossIncident(e)} className="p-5 space-y-3.5 overflow-y-auto text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Aina ya Hasara', 'Loss Category')}</span>
                  <select
                    value={lossCategory}
                    onChange={(e) =>
                      setLossCategory(e.target.value as ContractLossIncident['category'])
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                  >
                    {LOSS_CATEGORIES.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {lang === 'sw' ? cat.sw : cat.en}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Tarehe ya Tukio', 'Incident Date')}</span>
                  <input
                    type="date"
                    value={lossDate}
                    onChange={(e) => setLossDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono"
                  />
                </label>
              </div>

              <label className="space-y-1 block">
                <span className="font-semibold text-slate-700">{t('Kichwa cha Tukio la Hasara *', 'Loss Summary Title *')}</span>
                <input
                  required
                  type="text"
                  value={lossTitle}
                  onChange={(e) => setLossTitle(e.target.value)}
                  placeholder="Mfano: Upungufu wa Cash Vault baada ya kufunga zamu"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Kiasi cha Hasara (TZS) *', 'Total Loss (TZS) *')}</span>
                  <input
                    required
                    type="number"
                    min={100}
                    value={lossAmount}
                    onChange={(e) => setLossAmount(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Kumbukumbu ya Ukaguzi (Audit Ref)', 'Audit / Shift Reference')}</span>
                  <input
                    type="text"
                    value={lossAuditRef}
                    onChange={(e) => setLossAuditRef(e.target.value)}
                    placeholder="Mfano: SHF-2026-12-28"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Hatua ya Urejeshaji', 'Recovery Mode')}</span>
                  <select
                    value={lossRecoveryMode}
                    onChange={(e) => setLossRecoveryMode(e.target.value as ContractRecoveryMode)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                  >
                    <option value="SALARY_DEDUCTION">{t('Makato Kutoka Kwenye Mshahara', 'Salary Deduction')}</option>
                    <option value="HYBRID">{t('Makato ya Mshahara + Malipo Taslimu', 'Salary Deduction + Direct Pay')}</option>
                    <option value="DIRECT_REPAYMENT">{t('Marejesho ya Moja kwa Moja', 'Direct Repayment')}</option>
                    <option value="POLICE_AND_COURT">{t('Peleka Polisi / Mahakama (Tanzania)', 'Escalate to Police / Court')}</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">
                    {t(`Makato/Mwezi (Kikomo ${lossModalContract.maxMonthlyDeductionPct}%)`, 'Monthly Deduction (TZS)')}
                  </span>
                  <input
                    type="number"
                    min={0}
                    value={lossMonthlyDeduction}
                    onChange={(e) => setLossMonthlyDeduction(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono tabular-nums"
                  />
                </label>
              </div>

              {lossRecoveryMode === 'POLICE_AND_COURT' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-rose-50 border border-rose-200">
                  <label className="space-y-1">
                    <span className="font-semibold text-rose-900">{t('Namba ya RB ya Polisi', 'Police RB Number')}</span>
                    <input
                      type="text"
                      value={lossPoliceRb}
                      onChange={(e) => setLossPoliceRb(e.target.value)}
                      placeholder="Mfano: DSM/RB/4421/2026"
                      className="w-full px-3 py-2 rounded-lg border border-rose-300 bg-white text-slate-900 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-rose-900">{t('Namba ya Shauri (CMA / Mahakama)', 'Court / CMA Case Ref')}</span>
                    <input
                      type="text"
                      value={lossCourtRef}
                      onChange={(e) => setLossCourtRef(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-rose-300 bg-white text-slate-900 font-mono"
                    />
                  </label>
                </div>
              )}

              <label className="space-y-1 block">
                <span className="font-semibold text-slate-700">{t('Maelezo & Ushahidi', 'Description & Evidence')}</span>
                <textarea
                  rows={3}
                  value={lossDescription}
                  onChange={(e) => setLossDescription(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                />
              </label>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setLossModalContract(null)}
                  className="min-h-[38px] px-4 py-2 rounded-lg border border-slate-200 text-slate-700 font-semibold cursor-pointer"
                >
                  {t('Ghairi', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingLoss}
                  className="min-h-[38px] px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <UserCheck className="w-4 h-4" />
                  <span>{savingLoss ? t('Inahifadhi...', 'Saving...') : t('Hifadhi Tukio la Hasara', 'Record Loss Incident')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: RECORD SALARY DEDUCTION OR REPAYMENT */}
      {paymentModalIncident && (
        <div
          className="fixed inset-0 z-[120] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPaymentModalIncident(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#071942] text-white px-5 py-3.5 flex items-center justify-between">
              <div className="font-bold text-sm text-amber-300">
                {t('Rekodi Makato ya Mshahara / Malipo', 'Record Salary Deduction / Payment')}
              </div>
              <button
                type="button"
                onClick={() => setPaymentModalIncident(null)}
                className="w-7 h-7 rounded-lg bg-white/10 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleRecordPayment(e)} className="p-5 space-y-3.5 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="font-semibold text-slate-900">{paymentModalIncident.employeeName}</div>
                <div className="text-slate-600 mt-0.5">{paymentModalIncident.title}</div>
                <div className="font-mono font-bold text-rose-700 mt-1 tabular-nums">
                  {t('Salio lililobaki', 'Remaining Balance')}: {formatTzs(paymentModalIncident.remainingBalanceTzs)}
                </div>
              </div>
              <label className="space-y-1 block">
                <span className="font-semibold text-slate-700">{t('Kiasi Kilichokatwa / Lipwa (TZS)', 'Amount Recovered (TZS)')}</span>
                <input
                  required
                  type="number"
                  min={100}
                  max={paymentModalIncident.remainingBalanceTzs}
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900 tabular-nums"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Njia', 'Method')}</span>
                  <select
                    value={payMethod}
                    onChange={(e) =>
                      setPayMethod(
                        e.target.value as 'SALARY_DEDUCTION' | 'CASH_REPAYMENT' | 'MOBILE_MONEY'
                      )
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                  >
                    <option value="SALARY_DEDUCTION">{t('Makato ya Mshahara', 'Salary Deduction')}</option>
                    <option value="CASH_REPAYMENT">{t('Taslimu', 'Cash')}</option>
                    <option value="MOBILE_MONEY">{t('Simu / Benki', 'Mobile / Bank')}</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Mwezi / Kipindi', 'Pay Period')}</span>
                  <input
                    type="month"
                    value={payPeriod}
                    onChange={(e) => setPayPeriod(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                  />
                </label>
              </div>
              <label className="space-y-1 block">
                <span className="font-semibold text-slate-700">{t('Maelezo', 'Note')}</span>
                <input
                  type="text"
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                  placeholder="Mfano: Makato ya awamu ya kwanza mshahara wa Desemba"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPaymentModalIncident(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 font-semibold cursor-pointer"
                >
                  {t('Ghairi', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingPayment}
                  className="px-4 py-2 rounded-lg bg-[#071942] text-amber-300 font-semibold cursor-pointer"
                >
                  {savingPayment ? t('Inahifadhi...', 'Saving...') : t('Thibitisha Makato', 'Confirm Recovery')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 5: LEGAL / POLICE RB / COURT ESCALATION UPDATE */}
      {legalModalIncident && (
        <div
          className="fixed inset-0 z-[120] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLegalModalIncident(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
              <div className="font-bold text-sm text-amber-300">
                {t('Kumbukumbu za Vyombo vya Sheria (Polisi / Mahakama)', 'Tanzania Legal & Police Escalation')}
              </div>
              <button
                type="button"
                onClick={() => setLegalModalIncident(null)}
                className="w-7 h-7 rounded-lg bg-white/10 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveLegalUpdate(e)} className="p-5 space-y-3.5 text-xs">
              <label className="space-y-1 block">
                <span className="font-semibold text-slate-700">{t('Hali ya Shauri', 'Case Status')}</span>
                <select
                  value={editLossStatus}
                  onChange={(e) => setEditLossStatus(e.target.value as ContractLossStatus)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                >
                  <option value="OPEN">{t('Wazi', 'Open')}</option>
                  <option value="DEDUCTING_SALARY">{t('Makato ya Mshahara', 'Deducting Salary')}</option>
                  <option value="LEGAL_ESCALATED">{t('Limepelekwa Polisi / Mahakama', 'Escalated to Police / Court')}</option>
                  <option value="SETTLED">{t('Limefungwa / Limelipwa', 'Settled')}</option>
                </select>
              </label>
              <label className="space-y-1 block">
                <span className="font-semibold text-slate-700">{t('Namba ya RB ya Polisi', 'Police RB Number')}</span>
                <input
                  type="text"
                  value={editPoliceRb}
                  onChange={(e) => setEditPoliceRb(e.target.value)}
                  placeholder="Mfano: DSM/RB/4421/2026"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                />
              </label>
              <label className="space-y-1 block">
                <span className="font-semibold text-slate-700">{t('Namba ya Kesi (CMA / Mahakama)', 'Court / CMA Reference')}</span>
                <input
                  type="text"
                  value={editCourtRef}
                  onChange={(e) => setEditCourtRef(e.target.value)}
                  placeholder="Mfano: CMA/DSM/2026/..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                />
              </label>
              <label className="space-y-1 block">
                <span className="font-semibold text-slate-700">{t('Muhtasari wa Hatua za Kisheria', 'Legal Action Notes')}</span>
                <textarea
                  rows={3}
                  value={editLegalNote}
                  onChange={(e) => setEditLegalNote(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLegalModalIncident(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 font-semibold cursor-pointer"
                >
                  {t('Ghairi', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingLegalUpdate}
                  className="px-4 py-2 rounded-lg bg-[#071942] text-amber-300 font-semibold cursor-pointer"
                >
                  {savingLegalUpdate ? t('Inahifadhi...', 'Saving...') : t('Hifadhi Taarifa', 'Save Legal Details')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 6: JOB APPLICATION FULL DOSSIER (AUTO CV, LETTER S.L.P. 0, Q&A, ID, GUARANTOR) */}
      {viewingApplication &&
        (() => {
          const readiness = evaluateJobApplicationReadiness(viewingApplication);
          const sectorId = (viewingApplication.screeningSector ||
            detectScreeningSector(viewingApplication.positionApplied)) as ScreeningSectorId;
          const sectorLabel =
            SCREENING_SECTOR_LABELS[sectorId]?.[lang] ||
            SCREENING_SECTOR_LABELS.GENERAL[lang];
          const answersList = Array.isArray(viewingApplication.screeningAnswers)
            ? viewingApplication.screeningAnswers
            : [];
          const letterBody = (viewingApplication.applicationLetterBody || '').trim();
          const letterSubject =
            (viewingApplication.applicationLetterSubject || '').trim() ||
            `Maombi ya Nafasi ya ${viewingApplication.positionApplied}`;
          const poBoxDisplay = viewingApplication.poBoxAddressed || AVALON_TEMP_PO_BOX;

          return (
            <div
              className="fixed inset-0 z-[125] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
              onClick={() => setViewingApplication(null)}
            >
              <div
                className="w-full max-w-4xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden max-h-[93vh] flex flex-col"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Header */}
                <div className="bg-[#071942] text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3 shrink-0">
                  <div className="min-w-0">
                    <div className="font-mono text-[11px] text-amber-300 tabular-nums">
                      {viewingApplication.referenceCode} ·{' '}
                      {lang === 'sw'
                        ? JOB_APP_STATUS_LABELS[viewingApplication.status].sw
                        : JOB_APP_STATUS_LABELS[viewingApplication.status].en}{' '}
                      · <span className="text-white/80">{readiness.score}%</span>
                    </div>
                    <h2 className="font-display font-bold text-base sm:text-lg text-white truncate">
                      {viewingApplication.fullName} — {viewingApplication.positionApplied}
                    </h2>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={exportingDossierKey === `app-${viewingApplication.id}`}
                      onClick={() => void handleDownloadApplicantDossier(viewingApplication)}
                      className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                      title={t('Pakua Faili Kamili la KYC (Picha, ID, Cheti & Mdhamini)', 'Download Full KYC Dossier')}
                    >
                      <FileBadge2 className="w-3.5 h-3.5" />
                      <span>
                        {exportingDossierKey === `app-${viewingApplication.id}`
                          ? '...'
                          : t('Faili KYC (PDF)', 'Full KYC PDF')}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={exportingCvPdfId === viewingApplication.id}
                      onClick={() => void handleDownloadApplicantCvPdf(viewingApplication)}
                      className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#071942] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                    >
                      {exportingCvPdfId === viewingApplication.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>{t('Pakua CV (PDF)', 'Download CV (PDF)')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewingApplication(null)}
                      className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Dossier Inner Tabs */}
                <div className="px-5 bg-white border-b border-slate-200 flex items-center gap-1 overflow-x-auto shrink-0">
                  {[
                    {
                      id: 'CV' as const,
                      label: t('CV & Tathmini', 'CV & Readiness'),
                      icon: FileText,
                    },
                    {
                      id: 'LETTER' as const,
                      label: t(`Barua (${AVALON_TEMP_SLP})`, `Letter (${AVALON_TEMP_PO_BOX})`),
                      icon: Briefcase,
                    },
                    {
                      id: 'QA' as const,
                      label: `${t('Uelewa wa Biashara', 'Business Q&A')} (${answersList.length})`,
                      icon: HelpCircle,
                    },
                    {
                      id: 'DOCS' as const,
                      label: t('Nyaraka & Mdhamini', 'IDs & Guarantor'),
                      icon: FileBadge2,
                    },
                  ].map((tabItem) => {
                    const Icon = tabItem.icon;
                    const active = appDossierTab === tabItem.id;
                    return (
                      <button
                        key={tabItem.id}
                        type="button"
                        onClick={() => setAppDossierTab(tabItem.id)}
                        className={`px-3 py-3 text-xs font-semibold border-b-2 transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                          active
                            ? 'border-[#071942] text-[#071942]'
                            : 'border-transparent text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{tabItem.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Scrollable Tab Content */}
                <div className="p-5 overflow-y-auto space-y-5 text-xs bg-slate-50 flex-1">
                  {/* INNER TAB 1: AUTO-GENERATED CV & READINESS */}
                  {appDossierTab === 'CV' && (
                    <div className="space-y-4">
                      {/* Executive CV Sheet */}
                      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                        <div className="bg-slate-900 text-white px-5 py-4 flex flex-col sm:flex-row sm:items-center gap-4">
                          {viewingApplication.applicantPhotoDataUrl ? (
                            <button
                              type="button"
                              onClick={() =>
                                setZoomedAppImage({
                                  title: `${viewingApplication.fullName} (${t('Picha ya Mwombaji', 'Applicant Photo')})`,
                                  url: viewingApplication.applicantPhotoDataUrl,
                                })
                              }
                              className="w-20 h-20 rounded-xl border border-white/25 overflow-hidden shrink-0 cursor-pointer hover:ring-2 hover:ring-amber-400"
                            >
                              <img
                                src={viewingApplication.applicantPhotoDataUrl}
                                alt={viewingApplication.fullName}
                                className="w-full h-full object-cover"
                              />
                            </button>
                          ) : (
                            <div className="w-20 h-20 rounded-xl bg-white/10 border border-white/20 shrink-0 flex items-center justify-center font-display font-bold text-xl text-amber-300">
                              {viewingApplication.fullName.slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="text-[11px] font-mono text-amber-300 tracking-wide">
                              CURRICULUM VITAE (CV) · AVALON INVESTMENT · {AVALON_TEMP_SLP}
                            </div>
                            <h3 className="font-display font-bold text-xl text-white">
                              {viewingApplication.fullName}
                            </h3>
                            <div className="text-slate-200 font-medium">
                              {viewingApplication.positionApplied}
                              {viewingApplication.preferredLocation
                                ? ` · ${viewingApplication.preferredLocation}`
                                : ''}
                            </div>
                            <div className="text-[11px] text-slate-300 flex flex-wrap gap-x-4 gap-y-0.5 font-mono tabular-nums">
                              <span>{viewingApplication.phone}</span>
                              {viewingApplication.email && <span>{viewingApplication.email}</span>}
                              <span>
                                {viewingApplication.regionDistrict}
                                {viewingApplication.wardStreet
                                  ? ` · ${viewingApplication.wardStreet}`
                                  : ''}
                              </span>
                            </div>
                          </div>
                          <div className="sm:text-right shrink-0 border-t sm:border-t-0 sm:border-l border-white/15 pt-2 sm:pt-0 sm:pl-4">
                            <div className="text-[11px] text-slate-300">
                              {t('Alama ya Maombi', 'Readiness Score')}
                            </div>
                            <div
                              className={`font-display font-bold text-2xl tabular-nums ${
                                readiness.verdict === 'STRONG'
                                  ? 'text-emerald-300'
                                  : readiness.verdict === 'REVIEW'
                                    ? 'text-amber-300'
                                    : 'text-rose-300'
                              }`}
                            >
                              {readiness.score}%
                            </div>
                            <div className="text-[11px] font-semibold text-white">
                              {lang === 'sw' ? readiness.labelSw : readiness.labelEn}
                            </div>
                          </div>
                        </div>

                        {/* Readiness Breakdown */}
                        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="font-bold text-slate-900">
                              {t(
                                'Tathmini ya Haraka ya Mfumo (Uelewa & Ukamilifu)',
                                'Objective Application Readiness Check'
                              )}
                            </div>
                            <span className="text-[11px] text-slate-500">
                              {sectorLabel}
                            </span>
                          </div>
                          <p className="text-slate-600 leading-relaxed">
                            {lang === 'sw' ? readiness.summarySw : readiness.summaryEn}
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-1">
                            {readiness.items.map((item) => (
                              <div
                                key={item.id}
                                className="bg-white rounded-lg border border-slate-200 px-3 py-2 space-y-0.5"
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span
                                    className={`font-mono font-bold text-xs tabular-nums ${
                                      item.ok ? 'text-emerald-700' : 'text-amber-700'
                                    }`}
                                  >
                                    {item.earned}/{item.max}
                                  </span>
                                  <span className="text-[10px] text-slate-400">
                                    {item.ok ? t('Sawa', 'OK') : t('Kagua', 'Check')}
                                  </span>
                                </div>
                                <div className="font-semibold text-slate-800 text-[11px] leading-snug">
                                  {lang === 'sw' ? item.labelSw : item.labelEn}
                                </div>
                                <div className="text-[10px] text-slate-500 leading-snug">
                                  {lang === 'sw' ? item.detailSw : item.detailEn}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* CV Main Body */}
                        <div className="p-5 grid grid-cols-1 md:grid-cols-3 gap-5">
                          {/* Left CV Sidebar */}
                          <div className="space-y-4 md:border-r md:border-slate-200 md:pr-5">
                            <div className="space-y-1">
                              <div className="text-[11px] font-bold text-[#071942] uppercase tracking-wide">
                                {t('Taarifa Binafsi', 'Personal Details')}
                              </div>
                              <div>
                                <span className="text-slate-500">{t('Jinsia:', 'Gender:')}</span>{' '}
                                <span className="text-slate-900 font-medium">
                                  {viewingApplication.gender === 'FEMALE'
                                    ? t('Mwanamke', 'Female')
                                    : viewingApplication.gender === 'MALE'
                                      ? t('Mwanaume', 'Male')
                                      : '-'}
                                </span>
                              </div>
                              {viewingApplication.dateOfBirth && (
                                <div>
                                  <span className="text-slate-500">DOB:</span>{' '}
                                  <span className="font-mono text-slate-900 tabular-nums">
                                    {viewingApplication.dateOfBirth}
                                  </span>
                                </div>
                              )}
                              <div>
                                <span className="text-slate-500">{t('Anwani:', 'Address:')}</span>{' '}
                                <span className="text-slate-800">
                                  {viewingApplication.physicalAddress}
                                </span>
                              </div>
                            </div>

                            <div className="space-y-1">
                              <div className="text-[11px] font-bold text-[#071942] uppercase tracking-wide">
                                {t('Kitambulisho Rasmi', 'Official ID')}
                              </div>
                              <div className="font-semibold text-slate-900">
                                {ID_TYPE_LABELS[viewingApplication.idType] ||
                                  viewingApplication.idType}
                              </div>
                              <div className="font-mono font-semibold text-slate-800 break-all tabular-nums">
                                {viewingApplication.idNumber}
                              </div>
                            </div>

                            <div className="space-y-1">
                              <div className="text-[11px] font-bold text-[#071942] uppercase tracking-wide">
                                {t('Mdhamini (Referee / Guarantor)', 'Guarantor')}
                              </div>
                              <div className="font-semibold text-slate-900">
                                {viewingApplication.guarantorName}
                              </div>
                              <div className="font-mono text-slate-800 tabular-nums">
                                {viewingApplication.guarantorPhone}
                              </div>
                              <div className="text-slate-600">
                                {viewingApplication.guarantorRelationship}
                                {viewingApplication.guarantorOccupation
                                  ? ` · ${viewingApplication.guarantorOccupation}`
                                  : ''}
                              </div>
                              <div className="text-slate-500">
                                {viewingApplication.guarantorAddress}
                              </div>
                            </div>
                          </div>

                          {/* Right CV Experience / Skills / Letter Preview */}
                          <div className="md:col-span-2 space-y-4">
                            <div className="space-y-1">
                              <div className="text-[11px] font-bold text-[#071942] uppercase tracking-wide">
                                {t('Elimu', 'Education')}
                              </div>
                              <div className="font-semibold text-slate-900">
                                {viewingApplication.educationLevel || '-'}
                              </div>
                            </div>

                            <div className="space-y-1">
                              <div className="text-[11px] font-bold text-[#071942] uppercase tracking-wide">
                                {t('Ujuzi Muhimu', 'Core Skills')}
                              </div>
                              <p className="text-slate-800 leading-relaxed whitespace-pre-line">
                                {viewingApplication.skillsSummary}
                              </p>
                            </div>

                            <div className="space-y-1">
                              <div className="text-[11px] font-bold text-[#071942] uppercase tracking-wide">
                                {t('Uzoefu wa Kazi', 'Work Experience')}
                              </div>
                              <p className="text-slate-800 leading-relaxed whitespace-pre-line">
                                {viewingApplication.experienceSummary ||
                                  t(
                                    'Hajaeleza uzoefu wa awali (anaomba kama mwanafunzi/mgeni au hajaijaza).',
                                    'No prior experience summary provided.'
                                  )}
                              </p>
                            </div>

                            <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                              <div className="text-[11px] text-slate-600">
                                {letterBody ? (
                                  <span>
                                    {t('Barua Rasmi:', 'Formal Letter:')}{' '}
                                    <strong className="text-slate-900">{letterSubject}</strong>{' '}
                                    ({letterBody.length} {t('herufi', 'chars')})
                                  </span>
                                ) : (
                                  <span className="text-amber-700">
                                    {t(
                                      'Ombi hili la zamani halina barua iliyoambatanishwa.',
                                      'Legacy application submitted without formal letter.'
                                    )}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() => setAppDossierTab('LETTER')}
                                  className="text-[11px] font-semibold text-[#071942] hover:underline cursor-pointer"
                                >
                                  {t('Soma Barua →', 'Read Letter →')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setAppDossierTab('QA')}
                                  className="text-[11px] font-semibold text-[#071942] hover:underline cursor-pointer"
                                >
                                  {t('Soma Majibu →', 'Read Q&A →')}
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* INNER TAB 2: FORMAL APPLICATION LETTER (S.L.P. 0) */}
                  {appDossierTab === 'LETTER' && (
                    <div className="max-w-3xl mx-auto bg-white rounded-xl border border-slate-300 p-6 sm:p-8 space-y-5 font-serif text-slate-900">
                      <div className="flex flex-col sm:flex-row sm:justify-between gap-4 border-b border-slate-200 pb-4">
                        <div className="text-xs font-sans text-slate-500">
                          {t('Kumbukumbu ya Maombi', 'Application Reference')}:{' '}
                          <span className="font-mono text-slate-800">
                            {viewingApplication.referenceCode}
                          </span>
                        </div>
                        <div className="sm:text-right text-[13px] leading-relaxed">
                          <div className="font-bold">{viewingApplication.fullName}</div>
                          <div>{viewingApplication.physicalAddress}</div>
                          <div>
                            {viewingApplication.regionDistrict}
                            {viewingApplication.wardStreet
                              ? `, ${viewingApplication.wardStreet}`
                              : ''}
                          </div>
                          <div className="font-mono text-xs tabular-nums">
                            {viewingApplication.phone}
                          </div>
                          <div className="mt-1 text-slate-600">
                            {viewingApplication.createdAt.slice(0, 10)}
                          </div>
                        </div>
                      </div>

                      <div className="text-[13px] leading-relaxed">
                        <div className="font-bold">{t('KWA:', 'TO:')}</div>
                        <div>{t('Mkurugenzi / Mmiliki,', 'Managing Director / Owner,')}</div>
                        <div className="font-bold tracking-wide">AVALON INVESTMENT,</div>
                        <div className="font-mono font-semibold text-[#071942]">
                          {AVALON_TEMP_SLP} ({poBoxDisplay})
                        </div>
                      </div>

                      <div className="text-[13px] font-bold underline uppercase tracking-wide">
                        {t('YAH:', 'RE:')} {letterSubject}
                      </div>

                      {letterBody ? (
                        <div className="text-[13.5px] leading-7 whitespace-pre-line text-slate-800">
                          {letterBody}
                        </div>
                      ) : (
                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 font-sans text-xs text-amber-800">
                          {t(
                            'Mwombaji huyu alituma maombi kabla ya kipengele cha Barua Rasmi (S.L.P. 0) kuongezwa. Maelezo yake binafsi yanapatikana kwenye kichupo cha Nyaraka & Mdhamini.',
                            'This application was submitted before the formal application letter section was enabled.'
                          )}
                        </div>
                      )}

                      {viewingApplication.motivationNote && (
                        <div className="border-t border-slate-200 pt-3 font-sans text-xs text-slate-600">
                          <strong className="text-slate-800">
                            {t('Maelezo ya Nyongeza:', 'Additional Note:')}
                          </strong>{' '}
                          {viewingApplication.motivationNote}
                        </div>
                      )}

                      <div className="pt-4 text-[13px]">
                        <div>{t('Wako mwaminifu,', 'Yours faithfully,')}</div>
                        <div className="mt-6 font-bold">{viewingApplication.fullName}</div>
                        <div className="font-mono text-xs text-slate-600 tabular-nums">
                          {viewingApplication.phone}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* INNER TAB 3: BUSINESS UNDERSTANDING Q&A */}
                  {appDossierTab === 'QA' && (
                    <div className="space-y-3">
                      <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-slate-900">
                            {t(
                              'Maswali ya Kumdadisi Uelewa wa Biashara',
                              'Role-Specific Business Screening Q&A'
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {t('Sekta iliyotambuliwa:', 'Detected sector:')}{' '}
                            <strong className="text-slate-800">{sectorLabel}</strong> ·{' '}
                            {t('Nafasi:', 'Role:')}{' '}
                            <strong className="text-slate-800">
                              {viewingApplication.positionApplied}
                            </strong>
                          </div>
                        </div>
                        <div className="text-right">
                          <span className={`font-mono font-bold text-base tabular-nums ${readiness.cls}`}>
                            {readiness.score}%
                          </span>
                          <div className="text-[11px] text-slate-500">
                            {lang === 'sw' ? readiness.labelSw : readiness.labelEn}
                          </div>
                        </div>
                      </div>

                      {answersList.length === 0 ? (
                        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500">
                          {t(
                            'Hakuna majibu ya maswali ya uelewa wa biashara yaliyotumwa kwa ombi hili (ombi la zamani).',
                            'No business screening answers were recorded for this application.'
                          )}
                        </div>
                      ) : (
                        answersList.map((qa, idx) => {
                          const ansText = (qa.answer || '').trim();
                          return (
                            <div
                              key={qa.questionId || idx}
                              className="bg-white rounded-xl border border-slate-200 p-4 space-y-2"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="font-semibold text-[#071942] leading-snug">
                                  {idx + 1}. {lang === 'sw' ? qa.questionSw : qa.questionEn}
                                </div>
                                <span className="font-mono text-[10px] text-slate-400 whitespace-nowrap shrink-0 tabular-nums">
                                  {ansText.length} {t('herufi', 'chars')}
                                </span>
                              </div>
                              <div className="bg-slate-50 rounded-lg border border-slate-200 px-3.5 py-2.5 text-slate-800 leading-relaxed whitespace-pre-line">
                                {ansText || t('Hajajibu swali hili.', 'No answer provided.')}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}

                  {/* INNER TAB 4: VERIFICATION DOCS, ADDRESS & GUARANTOR */}
                  {appDossierTab === 'DOCS' && (
                    <div className="space-y-4">
                      {/* Top Row: Applicant Photo + ID Document Photo */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-4">
                          {viewingApplication.applicantPhotoDataUrl ? (
                            <button
                              type="button"
                              onClick={() =>
                                setZoomedAppImage({
                                  title: `${viewingApplication.fullName} (${t('Picha ya Mwombaji', 'Applicant Photo')})`,
                                  url: viewingApplication.applicantPhotoDataUrl,
                                })
                              }
                              className="w-24 h-24 rounded-xl border border-slate-300 overflow-hidden shrink-0 cursor-pointer hover:ring-2 hover:ring-amber-400"
                            >
                              <img
                                src={viewingApplication.applicantPhotoDataUrl}
                                alt={viewingApplication.fullName}
                                className="w-full h-full object-cover"
                              />
                            </button>
                          ) : null}
                          <div className="space-y-1 min-w-0">
                            <div className="text-[11px] font-bold text-slate-500 uppercase">
                              {t('Mwombaji Kazi', 'Applicant')}
                            </div>
                            <div className="font-display font-bold text-base text-[#071942]">
                              {viewingApplication.fullName}
                            </div>
                            <div className="font-mono font-semibold text-slate-800 tabular-nums">
                              {viewingApplication.phone}
                            </div>
                            {viewingApplication.email && (
                              <div className="text-slate-600 truncate">
                                {viewingApplication.email}
                              </div>
                            )}
                            <div className="text-[11px] text-slate-500">
                              {t('Jinsia:', 'Gender:')}{' '}
                              {viewingApplication.gender === 'FEMALE'
                                ? t('Mwanamke', 'Female')
                                : viewingApplication.gender === 'MALE'
                                  ? t('Mwanaume', 'Male')
                                  : '-'}
                              {viewingApplication.dateOfBirth
                                ? ` · DOB: ${viewingApplication.dateOfBirth}`
                                : ''}
                            </div>
                          </div>
                        </div>

                        <div className="bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-4">
                          {viewingApplication.idPhotoDataUrl ? (
                            <button
                              type="button"
                              onClick={() =>
                                setZoomedAppImage({
                                  title: `${viewingApplication.fullName} (${ID_TYPE_LABELS[viewingApplication.idType] || viewingApplication.idType}: ${viewingApplication.idNumber})`,
                                  url: viewingApplication.idPhotoDataUrl,
                                })
                              }
                              className="w-32 h-24 rounded-xl border border-slate-300 overflow-hidden shrink-0 cursor-pointer hover:ring-2 hover:ring-amber-400"
                            >
                              <img
                                src={viewingApplication.idPhotoDataUrl}
                                alt="ID"
                                className="w-full h-full object-cover"
                              />
                            </button>
                          ) : null}
                          <div className="space-y-1 min-w-0">
                            <div className="text-[11px] font-bold text-slate-500 uppercase">
                              {t('Kitambulisho Rasmi', 'Official ID Document')}
                            </div>
                            <div className="font-bold text-slate-900">
                              {ID_TYPE_LABELS[viewingApplication.idType] ||
                                viewingApplication.idType}
                            </div>
                            <div className="font-mono font-bold text-sm text-[#071942] break-all tabular-nums">
                              {viewingApplication.idNumber}
                            </div>
                            {viewingApplication.idPhotoDataUrl && (
                              <button
                                type="button"
                                onClick={() =>
                                  setZoomedAppImage({
                                    title: `${viewingApplication.fullName} (${viewingApplication.idNumber})`,
                                    url: viewingApplication.idPhotoDataUrl,
                                  })
                                }
                                className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                              >
                                {t('Bonyeza kukuza picha ya ID', 'Tap to enlarge ID photo')}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Address & Guarantor */}
                      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
                        <div className="flex items-center gap-1.5 font-bold text-slate-900">
                          <MapPin className="w-4 h-4 text-amber-600" />
                          <span>
                            {t('Anwani & Nafasi Aliyoomba', 'Address & Role Applied')}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <span className="text-slate-500">{t('Nafasi:', 'Position:')}</span>{' '}
                            <strong className="text-slate-900">
                              {viewingApplication.positionApplied}
                            </strong>
                          </div>
                          <div>
                            <span className="text-slate-500">
                              {t('Tawi Analopendelea:', 'Preferred Branch:')}
                            </span>{' '}
                            <strong className="text-slate-900">
                              {viewingApplication.preferredLocation || '-'}
                            </strong>
                          </div>
                          <div>
                            <span className="text-slate-500">
                              {t('Mkoa / Wilaya:', 'Region / District:')}
                            </span>{' '}
                            <strong className="text-slate-900">
                              {viewingApplication.regionDistrict}
                            </strong>
                            {viewingApplication.wardStreet
                              ? ` · ${viewingApplication.wardStreet}`
                              : ''}
                          </div>
                          <div>
                            <span className="text-slate-500">
                              {t('Anwani Halisi:', 'Street Address:')}
                            </span>{' '}
                            <span className="text-slate-800">
                              {viewingApplication.physicalAddress}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-4 space-y-2">
                        <div className="flex items-center gap-1.5 font-bold text-[#071942]">
                          <Phone className="w-4 h-4 text-amber-700" />
                          <span>
                            {t(
                              'Taarifa za Mdhamini (Guarantor Details)',
                              'Verified Guarantor Details'
                            )}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div>
                            <div className="text-[11px] text-slate-500">
                              {t('Jina la Mdhamini', 'Guarantor Name')}
                            </div>
                            <div className="font-bold text-slate-900">
                              {viewingApplication.guarantorName}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-500">
                              {t('Simu ya Mdhamini', 'Guarantor Phone')}
                            </div>
                            <div className="font-mono font-bold text-[#071942] tabular-nums">
                              {viewingApplication.guarantorPhone}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-500">
                              {t('Uhusiano & Kazi', 'Relation & Occupation')}
                            </div>
                            <div className="font-semibold text-slate-900">
                              {viewingApplication.guarantorRelationship}
                              {viewingApplication.guarantorOccupation
                                ? ` · ${viewingApplication.guarantorOccupation}`
                                : ''}
                            </div>
                          </div>
                          <div className="sm:col-span-2">
                            <div className="text-[11px] text-slate-500">
                              {t('Makazi ya Mdhamini', 'Guarantor Address')}
                            </div>
                            <div className="font-medium text-slate-800">
                              {viewingApplication.guarantorAddress}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-500">
                              {t('Kitambulisho cha Mdhamini', 'Guarantor ID')}
                            </div>
                            <div className="font-mono text-slate-800 tabular-nums">
                              {viewingApplication.guarantorIdNumber
                                ? `${viewingApplication.guarantorIdType || 'ID'}: ${viewingApplication.guarantorIdNumber}`
                                : '-'}
                            </div>
                          </div>
                        </div>
                      </div>

                      {viewingApplication.certificatePhotoDataUrl && (
                        <div className="bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-4">
                          <button
                            type="button"
                            onClick={() =>
                              setZoomedAppImage({
                                title: `${viewingApplication.fullName} — ${t('Cheti cha Elimu / Ujuzi', 'Uploaded Certificate')}`,
                                url: viewingApplication.certificatePhotoDataUrl!,
                              })
                            }
                            className="w-32 h-24 rounded-xl border border-slate-300 overflow-hidden shrink-0 cursor-pointer hover:ring-2 hover:ring-amber-400"
                          >
                            <img
                              src={viewingApplication.certificatePhotoDataUrl}
                              alt="Certificate"
                              className="w-full h-full object-cover"
                            />
                          </button>
                          <div className="space-y-1 min-w-0">
                            <div className="text-[11px] font-bold text-slate-500 uppercase">
                              {t('Cheti Kilichoambatanishwa (DLDM / Elimu)', 'Attached Certificate')}
                            </div>
                            <div className="text-xs font-semibold text-emerald-700">
                              {t('Mwombaji amepakia picha ya cheti chake', 'Applicant attached a certificate photo')}
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setZoomedAppImage({
                                  title: `${viewingApplication.fullName} — ${t('Cheti cha Elimu / Ujuzi', 'Uploaded Certificate')}`,
                                  url: viewingApplication.certificatePhotoDataUrl!,
                                })
                              }
                              className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                            >
                              {t('Bonyeza kukuza picha ya cheti', 'Tap to enlarge certificate photo')}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Owner Private Notes (Always available across tabs) */}
                  <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        {t('Maelezo / Maoni ya Mmiliki (Siri)', 'Private Owner Review Notes')}
                      </span>
                      <button
                        type="button"
                        disabled={appActionBusy}
                        onClick={async () => {
                          const saved = await patchJobApplication(viewingApplication.id, {
                            ownerNotes: appOwnerNoteDraft,
                          });
                          if (saved) {
                            setNotice({
                              type: 'ok',
                              text: t('Maoni yamehifadhiwa.', 'Notes saved.'),
                            });
                          }
                        }}
                        className="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{t('Hifadhi Maoni', 'Save Notes')}</span>
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      value={appOwnerNoteDraft}
                      onChange={(e) => setAppOwnerNoteDraft(e.target.value)}
                      placeholder={t(
                        'Mfano: Nimeongea na mdhamini amethibitisha anamfahamu vizuri...',
                        'e.g. Verified with guarantor, strong printing experience...'
                      )}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                    />
                  </div>
                </div>

                {/* Pinned Decision Footer */}
                <div className="bg-white border-t border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2.5 shrink-0 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={appActionBusy}
                      onClick={() =>
                        void patchJobApplication(viewingApplication.id, {
                          status: 'SHORTLISTED',
                        }).then((saved) => {
                          if (saved) {
                            setNotice({
                              type: 'ok',
                              text: t(
                                `${saved.fullName} amewekwa kwenye Orodha Fupi (Shortlist).`,
                                `${saved.fullName} shortlisted.`
                              ),
                            });
                          }
                        })
                      }
                      className="px-3 py-2 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{t('Weka Orodha Fupi', 'Shortlist')}</span>
                    </button>

                    <button
                      type="button"
                      disabled={appActionBusy}
                      onClick={() => handleOpenInterviewModal(viewingApplication)}
                      className="px-3.5 py-2 rounded-lg bg-[#071942] hover:bg-[#0d2763] text-amber-300 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Calendar className="w-3.5 h-3.5" />
                      <span>{t('Muite Usaili (Tuma Wito)', 'Call for Interview')}</span>
                    </button>

                    {!viewingApplication.linkedStaffUserId ? (
                      <button
                        type="button"
                        disabled={appActionBusy}
                        onClick={() => handleOpenHireStaffModal(viewingApplication)}
                        className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>{t('Ajiri & Unda Akaunti ya Kazi', 'Hire & Create Staff Login')}</span>
                      </button>
                    ) : (
                      <span className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>{t('Akaunti Imeundwa', 'Account Provisioned')}</span>
                      </span>
                    )}

                    <button
                      type="button"
                      disabled={appActionBusy}
                      onClick={() => openContractFromApplication(viewingApplication)}
                      className="px-3.5 py-2 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <FileCheck2 className="w-3.5 h-3.5" />
                      <span>{t('Andaa Mkataba wa Ajira', 'Draft Employment Contract')}</span>
                    </button>

                    <button
                      type="button"
                      disabled={appActionBusy}
                      onClick={() => {
                        setRejectModalApp(viewingApplication);
                        setRejectReasonInput(viewingApplication.rejectionReason || '');
                        setRejectSendPoliteNotice(false);
                      }}
                      className="px-3 py-2 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-800 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <UserX className="w-3.5 h-3.5" />
                      <span>{t('Kataa', 'Reject')}</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleDeleteJobApplication(viewingApplication)}
                    className="px-3 py-2 rounded-lg border border-slate-200 hover:bg-rose-50 text-slate-600 hover:text-rose-700 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{t('Futa Ombi', 'Delete')}</span>
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {/* MODAL 7: INTERVIEW INVITATION DISPATCH */}
      {interviewModalApp && (
        <div
          className="fixed inset-0 z-[130] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setInterviewModalApp(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#071942] text-white px-5 py-3.5 flex items-center justify-between">
              <div>
                <div className="font-bold text-sm text-amber-300">
                  {t('Muite Mwombaji Kwenye Usaili', 'Invite Candidate to Interview')}
                </div>
                <div className="text-[11px] text-blue-100">
                  {interviewModalApp.fullName} · {interviewModalApp.phone}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInterviewModalApp(null)}
                className="w-7 h-7 rounded-lg bg-white/10 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleConfirmInterviewCall(e)} className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Tarehe ya Usaili *', 'Interview Date *')}</span>
                  <input
                    required
                    type="date"
                    value={interviewDateInput}
                    onChange={(e) => setInterviewDateInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Muda / Saa *', 'Time *')}</span>
                  <input
                    required
                    type="time"
                    value={interviewTimeInput}
                    onChange={(e) => setInterviewTimeInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                  />
                </label>
              </div>
              <label className="space-y-1 block">
                <span className="font-semibold text-slate-700">{t('Mahali pa Usaili *', 'Interview Venue / Office *')}</span>
                <input
                  required
                  type="text"
                  value={interviewVenueInput}
                  onChange={(e) => setInterviewVenueInput(e.target.value)}
                  placeholder="Mfano: Ofisi ya AVALON Stationery Bukoba / Nyankumbu Geita"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                />
              </label>

              {onSendDirectMessage && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                  <div className="font-semibold text-slate-700">
                    {t('Mtumie Wito Moja kwa Moja:', 'Send Invitation Automatically via:')}
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={interviewNotifyChannels.whatsapp}
                        onChange={(e) =>
                          setInterviewNotifyChannels((p) => ({ ...p, whatsapp: e.target.checked }))
                        }
                        className="accent-[#071942]"
                      />
                      <span>WhatsApp</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={interviewNotifyChannels.sms}
                        onChange={(e) =>
                          setInterviewNotifyChannels((p) => ({ ...p, sms: e.target.checked }))
                        }
                        className="accent-[#071942]"
                      />
                      <span>SMS</span>
                    </label>
                    {interviewModalApp.email && (
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={interviewNotifyChannels.email}
                          onChange={(e) =>
                            setInterviewNotifyChannels((p) => ({ ...p, email: e.target.checked }))
                          }
                          className="accent-[#071942]"
                        />
                        <span>Email</span>
                      </label>
                    )}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setInterviewModalApp(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 font-semibold cursor-pointer"
                >
                  {t('Ghairi', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={appActionBusy}
                  className="px-4 py-2 rounded-lg bg-[#071942] text-amber-300 font-bold cursor-pointer"
                >
                  {appActionBusy ? t('Inahifadhi...', 'Saving...') : t('Thibitisha & Muite Usaili', 'Send Interview Call')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 8: REJECT JOB APPLICATION */}
      {rejectModalApp && (
        <div
          className="fixed inset-0 z-[130] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setRejectModalApp(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-rose-900 text-white px-5 py-3.5 flex items-center justify-between">
              <div className="font-bold text-sm">
                {t('Kataa Ombi la Kazi', 'Decline Application')} · {rejectModalApp.fullName}
              </div>
              <button
                type="button"
                onClick={() => setRejectModalApp(null)}
                className="w-7 h-7 rounded-lg bg-white/10 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleConfirmRejectApplication(e)} className="p-5 space-y-3.5 text-xs">
              <label className="space-y-1 block">
                <span className="font-semibold text-slate-700">
                  {t('Sababu ya Kutochaguliwa (Hiari)', 'Reason / Note (Optional)')}
                </span>
                <textarea
                  rows={3}
                  value={rejectReasonInput}
                  onChange={(e) => setRejectReasonInput(e.target.value)}
                  placeholder="Mfano: Nafasi ya kituo hiki imeshapata mtu / Uzoefu wa dawa unahitajika..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                />
              </label>

              {onSendDirectMessage && rejectModalApp.phone && (
                <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                  <input
                    type="checkbox"
                    checked={rejectSendPoliteNotice}
                    onChange={(e) => setRejectSendPoliteNotice(e.target.checked)}
                    className="accent-rose-700"
                  />
                  <span>
                    {t('Tuma SMS ya heshima kumtaarifu kuwa hakuchaguliwa awamu hii', 'Send polite SMS notice to applicant')}
                  </span>
                </label>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRejectModalApp(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 font-semibold cursor-pointer"
                >
                  {t('Ghairi', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={appActionBusy}
                  className="px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold cursor-pointer"
                >
                  {appActionBusy ? t('Inahifadhi...', 'Saving...') : t('Thibitisha Kukataa', 'Confirm Reject')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 9: ZOOMED APPLICANT / ID PHOTO PREVIEW */}
      {zoomedAppImage && (
        <div
          className="fixed inset-0 z-[140] bg-slate-950/90 flex flex-col items-center justify-center p-4"
          onClick={() => setZoomedAppImage(null)}
        >
          <div className="w-full max-w-3xl flex items-center justify-between text-white pb-3">
            <span className="font-semibold text-sm">{zoomedAppImage.title}</span>
            <button
              type="button"
              onClick={() => setZoomedAppImage(null)}
              className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <img
            src={zoomedAppImage.url}
            alt={zoomedAppImage.title}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[82vh] rounded-xl border border-white/20 object-contain bg-white"
          />
        </div>
      )}

      {/* MODAL 10: ONE-CLICK HIRE & PROVISION STAFF ACCOUNT WITH FULL KYC */}
      {hireModalApp && (
        <div
          className="fixed inset-0 z-[135] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setHireModalApp(null)}
        >
          <div
            className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#071942] text-white px-5 py-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display font-bold text-base text-amber-300">
                  {t('Ajiri & Unda Akaunti ya Mfanyakazi', 'Hire & Provision Staff Login')}
                </h2>
                <p className="text-[11px] text-blue-100">
                  {hireModalApp.fullName} · {hireModalApp.positionApplied}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHireModalApp(null)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleConfirmHireStaff(e)} className="p-5 space-y-3.5 overflow-y-auto text-xs">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 flex items-center gap-3">
                {hireModalApp.applicantPhotoDataUrl ? (
                  <img
                    src={hireModalApp.applicantPhotoDataUrl}
                    alt={hireModalApp.fullName}
                    className="w-12 h-12 rounded-xl object-cover border border-emerald-300 shrink-0"
                  />
                ) : null}
                <div className="min-w-0 text-[11px] text-emerald-950">
                  <div className="font-bold">
                    {t('Nyaraka zote zitahamishiwa kiotomatiki:', 'All KYC carried over automatically:')}
                  </div>
                  <div className="text-emerald-800 mt-0.5">
                    {hireModalApp.idType}: {hireModalApp.idNumber} · {t('Mdhamini', 'Guarantor')}:{' '}
                    {hireModalApp.guarantorName} ({hireModalApp.guarantorPhone})
                    {hireModalApp.certificatePhotoDataUrl ? ` · ${t('Cheti kipo', 'Cert attached')}` : ''}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Cheo Kwenye Mfumo', 'System Role')}</span>
                  <select
                    value={hireRole}
                    onChange={(e) => setHireRole(e.target.value as UserRole)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                  >
                    <option value="CASHIER">{t('Muhudumu / Cashier / Mfamasia', 'Cashier / Attendant')}</option>
                    <option value="BUSINESS_MANAGER">{t('Meneja wa Duka / Biashara', 'Business Manager')}</option>
                    <option value="MANAGER">{t('Meneja wa Wakala (Cash Point)', 'Agency Manager')}</option>
                    <option value="AUDITOR">{t('Mkaguzi (Auditor)', 'Auditor')}</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Moduli Anayohusika', 'Assigned Module')}</span>
                  <select
                    value={hireModuleAccess}
                    onChange={(e) =>
                      setHireModuleAccess(
                        e.target.value as 'BUSINESS' | 'MONEY_SERVICES' | 'BOTH' | 'HOTSPOT_WIFI'
                      )
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                  >
                    <option value="BUSINESS">{t('Maduka / Saloon / DLDM / Stationery', 'Business Shops / POS')}</option>
                    <option value="MONEY_SERVICES">{t('Wakala wa Fedha (Cash Point)', 'Money Services / Wakala')}</option>
                    <option value="HOTSPOT_WIFI">{t('Wi-Fi & Hotspot Pekee (Bila POS / Wakala)', 'Wi-Fi & Hotspot Only')}</option>
                    <option value="BOTH">{t('Zote Mbili (Duka + Wakala + Wi-Fi)', 'All Modules')}</option>
                  </select>
                </label>
              </div>

              {hireModuleAccess !== 'MONEY_SERVICES' &&
                hireModuleAccess !== 'HOTSPOT_WIFI' &&
                businesses.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Biashara / Duka', 'Business')}</span>
                    <select
                      value={hireBusinessId}
                      onChange={(e) => {
                        const bId = e.target.value;
                        setHireBusinessId(bId);
                        const firstBr = businessBranches.find((b) => b.businessId === bId);
                        setHireBranchId(firstBr?.id || '');
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                    >
                      {businesses.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">{t('Tawi la Duka', 'Store Branch')}</span>
                    <select
                      value={hireBranchId}
                      onChange={(e) => setHireBranchId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                    >
                      <option value="">{t('Matawi Yote ya Biashara', 'All Branches')}</option>
                      {businessBranches
                        .filter((br) => !hireBusinessId || br.businessId === hireBusinessId)
                        .map((br) => (
                          <option key={br.id} value={br.id}>
                            {br.name}
                          </option>
                        ))}
                    </select>
                  </label>
                </div>
              )}

              {(hireModuleAccess === 'MONEY_SERVICES' || hireModuleAccess === 'HOTSPOT_WIFI') &&
                moneyBranches.length > 0 && (
                <label className="space-y-1 block">
                  <span className="font-semibold text-slate-700">
                    {hireModuleAccess === 'HOTSPOT_WIFI'
                      ? t('Tawi la Wi-Fi / Router (Hiari)', 'Wi-Fi Branch Scope (Optional)')
                      : t('Tawi la Wakala / Cash Point', 'Money Services Branch')}
                  </span>
                  <select
                    value={hireBranchId}
                    onChange={(e) => setHireBranchId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                  >
                    {moneyBranches.map((br) => (
                      <option key={br.id} value={br.id}>
                        {br.name} ({br.code})
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Barua Pepe ya Kuingia *', 'Login Email *')}</span>
                  <input
                    required
                    type="email"
                    value={hireEmail}
                    onChange={(e) => setHireEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Username (Hiari)', 'Username (Optional)')}</span>
                  <input
                    type="text"
                    value={hireUsername}
                    onChange={(e) => setHireUsername(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono"
                  />
                </label>
              </div>

              <label className="space-y-1 block">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-700">
                    {t('Namba ya Siri ya Kuanzia (Angalau 8) *', 'Initial Access Code (Min 8 chars) *')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setHireAccessCode(generateRandomAccessCode())}
                    className="text-[11px] font-semibold text-royal-800 hover:underline cursor-pointer"
                  >
                    {t('Tengeneza Namba Mpya', 'Regenerate')}
                  </button>
                </div>
                <input
                  required
                  minLength={8}
                  type="text"
                  value={hireAccessCode}
                  onChange={(e) => setHireAccessCode(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono font-bold tracking-wider"
                />
              </label>

              <label className="flex items-center gap-2 pt-1 cursor-pointer text-slate-700">
                <input
                  type="checkbox"
                  checked={hireAlsoDraftContract}
                  onChange={(e) => setHireAlsoDraftContract(e.target.checked)}
                  className="accent-[#071942]"
                />
                <span>
                  {t(
                    'Fungua fomu ya Mkataba wa Ajira moja kwa moja baada ya kuunda akaunti',
                    'Immediately open Employment Contract draft after creating account'
                  )}
                </span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setHireModalApp(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 font-semibold cursor-pointer"
                >
                  {t('Ghairi', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={hiringStaffBusy}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>
                    {hiringStaffBusy
                      ? t('Inaunda Akaunti...', 'Provisioning...')
                      : t('Ajiri & Unda Akaunti Sasa', 'Hire & Create Staff Login')}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 11: ADD / EDIT COMPLIANCE PERMIT OR LEASE */}
      {permitFormOpen && (
        <div
          className="fixed inset-0 z-[135] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPermitFormOpen(false)}
        >
          <div
            className="w-full max-w-xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#071942] text-white px-5 py-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display font-bold text-base text-amber-300">
                  {editingPermitId
                    ? t('Hariri / Ongeza Muda wa Kibali au Pango', 'Edit / Renew Permit or Lease')
                    : t('Sajili Kibali, Leseni au Kodi ya Pango', 'Add Permit, License or Rent Lease')}
                </h2>
                <p className="text-[11px] text-blue-100">
                  {t(
                    'Mfumo utakuonya kiotomatiki kabla muda wake haujakwisha.',
                    'The executive overview will automatically alert you before expiry.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPermitFormOpen(false)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSavePermit(e)} className="p-5 space-y-3.5 overflow-y-auto text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Aina ya Nyaraka *', 'Category *')}</span>
                  <select
                    value={permCategory}
                    onChange={(e) => {
                      const cat = e.target.value as CompliancePermitCategory;
                      setPermCategory(cat);
                      const meta = PERMIT_CATEGORIES.find((x) => x.id === cat);
                      if (meta && !editingPermitId) {
                        if (!permIssuer) setPermIssuer(meta.defaultIssuer);
                      }
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                  >
                    {PERMIT_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {lang === 'sw' ? c.sw : c.en}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Biashara / Tawi Husika *', 'Shop / Branch *')}</span>
                  <input
                    required
                    list="avalon-venture-suggestions"
                    type="text"
                    value={permBizBranch}
                    onChange={(e) => setPermBizBranch(e.target.value)}
                    placeholder="Mfano: AVALON DLDM / Saloon / Wakala Kuu"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                  />
                </label>
              </div>

              <label className="space-y-1 block">
                <span className="font-semibold text-slate-700">{t('Jina Kamili la Kibali / Pango *', 'Permit / Lease Title *')}</span>
                <input
                  required
                  type="text"
                  value={permTitle}
                  onChange={(e) => setPermTitle(e.target.value)}
                  placeholder="Mfano: Kibali cha TMDA DLDM 2026 / Pango la Fremu Kariakoo"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Mamlaka / Mtoaji', 'Issuer / Authority')}</span>
                  <input
                    type="text"
                    value={permIssuer}
                    onChange={(e) => setPermIssuer(e.target.value)}
                    placeholder="TMDA / Halmashauri / TRA / Mwenye Nyumba"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Namba ya Leseni / Mkataba', 'Permit / Reference No.')}</span>
                  <input
                    type="text"
                    value={permNumber}
                    onChange={(e) => setPermNumber(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Jina la Mhusika / Mwenye Nyumba', 'Holder / Landlord Name')}</span>
                  <input
                    type="text"
                    value={permHolderName}
                    onChange={(e) => setPermHolderName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Simu ya Ukumbusho / Mwenye Nyumba', 'Reminder / Landlord Phone')}</span>
                  <input
                    type="text"
                    value={permHolderPhone}
                    onChange={(e) => setPermHolderPhone(e.target.value)}
                    placeholder="+255..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Tarehe ya Kutolewa', 'Issue Date')}</span>
                  <input
                    type="date"
                    value={permIssueDate}
                    onChange={(e) => setPermIssueDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Tarehe ya Kuisha Muda *', 'Expiry Date *')}</span>
                  <input
                    required
                    type="date"
                    value={permExpiryDate}
                    onChange={(e) => setPermExpiryDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-slate-700">{t('Onya Siku Kabla', 'Alert Days Before')}</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={permAlertDays}
                    onChange={(e) => setPermAlertDays(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono"
                  />
                </label>
              </div>

              <label className="space-y-1 block">
                <span className="font-semibold text-slate-700">{t('Makadirio ya Gharama ya Kulipia / Kuhuisha (TZS)', 'Estimated Renewal / Rent Cost (TZS)')}</span>
                <input
                  type="number"
                  min={0}
                  value={permCostTzs}
                  onChange={(e) => setPermCostTzs(e.target.value)}
                  placeholder="0"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono"
                />
              </label>

              <label className="space-y-1 block">
                <span className="font-semibold text-slate-700">{t('Maelezo / Masharti ya Ziada', 'Notes')}</span>
                <textarea
                  rows={2}
                  value={permNotes}
                  onChange={(e) => setPermNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                />
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPermitFormOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 font-semibold cursor-pointer"
                >
                  {t('Ghairi', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingPermit}
                  className="px-4 py-2 rounded-lg bg-[#071942] text-amber-300 font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Save className="w-4 h-4" />
                  <span>
                    {savingPermit
                      ? t('Inahifadhi...', 'Saving...')
                      : editingPermitId
                      ? t('Hifadhi Mabadiliko', 'Save Update')
                      : t('Sajili Kibali / Pango', 'Save Permit / Lease')}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
