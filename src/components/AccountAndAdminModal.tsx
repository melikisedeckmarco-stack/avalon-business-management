import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { SuccessNoticeBanner } from './SuccessNoticeBanner';
import {
  Camera,
  CheckCircle2,
  Cloud,
  Database,
  KeyRound,
  Laptop,
  LockKeyhole,
  Phone,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  User,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { Business, BusinessBranch, PosTerminal } from '../businessTypes.ts';
import type { Branch, UserAccount, UserRole } from '../types.ts';
import { formatDateTime } from '../utils/formatters.ts';

async function fileToCompressedAvatarDataUrl(file: File): Promise<string> {
  if (!/^image\/(jpeg|jpg|png|webp)$/i.test(file.type)) {
    throw new Error('Tafadhali chagua picha ya JPG, PNG au WebP.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Imeshindwa kusoma picha uliyochagua.'));
      el.src = objectUrl;
    });

    const maxDim = 256;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round((img.width || maxDim) * scale));
    const height = Math.max(1, Math.round((img.height || maxDim) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Browser haiwezi kuchakata picha.');
    ctx.drawImage(img, 0, 0, width, height);

    if (file.type === 'image/png') {
      const pngUrl = canvas.toDataURL('image/png');
      if (pngUrl.length <= 180_000) return pngUrl;
    }

    for (const q of [0.82, 0.68, 0.55, 0.42]) {
      const jpegUrl = canvas.toDataURL('image/jpeg', q);
      if (jpegUrl.length <= 180_000) return jpegUrl;
    }
    throw new Error('Picha ni kubwa sana hata baada ya kupunguzwa ukubwa. Chagua picha ndogo zaidi.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

interface AuthSessionRecord {
  sid: string;
  userId: string;
  deviceId: string;
  deviceLabel: string;
  ipAddress: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  isCurrent: boolean;
  userName?: string;
  userEmail?: string;
  userRole?: string;
  branchName?: string;
}

interface StaffRecord extends UserAccount {
  isDemoAccount?: boolean;
  createdAt?: string | null;
  mfaEnabled?: boolean;
}

interface BackupRecord {
  id: string;
  createdAt: string;
  backupType: string;
  encrypted: boolean;
  checksumSha256: string;
  fileName: string;
  sizeBytes: number;
  offSiteTarget: string | null;
  status: string;
  verifiedAt?: string | null;
}

interface BackupSummaryResponse {
  backupDir: string;
  offsiteBackupDir: string | null;
  encryptionConfigured: boolean;
  intervalMs: number;
  retentionCount: number;
  recentBackups: BackupRecord[];
}

interface RestoreTestResult {
  valid: boolean;
  integrityCheck: string;
  foreignKeyViolations: number;
  checksumMatched: boolean;
  checksumSha256: string;
  testedFileName: string;
  tableCounts: Record<string, number>;
}

interface CloudSyncStatus {
  status: 'DISCONNECTED' | 'SYNCING' | 'SYNCED' | 'ERROR';
  email: string | null;
  lastSyncedAt: string | null;
  error?: string;
}

interface AccountAndAdminModalProps {
  isOpen: boolean;
  initialTab?: 'DEVICES' | 'STAFF' | 'FLEET' | 'BACKUPS';
  onClose: () => void;
  user: UserAccount;
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
  moneyBranches: Branch[];
  businesses: Business[];
  businessBranches: BusinessBranch[];
  terminals: PosTerminal[];
  onSelfSessionRevoked: () => void;
  onRefreshStates: () => Promise<void>;
  onUserUpdated?: (updated: UserAccount) => void;
  initialStaffAccounts?: UserAccount[];
  onStaffAccountsChange?: (staff: UserAccount[]) => void;
  firebaseUser?: FirebaseUser | null;
  cloudSyncStatus?: CloudSyncStatus;
  onConnectGoogleCloud?: () => Promise<{ ok: boolean; error?: string }>;
  onManualCloudSync?: () => Promise<{ ok: boolean; error?: string }>;
  onDisconnectGoogleCloud?: () => Promise<void>;
  onFreshStart?: (
    mode: 'MONEY_RESET' | 'FULL_RESET'
  ) => Promise<{ ok: boolean; error?: string }>;
  onPurgeDemoData?: () => Promise<{
    ok: boolean;
    error?: string;
    summary?: {
      removedDemoUsers: number;
      removedDemoBranches: number;
      removedDemoBusinesses: number;
    };
  }>;
}

export const AccountAndAdminModal: React.FC<AccountAndAdminModalProps> = ({
  isOpen,
  initialTab = 'DEVICES',
  onClose,
  user,
  authFetch,
  moneyBranches,
  businesses,
  businessBranches,
  terminals,
  onSelfSessionRevoked,
  onRefreshStates,
  onUserUpdated,
  initialStaffAccounts,
  onStaffAccountsChange,
  firebaseUser = null,
  cloudSyncStatus,
  onConnectGoogleCloud,
  onManualCloudSync,
  onDisconnectGoogleCloud,
  onFreshStart,
  onPurgeDemoData,
}) => {
  const isOwner = user.role === 'OWNER';
  const [tab, setTab] = useState<'DEVICES' | 'STAFF' | 'FLEET' | 'BACKUPS'>(initialTab);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Self Profile (Photo + Phone for WhatsApp/SMS Digests)
  const [profileName, setProfileName] = useState(user.name);
  const [profilePhone, setProfilePhone] = useState(user.phone || '');
  const [profileAvatarUrl, setProfileAvatarUrl] = useState(user.avatarUrl || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // My devices & security
  const [mySessions, setMySessions] = useState<AuthSessionRecord[]>([]);
  const [fleetSessions, setFleetSessions] = useState<AuthSessionRecord[]>([]);
  const [currentCode, setCurrentCode] = useState('');
  const [newCode, setNewCode] = useState('');
  const [mfaEnabled, setMfaEnabled] = useState(false);
  const [mfaSetupSecret, setMfaSetupSecret] = useState<string | null>(null);
  const [mfaVerifyCode, setMfaVerifyCode] = useState('');
  const [mfaRecoveryCodes, setMfaRecoveryCodes] = useState<string[] | null>(null);

  // Unified Staff Management (seed immediately from cached parent list for zero-wait mobile load)
  const [staffList, setStaffList] = useState<StaffRecord[]>(() => initialStaffAccounts || []);
  const [showStaffForm, setShowStaffForm] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffRecord | null>(null);
  const [stName, setStName] = useState('');
  const [stEmail, setStEmail] = useState('');
  const [stUsername, setStUsername] = useState('');
  const [stPhone, setStPhone] = useState('');
  const [stAvatarUrl, setStAvatarUrl] = useState('');
  const [stTitle, setStTitle] = useState('');
  const [stRole, setStRole] = useState<UserRole>('CASHIER');
  const [stModule, setStModule] = useState<'MONEY_SERVICES' | 'BUSINESS' | 'BOTH'>('MONEY_SERVICES');
  const [stBusinessId, setStBusinessId] = useState('');
  const [stMoneyBranchId, setStMoneyBranchId] = useState('');
  const [stBizBranchId, setStBizBranchId] = useState('');
  const [stTerminalIds, setStTerminalIds] = useState<string[]>([]);
  const [stAccessCode, setStAccessCode] = useState('');
  const [resetTarget, setResetTarget] = useState<StaffRecord | null>(null);
  const [resetCodeValue, setResetCodeValue] = useState('');
  const [confirmDeleteStaffId, setConfirmDeleteStaffId] = useState<string | null>(null);
  const [confirmPurgeDemo, setConfirmPurgeDemo] = useState(false);

  // Backups & Restore Test
  const [backupSummary, setBackupSummary] = useState<BackupSummaryResponse | null>(null);
  const [restoreTestResult, setRestoreTestResult] = useState<RestoreTestResult | null>(null);
  const [freshStartConfirm, setFreshStartConfirm] = useState<'NONE' | 'SELECT'>('NONE');
  const modalBodyRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (feedback?.type === 'ok' && modalBodyRef.current) {
      modalBodyRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [feedback]);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setTab(initialTab);
      setFeedback(null);
      setProfileName(user.name);
      setProfilePhone(user.phone || '');
      setProfileAvatarUrl(user.avatarUrl || '');
      if (initialStaffAccounts && initialStaffAccounts.length > 0 && staffList.length === 0) {
        setStaffList(initialStaffAccounts);
      }
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, initialTab, user, initialStaffAccounts, staffList.length]);

  const loadMySessions = useCallback(async () => {
    setLoading(true);
    try {
      const [sessRes, mfaRes] = await Promise.all([
        authFetch('/api/auth/sessions'),
        authFetch('/api/auth/mfa/status'),
      ]);
      if (sessRes.ok) {
        const data = (await sessRes.json()) as { sessions?: AuthSessionRecord[] };
        setMySessions(data.sessions || []);
      }
      if (mfaRes.ok) {
        const mfaData = (await mfaRes.json()) as { mfaEnabled?: boolean };
        setMfaEnabled(Boolean(mfaData.mfaEnabled));
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  const loadFleetSessions = useCallback(async () => {
    if (!isOwner) return;
    setLoading(true);
    try {
      const res = await authFetch('/api/auth/sessions?all=true');
      if (res.ok) {
        const data = (await res.json()) as { sessions?: AuthSessionRecord[] };
        setFleetSessions(data.sessions || []);
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch, isOwner]);

  const loadStaff = useCallback(async (quiet = false) => {
    if (!isOwner) return;
    if (!quiet) setLoading(true);
    try {
      const res = await authFetch('/api/admin/staff');
      if (res.ok) {
        const data = (await res.json()) as { staff?: StaffRecord[] };
        const nextStaff = data.staff || [];
        setStaffList(nextStaff);
        onStaffAccountsChange?.(nextStaff);
      }
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [authFetch, isOwner, onStaffAccountsChange]);

  const loadBackups = useCallback(async () => {
    if (!isOwner) return;
    setLoading(true);
    try {
      const res = await authFetch('/api/admin/backups');
      if (res.ok) {
        const data = (await res.json()) as BackupSummaryResponse;
        setBackupSummary(data);
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch, isOwner]);

  useEffect(() => {
    if (!isOpen) return;
    if (tab === 'DEVICES') void loadMySessions();
    if (tab === 'FLEET') void loadFleetSessions();
    if (tab === 'STAFF') void loadStaff(staffList.length > 0);
    if (tab === 'BACKUPS') void loadBackups();
  }, [isOpen, tab, loadMySessions, loadFleetSessions, loadStaff, loadBackups, staffList.length]);

  if (!isOpen) return null;

  const handleSelfAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingPhoto(true);
    setFeedback(null);
    try {
      const dataUrl = await fileToCompressedAvatarDataUrl(file);
      setProfileAvatarUrl(dataUrl);
      setFeedback({ type: 'ok', text: 'Picha imepakiwa. Bonyeza "Hifadhi Wasifu (Save Profile)" kuhifadhi.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Imeshindwa kupakia picha.',
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleStaffAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingPhoto(true);
    setFeedback(null);
    try {
      const dataUrl = await fileToCompressedAvatarDataUrl(file);
      setStAvatarUrl(dataUrl);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Imeshindwa kupakia picha ya mfanyakazi.',
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSaveOwnProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/admin/staff/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: profileName.trim() || user.name,
          phone: profilePhone.trim(),
          avatarUrl: profileAvatarUrl.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        staff?: UserAccount;
        error?: string;
      };
      if (!res.ok || !data.staff) {
        setFeedback({ type: 'err', text: data.error || 'Imeshindwa kuhifadhi wasifu wako.' });
        return;
      }
      onUserUpdated?.(data.staff);
      setFeedback({
        type: 'ok',
        text: 'Wasifu wako, picha na namba ya simu (WhatsApp/SMS) zimehifadhiwa.',
      });
      void onRefreshStates();
    } finally {
      setSavingProfile(false);
    }
  };

  const handleRevokeSession = async (sid: string, isCurrent: boolean, scope: 'SELF' | 'FLEET') => {
    setFeedback(null);
    const res = await authFetch(`/api/auth/sessions/${sid}/revoke`, { method: 'POST' });
    const data = (await res.json().catch(() => ({}))) as { error?: string; revokedCurrent?: boolean };
    if (!res.ok) {
      setFeedback({ type: 'err', text: data.error || 'Could not revoke session.' });
      return;
    }
    if (isCurrent || data.revokedCurrent) {
      onSelfSessionRevoked();
      return;
    }
    setFeedback({ type: 'ok', text: 'Device session revoked immediately.' });
    if (scope === 'FLEET') await loadFleetSessions();
    else await loadMySessions();
  };

  const handleChangeOwnAccessCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      let firebaseIdToken: string | undefined;
      if (!currentCode.trim() && isOwner && firebaseUser) {
        firebaseIdToken = await firebaseUser.getIdToken();
      }
      const res = await authFetch('/api/auth/change-access-code', {
        method: 'POST',
        body: JSON.stringify({
          currentAccessCode: currentCode,
          newAccessCode: newCode,
          ...(firebaseIdToken ? { firebaseIdToken } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Could not rotate access code.' });
        return;
      }
      setCurrentCode('');
      setNewCode('');
      setFeedback({
        type: 'ok',
        text: 'Access code imesasishwa na kuhifadhiwa kwenye Cloud.',
      });
      await loadMySessions();
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetupMfa = async () => {
    if (submitting) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/auth/mfa/setup', { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as { secret?: string; error?: string };
      if (!res.ok || !data.secret) {
        setFeedback({ type: 'err', text: data.error || 'Could not initialize authenticator setup.' });
        return;
      }
      setMfaSetupSecret(data.secret);
    } finally {
      setSubmitting(false);
    }
  };

  const handleEnableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/auth/mfa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: mfaVerifyCode }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        recoveryCodes?: string[];
        error?: string;
      };
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Invalid authenticator code.' });
        return;
      }
      setMfaEnabled(true);
      setMfaSetupSecret(null);
      setMfaVerifyCode('');
      setMfaRecoveryCodes(data.recoveryCodes || null);
      setFeedback({ type: 'ok', text: 'Two-factor authentication enabled.' });
    } finally {
      setSubmitting(false);
    }
  };

  const openCreateStaff = () => {
    setEditingStaff(null);
    setStName('');
    setStEmail('');
    setStUsername('');
    setStPhone('');
    setStAvatarUrl('');
    setStTitle('');
    setStRole('CASHIER');
    setStModule('MONEY_SERVICES');
    setStBusinessId(businesses[0]?.id || '');
    setStMoneyBranchId(moneyBranches[0]?.id || '');
    const firstBizStore = businessBranches.find((b) => b.businessId === businesses[0]?.id) || businessBranches[0];
    setStBizBranchId(firstBizStore?.id || '');
    setStTerminalIds([]);
    setStAccessCode('');
    setShowStaffForm(true);
  };

  const openEditStaff = (emp: StaffRecord) => {
    setEditingStaff(emp);
    setStName(emp.name);
    setStEmail(emp.email);
    setStUsername(emp.username || '');
    setStPhone(emp.phone || '');
    setStAvatarUrl(emp.avatarUrl || '');
    setStTitle(emp.title || '');
    setStRole(emp.role);
    const mod = emp.moduleAccess || 'MONEY_SERVICES';
    setStModule(mod);

    const isMoneyMatch = emp.branchId ? moneyBranches.some((b) => b.id === emp.branchId) : false;
    const isBizMatch = emp.branchId ? businessBranches.some((b) => b.id === emp.branchId) : false;

    setStMoneyBranchId(isMoneyMatch ? emp.branchId! : (moneyBranches[0]?.id || ''));

    const assignedBizId =
      (emp.assignedBranchIds && emp.assignedBranchIds.find((id) => businessBranches.some((b) => b.id === id))) ||
      (isBizMatch ? emp.branchId! : '');
    const foundBizBranch = assignedBizId ? businessBranches.find((b) => b.id === assignedBizId) : undefined;
    const finalBizId = foundBizBranch?.businessId || emp.businessId || businesses[0]?.id || '';
    setStBusinessId(finalBizId);
    const resolvedBizBranch =
      assignedBizId ||
      businessBranches.find((b) => b.businessId === finalBizId)?.id ||
      businessBranches[0]?.id ||
      '';
    setStBizBranchId(resolvedBizBranch);

    setStTerminalIds(emp.assignedTerminalIds || []);
    setStAccessCode('');
    setShowStaffForm(true);
  };

  const handleSaveStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const resolvedMoneyBranchId =
        stModule === 'BUSINESS' ? null : stMoneyBranchId || null;
      const resolvedBizBranchId =
        stModule === 'MONEY_SERVICES' ? null : stBizBranchId || null;
      const resolvedBusinessId =
        stModule === 'MONEY_SERVICES' ? null : stBusinessId || null;

      const payload = {
        name: stName.trim(),
        email: stEmail.trim(),
        username: stUsername.trim() || undefined,
        phone: stPhone.trim() || undefined,
        avatarUrl: stAvatarUrl.trim(),
        title: stTitle.trim() || undefined,
        role: stRole,
        moduleAccess: stModule,
        businessId: resolvedBusinessId,
        branchId: resolvedMoneyBranchId || resolvedBizBranchId || null,
        assignedBranchIds: resolvedBizBranchId ? [resolvedBizBranchId] : [],
        assignedTerminalIds: stTerminalIds,
        ...(editingStaff ? {} : { accessCode: stAccessCode }),
      };

      const res = await authFetch(
        editingStaff ? `/api/admin/staff/${editingStaff.id}` : '/api/admin/staff',
        {
          method: editingStaff ? 'PATCH' : 'POST',
          body: JSON.stringify(payload),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        staff?: UserAccount;
        error?: string;
      };
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Could not save staff account.' });
        return;
      }
      if (data.staff) {
        const savedStaff: StaffRecord = { ...data.staff, isDemoAccount: false };
        setStaffList((prev) => {
          const next = editingStaff
            ? prev.map((s) => (s.id === savedStaff.id ? { ...s, ...savedStaff } : s))
            : [...prev, savedStaff];
          onStaffAccountsChange?.(next);
          return next;
        });
      }
      if (editingStaff?.id === user.id && data.staff) {
        onUserUpdated?.(data.staff);
      }
      setShowStaffForm(false);
      setEditingStaff(null);
      setFeedback({
        type: 'ok',
        text: editingStaff ? 'Staff account updated.' : 'Staff account created cleanly.',
      });
      void loadStaff(true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStaffActive = async (emp: StaffRecord) => {
    if (submitting) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const nextActive = emp.active === false;
      const res = await authFetch(`/api/admin/staff/${emp.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: nextActive }),
      });
      const data = (await res.json().catch(() => ({}))) as { staff?: UserAccount; error?: string };
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Could not update staff status.' });
        return;
      }
      setStaffList((prev) => {
        const next = prev.map((s) => (s.id === emp.id ? { ...s, active: nextActive } : s));
        onStaffAccountsChange?.(next);
        return next;
      });
      setFeedback({
        type: 'ok',
        text: nextActive
          ? `Reactivated ${emp.name}.`
          : `Deactivated ${emp.name} and revoked active sessions.`,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetStaffCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || submitting) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/admin/staff/${resetTarget.id}/reset-access-code`, {
        method: 'POST',
        body: JSON.stringify({ newAccessCode: resetCodeValue }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Could not reset access code.' });
        return;
      }
      setFeedback({
        type: 'ok',
        text: `Access code reset for ${resetTarget.name} and previous sessions revoked.`,
      });
      setResetTarget(null);
      setResetCodeValue('');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteStaff = async (emp: StaffRecord) => {
    if (submitting) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/admin/staff/${emp.id}`, {
        method: 'DELETE',
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setConfirmDeleteStaffId(null);
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Could not delete staff account.' });
        return;
      }
      setStaffList((prev) => {
        const next = prev.filter((s) => s.id !== emp.id);
        onStaffAccountsChange?.(next);
        return next;
      });
      setFeedback({
        type: 'ok',
        text: `Permanently deleted ${emp.name} (${emp.email}).`,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handlePurgeDemoData = async () => {
    if (submitting) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      let ok = false;
      let errMsg: string | undefined;
      let summary:
        | {
            removedDemoUsers: number;
            removedDemoBranches: number;
            removedDemoBusinesses: number;
          }
        | undefined;

      if (onPurgeDemoData) {
        const result = await onPurgeDemoData();
        ok = result.ok;
        errMsg = result.error;
        summary = result.summary;
      } else {
        const res = await authFetch('/api/admin/purge-demo-data', {
          method: 'POST',
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          summary?: {
            removedDemoUsers: number;
            removedDemoBranches: number;
            removedDemoBusinesses: number;
          };
        };
        ok = res.ok;
        errMsg = data.error;
        summary = data.summary;
        if (ok) {
          await onRefreshStates();
        }
      }

      setConfirmPurgeDemo(false);
      if (!ok) {
        setFeedback({ type: 'err', text: errMsg || 'Could not clear demo data.' });
        return;
      }
      setFeedback({
        type: 'ok',
        text: summary
          ? `Removed ${summary.removedDemoBranches} demo branches, ${summary.removedDemoUsers} demo staff accounts, and ${summary.removedDemoBusinesses} demo businesses.`
          : 'Cleared all demo sample data cleanly.',
      });
      await loadStaff();
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateBackup = async () => {
    if (submitting) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/admin/backups/run', { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as {
        backup?: BackupRecord;
        error?: string;
      };
      if (!res.ok || !data.backup) {
        setFeedback({ type: 'err', text: data.error || 'Backup creation failed.' });
        return;
      }
      setFeedback({ type: 'ok', text: `Created verified backup ${data.backup.fileName}.` });
      await loadBackups();
    } finally {
      setSubmitting(false);
    }
  };

  const handleTestRestore = async (backupId: string) => {
    if (submitting) return;
    setSubmitting(true);
    setFeedback(null);
    setRestoreTestResult(null);
    try {
      const res = await authFetch('/api/admin/backups/restore-test', {
        method: 'POST',
        body: JSON.stringify({ backupId }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        result?: RestoreTestResult;
        error?: string;
      };
      if (!res.ok || !data.result) {
        setFeedback({ type: 'err', text: data.error || 'Isolated restore test failed.' });
        return;
      }
      setRestoreTestResult(data.result);
      setFeedback({
        type: data.result.valid ? 'ok' : 'err',
        text: `Isolated restore test ${data.result.valid ? 'PASSED' : 'FAILED'} for ${data.result.testedFileName}. Live database remains untouched.`,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const branchOptions =
    stModule === 'MONEY_SERVICES'
      ? moneyBranches.map((b) => ({ id: b.id, label: `Money · ${b.name} (${b.code})` }))
      : stModule === 'BUSINESS'
      ? businessBranches
          .filter((b) => !stBusinessId || b.businessId === stBusinessId)
          .map((b) => ({ id: b.id, label: `POS · ${b.name} (${b.code})` }))
      : [
          ...moneyBranches.map((b) => ({ id: b.id, label: `Money · ${b.name} (${b.code})` })),
          ...businessBranches.map((b) => ({ id: b.id, label: `POS · ${b.name} (${b.code})` })),
        ];

  const branchTerminals = terminals.filter((t) => {
    if (stModule === 'MONEY_SERVICES') return false;
    return stBizBranchId
      ? t.branchId === stBizBranchId
      : (!stBusinessId || t.businessId === stBusinessId);
  });

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-royal-950 text-white">
          <div className="flex items-center gap-3 min-w-0">
            {user.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.name}
                referrerPolicy="no-referrer"
                className="w-10 h-10 rounded-xl object-cover border border-amber-400/50 shrink-0"
              />
            ) : (
              <div className="w-10 h-10 rounded-xl bg-amber-400 text-royal-950 font-display font-bold flex items-center justify-center shrink-0">
                {user.name.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <h2 className="font-display font-bold text-base truncate">
                {user.name} · Security &amp; Administration
              </h2>
              <p className="text-xs text-blue-200 truncate">
                {user.role.replace('_', ' ')} · {user.email} · {user.branchName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close administration panel"
            className="p-2 rounded-lg text-blue-200 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setTab('DEVICES')}
            className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              tab === 'DEVICES'
                ? 'bg-royal-900 text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Smartphone className="w-4 h-4" />
            <span>My Devices &amp; Security</span>
          </button>
          {isOwner && (
            <>
              <button
                type="button"
                onClick={() => setTab('STAFF')}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  tab === 'STAFF'
                    ? 'bg-royal-900 text-white'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Users className="w-4 h-4" />
                <span>Unified Staff</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('FLEET')}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  tab === 'FLEET'
                    ? 'bg-royal-900 text-white'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Laptop className="w-4 h-4" />
                <span>Fleet Sessions</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('BACKUPS')}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  tab === 'BACKUPS'
                    ? 'bg-royal-900 text-white'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Database className="w-4 h-4" />
                <span>Backups &amp; Recovery</span>
              </button>
            </>
          )}
        </div>

        {/* Body */}
        <div ref={modalBodyRef} className="flex-1 overflow-y-auto p-5 space-y-5">
          {feedback && (
            feedback.type === 'ok' ? (
              <SuccessNoticeBanner
                title="SUCCESSFUL"
                message={feedback.text}
                onDismiss={() => setFeedback(null)}
              />
            ) : (
              <div
                role="alert"
                className="px-4 py-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 bg-red-50 border-red-200 text-red-800"
              >
                <span>{feedback.text}</span>
                <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
            )
          )}

          {/* TAB 1: MY PROFILE, DEVICES & SECURITY */}
          {tab === 'DEVICES' && (
            <div className="space-y-5">
              {/* Self Profile: Photo (JPG/PNG) & WhatsApp/SMS Phone */}
              <form
                onSubmit={handleSaveOwnProfile}
                className="border border-blue-200 bg-blue-50/40 rounded-2xl p-4 space-y-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display font-bold text-sm text-royal-950 flex items-center gap-2">
                      <User className="w-4 h-4 text-royal-800" />
                      <span>Wasifu Wangu, Picha (JPG/PNG) &amp; Namba ya WhatsApp/SMS</span>
                    </h3>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      {isOwner
                        ? 'Weka picha yako (JPG/PNG) na namba ya simu/WhatsApp. Taarifa hizi zinaonekana pia kwenye ukurasa wa umma wa AVALON na zinaleta ripoti za WhatsApp/SMS.'
                        : 'Unaweza kubadilisha picha yako na namba yako binafsi pekee (huwezi kubadilisha taarifa za mfanyakazi mwingine).'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                  <div className="flex items-center gap-3 shrink-0">
                    {profileAvatarUrl ? (
                      <img
                        src={profileAvatarUrl}
                        alt={profileName || user.name}
                        referrerPolicy="no-referrer"
                        className="w-16 h-16 rounded-2xl object-cover border-2 border-royal-900/20 bg-white"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-2xl bg-royal-900 text-amber-400 font-display font-bold text-lg flex items-center justify-center">
                        {(profileName || user.name).slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="flex flex-col gap-1.5">
                      <label className="min-h-[34px] px-3 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 font-semibold text-royal-950 inline-flex items-center gap-1.5 cursor-pointer">
                        <Camera className="w-3.5 h-3.5 text-royal-800" />
                        <span>{uploadingPhoto ? 'Inapakia...' : 'Pakia JPG / PNG'}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={(e) => void handleSelfAvatarUpload(e)}
                          className="hidden"
                        />
                      </label>
                      {profileAvatarUrl && (
                        <button
                          type="button"
                          onClick={() => setProfileAvatarUrl('')}
                          className="text-[11px] text-red-700 hover:underline text-left cursor-pointer"
                        >
                          Ondoa picha
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Jina Kamili
                      </label>
                      <input
                        type="text"
                        required
                        value={profileName}
                        onChange={(e) => setProfileName(e.target.value)}
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Namba ya Simu (WhatsApp / SMS)
                      </label>
                      <div className="relative">
                        <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="tel"
                          value={profilePhone}
                          onChange={(e) => setProfilePhone(e.target.value)}
                          placeholder="+255 7XX XXX XXX"
                          className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 bg-white font-mono"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingProfile || uploadingPhoto}
                    className="min-h-[38px] px-4 rounded-xl bg-royal-900 hover:bg-royal-800 disabled:opacity-60 text-white font-semibold cursor-pointer"
                  >
                    {savingProfile ? 'Inahifadhi...' : 'Hifadhi Wasifu (Save Profile)'}
                  </button>
                </div>
              </form>

              {isOwner && (
                <section className="border border-emerald-200 bg-emerald-50/50 rounded-2xl p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display font-bold text-sm text-royal-950 flex items-center gap-2">
                        <Cloud className="w-4 h-4 text-emerald-700" />
                        <span>Hifadhi ya Kudumu (Firebase Cloud Vault)</span>
                      </h3>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        Akaunti ya Owner, wafanyakazi, matawi, na miamala huhifadhiwa moja kwa moja kwenye Google Cloud Firestore ili zisipotee hata server ikilala.
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-lg font-bold text-[11px] ${
                        cloudSyncStatus?.status === 'SYNCED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : cloudSyncStatus?.status === 'SYNCING'
                          ? 'bg-blue-100 text-blue-800'
                          : cloudSyncStatus?.status === 'ERROR'
                          ? 'bg-red-100 text-red-800'
                          : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {cloudSyncStatus?.status === 'SYNCED'
                        ? 'CLOUD ACTIVE'
                        : cloudSyncStatus?.status === 'SYNCING'
                        ? 'INASAWANISHA...'
                        : cloudSyncStatus?.status === 'ERROR'
                        ? 'HITILAFU YA SYNC'
                        : 'HAIJAUNGANISHWA'}
                    </span>
                  </div>

                  {firebaseUser ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="text-[11px] text-slate-700">
                        Imeunganishwa na: <strong>{firebaseUser.email}</strong>
                        {cloudSyncStatus?.lastSyncedAt && (
                          <span> · Mwisho kuhifadhiwa: {formatDateTime(cloudSyncStatus.lastSyncedAt)}</span>
                        )}
                        {cloudSyncStatus?.error && (
                          <div className="text-red-700 font-semibold mt-0.5">{cloudSyncStatus.error}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {onManualCloudSync && (
                          <button
                            type="button"
                            onClick={() =>
                              void onManualCloudSync().then((res) => {
                                if (res.ok) {
                                  setFeedback({
                                    type: 'ok',
                                    text: 'Taarifa zote (Owner, wafanyakazi, matawi na miamala) zimehifadhiwa kwenye Cloud.',
                                  });
                                } else if (res.error) {
                                  setFeedback({ type: 'err', text: res.error });
                                }
                              })
                            }
                            className="min-h-[36px] px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${
                                cloudSyncStatus?.status === 'SYNCING' ? 'animate-spin' : ''
                              }`}
                            />
                            <span>Hifadhi Cloud Sasa</span>
                          </button>
                        )}
                        {onDisconnectGoogleCloud && (
                          <button
                            type="button"
                            onClick={() => void onDisconnectGoogleCloud()}
                            className="min-h-[36px] px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
                          >
                            Ondoa Google
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] text-amber-900">
                        Unganisha akaunti yako ya Google mara moja ili data zisipotee milele.
                      </span>
                      {onConnectGoogleCloud && (
                        <button
                          type="button"
                          onClick={() =>
                            void onConnectGoogleCloud().then((res) => {
                              if (res.ok) {
                                setFeedback({
                                  type: 'ok',
                                  text: 'Google Cloud Vault imeunganishwa! Akaunti zako na data sasa zimehifadhiwa kudumu.',
                                });
                              } else if (res.error) {
                                setFeedback({ type: 'err', text: res.error });
                              }
                            })
                          }
                          className="min-h-[38px] px-4 rounded-xl bg-royal-900 hover:bg-royal-800 text-white font-semibold inline-flex items-center gap-2 cursor-pointer"
                        >
                          <Cloud className="w-4 h-4 text-amber-400" />
                          <span>Unganisha Google Cloud Backup</span>
                        </button>
                      )}
                    </div>
                  )}
                </section>
              )}

              <section className="border border-slate-200 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display font-bold text-sm text-royal-950">
                      Active Signed-In Devices ({mySessions.length})
                    </h3>
                    <p className="text-xs text-slate-500">
                      Sessions are persisted server-side in SQLite via HttpOnly cookies.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadMySessions()}
                    disabled={loading}
                    className="min-h-[36px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                </div>

                <div className="divide-y divide-slate-100 text-xs">
                  {mySessions.map((s) => (
                    <div
                      key={s.sid}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="space-y-0.5">
                        <div className="font-semibold text-royal-950 flex items-center gap-2">
                          <span>{s.deviceLabel || 'Browser Session'}</span>
                          <span className="font-mono text-[11px] text-slate-500">
                            · {s.deviceId}
                          </span>
                          {s.isCurrent && (
                            <span className="text-[11px] font-bold text-emerald-700">
                              · Current Device
                            </span>
                          )}
                        </div>
                        <div className="text-slate-500 tabular-nums">
                          IP: {s.ipAddress || 'unknown'} · Last Active: {formatDateTime(s.lastSeenAt)} ·
                          Expires: {formatDateTime(s.expiresAt)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRevokeSession(s.sid, s.isCurrent, 'SELF')}
                        className="min-h-[36px] px-3 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 font-semibold cursor-pointer self-start sm:self-auto"
                      >
                        {s.isCurrent ? 'Sign Out Here' : 'Revoke Device'}
                      </button>
                    </div>
                  ))}
                  {mySessions.length === 0 && (
                    <div className="py-4 text-slate-500">No active sessions recorded.</div>
                  )}
                </div>
              </section>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <form
                  onSubmit={handleChangeOwnAccessCode}
                  className="border border-slate-200 rounded-2xl p-4 space-y-3 text-xs"
                >
                  <h3 className="font-display font-bold text-sm text-royal-950 flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-royal-800" />
                    <span>Change Personal Access Code</span>
                  </h3>
                  <input
                    type="password"
                    required={!(isOwner && Boolean(firebaseUser))}
                    value={currentCode}
                    onChange={(e) => setCurrentCode(e.target.value)}
                    placeholder={
                      isOwner && firebaseUser
                        ? 'Current code (optional if Google connected)'
                        : 'Current access code'
                    }
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 font-mono"
                  />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value)}
                    placeholder="New access code (min 8 chars)"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 font-mono"
                  />
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[40px] px-4 rounded-xl bg-royal-900 text-white font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? 'Updating...' : 'Update Access Code'}
                  </button>
                </form>

                <div className="border border-slate-200 rounded-2xl p-4 space-y-3 text-xs">
                  <h3 className="font-display font-bold text-sm text-royal-950 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-royal-800" />
                    <span>Authenticator MFA ({mfaEnabled ? 'Enabled' : 'Not Configured'})</span>
                  </h3>
                  {!mfaEnabled && !mfaSetupSecret && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleSetupMfa()}
                      className="min-h-[40px] px-4 rounded-xl border border-slate-200 hover:bg-slate-50 font-semibold text-royal-900 cursor-pointer disabled:opacity-60"
                    >
                      Configure TOTP Authenticator
                    </button>
                  )}
                  {mfaSetupSecret && (
                    <form onSubmit={handleEnableMfa} className="space-y-2.5">
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono break-all">
                        Secret Key: <strong>{mfaSetupSecret}</strong>
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          required
                          value={mfaVerifyCode}
                          onChange={(e) => setMfaVerifyCode(e.target.value)}
                          placeholder="6-digit code"
                          className="flex-1 h-10 px-3 rounded-xl border border-slate-200 font-mono"
                        />
                        <button
                          type="submit"
                          disabled={submitting}
                          className="min-h-[40px] px-4 rounded-xl bg-royal-900 text-white font-semibold cursor-pointer disabled:opacity-60"
                        >
                          Verify
                        </button>
                      </div>
                    </form>
                  )}
                  {mfaRecoveryCodes && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-1">
                      <div className="font-bold text-amber-950">
                        Save Recovery Codes (Shown Once):
                      </div>
                      <div className="font-mono text-[11px] text-amber-900">
                        {mfaRecoveryCodes.join(' · ')}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: UNIFIED STAFF MANAGEMENT (OWNER ONLY) */}
          {tab === 'STAFF' && isOwner && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display font-bold text-sm text-royal-950">
                    All Staff Accounts ({staffList.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Create, update module/branch permissions, reset credentials, or deactivate staff.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {staffList.some((emp) => emp.isDemoAccount) && (
                    confirmPurgeDemo ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handlePurgeDemoData()}
                          className="min-h-[40px] px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                        >
                          {submitting ? 'Clearing...' : 'Confirm Clear Demo'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmPurgeDemo(false)}
                          className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmPurgeDemo(true)}
                        className="min-h-[40px] px-3.5 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Clear Demo Data</span>
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    onClick={openCreateStaff}
                    className="min-h-[40px] px-4 rounded-xl bg-royal-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <UserPlus className="w-4 h-4 text-amber-400" />
                    <span>Add Staff Account</span>
                  </button>
                </div>
              </div>

              {showStaffForm && (
                <form
                  onSubmit={handleSaveStaff}
                  className="border border-slate-200 rounded-2xl p-4 bg-slate-50/70 space-y-3 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <h4 className="font-display font-bold text-sm text-royal-950">
                      {editingStaff ? `Edit Staff · ${editingStaff.name}` : 'Provision New Staff Account'}
                    </h4>
                    <button
                      type="button"
                      onClick={() => setShowStaffForm(false)}
                      className="text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      type="text"
                      required
                      value={stName}
                      onChange={(e) => setStName(e.target.value)}
                      placeholder="Full Name *"
                      className="h-10 px-3 rounded-xl border border-slate-200 bg-white"
                    />
                    <input
                      type="email"
                      required
                      value={stEmail}
                      onChange={(e) => setStEmail(e.target.value)}
                      placeholder="Email *"
                      className="h-10 px-3 rounded-xl border border-slate-200 bg-white"
                    />
                    <input
                      type="text"
                      value={stUsername}
                      onChange={(e) => setStUsername(e.target.value)}
                      placeholder="Username (optional)"
                      className="h-10 px-3 rounded-xl border border-slate-200 bg-white font-mono"
                    />
                    <input
                      type="text"
                      value={stPhone}
                      onChange={(e) => setStPhone(e.target.value)}
                      placeholder="Phone (+255...)"
                      className="h-10 px-3 rounded-xl border border-slate-200 bg-white"
                    />
                    <input
                      type="text"
                      value={stTitle}
                      onChange={(e) => setStTitle(e.target.value)}
                      placeholder="Job Title"
                      className="h-10 px-3 rounded-xl border border-slate-200 bg-white"
                    />
                    <div className="flex items-center gap-1.5">
                      {stAvatarUrl && (
                        <img
                          src={stAvatarUrl}
                          alt="Preview"
                          className="w-10 h-10 rounded-xl object-cover border border-slate-200 shrink-0"
                        />
                      )}
                      <input
                        type="text"
                        value={stAvatarUrl}
                        onChange={(e) => setStAvatarUrl(e.target.value)}
                        placeholder="Photo URL au pakia JPG/PNG"
                        className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-slate-200 bg-white"
                      />
                      <label
                        title="Pakia Picha (JPG/PNG)"
                        className="h-10 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 font-semibold text-royal-950 inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Upload className="w-3.5 h-3.5 text-royal-800" />
                        <span>JPG/PNG</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={(e) => void handleStaffAvatarUpload(e)}
                          className="hidden"
                        />
                      </label>
                    </div>
                    <select
                      value={stRole}
                      disabled={editingStaff?.role === 'OWNER'}
                      onChange={(e) => setStRole(e.target.value as UserRole)}
                      className="h-10 px-3 rounded-xl border border-slate-200 bg-white font-semibold"
                    >
                      <option value="CASHIER">Cashier / Teller</option>
                      <option value="MANAGER">Branch / Store Manager</option>
                      <option value="BUSINESS_MANAGER">Business Manager</option>
                      <option value="AUDITOR">Auditor (Read-only)</option>
                      {editingStaff?.role === 'OWNER' && <option value="OWNER">Owner</option>}
                    </select>
                    <select
                      value={stModule}
                      disabled={editingStaff?.role === 'OWNER'}
                      onChange={(e) => {
                        const mod = e.target.value as 'MONEY_SERVICES' | 'BUSINESS' | 'BOTH';
                        setStModule(mod);
                        if (mod === 'BUSINESS') {
                          const bizId = stBusinessId || businesses[0]?.id || '';
                          setStBusinessId(bizId);
                          const firstBizStore = businessBranches.find(
                            (b) => !bizId || b.businessId === bizId
                          );
                          setStBizBranchId(firstBizStore?.id || '');
                        } else if (mod === 'MONEY_SERVICES') {
                          setStMoneyBranchId(moneyBranches[0]?.id || '');
                        } else {
                          setStMoneyBranchId(moneyBranches[0]?.id || '');
                          const bizId = stBusinessId || businesses[0]?.id || '';
                          setStBusinessId(bizId);
                          const firstBizStore = businessBranches.find(
                            (b) => !bizId || b.businessId === bizId
                          );
                          setStBizBranchId(firstBizStore?.id || '');
                        }
                      }}
                      className="h-10 px-3 rounded-xl border border-slate-200 bg-white font-semibold"
                    >
                      <option value="MONEY_SERVICES">Money Services Only</option>
                      <option value="BUSINESS">Business &amp; POS Only</option>
                      <option value="BOTH">Both Modules (Wakala + POS)</option>
                    </select>

                    {/* Money Services Branch Selection */}
                    {stModule !== 'BUSINESS' && (
                      <select
                        aria-label="Tawi la Money Services"
                        value={stMoneyBranchId}
                        onChange={(e) => setStMoneyBranchId(e.target.value)}
                        className="h-10 px-3 rounded-xl border border-slate-200 bg-white font-medium"
                      >
                        <option value="">Chagua Tawi la Money Services *</option>
                        {moneyBranches.map((b) => (
                          <option key={b.id} value={b.id}>
                            Money · {b.name} ({b.code})
                          </option>
                        ))}
                      </select>
                    )}

                    {/* Business Selection */}
                    {stModule !== 'MONEY_SERVICES' && (
                      <select
                        aria-label="Kampuni ya Biashara"
                        value={stBusinessId}
                        onChange={(e) => {
                          const nextBizId = e.target.value;
                          setStBusinessId(nextBizId);
                          const firstStore = businessBranches.find(
                            (b) => b.businessId === nextBizId
                          );
                          setStBizBranchId(firstStore?.id || '');
                        }}
                        className="h-10 px-3 rounded-xl border border-slate-200 bg-white font-medium"
                      >
                        <option value="">Chagua Kampuni ya Biashara *</option>
                        {businesses.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    )}

                    {/* Business POS Store Branch Selection */}
                    {stModule !== 'MONEY_SERVICES' && (
                      <select
                        aria-label="Tawi la Duka la POS"
                        value={stBizBranchId}
                        onChange={(e) => setStBizBranchId(e.target.value)}
                        className="h-10 px-3 rounded-xl border border-slate-200 bg-white font-medium"
                      >
                        <option value="">Chagua Tawi la Duka / POS Store *</option>
                        {businessBranches
                          .filter((b) => !stBusinessId || b.businessId === stBusinessId)
                          .map((b) => (
                            <option key={b.id} value={b.id}>
                              POS · {b.name} ({b.code})
                            </option>
                          ))}
                      </select>
                    )}
                    {!editingStaff && (
                      <div className="relative">
                        <LockKeyhole className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="password"
                          required
                          minLength={8}
                          value={stAccessCode}
                          onChange={(e) => setStAccessCode(e.target.value)}
                          placeholder="Initial Access Code (min 8) *"
                          className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 bg-white font-mono"
                        />
                      </div>
                    )}
                  </div>

                  {branchTerminals.length > 0 && (
                    <div className="pt-1">
                      <div className="font-semibold text-slate-700 mb-1">
                        Assigned POS Terminals (optional):
                      </div>
                      <div className="flex flex-wrap gap-3">
                        {branchTerminals.map((trm) => (
                          <label key={trm.id} className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={stTerminalIds.includes(trm.id)}
                              onChange={(e) =>
                                setStTerminalIds((prev) =>
                                  e.target.checked
                                    ? [...prev, trm.id]
                                    : prev.filter((id) => id !== trm.id)
                                )
                              }
                            />
                            <span>
                              {trm.name} ({trm.code})
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowStaffForm(false)}
                      className="min-h-[38px] px-4 rounded-xl border border-slate-200 bg-white font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="min-h-[38px] px-4 rounded-xl bg-royal-900 text-white font-semibold cursor-pointer disabled:opacity-60"
                    >
                      {submitting ? 'Saving...' : editingStaff ? 'Save Changes' : 'Create Staff'}
                    </button>
                  </div>
                </form>
              )}

              {resetTarget && (
                <form
                  onSubmit={handleResetStaffCode}
                  className="border border-amber-200 bg-amber-50 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="font-bold text-amber-950">
                      Reset Access Code for {resetTarget.name}
                    </div>
                    <div className="text-amber-800">
                      Immediately signs out all active sessions for this employee.
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={resetCodeValue}
                      onChange={(e) => setResetCodeValue(e.target.value)}
                      placeholder="New code (min 8)"
                      className="h-10 px-3 rounded-xl border border-amber-300 bg-white font-mono"
                    />
                    <button
                      type="submit"
                      disabled={submitting}
                      className="min-h-[40px] px-4 rounded-xl bg-royal-900 text-white font-semibold cursor-pointer disabled:opacity-60"
                    >
                      {submitting ? 'Resetting...' : 'Reset'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setResetTarget(null)}
                      className="min-h-[40px] px-3 rounded-xl border border-amber-300 bg-white font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              <div className="border border-slate-200 rounded-2xl divide-y divide-slate-100">
                {staffList.map((emp) => (
                  <div
                    key={emp.id}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      {emp.avatarUrl ? (
                        <img
                          src={emp.avatarUrl}
                          alt={emp.name}
                          referrerPolicy="no-referrer"
                          className="w-9 h-9 rounded-xl object-cover border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-xl bg-slate-100 text-royal-950 font-bold flex items-center justify-center shrink-0">
                          {emp.name.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="font-bold text-royal-950 flex flex-wrap items-center gap-1.5">
                          <span>{emp.name}</span>
                          <span className="font-mono text-[11px] font-semibold text-royal-800">
                            · {emp.role}
                          </span>
                          <span className="text-slate-500 font-normal">
                            · {emp.moduleAccess || 'MONEY_SERVICES'}
                          </span>
                          {emp.active === false && (
                            <span className="text-red-700 font-bold">· DEACTIVATED</span>
                          )}
                          {emp.isDemoAccount && (
                            <span className="text-amber-700 font-semibold">· Demo Account</span>
                          )}
                        </div>
                        <div className="text-slate-500 mt-0.5 truncate">
                          {emp.email}
                          {emp.username ? ` · @${emp.username}` : ''}
                          {emp.phone ? ` · ${emp.phone}` : ''} · {emp.branchName}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditStaff(emp)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold text-slate-700 cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setResetTarget(emp);
                          setResetCodeValue('');
                        }}
                        className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold text-royal-900 cursor-pointer"
                      >
                        Reset Code
                      </button>
                      {emp.id !== user.id && (
                        <>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void handleToggleStaffActive(emp)}
                            className={`min-h-[34px] px-2.5 rounded-lg border font-semibold cursor-pointer disabled:opacity-60 ${
                              emp.active === false
                                ? 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                                : 'border-amber-200 text-amber-800 hover:bg-amber-50'
                            }`}
                          >
                            {emp.active === false ? 'Reactivate' : 'Deactivate'}
                          </button>
                          {confirmDeleteStaffId === emp.id ? (
                            <>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void handleDeleteStaff(emp)}
                                className="min-h-[34px] px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer disabled:opacity-60"
                              >
                                {submitting ? 'Deleting...' : 'Confirm Delete'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteStaffId(null)}
                                className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 text-slate-600 font-semibold cursor-pointer"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteStaffId(emp.id)}
                              className="min-h-[34px] px-2.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Delete</span>
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 3: FLEET SESSIONS (OWNER ONLY) */}
          {tab === 'FLEET' && isOwner && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display font-bold text-sm text-royal-950">
                    All Connected Staff Devices ({fleetSessions.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Remotely disconnect any lost, stolen, or unattended terminal or phone.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadFleetSessions()}
                  className="min-h-[36px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>
              <div className="border border-slate-200 rounded-2xl divide-y divide-slate-100 text-xs">
                {fleetSessions.map((s) => (
                  <div
                    key={s.sid}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-bold text-royal-950">
                        {s.userName} · {s.userRole} ·{' '}
                        <span className="font-normal text-slate-600">{s.deviceLabel}</span>
                      </div>
                      <div className="text-slate-500 font-mono text-[11px] tabular-nums mt-0.5">
                        {s.deviceId} · IP {s.ipAddress || 'n/a'} · {formatDateTime(s.lastSeenAt)}
                        {s.isCurrent ? ' · (Current Session)' : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRevokeSession(s.sid, s.isCurrent, 'FLEET')}
                      className="min-h-[34px] px-3 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 font-semibold inline-flex items-center gap-1 cursor-pointer self-start sm:self-auto"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Revoke</span>
                    </button>
                  </div>
                ))}
                {fleetSessions.length === 0 && (
                  <div className="p-4 text-slate-500">No fleet sessions active.</div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: BACKUPS & DISASTER RECOVERY (OWNER ONLY) */}
          {tab === 'BACKUPS' && isOwner && (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display font-bold text-sm text-royal-950">
                    Database Backups &amp; Isolated Restore Verification
                  </h3>
                  <p className="text-slate-500">
                    Encryption:{' '}
                    <strong>
                      {backupSummary?.encryptionConfigured ? 'AES-256-GCM Active' : 'Unencrypted Dev Key'}
                    </strong>{' '}
                    · Off-site Target: <strong>{backupSummary?.offsiteBackupDir || 'Local Only'}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleCreateBackup()}
                  className="min-h-[40px] px-4 rounded-xl bg-royal-900 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Plus className="w-4 h-4 text-amber-400" />
                  <span>{submitting ? 'Creating Backup...' : 'Create Backup Snapshot'}</span>
                </button>
              </div>

              {restoreTestResult && (
                <div
                  className={`p-4 rounded-2xl border space-y-2 ${
                    restoreTestResult.valid
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                      : 'bg-red-50 border-red-200 text-red-950'
                  }`}
                >
                  <div className="font-bold flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      Isolated Restore Drill ({restoreTestResult.testedFileName}) · Integrity:{' '}
                      {restoreTestResult.integrityCheck} · FK Violations:{' '}
                      {restoreTestResult.foreignKeyViolations}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] tabular-nums">
                    SHA-256: {restoreTestResult.checksumSha256.slice(0, 24)}... · Tables verified:{' '}
                    {Object.entries(restoreTestResult.tableCounts)
                      .map(([k, v]) => `${k}=${v}`)
                      .join(' · ')}
                  </div>
                </div>
              )}

              <div className="border border-slate-200 rounded-2xl divide-y divide-slate-100">
                {(backupSummary?.recentBackups || []).map((bak) => (
                  <div
                    key={bak.id}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-mono font-bold text-royal-950">{bak.fileName}</div>
                      <div className="text-slate-500 tabular-nums mt-0.5">
                        {formatDateTime(bak.createdAt)} · {bak.backupType} ·{' '}
                        {bak.encrypted ? 'Encrypted' : 'Plaintext'} ·{' '}
                        {Math.round(bak.sizeBytes / 1024)} KB · Status: {bak.status}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleTestRestore(bak.id)}
                      className="min-h-[36px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold text-royal-900 inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto disabled:opacity-60"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Test Isolated Restore</span>
                    </button>
                  </div>
                ))}
                {(backupSummary?.recentBackups || []).length === 0 && (
                  <div className="p-4 text-slate-500">
                    No backup snapshots created yet. Click &ldquo;Create Backup Snapshot&rdquo; to
                    generate and verify one.
                  </div>
                )}
              </div>

              {onFreshStart && (
                <div className="border border-red-200 bg-red-50/60 rounded-2xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="font-display font-bold text-sm text-red-950">
                        Futa Miamala Yote &amp; Anza Upya (000) / Fresh Start
                      </h4>
                      <p className="text-[11px] text-red-800 mt-0.5">
                        Futa miamala yote ya majaribio, rudisha Cash in Hand na Float za mitandao yote kuwa 0, na usawazishe Cloud kiotomatiki ili uanze upya.
                      </p>
                    </div>
                    {freshStartConfirm === 'NONE' ? (
                      <button
                        type="button"
                        onClick={() => setFreshStartConfirm('SELECT')}
                        className="min-h-[38px] px-3.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer"
                      >
                        Anza Upya (000)
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setFreshStartConfirm('NONE')}
                        className="min-h-[36px] px-3 rounded-xl border border-slate-200 bg-white text-slate-700 font-semibold cursor-pointer"
                      >
                        Ghairi
                      </button>
                    )}
                  </div>
                  {freshStartConfirm === 'SELECT' && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={async () => {
                          if (submitting) return;
                          setSubmitting(true);
                          setFeedback(null);
                          try {
                            const res = await onFreshStart('MONEY_RESET');
                            setFreshStartConfirm('NONE');
                            setFeedback(
                              res.ok
                                ? {
                                    type: 'ok',
                                    text: 'Miamala yote imefutwa na Cash/Float zote ni 000. Nenda Matawi (Branches) uweke Float na Cash mpya.',
                                  }
                                : { type: 'err', text: res.error || 'Imeshindwa kufanya reset.' }
                            );
                          } finally {
                            setSubmitting(false);
                          }
                        }}
                        className="min-h-[38px] px-3.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-royal-950 font-bold cursor-pointer disabled:opacity-60"
                      >
                        Futa Miamala ya Wakala &amp; Zero Cash/Float
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={async () => {
                          if (submitting) return;
                          setSubmitting(true);
                          setFeedback(null);
                          try {
                            const res = await onFreshStart('FULL_RESET');
                            setFreshStartConfirm('NONE');
                            setFeedback(
                              res.ok
                                ? {
                                    type: 'ok',
                                    text: 'Taarifa zote (Miamala + Mauzo POS + Demo) zimefutwa kabisa hadi 000!',
                                  }
                                : { type: 'err', text: res.error || 'Imeshindwa kufanya full reset.' }
                            );
                            await loadStaff();
                          } finally {
                            setSubmitting(false);
                          }
                        }}
                        className="min-h-[38px] px-3.5 rounded-xl bg-red-700 hover:bg-red-800 text-white font-bold cursor-pointer disabled:opacity-60"
                      >
                        Futa Kila Kitu 000 (Miamala + POS + Demo)
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
