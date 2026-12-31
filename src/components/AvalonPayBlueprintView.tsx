import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Calculator,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Unlock,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useLanguage } from '../i18n.tsx';
import { formatTzs } from '../utils/formatters.ts';
import { QrCodeBox } from './QrCodeBox.tsx';
import {
  OwnerAvalonPayAgentsPanel,
  type OwnerAvalonPayAgent,
  type OwnerAvalonPayOtcTransfer,
} from './OwnerAvalonPayAgentsPanel.tsx';

interface SandboxAgent {
  id: string;
  code: string;
  businessName: string;
  region: string;
  ownerName: string;
  phone: string;
  nidaNumber: string;
  guarantorName: string;
  guarantorPhone: string;
  floatBalance: number;
  floatCap: number;
  commissionEarned: number;
  status: 'ACTIVE' | 'FROZEN';
  createdAt: string;
}

type SandboxTransferStatus =
  | 'PENDING_OWNER_APPROVAL'
  | 'READY_FOR_PICKUP'
  | 'PAID_OUT'
  | 'LOCKED'
  | 'REVERSED';

interface SandboxTransfer {
  id: string;
  refCode: string;
  senderAgentId: string;
  senderName: string;
  senderPhone: string;
  senderIdNumber: string;
  receiverName: string;
  receiverPhone: string;
  receiverIdType: 'NIDA' | 'VOTER_ID' | 'PASSPORT' | 'DRIVING_LICENSE';
  receiverIdNumber: string;
  amount: number;
  fee: number;
  senderAgentFeeShare: number;
  receiverAgentFeeShare: number;
  hqFeeShare: number;
  secretPin: string;
  pinAttempts: number;
  status: SandboxTransferStatus;
  receivingAgentId?: string;
  createdAt: string;
  paidOutAt?: string;
}

interface SandboxLedgerEntry {
  id: string;
  timestamp: string;
  refCode: string;
  summary: string;
  debitAccount: string;
  creditAccount: string;
  amount: number;
  hashPreview: string;
}

export type WalletFeeMode = 'SENDER_PAYS' | 'DEDUCT_FROM_AMOUNT';

interface SandboxWallet {
  id: string;
  accountNo: string;
  fullName: string;
  phone: string;
  nidaNumber: string;
  pin: string;
  balance: number;
  status: 'ACTIVE' | 'FROZEN';
  createdAt: string;
}

interface SandboxState {
  initialCapitalInjected: number;
  hqRevenuePool: number;
  agents: SandboxAgent[];
  wallets: SandboxWallet[];
  transfers: SandboxTransfer[];
  ledger: SandboxLedgerEntry[];
}

const STORAGE_KEY = 'avalon_pay_blueprint_sandbox_v1';
const EMI_MIN_CAPITAL_TZS = 500_000_000;
const MAX_TRANSFER_AMOUNT = 10_000_000;

export function calculateAvalonPayFee(amount: number): {
  fee: number;
  tierSw: string;
  tierEn: string;
  kycSw: string;
  kycEn: string;
  requiresOwnerApproval: boolean;
} {
  const safe = Math.max(0, Math.round(amount));
  if (safe < 100_000) {
    return {
      fee: 1_000,
      tierSw: 'Chini ya TZS 100,000',
      tierEn: 'Below TZS 100,000',
      kycSw: 'Simu + Jina + PIN ya siri',
      kycEn: 'Phone + Name + Secret PIN',
      requiresOwnerApproval: false,
    };
  }
  if (safe < 1_000_000) {
    return {
      fee: 2_000,
      tierSw: 'TZS 100,000 – 999,999',
      tierEn: 'TZS 100,000 – 999,999',
      kycSw: 'Simu + Kitambulisho (NIDA / Mpiga Kura) + PIN',
      kycEn: 'Phone + Official ID (NIDA / Voter) + PIN',
      requiresOwnerApproval: false,
    };
  }
  return {
    fee: 5_000,
    tierSw: 'TZS 1,000,000 – 10,000,000',
    tierEn: 'TZS 1,000,000 – 10,000,000',
    kycSw: 'NIDA/Picha Mtumaji & Mpokeaji + Idhini ya Mmiliki',
    kycEn: 'Sender & Receiver ID/Photo + Owner Release',
    requiresOwnerApproval: true,
  };
}

export function calculateWalletTransferOutcome(
  amount: number,
  feeMode: WalletFeeMode
): {
  valid: boolean;
  fee: number;
  senderDebit: number;
  receiverCredit: number;
  errorSw?: string;
} {
  const safe = Math.max(0, Math.round(amount));
  if (safe < 1_000 || safe > MAX_TRANSFER_AMOUNT) {
    return {
      valid: false,
      fee: 0,
      senderDebit: 0,
      receiverCredit: 0,
      errorSw: `Kiasi lazima kiwe kati ya TZS 1,000 na TZS ${MAX_TRANSFER_AMOUNT.toLocaleString('en-US')}.`,
    };
  }
  const { fee } = calculateAvalonPayFee(safe);
  if (feeMode === 'DEDUCT_FROM_AMOUNT') {
    if (safe <= fee) {
      return {
        valid: false,
        fee,
        senderDebit: safe,
        receiverCredit: 0,
        errorSw: `Kiasi (${safe.toLocaleString('en-US')}) lazima kizidi ada (${fee.toLocaleString('en-US')}) ili mpokeaji apate salio.`,
      };
    }
    return {
      valid: true,
      fee,
      senderDebit: safe,
      receiverCredit: safe - fee,
    };
  }
  return {
    valid: true,
    fee,
    senderDebit: safe + fee,
    receiverCredit: safe,
  };
}

function makeShortHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0').toUpperCase();
}

function createStarterWallets(now: string): SandboxWallet[] {
  return [
    {
      id: 'sb-w-1',
      accountNo: 'AV-W-001',
      fullName: 'Juma Mwinyi (Mfano)',
      phone: '0711000111',
      nidaNumber: '19930404-00000-00011-00',
      pin: '1234',
      balance: 0,
      status: 'ACTIVE',
      createdAt: now,
    },
    {
      id: 'sb-w-2',
      accountNo: 'AV-W-002',
      fullName: 'Neema Katoto (Mfano)',
      phone: '0755000222',
      nidaNumber: '19960808-00000-00022-00',
      pin: '4321',
      balance: 0,
      status: 'ACTIVE',
      createdAt: now,
    },
  ];
}

function createInitialSandboxState(): SandboxState {
  const now = new Date().toISOString();
  const agents: SandboxAgent[] = [
    {
      id: 'sb-ag-1',
      code: 'AV-AG-001',
      businessName: 'Avalon Dar — Kariakoo (Mfano)',
      region: 'Dar es Salaam',
      ownerName: 'Wakala Mfano Dar',
      phone: '0700000101',
      nidaNumber: '19900101-00000-00001-00',
      guarantorName: 'Mdhamini Mfano A',
      guarantorPhone: '0700000201',
      floatBalance: 12_000_000,
      floatCap: 25_000_000,
      commissionEarned: 0,
      status: 'ACTIVE',
      createdAt: now,
    },
    {
      id: 'sb-ag-2',
      code: 'AV-AG-002',
      businessName: 'Avalon Mwanza — Nyegezi (Mfano)',
      region: 'Mwanza',
      ownerName: 'Wakala Mfano Mwanza',
      phone: '0700000102',
      nidaNumber: '19920202-00000-00002-00',
      guarantorName: 'Mdhamini Mfano B',
      guarantorPhone: '0700000202',
      floatBalance: 8_000_000,
      floatCap: 20_000_000,
      commissionEarned: 0,
      status: 'ACTIVE',
      createdAt: now,
    },
    {
      id: 'sb-ag-3',
      code: 'AV-AG-003',
      businessName: 'Avalon Arusha — Clock Tower (Mfano)',
      region: 'Arusha',
      ownerName: 'Wakala Mfano Arusha',
      phone: '0700000103',
      nidaNumber: '19940303-00000-00003-00',
      guarantorName: 'Mdhamini Mfano C',
      guarantorPhone: '0700000203',
      floatBalance: 5_000_000,
      floatCap: 15_000_000,
      commissionEarned: 0,
      status: 'ACTIVE',
      createdAt: now,
    },
  ];
  const initialCapitalInjected = agents.reduce((acc, a) => acc + a.floatBalance, 0);
  return {
    initialCapitalInjected,
    hqRevenuePool: 0,
    agents,
    wallets: createStarterWallets(now),
    transfers: [],
    ledger: [
      {
        id: 'led-init',
        timestamp: now,
        refCode: 'GENESIS',
        summary: 'Mtaji wa majaribio (Sandbox) umewekwa kwa mawakala 3 wa mfano',
        debitAccount: 'TRUST_BANK_SANDBOX',
        creditAccount: 'AGENT_FLOATS_POOL',
        amount: initialCapitalInjected,
        hashPreview: makeShortHash(`GENESIS-${initialCapitalInjected}`),
      },
    ],
  };
}

function loadSandboxState(): SandboxState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialSandboxState();
    const parsed = JSON.parse(raw) as Partial<SandboxState>;
    if (!parsed || !Array.isArray(parsed.agents)) return createInitialSandboxState();
    return {
      initialCapitalInjected: Number(parsed.initialCapitalInjected) || 0,
      hqRevenuePool: Number(parsed.hqRevenuePool) || 0,
      agents: parsed.agents,
      wallets:
        Array.isArray(parsed.wallets) && parsed.wallets.length > 0
          ? parsed.wallets
          : createStarterWallets(new Date().toISOString()),
      transfers: Array.isArray(parsed.transfers) ? parsed.transfers : [],
      ledger: Array.isArray(parsed.ledger) ? parsed.ledger : [],
    };
  } catch {
    return createInitialSandboxState();
  }
}

interface OwnerAvalonPaySettings {
  mode: 'PRE_LICENSED' | 'LICENSED_LIVE';
  isRegistered: boolean;
  licenseRef: string;
  trustBankName: string;
  trustAccountRef: string;
  activatedBy: string | null;
  activatedAt: string | null;
  updatedAt: string;
}

interface OwnerAvalonPayAccount {
  id: string;
  accountNo: string;
  fullName: string;
  phone: string;
  nidaNumber: string;
  passportPhotoUrl?: string;
  nidaPhotoUrl?: string;
  balanceTzs: number;
  status: 'TRIAL' | 'ACTIVE' | 'FROZEN';
  createdAt: string;
}

interface OwnerAvalonPayAudit {
  id: string;
  actor: string;
  action: string;
  summary: string;
  createdAt: string;
}

interface AvalonPayBlueprintViewProps {
  authFetch?: (url: string, options?: RequestInit) => Promise<Response>;
}

