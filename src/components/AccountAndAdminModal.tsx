import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { SuccessNoticeBanner } from './SuccessNoticeBanner';
import {
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Cloud,
  Database,
  Download,
  ExternalLink,
  FileBadge2,
  Fingerprint,
  KeyRound,
  Laptop,
  LockKeyhole,
  MapPin,
  Navigation,
  Package,
  Phone,
  Plus,
  Radio,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Stamp,
  Trash2,
  Upload,
  User,
  UserCheck,
  UserPlus,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import type { Business, BusinessBranch, PosTerminal } from '../businessTypes.ts';
import type {
  LaunchActionTarget,
  LaunchReadinessReport,
} from '../launchReadinessTypes.ts';
import type { Branch, OfficialIdType, UserAccount, UserRole } from '../types.ts';
import type {
  AdminPresenceSnapshot,
  DeviceLocationInfo,
  PresenceSessionInfo,
  PresenceStaffSummary,
} from '../presenceTypes.ts';
import type {
  GpsCoordsSnapshot,
  GpsPermissionStatus,
  PushAlarmStatus,
} from '../hooks/useDevicePresence.ts';
import { formatDateTime } from '../utils/formatters.ts';
import { useLanguage } from '../i18n.tsx';
import { AvalonAnthemControl } from './AvalonAnthemControl.tsx';
import { AvalonOfficialSeal, AvalonSealModal } from './AvalonOfficialSeal.tsx';
import { AuthorizedBranchDevicesPanel } from './AuthorizedBranchDevicesPanel.tsx';
import {
  isPlatformBiometricAvailable,
  isWebAuthnSupported,
  registerFingerprintPasskey,
  type RegisteredBiometricCredential,
} from '../utils/webauthnClient.ts';
import {
  buildDossierFromStaff,
  downloadStaffKycDossierPdf,
} from '../utils/staffDossierMedia.ts';

async function fileToCompressedAvatarDataUrl(
  file: File,
  maxDim = 256,
  maxBytes = 180_000
): Promise<string> {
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

    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round((img.width || maxDim) * scale));
    const height = Math.max(1, Math.round((img.height || maxDim) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Browser haiwezi kuchakata picha.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    if (file.type === 'image/png' && maxDim <= 320) {
      const pngUrl = canvas.toDataURL('image/png');
      if (pngUrl.length <= maxBytes) return pngUrl;
    }

    for (const q of [0.84, 0.72, 0.6, 0.48, 0.36]) {
      const jpegUrl = canvas.toDataURL('image/jpeg', q);
      if (jpegUrl.length <= maxBytes) return jpegUrl;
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

interface DbHealthResponse {
  journalMode: string;
  integrityCheck: string;
  foreignKeyViolations: number;
  server?: {
    uptimeSeconds: number;
    memory: {
      rssMb: number;
      heapUsedMb: number;
      heapTotalMb: number;
      systemFreeMb: number;
      systemTotalMb: number;
      swapRiskHigh: boolean;
    };
    storage: {
      dbSizeKb: number;
      walSizeKb: number;
      backupsSizeKb: number;
      backupCount: number;
    };
  };
}

interface CloudSyncStatus {
  status: 'DISCONNECTED' | 'SYNCING' | 'SYNCED' | 'ERROR';
  email: string | null;
  lastSyncedAt: string | null;
  error?: string;
}

interface AccountAndAdminModalProps {
  isOpen: boolean;
  initialTab?: 'DEVICES' | 'STAFF' | 'FLEET' | 'BACKUPS' | 'LAUNCH';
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
  isRealtimeConnected?: boolean;
  gpsStatus?: GpsPermissionStatus;
  lastCoords?: GpsCoordsSnapshot | null;
  lastLocationError?: string | null;
  lastPresenceEventAt?: number;
  onRequestGps?: () => Promise<{ ok: boolean; error?: string }>;
  onTestAlarmSound?: () => void;
  pushStatus?: PushAlarmStatus;
  onEnableBackgroundAlarms?: () => Promise<{ ok: boolean; status: PushAlarmStatus }>;
  onOpenGpsCenter?: () => void;
  onOpenBranchAssets?: () => void;
  onLaunchAction?: (target: LaunchActionTarget) => void;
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
  isRealtimeConnected = false,
  gpsStatus = 'UNKNOWN',
  lastCoords = null,
  lastLocationError = null,
  lastPresenceEventAt = 0,
  onRequestGps,
  onTestAlarmSound,
  pushStatus = 'UNSUPPORTED',
  onEnableBackgroundAlarms,
  onOpenGpsCenter,
  onOpenBranchAssets,
  onLaunchAction,
}) => {
  const { t, lang } = useLanguage();
  const isOwner = user.role === 'OWNER';
  const [tab, setTab] = useState<'DEVICES' | 'STAFF' | 'FLEET' | 'BACKUPS' | 'LAUNCH'>(initialTab);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Self Profile (Photo + KYC IDs + Phone for WhatsApp/SMS Digests)
  const [profileName, setProfileName] = useState(user.name);
  const [profilePhone, setProfilePhone] = useState(user.phone || '');
  const [profileAvatarUrl, setProfileAvatarUrl] = useState(user.avatarUrl || '');
  const [profileDob, setProfileDob] = useState(user.dob || '');
  const [profileIdType, setProfileIdType] = useState<OfficialIdType>(user.idType || 'NIDA');
  const [profileIdNumber, setProfileIdNumber] = useState(user.idNumber || '');
  const [profileIdPhotoUrl, setProfileIdPhotoUrl] = useState(user.idPhotoUrl || '');
  const [profileCertificatePhotoUrl, setProfileCertificatePhotoUrl] = useState(user.certificatePhotoUrl || '');
  const [profileRegion, setProfileRegion] = useState(user.region || '');
  const [profileAddress, setProfileAddress] = useState(user.address || '');
  const [profileGuarantorName, setProfileGuarantorName] = useState(user.guarantorName || '');
  const [profileGuarantorPhone, setProfileGuarantorPhone] = useState(user.guarantorPhone || '');
  const [profileGuarantorRelation, setProfileGuarantorRelation] = useState(user.guarantorRelation || '');
  const [profileGuarantorAddress, setProfileGuarantorAddress] = useState(user.guarantorAddress || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [exportingDossierId, setExportingDossierId] = useState<string | null>(null);
  const [zoomedKycImage, setZoomedKycImage] = useState<{ title: string; url: string } | null>(null);

  // My devices & security
  const [mySessions, setMySessions] = useState<AuthSessionRecord[]>([]);
  const [fleetSessions, setFleetSessions] = useState<AuthSessionRecord[]>([]);
  const [currentCode, setCurrentCode] = useState('');
  const [newCode, setNewCode] = useState('');
  const [mfaEnabled, setMfaEnabled] = useState(false);
  const [mfaSetupSecret, setMfaSetupSecret] = useState<string | null>(null);
  const [mfaVerifyCode, setMfaVerifyCode] = useState('');
  const [mfaRecoveryCodes, setMfaRecoveryCodes] = useState<string[] | null>(null);

  // Live Presence, Location & Remote Alarms (Owner fleet view)
  const [presenceSnap, setPresenceSnap] = useState<AdminPresenceSnapshot | null>(null);
  const [requestingGps, setRequestingGps] = useState(false);
  const [enablingPush, setEnablingPush] = useState(false);
  const [showMacroGuide, setShowMacroGuide] = useState(false);
  const [alarmTarget, setAlarmTarget] = useState<{
    userId: string;
    userName: string;
    sid?: string | null;
    deviceLabel?: string | null;
  } | null>(null);
  const [alarmMessage, setAlarmMessage] = useState('');
  const [alarmSendSms, setAlarmSendSms] = useState(true);
  const [sendingAlarm, setSendingAlarm] = useState(false);
  const [cancellingAlarmId, setCancellingAlarmId] = useState<string | null>(null);

  // WebAuthn Fingerprint / Biometrics
  const [biometricCreds, setBiometricCreds] = useState<RegisteredBiometricCredential[]>([]);
  const [sealModalOpen, setSealModalOpen] = useState(false);
  const [biometricSupported, setBiometricSupported] = useState<boolean>(() => isWebAuthnSupported());
  const [biometricDeviceLabel, setBiometricDeviceLabel] = useState('');
  const [registeringBiometric, setRegisteringBiometric] = useState(false);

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
  const [stModule, setStModule] = useState<
    'MONEY_SERVICES' | 'BUSINESS' | 'BOTH' | 'HOTSPOT_WIFI'
  >('MONEY_SERVICES');
  const [stBusinessId, setStBusinessId] = useState('');
  const [stMoneyBranchId, setStMoneyBranchId] = useState('');
  const [stBizBranchId, setStBizBranchId] = useState('');
  const [stTerminalIds, setStTerminalIds] = useState<string[]>([]);
  const [stAccessCode, setStAccessCode] = useState('');
  const [stDob, setStDob] = useState('');
  const [stIdType, setStIdType] = useState<OfficialIdType>('NIDA');
  const [stIdNumber, setStIdNumber] = useState('');
  const [stIdPhotoUrl, setStIdPhotoUrl] = useState('');
  const [stCertificatePhotoUrl, setStCertificatePhotoUrl] = useState('');
  const [stRegion, setStRegion] = useState('');
  const [stAddress, setStAddress] = useState('');
  const [stGuarantorName, setStGuarantorName] = useState('');
  const [stGuarantorPhone, setStGuarantorPhone] = useState('');
  const [stGuarantorRelation, setStGuarantorRelation] = useState('');
  const [stGuarantorAddress, setStGuarantorAddress] = useState('');
  const [stGuarantorIdNumber, setStGuarantorIdNumber] = useState('');
  const [resetTarget, setResetTarget] = useState<StaffRecord | null>(null);
  const [resetCodeValue, setResetCodeValue] = useState('');
  const [confirmDeleteStaffId, setConfirmDeleteStaffId] = useState<string | null>(null);
  const [confirmPurgeDemo, setConfirmPurgeDemo] = useState(false);

  // Backups, Server Health & Restore Test
  const [backupSummary, setBackupSummary] = useState<BackupSummaryResponse | null>(null);
  const [serverHealth, setServerHealth] = useState<DbHealthResponse | null>(null);
  const [cleaningServer, setCleaningServer] = useState(false);
  const [restoreTestResult, setRestoreTestResult] = useState<RestoreTestResult | null>(null);
  const [freshStartConfirm, setFreshStartConfirm] = useState<'NONE' | 'SELECT'>('NONE');
  const [launchReport, setLaunchReport] = useState<LaunchReadinessReport | null>(null);
  const [loadingLaunch, setLoadingLaunch] = useState(false);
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
      setProfileDob(user.dob || '');
      setProfileIdType(user.idType || 'NIDA');
      setProfileIdNumber(user.idNumber || '');
      setProfileIdPhotoUrl(user.idPhotoUrl || '');
      setProfileCertificatePhotoUrl(user.certificatePhotoUrl || '');
      setProfileRegion(user.region || '');
      setProfileAddress(user.address || '');
      setProfileGuarantorName(user.guarantorName || '');
      setProfileGuarantorPhone(user.guarantorPhone || '');
      setProfileGuarantorRelation(user.guarantorRelation || '');
      setProfileGuarantorAddress(user.guarantorAddress || '');
      if (initialStaffAccounts && initialStaffAccounts.length > 0 && staffList.length === 0) {
        setStaffList(initialStaffAccounts);
      }
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, initialTab, user, initialStaffAccounts, staffList.length]);

  const loadMySessions = useCallback(async () => {
    setLoading(true);
    try {
      const [sessRes, mfaRes, bioRes, platformAvail] = await Promise.all([
        authFetch('/api/auth/sessions'),
        authFetch('/api/auth/mfa/status'),
        authFetch('/api/auth/webauthn/credentials').catch(() => null),
        isPlatformBiometricAvailable(),
      ]);
      setBiometricSupported(isWebAuthnSupported() && platformAvail);
      if (sessRes.ok) {
        const data = (await sessRes.json()) as { sessions?: AuthSessionRecord[] };
        setMySessions(data.sessions || []);
      }
      if (mfaRes.ok) {
        const mfaData = (await mfaRes.json()) as { mfaEnabled?: boolean };
        setMfaEnabled(Boolean(mfaData.mfaEnabled));
      }
      if (bioRes && bioRes.ok) {
        const bioData = (await bioRes.json()) as {
          credentials?: RegisteredBiometricCredential[];
        };
        setBiometricCreds(bioData.credentials || []);
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  const loadPresence = useCallback(async () => {
    if (!isOwner) return;
    try {
      const res = await authFetch('/api/admin/presence');
      if (res.ok) {
        const data = (await res.json()) as AdminPresenceSnapshot;
        setPresenceSnap(data);
      }
    } catch {
      // Transient fetch issue
    }
  }, [authFetch, isOwner]);

  const loadFleetSessions = useCallback(async () => {
    if (!isOwner) return;
    setLoading(true);
    try {
      const [res] = await Promise.all([
        authFetch('/api/auth/sessions?all=true'),
        loadPresence(),
      ]);
      if (res.ok) {
        const data = (await res.json()) as { sessions?: AuthSessionRecord[] };
        setFleetSessions(data.sessions || []);
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch, isOwner, loadPresence]);

  const loadStaff = useCallback(async (quiet = false) => {
    if (!isOwner) return;
    if (!quiet) setLoading(true);
    try {
      const [res] = await Promise.all([
        authFetch('/api/admin/staff'),
        loadPresence(),
      ]);
      if (res.ok) {
        const data = (await res.json()) as { staff?: StaffRecord[] };
        const nextStaff = data.staff || [];
        setStaffList(nextStaff);
        onStaffAccountsChange?.(nextStaff);
      }
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [authFetch, isOwner, onStaffAccountsChange, loadPresence]);

  const loadBackups = useCallback(async () => {
    if (!isOwner) return;
    setLoading(true);
    try {
      const [bakRes, healthRes] = await Promise.all([
        authFetch('/api/admin/backups'),
        authFetch('/api/admin/db-health').catch(() => null),
      ]);
      if (bakRes.ok) {
        const data = (await bakRes.json()) as BackupSummaryResponse;
        setBackupSummary(data);
      }
      if (healthRes && healthRes.ok) {
        const healthData = (await healthRes.json()) as DbHealthResponse;
        setServerHealth(healthData);
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch, isOwner]);

  const loadLaunchReadiness = useCallback(async () => {
    if (!isOwner) return;
    setLoadingLaunch(true);
    try {
      const res = await authFetch('/api/admin/launch-readiness');
      if (res.ok) {
        const data = (await res.json()) as LaunchReadinessReport;
        if (data && Array.isArray(data.checks)) {
          setLaunchReport(data);
        }
      }
    } finally {
      setLoadingLaunch(false);
    }
  }, [authFetch, isOwner]);

  useEffect(() => {
    if (!isOpen) return;
    if (tab === 'DEVICES') void loadMySessions();
    if (tab === 'FLEET') void loadFleetSessions();
    if (tab === 'STAFF') void loadStaff(staffList.length > 0);
    if (tab === 'BACKUPS') void loadBackups();
    if (tab === 'LAUNCH') void loadLaunchReadiness();
  }, [isOpen, tab, loadMySessions, loadFleetSessions, loadStaff, loadBackups, loadLaunchReadiness, staffList.length]);

  // Instant real-time refresh whenever a staff device connects, moves, or ACKs an alarm
  useEffect(() => {
    if (!isOpen || !isOwner || (tab !== 'STAFF' && tab !== 'FLEET')) return;
    if (lastPresenceEventAt > 0) {
      void loadPresence();
    }
  }, [isOpen, isOwner, tab, lastPresenceEventAt, loadPresence]);

  // Gentle safety poll every 20s while Owner inspects STAFF or FLEET
  useEffect(() => {
    if (!isOpen || !isOwner || (tab !== 'STAFF' && tab !== 'FLEET')) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadPresence();
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [isOpen, isOwner, tab, loadPresence]);

  if (!isOpen) return null;

  const presenceByUserId = new Map<string, PresenceStaffSummary>();
  const presenceBySid = new Map<string, PresenceSessionInfo>();
  if (presenceSnap) {
    for (const s of presenceSnap.staff) presenceByUserId.set(s.userId, s);
    for (const sess of presenceSnap.fleetSessions) presenceBySid.set(sess.sid, sess);
  }

  const openAlarmComposer = (target: {
    userId: string;
    userName: string;
    sid?: string | null;
    deviceLabel?: string | null;
  }) => {
    setAlarmTarget(target);
    setAlarmMessage(
      t('Owner anakuhitaji mara moja. Tafadhali wasiliana nasi.', 'Owner needs you urgently. Please respond right away.')
    );
  };

  const handleSendAlarm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!alarmTarget) return;
    setSendingAlarm(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/admin/alarms', {
        method: 'POST',
        body: JSON.stringify({
          targetUserId: alarmTarget.userId,
          targetSid: alarmTarget.sid || null,
          alsoSendSms: alarmSendSms,
          message:
            alarmMessage.trim() ||
            t('Owner anakuhitaji mara moja.', 'Owner needs you urgently.'),
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        deliveredOnlineCount?: number;
        pushSentCount?: number;
        smsQueued?: boolean;
        targetPhoneLast4?: string | null;
      };
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: data.error || t('Imeshindwa kutuma alarm.', 'Failed to send alarm.'),
        });
        return;
      }
      const delivered = Number(data.deliveredOnlineCount || 0);
      const pushCount = Number(data.pushSentCount || 0);
      const channels: string[] = [];
      if (delivered > 0) {
        channels.push(t(`App wazi: vifaa ${delivered}`, `Live app: ${delivered} device(s)`));
      }
      if (pushCount > 0) {
        channels.push(t(`Background Push: ${pushCount}`, `Background Push: ${pushCount}`));
      }
      if (data.smsQueued) {
        channels.push(
          t(
            `SMS ya dharura imewekwa foleni (***${data.targetPhoneLast4 || '****'})`,
            `Urgent SMS queued (***${data.targetPhoneLast4 || '****'})`
          )
        );
      }
      setFeedback({
        type: 'ok',
        text:
          channels.length > 0
            ? `${t(`Alarm imetumwa kwa ${alarmTarget.userName}`, `Alarm dispatched to ${alarmTarget.userName}`)} (${channels.join(' · ')})`
            : t(
                `Alarm imehifadhiwa kwa ${alarmTarget.userName}. Itapiga mara tu kifaa chake kitakapofunguka online.`,
                `Alarm queued for ${alarmTarget.userName}. It will ring as soon as their device comes online.`
              ),
      });
      setAlarmTarget(null);
      await loadPresence();
    } catch {
      setFeedback({
        type: 'err',
        text: t('Hitilafu ya mtandao wakati wa kutuma alarm.', 'Network error while sending alarm.'),
      });
    } finally {
      setSendingAlarm(false);
    }
  };

  const handleCancelAlarm = async (alarmId: string) => {
    setCancellingAlarmId(alarmId);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/alarms/${encodeURIComponent(alarmId)}/cancel`, {
        method: 'POST',
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setFeedback({
          type: 'err',
          text: data.error || t('Imeshindwa kuzima alarm.', 'Failed to cancel alarm.'),
        });
        return;
      }
      setFeedback({
        type: 'ok',
        text: t('Alarm imezimwa.', 'Alarm cancelled.'),
      });
      await loadPresence();
    } finally {
      setCancellingAlarmId(null);
    }
  };

  const handleEnableGpsClick = async () => {
    if (!onRequestGps) return;
    setRequestingGps(true);
    setFeedback(null);
    try {
      const res = await onRequestGps();
      if (res.ok) {
        setFeedback({
          type: 'ok',
          text: t(
            'Mahali pa GPS vimepatikana na kusasishwa moja kwa moja.',
            'GPS location captured and synced live.'
          ),
        });
      }
    } finally {
      setRequestingGps(false);
    }
  };

  const handleEnableBackgroundAlarmsClick = async () => {
    if (!onEnableBackgroundAlarms) return;
    setEnablingPush(true);
    setFeedback(null);
    try {
      const res = await onEnableBackgroundAlarms();
      if (res.ok) {
        setFeedback({
          type: 'ok',
          text: t(
            'Alarm za background (app ikiwa imefungwa) zimewashwa kikamilifu kwenye kifaa hiki.',
            'Background alarms (when app is closed) are now active on this device.'
          ),
        });
      } else {
        setFeedback({
          type: 'err',
          text:
            res.status === 'DENIED'
              ? t(
                  'Arifa zimezuiwa kwenye kivinjari. Fungua Site Settings → Notifications → chagua Allow, au weka MacroDroid rule.',
                  'Notifications are blocked in browser. Open Site Settings → Notifications → Allow, or configure MacroDroid rule.'
                )
              : t(
                  'Background Web Push inapatikana kwenye PWA iliyochapishwa (production). Tumia SMS ya dharura au MacroDroid rule kwa simu za kazi.',
                  'Background Web Push requires the published PWA build. Urgent SMS + MacroDroid rule works right away.'
                ),
        });
      }
    } finally {
      setEnablingPush(false);
    }
  };

  const renderLocationBadge = (loc: DeviceLocationInfo | undefined) => {
    if (!loc || loc.source === 'NONE') {
      return (
        <span className="inline-flex items-center gap-1 text-slate-400">
          <MapPin className="w-3 h-3 shrink-0" />
          <span>{t('Mahali bado haijasajiliwa', 'Location not reported yet')}</span>
        </span>
      );
    }
    const mapsUrl =
      loc.lat !== null && loc.lng !== null
        ? `https://www.google.com/maps?q=${encodeURIComponent(`${loc.lat},${loc.lng}`)}`
        : null;
    if (loc.source === 'GPS' && loc.lat !== null && loc.lng !== null) {
      return (
        <span className="inline-flex flex-wrap items-center gap-1.5 text-royal-900">
          <MapPin className="w-3 h-3 text-emerald-600 shrink-0" />
          <span className="font-semibold">
            {loc.label || `${loc.lat.toFixed(4)}, ${loc.lng.toFixed(4)}`}
          </span>
          {loc.accuracyM !== null && (
            <span className="text-[11px] text-slate-500">
              (±{loc.accuracyM}m)
            </span>
          )}
          {mapsUrl && (
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-[11px] font-bold text-blue-700 hover:underline"
            >
              <span>{t('Fungua Ramani', 'Open Map')}</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </span>
      );
    }
    if (loc.source === 'IP') {
      return (
        <span className="inline-flex flex-wrap items-center gap-1.5 text-blue-900">
          <MapPin className="w-3 h-3 text-blue-600 shrink-0" />
          <span className="font-semibold">
            {loc.label || t('Eneo la mtandao', 'Network area')}
          </span>
          <span className="text-[11px] text-slate-500">
            ({t('makadirio ya IP · washa GPS kwa usahihi zaidi', 'IP estimate · enable GPS for exact spot')})
          </span>
          {mapsUrl && (
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-[11px] font-bold text-blue-700 hover:underline"
            >
              <span>{t('Ramani', 'Map')}</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-slate-500">
        <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
        <span>
          {loc.label || t('Tawi', 'Branch')}{' '}
          <span className="text-[11px] text-amber-700">
            ({t('GPS haijawashwa', 'GPS not enabled')})
          </span>
        </span>
      </span>
    );
  };

  const handleSelfAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingPhoto(true);
    setFeedback(null);
    try {
      const dataUrl = await fileToCompressedAvatarDataUrl(file);
      setProfileAvatarUrl(dataUrl);
      setFeedback({
        type: 'ok',
        text: t(
          'Picha imepakiwa. Bonyeza "Hifadhi Wasifu" kuhifadhi.',
          'Photo uploaded. Click "Save Profile" to apply.'
        ),
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : t('Imeshindwa kupakia picha.', 'Failed to upload photo.'),
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSelfKycDocUpload = async (
    target: 'ID' | 'CERT',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingPhoto(true);
    setFeedback(null);
    try {
      const dataUrl = await fileToCompressedAvatarDataUrl(file, 880, 320_000);
      if (target === 'ID') setProfileIdPhotoUrl(dataUrl);
      else setProfileCertificatePhotoUrl(dataUrl);
      setFeedback({
        type: 'ok',
        text: t(
          'Nyaraka imepakiwa. Bonyeza "Hifadhi Wasifu" kuhifadhi.',
          'Document uploaded. Click "Save Profile" to save.'
        ),
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : t('Imeshindwa kupakia nyaraka.', 'Failed to upload document.'),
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
      const dataUrl = await fileToCompressedAvatarDataUrl(file, 360, 220_000);
      setStAvatarUrl(dataUrl);
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : t('Imeshindwa kupakia picha ya mfanyakazi.', 'Failed to upload staff photo.'),
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleStaffKycDocUpload = async (
    target: 'ID' | 'CERT',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingPhoto(true);
    setFeedback(null);
    try {
      const dataUrl = await fileToCompressedAvatarDataUrl(file, 880, 320_000);
      if (target === 'ID') setStIdPhotoUrl(dataUrl);
      else setStCertificatePhotoUrl(dataUrl);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : t('Imeshindwa kupakia picha ya nyaraka.', 'Failed to upload document photo.'),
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
          dob: profileDob.trim(),
          idType: profileIdType,
          idNumber: profileIdNumber.trim(),
          idPhotoUrl: profileIdPhotoUrl.trim(),
          certificatePhotoUrl: profileCertificatePhotoUrl.trim(),
          region: profileRegion.trim(),
          address: profileAddress.trim(),
          guarantorName: profileGuarantorName.trim(),
          guarantorPhone: profileGuarantorPhone.trim(),
          guarantorRelation: profileGuarantorRelation.trim(),
          guarantorAddress: profileGuarantorAddress.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        staff?: UserAccount;
        error?: string;
      };
      if (!res.ok || !data.staff) {
        setFeedback({
          type: 'err',
          text: data.error || t('Imeshindwa kuhifadhi wasifu wako.', 'Failed to save your profile.'),
        });
        return;
      }
      onUserUpdated?.(data.staff);
      setFeedback({
        type: 'ok',
        text: t(
          'Wasifu wako, picha, kitambulisho, vyeti na taarifa za mdhamini zimehifadhiwa.',
          'Your profile, photos, ID, certificates, and guarantor details have been saved.'
        ),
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
      setFeedback({
        type: 'err',
        text: data.error || t('Imeshindwa kusitisha kikao cha kifaa.', 'Could not revoke session.'),
      });
      return;
    }
    if (isCurrent || data.revokedCurrent) {
      onSelfSessionRevoked();
      return;
    }
    setFeedback({
      type: 'ok',
      text: t('Kikao cha kifaa kimesitishwa mara moja.', 'Device session revoked immediately.'),
    });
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
        setFeedback({
          type: 'err',
          text: data.error || t('Imeshindwa kubadili namba ya siri.', 'Could not rotate access code.'),
        });
        return;
      }
      setCurrentCode('');
      setNewCode('');
      setFeedback({
        type: 'ok',
        text: t(
          'Namba ya siri imesasishwa na kuhifadhiwa kwenye Cloud.',
          'Access code updated and backed up to Cloud.'
        ),
      });
      void onManualCloudSync?.();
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
        setFeedback({
          type: 'err',
          text:
            data.error ||
            t('Imeshindwa kuanzisha mpangilio wa MFA.', 'Could not initialize authenticator setup.'),
        });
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
        setFeedback({
          type: 'err',
          text: data.error || t('Namba ya uthibitisho si sahihi.', 'Invalid authenticator code.'),
        });
        return;
      }
      setMfaEnabled(true);
      setMfaSetupSecret(null);
      setMfaVerifyCode('');
      setMfaRecoveryCodes(data.recoveryCodes || null);
      setFeedback({
        type: 'ok',
        text: t('Ulinzi wa hatua mbili (MFA) umewashwa.', 'Two-factor authentication enabled.'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegisterBiometric = async () => {
    if (registeringBiometric) return;
    setRegisteringBiometric(true);
    setFeedback(null);
    try {
      const saved = await registerFingerprintPasskey(authFetch, biometricDeviceLabel);
      setBiometricCreds((prev) => [saved, ...prev.filter((c) => c.credentialId !== saved.credentialId)]);
      setBiometricDeviceLabel('');
      setFeedback({
        type: 'ok',
        text: t(
          `Fingerprint / Biometrics imesajiliwa kwa mafanikio (${saved.deviceLabel}). Sasa unaweza kuingia AVALON kwa kidole moja kwa moja!`,
          `Fingerprint / Biometrics registered (${saved.deviceLabel}). You can now sign in with one touch!`
        ),
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : t('Imeshindwa kusajili Fingerprint.', 'Could not register Fingerprint.'),
      });
    } finally {
      setRegisteringBiometric(false);
    }
  };

  const handleDeleteBiometric = async (credentialId: string) => {
    if (submitting) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await authFetch(
        `/api/auth/webauthn/credentials/${encodeURIComponent(credentialId)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: t('Imeshindwa kuondoa kifaa cha Fingerprint.', 'Could not remove biometric credential.'),
        });
        return;
      }
      setBiometricCreds((prev) => prev.filter((c) => c.credentialId !== credentialId));
      setFeedback({
        type: 'ok',
        text: t('Fingerprint ya kifaa imeondolewa.', 'Biometric credential removed.'),
      });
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
    setStDob('');
    setStIdType('NIDA');
    setStIdNumber('');
    setStIdPhotoUrl('');
    setStCertificatePhotoUrl('');
    setStRegion('');
    setStAddress('');
    setStGuarantorName('');
    setStGuarantorPhone('');
    setStGuarantorRelation('');
    setStGuarantorAddress('');
    setStGuarantorIdNumber('');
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
    setStDob(emp.dob || '');
    setStIdType(emp.idType || 'NIDA');
    setStIdNumber(emp.idNumber || '');
    setStIdPhotoUrl(emp.idPhotoUrl || '');
    setStCertificatePhotoUrl(emp.certificatePhotoUrl || '');
    setStRegion(emp.region || '');
    setStAddress(emp.address || '');
    setStGuarantorName(emp.guarantorName || '');
    setStGuarantorPhone(emp.guarantorPhone || '');
    setStGuarantorRelation(emp.guarantorRelation || '');
    setStGuarantorAddress(emp.guarantorAddress || '');
    setStGuarantorIdNumber(emp.guarantorIdNumber || '');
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
        stModule === 'MONEY_SERVICES' || stModule === 'HOTSPOT_WIFI'
          ? null
          : stBizBranchId || null;
      const resolvedBusinessId =
        stModule === 'MONEY_SERVICES' || stModule === 'HOTSPOT_WIFI'
          ? null
          : stBusinessId || null;

      const payload = {
        name: stName.trim(),
        email: stEmail.trim(),
        username: stUsername.trim() || undefined,
        phone: stPhone.trim() || undefined,
        avatarUrl: stAvatarUrl.trim(),
        title: stTitle.trim() || undefined,
        dob: stDob.trim(),
        idType: stIdType,
        idNumber: stIdNumber.trim(),
        idPhotoUrl: stIdPhotoUrl.trim(),
        certificatePhotoUrl: stCertificatePhotoUrl.trim(),
        region: stRegion.trim(),
        address: stAddress.trim(),
        guarantorName: stGuarantorName.trim(),
        guarantorPhone: stGuarantorPhone.trim(),
        guarantorRelation: stGuarantorRelation.trim(),
        guarantorAddress: stGuarantorAddress.trim(),
        guarantorIdNumber: stGuarantorIdNumber.trim(),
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
        setFeedback({
          type: 'err',
          text: data.error || t('Imeshindwa kuhifadhi akaunti ya mfanyakazi.', 'Could not save staff account.'),
        });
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
        text: editingStaff
          ? t('Akaunti ya mfanyakazi imesasishwa.', 'Staff account updated.')
          : t('Akaunti ya mfanyakazi imeundwa.', 'Staff account created cleanly.'),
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
        setFeedback({
          type: 'err',
          text: data.error || t('Imeshindwa kubadili hali ya mfanyakazi.', 'Could not update staff status.'),
        });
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
          ? t(`${emp.name} amewashwa tena.`, `Reactivated ${emp.name}.`)
          : t(
              `${emp.name} amesitishwa na vikao vyake vyote vimefungwa.`,
              `Deactivated ${emp.name} and revoked active sessions.`
            ),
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
        setFeedback({
          type: 'err',
          text: data.error || t('Imeshindwa kubadili namba ya siri.', 'Could not reset access code.'),
        });
        return;
      }
      setFeedback({
        type: 'ok',
        text: t(
          `Namba ya siri ya ${resetTarget.name} imebadilishwa na vikao vya zamani vimesitishwa.`,
          `Access code reset for ${resetTarget.name} and previous sessions revoked.`
        ),
      });
      void onManualCloudSync?.();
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
        setFeedback({
          type: 'err',
          text: data.error || t('Imeshindwa kufuta akaunti ya mfanyakazi.', 'Could not delete staff account.'),
        });
        return;
      }
      setStaffList((prev) => {
        const next = prev.filter((s) => s.id !== emp.id);
        onStaffAccountsChange?.(next);
        return next;
      });
      setFeedback({
        type: 'ok',
        text: t(
          `Akaunti ya ${emp.name} (${emp.email}) imefutwa kabisa.`,
          `Permanently deleted ${emp.name} (${emp.email}).`
        ),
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
        setFeedback({
          type: 'err',
          text: errMsg || t('Imeshindwa kufuta data za majaribio.', 'Could not clear demo data.'),
        });
        return;
      }
      setFeedback({
        type: 'ok',
        text: summary
          ? t(
              `Yamefutwa matawi ${summary.removedDemoBranches}, akaunti za wafanyakazi ${summary.removedDemoUsers}, na biashara ${summary.removedDemoBusinesses} za majaribio.`,
              `Removed ${summary.removedDemoBranches} demo branches, ${summary.removedDemoUsers} demo staff accounts, and ${summary.removedDemoBusinesses} demo businesses.`
            )
          : t('Data zote za majaribio zimefutwa.', 'Cleared all demo sample data cleanly.'),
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
        setFeedback({
          type: 'err',
          text: data.error || t('Imeshindwa kutengeneza nakala ya akiba (backup).', 'Backup creation failed.'),
        });
        return;
      }
      setFeedback({
        type: 'ok',
        text: t(
          `Nakala ya akiba iliyothibitishwa imeundwa: ${data.backup.fileName}.`,
          `Created verified backup ${data.backup.fileName}.`
        ),
      });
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
        setFeedback({
          type: 'err',
          text: data.error || t('Jaribio la kurejesha nakala limeshindikana.', 'Isolated restore test failed.'),
        });
        return;
      }
      setRestoreTestResult(data.result);
      setFeedback({
        type: data.result.valid ? 'ok' : 'err',
        text: data.result.valid
          ? t(
              `Jaribio la kurejesha ${data.result.testedFileName} LIMEFAULU. Database halisi haijaguswa.`,
              `Isolated restore test PASSED for ${data.result.testedFileName}. Live database remains untouched.`
            )
          : t(
              `Jaribio la kurejesha ${data.result.testedFileName} LIMESHINDWA. Database halisi haijaguswa.`,
              `Isolated restore test FAILED for ${data.result.testedFileName}. Live database remains untouched.`
            ),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRunServerCleanup = async () => {
    if (!isOwner || cleaningServer) return;
    setCleaningServer(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/admin/db-cleanup', { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        maintenance?: {
          walCheckpointed?: boolean;
          sentMessagesPruned?: number;
          staleInboundSmsPruned?: number;
          expiredAuthSessionsPruned?: number;
        };
        server?: DbHealthResponse['server'];
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setFeedback({
          type: 'err',
          text: data.error || t('Usafishaji wa seva umeshindikana.', 'Server cleanup failed.'),
        });
        return;
      }
      if (data.server) {
        setServerHealth((prev) =>
          prev
            ? { ...prev, server: data.server }
            : {
                journalMode: 'wal',
                integrityCheck: 'ok',
                foreignKeyViolations: 0,
                server: data.server,
              }
        );
      }
      const m = data.maintenance;
      setFeedback({
        type: 'ok',
        text: t(
          `Seva imesafishwa salama: WAL imepunguzwa, jumbe za zamani ${m?.sentMessagesPruned ?? 0} na SMS ${m?.staleInboundSmsPruned ?? 0} zimefutwa.`,
          `Server cleanup complete: WAL truncated, pruned ${m?.sentMessagesPruned ?? 0} old sent messages & ${m?.staleInboundSmsPruned ?? 0} old SMS.`
        ),
      });
    } finally {
      setCleaningServer(false);
    }
  };

  const branchOptions =
    stModule === 'MONEY_SERVICES' || stModule === 'HOTSPOT_WIFI'
      ? moneyBranches.map((b) => ({ id: b.id, label: `Money · ${b.name} (${b.code})` }))
      : stModule === 'BUSINESS'
      ? businessBranches
          .filter((b) => !stBusinessId || b.businessId === stBusinessId)
          .map((b) => ({ id: b.id, label: `POS · ${b.name} (${b.code})` }))
      : [
          ...moneyBranches.map((b) => ({ id: b.id, label: `Money · ${b.name} (${b.code})` })),
          ...businessBranches.map((b) => ({ id: b.id, label: `POS · ${b.name} (${b.code})` })),
        ];

  const branchTerminals = terminals.filter((trm) => {
    if (stModule === 'MONEY_SERVICES' || stModule === 'HOTSPOT_WIFI') return false;
    return stBizBranchId
      ? trm.branchId === stBizBranchId
      : (!stBusinessId || trm.businessId === stBusinessId);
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
                {user.name} · {t('Usalama & Utawala', 'Security & Administration')}
              </h2>
              <p className="text-xs text-blue-200 truncate">
                {user.role.replace('_', ' ')} · {user.email} · {user.branchName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Funga paneli ya utawala', 'Close administration panel')}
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
            <span>{t('Vifaa Vyangu & Usalama', 'My Devices & Security')}</span>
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
                <span>{t('Wafanyakazi Wote', 'Unified Staff')}</span>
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
                <span>{t('Vikao vya Vifaa', 'Fleet Sessions')}</span>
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
                <span>{t('Nakala & Urejeshaji', 'Backups & Recovery')}</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('LAUNCH')}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  tab === 'LAUNCH'
                    ? 'bg-royal-900 text-white'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <ClipboardCheck className="w-4 h-4" />
                <span>{t('Uzinduzi (Jan/Feb)', 'Go-Live Readiness')}</span>
              </button>
            </>
          )}
        </div>

        {/* Body */}
        <div ref={modalBodyRef} className="flex-1 overflow-y-auto p-5 space-y-5">
          {feedback && (
            feedback.type === 'ok' ? (
              <SuccessNoticeBanner
                title={t('IMEFANIKIWA', 'SUCCESSFUL')}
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
                      <span>{t('Wasifu Wangu, Picha (JPG/PNG) & Namba ya WhatsApp/SMS', 'My Profile, Photo (JPG/PNG) & WhatsApp/SMS Number')}</span>
                    </h3>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      {isOwner
                        ? t(
                            'Weka picha yako (JPG/PNG) na namba ya simu/WhatsApp. Taarifa hizi zinaonekana pia kwenye ukurasa wa umma wa AVALON na zinaleta ripoti za WhatsApp/SMS.',
                            'Set your photo (JPG/PNG) and phone/WhatsApp number. These appear on the AVALON public page and receive WhatsApp/SMS digests.'
                          )
                        : t(
                            'Unaweza kubadilisha picha yako na namba yako binafsi pekee (huwezi kubadilisha taarifa za mfanyakazi mwingine).',
                            'You can only update your own photo and personal phone number.'
                          )}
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
                        <span>{uploadingPhoto ? t('Inapakia...', 'Uploading...') : t('Pakia JPG / PNG', 'Upload JPG / PNG')}</span>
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
                          {t('Ondoa picha', 'Remove photo')}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {t('Jina Kamili', 'Full Name')}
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
                        {t('Namba ya Simu (WhatsApp / SMS)', 'Phone Number (WhatsApp / SMS)')}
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

                <div className="border-t border-blue-200/80 pt-3 space-y-2.5">
                  <div className="font-bold text-royal-950 flex items-center gap-1.5">
                    <FileBadge2 className="w-3.5 h-3.5 text-royal-800" />
                    <span>{t('Kitambulisho, Vyeti, Makazi & Mdhamini (KYC)', 'Official ID, Certificates, Address & Guarantor (KYC)')}</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {t('Aina ya Kitambulisho', 'ID Type')}
                      </label>
                      <select
                        value={profileIdType}
                        onChange={(e) => setProfileIdType(e.target.value as OfficialIdType)}
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white font-semibold"
                      >
                        <option value="NIDA">NIDA (Kitambulisho cha Taifa)</option>
                        <option value="VOTER_ID">{t('Kitambulisho cha Mpiga Kura', 'Voter ID')}</option>
                        <option value="DRIVING_LICENSE">{t('Leseni ya Udereva', 'Driving License')}</option>
                        <option value="PASSPORT">{t('Pasipoti (Passport)', 'Passport')}</option>
                        <option value="ZANZIBAR_ID">{t('Kitambulisho cha Mzanzibari', 'Zanzibar ID')}</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {t('Namba ya Kitambulisho', 'ID Number')}
                      </label>
                      <input
                        type="text"
                        value={profileIdNumber}
                        onChange={(e) => setProfileIdNumber(e.target.value)}
                        placeholder="1995XXXX-XXXXX-..."
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {t('Tarehe ya Kuzaliwa', 'Date of Birth')}
                      </label>
                      <input
                        type="date"
                        value={profileDob}
                        onChange={(e) => setProfileDob(e.target.value)}
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {t('Mkoa / Wilaya', 'Region / District')}
                      </label>
                      <input
                        type="text"
                        value={profileRegion}
                        onChange={(e) => setProfileRegion(e.target.value)}
                        placeholder={t('Mf. Kagera / Bukoba', 'e.g. Geita / Nyankumbu')}
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {t('Anwani / Mtaa Unaoishi', 'Residential Street / Ward Address')}
                      </label>
                      <input
                        type="text"
                        value={profileAddress}
                        onChange={(e) => setProfileAddress(e.target.value)}
                        placeholder={t('Kata, Mtaa, Nyumba Na.', 'Ward, Street, House No.')}
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <div className="rounded-xl border border-slate-200 bg-white p-2.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {profileIdPhotoUrl ? (
                          <button
                            type="button"
                            onClick={() =>
                              setZoomedKycImage({
                                title: t('Picha ya Kitambulisho Chako', 'Your Official ID Photo'),
                                url: profileIdPhotoUrl,
                              })
                            }
                            className="cursor-pointer shrink-0"
                          >
                            <img
                              src={profileIdPhotoUrl}
                              alt="ID"
                              className="w-12 h-9 rounded-lg object-cover border border-slate-300"
                            />
                          </button>
                        ) : (
                          <div className="w-12 h-9 rounded-lg bg-slate-100 flex items-center justify-center text-slate-400 shrink-0">
                            <FileBadge2 className="w-4 h-4" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-800 truncate">
                            {t('Picha ya Kitambulisho', 'ID Card Photo')}
                          </div>
                          <div className="text-[10px] text-slate-500 truncate">
                            {profileIdPhotoUrl ? t('Imepakiwa (bonyeza kukuza)', 'Uploaded (tap to zoom)') : t('Bado haijapakiwa', 'Not uploaded yet')}
                          </div>
                        </div>
                      </div>
                      <label className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-royal-950 cursor-pointer shrink-0">
                        {t('Pakia ID', 'Upload ID')}
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={(e) => void handleSelfKycDocUpload('ID', e)}
                          className="hidden"
                        />
                      </label>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-2.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {profileCertificatePhotoUrl ? (
                          <button
                            type="button"
                            onClick={() =>
                              setZoomedKycImage({
                                title: t('Picha ya Cheti Chako', 'Your Certificate Photo'),
                                url: profileCertificatePhotoUrl,
                              })
                            }
                            className="cursor-pointer shrink-0"
                          >
                            <img
                              src={profileCertificatePhotoUrl}
                              alt="Certificate"
                              className="w-12 h-9 rounded-lg object-cover border border-slate-300"
                            />
                          </button>
                        ) : (
                          <div className="w-12 h-9 rounded-lg bg-slate-100 flex items-center justify-center text-slate-400 shrink-0">
                            <Upload className="w-4 h-4" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-800 truncate">
                            {t('Picha ya Cheti (DLDM / Elimu)', 'Certificate Photo (Optional)')}
                          </div>
                          <div className="text-[10px] text-slate-500 truncate">
                            {profileCertificatePhotoUrl ? t('Imepakiwa (bonyeza kukuza)', 'Uploaded (tap to zoom)') : t('Hiari · pakia kama ipo', 'Optional')}
                          </div>
                        </div>
                      </div>
                      <label className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-royal-950 cursor-pointer shrink-0">
                        {t('Pakia Cheti', 'Upload Cert')}
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={(e) => void handleSelfKycDocUpload('CERT', e)}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1">
                    <input
                      type="text"
                      value={profileGuarantorName}
                      onChange={(e) => setProfileGuarantorName(e.target.value)}
                      placeholder={t('Jina la Mdhamini', 'Guarantor Name')}
                      className="h-9 px-3 rounded-xl border border-slate-200 bg-white"
                    />
                    <input
                      type="tel"
                      value={profileGuarantorPhone}
                      onChange={(e) => setProfileGuarantorPhone(e.target.value)}
                      placeholder={t('Simu ya Mdhamini', 'Guarantor Phone')}
                      className="h-9 px-3 rounded-xl border border-slate-200 bg-white font-mono"
                    />
                    <input
                      type="text"
                      value={profileGuarantorRelation}
                      onChange={(e) => setProfileGuarantorRelation(e.target.value)}
                      placeholder={t('Uhusiano (Mzazi/Mlezi)', 'Relation')}
                      className="h-9 px-3 rounded-xl border border-slate-200 bg-white"
                    />
                    <input
                      type="text"
                      value={profileGuarantorAddress}
                      onChange={(e) => setProfileGuarantorAddress(e.target.value)}
                      placeholder={t('Makazi ya Mdhamini', 'Guarantor Address')}
                      className="h-9 px-3 rounded-xl border border-slate-200 bg-white"
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingProfile || uploadingPhoto}
                    className="min-h-[38px] px-4 rounded-xl bg-royal-900 hover:bg-royal-800 disabled:opacity-60 text-white font-semibold cursor-pointer"
                  >
                    {savingProfile ? t('Inahifadhi...', 'Saving...') : t('Hifadhi Wasifu', 'Save Profile')}
                  </button>
                </div>
              </form>

              {isOwner && (
                <section className="border border-emerald-200 bg-emerald-50/50 rounded-2xl p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display font-bold text-sm text-royal-950 flex items-center gap-2">
                        <Cloud className="w-4 h-4 text-emerald-700" />
                        <span>{t('Hifadhi ya Kudumu (Firebase Cloud Vault)', 'Permanent Backup (Firebase Cloud Vault)')}</span>
                      </h3>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        {t(
                          'Akaunti ya Owner, wafanyakazi, matawi, na miamala huhifadhiwa moja kwa moja kwenye Google Cloud Firestore ili zisipotee hata server ikilala.',
                          'Owner account, staff, branches, and transactions are backed up directly to Google Cloud Firestore so nothing is lost even if the server sleeps.'
                        )}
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
                        ? t('CLOUD INAFANYA KAZI', 'CLOUD ACTIVE')
                        : cloudSyncStatus?.status === 'SYNCING'
                        ? t('INASAWANISHA...', 'SYNCING...')
                        : cloudSyncStatus?.status === 'ERROR'
                        ? t('HITILAFU YA SYNC', 'SYNC ERROR')
                        : t('HAIJAUNGANISHWA', 'DISCONNECTED')}
                    </span>
                  </div>

                  {firebaseUser ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="text-[11px] text-slate-700">
                        {t('Imeunganishwa na:', 'Connected as:')} <strong>{firebaseUser.email}</strong>
                        {cloudSyncStatus?.lastSyncedAt && (
                          <span>
                            {' · '}
                            {t('Mwisho kuhifadhiwa:', 'Last synced:')}{' '}
                            {formatDateTime(cloudSyncStatus.lastSyncedAt)}
                          </span>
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
                                    text: t(
                                      'Taarifa zote (Owner, wafanyakazi, matawi na miamala) zimehifadhiwa kwenye Cloud.',
                                      'All data (Owner, staff, branches, and transactions) backed up to Cloud.'
                                    ),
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
                            <span>{t('Hifadhi Cloud Sasa', 'Sync to Cloud Now')}</span>
                          </button>
                        )}
                        {onDisconnectGoogleCloud && (
                          <button
                            type="button"
                            onClick={() => void onDisconnectGoogleCloud()}
                            className="min-h-[36px] px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
                          >
                            {t('Ondoa Google', 'Disconnect Google')}
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] text-amber-900">
                        {t(
                          'Unganisha akaunti yako ya Google mara moja ili data zisipotee milele.',
                          'Connect your Google account once to keep all data permanently backed up.'
                        )}
                      </span>
                      {onConnectGoogleCloud && (
                        <button
                          type="button"
                          onClick={() =>
                            void onConnectGoogleCloud().then((res) => {
                              if (res.ok) {
                                setFeedback({
                                  type: 'ok',
                                  text: t(
                                    'Google Cloud Vault imeunganishwa! Akaunti zako na data sasa zimehifadhiwa kudumu.',
                                    'Google Cloud Vault connected! Your accounts and data are now permanently backed up.'
                                  ),
                                });
                              } else if (res.error) {
                                setFeedback({ type: 'err', text: res.error });
                              }
                            })
                          }
                          className="min-h-[38px] px-4 rounded-xl bg-royal-900 hover:bg-royal-800 text-white font-semibold inline-flex items-center gap-2 cursor-pointer"
                        >
                          <Cloud className="w-4 h-4 text-amber-400" />
                          <span>{t('Unganisha Google Cloud Backup', 'Connect Google Cloud Backup')}</span>
                        </button>
                      )}
                    </div>
                  )}
                </section>
              )}

              <section className="border border-slate-200 rounded-2xl p-4 space-y-3 bg-slate-50/70">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <h3 className="font-display font-bold text-sm text-royal-950 flex items-center gap-2">
                      <Navigation className="w-4 h-4 text-emerald-600" />
                      <span>{t('Mahali pa Kifaa & Sauti ya Alarm', 'Device Location & Alarm Sound')}</span>
                    </h3>
                    <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold">
                        <span
                          className={`w-2 h-2 rounded-full ${
                            isRealtimeConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-400'
                          }`}
                        />
                        {isRealtimeConnected
                          ? t('Imeunganishwa Moja kwa Moja (Online)', 'Live Connected (Online)')
                          : t('Inaunganisha...', 'Connecting...')}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span>
                        {gpsStatus === 'GRANTED' && lastCoords
                          ? `${t('GPS Halisi:', 'GPS Active:')} ${lastCoords.lat.toFixed(4)}, ${lastCoords.lng.toFixed(4)}${lastCoords.accuracyM !== null ? ` (±${lastCoords.accuracyM}m)` : ''}`
                          : gpsStatus === 'DENIED'
                          ? t('GPS imezuiwa kwenye kivinjari', 'GPS blocked in browser')
                          : t('GPS haijawashwa bado', 'GPS not enabled yet')}
                      </span>
                      {lastCoords && (
                        <a
                          href={`https://www.google.com/maps?q=${encodeURIComponent(`${lastCoords.lat},${lastCoords.lng}`)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-0.5 text-[11px] font-bold text-blue-700 hover:underline"
                        >
                          <span>{t('Fungua Ramani', 'Open Map')}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                    {lastLocationError && (
                      <div className="text-[11px] text-amber-800">{lastLocationError}</div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {onRequestGps && (
                      <button
                        type="button"
                        disabled={requestingGps}
                        onClick={() => void handleEnableGpsClick()}
                        className="min-h-[36px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <MapPin className="w-3.5 h-3.5" />
                        <span>
                          {requestingGps
                            ? t('Inatafuta GPS...', 'Getting GPS...')
                            : gpsStatus === 'GRANTED'
                            ? t('Sasisha Mahali (GPS)', 'Refresh GPS')
                            : t('Ruhusu Mahali (GPS)', 'Share Location (GPS)')}
                        </span>
                      </button>
                    )}
                    {onTestAlarmSound && (
                      <button
                        type="button"
                        onClick={onTestAlarmSound}
                        className="min-h-[36px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-royal-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Volume2 className="w-3.5 h-3.5 text-red-600" />
                        <span>{t('Jaribu Sauti ya Alarm', 'Test Alarm Sound')}</span>
                      </button>
                    )}
                    {onEnableBackgroundAlarms && (
                      <button
                        type="button"
                        disabled={enablingPush}
                        onClick={() => void handleEnableBackgroundAlarmsClick()}
                        className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ${
                          pushStatus === 'SUBSCRIBED'
                            ? 'border border-emerald-300 bg-emerald-50 text-emerald-800'
                            : 'bg-red-600 hover:bg-red-700 text-white'
                        }`}
                      >
                        <BellRing className="w-3.5 h-3.5" />
                        <span>
                          {enablingPush
                            ? t('Inawasha...', 'Enabling...')
                            : pushStatus === 'SUBSCRIBED'
                            ? t('Background Push: Imewashwa', 'Background Push: Active')
                            : pushStatus === 'DENIED'
                            ? t('Arifa Zimezuiwa', 'Notifications Blocked')
                            : t('Washa Alarm (App Ikifungwa)', 'Enable Background Alarms')}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span>
                    {t(
                      'App ikiwa imefungwa kabisa: Web Push + SMS ya [AVALON ALARM] vinamfikia muhudumu.',
                      'When app is closed: Background Web Push + [AVALON ALARM] SMS reach staff devices.'
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowMacroGuide((prev) => !prev)}
                    className="font-bold text-royal-900 underline cursor-pointer"
                  >
                    {showMacroGuide
                      ? t('Ficha Mwongozo wa MacroDroid', 'Hide MacroDroid Guide')
                      : t('Sauti Kubwa Simu Imefungwa (MacroDroid 1-Min)', 'Loud Siren When Locked (MacroDroid 1-Min)')}
                  </button>
                </div>
                {showMacroGuide && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-950 space-y-1.5">
                    <div className="font-bold">
                      {t(
                        'Weka Rule Hii Moja kwenye Simu ya Muhudumu (MacroDroid) ili Alarm Ipige Bila Kufungua App:',
                        'Add This 1 Rule on Staff Android Phone (MacroDroid) for Full Siren Even When Locked:'
                      )}
                    </div>
                    <ol className="list-decimal pl-4 space-y-1 leading-relaxed">
                      <li>
                        <strong>{t('Trigger (Kichocheo):', 'Trigger:')}</strong>{' '}
                        {t(
                          'Chagua SMS Received au Notification Received (Any app) yenye neno:',
                          'Choose SMS Received or Notification Received (Any app) containing:'
                        )}{' '}
                        <code className="px-1.5 py-0.5 rounded bg-white border border-amber-300 font-mono font-bold">
                          AVALON ALARM
                        </code>
                      </li>
                      <li>
                        <strong>{t('Actions (Vitendo):', 'Actions:')}</strong>{' '}
                        {t(
                          '1) Volume Change → Alarm 100%, 2) Play Sound (chagua Alarm Sound ya kuendelea), 3) Vibrate, 4) Launch Application → AVALON.',
                          '1) Volume Change → Alarm 100%, 2) Play Sound (Alarm stream), 3) Vibrate, 4) Launch Application → AVALON.'
                        )}
                      </li>
                    </ol>
                  </div>
                )}
              </section>

              {/* AVALON ANTHEM Instrumental Settings */}
              <AvalonAnthemControl variant="card" />

              {/* MUHURI RASMI WA AVALON (Owner-only Seal & Export Studio) */}
              {isOwner && (
                <section className="border-2 border-amber-300/75 bg-gradient-to-br from-[#071942] via-[#0b2358] to-[#051232] text-white rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs shadow-sm">
                  <div className="flex items-center gap-3 min-w-0">
                    <AvalonOfficialSeal variant="gold_navy" size={62} />
                    <div className="min-w-0 space-y-0.5">
                      <h3 className="font-display font-extrabold text-sm text-amber-300 tracking-wide truncate">
                        {t('MUHURI WA AVALON', 'AVALON OFFICIAL SEAL')}
                      </h3>
                      <p className="text-[11px] font-semibold text-amber-200/90 truncate">
                        {t('Toleo la Umma & Siri ya Owner', 'Public & Owner-Only Edition')}
                      </p>
                      <p className="text-[11px] text-blue-100/80 leading-snug">
                        {t(
                          'Pakua muhuri wa PNG/SVG (Dhahabu, Bluu au Mwekundu) au fungua code ya siri ya Owner.',
                          'Export PNG/SVG stamps (Gold, Blue, or Red) or unlock the Owner-only private code.'
                        )}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSealModalOpen(true)}
                    className="min-h-[40px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#071942] font-extrabold text-xs inline-flex items-center gap-2 cursor-pointer transition-colors shrink-0"
                  >
                    <Stamp className="w-4 h-4" />
                    <span>{t('Fungua & Pakua Muhuri', 'Open & Export Seal')}</span>
                  </button>
                </section>
              )}

              {/* Biometric Fingerprint / Face ID Registration */}
              <section className="border-2 border-amber-300/80 bg-gradient-to-br from-amber-50/60 via-white to-blue-50/40 rounded-2xl p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-display font-bold text-sm text-royal-950 flex items-center gap-2">
                      <Fingerprint className="w-4 h-4 text-amber-700" />
                      <span>
                        {t(
                          'Kuingia kwa Fingerprint / Face ID (Alama ya Kidole)',
                          'Fingerprint / Face ID Sign-In (Biometrics)'
                        )}
                      </span>
                    </h3>
                    <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                      {t(
                        'Sajili alama ya kidole au uso ya simu/PC hii ili uweze kuingia kwenye AVALON kwa mguso mmoja bila kuandika namba ya siri kila mara.',
                        'Register your phone or PC fingerprint/Face ID so you can sign in to AVALON with one tap.'
                      )}
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-royal-950 text-amber-300 font-mono font-bold text-[11px] shrink-0">
                    {biometricCreds.length} {t('zimesajiliwa', 'registered')}
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={biometricDeviceLabel}
                    onChange={(e) => setBiometricDeviceLabel(e.target.value)}
                    placeholder={t(
                      'Jina la kifaa (hiari, mf: Simu ya Boss / Samsung)',
                      'Device nickname (optional, e.g. Boss Android Phone)'
                    )}
                    className="flex-1 h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-amber-400"
                  />
                  <button
                    type="button"
                    disabled={registeringBiometric}
                    onClick={() => void handleRegisterBiometric()}
                    className="min-h-[40px] px-4 rounded-xl bg-royal-950 hover:bg-royal-900 disabled:opacity-60 text-amber-300 font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors shrink-0"
                  >
                    <Fingerprint className={`w-4 h-4 ${registeringBiometric ? 'animate-pulse' : ''}`} />
                    <span>
                      {registeringBiometric
                        ? t('Weka Kidole Kwenye Kihisi...', 'Touch Fingerprint Sensor...')
                        : t('Sajili Fingerprint ya Kifaa Hiki', 'Register This Device Fingerprint')}
                    </span>
                  </button>
                </div>

                {!biometricSupported && (
                  <div className="text-[11px] text-amber-900 bg-amber-100/70 border border-amber-200 rounded-xl px-3 py-2">
                    {t(
                      'Kumbuka: Kihisi cha Fingerprint hakijaripotiwa na kivinjari hiki (au uko ndani ya dirisha dogo). Fungua AVALON moja kwa moja kwenye Chrome/Safari ya simu (HTTPS).',
                      'Note: Biometric sensor was not detected by this frame/browser. Open AVALON directly in Chrome or Safari over HTTPS.'
                    )}
                  </div>
                )}

                {biometricCreds.length > 0 && (
                  <div className="divide-y divide-slate-100 bg-white rounded-xl border border-slate-200 px-3">
                    {biometricCreds.map((cred) => (
                      <div
                        key={cred.credentialId}
                        className="py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-royal-950 flex items-center gap-1.5 truncate">
                            <Fingerprint className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            <span className="truncate">{cred.deviceLabel || 'Fingerprint Passkey'}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 tabular-nums">
                            {t('Ilisajiliwa:', 'Added:')} {formatDateTime(cred.createdAt)}
                            {cred.lastUsedAt
                              ? ` · ${t('Mwisho kutumika:', 'Last used:')} ${formatDateTime(cred.lastUsedAt)}`
                              : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleDeleteBiometric(cred.credentialId)}
                          className="min-h-[34px] px-2.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{t('Ondoa', 'Remove')}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="border border-slate-200 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display font-bold text-sm text-royal-950">
                      {t('Vifaa Vilivyoingia', 'Active Signed-In Devices')} ({mySessions.length})
                    </h3>
                    <p className="text-xs text-slate-500">
                      {t(
                        'Vikao vinahifadhiwa kwenye server (SQLite) kupitia HttpOnly cookies.',
                        'Sessions are persisted server-side in SQLite via HttpOnly cookies.'
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadMySessions()}
                    disabled={loading}
                    className="min-h-[36px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                    <span>{t('Onyesha Upya', 'Refresh')}</span>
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
                          <span>{s.deviceLabel || t('Kikao cha Kivinjari', 'Browser Session')}</span>
                          <span className="font-mono text-[11px] text-slate-500">
                            · {s.deviceId}
                          </span>
                          {s.isCurrent && (
                            <span className="text-[11px] font-bold text-emerald-700">
                              · {t('Kifaa Hiki', 'Current Device')}
                            </span>
                          )}
                        </div>
                        <div className="text-slate-500 tabular-nums">
                          IP: {s.ipAddress || t('haijulikani', 'unknown')} · {t('Mwisho Kuwa Hewani:', 'Last Active:')}{' '}
                          {formatDateTime(s.lastSeenAt)} · {t('Inaisha:', 'Expires:')} {formatDateTime(s.expiresAt)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRevokeSession(s.sid, s.isCurrent, 'SELF')}
                        className="min-h-[36px] px-3 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 font-semibold cursor-pointer self-start sm:self-auto"
                      >
                        {s.isCurrent ? t('Ondoka Hapa', 'Sign Out Here') : t('Ondoa Kifaa', 'Revoke Device')}
                      </button>
                    </div>
                  ))}
                  {mySessions.length === 0 && (
                    <div className="py-4 text-slate-500">{t('Hakuna vikao vilivyo wazi.', 'No active sessions recorded.')}</div>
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
                    <span>{t('Badili Namba ya Siri Binafsi', 'Change Personal Access Code')}</span>
                  </h3>
                  <input
                    type="password"
                    required={!(isOwner && Boolean(firebaseUser))}
                    value={currentCode}
                    onChange={(e) => setCurrentCode(e.target.value)}
                    placeholder={
                      isOwner && firebaseUser
                        ? t('Namba ya sasa (hiari kama Google imeunganishwa)', 'Current code (optional if Google connected)')
                        : t('Namba ya siri ya sasa', 'Current access code')
                    }
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 font-mono"
                  />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value)}
                    placeholder={t('Namba mpya ya siri (angalau herufi 8)', 'New access code (min 8 chars)')}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 font-mono"
                  />
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[40px] px-4 rounded-xl bg-royal-900 text-white font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? t('Inasasisha...', 'Updating...') : t('Sasisha Namba ya Siri', 'Update Access Code')}
                  </button>
                </form>

                <div className="border border-slate-200 rounded-2xl p-4 space-y-3 text-xs">
                  <h3 className="font-display font-bold text-sm text-royal-950 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-royal-800" />
                    <span>
                      {t('Ulinzi wa Hatua Mbili (MFA)', 'Authenticator MFA')} (
                      {mfaEnabled ? t('Imewashwa', 'Enabled') : t('Haijasanidiwa', 'Not Configured')})
                    </span>
                  </h3>
                  {!mfaEnabled && !mfaSetupSecret && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleSetupMfa()}
                      className="min-h-[40px] px-4 rounded-xl border border-slate-200 hover:bg-slate-50 font-semibold text-royal-900 cursor-pointer disabled:opacity-60"
                    >
                      {t('Sanidi TOTP Authenticator', 'Configure TOTP Authenticator')}
                    </button>
                  )}
                  {mfaSetupSecret && (
                    <form onSubmit={handleEnableMfa} className="space-y-2.5">
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono break-all">
                        {t('Ufunguo wa Siri:', 'Secret Key:')} <strong>{mfaSetupSecret}</strong>
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          required
                          value={mfaVerifyCode}
                          onChange={(e) => setMfaVerifyCode(e.target.value)}
                          placeholder={t('Namba ya tarakimu 6', '6-digit code')}
                          className="flex-1 h-10 px-3 rounded-xl border border-slate-200 font-mono"
                        />
                        <button
                          type="submit"
                          disabled={submitting}
                          className="min-h-[40px] px-4 rounded-xl bg-royal-900 text-white font-semibold cursor-pointer disabled:opacity-60"
                        >
                          {t('Thibitisha', 'Verify')}
                        </button>
                      </div>
                    </form>
                  )}
                  {mfaRecoveryCodes && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-1">
                      <div className="font-bold text-amber-950">
                        {t('Hifadhi Namba za Uokoaji (Zinaonyeshwa Mara Moja):', 'Save Recovery Codes (Shown Once):')}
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
                    {t('Akaunti Zote za Wafanyakazi', 'All Staff Accounts')} ({staffList.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    {t(
                      'Fuatilia nani yuko online, eneo lake la sasa, na pigisha alarm kifaa chake papo hapo.',
                      'Track live online status, device location, and ring remote alarms instantly.'
                    )}
                  </p>
                </div>
                {presenceSnap && (
                  <div className="inline-flex items-center gap-3 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-900">
                    <span className="inline-flex items-center gap-1.5">
                      <Radio className="w-3.5 h-3.5 text-emerald-600 animate-pulse" />
                      <span>
                        {t('Online Sasa:', 'Online Now:')} {presenceSnap.onlineUsersCount}/{presenceSnap.staff.length}
                      </span>
                    </span>
                    <span className="text-emerald-300">|</span>
                    <span>
                      {t('Vifaa:', 'Devices:')} {presenceSnap.onlineDevicesCount}
                    </span>
                    <button
                      type="button"
                      onClick={() => void loadPresence()}
                      className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
                      aria-label={t('Onyesha upya hali ya hewani', 'Refresh presence')}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                    {onOpenGpsCenter && (
                      <>
                        <span className="text-emerald-300">|</span>
                        <button
                          type="button"
                          onClick={onOpenGpsCenter}
                          className="inline-flex items-center gap-1 text-emerald-950 hover:underline font-bold cursor-pointer"
                        >
                          <Navigation className="w-3.5 h-3.5" />
                          <span>{t('Ramani', 'Map')}</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {onOpenBranchAssets && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenBranchAssets();
                      }}
                      className="min-h-[40px] px-3.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-royal-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Package className="w-4 h-4 text-amber-700" />
                      <span>{t('Vifaa & Makabidhiano', 'Equipment & Handover')}</span>
                    </button>
                  )}
                  {staffList.some((emp) => emp.isDemoAccount) && (
                    confirmPurgeDemo ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handlePurgeDemoData()}
                          className="min-h-[40px] px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                        >
                          {submitting ? t('Inafuta...', 'Clearing...') : t('Thibitisha Futa Demo', 'Confirm Clear Demo')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmPurgeDemo(false)}
                          className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
                        >
                          {t('Ghairi', 'Cancel')}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmPurgeDemo(true)}
                        className="min-h-[40px] px-3.5 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{t('Futa Data za Demo', 'Clear Demo Data')}</span>
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    onClick={openCreateStaff}
                    className="min-h-[40px] px-4 rounded-xl bg-royal-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <UserPlus className="w-4 h-4 text-amber-400" />
                    <span>{t('Ongeza Mfanyakazi', 'Add Staff Account')}</span>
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
                      {editingStaff
                        ? `${t('Hariri Mfanyakazi', 'Edit Staff')} · ${editingStaff.name}`
                        : t('Sajili Akaunti Mpya ya Mfanyakazi', 'Provision New Staff Account')}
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
                      placeholder={t('Jina Kamili *', 'Full Name *')}
                      className="h-10 px-3 rounded-xl border border-slate-200 bg-white"
                    />
                    <input
                      type="email"
                      required
                      value={stEmail}
                      onChange={(e) => setStEmail(e.target.value)}
                      placeholder={t('Barua pepe (Email) *', 'Email *')}
                      className="h-10 px-3 rounded-xl border border-slate-200 bg-white"
                    />
                    <input
                      type="text"
                      value={stUsername}
                      onChange={(e) => setStUsername(e.target.value)}
                      placeholder={t('Jina la mtumiaji (hiari)', 'Username (optional)')}
                      className="h-10 px-3 rounded-xl border border-slate-200 bg-white font-mono"
                    />
                    <input
                      type="text"
                      value={stPhone}
                      onChange={(e) => setStPhone(e.target.value)}
                      placeholder={t('Simu (+255...)', 'Phone (+255...)')}
                      className="h-10 px-3 rounded-xl border border-slate-200 bg-white"
                    />
                    <input
                      type="text"
                      value={stTitle}
                      onChange={(e) => setStTitle(e.target.value)}
                      placeholder={t('Cheo / Wadhifa', 'Job Title')}
                      className="h-10 px-3 rounded-xl border border-slate-200 bg-white"
                    />
                    <div className="flex items-center gap-1.5">
                      {stAvatarUrl && (
                        <img
                          src={stAvatarUrl}
                          alt={t('Mwonekano wa picha', 'Preview')}
                          className="w-10 h-10 rounded-xl object-cover border border-slate-200 shrink-0"
                        />
                      )}
                      <input
                        type="text"
                        value={stAvatarUrl}
                        onChange={(e) => setStAvatarUrl(e.target.value)}
                        placeholder={t('Kiungo cha picha au pakia JPG/PNG', 'Photo URL or upload JPG/PNG')}
                        className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-slate-200 bg-white"
                      />
                      <label
                        title={t('Pakia Picha (JPG/PNG)', 'Upload Photo (JPG/PNG)')}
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
                      <option value="CASHIER">{t('Keshia / Mhudumu', 'Cashier / Teller')}</option>
                      <option value="MANAGER">{t('Meneja wa Tawi / Duka', 'Branch / Store Manager')}</option>
                      <option value="BUSINESS_MANAGER">{t('Meneja wa Biashara', 'Business Manager')}</option>
                      <option value="AUDITOR">{t('Mkaguzi (Kusoma tu)', 'Auditor (Read-only)')}</option>
                      {editingStaff?.role === 'OWNER' && <option value="OWNER">{t('Mmiliki', 'Owner')}</option>}
                    </select>
                    <select
                      value={stModule}
                      disabled={editingStaff?.role === 'OWNER'}
                      onChange={(e) => {
                        const mod = e.target.value as
                          | 'MONEY_SERVICES'
                          | 'BUSINESS'
                          | 'BOTH'
                          | 'HOTSPOT_WIFI';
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
                        } else if (mod === 'HOTSPOT_WIFI') {
                          setStMoneyBranchId('');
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
                      <option value="MONEY_SERVICES">{t('Huduma za Kifedha Pekee', 'Money Services Only')}</option>
                      <option value="BUSINESS">{t('Biashara & POS Pekee', 'Business & POS Only')}</option>
                      <option value="HOTSPOT_WIFI">{t('Wi-Fi & Hotspot Pekee (Bila POS / Wakala)', 'Wi-Fi & Hotspot Only (No POS / Money)')}</option>
                      <option value="BOTH">{t('Moduli Zote (Wakala + POS + Wi-Fi)', 'All Modules (Wakala + POS + Wi-Fi)')}</option>
                    </select>

                    {/* Money Services / Wi-Fi Branch Selection */}
                    {stModule !== 'BUSINESS' && (
                      <select
                        aria-label={
                          stModule === 'HOTSPOT_WIFI'
                            ? t('Eneo / Tawi la Wi-Fi', 'Wi-Fi Branch Scope')
                            : t('Tawi la Money Services', 'Money Services Branch')
                        }
                        value={stMoneyBranchId}
                        onChange={(e) => setStMoneyBranchId(e.target.value)}
                        className="h-10 px-3 rounded-xl border border-slate-200 bg-white font-medium"
                      >
                        <option value="">
                          {stModule === 'HOTSPOT_WIFI'
                            ? t('Routers & Matawi Yote ya Wi-Fi (Hiari)', 'All Wi-Fi Routers & Branches (Optional)')
                            : t('Chagua Tawi la Money Services *', 'Select Money Services Branch *')}
                        </option>
                        {moneyBranches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {stModule === 'HOTSPOT_WIFI' ? 'Wi-Fi' : 'Money'} · {b.name} ({b.code})
                          </option>
                        ))}
                      </select>
                    )}

                    {/* Business Selection */}
                    {stModule !== 'MONEY_SERVICES' && stModule !== 'HOTSPOT_WIFI' && (
                      <select
                        aria-label={t('Kampuni ya Biashara', 'Business')}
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
                        <option value="">{t('Chagua Kampuni ya Biashara *', 'Select Business *')}</option>
                        {businesses.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    )}

                    {/* Business POS Store Branch Selection */}
                    {stModule !== 'MONEY_SERVICES' && stModule !== 'HOTSPOT_WIFI' && (
                      <select
                        aria-label={t('Tawi la Duka la POS', 'POS Store Branch')}
                        value={stBizBranchId}
                        onChange={(e) => setStBizBranchId(e.target.value)}
                        className="h-10 px-3 rounded-xl border border-slate-200 bg-white font-medium"
                      >
                        <option value="">{t('Chagua Tawi la Duka / POS Store *', 'Select Store / POS Branch *')}</option>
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
                          placeholder={t('Namba ya Siri ya Awali (angalau 8) *', 'Initial Access Code (min 8) *')}
                          className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 bg-white font-mono"
                        />
                      </div>
                    )}
                  </div>

                  {/* Staff KYC: ID, Certificates, Address & Guarantor */}
                  <div className="border-t border-slate-200 pt-3 space-y-2.5">
                    <div className="font-bold text-royal-950 flex items-center gap-1.5">
                      <FileBadge2 className="w-3.5 h-3.5 text-amber-700" />
                      <span>
                        {t(
                          'Taarifa za Utambulisho (KYC), Vyeti & Mdhamini (Kwa Uwajibikaji)',
                          'Identification (KYC), Certificates & Guarantor Details'
                        )}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <select
                        value={stIdType}
                        onChange={(e) => setStIdType(e.target.value as OfficialIdType)}
                        className="h-10 px-3 rounded-xl border border-slate-200 bg-white font-semibold"
                      >
                        <option value="NIDA">NIDA (Kitambulisho cha Taifa)</option>
                        <option value="VOTER_ID">{t('Kitambulisho cha Mpiga Kura', 'Voter ID')}</option>
                        <option value="DRIVING_LICENSE">{t('Leseni ya Udereva', 'Driving License')}</option>
                        <option value="PASSPORT">{t('Pasipoti (Passport)', 'Passport')}</option>
                        <option value="ZANZIBAR_ID">{t('Kitambulisho cha Mzanzibari', 'Zanzibar ID')}</option>
                      </select>
                      <input
                        type="text"
                        value={stIdNumber}
                        onChange={(e) => setStIdNumber(e.target.value)}
                        placeholder={t('Namba ya Kitambulisho (NIDA/Kura/Leseni)', 'ID Number')}
                        className="h-10 px-3 rounded-xl border border-slate-200 bg-white font-mono"
                      />
                      <input
                        type="date"
                        value={stDob}
                        onChange={(e) => setStDob(e.target.value)}
                        title={t('Tarehe ya Kuzaliwa', 'Date of Birth')}
                        className="h-10 px-3 rounded-xl border border-slate-200 bg-white"
                      />
                      <input
                        type="text"
                        value={stRegion}
                        onChange={(e) => setStRegion(e.target.value)}
                        placeholder={t('Mkoa / Wilaya', 'Region / District')}
                        className="h-10 px-3 rounded-xl border border-slate-200 bg-white"
                      />
                      <input
                        type="text"
                        value={stAddress}
                        onChange={(e) => setStAddress(e.target.value)}
                        placeholder={t('Anwani Halisi / Mtaa wa Makazi', 'Physical / Street Address')}
                        className="sm:col-span-2 h-10 px-3 rounded-xl border border-slate-200 bg-white"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="rounded-xl border border-slate-200 bg-white p-2.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {stIdPhotoUrl ? (
                            <img
                              src={stIdPhotoUrl}
                              alt="ID"
                              className="w-12 h-9 rounded-lg object-cover border border-slate-300 shrink-0"
                            />
                          ) : (
                            <div className="w-12 h-9 rounded-lg bg-slate-100 flex items-center justify-center text-slate-400 shrink-0">
                              <FileBadge2 className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-800 truncate">
                              {t('Picha ya Kitambulisho', 'ID Card Photo')}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {stIdPhotoUrl ? t('Imepakiwa tayari', 'Uploaded') : t('Pakia JPG/PNG', 'Upload JPG/PNG')}
                            </div>
                          </div>
                        </div>
                        <label className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-royal-950 cursor-pointer shrink-0">
                          {t('Pakia ID', 'Upload ID')}
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            onChange={(e) => void handleStaffKycDocUpload('ID', e)}
                            className="hidden"
                          />
                        </label>
                      </div>

                      <div className="rounded-xl border border-slate-200 bg-white p-2.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {stCertificatePhotoUrl ? (
                            <img
                              src={stCertificatePhotoUrl}
                              alt="Certificate"
                              className="w-12 h-9 rounded-lg object-cover border border-slate-300 shrink-0"
                            />
                          ) : (
                            <div className="w-12 h-9 rounded-lg bg-slate-100 flex items-center justify-center text-slate-400 shrink-0">
                              <Upload className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-800 truncate">
                              {t('Picha ya Cheti (DLDM / Elimu)', 'Certificate Photo')}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {stCertificatePhotoUrl ? t('Imepakiwa tayari', 'Uploaded') : t('Hiari · JPG/PNG', 'Optional')}
                            </div>
                          </div>
                        </div>
                        <label className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-royal-950 cursor-pointer shrink-0">
                          {t('Pakia Cheti', 'Upload Cert')}
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            onChange={(e) => void handleStaffKycDocUpload('CERT', e)}
                            className="hidden"
                          />
                        </label>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={stGuarantorName}
                        onChange={(e) => setStGuarantorName(e.target.value)}
                        placeholder={t('Jina la Mdhamini', 'Guarantor Name')}
                        className="h-9 px-3 rounded-xl border border-slate-200 bg-white"
                      />
                      <input
                        type="tel"
                        value={stGuarantorPhone}
                        onChange={(e) => setStGuarantorPhone(e.target.value)}
                        placeholder={t('Simu ya Mdhamini', 'Guarantor Phone')}
                        className="h-9 px-3 rounded-xl border border-slate-200 bg-white font-mono"
                      />
                      <input
                        type="text"
                        value={stGuarantorRelation}
                        onChange={(e) => setStGuarantorRelation(e.target.value)}
                        placeholder={t('Uhusiano (Mzazi/Mlezi)', 'Guarantor Relation')}
                        className="h-9 px-3 rounded-xl border border-slate-200 bg-white"
                      />
                      <input
                        type="text"
                        value={stGuarantorAddress}
                        onChange={(e) => setStGuarantorAddress(e.target.value)}
                        placeholder={t('Makazi ya Mdhamini', 'Guarantor Address')}
                        className="sm:col-span-2 h-9 px-3 rounded-xl border border-slate-200 bg-white"
                      />
                      <input
                        type="text"
                        value={stGuarantorIdNumber}
                        onChange={(e) => setStGuarantorIdNumber(e.target.value)}
                        placeholder={t('NIDA/ID ya Mdhamini (hiari)', 'Guarantor ID (optional)')}
                        className="h-9 px-3 rounded-xl border border-slate-200 bg-white font-mono"
                      />
                    </div>
                  </div>

                  {branchTerminals.length > 0 && (
                    <div className="pt-1">
                      <div className="font-semibold text-slate-700 mb-1">
                        {t('Vituo vya POS Vilivyopangiwa (hiari):', 'Assigned POS Terminals (optional):')}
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
                      {t('Ghairi', 'Cancel')}
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="min-h-[38px] px-4 rounded-xl bg-royal-900 text-white font-semibold cursor-pointer disabled:opacity-60"
                    >
                      {submitting
                        ? t('Inahifadhi...', 'Saving...')
                        : editingStaff
                        ? t('Hifadhi Mabadiliko', 'Save Changes')
                        : t('Unda Mfanyakazi', 'Create Staff')}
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
                      {t(`Badili Namba ya Siri ya ${resetTarget.name}`, `Reset Access Code for ${resetTarget.name}`)}
                    </div>
                    <div className="text-amber-800">
                      {t(
                        'Inamtoa mfanyakazi huyu kwenye vifaa vyote vilivyoingia mara moja.',
                        'Immediately signs out all active sessions for this employee.'
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={resetCodeValue}
                      onChange={(e) => setResetCodeValue(e.target.value)}
                      placeholder={t('Namba mpya (angalau 8)', 'New code (min 8)')}
                      className="h-10 px-3 rounded-xl border border-amber-300 bg-white font-mono"
                    />
                    <button
                      type="submit"
                      disabled={submitting}
                      className="min-h-[40px] px-4 rounded-xl bg-royal-900 text-white font-semibold cursor-pointer disabled:opacity-60"
                    >
                      {submitting ? t('Inabadili...', 'Resetting...') : t('Badili', 'Reset')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setResetTarget(null)}
                      className="min-h-[40px] px-3 rounded-xl border border-amber-300 bg-white font-semibold cursor-pointer"
                    >
                      {t('Ghairi', 'Cancel')}
                    </button>
                  </div>
                </form>
              )}

              {alarmTarget && (
                <form
                  onSubmit={handleSendAlarm}
                  className="border-2 border-red-300 bg-red-50 rounded-2xl p-4 space-y-3 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-red-950 flex items-center gap-1.5 text-sm">
                        <BellRing className="w-4 h-4 text-red-600" />
                        <span>
                          {t(
                            `Pigisha Alarm: ${alarmTarget.userName}`,
                            `Ring Alarm: ${alarmTarget.userName}`
                          )}
                          {alarmTarget.deviceLabel ? ` · ${alarmTarget.deviceLabel}` : ''}
                        </span>
                      </div>
                      <div className="text-red-800 mt-0.5">
                        {t(
                          'Kifaa kilicho online kitalia kwa sauti kubwa na kuonyesha ujumbe huu mpaka abonyeze "Nimeona".',
                          'The online device will sound a loud alert until the staff member taps Got It.'
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAlarmTarget(null)}
                      className="text-red-700 hover:text-red-950 p-1 cursor-pointer"
                      aria-label={t('Funga', 'Close')}
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {[
                      t('Owner anakuhitaji mara moja.', 'Owner needs you immediately.'),
                      t('Tafadhali piga simu ofisini sasa hivi.', 'Please call the office right now.'),
                      t('Angalia ujumbe wako wa WhatsApp.', 'Check your WhatsApp messages.'),
                      t('Njoo kaunta / ofisini.', 'Please come to the counter/office.'),
                    ].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setAlarmMessage(preset)}
                        className="px-2.5 py-1 rounded-lg bg-white border border-red-200 text-red-900 hover:bg-red-100 font-medium cursor-pointer"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      maxLength={240}
                      value={alarmMessage}
                      onChange={(e) => setAlarmMessage(e.target.value)}
                      placeholder={t('Andika ujumbe wa alarm...', 'Type alarm message...')}
                      className="flex-1 h-10 px-3 rounded-xl border border-red-300 bg-white text-royal-950"
                    />
                    <button
                      type="submit"
                      disabled={sendingAlarm}
                      className="min-h-[40px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <BellRing className="w-4 h-4" />
                      <span>
                        {sendingAlarm
                          ? t('Inapiga...', 'Ringing...')
                          : t('Pigisha Sasa', 'Send Alarm')}
                      </span>
                    </button>
                  </div>
                  <label className="flex items-center gap-2 text-[11px] text-red-900 font-medium cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={alarmSendSms}
                      onChange={(e) => setAlarmSendSms(e.target.checked)}
                      className="rounded border-red-400 accent-red-600"
                    />
                    <span>
                      {t(
                        'Tuma pia SMS ya dharura ([AVALON ALARM]) kupitia simu ya SMS Bridge ili imfikie hata app ikiwa imefungwa',
                        'Also dispatch urgent SMS ([AVALON ALARM]) via SMS Bridge to wake phone even if app is closed'
                      )}
                    </span>
                  </label>
                </form>
              )}

              <div className="border border-slate-200 rounded-2xl divide-y divide-slate-100">
                {staffList.map((emp) => {
                  const p = presenceByUserId.get(emp.id);
                  const isEmpOnline = Boolean(p?.isOnline);
                  const activeAlarm = p?.activeAlarm || null;
                  const lastAlarm = p?.lastAlarm || null;
                  return (
                    <div
                      key={emp.id}
                      className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="relative shrink-0">
                          {emp.avatarUrl ? (
                            <img
                              src={emp.avatarUrl}
                              alt={emp.name}
                              referrerPolicy="no-referrer"
                              className="w-9 h-9 rounded-xl object-cover border border-slate-200"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-xl bg-slate-100 text-royal-950 font-bold flex items-center justify-center">
                              {emp.name.slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          <span
                            title={isEmpOnline ? 'Online' : 'Offline'}
                            className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white ${
                              isEmpOnline ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'
                            }`}
                          />
                        </div>
                        <div className="min-w-0 space-y-0.5">
                          <div className="font-bold text-royal-950 flex flex-wrap items-center gap-1.5">
                            <span>{emp.name}</span>
                            <span className="font-mono text-[11px] font-semibold text-royal-800">
                              · {emp.role}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                                isEmpOnline ? 'text-emerald-700' : 'text-slate-400'
                              }`}
                            >
                              ·{' '}
                              {isEmpOnline
                                ? t(
                                    `ONLINE${p && p.onlineDeviceCount > 1 ? ` (${p.onlineDeviceCount} vifaa)` : ''}`,
                                    `ONLINE${p && p.onlineDeviceCount > 1 ? ` (${p.onlineDeviceCount} devices)` : ''}`
                                  )
                                : t('Offline', 'Offline')}
                            </span>
                            {emp.active === false && (
                              <span className="text-red-700 font-bold">· {t('IMESITISHWA', 'DEACTIVATED')}</span>
                            )}
                            {emp.isDemoAccount && (
                              <span className="text-amber-700 font-semibold">· {t('Akaunti ya Majaribio', 'Demo Account')}</span>
                            )}
                          </div>
                          <div className="text-slate-500 truncate">
                            {emp.email}
                            {emp.username ? ` · @${emp.username}` : ''}
                            {emp.phone ? ` · ${emp.phone}` : ''} · {emp.branchName}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                            {renderLocationBadge(p?.latestLocation)}
                            {p?.lastSeenAt && !isEmpOnline && (
                              <span className="text-slate-400 tabular-nums">
                                {t('Mwisho:', 'Last seen:')} {formatDateTime(p.lastSeenAt)}
                              </span>
                            )}
                            {p?.latestDeviceLabel && isEmpOnline && (
                              <span className="text-slate-500">{p.latestDeviceLabel}</span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px]">
                            <span
                              className={`px-2 py-0.5 rounded border font-semibold ${
                                emp.moduleAccess === 'HOTSPOT_WIFI'
                                  ? 'bg-sky-50 border-sky-200 text-sky-800'
                                  : emp.moduleAccess === 'BUSINESS'
                                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                                  : emp.moduleAccess === 'BOTH'
                                  ? 'bg-indigo-50 border-indigo-200 text-indigo-800'
                                  : 'bg-slate-100 border-slate-200 text-slate-700'
                              }`}
                            >
                              {emp.moduleAccess === 'HOTSPOT_WIFI'
                                ? t('Wi-Fi & Hotspot Pekee', 'Wi-Fi Only')
                                : emp.moduleAccess === 'BUSINESS'
                                ? t('Biashara & POS Pekee', 'POS Only')
                                : emp.moduleAccess === 'BOTH'
                                ? t('Moduli Zote', 'All Modules')
                                : t('Wakala wa Fedha', 'Money Services')}
                            </span>
                            {emp.idNumber ? (
                              <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono font-semibold">
                                {emp.idType || 'NIDA'}: {emp.idNumber}
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                                {t('Hajaweka Kitambulisho', 'No ID on file')}
                              </span>
                            )}
                            {emp.guarantorName ? (
                              <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 font-medium">
                                {t('Mdhamini:', 'Guarantor:')} {emp.guarantorName}
                                {emp.guarantorPhone ? ` (${emp.guarantorPhone})` : ''}
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                                {t('Hana Mdhamini', 'No Guarantor')}
                              </span>
                            )}
                            {emp.avatarUrl && (
                              <button
                                type="button"
                                onClick={() =>
                                  setZoomedKycImage({
                                    title: `${emp.name} — ${t('Picha / Passport Size', 'Passport Photo')}`,
                                    url: emp.avatarUrl!,
                                  })
                                }
                                className="px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-800 font-semibold hover:bg-blue-100 cursor-pointer"
                              >
                                {t('Picha Uso', 'Face Photo')}
                              </button>
                            )}
                            {emp.idPhotoUrl && (
                              <button
                                type="button"
                                onClick={() =>
                                  setZoomedKycImage({
                                    title: `${emp.name} — ${emp.idType || 'ID'} (${emp.idNumber || ''})`,
                                    url: emp.idPhotoUrl!,
                                  })
                                }
                                className="px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-800 font-semibold hover:bg-blue-100 cursor-pointer"
                              >
                                {t('Picha ID', 'ID Photo')}
                              </button>
                            )}
                            {emp.certificatePhotoUrl && (
                              <button
                                type="button"
                                onClick={() =>
                                  setZoomedKycImage({
                                    title: `${emp.name} — ${t('Cheti', 'Certificate')}`,
                                    url: emp.certificatePhotoUrl!,
                                  })
                                }
                                className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold hover:bg-emerald-100 cursor-pointer"
                              >
                                {t('Cheti', 'Cert')}
                              </button>
                            )}
                          </div>
                          {activeAlarm ? (
                            <div className="inline-flex flex-wrap items-center gap-2 text-[11px] font-bold text-red-700 bg-red-50 border border-red-200 rounded-lg px-2 py-1 mt-1">
                              <BellRing className="w-3 h-3 animate-pulse" />
                              <span>{t('ALARM INAPIGA...', 'ALARM RINGING...')}</span>
                              <button
                                type="button"
                                disabled={cancellingAlarmId === activeAlarm.id}
                                onClick={() => void handleCancelAlarm(activeAlarm.id)}
                                className="underline text-red-900 cursor-pointer disabled:opacity-60"
                              >
                                {t('Zima', 'Cancel')}
                              </button>
                            </div>
                          ) : lastAlarm && lastAlarm.status === 'ACKED' && lastAlarm.ackedAt ? (
                            <div className="text-[11px] text-emerald-700 font-medium">
                              {t(
                                `Alarm ya mwisho imeonekana (${formatDateTime(lastAlarm.ackedAt)})`,
                                `Last alarm acknowledged (${formatDateTime(lastAlarm.ackedAt)})`
                              )}
                            </div>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {emp.active !== false && (
                          <button
                            type="button"
                            onClick={() =>
                              openAlarmComposer({
                                userId: emp.id,
                                userName: emp.name,
                              })
                            }
                            className={`min-h-[34px] px-2.5 rounded-lg border font-bold inline-flex items-center gap-1 cursor-pointer ${
                              isEmpOnline
                                ? 'border-red-300 bg-red-600 hover:bg-red-700 text-white'
                                : 'border-red-200 text-red-700 hover:bg-red-50'
                            }`}
                          >
                            <BellRing className="w-3.5 h-3.5" />
                            <span>{t('Pigisha Alarm', 'Ring Alarm')}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={exportingDossierId === emp.id}
                          onClick={async () => {
                            setExportingDossierId(emp.id);
                            try {
                              await downloadStaffKycDossierPdf(buildDossierFromStaff(emp));
                              setFeedback({
                                type: 'ok',
                                text: t(
                                  `Faili kamili la KYC la ${emp.name} limepakuliwa (PDF).`,
                                  `${emp.name}'s full KYC dossier PDF downloaded.`
                                ),
                              });
                            } catch (err) {
                              setFeedback({
                                type: 'err',
                                text:
                                  err instanceof Error
                                    ? err.message
                                    : t('Imeshindwa kutengeneza Faili la KYC.', 'Failed to export KYC dossier.'),
                              });
                            } finally {
                              setExportingDossierId(null);
                            }
                          }}
                          className="min-h-[34px] px-2.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 font-semibold text-blue-900 inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                          title={t('Pakua Faili Kamili la KYC (Picha, ID, Cheti & Mdhamini)', 'Download Full KYC Dossier PDF')}
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>{exportingDossierId === emp.id ? '...' : t('Faili (PDF)', 'KYC PDF')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditStaff(emp)}
                          className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold text-slate-700 cursor-pointer"
                        >
                          {t('Hariri', 'Edit')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResetTarget(emp);
                            setResetCodeValue('');
                          }}
                          className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold text-royal-900 cursor-pointer"
                        >
                          {t('Badili Namba', 'Reset Code')}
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
                              {emp.active === false ? t('Washa Tena', 'Reactivate') : t('Sitisha', 'Deactivate')}
                            </button>
                            {confirmDeleteStaffId === emp.id ? (
                              <>
                                <button
                                  type="button"
                                  disabled={submitting}
                                  onClick={() => void handleDeleteStaff(emp)}
                                  className="min-h-[34px] px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer disabled:opacity-60"
                                >
                                  {submitting ? t('Inafuta...', 'Deleting...') : t('Thibitisha Futa', 'Confirm Delete')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteStaffId(null)}
                                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 text-slate-600 font-semibold cursor-pointer"
                                >
                                  {t('Ghairi', 'Cancel')}
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteStaffId(emp.id)}
                                className="min-h-[34px] px-2.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>{t('Futa', 'Delete')}</span>
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 3: FLEET SESSIONS (OWNER ONLY) */}
          {tab === 'FLEET' && isOwner && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display font-bold text-sm text-royal-950">
                    {t('Vifaa Vyote vya Wafanyakazi Vilivyounganishwa', 'All Connected Staff Devices')} ({fleetSessions.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    {t(
                      'Angalia kifaa kilicho online, mahali kilipo, pigisha alarm au tenga kifaa chochote kwa mbali.',
                      'Inspect online devices, live location, ring a specific device alarm, or revoke remotely.'
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadFleetSessions()}
                  className="min-h-[36px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  <span>{t('Onyesha Upya', 'Refresh')}</span>
                </button>
              </div>

              {alarmTarget && (
                <form
                  onSubmit={handleSendAlarm}
                  className="border-2 border-red-300 bg-red-50 rounded-2xl p-4 space-y-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-red-950 flex items-center gap-1.5">
                      <BellRing className="w-4 h-4 text-red-600" />
                      <span>
                        {t(
                          `Pigisha Alarm: ${alarmTarget.userName}`,
                          `Ring Alarm: ${alarmTarget.userName}`
                        )}
                        {alarmTarget.deviceLabel ? ` · ${alarmTarget.deviceLabel}` : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAlarmTarget(null)}
                      className="text-red-700 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      maxLength={240}
                      value={alarmMessage}
                      onChange={(e) => setAlarmMessage(e.target.value)}
                      placeholder={t('Andika ujumbe wa alarm...', 'Type alarm message...')}
                      className="flex-1 h-10 px-3 rounded-xl border border-red-300 bg-white text-royal-950"
                    />
                    <button
                      type="submit"
                      disabled={sendingAlarm}
                      className="min-h-[40px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <BellRing className="w-4 h-4" />
                      <span>{sendingAlarm ? t('Inapiga...', 'Ringing...') : t('Pigisha Sasa', 'Send Alarm')}</span>
                    </button>
                  </div>
                  <label className="flex items-center gap-2 text-[11px] text-red-900 font-medium cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={alarmSendSms}
                      onChange={(e) => setAlarmSendSms(e.target.checked)}
                      className="rounded border-red-400 accent-red-600"
                    />
                    <span>
                      {t(
                        'Tuma pia SMS ya dharura ([AVALON ALARM]) ikipigwa app ikiwa imefungwa',
                        'Also send urgent SMS ([AVALON ALARM]) to wake phone if app is closed'
                      )}
                    </span>
                  </label>
                </form>
              )}

              <div className="border border-slate-200 rounded-2xl divide-y divide-slate-100 text-xs">
                {fleetSessions.map((s) => {
                  const ps = presenceBySid.get(s.sid);
                  const isDevOnline = Boolean(ps?.isOnline);
                  return (
                    <div
                      key={s.sid}
                      className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-bold text-royal-950 flex flex-wrap items-center gap-1.5">
                          <span
                            className={`w-2 h-2 rounded-full ${
                              isDevOnline ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'
                            }`}
                          />
                          <span>{s.userName}</span>
                          <span>· {s.userRole}</span>
                          <span className="font-normal text-slate-600">· {s.deviceLabel}</span>
                          <span
                            className={`text-[11px] font-bold ${
                              isDevOnline ? 'text-emerald-700' : 'text-slate-400'
                            }`}
                          >
                            · {isDevOnline ? 'ONLINE' : 'Offline'}
                          </span>
                        </div>
                        <div className="text-slate-500 font-mono text-[11px] tabular-nums">
                          {s.deviceId} · IP {s.ipAddress || 'n/a'} · {formatDateTime(ps?.lastSeenAt || s.lastSeenAt)}
                          {s.isCurrent ? ` · (${t('Kikao cha Sasa', 'Current Session')})` : ''}
                        </div>
                        <div className="text-[11px] flex flex-wrap items-center gap-x-3 gap-y-1">
                          {renderLocationBadge(ps?.location)}
                          {ps?.appRoute && (
                            <span className="text-slate-400 font-mono">{ps.appRoute}</span>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 self-start sm:self-auto shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            openAlarmComposer({
                              userId: s.userId,
                              userName: s.userName || 'Staff',
                              sid: s.sid,
                              deviceLabel: s.deviceLabel,
                            })
                          }
                          className={`min-h-[34px] px-2.5 rounded-lg border font-bold inline-flex items-center gap-1 cursor-pointer ${
                            isDevOnline
                              ? 'border-red-300 bg-red-600 hover:bg-red-700 text-white'
                              : 'border-red-200 text-red-700 hover:bg-red-50'
                          }`}
                        >
                          <BellRing className="w-3.5 h-3.5" />
                          <span>{t('Alarm', 'Alarm')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRevokeSession(s.sid, s.isCurrent, 'FLEET')}
                          className="min-h-[34px] px-3 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{t('Sitisha', 'Revoke')}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
                {fleetSessions.length === 0 && (
                  <div className="p-4 text-slate-500">{t('Hakuna vikao vya vifaa vilivyo wazi.', 'No fleet sessions active.')}</div>
                )}
              </div>

              <AuthorizedBranchDevicesPanel
                authFetch={authFetch}
                branches={[
                  ...businessBranches.map((b) => {
                    const biz = businesses.find((x) => x.id === b.businessId);
                    return {
                      id: b.id,
                      name: b.name,
                      groupLabel: biz ? biz.name : 'Store',
                    };
                  }),
                  ...moneyBranches.map((b) => ({
                    id: b.id,
                    name: b.name,
                    groupLabel: 'Cash Point',
                  })),
                ]}
              />
            </div>
          )}

          {/* TAB 4: BACKUPS & DISASTER RECOVERY (OWNER ONLY) */}
          {tab === 'BACKUPS' && isOwner && (
            <div className="space-y-4 text-xs">
              {serverHealth?.server && (
                <div
                  className={`p-4 rounded-2xl border space-y-2.5 ${
                    serverHealth.server.memory.swapRiskHigh
                      ? 'bg-amber-50 border-amber-300 text-amber-950'
                      : 'bg-slate-50 border-slate-200 text-royal-950'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-display font-bold text-sm flex items-center gap-1.5">
                        <Database className="w-4 h-4 text-royal-800" />
                        <span>{t('Afya ya Seva (RAM & Disk Guard)', 'Server Health (RAM & Disk Guard)')}</span>
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5 tabular-nums">
                        RAM App: <strong>{serverHealth.server.memory.rssMb} MB</strong> ·{' '}
                        Free OS RAM: <strong>{serverHealth.server.memory.systemFreeMb} / {serverHealth.server.memory.systemTotalMb} MB</strong> ·{' '}
                        DB: <strong>{serverHealth.server.storage.dbSizeKb} KB</strong> ·{' '}
                        WAL: <strong>{serverHealth.server.storage.walSizeKb} KB</strong> ·{' '}
                        Backups: <strong>{serverHealth.server.storage.backupsSizeKb} KB</strong>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={cleaningServer}
                      onClick={() => void handleRunServerCleanup()}
                      className="min-h-[36px] px-3.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-royal-950 font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${cleaningServer ? 'animate-spin' : ''}`} />
                      <span>
                        {cleaningServer
                          ? t('Inasafisha...', 'Cleaning...')
                          : t('Safisha Kumbukumbu & WAL', 'Prune Logs & Truncate WAL')}
                      </span>
                    </button>
                  </div>
                  {serverHealth.server.memory.swapRiskHigh && (
                    <div className="text-[11px] font-semibold text-amber-900">
                      {t(
                        'Tahadhari: RAM iliyo wazi iko chini. Epuka kuwasha WhatsApp Web + AI + Export kubwa kwa sekunde moja, au safisha WAL hapo juu.',
                        'Warning: Free server RAM is low. Avoid concurrent WhatsApp bridge reconnect + heavy exports, or run WAL cleanup above.'
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display font-bold text-sm text-royal-950">
                    {t('Nakala za Akiba (Backups) & Uhakiki wa Urejeshaji', 'Database Backups & Isolated Restore Verification')}
                  </h3>
                  <p className="text-slate-500">
                    {t('Usimbaji fiche:', 'Encryption:')}{' '}
                    <strong>
                      {backupSummary?.encryptionConfigured
                        ? t('AES-256-GCM Inafanya Kazi', 'AES-256-GCM Active')
                        : t('Ufunguo wa Majaribio (Dev Key)', 'Unencrypted Dev Key')}
                    </strong>{' '}
                    · {t('Sehemu ya Nje:', 'Off-site Target:')}{' '}
                    <strong>{backupSummary?.offsiteBackupDir || t('Ndani Pekee (Local Only)', 'Local Only')}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleCreateBackup()}
                  className="min-h-[40px] px-4 rounded-xl bg-royal-900 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Plus className="w-4 h-4 text-amber-400" />
                  <span>{submitting ? t('Inaunda Nakala...', 'Creating Backup...') : t('Unda Nakala ya Akiba', 'Create Backup Snapshot')}</span>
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
                      {t('Jaribio la Urejeshaji', 'Isolated Restore Drill')} ({restoreTestResult.testedFileName}) ·{' '}
                      {t('Uadilifu:', 'Integrity:')} {restoreTestResult.integrityCheck} ·{' '}
                      {t('Hitilafu za FK:', 'FK Violations:')} {restoreTestResult.foreignKeyViolations}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] tabular-nums">
                    SHA-256: {restoreTestResult.checksumSha256.slice(0, 24)}... · {t('Majedwali yaliyokaguliwa:', 'Tables verified:')}{' '}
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
                        {bak.encrypted ? t('Imesimbwa fiche', 'Encrypted') : t('Maandishi wazi', 'Plaintext')} ·{' '}
                        {Math.round(bak.sizeBytes / 1024)} KB · {t('Hali:', 'Status:')} {bak.status}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={async () => {
                          try {
                            const res = await authFetch(`/api/admin/backups/${bak.id}/download`);
                            if (!res.ok) {
                              const data = (await res.json().catch(() => ({}))) as { error?: string };
                              setFeedback({ type: 'err', text: data.error || t('Imeshindikana kupakua backup.', 'Failed to download backup.') });
                              return;
                            }
                            const blob = await res.blob();
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement('a');
                            a.href = url;
                            a.download = bak.fileName;
                            document.body.appendChild(a);
                            a.click();
                            a.remove();
                            URL.revokeObjectURL(url);
                            setFeedback({ type: 'ok', text: t(`Imepakuliwa: ${bak.fileName}`, `Downloaded: ${bak.fileName}`) });
                          } catch {
                            setFeedback({ type: 'err', text: t('Hitilafu ya mtandao kupakua backup.', 'Network error downloading backup.') });
                          }
                        }}
                        className="min-h-[36px] px-3 rounded-lg bg-royal-900 hover:bg-royal-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <Download className="w-3.5 h-3.5 text-amber-400" />
                        <span>{t('Pakua', 'Download')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleTestRestore(bak.id)}
                        className="min-h-[36px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold text-royal-900 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>{t('Jaribu Urejeshaji', 'Test Isolated Restore')}</span>
                      </button>
                    </div>
                  </div>
                ))}
                {(backupSummary?.recentBackups || []).length === 0 && (
                  <div className="p-4 text-slate-500">
                    {t(
                      'Hakuna nakala za akiba zilizoundwa bado. Bonyeza "Unda Nakala ya Akiba" kuunda na kuhakiki moja.',
                      'No backup snapshots created yet. Click "Create Backup Snapshot" to generate and verify one.'
                    )}
                  </div>
                )}
              </div>

              {onFreshStart && (
                <div className="border border-red-200 bg-red-50/60 rounded-2xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="font-display font-bold text-sm text-red-950">
                        {t('Futa Miamala Yote & Anza Upya (000)', 'Delete All Transactions & Fresh Start (000)')}
                      </h4>
                      <p className="text-[11px] text-red-800 mt-0.5">
                        {t(
                          'Futa miamala yote ya majaribio, rudisha Cash in Hand na Float za mitandao yote kuwa 0, na usawazishe Cloud kiotomatiki ili uanze upya.',
                          'Clear all test transactions, reset Cash in Hand and all network Floats to 0, and sync to Cloud automatically for a clean start.'
                        )}
                      </p>
                    </div>
                    {freshStartConfirm === 'NONE' ? (
                      <button
                        type="button"
                        onClick={() => setFreshStartConfirm('SELECT')}
                        className="min-h-[38px] px-3.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer"
                      >
                        {t('Anza Upya (000)', 'Fresh Start (000)')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setFreshStartConfirm('NONE')}
                        className="min-h-[36px] px-3 rounded-xl border border-slate-200 bg-white text-slate-700 font-semibold cursor-pointer"
                      >
                        {t('Ghairi', 'Cancel')}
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
                                    text: t(
                                      'Miamala yote imefutwa na Cash/Float zote ni 000. Nenda Matawi uweke Float na Cash mpya.',
                                      'All transactions deleted and all Cash/Floats reset to 000. Visit Branches to set new balances.'
                                    ),
                                  }
                                : { type: 'err', text: res.error || t('Imeshindwa kufanya reset.', 'Reset failed.') }
                            );
                          } finally {
                            setSubmitting(false);
                          }
                        }}
                        className="min-h-[38px] px-3.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-royal-950 font-bold cursor-pointer disabled:opacity-60"
                      >
                        {t('Futa Miamala ya Wakala & Zero Cash/Float', 'Clear Agent Transactions & Zero Cash/Float')}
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
                                    text: t(
                                      'Taarifa zote (Miamala + Mauzo POS + Print Logs + Demo) zimefutwa kabisa hadi 000!',
                                      'All records (Transactions + POS Sales + Print Logs + Demo) completely reset to 000!'
                                    ),
                                  }
                                : { type: 'err', text: res.error || t('Imeshindwa kufanya full reset.', 'Full reset failed.') }
                            );
                            await loadStaff();
                          } finally {
                            setSubmitting(false);
                          }
                        }}
                        className="min-h-[38px] px-3.5 rounded-xl bg-red-700 hover:bg-red-800 text-white font-bold cursor-pointer disabled:opacity-60"
                      >
                        {t('Futa Kila Kitu 000 (Miamala + POS + Demo)', 'Reset Everything 000 (Tx + POS + Demo)')}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 5: GO-LIVE READINESS (OWNER ONLY) */}
          {tab === 'LAUNCH' && isOwner && (
            <div className="space-y-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
                <div>
                  <h3 className="font-display font-bold text-base text-royal-950">
                    {t(
                      'Ukaguzi wa Uzinduzi Rasmi (Januari Mwishoni / Februari)',
                      'Official Go-Live Readiness Audit (Late Jan / Feb)'
                    )}
                  </h3>
                  <p className="text-slate-600 mt-0.5">
                    {t(
                      'Hali halisi ya mfumo kwa Bukoba Stationery + Cash Point, Geita Nyankumbu Salon, na DLDM + Cash Point.',
                      'Live readiness check across Bukoba Stationery + Cash Point, Geita Nyankumbu Salon, and DLDM + Cash Point.'
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {launchReport && (
                    <span className="font-mono font-bold text-sm text-royal-950 tabular-nums">
                      {launchReport.readyCount}/{launchReport.totalChecks}{' '}
                      {t('Tayari', 'Ready')}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={loadingLaunch}
                    onClick={() => void loadLaunchReadiness()}
                    className="min-h-[36px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 font-semibold text-royal-950 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingLaunch ? 'animate-spin' : ''}`} />
                    <span>{t('Kagua Upya', 'Re-check')}</span>
                  </button>
                </div>
              </div>

              {loadingLaunch && !launchReport ? (
                <div className="py-8 text-center text-slate-500">
                  {t('Inakagua mfumo...', 'Running live readiness audit...')}
                </div>
              ) : launchReport ? (
                <>
                  <div className="border border-slate-200 rounded-2xl divide-y divide-slate-100 bg-white">
                    {launchReport.checks.map((chk) => {
                      const handleAction = () => {
                        if (chk.actionTarget === 'PURGE_DEMO') {
                          setTab('STAFF');
                          return;
                        }
                        if (chk.actionTarget === 'OPEN_STAFF') {
                          setTab('STAFF');
                          return;
                        }
                        if (chk.actionTarget === 'OPEN_SECURITY') {
                          setTab('DEVICES');
                          return;
                        }
                        if (chk.actionTarget === 'OPEN_BACKUPS') {
                          setTab('BACKUPS');
                          return;
                        }
                        onLaunchAction?.(chk.actionTarget);
                      };

                      return (
                        <div
                          key={chk.id}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              {chk.status === 'READY' ? (
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                              ) : (
                                <AlertTriangle
                                  className={`w-4 h-4 shrink-0 ${
                                    chk.status === 'PARTIAL' ? 'text-amber-600' : 'text-red-600'
                                  }`}
                                />
                              )}
                              <span className="font-display font-bold text-sm text-royal-950">
                                {lang === 'sw' ? chk.titleSw : chk.titleEn}
                              </span>
                              <span
                                className={`font-semibold text-[11px] ${
                                  chk.status === 'READY'
                                    ? 'text-emerald-700'
                                    : chk.status === 'PARTIAL'
                                    ? 'text-amber-700'
                                    : 'text-red-700'
                                }`}
                              >
                                ·{' '}
                                {chk.status === 'READY'
                                  ? t('TAYARI', 'READY')
                                  : chk.status === 'PARTIAL'
                                  ? t('SEHEMU', 'PARTIAL')
                                  : t('INAHITAJIKA', 'ACTION NEEDED')}
                              </span>
                            </div>
                            <p className="text-slate-600 leading-relaxed pl-6">
                              {lang === 'sw' ? chk.detailSw : chk.detailEn}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={handleAction}
                            className="min-h-[36px] px-3.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 font-semibold text-royal-950 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer"
                          >
                            <span>{lang === 'sw' ? chk.actionLabelSw : chk.actionLabelEn}</span>
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {/* Production Infrastructure & Secrets Check (booleans only, never exposes raw secrets) */}
                  <div className="border border-slate-200 rounded-2xl p-4 bg-slate-50/70 space-y-2.5">
                    <div className="font-display font-bold text-sm text-royal-950">
                      {t('Hali ya Mazingira ya Uzalishaji & Cloud', 'Production Environment & Cloud Status')}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-[11px] text-slate-700 tabular-nums">
                      <div>
                        Firebase Cloud Vault:{' '}
                        <strong className={firebaseUser ? 'text-emerald-700' : 'text-amber-700'}>
                          {firebaseUser ? t('Imeunganishwa', 'Connected') : t('Bado', 'Not connected')}
                        </strong>
                      </div>
                      <div>
                        Session Secret:{' '}
                        <strong className={launchReport.metrics.sessionSecretConfigured ? 'text-emerald-700' : 'text-slate-800'}>
                          {launchReport.metrics.sessionSecretConfigured ? 'Configured' : 'Runtime fallback'}
                        </strong>
                      </div>
                      <div>
                        AES-256 Backup Key:{' '}
                        <strong className={launchReport.metrics.backupEncryptionConfigured ? 'text-emerald-700' : 'text-amber-700'}>
                          {launchReport.metrics.backupEncryptionConfigured ? 'Active' : 'Dev key'}
                        </strong>
                      </div>
                      <div>
                        WhatsApp Bridge:{' '}
                        <strong className={launchReport.metrics.whatsappConnected ? 'text-emerald-700' : 'text-amber-700'}>
                          {launchReport.metrics.whatsappConnected
                            ? t('Live Connected', 'Live Connected')
                            : launchReport.metrics.whatsappState}
                        </strong>
                      </div>
                      <div>
                        Email SMTP / Webhook:{' '}
                        <strong className={launchReport.metrics.emailConfigured ? 'text-emerald-700' : 'text-amber-700'}>
                          {launchReport.metrics.emailConfigured ? t('Tayari', 'Configured') : t('Bado', 'Not set')}
                        </strong>
                      </div>
                      <div>
                        Print Watcher PC:{' '}
                        <strong className={launchReport.metrics.pwOnlineDevicesCount > 0 ? 'text-emerald-700' : 'text-amber-700'}>
                          {launchReport.metrics.pwOnlineDevicesCount}/{launchReport.metrics.pwActiveDevicesCount} Online
                        </strong>
                      </div>
                    </div>
                  </div>

                  {/* Day-1 Cutover Action Bar */}
                  <div className="border border-slate-200 rounded-2xl p-4 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="font-display font-bold text-sm text-royal-950">
                        {t('Hatua ya Mwisho Siku ya Kufungua (Day-1 Cutover)', 'Opening Day Cutover Action')}
                      </div>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        {t(
                          'Ukimaliza majaribio na uweke maduka yako halisi, tumia "Anza Upya (000)" kufuta miamala/mauzo yote ya majaribio na kuanza siku ya 1 safi.',
                          'Once testing is done and real shops are added, use "Fresh Start (000)" to wipe test sales/transactions while keeping contracts & PC setups.'
                        )}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {launchReport.metrics.demoUsersCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setTab('STAFF')}
                          className="min-h-[38px] px-3.5 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 font-semibold cursor-pointer whitespace-nowrap"
                        >
                          {t('Futa Akaunti za Demo', 'Purge Demo Data')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setTab('BACKUPS');
                          setFreshStartConfirm('SELECT');
                        }}
                        className="min-h-[38px] px-4 rounded-xl bg-royal-900 hover:bg-royal-800 text-white font-semibold cursor-pointer whitespace-nowrap"
                      >
                        {t('Fungua Fresh Start (000)', 'Open Fresh Start (000)')}
                      </button>
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          )}
        </div>
      </div>
      {isOwner && (
        <AvalonSealModal
          isOpen={sealModalOpen}
          onClose={() => setSealModalOpen(false)}
          canRevealHiddenKey={isOwner}
          authFetch={authFetch}
        />
      )}
      {zoomedKycImage && (
        <div
          className="fixed inset-0 z-[70] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setZoomedKycImage(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 max-w-2xl w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-[#071942] text-white flex items-center justify-between gap-2">
              <span className="font-semibold text-xs sm:text-sm truncate">
                {zoomedKycImage.title}
              </span>
              <button
                type="button"
                onClick={() => setZoomedKycImage(null)}
                className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
                aria-label={t('Funga', 'Close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 bg-slate-50 flex items-center justify-center max-h-[75vh] overflow-auto">
              <img
                src={zoomedKycImage.url}
                alt={zoomedKycImage.title}
                className="max-w-full max-h-[68vh] rounded-xl object-contain border border-slate-200"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