export const AvalonPayBlueprintView: React.FC<AvalonPayBlueprintViewProps> = ({
  authFetch,
}) => {
  const { t, lang } = useLanguage();
  const [activeTab, setActiveTab] = useState<
    'PUBLIC_ACCOUNTS' | 'SIMULATOR' | 'SANDBOX' | 'WALLETS' | 'AGENTS' | 'LEGAL'
  >(() => (authFetch ? 'PUBLIC_ACCOUNTS' : 'SIMULATOR'));
  const [sandbox, setSandbox] = useState<SandboxState>(() => loadSandboxState());
  const [bannerMsg, setBannerMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Server-backed Owner Regulatory Activation Gate & Real Trial Accounts
  const [regSettings, setRegSettings] = useState<OwnerAvalonPaySettings | null>(null);
  const [realAccounts, setRealAccounts] = useState<OwnerAvalonPayAccount[]>([]);
  const [realAgents, setRealAgents] = useState<OwnerAvalonPayAgent[]>([]);
  const [realOtcTransfers, setRealOtcTransfers] = useState<OwnerAvalonPayOtcTransfer[]>([]);
  const [auditEntries, setAuditEntries] = useState<OwnerAvalonPayAudit[]>([]);
  const [accountSearch, setAccountSearch] = useState('');
  const [accountStatusFilter, setAccountStatusFilter] = useState<
    'ALL' | 'TRIAL' | 'ACTIVE' | 'FROZEN'
  >('ALL');
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [regLoading, setRegLoading] = useState(false);
  const [showActivateForm, setShowActivateForm] = useState(false);
  const [licenseRefInput, setLicenseRefInput] = useState('');
  const [trustBankInput, setTrustBankInput] = useState('');
  const [trustAccInput, setTrustAccInput] = useState('');
  const [confirmLegalInput, setConfirmLegalInput] = useState(false);
  const [activationBusy, setActivationBusy] = useState(false);
  const [previewKycAccount, setPreviewKycAccount] = useState<OwnerAvalonPayAccount | null>(null);

  const loadOwnerRegistry = useCallback(async () => {
    if (!authFetch) return;
    setRegLoading(true);
    try {
      const res = await authFetch('/api/owner/avalon-pay/state');
      if (!res.ok) return;
      const data = (await res.json()) as {
        settings: OwnerAvalonPaySettings;
        accounts: OwnerAvalonPayAccount[];
        agents?: OwnerAvalonPayAgent[];
        otcTransfers?: OwnerAvalonPayOtcTransfer[];
        audit?: OwnerAvalonPayAudit[];
      };
      setRegSettings(data.settings);
      setRealAccounts(Array.isArray(data.accounts) ? data.accounts : []);
      if (Array.isArray(data.agents)) setRealAgents(data.agents);
      if (Array.isArray(data.otcTransfers)) setRealOtcTransfers(data.otcTransfers);
      if (Array.isArray(data.audit)) setAuditEntries(data.audit);
      if (data.settings.licenseRef) setLicenseRefInput(data.settings.licenseRef);
      if (data.settings.trustBankName) setTrustBankInput(data.settings.trustBankName);
      if (data.settings.trustAccountRef) setTrustAccInput(data.settings.trustAccountRef);
    } catch {
      // Offline / network fallback keeps sandbox running smoothly
    } finally {
      setRegLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    void loadOwnerRegistry();
  }, [loadOwnerRegistry]);

  const handleToggleActivation = async (nextMode: 'PRE_LICENSED' | 'LICENSED_LIVE') => {
    if (!authFetch) return;
    setBannerMsg(null);
    setActivationBusy(true);
    try {
      const res = await authFetch('/api/owner/avalon-pay/activation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: nextMode,
          licenseRef: licenseRefInput.trim(),
          trustBankName: trustBankInput.trim(),
          trustAccountRef: trustAccInput.trim(),
          confirmLegalApproval: confirmLegalInput,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        settings?: OwnerAvalonPaySettings;
        audit?: OwnerAvalonPayAudit[];
      };
      if (!res.ok || !data.settings) {
        setBannerMsg({
          type: 'err',
          text: data.error || t('Imeshindwa kubadili hali ya usajili.', 'Failed to update mode.'),
        });
        return;
      }
      setRegSettings(data.settings);
      if (Array.isArray(data.audit)) setAuditEntries(data.audit);
      setShowActivateForm(false);
      setBannerMsg({
        type: 'ok',
        text:
          nextMode === 'LICENSED_LIVE'
            ? t(
                `Hongera! Avalon Pay sasa IMEWASHWA (IMESAJILIWA · ${data.settings.licenseRef}). Ukurasa wa nje umefunguka mara moja!`,
                `Avalon Pay is now ACTIVATED (${data.settings.licenseRef}). Public status updated instantly!`
              )
            : t(
                'Avalon Pay imerudishwa kwenye hali ya MAJARIBIO (PRE_LICENSED). Deposit/Withdraw zimefungwa tena.',
                'Avalon Pay paused back to PRE_LICENSED trial mode.'
              ),
      });
    } catch {
      setBannerMsg({
        type: 'err',
        text: t('Hitilafu ya mtandao.', 'Network error updating activation.'),
      });
    } finally {
      setActivationBusy(false);
    }
  };

  const handleUpdateRealAccountStatus = async (
    id: string,
    nextStatus: 'TRIAL' | 'ACTIVE' | 'FROZEN'
  ) => {
    if (!authFetch) return;
    setStatusBusyId(id);
    setBannerMsg(null);
    try {
      const res = await authFetch(`/api/owner/avalon-pay/accounts/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        accounts?: OwnerAvalonPayAccount[];
        audit?: OwnerAvalonPayAudit[];
      };
      if (!res.ok) {
        setBannerMsg({
          type: 'err',
          text: data.error || t('Imeshindwa kubadili hali ya akaunti.', 'Failed to update account status.'),
        });
        return;
      }
      if (Array.isArray(data.accounts)) setRealAccounts(data.accounts);
      if (Array.isArray(data.audit)) setAuditEntries(data.audit);
      setBannerMsg({
        type: 'ok',
        text: t(`Hali ya akaunti imebadilishwa kuwa ${nextStatus}.`, `Account status updated to ${nextStatus}.`),
      });
    } catch {
      setBannerMsg({ type: 'err', text: t('Hitilafu ya mtandao.', 'Network error.') });
    } finally {
      setStatusBusyId(null);
    }
  };

  const handleDeleteRealAccount = async (id: string) => {
    if (!authFetch) return;
    try {
      const res = await authFetch(`/api/owner/avalon-pay/accounts/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        accounts?: OwnerAvalonPayAccount[];
        audit?: OwnerAvalonPayAudit[];
      };
      if (Array.isArray(data.accounts)) setRealAccounts(data.accounts);
      if (Array.isArray(data.audit)) setAuditEntries(data.audit);
      setConfirmDeleteId(null);
      setBannerMsg({
        type: 'ok',
        text: t('Akaunti ya majaribio imefutwa.', 'Trial account deleted.'),
      });
    } catch {
      setBannerMsg({ type: 'err', text: t('Imeshindwa kufuta.', 'Delete failed.') });
    }
  };

  const filteredRealAccounts = useMemo(() => {
    const q = accountSearch.trim().toLowerCase();
    return realAccounts.filter((acc) => {
      if (accountStatusFilter !== 'ALL' && acc.status !== accountStatusFilter) return false;
      if (!q) return true;
      return (
        acc.fullName.toLowerCase().includes(q) ||
        acc.accountNo.toLowerCase().includes(q) ||
        acc.phone.toLowerCase().includes(q) ||
        acc.nidaNumber.toLowerCase().includes(q)
      );
    });
  }, [realAccounts, accountSearch, accountStatusFilter]);

  const realAccountCounts = useMemo(
    () => ({
      total: realAccounts.length,
      trial: realAccounts.filter((a) => a.status === 'TRIAL').length,
      active: realAccounts.filter((a) => a.status === 'ACTIVE').length,
      frozen: realAccounts.filter((a) => a.status === 'FROZEN').length,
    }),
    [realAccounts]
  );

  // Simulator state
  const [simAmount, setSimAmount] = useState(250_000);
  const [sendSharePct, setSendSharePct] = useState(35);
  const [recvSharePct, setRecvSharePct] = useState(35);
  const [monthlyVolume, setMonthlyVolume] = useState(3_000);
  const [avgMixTier, setAvgMixTier] = useState<'SMALL' | 'MEDIUM' | 'MIXED' | 'LARGE'>('MIXED');

  // Sandbox Transfer Form (Send)
  const [sendAgentId, setSendAgentId] = useState(() => sandbox.agents[0]?.id || '');
  const [senderName, setSenderName] = useState('');
  const [senderPhone, setSenderPhone] = useState('');
  const [senderIdNumber, setSenderIdNumber] = useState('');
  const [receiverName, setReceiverName] = useState('');
  const [receiverPhone, setReceiverPhone] = useState('');
  const [receiverIdType, setReceiverIdType] = useState<
    'NIDA' | 'VOTER_ID' | 'PASSPORT' | 'DRIVING_LICENSE'
  >('NIDA');
  const [receiverIdNumber, setReceiverIdNumber] = useState('');
  const [sendAmountInput, setSendAmountInput] = useState('150000');
  const [lastCreatedTransferId, setLastCreatedTransferId] = useState<string | null>(null);
  const [showPins, setShowPins] = useState(false);

  // Sandbox Payout Form (Receive)
  const [payoutAgentId, setPayoutAgentId] = useState(() => sandbox.agents[1]?.id || '');
  const [selectedTransferId, setSelectedTransferId] = useState('');
  const [payoutPinInput, setPayoutPinInput] = useState('');
  const [payoutIdCheckInput, setPayoutIdCheckInput] = useState('');
  const [faceVerified, setFaceVerified] = useState(false);

  // Agent Registration Form (Owner-only)
  const [newBizName, setNewBizName] = useState('');
  const [newRegion, setNewRegion] = useState('Dodoma');
  const [newOwnerName, setNewOwnerName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newNida, setNewNida] = useState('');
  const [newGuarantorName, setNewGuarantorName] = useState('');
  const [newGuarantorPhone, setNewGuarantorPhone] = useState('');
  const [newFloatInput, setNewFloatInput] = useState('5000000');

  // Avalon Wallet (Account Mode) Sandbox State
  const [newWalletName, setNewWalletName] = useState('');
  const [newWalletPhone, setNewWalletPhone] = useState('');
  const [newWalletNida, setNewWalletNida] = useState('');
  const [newWalletPin, setNewWalletPin] = useState('1234');
  const [depAgentId, setDepAgentId] = useState(() => sandbox.agents[0]?.id || '');
  const [depWalletId, setDepWalletId] = useState(() => sandbox.wallets[0]?.id || '');
  const [depAmountInput, setDepAmountInput] = useState('10000');
  const [wSendFromId, setWSendFromId] = useState(() => sandbox.wallets[0]?.id || '');
  const [wSendToId, setWSendToId] = useState(() => sandbox.wallets[1]?.id || '');
  const [wSendAmountInput, setWSendAmountInput] = useState('10000');
  const [wSendPinInput, setWSendPinInput] = useState('1234');
  const [wFeeMode, setWFeeMode] = useState<WalletFeeMode>('DEDUCT_FROM_AMOUNT');
  const [wdAgentId, setWdAgentId] = useState(() => sandbox.agents[1]?.id || '');
  const [wdWalletId, setWdWalletId] = useState(() => sandbox.wallets[1]?.id || '');
  const [wdAmountInput, setWdAmountInput] = useState('9000');
  const [wdPinInput, setWdPinInput] = useState('4321');
  const [wdIdMatchChecked, setWdIdMatchChecked] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sandbox));
    } catch {
      // Ignore storage quota errors in sandbox
    }
  }, [sandbox]);

  const hqSharePct = Math.max(0, 100 - sendSharePct - recvSharePct);
  const simMeta = useMemo(() => calculateAvalonPayFee(simAmount), [simAmount]);
  const simSendAgentEarn = Math.round((simMeta.fee * sendSharePct) / 100);
  const simRecvAgentEarn = Math.round((simMeta.fee * recvSharePct) / 100);
  const simHqEarn = simMeta.fee - simSendAgentEarn - simRecvAgentEarn;

  const avgFeeByMix =
    avgMixTier === 'SMALL'
      ? 1_000
      : avgMixTier === 'MEDIUM'
        ? 2_000
        : avgMixTier === 'LARGE'
          ? 5_000
          : 2_100; // realistic mix: 45% small, 40% med, 15% large
  const monthlyGrossFee = monthlyVolume * avgFeeByMix;
  const monthlyHqRevenue = Math.round((monthlyGrossFee * hqSharePct) / 100);
  const monthsTo500M =
    monthlyHqRevenue > 0 ? Math.ceil(EMI_MIN_CAPITAL_TZS / monthlyHqRevenue) : null;

  // Double-entry system invariant (covers OTC + Customer Wallets seamlessly)
  const accountingCheck = useMemo(() => {
    const totalAgentFloat = sandbox.agents.reduce((s, a) => s + a.floatBalance, 0);
    const totalWalletBalance = sandbox.wallets.reduce((s, w) => s + w.balance, 0);
    const totalAgentComm = sandbox.agents.reduce((s, a) => s + a.commissionEarned, 0);
    const pendingEscrow = sandbox.transfers
      .filter(
        (tr) =>
          tr.status === 'PENDING_OWNER_APPROVAL' ||
          tr.status === 'READY_FOR_PICKUP' ||
          tr.status === 'LOCKED'
      )
      .reduce((s, tr) => s + tr.amount + tr.fee, 0);
    const systemTotal =
      totalAgentFloat +
      totalWalletBalance +
      pendingEscrow +
      sandbox.hqRevenuePool +
      totalAgentComm;
    const balanced = systemTotal === sandbox.initialCapitalInjected;
    return {
      totalAgentFloat,
      totalWalletBalance,
      totalAgentComm,
      pendingEscrow,
      systemTotal,
      balanced,
    };
  }, [sandbox]);

  const wSendAmountNum = Math.max(0, Math.round(Number(wSendAmountInput) || 0));
  const wSendPreview = useMemo(
    () => calculateWalletTransferOutcome(wSendAmountNum, wFeeMode),
    [wSendAmountNum, wFeeMode]
  );

  const sendAmountNum = Math.max(0, Math.round(Number(sendAmountInput) || 0));
  const sendFeeMeta = calculateAvalonPayFee(sendAmountNum);

  const lastCreatedTransfer = useMemo(
    () => sandbox.transfers.find((tr) => tr.id === lastCreatedTransferId) || null,
    [sandbox.transfers, lastCreatedTransferId]
  );

  const openTransfersForPickup = useMemo(
    () =>
      sandbox.transfers.filter(
        (tr) =>
          tr.status === 'READY_FOR_PICKUP' ||
          tr.status === 'PENDING_OWNER_APPROVAL' ||
          tr.status === 'LOCKED'
      ),
    [sandbox.transfers]
  );

  const selectedPickupTransfer = useMemo(
    () => openTransfersForPickup.find((tr) => tr.id === selectedTransferId) || null,
    [openTransfersForPickup, selectedTransferId]
  );

  const handleSendTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    setBannerMsg(null);
    const senderAgent = sandbox.agents.find((a) => a.id === sendAgentId);
    if (!senderAgent || senderAgent.status !== 'ACTIVE') {
      setBannerMsg({
        type: 'err',
        text: t(
          'Chagua wakala mtumaji aliye hai (ACTIVE).',
          'Select an active sending agent.'
        ),
      });
      return;
    }
    if (sendAmountNum < 1_000 || sendAmountNum > MAX_TRANSFER_AMOUNT) {
      setBannerMsg({
        type: 'err',
        text: t(
          `Kiasi cha kutuma lazima kiwe kati ya TZS 1,000 na TZS ${MAX_TRANSFER_AMOUNT.toLocaleString('en-US')}.`,
          `Amount must be between TZS 1,000 and TZS ${MAX_TRANSFER_AMOUNT.toLocaleString('en-US')}.`
        ),
      });
      return;
    }
    const feeMeta = calculateAvalonPayFee(sendAmountNum);
    const totalDebit = sendAmountNum + feeMeta.fee;
    if (senderAgent.floatBalance < totalDebit) {
      setBannerMsg({
        type: 'err',
        text: t(
          `Salio la float ya ${senderAgent.code} (${formatTzs(senderAgent.floatBalance)}) halitoshi kwa kiasi + ada (${formatTzs(totalDebit)}).`,
          `Insufficient float on ${senderAgent.code} (${formatTzs(senderAgent.floatBalance)}) for ${formatTzs(totalDebit)}.`
        ),
      });
      return;
    }
    if (!senderName.trim() || !receiverName.trim() || receiverPhone.trim().length < 9) {
      setBannerMsg({
        type: 'err',
        text: t(
          'Jaza jina la mtumaji, mpokeaji, na namba ya simu ya mpokeaji.',
          'Fill sender name, receiver name, and receiver phone.'
        ),
      });
      return;
    }
    if (sendAmountNum >= 100_000 && !receiverIdNumber.trim()) {
      setBannerMsg({
        type: 'err',
        text: t(
          'Kwa kiasi kuanzia TZS 100,000+, lazima kuweka namba ya kitambulisho cha mpokeaji (KYC).',
          'For TZS 100,000+, receiver ID number is mandatory (KYC).'
        ),
      });
      return;
    }
    if (sendAmountNum >= 1_000_000 && !senderIdNumber.trim()) {
      setBannerMsg({
        type: 'err',
        text: t(
          'Kwa kiasi kuanzia TZS 1,000,000+, namba ya kitambulisho cha mtumaji ni lazima.',
          'For TZS 1,000,000+, sender ID number is mandatory.'
        ),
      });
      return;
    }

    const sendShare = Math.round((feeMeta.fee * sendSharePct) / 100);
    const recvShare = Math.round((feeMeta.fee * recvSharePct) / 100);
    const hqShare = feeMeta.fee - sendShare - recvShare;
    const refCode = `AVT-${Math.floor(100000 + Math.random() * 900000)}`;
    const secretPin = String(Math.floor(100000 + Math.random() * 900000));
    const now = new Date().toISOString();
    const status: SandboxTransferStatus = feeMeta.requiresOwnerApproval
      ? 'PENDING_OWNER_APPROVAL'
      : 'READY_FOR_PICKUP';

    const newTransfer: SandboxTransfer = {
      id: `tr-${Date.now()}`,
      refCode,
      senderAgentId: senderAgent.id,
      senderName: senderName.trim(),
      senderPhone: senderPhone.trim() || '0700000000',
      senderIdNumber: senderIdNumber.trim(),
      receiverName: receiverName.trim(),
      receiverPhone: receiverPhone.trim(),
      receiverIdType,
      receiverIdNumber: receiverIdNumber.trim(),
      amount: sendAmountNum,
      fee: feeMeta.fee,
      senderAgentFeeShare: sendShare,
      receiverAgentFeeShare: recvShare,
      hqFeeShare: hqShare,
      secretPin,
      pinAttempts: 0,
      status,
      createdAt: now,
    };

    const prevHash = sandbox.ledger[0]?.hashPreview || '00000000';
    const ledEntry: SandboxLedgerEntry = {
      id: `led-${Date.now()}`,
      timestamp: now,
      refCode,
      summary: `Kutumwa ${formatTzs(sendAmountNum)} + ada ${formatTzs(feeMeta.fee)} (${senderAgent.code} -> Escrow)`,
      debitAccount: `FLOAT:${senderAgent.code}`,
      creditAccount: 'ESCROW:PENDING_PAYOUT',
      amount: totalDebit,
      hashPreview: makeShortHash(`${prevHash}|${refCode}|${totalDebit}|${now}`),
    };

    setSandbox((prev) => ({
      ...prev,
      agents: prev.agents.map((a) =>
        a.id === senderAgent.id ? { ...a, floatBalance: a.floatBalance - totalDebit } : a
      ),
      transfers: [newTransfer, ...prev.transfers],
      ledger: [ledEntry, ...prev.ledger].slice(0, 60),
    }));
    setLastCreatedTransferId(newTransfer.id);
    setSelectedTransferId(newTransfer.id);
    setPayoutPinInput('');
    setPayoutIdCheckInput('');
    setFaceVerified(false);
    setBannerMsg({
      type: 'ok',
      text: status === 'PENDING_OWNER_APPROVAL'
        ? t(
            `Muamala ${refCode} (${formatTzs(sendAmountNum)}) umetumwa na umesubiri IDHINI YA MMILIKI (1M–10M).`,
            `Transfer ${refCode} submitted and awaiting Owner high-value release.`
          )
        : t(
            `Muamala ${refCode} uko tayari kupokelewa! PIN ya siri ya majaribio ni ${secretPin} (mtumaji tu anampa mpokeaji).`,
            `Transfer ${refCode} ready for pickup! Sandbox secret PIN: ${secretPin}.`
          ),
    });
  };

  const handleOwnerReleaseTransfer = (transferId: string) => {
    const tr = sandbox.transfers.find((x) => x.id === transferId);
    if (!tr || tr.status !== 'PENDING_OWNER_APPROVAL') return;
    setSandbox((prev) => ({
      ...prev,
      transfers: prev.transfers.map((x) =>
        x.id === transferId ? { ...x, status: 'READY_FOR_PICKUP' } : x
      ),
    }));
    setBannerMsg({
      type: 'ok',
      text: t(
        `Idhini imetolewa kwa ${tr.refCode}. Sasa wakala mpokeaji anaweza kulipa baada ya kuhakiki PIN na NIDA.`,
        `Owner approved ${tr.refCode}. Ready for PIN + ID verified payout.`
      ),
    });
  };

  const handleVerifyAndPayout = (e: React.FormEvent) => {
    e.preventDefault();
    setBannerMsg(null);
    const tr = sandbox.transfers.find((x) => x.id === selectedTransferId);
    const recvAgent = sandbox.agents.find((a) => a.id === payoutAgentId);
    if (!tr || !recvAgent) {
      setBannerMsg({
        type: 'err',
        text: t('Chagua muamala na wakala mpokeaji.', 'Select a transfer and receiving agent.'),
      });
      return;
    }
    if (recvAgent.status !== 'ACTIVE') {
      setBannerMsg({
        type: 'err',
        text: t('Wakala huyu amesimamishwa (FROZEN).', 'Selected receiving agent is frozen.'),
      });
      return;
    }
    if (tr.status === 'PENDING_OWNER_APPROVAL') {
      setBannerMsg({
        type: 'err',
        text: t(
          'Muamala huu wa 1M–10M unasubiri idhini ya Owner kwanza.',
          'This high-value transfer awaits Owner approval first.'
        ),
      });
      return;
    }
    if (tr.status === 'LOCKED') {
      setBannerMsg({
        type: 'err',
        text: t(
          'Muamala umefungwa baada ya PIN kukosewa mara 3. Owner pekee anaweza kuufungua au kuurejesha.',
          'Transfer locked after 3 failed PIN attempts. Owner must review.'
        ),
      });
      return;
    }
    if (tr.status !== 'READY_FOR_PICKUP') {
      setBannerMsg({
        type: 'err',
        text: t('Muamala huu tayari umeshalipwa au umerejeshwa.', 'Transfer already paid or reversed.'),
      });
      return;
    }
    if (!faceVerified) {
      setBannerMsg({
        type: 'err',
        text: t(
          'Lazima wakala athibitishe amelinganisha uso wa mpokeaji na kitambulisho.',
          'Agent must confirm face-to-ID verification.'
        ),
      });
      return;
    }
    if (tr.receiverIdNumber && payoutIdCheckInput.trim().toLowerCase() !== tr.receiverIdNumber.trim().toLowerCase()) {
      setBannerMsg({
        type: 'err',
        text: t(
          'Namba ya kitambulisho hailingani na iliyosajiliwa kwa mpokeaji.',
          'ID number does not match the registered recipient.'
        ),
      });
      return;
    }
    if (payoutPinInput.trim() !== tr.secretPin) {
      const nextAttempts = tr.pinAttempts + 1;
      const shouldLock = nextAttempts >= 3;
      setSandbox((prev) => ({
        ...prev,
        transfers: prev.transfers.map((x) =>
          x.id === tr.id
            ? { ...x, pinAttempts: nextAttempts, status: shouldLock ? 'LOCKED' : x.status }
            : x
        ),
      }));
      setBannerMsg({
        type: 'err',
        text: shouldLock
          ? t(
              'PIN imekosewa mara 3! Muamala UMEFUNGWA kiusalama (LOCKED) kuzuia wizi.',
              '3 wrong PIN attempts! Transfer LOCKED for security.'
            )
          : t(
              `PIN si sahihi (${nextAttempts}/3). Ukikosea mara 3 muamala unafungwa.`,
              `Invalid PIN (${nextAttempts}/3). Locks after 3 attempts.`
            ),
      });
      return;
    }

    const now = new Date().toISOString();
    const prevHash = sandbox.ledger[0]?.hashPreview || '00000000';
    const ledEntry: SandboxLedgerEntry = {
      id: `led-${Date.now()}`,
      timestamp: now,
      refCode: tr.refCode,
      summary: `Malipo yamethibitishwa kwa ${tr.receiverName} kupitia ${recvAgent.code} (HQ +${formatTzs(tr.hqFeeShare)})`,
      debitAccount: 'ESCROW:PENDING_PAYOUT',
      creditAccount: `FLOAT:${recvAgent.code} + COMM_POOL`,
      amount: tr.amount + tr.fee,
      hashPreview: makeShortHash(`${prevHash}|PAYOUT|${tr.refCode}|${now}`),
    };

    setSandbox((prev) => ({
      ...prev,
      hqRevenuePool: prev.hqRevenuePool + tr.hqFeeShare,
      agents: prev.agents.map((a) => {
        let nextFloat = a.floatBalance;
        let nextComm = a.commissionEarned;
        if (a.id === recvAgent.id) {
          nextFloat += tr.amount;
          nextComm += tr.receiverAgentFeeShare;
        }
        if (a.id === tr.senderAgentId) {
          nextComm += tr.senderAgentFeeShare;
        }
        return { ...a, floatBalance: nextFloat, commissionEarned: nextComm };
      }),
      transfers: prev.transfers.map((x) =>
        x.id === tr.id
          ? { ...x, status: 'PAID_OUT', receivingAgentId: recvAgent.id, paidOutAt: now }
          : x
      ),
      ledger: [ledEntry, ...prev.ledger].slice(0, 60),
    }));
    setPayoutPinInput('');
    setPayoutIdCheckInput('');
    setFaceVerified(false);
    setSelectedTransferId('');
    setBannerMsg({
      type: 'ok',
      text: t(
        `Imethibitishwa! ${formatTzs(tr.amount)} imelipwa kwa ${tr.receiverName} (${recvAgent.code}). Kamisheni: Mtumaji ${formatTzs(tr.senderAgentFeeShare)}, Mpokeaji ${formatTzs(tr.receiverAgentFeeShare)}, HQ ${formatTzs(tr.hqFeeShare)}.`,
        `Verified & paid out ${formatTzs(tr.amount)} to ${tr.receiverName}!`
      ),
    });
  };

  const handleReverseTransfer = (transferId: string) => {
    const tr = sandbox.transfers.find((x) => x.id === transferId);
    if (!tr || tr.status === 'PAID_OUT' || tr.status === 'REVERSED') return;
    const totalRefund = tr.amount + tr.fee;
    const now = new Date().toISOString();
    const prevHash = sandbox.ledger[0]?.hashPreview || '00000000';
    setSandbox((prev) => ({
      ...prev,
      agents: prev.agents.map((a) =>
        a.id === tr.senderAgentId ? { ...a, floatBalance: a.floatBalance + totalRefund } : a
      ),
      transfers: prev.transfers.map((x) =>
        x.id === tr.id ? { ...x, status: 'REVERSED' } : x
      ),
      ledger: [
        {
          id: `led-${Date.now()}`,
          timestamp: now,
          refCode: tr.refCode,
          summary: `Owner amerejesha muamala ${tr.refCode} kwenye float ya wakala mtumaji`,
          debitAccount: 'ESCROW:PENDING_PAYOUT',
          creditAccount: 'FLOAT:SENDER_REFUND',
          amount: totalRefund,
          hashPreview: makeShortHash(`${prevHash}|REV|${tr.refCode}|${now}`),
        },
        ...prev.ledger,
      ].slice(0, 60),
    }));
    setBannerMsg({
      type: 'ok',
      text: t(
        `Muamala ${tr.refCode} umerejeshwa kikamilifu (${formatTzs(totalRefund)}).`,
        `Transfer ${tr.refCode} reversed cleanly.`
      ),
    });
  };

  const handleRegisterAgent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBizName.trim() || !newOwnerName.trim() || !newPhone.trim() || !newGuarantorName.trim()) {
      setBannerMsg({
        type: 'err',
        text: t(
          'Jaza jina la duka, mmiliki/wakala, simu, na mdhamini.',
          'Fill business name, agent name, phone, and guarantor.'
        ),
      });
      return;
    }
    const startFloat = Math.max(0, Math.round(Number(newFloatInput) || 0));
    const nextIdx = sandbox.agents.length + 1;
    const code = `AV-AG-${String(nextIdx).padStart(3, '0')}`;
    const now = new Date().toISOString();
    const newAgent: SandboxAgent = {
      id: `sb-ag-${Date.now()}`,
      code,
      businessName: newBizName.trim(),
      region: newRegion.trim() || 'Dar es Salaam',
      ownerName: newOwnerName.trim(),
      phone: newPhone.trim(),
      nidaNumber: newNida.trim() || '-',
      guarantorName: newGuarantorName.trim(),
      guarantorPhone: newGuarantorPhone.trim() || '-',
      floatBalance: startFloat,
      floatCap: Math.max(10_000_000, startFloat * 2),
      commissionEarned: 0,
      status: 'ACTIVE',
      createdAt: now,
    };
    const prevHash = sandbox.ledger[0]?.hashPreview || '00000000';
    setSandbox((prev) => ({
      ...prev,
      initialCapitalInjected: prev.initialCapitalInjected + startFloat,
      agents: [...prev.agents, newAgent],
      ledger:
        startFloat > 0
          ? [
              {
                id: `led-${Date.now()}`,
                timestamp: now,
                refCode: code,
                summary: `Usajili wa wakala ${code} (${newAgent.businessName}) + float ya awali`,
                debitAccount: 'TRUST_BANK_SANDBOX',
                creditAccount: `FLOAT:${code}`,
                amount: startFloat,
                hashPreview: makeShortHash(`${prevHash}|${code}|${startFloat}`),
              },
              ...prev.ledger,
            ].slice(0, 60)
          : prev.ledger,
    }));
    setNewBizName('');
    setNewOwnerName('');
    setNewPhone('');
    setNewNida('');
    setNewGuarantorName('');
    setNewGuarantorPhone('');
    setBannerMsg({
      type: 'ok',
      text: t(
        `Wakala wa majaribio ${code} amesajiliwa na Owner pekee.`,
        `Sandbox agent ${code} registered by Owner.`
      ),
    });
  };

  const handleToggleAgentFreeze = (agentId: string) => {
    setSandbox((prev) => ({
      ...prev,
      agents: prev.agents.map((a) =>
        a.id === agentId
          ? { ...a, status: a.status === 'ACTIVE' ? 'FROZEN' : 'ACTIVE' }
          : a
      ),
    }));
  };

  const handleCreateWallet = (e: React.FormEvent) => {
    e.preventDefault();
    setBannerMsg(null);
    if (!newWalletName.trim() || newWalletPhone.trim().length < 9) {
      setBannerMsg({
        type: 'err',
        text: t(
          'Jaza jina kamili la mteja na namba yake ya simu.',
          'Fill customer full name and phone number.'
        ),
      });
      return;
    }
    if (!/^\d{4}$/.test(newWalletPin.trim())) {
      setBannerMsg({
        type: 'err',
        text: t('PIN ya akaunti lazima iwe tarakimu 4.', 'Wallet PIN must be 4 digits.'),
      });
      return;
    }
    const accNo = `AV-W-${String(sandbox.wallets.length + 1).padStart(3, '0')}`;
    const newWallet: SandboxWallet = {
      id: `sb-w-${Date.now()}`,
      accountNo: accNo,
      fullName: newWalletName.trim(),
      phone: newWalletPhone.trim(),
      nidaNumber: newWalletNida.trim() || '-',
      pin: newWalletPin.trim(),
      balance: 0,
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
    };
    setSandbox((prev) => ({
      ...prev,
      wallets: [...prev.wallets, newWallet],
    }));
    setNewWalletName('');
    setNewWalletPhone('');
    setNewWalletNida('');
    setBannerMsg({
      type: 'ok',
      text: t(
        `Akaunti ya majaribio ${accNo} (${newWallet.fullName}) imefunguliwa!`,
        `Sandbox wallet ${accNo} (${newWallet.fullName}) created!`
      ),
    });
  };

  const handleWalletDeposit = (e: React.FormEvent) => {
    e.preventDefault();
    setBannerMsg(null);
    const agent = sandbox.agents.find((a) => a.id === depAgentId);
    const wallet = sandbox.wallets.find((w) => w.id === depWalletId);
    const amt = Math.max(0, Math.round(Number(depAmountInput) || 0));
    if (!agent || agent.status !== 'ACTIVE' || !wallet) {
      setBannerMsg({
        type: 'err',
        text: t('Chagua wakala aliye hai na akaunti ya mteja.', 'Select an active agent and customer wallet.'),
      });
      return;
    }
    if (amt < 1_000 || amt > MAX_TRANSFER_AMOUNT) {
      setBannerMsg({
        type: 'err',
        text: t('Kiasi cha kuweka kiwe kati ya TZS 1,000 na TZS 10,000,000.', 'Deposit must be TZS 1,000–10,000,000.'),
      });
      return;
    }
    if (agent.floatBalance < amt) {
      setBannerMsg({
        type: 'err',
        text: t(
          `Float ya ${agent.code} (${formatTzs(agent.floatBalance)}) haitoshi kwa deposit hii.`,
          `Insufficient float on ${agent.code}.`
        ),
      });
      return;
    }
    const now = new Date().toISOString();
    const refCode = `AVD-${Math.floor(100000 + Math.random() * 900000)}`;
    const prevHash = sandbox.ledger[0]?.hashPreview || '00000000';
    setSandbox((prev) => ({
      ...prev,
      agents: prev.agents.map((a) =>
        a.id === agent.id ? { ...a, floatBalance: a.floatBalance - amt } : a
      ),
      wallets: prev.wallets.map((w) =>
        w.id === wallet.id ? { ...w, balance: w.balance + amt } : w
      ),
      ledger: [
        {
          id: `led-${Date.now()}`,
          timestamp: now,
          refCode,
          summary: `Deposit (Bure TZS 0): ${wallet.accountNo} ${wallet.fullName} kupitia ${agent.code}`,
          debitAccount: `FLOAT:${agent.code}`,
          creditAccount: `WALLET:${wallet.accountNo}`,
          amount: amt,
          hashPreview: makeShortHash(`${prevHash}|DEP|${refCode}|${amt}`),
        },
        ...prev.ledger,
      ].slice(0, 60),
    }));
    setBannerMsg({
      type: 'ok',
      text: t(
        `Imefanikiwa! ${formatTzs(amt)} imewekwa bure kwenye akaunti ${wallet.accountNo} (${wallet.fullName}).`,
        `Deposited ${formatTzs(amt)} (fee TZS 0) into ${wallet.accountNo}.`
      ),
    });
  };

  const handleWalletSend = (e: React.FormEvent) => {
    e.preventDefault();
    setBannerMsg(null);
    const fromW = sandbox.wallets.find((w) => w.id === wSendFromId);
    const toW = sandbox.wallets.find((w) => w.id === wSendToId);
    if (!fromW || !toW) {
      setBannerMsg({ type: 'err', text: t('Chagua akaunti zote mbili.', 'Select both wallets.') });
      return;
    }
    if (fromW.id === toW.id) {
      setBannerMsg({
        type: 'err',
        text: t('Huwezi kutuma pesa kwenda akaunti ileile.', 'Sender and receiver wallets must differ.'),
      });
      return;
    }
    if (wSendPinInput.trim() !== fromW.pin) {
      setBannerMsg({
        type: 'err',
        text: t(
          `PIN ya akaunti ya ${fromW.accountNo} si sahihi (PIN ya mfano: ${fromW.pin}).`,
          `Invalid PIN for ${fromW.accountNo} (demo PIN: ${fromW.pin}).`
        ),
      });
      return;
    }
    if (!wSendPreview.valid) {
      setBannerMsg({ type: 'err', text: wSendPreview.errorSw || 'Kiasi si sahihi.' });
      return;
    }
    if (fromW.balance < wSendPreview.senderDebit) {
      setBannerMsg({
        type: 'err',
        text: t(
          `Salio la ${fromW.accountNo} (${formatTzs(fromW.balance)}) halitoshi kwa makato ya ${formatTzs(wSendPreview.senderDebit)}. ${
            wFeeMode === 'SENDER_PAYS'
              ? 'Jaribu kubadili mtindo uwe "Kata Kwenye Kiasi" au weka pesa zaidi.'
              : 'Weka pesa (Deposit) kwanza.'
          }`,
          `Insufficient balance (${formatTzs(fromW.balance)}) for ${formatTzs(wSendPreview.senderDebit)}.`
        ),
      });
      return;
    }
    const now = new Date().toISOString();
    const refCode = `AVW-${Math.floor(100000 + Math.random() * 900000)}`;
    const prevHash = sandbox.ledger[0]?.hashPreview || '00000000';
    setSandbox((prev) => ({
      ...prev,
      hqRevenuePool: prev.hqRevenuePool + wSendPreview.fee,
      wallets: prev.wallets.map((w) => {
        if (w.id === fromW.id) return { ...w, balance: w.balance - wSendPreview.senderDebit };
        if (w.id === toW.id) return { ...w, balance: w.balance + wSendPreview.receiverCredit };
        return w;
      }),
      ledger: [
        {
          id: `led-${Date.now()}`,
          timestamp: now,
          refCode,
          summary:
            wFeeMode === 'DEDUCT_FROM_AMOUNT'
              ? `Wallet->Wallet (Ada imekatwa kwenye kiasi): ${fromW.accountNo} -${formatTzs(wSendPreview.senderDebit)} -> ${toW.accountNo} +${formatTzs(wSendPreview.receiverCredit)} (Ada ${formatTzs(wSendPreview.fee)})`
              : `Wallet->Wallet (Mtumaji kalipa ada): ${fromW.accountNo} -${formatTzs(wSendPreview.senderDebit)} -> ${toW.accountNo} +${formatTzs(wSendPreview.receiverCredit)} (Ada ${formatTzs(wSendPreview.fee)})`,
          debitAccount: `WALLET:${fromW.accountNo}`,
          creditAccount: `WALLET:${toW.accountNo} + HQ_FEE`,
          amount: wSendPreview.senderDebit,
          hashPreview: makeShortHash(`${prevHash}|W2W|${refCode}|${wSendPreview.senderDebit}`),
        },
        ...prev.ledger,
      ].slice(0, 60),
    }));
    setWdWalletId(toW.id);
    setWdAmountInput(String(wSendPreview.receiverCredit));
    setWdPinInput(toW.pin);
    setBannerMsg({
      type: 'ok',
      text: t(
        `Uhamisho ${refCode} umefanikiwa! ${fromW.accountNo} amekatwa ${formatTzs(wSendPreview.senderDebit)}, ada ni ${formatTzs(wSendPreview.fee)}, na ${toW.accountNo} amepokea ${formatTzs(wSendPreview.receiverCredit)}.`,
        `Transfer ${refCode} complete! Sent debit ${formatTzs(wSendPreview.senderDebit)}, fee ${formatTzs(wSendPreview.fee)}, received ${formatTzs(wSendPreview.receiverCredit)}.`
      ),
    });
  };

  const handleWalletWithdraw = (e: React.FormEvent) => {
    e.preventDefault();
    setBannerMsg(null);
    const agent = sandbox.agents.find((a) => a.id === wdAgentId);
    const wallet = sandbox.wallets.find((w) => w.id === wdWalletId);
    const amt = Math.max(0, Math.round(Number(wdAmountInput) || 0));
    if (!agent || agent.status !== 'ACTIVE' || !wallet) {
      setBannerMsg({
        type: 'err',
        text: t('Chagua wakala aliye hai na akaunti ya mteja.', 'Select an active agent and customer wallet.'),
      });
      return;
    }
    if (!wdIdMatchChecked) {
      setBannerMsg({
        type: 'err',
        text: t(
          'Wakala lazima athibitishe amekagua Kitambulisho (NIDA) na uso wa mteja.',
          'Agent must confirm ID and face check.'
        ),
      });
      return;
    }
    if (wdPinInput.trim() !== wallet.pin) {
      setBannerMsg({
        type: 'err',
        text: t(
          `PIN ya mteja si sahihi (PIN ya mfano kwa ${wallet.accountNo}: ${wallet.pin}).`,
          `Invalid wallet PIN (demo PIN for ${wallet.accountNo}: ${wallet.pin}).`
        ),
      });
      return;
    }
    if (amt < 500 || wallet.balance < amt) {
      setBannerMsg({
        type: 'err',
        text: t(
          `Salio la ${wallet.accountNo} (${formatTzs(wallet.balance)}) halitoshi kutoa ${formatTzs(amt)}.`,
          `Insufficient wallet balance (${formatTzs(wallet.balance)}) for ${formatTzs(amt)}.`
        ),
      });
      return;
    }
    const now = new Date().toISOString();
    const refCode = `AVO-${Math.floor(100000 + Math.random() * 900000)}`;
    const prevHash = sandbox.ledger[0]?.hashPreview || '00000000';
    setSandbox((prev) => ({
      ...prev,
      agents: prev.agents.map((a) =>
        a.id === agent.id ? { ...a, floatBalance: a.floatBalance + amt } : a
      ),
      wallets: prev.wallets.map((w) =>
        w.id === wallet.id ? { ...w, balance: w.balance - amt } : w
      ),
      ledger: [
        {
          id: `led-${Date.now()}`,
          timestamp: now,
          refCode,
          summary: `Withdraw Cash (Bure TZS 0): ${wallet.accountNo} -> cash kutoka ${agent.code}`,
          debitAccount: `WALLET:${wallet.accountNo}`,
          creditAccount: `FLOAT:${agent.code}`,
          amount: amt,
          hashPreview: makeShortHash(`${prevHash}|WDR|${refCode}|${amt}`),
        },
        ...prev.ledger,
      ].slice(0, 60),
    }));
    setWdIdMatchChecked(false);
    setBannerMsg({
      type: 'ok',
      text: t(
        `Imethibitishwa (${refCode})! Wakala ${agent.code} amempa ${wallet.fullName} cash ${formatTzs(amt)} (bila kukatwa mara ya pili).`,
        `Paid out ${formatTzs(amt)} cash to ${wallet.fullName} at ${agent.code}!`
      ),
    });
  };

  const handleResetSandbox = () => {
    const fresh = createInitialSandboxState();
    setSandbox(fresh);
    setSendAgentId(fresh.agents[0]?.id || '');
    setPayoutAgentId(fresh.agents[1]?.id || '');
    setDepAgentId(fresh.agents[0]?.id || '');
    setDepWalletId(fresh.wallets[0]?.id || '');
    setWSendFromId(fresh.wallets[0]?.id || '');
    setWSendToId(fresh.wallets[1]?.id || '');
    setWdAgentId(fresh.agents[1]?.id || '');
    setWdWalletId(fresh.wallets[1]?.id || '');
    setLastCreatedTransferId(null);
    setSelectedTransferId('');
    setBannerMsg({
      type: 'ok',
      text: t(
        'Majaribio ya Avalon Pay yamerejeshwa upya (Reset).',
        'Avalon Pay sandbox reset to initial state.'
      ),
    });
  };

  return (
    <div className="space-y-5 pb-10">
      {/* Top Blueprint Banner */}
      <section className="bg-[#071942] text-white rounded-2xl border border-[#0f2b66] p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="font-mono text-[11px] font-semibold tracking-wider text-amber-300 uppercase">
              {t(
                'Dira ya Miaka 10 (2036) · Modi ya Mpango & Majaribio (Sandbox)',
                '10-Year Vision (2036) · Blueprint & Sandbox Mode'
              )}
            </div>
            <h1 className="font-display font-bold text-xl sm:text-2xl text-white">
              {t(
                'Avalon Pay — Mtandao wa Avalon-to-Avalon',
                'Avalon Pay — Closed-Loop Agent Network'
              )}
            </h1>
            <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
              {t(
                'Sehemu hii imetengwa kikamilifu na hesabu za pesa halisi za mfumo wako. Inakusaidia kupima bei nafuu za kutuma pesa, usajili wa mawakala na Owner pekee, uhakiki wa pande mbili (PIN + NIDA), na mwongozo wa kisheria wa Benki Kuu ya Tanzania (BoT).',
                'Completely isolated from live cash and accounting ledgers. Test affordable flat-fee tiers, Owner-only agent onboarding, dual PIN + ID verification, and the Bank of Tanzania regulatory roadmap.'
              )}
            </p>
          </div>
          <div className="grid grid-cols-3 gap-2.5 shrink-0 text-xs">
            <div className="bg-white/10 rounded-xl px-3.5 py-2.5 border border-white/15">
              <div className="text-[10px] text-slate-300">
                {t('Chini ya 100k', 'Under 100k')}
              </div>
              <div className="font-display font-bold text-base text-amber-300 tabular-nums">
                1,000/=
              </div>
            </div>
            <div className="bg-white/10 rounded-xl px-3.5 py-2.5 border border-white/15">
              <div className="text-[10px] text-slate-300">100k – 999k</div>
              <div className="font-display font-bold text-base text-amber-300 tabular-nums">
                2,000/=
              </div>
            </div>
            <div className="bg-white/10 rounded-xl px-3.5 py-2.5 border border-white/15">
              <div className="text-[10px] text-slate-300">1M – 10M</div>
              <div className="font-display font-bold text-base text-amber-300 tabular-nums">
                5,000/=
              </div>
            </div>
          </div>
        </div>

        {/* Non-live Safety Notice */}
        <div className="mt-4 pt-3 border-t border-white/15 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-200">
          <div className="inline-flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>
              {t(
                'TAHADHARI YA KISHERIA: Hakuna pesa halisi inayotumwa hapa. Huduma ya umma itafunguliwa tu baada ya leseni ya Benki Kuu (BoT) / Sandbox Rasmi.',
                'REGULATORY NOTICE: Zero live money movement. Public launch requires Bank of Tanzania approval/licensing.'
              )}
            </span>
          </div>
          <span className="font-mono text-white/80 whitespace-nowrap tabular-nums">
            {accountingCheck.balanced
              ? t('Ledger Balance: SAWA 100%', 'Ledger Check: BALANCED')
              : t('Ledger Balance: KAGUA', 'Ledger Check: MISMATCH')}
          </span>
        </div>
      </section>

      {/* Owner Regulatory License Activation Gate (One-Click Go-Live / Pause) */}
      {authFetch && (
        <section
          className={`rounded-xl border p-4 text-xs space-y-3 ${
            regSettings?.isRegistered
              ? 'bg-emerald-50/70 border-emerald-300'
              : 'bg-white border-amber-300'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="font-mono text-[11px] font-bold uppercase tracking-wide flex items-center gap-1.5">
                {regSettings?.isRegistered ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                    <span className="text-emerald-800">
                      {t('HALI YA SASA: IMESAJILIWA (LIVE)', 'STATUS: REGISTERED (LIVE)')}
                    </span>
                  </>
                ) : (
                  <>
                    <Lock className="w-4 h-4 text-amber-700" />
                    <span className="text-amber-800">
                      {t(
                        'HALI YA SASA: MAJARIBIO (HAIJASAJILIWA BADO)',
                        'STATUS: PRE-LICENSED (TRIAL MODE)'
                      )}
                    </span>
                  </>
                )}
              </div>
              <p className="text-slate-600 leading-relaxed">
                {regSettings?.isRegistered
                  ? t(
                      `Leseni: ${regSettings.licenseRef || '-'} · Trust Bank: ${regSettings.trustBankName || '-'} · Akaunti zilizofunguliwa: ${realAccounts.length}.`,
                      `License: ${regSettings.licenseRef || '-'} · Registered accounts: ${realAccounts.length}.`
                    )
                  : t(
                      `Wateja wanaweza kufungua akaunti za majaribio (${realAccounts.length} zimefunguliwa) ila Deposit/Send/Withdraw zimefungwa na seva. Ukikamilisha usajili wa BoT, bonyeza hapa ili kuwasha huduma mara moja bila kuandika code.`,
                      `Public users can pre-register trial accounts (${realAccounts.length} saved) while Deposit/Send/Withdraw are server-locked. Flip the switch once BoT licensing completes.`
                    )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('PUBLIC_ACCOUNTS');
                  setBannerMsg(null);
                }}
                className="px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[#071942] font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Users className="w-3.5 h-3.5 text-amber-700" />
                <span>
                  {t(`Simamia Akaunti (${realAccounts.length})`, `Manage Accounts (${realAccounts.length})`)}
                </span>
              </button>
              <button
                type="button"
                disabled={regLoading}
                onClick={() => void loadOwnerRegistry()}
                className="px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
              >
                {regLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5" />
                )}
                <span>{t('Sasisha', 'Refresh')}</span>
              </button>
              {regSettings?.isRegistered ? (
                <button
                  type="button"
                  disabled={activationBusy}
                  onClick={() => void handleToggleActivation('PRE_LICENSED')}
                  className="px-3.5 py-2 rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-800 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>{t('Simamisha (Rudi Majaribio)', 'Pause to Trial')}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowActivateForm((v) => !v)}
                  className="px-3.5 py-2 rounded-lg bg-[#071942] hover:bg-[#0d2763] text-amber-300 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>
                    {showActivateForm
                      ? t('Funga Fomu', 'Close Form')
                      : t('Ruhusu Huduma (Imesajiliwa)', 'Activate Licensed Live')}
                  </span>
                </button>
              )}
            </div>
          </div>

          {showActivateForm && !regSettings?.isRegistered && (
            <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  {t('Namba ya Leseni / Kibali cha BoT *', 'BoT License / Approval Ref *')}
                </label>
                <input
                  value={licenseRefInput}
                  onChange={(e) => setLicenseRefInput(e.target.value)}
                  placeholder="Mfano: BOT/NPS/2036/001"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  {t('Benki ya Trust Account', 'Trust Account Bank')}
                </label>
                <input
                  value={trustBankInput}
                  onChange={(e) => setTrustBankInput(e.target.value)}
                  placeholder="Mfano: CRDB / NMB Trust"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  {t('Namba ya Akaunti (Trust)', 'Trust Account No.')}
                </label>
                <input
                  value={trustAccInput}
                  onChange={(e) => setTrustAccInput(e.target.value)}
                  placeholder="0150..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                />
              </div>
              <label className="sm:col-span-2 flex items-start gap-2 cursor-pointer rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                <input
                  type="checkbox"
                  checked={confirmLegalInput}
                  onChange={(e) => setConfirmLegalInput(e.target.checked)}
                  className="mt-0.5 accent-[#071942]"
                />
                <span className="text-[11px] text-slate-700 leading-snug">
                  {t(
                    'Nathibitisha kama Mmiliki (Owner) kuwa Avalon Pay imepata usajili halali / idhini ya Benki Kuu ya Tanzania (BoT) na niko tayari kufungua huduma hii.',
                    'I confirm as Owner that Avalon Pay holds official BoT approval/licensing and may switch to LIVE mode.'
                  )}
                </span>
              </label>
              <button
                type="button"
                disabled={activationBusy}
                onClick={() => void handleToggleActivation('LICENSED_LIVE')}
                className="py-2 px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {activationBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                <span>{t('Washa Avalon Pay LIVE', 'Confirm & Go Live')}</span>
              </button>
            </div>
          )}
        </section>
      )}

      {/* Navigation Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl px-2 flex items-center gap-1 overflow-x-auto">
        {[
          ...(authFetch
            ? [
                {
                  id: 'PUBLIC_ACCOUNTS' as const,
                  label: `${t('Akaunti za Wateja', 'Customer Accounts')} (${realAccounts.length})`,
                  icon: Users,
                },
              ]
            : []),
          {
            id: 'SIMULATOR' as const,
            label: t('Bei & Uchumi', 'Fees & Economics'),
            icon: Calculator,
          },
          {
            id: 'SANDBOX' as const,
            label: t('Bila Akaunti (PIN/ID)', 'Cash-to-Cash (OTC)'),
            icon: ArrowLeftRight,
          },
          {
            id: 'WALLETS' as const,
            label: `${t('Wallet Sandbox', 'Sandbox Wallets')} (${sandbox.wallets.length})`,
            icon: Wallet,
          },
          {
            id: 'AGENTS' as const,
            label: `${t('Mawakala (Owner Pekee)', 'Agent Registry')} (${authFetch ? realAgents.length : sandbox.agents.length})`,
            icon: UserPlus,
          },
          {
            id: 'LEGAL' as const,
            label: t('Sheria za TZ & Ramani', 'BoT Law & Roadmap'),
            icon: BookOpen,
          },
        ].map((tabItem) => {
          const Icon = tabItem.icon;
          const active = activeTab === tabItem.id;
          return (
            <button
              key={tabItem.id}
              type="button"
              onClick={() => {
                setActiveTab(tabItem.id);
                setBannerMsg(null);
              }}
              className={`px-3.5 py-3 text-xs font-semibold border-b-2 transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                active
                  ? 'border-[#071942] text-[#071942]'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tabItem.label}</span>
            </button>
          );
        })}
      </div>

      {bannerMsg && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium flex items-center justify-between gap-2 ${
            bannerMsg.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span>{bannerMsg.text}</span>
          <button
            type="button"
            onClick={() => setBannerMsg(null)}
            className="text-[11px] font-semibold underline cursor-pointer shrink-0"
          >
            {t('Funga', 'Dismiss')}
          </button>
        </div>
      )}

      {/* TAB 0 (OWNER): PUBLIC CUSTOMER ACCOUNTS MANAGEMENT (SQLITE) */}
      {activeTab === 'PUBLIC_ACCOUNTS' && authFetch && (
        <div className="space-y-4 text-xs">
          {/* Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] text-slate-500">{t('Jumla ya Akaunti', 'Total Accounts')}</div>
              <div className="font-display font-bold text-xl text-[#071942] tabular-nums mt-0.5">
                {realAccountCounts.total}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] text-slate-500">{t('Majaribio (TRIAL)', 'Trial (TRIAL)')}</div>
              <div className="font-display font-bold text-xl text-amber-700 tabular-nums mt-0.5">
                {realAccountCounts.trial}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] text-slate-500">{t('Zilizo Hai (ACTIVE)', 'Active (ACTIVE)')}</div>
              <div className="font-display font-bold text-xl text-emerald-700 tabular-nums mt-0.5">
                {realAccountCounts.active}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] text-slate-500">{t('Zilizofungwa (FROZEN)', 'Frozen (FROZEN)')}</div>
              <div className="font-display font-bold text-xl text-rose-700 tabular-nums mt-0.5">
                {realAccountCounts.frozen}
              </div>
            </div>
          </div>

          {/* Search & Status Filter Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={accountSearch}
                onChange={(e) => setAccountSearch(e.target.value)}
                placeholder={t(
                  'Tafuta jina, namba ya akaunti (AV-W-...), simu au NIDA...',
                  'Search name, account number, phone or NIDA...'
                )}
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 text-slate-900"
              />
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
              {(
                [
                  { id: 'ALL', label: t('Zote', 'All') },
                  { id: 'TRIAL', label: t('Majaribio', 'Trial') },
                  { id: 'ACTIVE', label: t('Hai', 'Active') },
                  { id: 'FROZEN', label: t('Funga', 'Frozen') },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setAccountStatusFilter(f.id)}
                  className={`px-3 py-1.5 text-[11px] font-semibold rounded-md cursor-pointer transition-colors ${
                    accountStatusFilter === f.id
                      ? 'bg-white text-[#071942] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Accounts Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold text-slate-900">
                  {t(
                    'Akaunti Halisi Zilizofunguliwa na Wateja Kwenye Ukurasa wa Nje',
                    'Registered Public Avalon Pay Accounts'
                  )}
                </h2>
                <div className="text-[11px] text-slate-500">
                  {t(
                    'Owner anaweza kuwasha (ACTIVE), kurudisha majaribio (TRIAL), kufunga (FROZEN) au kufuta akaunti.',
                    'Owner can activate, pause to trial, freeze, or delete registered customer accounts.'
                  )}
                </div>
              </div>
              <span className="font-mono text-xs font-bold text-[#071942] tabular-nums">
                {filteredRealAccounts.length} / {realAccounts.length}
              </span>
            </div>

            {filteredRealAccounts.length === 0 ? (
              <div className="p-8 text-center text-slate-500">
                {realAccounts.length === 0
                  ? t(
                      'Hakuna mteja aliyefungua akaunti kutoka ukurasa wa nje bado. Mtu akifungua kwenye "Avalon Pay · Fungua Akaunti", itaonekana hapa moja kwa moja.',
                      'No public accounts registered yet. Public signups appear here automatically.'
                    )
                  : t('Hakuna akaunti iliyolingana na utafutaji wako.', 'No matching accounts found.')}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-500 font-semibold">
                    <tr>
                      <th className="py-2.5 px-4">{t('Akaunti', 'Account No.')}</th>
                      <th className="py-2.5 px-4">{t('Jina & Simu', 'Name & Phone')}</th>
                      <th className="py-2.5 px-4">NIDA</th>
                      <th className="py-2.5 px-4">{t('Hali', 'Status')}</th>
                      <th className="py-2.5 px-4">{t('Tarehe', 'Created')}</th>
                      <th className="py-2.5 px-4 text-right">{t('Usimamizi (Owner)', 'Owner Actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRealAccounts.map((acc) => {
                      const busy = statusBusyId === acc.id;
                      return (
                        <tr key={acc.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-mono font-bold text-[#071942] whitespace-nowrap">
                            {acc.accountNo}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900">{acc.fullName}</div>
                            <div className="font-mono text-[11px] text-slate-500">{acc.phone}</div>
                          </td>
                          <td className="py-3 px-4 font-mono text-[11px] text-slate-600">
                            <div>{acc.nidaNumber || '-'}</div>
                            {(acc.passportPhotoUrl || acc.nidaPhotoUrl) && (
                              <button
                                type="button"
                                onClick={() => setPreviewKycAccount(acc)}
                                className="mt-1 inline-flex items-center gap-1.5 text-[10px] font-sans font-semibold text-[#071942] bg-slate-100 hover:bg-amber-50 border border-slate-200 hover:border-amber-300 rounded-md px-1.5 py-0.5 cursor-pointer"
                              >
                                {acc.passportPhotoUrl && (
                                  <img
                                    src={acc.passportPhotoUrl}
                                    alt="Passport"
                                    className="w-4 h-4 rounded object-cover"
                                  />
                                )}
                                {acc.nidaPhotoUrl && (
                                  <img
                                    src={acc.nidaPhotoUrl}
                                    alt="NIDA"
                                    className="w-5 h-4 rounded object-cover"
                                  />
                                )}
                                <span>{t('Angalia Picha', 'View KYC')}</span>
                              </button>
                            )}
                          </td>
                          <td className="py-3 px-4 font-semibold text-[11px]">
                            <span
                              className={
                                acc.status === 'ACTIVE'
                                  ? 'text-emerald-700'
                                  : acc.status === 'FROZEN'
                                    ? 'text-rose-700'
                                    : 'text-amber-700'
                              }
                            >
                              {acc.status === 'ACTIVE'
                                ? t('ACTIVE (Hai)', 'ACTIVE')
                                : acc.status === 'FROZEN'
                                  ? t('FROZEN (Imefungwa)', 'FROZEN')
                                  : t('TRIAL (Majaribio)', 'TRIAL')}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                            {acc.createdAt.slice(0, 10)}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                              {acc.status !== 'ACTIVE' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleUpdateRealAccountStatus(acc.id, 'ACTIVE')}
                                  className="px-2.5 py-1 rounded-md border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  {t('Washa', 'Activate')}
                                </button>
                              )}
                              {acc.status !== 'TRIAL' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleUpdateRealAccountStatus(acc.id, 'TRIAL')}
                                  className="px-2.5 py-1 rounded-md border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  {t('Majaribio', 'Trial')}
                                </button>
                              )}
                              {acc.status !== 'FROZEN' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleUpdateRealAccountStatus(acc.id, 'FROZEN')}
                                  className="px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  {t('Funga', 'Freeze')}
                                </button>
                              )}
                              {confirmDeleteId === acc.id ? (
                                <span className="inline-flex items-center gap-1 ml-1">
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteRealAccount(acc.id)}
                                    className="px-2 py-1 rounded-md bg-rose-700 text-white font-semibold cursor-pointer"
                                  >
                                    {t('Thibitisha Futa', 'Confirm')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="px-2 py-1 rounded-md border border-slate-300 text-slate-600 cursor-pointer"
                                  >
                                    {t('Ghairi', 'Cancel')}
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(acc.id)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                                  title={t('Futa akaunti', 'Delete account')}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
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

          {/* Audit Trail */}
          {auditEntries.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 font-bold text-slate-900">
                {t('Kumbukumbu ya Matukio (Audit Trail)', 'Avalon Pay Audit Log')}
              </div>
              <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                {auditEntries.slice(0, 15).map((entry) => (
                  <div
                    key={entry.id}
                    className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  >
                    <div className="text-slate-800">
                      <span className="font-mono font-semibold text-[#071942] mr-2">
                        {entry.action}
                      </span>
                      <span>{entry.summary}</span>
                    </div>
                    <span className="font-mono text-slate-400 tabular-nums">
                      {entry.createdAt.slice(0, 16).replace('T', ' ')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 1: FEE SIMULATOR & ECONOMICS */}
      {activeTab === 'SIMULATOR' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
          {/* Interactive Fee & Split Calculator */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div>
              <h2 className="font-display font-bold text-base text-[#071942]">
                {t(
                  'Kikokotoo cha Ada & Mgawanyo wa Mapato',
                  'Fee Tier & Commission Split Calculator'
                )}
              </h2>
              <p className="text-slate-500 mt-0.5">
                {t(
                  'Pima ni kiasi gani wakala mtumaji, wakala mpokeaji, na Avalon HQ wanapata kwa kila muamala.',
                  'Test how each flat fee splits between sending agent, receiving agent, and Avalon HQ.'
                )}
              </p>
            </div>

            <div className="space-y-2">
              <label className="font-semibold text-slate-700 block">
                {t('Kiasi Cha Kutuma (TZS)', 'Transfer Amount (TZS)')}
              </label>
              <input
                type="number"
                min={1000}
                max={MAX_TRANSFER_AMOUNT}
                step={1000}
                value={simAmount}
                onChange={(e) => setSimAmount(Math.min(MAX_TRANSFER_AMOUNT, Math.max(0, Number(e.target.value) || 0)))}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 font-mono text-sm font-bold text-[#071942] tabular-nums"
              />
              <div className="flex flex-wrap gap-1.5">
                {[50_000, 95_000, 250_000, 900_000, 1_500_000, 5_000_000, 10_000_000].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setSimAmount(amt)}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono font-semibold cursor-pointer tabular-nums ${
                      simAmount === amt
                        ? 'bg-[#071942] text-amber-300 border-[#071942]'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {amt >= 1_000_000 ? `${amt / 1_000_000}M` : `${amt / 1_000}k`}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 grid grid-cols-2 gap-3">
              <div>
                <div className="text-[11px] text-slate-500">{t('Kundi la Bei', 'Tier Bracket')}</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {lang === 'sw' ? simMeta.tierSw : simMeta.tierEn}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px] text-slate-500">{t('Ada ya Avalon Pay', 'Flat Fee')}</div>
                <div className="font-display font-bold text-xl text-[#071942] tabular-nums">
                  {formatTzs(simMeta.fee)}
                </div>
              </div>
              <div className="col-span-2 pt-2 border-t border-slate-200 flex items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-600">
                  {t('Sharti la KYC:', 'KYC Rule:')}{' '}
                  <strong className="text-slate-900">
                    {lang === 'sw' ? simMeta.kycSw : simMeta.kycEn}
                  </strong>
                </span>
              </div>
            </div>

            {/* Adjustable Splits */}
            <div className="space-y-3 pt-1">
              <div>
                <div className="flex justify-between text-[11px] font-semibold text-slate-700">
                  <span>{t('Wakala Mtumaji (%)', 'Sending Agent (%)')}</span>
                  <span className="font-mono tabular-nums">
                    {sendSharePct}% · {formatTzs(simSendAgentEarn)}
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={50}
                  step={5}
                  value={sendSharePct}
                  onChange={(e) => setSendSharePct(Number(e.target.value))}
                  className="w-full accent-[#071942]"
                />
              </div>
              <div>
                <div className="flex justify-between text-[11px] font-semibold text-slate-700">
                  <span>{t('Wakala Mpokeaji (%)', 'Receiving Agent (%)')}</span>
                  <span className="font-mono tabular-nums">
                    {recvSharePct}% · {formatTzs(simRecvAgentEarn)}
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={50}
                  step={5}
                  value={recvSharePct}
                  onChange={(e) => setRecvSharePct(Math.min(100 - sendSharePct, Number(e.target.value)))}
                  className="w-full accent-[#071942]"
                />
              </div>
              <div className="flex items-center justify-between rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-2.5">
                <span className="font-semibold text-[#071942]">
                  {t('Avalon HQ Inayobaki (Server, Leseni & Faida)', 'Avalon HQ Retained Share')}
                </span>
                <span className="font-mono font-bold text-[#071942] tabular-nums">
                  {hqSharePct}% · {formatTzs(simHqEarn)}
                </span>
              </div>
            </div>
          </div>

          {/* Monthly Volume & License Capital Goal */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div>
              <h2 className="font-display font-bold text-base text-[#071942]">
                {t(
                  'Ukuaji wa Miamala vs Mtaji wa Leseni (500M)',
                  'Volume Economics vs BoT License Capital'
                )}
              </h2>
              <p className="text-slate-500 mt-0.5">
                {t(
                  'Bei yako ni rahisi sana kwa wananchi — kwa hiyo mtaji unapatikana kupitia wingi wa miamala (volume).',
                  'Ultra-low flat fees win on volume. Model monthly throughput needed to sustain licensing and servers.'
                )}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  {t('Miamala kwa Mwezi', 'Transfers per Month')}
                </label>
                <input
                  type="number"
                  min={100}
                  max={500000}
                  step={500}
                  value={monthlyVolume}
                  onChange={(e) => setMonthlyVolume(Math.max(100, Number(e.target.value) || 0))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold text-slate-900 tabular-nums"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  {t('Mchanganyiko wa Kiasi', 'Transfer Size Mix')}
                </label>
                <select
                  value={avgMixTier}
                  onChange={(e) => setAvgMixTier(e.target.value as typeof avgMixTier)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-900"
                >
                  <option value="SMALL">{t('Wengi chini ya 100k (~1,000)', 'Mostly <100k (~1,000)')}</option>
                  <option value="MEDIUM">{t('Wengi 100k–999k (~2,000)', 'Mostly 100k–999k (~2,000)')}</option>
                  <option value="MIXED">{t('Mchanganyiko (~2,100 wastani)', 'Mixed (~2,100 avg)')}</option>
                  <option value="LARGE">{t('Wengi 1M–10M (~5,000)', 'Mostly 1M–10M (~5,000)')}</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="text-[11px] text-slate-500">
                  {t('Ada Jumla kwa Mwezi', 'Gross Monthly Fees')}
                </div>
                <div className="font-display font-bold text-lg text-slate-900 tabular-nums mt-0.5">
                  {formatTzs(monthlyGrossFee)}
                </div>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
                <div className="text-[11px] text-emerald-700">
                  {t('Mapato ya Avalon HQ / Mwezi', 'Avalon HQ Net Share / Mo')}
                </div>
                <div className="font-display font-bold text-lg text-emerald-800 tabular-nums mt-0.5">
                  {formatTzs(monthlyHqRevenue)}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-800">
                  {t('Kadirio la Kufikia Mtaji wa EMI (TZS 500M)', 'Est. Time to TZS 500M EMI Baseline')}
                </span>
                <span className="font-mono font-bold text-[#071942] tabular-nums">
                  {monthsTo500M
                    ? `${monthsTo500M} ${t('miezi', 'mos')} (~${(monthsTo500M / 12).toFixed(1)} ${t('miaka', 'yrs')})`
                    : '-'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                {t(
                  'Kumbuka: Hiki ni kikokotoo cha mapato ghafi kabla ya gharama za server, SMS/OTP, bima ya fedha, wakaguzi na ulinzi wa mawakala. Ili kulinda bei nafuu ya 1k/2k/5k, inashauriwa kutenga kiasi cha mtaji wa awali na kuanza kupitia benki mshirika au Sandbox ya BoT.',
                  'Note: Gross estimate before cloud servers, SMS OTP, insurance, compliance audits, and cash rebalancing costs.'
                )}
              </p>
            </div>

            {/* Pricing Tier Summary Table */}
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold">
                  <tr>
                    <th className="py-2 px-3">{t('Kiwango', 'Bracket')}</th>
                    <th className="py-2 px-3">{t('Ada', 'Fee')}</th>
                    <th className="py-2 px-3">{t('Usalama / KYC', 'Verification Rule')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <td className="py-2 px-3 font-mono tabular-nums">&lt; 100,000</td>
                    <td className="py-2 px-3 font-mono font-bold text-[#071942] tabular-nums">1,000/=</td>
                    <td className="py-2 px-3 text-slate-600">{t('Simu + PIN ya siri', 'Phone + Secret PIN')}</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-mono tabular-nums">100,000 – 999,999</td>
                    <td className="py-2 px-3 font-mono font-bold text-[#071942] tabular-nums">2,000/=</td>
                    <td className="py-2 px-3 text-slate-600">{t('Simu + NIDA/ID + PIN', 'Phone + ID + PIN')}</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-mono tabular-nums">1,000,000 – 10,000,000</td>
                    <td className="py-2 px-3 font-mono font-bold text-[#071942] tabular-nums">5,000/=</td>
                    <td className="py-2 px-3 text-slate-600">{t('NIDA Pande 2 + Idhini Owner', 'Dual ID + Owner Lock')}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: INTERACTIVE CLOSED-LOOP SANDBOX */}
      {activeTab === 'SANDBOX' && (
        <div className="space-y-5 text-xs">
          {/* Double-Entry Ledger Health Strip */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-2 lg:grid-cols-6 gap-3 items-center">
            <div>
              <div className="text-[11px] text-slate-500">{t('Float za Mawakala', 'Agent Floats')}</div>
              <div className="font-mono font-bold text-sm text-slate-900 tabular-nums">
                {formatTzs(accountingCheck.totalAgentFloat)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">{t('Salio la Wateja', 'Wallet Balances')}</div>
              <div className="font-mono font-bold text-sm text-blue-700 tabular-nums">
                {formatTzs(accountingCheck.totalWalletBalance)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">{t('Escrow (Zinazosubiri)', 'Pending Escrow')}</div>
              <div className="font-mono font-bold text-sm text-amber-700 tabular-nums">
                {formatTzs(accountingCheck.pendingEscrow)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">{t('Kamisheni Mawakala', 'Agent Commissions')}</div>
              <div className="font-mono font-bold text-sm text-emerald-700 tabular-nums">
                {formatTzs(accountingCheck.totalAgentComm)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">{t('Mapato HQ (Sandbox)', 'HQ Pool')}</div>
              <div className="font-mono font-bold text-sm text-[#071942] tabular-nums">
                {formatTzs(sandbox.hqRevenuePool)}
              </div>
            </div>
            <div className="flex items-center justify-between lg:justify-end gap-2 col-span-2 lg:col-span-1">
              <div className="text-left lg:text-right">
                <div className="text-[10px] text-slate-400">{t('Uhakiki wa Hesabu', 'Zero-Drift Check')}</div>
                <div
                  className={`font-semibold ${
                    accountingCheck.balanced ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {accountingCheck.balanced ? t('Sawa (100%)', 'Balanced') : t('Tofauti!', 'Drift')}
                </div>
              </div>
              <button
                type="button"
                onClick={handleResetSandbox}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{t('Anza Upya', 'Reset')}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* LEFT: AGENT A SENDS */}
            <form
              onSubmit={handleSendTransfer}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display font-bold text-base text-[#071942]">
                  {t('1. Wakala A — Tuma Pesa', '1. Agent A — Send Cash')}
                </h2>
                <span className="font-mono text-[11px] text-slate-500">DEBIT FLOAT</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="font-semibold text-slate-700 block mb-1">
                    {t('Chagua Wakala Mtumaji', 'Sending Agent')}
                  </label>
                  <select
                    value={sendAgentId}
                    onChange={(e) => setSendAgentId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 font-medium"
                  >
                    {sandbox.agents.map((ag) => (
                      <option key={ag.id} value={ag.id}>
                        {ag.code} · {ag.businessName} — {formatTzs(ag.floatBalance)} ({ag.status})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    {t('Jina la Mtumaji', 'Sender Name')}
                  </label>
                  <input
                    required
                    value={senderName}
                    onChange={(e) => setSenderName(e.target.value)}
                    placeholder="Mfano: Baraka Juma"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    {t('Simu ya Mtumaji', 'Sender Phone')}
                  </label>
                  <input
                    value={senderPhone}
                    onChange={(e) => setSenderPhone(e.target.value)}
                    placeholder="0712000111"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                  />
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    {t('NIDA ya Mtumaji (Lazima 1M+)', 'Sender ID (Req 1M+)')}
                  </label>
                  <input
                    value={senderIdNumber}
                    onChange={(e) => setSenderIdNumber(e.target.value)}
                    placeholder="19950101-..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    {t('Kiasi Cha Kutuma (TZS)', 'Amount (TZS)')}
                  </label>
                  <input
                    required
                    type="number"
                    min={1000}
                    max={MAX_TRANSFER_AMOUNT}
                    value={sendAmountInput}
                    onChange={(e) => setSendAmountInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold text-[#071942] tabular-nums"
                  />
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    {t('Jina Kamili la Mpokeaji', 'Receiver Full Name')}
                  </label>
                  <input
                    required
                    value={receiverName}
                    onChange={(e) => setReceiverName(e.target.value)}
                    placeholder="Mfano: Neema K."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    {t('Simu ya Mpokeaji', 'Receiver Phone')}
                  </label>
                  <input
                    required
                    value={receiverPhone}
                    onChange={(e) => setReceiverPhone(e.target.value)}
                    placeholder="0754000222"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                  />
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    {t('Kitambulisho cha Mpokeaji', 'Receiver ID Type')}
                  </label>
                  <select
                    value={receiverIdType}
                    onChange={(e) => setReceiverIdType(e.target.value as typeof receiverIdType)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                  >
                    <option value="NIDA">NIDA (Taifa)</option>
                    <option value="VOTER_ID">Mpiga Kura</option>
                    <option value="PASSPORT">Pasipoti</option>
                    <option value="DRIVING_LICENSE">Leseni</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    {t('Namba ya ID (Lazima 100k+)', 'ID Number (Req 100k+)')}
                  </label>
                  <input
                    value={receiverIdNumber}
                    onChange={(e) => setReceiverIdNumber(e.target.value)}
                    placeholder="NIDA/Voter No."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                  />
                </div>
              </div>

              <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <span>
                  {t('Ada:', 'Fee:')}{' '}
                  <strong className="font-mono text-[#071942] tabular-nums">
                    {formatTzs(sendFeeMeta.fee)}
                  </strong>{' '}
                  · {t('Jumla ya Kukusanya:', 'Total Cash:')}{' '}
                  <strong className="font-mono text-slate-900 tabular-nums">
                    {formatTzs(sendAmountNum + sendFeeMeta.fee)}
                  </strong>
                </span>
                {sendFeeMeta.requiresOwnerApproval && (
                  <span className="font-semibold text-amber-700 inline-flex items-center gap-1">
                    <Lock className="w-3.5 h-3.5" />
                    {t('Idhini ya Owner', 'Owner Lock')}
                  </span>
                )}
              </div>

              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-[#071942] hover:bg-[#0d2763] text-amber-300 font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>{t('Tengeneza Risiti, QR & PIN ya Siri (Sandbox)', 'Issue Receipt, QR & Secret PIN')}</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              {lastCreatedTransfer && (
                <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 flex flex-col sm:flex-row items-center gap-4">
                  <QrCodeBox
                    value={`AVALON-PAY|${lastCreatedTransfer.refCode}|${lastCreatedTransfer.amount}`}
                    size={84}
                    caption={lastCreatedTransfer.refCode}
                  />
                  <div className="space-y-1 flex-1 min-w-0">
                    <div className="font-bold text-[#071942]">
                      {t('Risiti ya Mtumaji (Mfano)', 'Sender Receipt (Sandbox)')}
                    </div>
                    <div className="font-mono text-[11px] text-slate-700">
                      Ref: <strong>{lastCreatedTransfer.refCode}</strong> ·{' '}
                      {formatTzs(lastCreatedTransfer.amount)}
                    </div>
                    <div className="text-[11px] text-slate-700">
                      {t('Mpokeaji:', 'Receiver:')}{' '}
                      <strong>{lastCreatedTransfer.receiverName}</strong> ({lastCreatedTransfer.receiverPhone})
                    </div>
                    <div className="flex items-center gap-2 pt-0.5">
                      <span className="text-[11px] font-semibold text-slate-700">
                        {t('PIN ya Siri (Mpe mpokeaji tu):', 'Secret Pickup PIN:')}
                      </span>
                      <span className="font-mono font-bold text-sm text-[#071942] tracking-widest tabular-nums">
                        {showPins ? lastCreatedTransfer.secretPin : '••••••'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowPins((s) => !s)}
                        className="text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        {showPins ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </form>

            {/* RIGHT: AGENT B VERIFIES & PAYS OUT */}
            <form
              onSubmit={handleVerifyAndPayout}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display font-bold text-base text-[#071942]">
                  {t('2. Wakala B — Hakiki & Lipa', '2. Agent B — Verify & Payout')}
                </h2>
                <span className="font-mono text-[11px] text-slate-500">TWO-KEY CHECK</span>
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  {t('Wakala Mpokeaji', 'Receiving Agent')}
                </label>
                <select
                  value={payoutAgentId}
                  onChange={(e) => setPayoutAgentId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 font-medium"
                >
                  {sandbox.agents.map((ag) => (
                    <option key={ag.id} value={ag.id}>
                      {ag.code} · {ag.businessName} — {formatTzs(ag.floatBalance)} ({ag.status})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  {t('Chagua Muamala Unaosubiri', 'Pending Transfer')} ({openTransfersForPickup.length})
                </label>
                <select
                  value={selectedTransferId}
                  onChange={(e) => {
                    setSelectedTransferId(e.target.value);
                    setBannerMsg(null);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 font-medium"
                >
                  <option value="">
                    {t('-- Chagua kumbukumbu ya muamala --', '-- Select transfer reference --')}
                  </option>
                  {openTransfersForPickup.map((tr) => (
                    <option key={tr.id} value={tr.id}>
                      {tr.refCode} · {tr.receiverName} · {formatTzs(tr.amount)} ({tr.status})
                    </option>
                  ))}
                </select>
              </div>

              {selectedPickupTransfer ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-[#071942]">
                      {selectedPickupTransfer.refCode}
                    </span>
                    <span
                      className={`font-semibold text-[11px] ${
                        selectedPickupTransfer.status === 'READY_FOR_PICKUP'
                          ? 'text-emerald-700'
                          : selectedPickupTransfer.status === 'LOCKED'
                            ? 'text-rose-700'
                            : 'text-amber-700'
                      }`}
                    >
                      {selectedPickupTransfer.status}
                    </span>
                  </div>
                  <div className="text-slate-700">
                    {t('Mpokeaji:', 'Receiver:')}{' '}
                    <strong>{selectedPickupTransfer.receiverName}</strong> (
                    {selectedPickupTransfer.receiverPhone})
                  </div>
                  <div className="text-slate-700">
                    {t('Kiasi cha Kulipa:', 'Payout Amount:')}{' '}
                    <strong className="font-mono text-[#071942] tabular-nums">
                      {formatTzs(selectedPickupTransfer.amount)}
                    </strong>
                  </div>
                  {selectedPickupTransfer.status === 'PENDING_OWNER_APPROVAL' && (
                    <button
                      type="button"
                      onClick={() => handleOwnerReleaseTransfer(selectedPickupTransfer.id)}
                      className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#071942] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Unlock className="w-3.5 h-3.5" />
                      <span>{t('Owner: Idhinisha Muamala wa 1M+', 'Owner: Approve High-Value Release')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleReverseTransfer(selectedPickupTransfer.id)}
                    className="ml-2 text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer"
                  >
                    {t('Owner: Rejesha (Reverse)', 'Owner: Reverse')}
                  </button>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-slate-500">
                  {t(
                    'Tuma muamala upande wa kushoto kwanza ili ujaribu uhakiki wa PIN & Kitambulisho hapa.',
                    'Send a test transfer on the left first to test PIN + ID verification here.'
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    {t('PIN ya Siri (6 Digits kutoka kwa Mpokeaji)', '6-Digit Pickup PIN')}
                  </label>
                  <input
                    value={payoutPinInput}
                    onChange={(e) => setPayoutPinInput(e.target.value)}
                    placeholder="••••••"
                    maxLength={6}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold tracking-widest text-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    {t('Hakiki Namba ya Kitambulisho', 'Confirm Receiver ID No.')}
                  </label>
                  <input
                    value={payoutIdCheckInput}
                    onChange={(e) => setPayoutIdCheckInput(e.target.value)}
                    placeholder={selectedPickupTransfer?.receiverIdNumber || t('Kama ilitumika', 'If required')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                  />
                </div>
              </div>

              <label className="flex items-start gap-2.5 cursor-pointer rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={faceVerified}
                  onChange={(e) => setFaceVerified(e.target.checked)}
                  className="mt-0.5 accent-[#071942]"
                />
                <span className="text-[11px] text-slate-700 leading-snug">
                  {t(
                    'Nimelinganisha uso wa mpokeaji na kitambulisho chake halisi na ninaahidi amepokea kiasi kamili.',
                    'I matched the recipient face against their original ID and verified full payout identity.'
                  )}
                </span>
              </label>

              <button
                type="submit"
                disabled={!selectedPickupTransfer}
                className="w-full py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>{t('Thibitisha & Lipa Cash (Credit Float)', 'Verify & Release Payout')}</span>
              </button>
            </form>
          </div>

          {/* Audit Ledger Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
              <span className="font-bold text-slate-900">
                {t(
                  'Daftari la Double-Entry & Hash Chain (Majaribio)',
                  'Immutable Double-Entry Ledger (Sandbox)'
                )}
              </span>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                {sandbox.ledger.length} {t('rekodi', 'entries')}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-500 font-semibold">
                  <tr>
                    <th className="py-2.5 px-4">{t('Kumbukumbu', 'Ref')}</th>
                    <th className="py-2.5 px-4">{t('Maelezo', 'Summary')}</th>
                    <th className="py-2.5 px-4">Debit</th>
                    <th className="py-2.5 px-4">Credit</th>
                    <th className="py-2.5 px-4 text-right">{t('Kiasi', 'Amount')}</th>
                    <th className="py-2.5 px-4 text-right">Hash</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sandbox.ledger.slice(0, 15).map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono font-semibold text-[#071942]">
                        {entry.refCode}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">{entry.summary}</td>
                      <td className="py-2.5 px-4 font-mono text-rose-700">{entry.debitAccount}</td>
                      <td className="py-2.5 px-4 font-mono text-emerald-700">{entry.creditAccount}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900 tabular-nums">
                        {formatTzs(entry.amount)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-slate-400">
                        #{entry.hashPreview}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2B: AVALON CUSTOMER WALLETS (DEPOSIT / SEND WITH FEE-MODE / WITHDRAW) */}
      {activeTab === 'WALLETS' && (
        <div className="space-y-5 text-xs">
          {/* Double-Entry Strip */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-2 lg:grid-cols-5 gap-3 items-center">
            <div>
              <div className="text-[11px] text-slate-500">{t('Float za Mawakala', 'Agent Floats')}</div>
              <div className="font-mono font-bold text-sm text-slate-900 tabular-nums">
                {formatTzs(accountingCheck.totalAgentFloat)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">{t('Salio Ndani ya Akaunti', 'Customer Wallets')}</div>
              <div className="font-mono font-bold text-sm text-blue-700 tabular-nums">
                {formatTzs(accountingCheck.totalWalletBalance)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">{t('Mapato HQ (Ada)', 'HQ Fee Pool')}</div>
              <div className="font-mono font-bold text-sm text-[#071942] tabular-nums">
                {formatTzs(sandbox.hqRevenuePool)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">{t('Uhakiki wa Hesabu', 'Zero-Drift Check')}</div>
              <div
                className={`font-semibold ${
                  accountingCheck.balanced ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {accountingCheck.balanced ? t('Sawa (100%)', 'Balanced') : t('Tofauti!', 'Drift')}
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleResetSandbox}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{t('Anza Upya', 'Reset')}</span>
              </button>
            </div>
          </div>

          {/* Fee Policy Comparison Callout */}
          <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1">
              <div className="font-bold text-[#071942]">
                {t(
                  'Chaguo A: Mtumaji Analipa Ada (Inapendekezwa Kama Msingi)',
                  'Option A: Sender Pays Fee (Recommended Default)'
                )}
              </div>
              <p className="text-slate-700 leading-relaxed">
                {t(
                  'Akiweka 10,000 akitaka kutuma 10,000, mfumo unamwomba awe na 11,000 (10k + ada 1k) au atume 9,000 (+1k = 10k). Mpokeaji anapata kiasi kamili — hakuna ugomvi wa "umenitumia pungufu!".',
                  'To deliver a full 10,000, sender needs 11,000 (or sends 9,000 + 1,000 fee = 10,000). Eliminates short-payment disputes.'
                )}
              </p>
            </div>
            <div className="space-y-1 md:border-l md:border-amber-200 md:pl-4">
              <div className="font-bold text-[#071942]">
                {t(
                  'Chaguo B: Kata Kwenye Kiasi (Mteja Akiwa na 10k Kamili Tu)',
                  'Option B: Deduct From Amount (Optional Toggle)'
                )}
              </div>
              <p className="text-slate-700 leading-relaxed">
                {t(
                  'Akideposit 10,000 na akatuma 10,000 yote: ada ya 1,000 inakatwa moja kwa moja na mpokeaji anapata 9,000 kamili (kisha anatoa 9,000 bure kwa wakala ili asikatwe mara mbili!).',
                  'If sender only has 10,000, the 1,000 fee comes out of the transfer so the receiver gets 9,000 (and withdraws 9,000 at TZS 0 so nobody is double-charged).'
                )}
              </p>
            </div>
          </div>

          {/* 3-Step Interactive Wallet Flow */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* 1. DEPOSIT */}
            <form
              onSubmit={handleWalletDeposit}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display font-bold text-sm text-[#071942] inline-flex items-center gap-1.5">
                  <ArrowDownLeft className="w-4 h-4 text-emerald-600" />
                  <span>{t('1. Weka Pesa (Deposit)', '1. Cash Deposit')}</span>
                </h3>
                <span className="font-mono text-[10px] text-emerald-700 font-semibold">
                  {t('ADA: BURE', 'FEE: 0')}
                </span>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  {t('Wakala wa Avalon', 'Avalon Agent')}
                </label>
                <select
                  value={depAgentId}
                  onChange={(e) => setDepAgentId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                >
                  {sandbox.agents.map((ag) => (
                    <option key={ag.id} value={ag.id}>
                      {ag.code} — {formatTzs(ag.floatBalance)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  {t('Akaunti ya Mteja', 'Customer Wallet')}
                </label>
                <select
                  value={depWalletId}
                  onChange={(e) => setDepWalletId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                >
                  {sandbox.wallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.accountNo} · {w.fullName} ({formatTzs(w.balance)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  {t('Kiasi Cha Kuweka (TZS)', 'Deposit Amount (TZS)')}
                </label>
                <input
                  type="number"
                  min={1000}
                  max={MAX_TRANSFER_AMOUNT}
                  value={depAmountInput}
                  onChange={(e) => setDepAmountInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold text-[#071942] tabular-nums"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-semibold cursor-pointer"
              >
                {t('Weka Kwenye Akaunti (Bure)', 'Deposit to Wallet')}
              </button>
            </form>

            {/* 2. WALLET -> WALLET SEND */}
            <form
              onSubmit={handleWalletSend}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display font-bold text-sm text-[#071942] inline-flex items-center gap-1.5">
                  <ArrowLeftRight className="w-4 h-4 text-amber-600" />
                  <span>{t('2. Tuma Akaunti → Akaunti', '2. Wallet Transfer')}</span>
                </h3>
                <span className="font-mono text-[10px] text-slate-500">1k / 2k / 5k</span>
              </div>
              <div className="grid grid-cols-1 gap-2">
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                    {t('Kutoka Akaunti (Mtumaji)', 'From Wallet')}
                  </label>
                  <select
                    value={wSendFromId}
                    onChange={(e) => {
                      setWSendFromId(e.target.value);
                      const matched = sandbox.wallets.find((w) => w.id === e.target.value);
                      if (matched) setWSendPinInput(matched.pin);
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                  >
                    {sandbox.wallets.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.accountNo} · {w.fullName} ({formatTzs(w.balance)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                    {t('Kwenda Akaunti (Mpokeaji)', 'To Wallet')}
                  </label>
                  <select
                    value={wSendToId}
                    onChange={(e) => setWSendToId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                  >
                    {sandbox.wallets.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.accountNo} · {w.fullName} ({formatTzs(w.balance)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                    {t('Kiasi (TZS)', 'Amount')}
                  </label>
                  <input
                    type="number"
                    min={1000}
                    max={MAX_TRANSFER_AMOUNT}
                    value={wSendAmountInput}
                    onChange={(e) => setWSendAmountInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold text-[#071942] tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                    {t('PIN ya Mtumaji', 'Sender PIN')}
                  </label>
                  <input
                    value={wSendPinInput}
                    onChange={(e) => setWSendPinInput(e.target.value)}
                    maxLength={4}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold tracking-widest text-slate-900 tabular-nums"
                  />
                </div>
              </div>

              {/* Fee Mode Selector */}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setWFeeMode('SENDER_PAYS')}
                  className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                    wFeeMode === 'SENDER_PAYS'
                      ? 'bg-[#071942] text-amber-300 border-[#071942]'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {t('Mtumaji Alipe Ada', 'Sender Pays Fee')}
                </button>
                <button
                  type="button"
                  onClick={() => setWFeeMode('DEDUCT_FROM_AMOUNT')}
                  className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                    wFeeMode === 'DEDUCT_FROM_AMOUNT'
                      ? 'bg-[#071942] text-amber-300 border-[#071942]'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {t('Kata Kwenye Kiasi', 'Deduct From Amount')}
                </button>
              </div>

              <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 space-y-0.5 text-[11px]">
                <div className="flex justify-between">
                  <span className="text-slate-600">{t('Mtumaji anakatwa:', 'Sender debit:')}</span>
                  <span className="font-mono font-bold text-rose-700 tabular-nums">
                    {formatTzs(wSendPreview.senderDebit)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">{t('Ada ya Avalon:', 'Avalon fee:')}</span>
                  <span className="font-mono font-semibold text-slate-800 tabular-nums">
                    {formatTzs(wSendPreview.fee)}
                  </span>
                </div>
                <div className="flex justify-between border-t border-slate-200 pt-0.5">
                  <span className="text-slate-800 font-semibold">
                    {t('Mpokeaji atapokea:', 'Receiver gets:')}
                  </span>
                  <span className="font-mono font-bold text-emerald-700 tabular-nums">
                    {formatTzs(wSendPreview.receiverCredit)}
                  </span>
                </div>
              </div>

              <button
                type="submit"
                disabled={!wSendPreview.valid}
                className="w-full py-2.5 rounded-xl bg-[#071942] hover:bg-[#0d2763] disabled:opacity-50 text-amber-300 font-semibold cursor-pointer"
              >
                {t('Tuma Kutoka Akaunti', 'Send Wallet Transfer')}
              </button>
            </form>

            {/* 3. WITHDRAW AT AGENT */}
            <form
              onSubmit={handleWalletWithdraw}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display font-bold text-sm text-[#071942] inline-flex items-center gap-1.5">
                  <ArrowUpRight className="w-4 h-4 text-blue-700" />
                  <span>{t('3. Toa Cash Kwa Wakala', '3. Cash Withdraw')}</span>
                </h3>
                <span className="font-mono text-[10px] text-emerald-700 font-semibold">
                  {t('BURE (HAKUNA KUKATA x2)', 'FEE: 0')}
                </span>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  {t('Wakala wa Kumtolea', 'Payout Agent')}
                </label>
                <select
                  value={wdAgentId}
                  onChange={(e) => setWdAgentId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                >
                  {sandbox.agents.map((ag) => (
                    <option key={ag.id} value={ag.id}>
                      {ag.code} — {formatTzs(ag.floatBalance)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                  {t('Akaunti Inayotoa Pesa', 'Customer Wallet')}
                </label>
                <select
                  value={wdWalletId}
                  onChange={(e) => {
                    setWdWalletId(e.target.value);
                    const matched = sandbox.wallets.find((w) => w.id === e.target.value);
                    if (matched) setWdPinInput(matched.pin);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                >
                  {sandbox.wallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.accountNo} · {w.fullName} ({formatTzs(w.balance)})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                    {t('Kiasi (TZS)', 'Amount')}
                  </label>
                  <input
                    type="number"
                    min={500}
                    max={MAX_TRANSFER_AMOUNT}
                    value={wdAmountInput}
                    onChange={(e) => setWdAmountInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold text-[#071942] tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                    {t('PIN ya Mteja', 'Wallet PIN')}
                  </label>
                  <input
                    value={wdPinInput}
                    onChange={(e) => setWdPinInput(e.target.value)}
                    maxLength={4}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold tracking-widest text-slate-900 tabular-nums"
                  />
                </div>
              </div>
              <label className="flex items-start gap-2 cursor-pointer rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <input
                  type="checkbox"
                  checked={wdIdMatchChecked}
                  onChange={(e) => setWdIdMatchChecked(e.target.checked)}
                  className="mt-0.5 accent-[#071942]"
                />
                <span className="text-[11px] text-slate-700 leading-snug">
                  {t(
                    'Nimehakiki NIDA na uso wa mwenye akaunti kabla ya kutoa cash.',
                    'Verified account holder ID and face before cash payout.'
                  )}
                </span>
              </label>
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white font-semibold cursor-pointer"
              >
                {t('Mpe Cash & Rejesha Float', 'Release Cash Payout')}
              </button>
            </form>
          </div>

          {/* Accounts Table + Create New Wallet */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <form
              onSubmit={handleCreateWallet}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
            >
              <div className="font-bold text-[#071942]">
                {t('Fungua Akaunti Mpya (Majaribio)', 'Open New Customer Wallet')}
              </div>
              <input
                required
                value={newWalletName}
                onChange={(e) => setNewWalletName(e.target.value)}
                placeholder={t('Jina kamili la mteja', 'Full name')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  value={newWalletPhone}
                  onChange={(e) => setNewWalletPhone(e.target.value)}
                  placeholder="0712..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                />
                <input
                  required
                  value={newWalletPin}
                  onChange={(e) => setNewWalletPin(e.target.value)}
                  maxLength={4}
                  placeholder="PIN 4"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                />
              </div>
              <input
                value={newWalletNida}
                onChange={(e) => setNewWalletNida(e.target.value)}
                placeholder={t('Namba ya NIDA (KYC)', 'NIDA Number')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
              />
              <button
                type="submit"
                className="w-full py-2 rounded-xl border border-[#071942] text-[#071942] hover:bg-slate-50 font-semibold cursor-pointer inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>{t('Fungua Akaunti', 'Create Wallet')}</span>
              </button>
            </form>

            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <span className="font-bold text-slate-900">
                  {t('Akaunti za Wateja (Avalon Wallet Sandbox)', 'Sandbox Customer Wallets')}
                </span>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                  {t('Jumla:', 'Total:')} {formatTzs(accountingCheck.totalWalletBalance)}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-500 font-semibold">
                    <tr>
                      <th className="py-2.5 px-4">{t('Akaunti', 'Account')}</th>
                      <th className="py-2.5 px-4">{t('Simu & NIDA', 'Phone & KYC')}</th>
                      <th className="py-2.5 px-4">PIN (Demo)</th>
                      <th className="py-2.5 px-4 text-right">{t('Salio', 'Balance')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sandbox.wallets.map((w) => (
                      <tr key={w.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4">
                          <div className="font-mono text-[11px] font-bold text-[#071942]">
                            {w.accountNo}
                          </div>
                          <div className="font-semibold text-slate-900">{w.fullName}</div>
                        </td>
                        <td className="py-2.5 px-4 text-[11px] font-mono text-slate-600">
                          <div>{w.phone}</div>
                          <div>{w.nidaNumber}</div>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-700">{w.pin}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900 tabular-nums">
                          {formatTzs(w.balance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          {/* Link to Full Public Account Management Tab */}
          {authFetch && (
            <div className="bg-amber-50/70 border border-amber-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-bold text-[#071942]">
                  {t(
                    `Akaunti Halisi za Wateja (${realAccounts.length})`,
                    `Registered Customer Accounts (${realAccounts.length})`
                  )}
                </div>
                <div className="text-[11px] text-slate-600">
                  {t(
                    'Wateja waliofungua akaunti kupitia ukurasa wa nje wanasimamiwa kwenye tab ya kwanza.',
                    'Customer accounts signed up publicly are managed in the Customer Accounts tab.'
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('PUBLIC_ACCOUNTS')}
                className="px-4 py-2 rounded-lg bg-[#071942] hover:bg-[#0d2763] text-amber-300 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Users className="w-3.5 h-3.5" />
                <span>{t('Simamia Akaunti Halisi', 'Manage Public Accounts')}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: OWNER-ONLY AGENT REGISTRY */}
      {activeTab === 'AGENTS' && (
        <div className="space-y-6">
          {authFetch && (
            <OwnerAvalonPayAgentsPanel
              authFetch={authFetch}
              agents={realAgents}
              otcTransfers={realOtcTransfers}
              onAgentsChange={setRealAgents}
              onOtcTransfersChange={setRealOtcTransfers}
              onAuditChange={setAuditEntries}
              isRegistered={Boolean(regSettings?.isRegistered)}
              t={t}
            />
          )}
          {authFetch && (
            <div className="border-t border-slate-200 pt-4">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mb-3">
                {t(
                  'Majaribio ya Float & Kamishoni (Sandbox ya Kwenye Kifaa Hiki Pekee)',
                  'Float & Commission Simulator (Local Device Sandbox Only)'
                )}
              </div>
            </div>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 text-xs">
          <form
            onSubmit={handleRegisterAgent}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
          >
            <div>
              <h2 className="font-display font-bold text-base text-[#071942]">
                {t('Sajili Wakala Mpya (Owner Pekee)', 'Register Agent (Owner Only)')}
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {t(
                  'Hakuna kujisajili mwenyewe — mmiliki pekee ndiye anayewezesha wakala wa Avalon.',
                  'No public self-signup. Only the Owner can onboard and cap Avalon agents.'
                )}
              </p>
            </div>
            <input
              required
              value={newBizName}
              onChange={(e) => setNewBizName(e.target.value)}
              placeholder={t('Jina la duka / kituo', 'Agent shop name')}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <input
                value={newRegion}
                onChange={(e) => setNewRegion(e.target.value)}
                placeholder={t('Mkoa', 'Region')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
              />
              <input
                required
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder={t('Simu ya Wakala', 'Agent Phone')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
              />
            </div>
            <input
              required
              value={newOwnerName}
              onChange={(e) => setNewOwnerName(e.target.value)}
              placeholder={t('Jina Kamili la Wakala / Msimamizi', 'Agent Full Name')}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
            />
            <input
              value={newNida}
              onChange={(e) => setNewNida(e.target.value)}
              placeholder={t('Namba ya NIDA ya Wakala', 'Agent NIDA Number')}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <input
                required
                value={newGuarantorName}
                onChange={(e) => setNewGuarantorName(e.target.value)}
                placeholder={t('Jina la Mdhamini', 'Guarantor Name')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
              />
              <input
                value={newGuarantorPhone}
                onChange={(e) => setNewGuarantorPhone(e.target.value)}
                placeholder={t('Simu Mdhamini', 'Guarantor Phone')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700 block mb-1">
                {t('Float ya Awali (Sandbox TZS)', 'Starting Sandbox Float (TZS)')}
              </label>
              <input
                type="number"
                min={0}
                step={500000}
                value={newFloatInput}
                onChange={(e) => setNewFloatInput(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold text-[#071942] tabular-nums"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-[#071942] hover:bg-[#0d2763] text-amber-300 font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{t('Sajili Wakala (Sandbox)', 'Register Sandbox Agent')}</span>
            </button>
          </form>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <span className="font-bold text-slate-900">
                {t('Orodha ya Mawakala wa Mfano (Avalon Network)', 'Sandbox Agent Registry')}
              </span>
              <Wallet className="w-4 h-4 text-amber-600" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold">
                  <tr>
                    <th className="py-2.5 px-4">{t('Wakala & Mkoa', 'Agent & Region')}</th>
                    <th className="py-2.5 px-4">{t('KYC & Mdhamini', 'KYC & Guarantor')}</th>
                    <th className="py-2.5 px-4 text-right">Float</th>
                    <th className="py-2.5 px-4 text-right">{t('Kamisheni', 'Comm.')}</th>
                    <th className="py-2.5 px-4">{t('Hali', 'Status')}</th>
                    <th className="py-2.5 px-4 text-right">{t('Hatua', 'Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sandbox.agents.map((ag) => (
                    <tr key={ag.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <div className="font-mono text-[11px] font-bold text-[#071942]">
                          {ag.code}
                        </div>
                        <div className="font-semibold text-slate-900">{ag.businessName}</div>
                        <div className="text-[11px] text-slate-500">{ag.region} · {ag.phone}</div>
                      </td>
                      <td className="py-3 px-4 text-[11px]">
                        <div className="font-mono text-slate-700">{ag.nidaNumber}</div>
                        <div className="text-slate-500">
                          {ag.guarantorName} ({ag.guarantorPhone})
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-slate-900 tabular-nums">
                        {formatTzs(ag.floatBalance)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-emerald-700 tabular-nums">
                        {formatTzs(ag.commissionEarned)}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`font-semibold text-[11px] ${
                            ag.status === 'ACTIVE' ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {ag.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleToggleAgentFreeze(ag.id)}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer whitespace-nowrap"
                        >
                          {ag.status === 'ACTIVE'
                            ? t('Simamisha', 'Freeze')
                            : t('Washa', 'Unfreeze')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          </div>
        </div>
      )}

      {/* TAB 4: TANZANIA LEGAL & TECHNICAL ROADMAP */}
      {activeTab === 'LEGAL' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="font-display font-bold text-base text-[#071942]">
              {t(
                'Sheria za Tanzania & Mahitaji ya Benki Kuu (BoT)',
                'Tanzania Legal & BoT Requirements'
              )}
            </h2>

            <div className="space-y-3 leading-relaxed text-slate-700">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1">
                <div className="font-bold text-slate-900">
                  1. National Payment Systems (NPS) Act, 2015
                </div>
                <p>
                  {t(
                    'Nchini Tanzania, ni marufuku kuendesha mfumo wa umma wa kutuma na kupokea pesa bila idhini au leseni ya Benki Kuu ya Tanzania (BoT). Sheria kuu ni NPS Act No. 4 ya 2015 pamoja na Kanuni za Licensing & Approval (2015) na Electronic Money Regulations (2015).',
                    'Operating a public money transfer or e-money network in Tanzania requires Bank of Tanzania (BoT) licensing under the NPS Act No. 4 of 2015 and its 2015 Licensing & E-Money Regulations.'
                  )}
                </p>
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-1">
                <div className="font-bold text-[#071942]">
                  2. {t('Mtaji wa Msingi wa Kisheria (Minimum Paid-up Capital)', 'Minimum Paid-up Capital Baseline')}
                </div>
                <p>
                  {t(
                    'Kwa Electronic Money Issuer (EMI) / mtoa huduma za malipo asiye benki, kiwango cha chini cha mtaji kinachotajwa kwenye kanuni ni takribani TZS 500,000,000 (Milioni 500), pamoja na Bodi ya Wakurugenzi (angalau wajumbe 3) wanaokidhi vigezo vya "fit & proper" vya BoT na kampuni maalum (SPV) iliyosajiliwa BRELA kwa ajili ya malipo pekee.',
                    'Baseline minimum paid-up capital for a non-bank Electronic Money Issuer (EMI) is commonly TZS 500 million, plus a standalone locally incorporated company (BRELA) and at least 3 BoT-vetted directors.'
                  )}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1">
                <div className="font-bold text-slate-900">
                  3. {t('Trust Account (Utengano wa Pesa za Wateja)', 'Mandatory Trust Account Segregation')}
                </div>
                <p>
                  {t(
                    'Pesa zote za float za wateja lazima ziwekwe kwenye Akaunti Maalum ya Dhamana (Trust Account) kwenye benki ya biashara yenye leseni — kamwe haziruhusiwi kuchanganywa na pesa za matumizi ya kampuni ya Avalon.',
                    'All customer float funds must sit in a segregated Trust Account at a licensed commercial bank — never mixed with Avalon operating revenue.'
                  )}
                </p>
              </div>

              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-1">
                <div className="font-bold text-emerald-900">
                  4. BoT Fintech Regulatory Sandbox Regulations, 2024 (GN 540)
                </div>
                <p>
                  {t(
                    'Habari njema ni kwamba mwaka 2024 BoT ilitoa kanuni za Regulatory Sandbox zinazoruhusu wabunifu wa teknolojia ya fedha (pamoja na mifumo ya kutuma pesa) kujaribu ubunifu wao kwa hadi miezi 12 chini ya uangalizi wa BoT kabla ya leseni kamili.',
                    'BoT 2024 Fintech Regulatory Sandbox Regulations (GN 540) provide a controlled test-and-learn window of up to 12 months under BoT oversight before full commercial licensing.'
                  )}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1">
                <div className="font-bold text-slate-900">
                  5. {t('Mamlaka Nyingine za Kuzingatia', 'Other Parallel Regulators')}
                </div>
                <p>
                  {t(
                    'FIU (Sheria ya Kuzuia Utakatishaji wa Pesa / AML-CFT na KYC), TCRA (iwapo mtandao utatumia USSD/mawasiliano ya simu), na Sheria ya Ulinzi wa Taarifa Binafsi (Personal Data Protection Act, 2022).',
                    'FIU (AML/CFT compliance & suspicious transaction reporting), TCRA (if telecom/USSD channels are used), and Personal Data Protection Act compliance.'
                  )}
                </p>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="font-display font-bold text-base text-[#071942]">
              {t(
                'Mfumo Bora wa Kiufundi & Njia ya Kufikia Lengo',
                'Recommended Architecture & 3-Phase Path'
              )}
            </h2>

            <div className="space-y-3 text-slate-700 leading-relaxed">
              <div className="rounded-xl border border-slate-200 p-3.5 space-y-1.5">
                <div className="font-bold text-slate-900">
                  {t('Awamu za Kuanza Bila Presha ya 500M Siku ya Kwanza', 'Realistic 3-Phase Path')}
                </div>
                <ul className="space-y-1.5">
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <span>
                      <strong>{t('Awamu ya 1 (Sasa – Miaka 3):', 'Phase 1 (Now – Yr 3):')}</strong>{' '}
                      {t(
                        'Jenga uaminifu wa brand ya Avalon, rekodi za miamala, mtaji na mtandao wa matawi halisi huku ukitumia Sandbox hii kupima sheria na bei.',
                        'Build Avalon brand trust, clean transaction history, capital reserves, and branch network using this sandbox.'
                      )}
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      <strong>{t('Awamu ya 2 (Miaka 4 – 7):', 'Phase 2 (Yr 4 – 7):')}</strong>{' '}
                      {t(
                        'Shirikiana na Benki/PSP mwenye leseni (sponsorship model / API) au omba kuingia BoT Regulatory Sandbox kwa miezi 12.',
                        'Partner with a licensed bank/PSP sponsor or apply to the 12-month BoT Regulatory Sandbox.'
                      )}
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[#071942] shrink-0 mt-0.5" />
                    <span>
                      <strong>{t('Awamu ya 3 (Mwaka 8 – 10):', 'Phase 3 (Yr 8 – 10):')}</strong>{' '}
                      {t(
                        'Sajili kampuni ya Avalon Pay Ltd, fungua Trust Account benki, timiza mtaji wa leseni, na uzindue Avalon-to-Avalon kitaifa.',
                        'Incorporate Avalon Pay Ltd, open a bank Trust Account, capitalize fully, and launch nationwide.'
                      )}
                    </span>
                  </li>
                </ul>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                <div className="font-bold text-slate-900">
                  {t(
                    'Nguzo 5 za Usalama wa Mtumaji & Mpokeaji (Avalon-to-Avalon)',
                    '5 Anti-Fraud & Trust Pillars'
                  )}
                </div>
                <div className="space-y-1.5 text-[11.5px]">
                  <p>
                    <strong>1. Double-Entry Atomic Ledger:</strong>{' '}
                    {t(
                      'Wakala hawezi "kutunga" pesa hewani; lazima float yake ikatwe kwanza (Debit) ndipo Escrow ipokee.',
                      'No agent can create money; sender float is atomically debited before escrow is credited.'
                    )}
                  </p>
                  <p>
                    <strong>2. Ufunguo wa Pande Mbili (PIN + NIDA):</strong>{' '}
                    {t(
                      'PIN ya siri ya tarakimu 6 inaenda kwa mtumaji pekee (wakala mpokeaji haioni). Mpokeaji lazima aje na PIN + Kitambulisho Halisi.',
                      'Secret 6-digit PIN goes strictly to the sender; receiving agent never sees it and must verify matching original ID.'
                    )}
                  </p>
                  <p>
                    <strong>3. Kufunga Baada ya Makosa 3 (3-Strike Lock):</strong>{' '}
                    {t(
                      'Mtu akijaribu kubahatisha PIN mara 3, muamala unajifunga kiotomatiki mpaka Owner aufungue.',
                      'Three failed PIN attempts auto-lock the transfer until Owner review.'
                    )}
                  </p>
                  <p>
                    <strong>4. Idhini ya Mmiliki kwa Miamala Mikubwa (1M–10M):</strong>{' '}
                    {t(
                      'Miamala kuanzia milioni 1 inasimama kiusalama na kuhitaji picha ya NIDA pande zote mbili + ruhusa ya Owner.',
                      'Transfers from TZS 1M–10M hold for dual ID verification and explicit Owner release.'
                    )}
                  </p>
                  <p>
                    <strong>5. Hifadhidata Isiyofutika (Hash-Chained Audit):</strong>{' '}
                    {t(
                      'Kila tukio linahifadhiwa na alama ya hash; mtumaji na mpokeaji hawawezi kulipwa mara mbili (idempotency lock).',
                      'Append-only hash-chained ledger prevents tampering and atomic locks eliminate double payouts.'
                    )}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {previewKycAccount && (
        <div
          className="fixed inset-0 z-[140] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewKycAccount(null)}
        >
          <div
            className="w-full max-w-xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#071942] text-white px-5 py-3.5 flex items-center justify-between gap-3">
              <div>
                <div className="font-mono text-[10px] text-amber-300 uppercase tracking-wider">
                  {previewKycAccount.accountNo} · KYC
                </div>
                <div className="font-display font-bold text-sm">
                  {previewKycAccount.fullName} ({previewKycAccount.phone})
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewKycAccount(null)}
                aria-label={t('Funga', 'Close')}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 bg-slate-50 text-xs">
              <div className="font-mono text-slate-700 bg-white border border-slate-200 rounded-lg px-3 py-2">
                NIDA: <span className="font-bold text-slate-900">{previewKycAccount.nidaNumber || '-'}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
                  <div className="font-bold text-[#071942]">
                    {t('Picha ya Passport Size', 'Passport Size Photo')}
                  </div>
                  {previewKycAccount.passportPhotoUrl ? (
                    <img
                      src={previewKycAccount.passportPhotoUrl}
                      alt="Passport Size"
                      className="w-full h-48 object-contain rounded-lg bg-slate-100 border border-slate-200"
                    />
                  ) : (
                    <div className="h-48 rounded-lg bg-slate-100 border border-dashed border-slate-300 flex items-center justify-center text-slate-400">
                      {t('Haijapakiwa', 'Not uploaded')}
                    </div>
                  )}
                </div>
                <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
                  <div className="font-bold text-[#071942]">
                    {t('Picha ya Kitambulisho cha NIDA', 'NIDA ID Card Photo')}
                  </div>
                  {previewKycAccount.nidaPhotoUrl ? (
                    <img
                      src={previewKycAccount.nidaPhotoUrl}
                      alt="Kitambulisho cha NIDA"
                      className="w-full h-48 object-contain rounded-lg bg-slate-100 border border-slate-200"
                    />
                  ) : (
                    <div className="h-48 rounded-lg bg-slate-100 border border-dashed border-slate-300 flex items-center justify-center text-slate-400">
                      {t('Haijapakiwa', 'Not uploaded')}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
