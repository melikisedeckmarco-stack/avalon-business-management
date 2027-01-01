import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Calculator,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileBadge2,
  FileText,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  Store,
  User,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import type { OfficialIdType } from '../types.ts';
import { useLanguage } from '../i18n.tsx';
import { formatTzs } from '../utils/formatters.ts';
import { downloadAvalonPayReceiptPng } from '../utils/avalonPayReceiptPng.ts';
import { calculateAvalonPayFee } from './AvalonPayBlueprintView.tsx';
import { QrCodeBox } from './QrCodeBox.tsx';
import {
  AvalonPayAgentPortalTab,
  AvalonPayPublicAgentsDirectory,
} from './AvalonPayAgentPortalTab.tsx';

async function compressAgentUpgradePhoto(
  file: File,
  maxDim: number,
  maxBytes: number
): Promise<string> {
  if (!/^image\/(jpeg|jpg|png|webp)$/i.test(file.type)) {
    throw new Error('Chagua picha ya JPG, PNG au WebP.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Imeshindwa kusoma picha.'));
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
    for (const q of [0.84, 0.72, 0.6, 0.48]) {
      const url = canvas.toDataURL('image/jpeg', q);
      if (url.length <= maxBytes) return url;
    }
    throw new Error('Picha ni kubwa sana. Chagua picha ndogo.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export type AvalonPayPublicModalTab =
  | 'PREVIEW'
  | 'OPEN_ACCOUNT'
  | 'MY_ACCOUNT'
  | 'AGENT_PORTAL';

interface PublicAvalonPayPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: AvalonPayPublicModalTab;
}

interface AvalonPayPublicStatus {
  mode: 'PRE_LICENSED' | 'LICENSED_LIVE';
  isRegistered: boolean;
  licenseRef: string;
  activatedAt: string | null;
  accountCount: number;
}

interface CustomerWalletProfile {
  accountNo: string;
  fullName: string;
  phone: string;
  nidaNumber: string;
  passportPhotoUrl?: string;
  nidaPhotoUrl?: string;
  balanceTzs: number;
  status: 'TRIAL' | 'ACTIVE' | 'FROZEN';
  createdAt: string;
  lastLoginAt: string | null;
}

const CUSTOMER_TOKEN_STORAGE_KEY = 'avalon_pay_customer_token_v1';

export const PublicAvalonPayPreviewModal: React.FC<PublicAvalonPayPreviewModalProps> = ({
  isOpen,
  onClose,
  initialTab = 'OPEN_ACCOUNT',
}) => {
  const { t, lang } = useLanguage();
  const [innerTab, setInnerTab] = useState<AvalonPayPublicModalTab>(initialTab);
  const [liveStatus, setLiveStatus] = useState<AvalonPayPublicStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);

  // Read-only Fee Preview state
  const [sampleAmount, setSampleAmount] = useState(10_000);
  const [feeMode, setFeeMode] = useState<'SENDER_PAYS' | 'DEDUCT_FROM_AMOUNT'>('SENDER_PAYS');

  // Action feedback (from server 403/503 gate or wallet updates)
  const [actionBusy, setActionBusy] = useState(false);
  const [actionNotice, setActionNotice] = useState<{
    type: 'ok' | 'blocked' | 'err';
    text: string;
  } | null>(null);

  // Trial Account Registration Form
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [nidaNumber, setNidaNumber] = useState('');
  const [signupPassportPhotoUrl, setSignupPassportPhotoUrl] = useState('');
  const [signupNidaPhotoUrl, setSignupNidaPhotoUrl] = useState('');
  const [uploadingSignupPhoto, setUploadingSignupPhoto] = useState<'PASSPORT' | 'NIDA' | null>(null);
  const [pin, setPin] = useState('');
  const [acceptedTrialTerms, setAcceptedTrialTerms] = useState(true);
  const [submittingAccount, setSubmittingAccount] = useState(false);
  const [createdAccount, setCreatedAccount] = useState<{
    accountNo: string;
    fullName: string;
    status: string;
    message: string;
  } | null>(null);

  // Customer Login & Wallet Dashboard state
  const [customerToken, setCustomerToken] = useState<string>(() => {
    try {
      return typeof window !== 'undefined'
        ? sessionStorage.getItem(CUSTOMER_TOKEN_STORAGE_KEY) || ''
        : '';
    } catch {
      return '';
    }
  });
  const [walletProfile, setWalletProfile] = useState<CustomerWalletProfile | null>(null);
  const [walletLoading, setWalletLoading] = useState(false);
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPin, setLoginPin] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [showBalance, setShowBalance] = useState(true);
  const [copiedField, setCopiedField] = useState<'acc' | 'phone' | null>(null);

  // Profile NIDA & KYC Photo editor
  const [nidaEditValue, setNidaEditValue] = useState('');
  const [profilePassportPhotoUrl, setProfilePassportPhotoUrl] = useState('');
  const [profileNidaPhotoUrl, setProfileNidaPhotoUrl] = useState('');
  const [uploadingProfilePhoto, setUploadingProfilePhoto] = useState<'PASSPORT' | 'NIDA' | null>(null);
  const [savingNida, setSavingNida] = useState(false);

  // Change PIN form
  const [showPinForm, setShowPinForm] = useState(false);
  const [currentPinInput, setCurrentPinInput] = useState('');
  const [newPinInput, setNewPinInput] = useState('');
  const [confirmNewPinInput, setConfirmNewPinInput] = useState('');
  const [changingPin, setChangingPin] = useState(false);

  // Verified Agent Lookup state (Privacy-safe: business name & till only, NO float/PIN)
  const [tillLookupInput, setTillLookupInput] = useState('');
  const [lookedUpAgent, setLookedUpAgent] = useState<{
    agentCode: string;
    tillNumber: string;
    businessName: string;
    region: string;
    districtArea: string;
    status: 'ACTIVE' | 'TRIAL';
  } | null>(null);
  const [lookingUpAgent, setLookingUpAgent] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  // Customer Cash-Out at Agent Till state
  const [showCashOutForm, setShowCashOutForm] = useState(false);
  const [cashOutTill, setCashOutTill] = useState('');
  const [cashOutAmount, setCashOutAmount] = useState('');
  const [cashOutPin, setCashOutPin] = useState('');
  const [cashOutBusy, setCashOutBusy] = useState(false);
  const [cashOutError, setCashOutError] = useState<string | null>(null);
  const [cashOutSuccessTx, setCashOutSuccessTx] = useState<{
    refCode: string;
    txType: 'AGENT_WITHDRAW';
    amountTzs: number;
    feeTzs: number;
    agentBusinessName: string;
    tillNumber: string;
    balanceAfterTzs: number;
    createdAt: string;
    isTrial: boolean;
  } | null>(null);

  // Customer Account Transaction Ledger
  const [customerTxs, setCustomerTxs] = useState<any[]>([]);
  const [loadingCustomerTxs, setLoadingCustomerTxs] = useState(false);

  // Upgrade Customer to Official Agent Modal/Form state
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [upgradeBusinessName, setUpgradeBusinessName] = useState('');
  const [upgradeOwnerName, setUpgradeOwnerName] = useState('');
  const [upgradeIdType, setUpgradeIdType] = useState<OfficialIdType>('NIDA');
  const [upgradeNida, setUpgradeNida] = useState('');
  const [upgradeDob, setUpgradeDob] = useState('');
  const [upgradeAddress, setUpgradeAddress] = useState('');
  const [upgradePhotoUrl, setUpgradePhotoUrl] = useState('');
  const [upgradeIdPhotoUrl, setUpgradeIdPhotoUrl] = useState('');
  const [uploadingUpgradePhoto, setUploadingUpgradePhoto] = useState<'FACE' | 'ID' | null>(null);
  const [upgradeRegion, setUpgradeRegion] = useState('Dar es Salaam');
  const [upgradeDistrict, setUpgradeDistrict] = useState('');
  const [upgradeGuarantorName, setUpgradeGuarantorName] = useState('');
  const [upgradeGuarantorPhone, setUpgradeGuarantorPhone] = useState('');
  const [upgradeFloatTzs, setUpgradeFloatTzs] = useState('200000');
  const [upgradingAgent, setUpgradingAgent] = useState(false);
  const [upgradeError, setUpgradeError] = useState<string | null>(null);
  const [upgradeSuccessMsg, setUpgradeSuccessMsg] = useState<string | null>(null);

  const persistCustomerToken = useCallback((token: string) => {
    setCustomerToken(token);
    try {
      if (token) sessionStorage.setItem(CUSTOMER_TOKEN_STORAGE_KEY, token);
      else sessionStorage.removeItem(CUSTOMER_TOKEN_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const loadCustomerTxs = useCallback(async (tokenToUse: string) => {
    if (!tokenToUse) {
      setCustomerTxs([]);
      return;
    }
    setLoadingCustomerTxs(true);
    try {
      const res = await fetch('/api/public/avalon-pay/customer-txs', {
        headers: { Authorization: `Bearer ${tokenToUse}` },
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.txs)) {
          setCustomerTxs(data.txs);
        }
      }
    } catch {
      // Ignore
    } finally {
      setLoadingCustomerTxs(false);
    }
  }, []);

  const loadCustomerProfile = useCallback(
    async (tokenToUse: string) => {
      if (!tokenToUse) {
        setWalletProfile(null);
        setCustomerTxs([]);
        return;
      }
      setWalletLoading(true);
      try {
        const res = await fetch('/api/public/avalon-pay/me', {
          headers: { Authorization: `Bearer ${tokenToUse}` },
        });
        if (!res.ok) {
          persistCustomerToken('');
          setWalletProfile(null);
          setCustomerTxs([]);
          return;
        }
        const data = (await res.json()) as { account?: CustomerWalletProfile };
        if (data.account) {
          setWalletProfile(data.account);
          setNidaEditValue(data.account.nidaNumber || '');
          setProfilePassportPhotoUrl(data.account.passportPhotoUrl || '');
          setProfileNidaPhotoUrl(data.account.nidaPhotoUrl || '');
          void loadCustomerTxs(tokenToUse);
        }
      } catch {
        // Keep safe state on transient offline errors
      } finally {
        setWalletLoading(false);
      }
    },
    [persistCustomerToken, loadCustomerTxs]
  );

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setInnerTab(initialTab);
    setStatusLoading(true);
    setActionNotice(null);
    fetch('/api/public/avalon-pay/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: AvalonPayPublicStatus | null) => {
        if (active && data) setLiveStatus(data);
      })
      .catch(() => {
        // Keep safe default (PRE_LICENSED) on error
      })
      .finally(() => {
        if (active) setStatusLoading(false);
      });
    if (customerToken) {
      void loadCustomerProfile(customerToken);
    }
    return () => {
      active = false;
    };
  }, [isOpen, initialTab, customerToken, loadCustomerProfile]);

  if (!isOpen) return null;

  const isRegistered = Boolean(liveStatus?.isRegistered);
  const feeMeta = calculateAvalonPayFee(sampleAmount);
  const senderDebit = feeMode === 'SENDER_PAYS' ? sampleAmount + feeMeta.fee : sampleAmount;
  const receiverGets =
    feeMode === 'SENDER_PAYS' ? sampleAmount : Math.max(0, sampleAmount - feeMeta.fee);

  const copyText = (value: string, field: 'acc' | 'phone') => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(value).catch(() => {});
    }
    setCopiedField(field);
    window.setTimeout(() => setCopiedField(null), 1800);
  };

  const handleServerGatedAction = async (
    endpoint: 'deposit' | 'withdraw' | 'transfer'
  ) => {
    setActionBusy(true);
    setActionNotice(null);
    try {
      const res = await fetch(`/api/public/avalon-pay/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: sampleAmount }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setActionNotice({
        type: 'blocked',
        text:
          data.error ||
          t(
            'Huduma ya Avalon Pay bado haijasajiliwa rasmi na Benki Kuu ya Tanzania (BoT).',
            'Avalon Pay is not yet licensed by the Bank of Tanzania (BoT).'
          ),
      });
    } catch {
      setActionNotice({
        type: 'err',
        text: t(
          'Imeshindwa kuwasiliana na seva. Tafadhali jaribu tena.',
          'Unable to reach server. Please try again.'
        ),
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handlePickSignupPhoto = async (
    kind: 'PASSPORT' | 'NIDA',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setActionNotice(null);
    setUploadingSignupPhoto(kind);
    try {
      const dataUrl = await compressAgentUpgradePhoto(
        file,
        kind === 'PASSPORT' ? 480 : 880,
        kind === 'PASSPORT' ? 220_000 : 320_000
      );
      if (kind === 'PASSPORT') setSignupPassportPhotoUrl(dataUrl);
      else setSignupNidaPhotoUrl(dataUrl);
    } catch (err) {
      setActionNotice({
        type: 'err',
        text: err instanceof Error ? err.message : t('Imeshindwa kupakia picha.', 'Upload failed.'),
      });
    } finally {
      setUploadingSignupPhoto(null);
    }
  };

  const handleOpenAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionNotice(null);
    setSubmittingAccount(true);
    try {
      const res = await fetch('/api/public/avalon-pay/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: fullName.trim(),
          phone: phone.trim(),
          nidaNumber: nidaNumber.trim(),
          passportPhotoUrl: signupPassportPhotoUrl,
          nidaPhotoUrl: signupNidaPhotoUrl,
          pin: pin.trim(),
          acceptedTrialTerms,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
        account?: { accountNo: string; fullName: string; status: string };
      };
      if (!res.ok || !data.account) {
        setActionNotice({
          type: 'err',
          text:
            data.error ||
            t('Imeshindwa kufungua akaunti ya majaribio.', 'Failed to open account.'),
        });
        return;
      }
      setCreatedAccount({
        accountNo: data.account.accountNo,
        fullName: data.account.fullName,
        status: data.account.status,
        message: data.message || '',
      });
      setLoginIdentifier(data.account.accountNo);
      setFullName('');
      setPhone('');
      setNidaNumber('');
      setSignupPassportPhotoUrl('');
      setSignupNidaPhotoUrl('');
      setPin('');
      setLiveStatus((prev) =>
        prev ? { ...prev, accountCount: prev.accountCount + 1 } : prev
      );
    } catch {
      setActionNotice({
        type: 'err',
        text: t('Hitilafu ya mtandao. Jaribu tena.', 'Network error. Please retry.'),
      });
    } finally {
      setSubmittingAccount(false);
    }
  };

  const handleCustomerLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionNotice(null);
    setLoginBusy(true);
    try {
      const res = await fetch('/api/public/avalon-pay/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: loginIdentifier.trim(),
          pin: loginPin.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        token?: string;
        account?: CustomerWalletProfile;
        error?: string;
      };
      if (!res.ok || !data.token || !data.account) {
        setActionNotice({
          type: 'err',
          text: data.error || t('Imeshindwa kuingia. Hakiki taarifa zako.', 'Sign in failed.'),
        });
        return;
      }
      persistCustomerToken(data.token);
      setWalletProfile(data.account);
      setNidaEditValue(data.account.nidaNumber || '');
      setProfilePassportPhotoUrl(data.account.passportPhotoUrl || '');
      setProfileNidaPhotoUrl(data.account.nidaPhotoUrl || '');
      setLoginPin('');
      setActionNotice({
        type: 'ok',
        text: t(
          `Karibu, ${data.account.fullName}! Umeingia kwenye akaunti ${data.account.accountNo}.`,
          `Welcome, ${data.account.fullName}! Signed into ${data.account.accountNo}.`
        ),
      });
      void loadCustomerTxs(data.token);
    } catch {
      setActionNotice({
        type: 'err',
        text: t('Hitilafu ya mtandao. Jaribu tena.', 'Network error. Please retry.'),
      });
    } finally {
      setLoginBusy(false);
    }
  };

  const handleVerifyAgent = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = tillLookupInput.trim();
    if (!clean) return;
    setLookingUpAgent(true);
    setLookupError(null);
    try {
      const res = await fetch(`/api/public/avalon-pay/verify-agent?tillOrCode=${encodeURIComponent(clean)}`);
      const data = await res.json();
      if (!res.ok || !data.agent) {
        setLookedUpAgent(null);
        setLookupError(data.error || t('Wakala hajapatikana kwa namba au Till hii.', 'Agent not found.'));
      } else {
        setLookedUpAgent(data.agent);
        setLookupError(null);
      }
    } catch {
      setLookupError(t('Hitilafu ya mtandao.', 'Network error.'));
    } finally {
      setLookingUpAgent(false);
    }
  };

  const handleCustomerCashOut = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerToken) return;
    const amt = Number(cashOutAmount);
    if (!amt || amt < 1000) {
      setCashOutError(t('Weka kiasi halali kuanzia TZS 1,000.', 'Enter valid amount from TZS 1,000.'));
      return;
    }
    if (!cashOutPin || cashOutPin.length < 4) {
      setCashOutError(t('Weka PIN yako ya tarakimu 4 hadi 6.', 'Enter your 4-6 digit PIN.'));
      return;
    }
    setCashOutBusy(true);
    setCashOutError(null);
    try {
      const res = await fetch('/api/public/avalon-pay/customer-withdraw', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${customerToken}`,
        },
        body: JSON.stringify({
          agentTillOrCode: cashOutTill.trim(),
          amountTzs: amt,
          pin: cashOutPin.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCashOutError(data.error || t('Imeshindwa kutoa pesa kwa wakala.', 'Withdrawal failed.'));
      } else {
        setCashOutSuccessTx(data.tx);
        if (data.newBalanceTzs !== undefined) {
          setWalletProfile((prev) => (prev ? { ...prev, balanceTzs: data.newBalanceTzs } : prev));
        }
        setCashOutPin('');
        setCashOutAmount('');
        setShowCashOutForm(false);
        void loadCustomerTxs(customerToken);
      }
    } catch {
      setCashOutError(t('Hitilafu ya mtandao.', 'Network error.'));
    } finally {
      setCashOutBusy(false);
    }
  };

  const handleCustomerLogout = async () => {
    const tok = customerToken;
    persistCustomerToken('');
    setWalletProfile(null);
    setCustomerTxs([]);
    setLookedUpAgent(null);
    setCashOutSuccessTx(null);
    setShowPinForm(false);
    setShowCashOutForm(false);
    setShowUpgradeModal(false);
    setUpgradeSuccessMsg(null);
    setActionNotice(null);
    if (tok) {
      await fetch('/api/public/avalon-pay/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tok}` },
      }).catch(() => {});
    }
  };

  const handlePickUpgradePhoto = async (
    kind: 'FACE' | 'ID',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUpgradeError(null);
    setUploadingUpgradePhoto(kind);
    try {
      const dataUrl = await compressAgentUpgradePhoto(
        file,
        kind === 'FACE' ? 480 : 880,
        kind === 'FACE' ? 220_000 : 320_000
      );
      if (kind === 'FACE') setUpgradePhotoUrl(dataUrl);
      else setUpgradeIdPhotoUrl(dataUrl);
    } catch (err) {
      setUpgradeError(err instanceof Error ? err.message : t('Imeshindwa kupakia picha.', 'Upload failed.'));
    } finally {
      setUploadingUpgradePhoto(null);
    }
  };

  const handleUpgradeToAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerToken) return;
    if (!upgradeBusinessName.trim() || !upgradeNida.trim() || upgradeNida.trim().length < 5 || !upgradeGuarantorName.trim()) {
      setUpgradeError(t('Jaza jina la biashara, namba halali ya kitambulisho, na mdhamini.', 'Fill business name, valid ID number, and guarantor.'));
      return;
    }
    setUpgradingAgent(true);
    setUpgradeError(null);
    setUpgradeSuccessMsg(null);
    try {
      const res = await fetch('/api/public/avalon-pay/me/upgrade-agent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${customerToken}`,
        },
        body: JSON.stringify({
          businessName: upgradeBusinessName.trim(),
          ownerName: upgradeOwnerName.trim() || walletProfile?.fullName,
          idType: upgradeIdType,
          idNumber: upgradeNida.trim(),
          nidaNumber: upgradeNida.trim(),
          dob: upgradeDob.trim(),
          address: upgradeAddress.trim(),
          photoUrl: upgradePhotoUrl,
          idPhotoUrl: upgradeIdPhotoUrl,
          region: upgradeRegion.trim(),
          districtArea: upgradeDistrict.trim(),
          guarantorName: upgradeGuarantorName.trim(),
          guarantorPhone: upgradeGuarantorPhone.trim(),
          initialFloatTzs: Number(upgradeFloatTzs) || 0,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setUpgradeError(data.error || t('Imeshindwa kusajili wakala.', 'Upgrade failed.'));
      } else {
        setUpgradeSuccessMsg(data.message || t('Umesajiliwa kama wakala rasmi!', 'Successfully registered as official agent!'));
        if (walletProfile) {
          setWalletProfile({ ...walletProfile, nidaNumber: upgradeNida.trim() });
        }
      }
    } catch {
      setUpgradeError(t('Hitilafu ya mtandao.', 'Network error.'));
    } finally {
      setUpgradingAgent(false);
    }
  };

  const handlePickProfilePhoto = async (
    kind: 'PASSPORT' | 'NIDA',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setActionNotice(null);
    setUploadingProfilePhoto(kind);
    try {
      const dataUrl = await compressAgentUpgradePhoto(
        file,
        kind === 'PASSPORT' ? 480 : 880,
        kind === 'PASSPORT' ? 220_000 : 320_000
      );
      if (kind === 'PASSPORT') setProfilePassportPhotoUrl(dataUrl);
      else setProfileNidaPhotoUrl(dataUrl);
    } catch (err) {
      setActionNotice({
        type: 'err',
        text: err instanceof Error ? err.message : t('Imeshindwa kupakia picha.', 'Upload failed.'),
      });
    } finally {
      setUploadingProfilePhoto(null);
    }
  };

  const handleSaveNida = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerToken) return;
    setSavingNida(true);
    setActionNotice(null);
    try {
      const res = await fetch('/api/public/avalon-pay/me', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${customerToken}`,
        },
        body: JSON.stringify({
          nidaNumber: nidaEditValue.trim(),
          passportPhotoUrl: profilePassportPhotoUrl,
          nidaPhotoUrl: profileNidaPhotoUrl,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        account?: CustomerWalletProfile;
        error?: string;
      };
      if (!res.ok || !data.account) {
        setActionNotice({
          type: 'err',
          text: data.error || t('Imeshindwa kuhifadhi taarifa za NIDA.', 'Failed to update KYC.'),
        });
        return;
      }
      setWalletProfile(data.account);
      setProfilePassportPhotoUrl(data.account.passportPhotoUrl || '');
      setProfileNidaPhotoUrl(data.account.nidaPhotoUrl || '');
      setActionNotice({
        type: 'ok',
        text: t('Taarifa za NIDA na picha zimehifadhiwa kikamilifu.', 'NIDA & KYC photos saved.'),
      });
    } catch {
      setActionNotice({ type: 'err', text: t('Hitilafu ya mtandao.', 'Network error.') });
    } finally {
      setSavingNida(false);
    }
  };

  const handleChangePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerToken) return;
    if (newPinInput !== confirmNewPinInput) {
      setActionNotice({
        type: 'err',
        text: t('PIN mpya na uthibitisho hazilingani.', 'New PIN and confirmation do not match.'),
      });
      return;
    }
    setChangingPin(true);
    setActionNotice(null);
    try {
      const res = await fetch('/api/public/avalon-pay/change-pin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${customerToken}`,
        },
        body: JSON.stringify({
          currentPin: currentPinInput.trim(),
          newPin: newPinInput.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        setActionNotice({
          type: 'err',
          text: data.error || t('Imeshindwa kubadili PIN.', 'Failed to change PIN.'),
        });
        return;
      }
      setCurrentPinInput('');
      setNewPinInput('');
      setConfirmNewPinInput('');
      setShowPinForm(false);
      setActionNotice({
        type: 'ok',
        text: data.message || t('PIN yako imebadilishwa kikamilifu.', 'PIN updated.'),
      });
    } catch {
      setActionNotice({ type: 'err', text: t('Hitilafu ya mtandao.', 'Network error.') });
    } finally {
      setChangingPin(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[130] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-[#071942] text-white px-5 py-4 flex items-center justify-between gap-3 shrink-0">
          <div>
            <div className="font-mono text-[11px] font-semibold text-amber-300 uppercase tracking-wider">
              {statusLoading
                ? 'AVALON PAY · ...'
                : isRegistered
                  ? t(
                      `AVALON PAY · IMESAJILIWA (${liveStatus?.licenseRef || 'BoT'})`,
                      `AVALON PAY · REGISTERED (${liveStatus?.licenseRef || 'BoT'})`
                    )
                  : t(
                      'AVALON PAY · MAJARIBIO (HAIJASAJILIWA BADO)',
                      'AVALON PAY · TRIAL MODE (NOT YET LICENSED)'
                    )}
            </div>
            <h2 className="font-display font-bold text-lg text-white">
              {t(
                'Mtandao wa Kutuma & Kupokea Pesa — Avalon-to-Avalon',
                'Avalon-to-Avalon Money Transfer Network'
              )}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Funga', 'Close')}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Inner Tabs */}
        <div className="px-4 bg-white border-b border-slate-200 flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0">
          <button
            type="button"
            onClick={() => {
              setInnerTab('MY_ACCOUNT');
              setActionNotice(null);
            }}
            className={`px-3 py-3 text-xs font-semibold border-b-2 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
              innerTab === 'MY_ACCOUNT'
                ? 'border-[#071942] text-[#071942]'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <User className="w-3.5 h-3.5" />
            <span>
              {walletProfile
                ? t('Akaunti Yangu & Salio', 'My Wallet & Balance')
                : t('Ingia (Angalia Salio)', 'Sign In (Balance)')}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setInnerTab('OPEN_ACCOUNT');
              setActionNotice(null);
            }}
            className={`px-3 py-3 text-xs font-semibold border-b-2 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
              innerTab === 'OPEN_ACCOUNT'
                ? 'border-[#071942] text-[#071942]'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>
              {isRegistered
                ? t('Fungua Akaunti', 'Open Account')
                : t('Fungua Akaunti (Majaribio)', 'Open Trial Account')}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setInnerTab('AGENT_PORTAL');
              setActionNotice(null);
            }}
            className={`px-3 py-3 text-xs font-semibold border-b-2 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
              innerTab === 'AGENT_PORTAL'
                ? 'border-emerald-700 text-emerald-800'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Store className="w-3.5 h-3.5" />
            <span>{t('Mlango wa Wakala', 'Agent Portal')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setInnerTab('PREVIEW');
              setActionNotice(null);
            }}
            className={`px-3 py-3 text-xs font-semibold border-b-2 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
              innerTab === 'PREVIEW'
                ? 'border-[#071942] text-[#071942]'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Calculator className="w-3.5 h-3.5" />
            <span>{t('Bei & Kikokotoo', 'Fees & Calculator')}</span>
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs bg-slate-50 flex-1">
          {/* Status Banner */}
          {!isRegistered ? (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="text-slate-800 leading-relaxed">
                <strong>{t('Modi ya Majaribio:', 'Trial Mode:')}</strong>{' '}
                {t(
                  'Unaweza kufungua akaunti, kuingia na kuangalia salio au namba yako ya akaunti. Kuweka pesa (Deposit), Kutuma na Kutoa pesa (Withdraw) bado zimefungwa kwa sababu Avalon Pay haijasajiliwa rasmi na Benki Kuu (BoT).',
                  'You can open an account, sign in, and view your balance and account number. Deposit, Send, and Withdraw remain blocked by the server until BoT licensing is complete.'
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div className="text-emerald-900 leading-relaxed">
                <strong>{t('Imesajiliwa:', 'Registered:')}</strong>{' '}
                {t(
                  `Avalon Pay imewashwa rasmi na Mmiliki (${liveStatus?.licenseRef || 'BoT'}).`,
                  `Avalon Pay has been officially activated by the Owner (${liveStatus?.licenseRef || 'BoT'}).`
                )}
              </div>
            </div>
          )}

          {actionNotice && (
            <div
              className={`rounded-xl border p-3.5 flex items-start justify-between gap-2.5 ${
                actionNotice.type === 'err'
                  ? 'border-rose-200 bg-rose-50 text-rose-900'
                  : actionNotice.type === 'ok'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-[#071942]/30 bg-white text-[#071942]'
              }`}
            >
              <div className="flex items-start gap-2 leading-relaxed">
                {actionNotice.type === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                ) : (
                  <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                )}
                <span className="font-semibold">{actionNotice.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setActionNotice(null)}
                className="text-[11px] underline shrink-0 cursor-pointer"
              >
                {t('Funga', 'Dismiss')}
              </button>
            </div>
          )}

          {/* TAB 1: CUSTOMER WALLET LOGIN & DASHBOARD */}
          {innerTab === 'MY_ACCOUNT' && (
            <div className="space-y-4">
              {walletLoading && !walletProfile ? (
                <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 flex flex-col items-center gap-2">
                  <Loader2 className="w-6 h-6 animate-spin text-[#071942]" />
                  <span>{t('Inapakia akaunti yako...', 'Loading your wallet...')}</span>
                </div>
              ) : walletProfile ? (
                <>
                  {/* Digital Wallet Card */}
                  <div className="rounded-2xl bg-gradient-to-br from-[#071942] via-[#0d2b6b] to-[#051330] text-white p-5 border border-amber-400/40 shadow-lg space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {walletProfile.passportPhotoUrl ? (
                          <img
                            src={walletProfile.passportPhotoUrl}
                            alt={walletProfile.fullName}
                            className="w-12 h-12 rounded-xl object-cover border-2 border-amber-300/70 shrink-0 bg-white/10"
                          />
                        ) : null}
                        <div className="space-y-0.5 min-w-0">
                          <div className="font-mono text-[10px] tracking-widest text-amber-300 uppercase">
                            {t('Kadi ya Akaunti · Avalon Pay', 'Avalon Pay Wallet Card')}
                          </div>
                          <div className="font-display font-bold text-base truncate">
                            {walletProfile.fullName}
                          </div>
                          <div className="text-[11px] text-blue-100/85">
                            {walletProfile.status === 'ACTIVE'
                              ? t('Hali: Hai (ACTIVE)', 'Status: ACTIVE')
                              : walletProfile.status === 'FROZEN'
                                ? t('Hali: Imefungwa (FROZEN)', 'Status: FROZEN')
                                : t('Hali: Majaribio (TRIAL)', 'Status: TRIAL')}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCustomerLogout()}
                        className="px-3 py-1.5 rounded-lg bg-rose-600/90 hover:bg-rose-600 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>{t('Toka', 'Sign Out')}</span>
                      </button>
                    </div>

                    {/* Balance Row */}
                    <div className="bg-white/10 border border-white/15 rounded-xl px-4 py-3 flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[10px] text-blue-100/80 uppercase tracking-wide">
                          {t('Salio Lako la Sasa', 'Current Balance')}
                        </div>
                        <div className="font-display font-extrabold text-2xl text-amber-300 tabular-nums mt-0.5">
                          {showBalance ? formatTzs(walletProfile.balanceTzs) : 'TZS ••••••'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowBalance((v) => !v)}
                        aria-label={showBalance ? 'Hide balance' : 'Show balance'}
                        className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer shrink-0"
                      >
                        {showBalance ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>

                    {/* Account No. & Phone (Exact Identifiers for Agent Deposits) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
                      <div className="bg-white/10 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-blue-200 text-[10px]">
                            {t('Namba ya Akaunti (Kumpa Wakala)', 'Account No. (For Agent)')}
                          </div>
                          <div className="font-mono font-bold text-white text-xs tracking-wider truncate">
                            {walletProfile.accountNo}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyText(walletProfile.accountNo, 'acc')}
                          className="p-1.5 rounded bg-white/15 hover:bg-white/25 text-amber-300 cursor-pointer shrink-0"
                          title={t('Nakili namba ya akaunti', 'Copy account number')}
                        >
                          {copiedField === 'acc' ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>

                      <div className="bg-white/10 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-blue-200 text-[10px]">
                            {t('Simu Iliyosajiliwa (Mbadala)', 'Registered Phone')}
                          </div>
                          <div className="font-mono font-bold text-white text-xs truncate">
                            {walletProfile.phone}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyText(walletProfile.phone, 'phone')}
                          className="p-1.5 rounded bg-white/15 hover:bg-white/25 text-amber-300 cursor-pointer shrink-0"
                          title={t('Nakili namba ya simu', 'Copy phone number')}
                        >
                          {copiedField === 'phone' ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* UPGRADE TO OFFICIAL AGENT PROMO / FORM CARD */}
                  <div className="bg-gradient-to-r from-emerald-900 via-emerald-800 to-slate-900 rounded-2xl p-5 text-white shadow-lg space-y-3 border border-emerald-500/40">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="font-mono text-[10px] text-amber-300 uppercase tracking-widest">
                          {t('Fursa ya Biashara · Business Opportunity', 'Business Opportunity')}
                        </div>
                        <div className="font-display font-bold text-base text-white mt-0.5">
                          {t('Kuwa Wakala Rasmi wa Avalon Pay', 'Become an Official Avalon Pay Agent')}
                        </div>
                        <p className="text-xs text-emerald-100/90 mt-1 leading-relaxed">
                          {t(
                            'Je, una duka au biashara? Boresha akaunti yako kwa kujaza taarifa za NIDA, biashara, na mdhamini upate Namba ya Till rasmi na kuanza kupata kamisheni ya kuweka na kutoa pesa.',
                            'Do you own a shop or business? Upgrade your account with NIDA and business details to get an official Till number and earn commissions.'
                          )}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setUpgradeOwnerName(walletProfile.fullName);
                          setUpgradeBusinessName('');
                          setUpgradeNida(walletProfile.nidaNumber || '');
                          setUpgradePhotoUrl((prev) => prev || walletProfile.passportPhotoUrl || '');
                          setUpgradeIdPhotoUrl((prev) => prev || walletProfile.nidaPhotoUrl || '');
                          setShowUpgradeModal((v) => !v);
                        }}
                        className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold shadow-md cursor-pointer shrink-0 inline-flex items-center gap-1.5"
                      >
                        <UserPlus className="w-4 h-4" />
                        <span>{showUpgradeModal ? t('Funga Fomu', 'Close Form') : t('Omba Kuwa Wakala', 'Apply as Agent')}</span>
                      </button>
                    </div>

                    {showUpgradeModal && (
                      <form onSubmit={handleUpgradeToAgent} className="bg-white text-slate-900 rounded-xl p-4 space-y-3 mt-3 border border-emerald-300">
                        <div className="font-bold text-[#071942] text-sm pb-1 border-b border-slate-200">
                          {t('Fomu ya Usajili wa Wakala · Avalon Pay KYC', 'Agent Registration Form · Avalon Pay KYC')}
                        </div>

                        {upgradeSuccessMsg ? (
                          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs space-y-2">
                            <div className="font-bold inline-flex items-center gap-1.5">
                              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                              <span>{upgradeSuccessMsg}</span>
                            </div>
                            <p className="text-slate-700">
                              {t('Sasa unaweza kuingia kupitia "Mlango wa Wafanyabiashara / Wakala" ukitumia namba yako ya simu na PIN yako ya sasa.', 'You can now sign in via the Agent Portal using your phone and current PIN.')}
                            </p>
                          </div>
                        ) : (
                          <>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                              <div>
                                <label className="block font-bold text-slate-700 mb-1">
                                  {t('Jina la Biashara / Duka', 'Business / Shop Name')}
                                </label>
                                <input
                                  required
                                  value={upgradeBusinessName}
                                  onChange={(e) => setUpgradeBusinessName(e.target.value)}
                                  placeholder="mfano Kariakoo Hub Store"
                                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                                />
                              </div>
                              <div>
                                <label className="block font-bold text-slate-700 mb-1">
                                  {t('Jina la Mmiliki (Kama lilivyo NIDA)', 'Owner Name (As on NIDA)')}
                                </label>
                                <input
                                  required
                                  value={upgradeOwnerName}
                                  onChange={(e) => setUpgradeOwnerName(e.target.value)}
                                  placeholder="mfano Amina Salum"
                                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                                />
                              </div>
                              <div>
                                <label className="block font-bold text-slate-700 mb-1">
                                  {t('Aina & Namba ya Kitambulisho *', 'Official ID Type & Number *')}
                                </label>
                                <div className="flex gap-1.5">
                                  <select
                                    value={upgradeIdType}
                                    onChange={(e) => setUpgradeIdType(e.target.value as OfficialIdType)}
                                    className="px-2 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-900 shrink-0"
                                  >
                                    <option value="NIDA">NIDA</option>
                                    <option value="VOTER_ID">{t('Kura', 'Voter')}</option>
                                    <option value="DRIVING_LICENSE">{t('Leseni', 'License')}</option>
                                    <option value="PASSPORT">{t('Pasipoti', 'Passport')}</option>
                                    <option value="ZANZIBAR_ID">{t('Mzanzibari', 'ZNZ ID')}</option>
                                  </select>
                                  <input
                                    required
                                    value={upgradeNida}
                                    onChange={(e) => setUpgradeNida(e.target.value)}
                                    placeholder="19950101-12345-00001-12"
                                    className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                                  />
                                </div>
                              </div>
                              <div>
                                <label className="block font-bold text-slate-700 mb-1">
                                  {t('Mkoa / Eneo', 'Region / District Area')}
                                </label>
                                <div className="grid grid-cols-2 gap-1">
                                  <input
                                    required
                                    value={upgradeRegion}
                                    onChange={(e) => setUpgradeRegion(e.target.value)}
                                    placeholder="Dar es Salaam"
                                    className="px-2.5 py-2 rounded-lg border border-slate-300 text-slate-900"
                                  />
                                  <input
                                    value={upgradeDistrict}
                                    onChange={(e) => setUpgradeDistrict(e.target.value)}
                                    placeholder="Ilala / Kariakoo"
                                    className="px-2.5 py-2 rounded-lg border border-slate-300 text-slate-900"
                                  />
                                </div>
                              </div>
                              <div>
                                <label className="block font-bold text-slate-700 mb-1">
                                  {t('Tarehe ya Kuzaliwa', 'Date of Birth')}
                                </label>
                                <input
                                  type="date"
                                  value={upgradeDob}
                                  onChange={(e) => setUpgradeDob(e.target.value)}
                                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                                />
                              </div>
                              <div>
                                <label className="block font-bold text-slate-700 mb-1">
                                  {t('Anwani Halisi / Makazi ya Duka', 'Physical Street Address')}
                                </label>
                                <input
                                  value={upgradeAddress}
                                  onChange={(e) => setUpgradeAddress(e.target.value)}
                                  placeholder={t('Mtaa, Kata, Nyumba Na.', 'Street, Ward, House No.')}
                                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                                />
                              </div>
                              <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <label className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-2.5 flex items-center gap-2 cursor-pointer hover:border-[#071942]">
                                  {upgradePhotoUrl ? (
                                    <img src={upgradePhotoUrl} alt="Passport" className="w-10 h-10 rounded object-cover border border-slate-300 shrink-0" />
                                  ) : (
                                    <Camera className="w-4 h-4 text-[#071942] shrink-0" />
                                  )}
                                  <span className="text-[11px] font-semibold text-slate-800 truncate">
                                    {uploadingUpgradePhoto === 'FACE'
                                      ? t('Inapakia...', 'Uploading...')
                                      : upgradePhotoUrl
                                      ? t('Picha Yako (Imepakiwa)', 'Your Face Photo (OK)')
                                      : t('Pakia Picha Yako (Passport Size)', 'Upload Your Photo (Passport)')}
                                  </span>
                                  <input
                                    type="file"
                                    accept="image/jpeg,image/png,image/webp"
                                    onChange={(e) => void handlePickUpgradePhoto('FACE', e)}
                                    className="hidden"
                                  />
                                </label>
                                <label className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-2.5 flex items-center gap-2 cursor-pointer hover:border-[#071942]">
                                  {upgradeIdPhotoUrl ? (
                                    <img src={upgradeIdPhotoUrl} alt="ID" className="w-12 h-10 rounded object-cover border border-slate-300 shrink-0" />
                                  ) : (
                                    <FileBadge2 className="w-4 h-4 text-amber-600 shrink-0" />
                                  )}
                                  <span className="text-[11px] font-semibold text-slate-800 truncate">
                                    {uploadingUpgradePhoto === 'ID'
                                      ? t('Inapakia...', 'Uploading...')
                                      : upgradeIdPhotoUrl
                                      ? t('Picha ya Kitambulisho (Imepakiwa)', 'ID Photo (OK)')
                                      : t('Pakia Picha ya Kitambulisho', 'Upload Official ID Photo')}
                                  </span>
                                  <input
                                    type="file"
                                    accept="image/jpeg,image/png,image/webp"
                                    onChange={(e) => void handlePickUpgradePhoto('ID', e)}
                                    className="hidden"
                                  />
                                </label>
                              </div>
                              <div>
                                <label className="block font-bold text-slate-700 mb-1">
                                  {t('Jina la Mdhamini (Guarantor Name)', 'Guarantor Name')}
                                </label>
                                <input
                                  required
                                  value={upgradeGuarantorName}
                                  onChange={(e) => setUpgradeGuarantorName(e.target.value)}
                                  placeholder="mfano Juma Bakari"
                                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                                />
                              </div>
                              <div>
                                <label className="block font-bold text-slate-700 mb-1">
                                  {t('Simu ya Mdhamini', 'Guarantor Phone')}
                                </label>
                                <input
                                  required
                                  type="tel"
                                  value={upgradeGuarantorPhone}
                                  onChange={(e) => setUpgradeGuarantorPhone(e.target.value)}
                                  placeholder="0711000000"
                                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                                />
                              </div>
                            </div>

                            {upgradeError && (
                              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                                <span>{upgradeError}</span>
                              </div>
                            )}

                            <div className="flex items-center justify-end gap-2 pt-1">
                              <button
                                type="submit"
                                disabled={upgradingAgent || !upgradeBusinessName || !upgradeNida}
                                className="px-5 py-2.5 rounded-lg bg-[#071942] hover:bg-[#0d2763] text-amber-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                {upgradingAgent ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                                <span>{t('Wasilisha Maombi ya Uwakala', 'Submit Agent Application')}</span>
                              </button>
                            </div>
                          </>
                        )}
                      </form>
                    )}
                  </div>

                  {/* Deposit Guide + QR Code for Agent Counter */}
                  <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col sm:flex-row items-center gap-4">
                    <QrCodeBox
                      value={`AVALONPAY:${walletProfile.accountNo}:${walletProfile.phone}`}
                      size={92}
                      caption={walletProfile.accountNo}
                    />
                    <div className="space-y-1.5 text-slate-700 leading-relaxed flex-1">
                      <div className="font-bold text-[#071942]">
                        {t(
                          'Jinsi ya Kuweka Pesa Kwa Wakala wa Avalon (Ikishafunguliwa)',
                          'How to Deposit at an Avalon Agent (Once Licensed)'
                        )}
                      </div>
                      <p>
                        {t(
                          `Ukienda kwa wakala wa Avalon kuweka pesa (Deposit), mpe namba yako ya akaunti (${walletProfile.accountNo}), namba ya simu (${walletProfile.phone}), au mwonyeshe QR hii. Pesa zitaingia moja kwa moja kwenye salio lako.`,
                          `Give the Avalon agent your account number (${walletProfile.accountNo}), phone (${walletProfile.phone}), or let them scan this QR. Funds will credit directly to your wallet.`
                        )}
                      </p>
                      <p className="text-[11px] text-amber-800 font-semibold">
                        {t(
                          'Kumbuka: Kwa sasa kuweka, kutuma na kutoa pesa vimefungwa na seva hadi usajili wa BoT utakapokamilika.',
                          'Note: Deposit, Send, and Withdraw are locked on the server until BoT licensing completes.'
                        )}
                      </p>
                    </div>
                  </div>

                  {/* HAKIKI WAKALA / TILL (SAFE AGENT VERIFICATION) */}
                  <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-bold text-[#071942] inline-flex items-center gap-2">
                        <Store className="w-4 h-4 text-emerald-600" />
                        <span>{t('Hakiki Wakala / Till ya Avalon Pay', 'Verify Avalon Pay Agent / Till')}</span>
                      </div>
                      <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                        {t('Uhakiki Salama', 'Safe Verification')}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">
                      {t(
                        'Weka Namba ya Till (mfano 102938) au Agent Code kuhakiki jina rasmi la wakala kabla ya kutoa au kuweka pesa.',
                        'Enter Till Number (e.g. 102938) or Agent Code to verify official business name before transacting.'
                      )}
                    </p>
                    <form onSubmit={handleVerifyAgent} className="flex flex-col sm:flex-row gap-2">
                      <input
                        value={tillLookupInput}
                        onChange={(e) => setTillLookupInput(e.target.value)}
                        placeholder={t('Weka Till No. au AV-AG-...', 'Enter Till No. or AV-AG-...')}
                        className="flex-1 px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#071942]"
                      />
                      <button
                        type="submit"
                        disabled={lookingUpAgent || !tillLookupInput.trim()}
                        className="px-4 py-2 rounded-lg bg-[#071942] hover:bg-[#0d2763] text-amber-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        {lookingUpAgent ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Search className="w-3.5 h-3.5" />
                        )}
                        <span>{t('Hakiki Wakala', 'Verify Agent')}</span>
                      </button>
                    </form>

                    {lookupError && (
                      <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                        <span>{lookupError}</span>
                      </div>
                    )}

                    {lookedUpAgent && (
                      <div className="p-3.5 rounded-xl bg-emerald-50/80 border border-emerald-300 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-[10px] uppercase font-bold text-emerald-800 tracking-wider inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                              <span>{t('Wakala Rasmi Aliyethibitishwa', 'Verified Official Agent')}</span>
                            </div>
                            <div className="font-display font-bold text-base text-[#071942]">
                              {lookedUpAgent.businessName}
                            </div>
                            <div className="text-xs text-slate-600">
                              Till No: <span className="font-mono font-bold text-slate-900">{lookedUpAgent.tillNumber}</span>
                              {' · '}
                              Eneo: <span className="font-medium text-slate-900">{lookedUpAgent.region || 'Tanzania'} {lookedUpAgent.districtArea ? `(${lookedUpAgent.districtArea})` : ''}</span>
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-200 text-emerald-900">
                            {lookedUpAgent.status}
                          </span>
                        </div>
                        <div className="text-[11px] text-emerald-900/80 bg-white/70 rounded-md p-2 border border-emerald-200/60">
                          🔒 {t(
                            'Sera ya Faragha: Salio la mtaji wa float wa wakala na faida zake zimefichwa kiusalama. Unaona jina na eneo lake rasmi.',
                            'Privacy Policy: Agent float balance and commissions are strictly confidential. You see their verified identity only.'
                          )}
                        </div>
                        <div className="pt-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() => {
                              setCashOutTill(lookedUpAgent.tillNumber);
                              setShowCashOutForm(true);
                            }}
                            className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                          >
                            <ArrowUpRight className="w-3.5 h-3.5" />
                            <span>{t('Toa Pesa kwa Wakala Huyu', 'Cash-Out at This Agent')}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* KUTOA PESA KWA WAKALA (CASH-OUT FORM) */}
                  <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-bold text-[#071942] inline-flex items-center gap-2">
                        <ArrowUpRight className="w-4 h-4 text-blue-600" />
                        <span>{t('Kutoa Pesa kwa Wakala (Cash-Out at Till)', 'Cash-Out at Agent Till')}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowCashOutForm((v) => !v)}
                        className="text-xs font-semibold text-blue-800 hover:text-blue-950 underline cursor-pointer"
                      >
                        {showCashOutForm ? t('Funga Fomu', 'Close Form') : t('Toa Pesa Sasa', 'Cash-Out Now')}
                      </button>
                    </div>

                    {showCashOutForm ? (
                      <form onSubmit={handleCustomerCashOut} className="space-y-3 pt-2 border-t border-slate-100">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-bold text-slate-700 mb-1">
                              {t('Namba ya Till ya Wakala', 'Agent Till Number')}
                            </label>
                            <input
                              required
                              value={cashOutTill}
                              onChange={(e) => setCashOutTill(e.target.value.replace(/\D/g, '').slice(0, 8))}
                              placeholder="mfano 102938"
                              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#071942]"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold text-slate-700 mb-1">
                              {t('Kiasi cha Kutoa (TZS)', 'Withdrawal Amount (TZS)')}
                            </label>
                            <input
                              required
                              type="number"
                              min="1000"
                              max="10000000"
                              step="500"
                              value={cashOutAmount}
                              onChange={(e) => setCashOutAmount(e.target.value)}
                              placeholder="mfano 20000"
                              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#071942]"
                            />
                          </div>
                        </div>

                        {Number(cashOutAmount) >= 1000 && (
                          <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-xs space-y-1">
                            <div className="flex justify-between text-slate-600">
                              <span>{t('Kiasi unachopewa taslimu:', 'Cash you receive:')}</span>
                              <span className="font-mono font-bold text-slate-900">{formatTzs(Number(cashOutAmount))}</span>
                            </div>
                            <div className="flex justify-between text-slate-600">
                              <span>{t('Tozo ya Kutoa:', 'Withdrawal fee:')}</span>
                              <span className="font-mono font-bold text-amber-700">
                                {formatTzs(calculateAvalonPayFee(Number(cashOutAmount)).fee)}
                              </span>
                            </div>
                            <div className="flex justify-between font-bold text-[#071942] pt-1 border-t border-slate-200">
                              <span>{t('Jumla itakayopungua salioni:', 'Total wallet debit:')}</span>
                              <span className="font-mono text-emerald-700">
                                {formatTzs(Number(cashOutAmount) + calculateAvalonPayFee(Number(cashOutAmount)).fee)}
                              </span>
                            </div>
                          </div>
                        )}

                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            {t('PIN Yako ya Siri (Kuidhinisha)', 'Your Secret PIN (To Authorize)')}
                          </label>
                          <input
                            required
                            type="password"
                            inputMode="numeric"
                            pattern="\d{4,6}"
                            maxLength={6}
                            value={cashOutPin}
                            onChange={(e) => setCashOutPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            placeholder="••••"
                            className="w-full sm:w-1/2 px-3 py-2 rounded-lg border border-slate-300 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#071942]"
                          />
                        </div>

                        {cashOutError && (
                          <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                            <span>{cashOutError}</span>
                          </div>
                        )}

                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="submit"
                            disabled={cashOutBusy || !cashOutTill.trim() || !cashOutAmount || !cashOutPin}
                            className="px-5 py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            {cashOutBusy ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <ShieldCheck className="w-4 h-4" />
                            )}
                            <span>{t('Thibitisha Kutoa Pesa', 'Confirm Cash-Out')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowCashOutForm(false)}
                            className="px-3 py-2 rounded-lg border border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
                          >
                            {t('Ghairi', 'Cancel')}
                          </button>
                        </div>
                      </form>
                    ) : (
                      <p className="text-xs text-slate-600">
                        {t(
                          'Ukiwa kwa wakala wa Avalon Pay, weka Till number yake, kiasi unachotaka, na PIN yako ili umpe risiti na upokee fedha taslimu.',
                          'At any Avalon Pay agent, enter their Till number, amount, and your PIN to authorize cash payout.'
                        )}
                      </p>
                    )}

                    {cashOutSuccessTx && (
                      <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-300 space-y-2 mt-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-xs font-bold text-emerald-900 inline-flex items-center gap-1.5">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                            <span>{t('Kutoa Pesa Kumekamilika!', 'Cash-Out Successful!')}</span>
                          </div>
                          <span className="font-mono text-xs font-bold text-emerald-800">
                            {cashOutSuccessTx.refCode}
                          </span>
                        </div>
                        <div className="text-xs text-slate-700">
                          {t('Umepokea fedha taslimu', 'Cash received')}: <span className="font-bold text-slate-900">{formatTzs(cashOutSuccessTx.amountTzs)}</span> kutoka kwa <span className="font-bold">{cashOutSuccessTx.agentBusinessName} (Till {cashOutSuccessTx.tillNumber})</span>.
                        </div>
                        <div className="pt-1 flex items-center justify-between">
                          <span className="text-[11px] text-slate-500">
                            {t('Salio jipya:', 'New balance:')} <span className="font-mono font-bold text-emerald-700">{formatTzs(cashOutSuccessTx.balanceAfterTzs)}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              downloadAvalonPayReceiptPng({
                                refCode: cashOutSuccessTx.refCode,
                                txType: 'AGENT_WITHDRAW',
                                amountTzs: cashOutSuccessTx.amountTzs,
                                feeTzs: cashOutSuccessTx.feeTzs,
                                customerName: walletProfile.fullName,
                                customerAccountNo: walletProfile.accountNo,
                                customerPhoneMasked: walletProfile.phone,
                                agentBusinessName: cashOutSuccessTx.agentBusinessName,
                                tillNumber: cashOutSuccessTx.tillNumber,
                                balanceAfterTzs: cashOutSuccessTx.balanceAfterTzs,
                                createdAt: cashOutSuccessTx.createdAt,
                                isTrial: cashOutSuccessTx.isTrial,
                              })
                            }
                            className="px-3 py-1.5 rounded-lg bg-[#071942] hover:bg-[#0d2763] text-amber-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>{t('Pakua Risiti (PNG)', 'Download PNG Receipt')}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* HISTORIA YA MIAMALA YA AKAUNTI YANGA */}
                  <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-bold text-[#071942] inline-flex items-center gap-2">
                        <FileText className="w-4 h-4 text-amber-600" />
                        <span>{t('Historia ya Miamala ya Akaunti Yangu', 'My Account Transactions')}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => customerToken && void loadCustomerTxs(customerToken)}
                        disabled={loadingCustomerTxs}
                        className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer disabled:opacity-50"
                        title={t('Sasisha Historia', 'Refresh History')}
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${loadingCustomerTxs ? 'animate-spin' : ''}`} />
                      </button>
                    </div>

                    {loadingCustomerTxs && customerTxs.length === 0 ? (
                      <div className="text-center py-4 text-xs text-slate-500 flex items-center justify-center gap-2">
                        <Loader2 className="w-4 h-4 animate-spin text-[#071942]" />
                        <span>{t('Inapakia miamala...', 'Loading transactions...')}</span>
                      </div>
                    ) : customerTxs.length === 0 ? (
                      <div className="text-center py-5 text-xs text-slate-500 bg-slate-50 rounded-lg border border-slate-200">
                        {t(
                          'Bado huna miamala. Ukiweka au kutoa pesa kwa wakala wa Avalon Pay, rekodi zitaonekana hapa papo hapo.',
                          'No transactions yet. When you deposit or withdraw at an Avalon Pay agent, records will appear here immediately.'
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                        {customerTxs.map((tx) => (
                          <div
                            key={tx.id || tx.refCode}
                            className="p-3 rounded-lg border border-slate-200 hover:border-slate-300 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                          >
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                    tx.txType === 'AGENT_DEPOSIT'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-blue-100 text-blue-800'
                                  }`}
                                >
                                  {tx.txType === 'AGENT_DEPOSIT'
                                    ? t('Kuweka (Deposit)', 'Deposit')
                                    : t('Kutoa (Withdraw)', 'Withdraw')}
                                </span>
                                <span className="font-mono text-slate-600">{tx.refCode}</span>
                                {tx.isTrial && (
                                  <span className="text-[9px] bg-amber-100 text-amber-800 px-1.5 py-0.2 rounded font-semibold">
                                    TRIAL
                                  </span>
                                )}
                              </div>
                              <div className="text-slate-800 font-medium truncate">
                                {tx.agentBusinessName ? `Wakala: ${tx.agentBusinessName} (Till: ${tx.tillNumber})` : tx.summary}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {new Date(tx.createdAt).toLocaleString('en-GB', {
                                  timeZone: 'Africa/Dar_es_Salaam',
                                  day: '2-digit',
                                  month: 'short',
                                  year: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                  hour12: false,
                                })}
                                {' · '}
                                Salio: <span className="font-mono text-slate-700">{formatTzs(tx.balanceAfterTzs)}</span>
                              </div>
                            </div>

                            <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pt-1 sm:pt-0 border-t sm:border-0 border-slate-200">
                              <div className="text-right">
                                <div
                                  className={`font-mono font-bold text-sm ${
                                    tx.txType === 'AGENT_DEPOSIT' ? 'text-emerald-700' : 'text-blue-800'
                                  }`}
                                >
                                  {tx.txType === 'AGENT_DEPOSIT' ? '+' : '-'} {formatTzs(tx.amountTzs)}
                                </div>
                                {tx.feeTzs > 0 && (
                                  <div className="text-[10px] text-slate-500">
                                    Tozo: {formatTzs(tx.feeTzs)}
                                  </div>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  downloadAvalonPayReceiptPng({
                                    refCode: tx.refCode,
                                    txType: tx.txType,
                                    amountTzs: tx.amountTzs,
                                    feeTzs: tx.feeTzs,
                                    customerName: tx.customerName || walletProfile.fullName,
                                    customerAccountNo: tx.accountNo || walletProfile.accountNo,
                                    customerPhoneMasked: tx.customerPhone || walletProfile.phone,
                                    agentBusinessName: tx.agentBusinessName,
                                    tillNumber: tx.tillNumber,
                                    agentCode: tx.agentCode,
                                    balanceAfterTzs: tx.balanceAfterTzs,
                                    createdAt: tx.createdAt,
                                    isTrial: tx.isTrial,
                                  })
                                }
                                className="p-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 cursor-pointer shadow-2xs"
                                title={t('Pakua Risiti (PNG)', 'Download Receipt (PNG)')}
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Live Directory of Official Registered Agents */}
                  <AvalonPayPublicAgentsDirectory t={t} />

                  {/* Server-Gated Financial Buttons */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleServerGatedAction('deposit')}
                      className="py-2.5 px-3 rounded-xl border border-emerald-200 bg-white hover:bg-emerald-50 text-emerald-800 font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <ArrowDownLeft className="w-4 h-4 shrink-0" />
                      <span>{t('Weka Pesa (Deposit)', 'Deposit')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleServerGatedAction('transfer')}
                      className="py-2.5 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-[#071942] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <ArrowLeftRight className="w-4 h-4 shrink-0" />
                      <span>{t('Tuma Pesa (Send)', 'Send Money')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleServerGatedAction('withdraw')}
                      className="py-2.5 px-3 rounded-xl border border-blue-200 bg-white hover:bg-blue-50 text-blue-800 font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <ArrowUpRight className="w-4 h-4 shrink-0" />
                      <span>{t('Toa Pesa (Withdraw)', 'Withdraw')}</span>
                    </button>
                  </div>

                  {/* Profile NIDA & KYC Photo Update */}
                  <form
                    onSubmit={handleSaveNida}
                    className="bg-white rounded-xl border border-slate-200 p-4 space-y-3"
                  >
                    <div className="font-bold text-[#071942]">
                      {t(
                        'Taarifa za Utambulisho (NIDA & Picha za KYC)',
                        'Identity & KYC Photos (NIDA + Passport Size)'
                      )}
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        value={nidaEditValue}
                        onChange={(e) => setNidaEditValue(e.target.value)}
                        placeholder="19950101-12345-00001-12"
                        className="flex-1 px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                      />
                      <button
                        type="submit"
                        disabled={savingNida || uploadingProfilePhoto !== null}
                        className="px-4 py-2 rounded-lg bg-[#071942] hover:bg-[#0d2763] text-amber-300 font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      >
                        {savingNida
                          ? t('Inahifadhi...', 'Saving...')
                          : t('Hifadhi Taarifa & Picha', 'Save NIDA & Photos')}
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 flex items-center justify-between gap-2.5">
                        <label className="flex items-center gap-2.5 cursor-pointer min-w-0 flex-1">
                          {profilePassportPhotoUrl ? (
                            <img
                              src={profilePassportPhotoUrl}
                              alt="Passport Size"
                              className="w-11 h-11 rounded-lg object-cover border border-slate-300 shrink-0 bg-white"
                            />
                          ) : (
                            <div className="w-11 h-11 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                              <Camera className="w-4 h-4 text-[#071942]" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-[11px] font-bold text-slate-800 truncate">
                              {t('Picha ya Passport Size', 'Passport Size Photo')}
                            </div>
                            <div className="text-[10px] text-slate-500 truncate">
                              {uploadingProfilePhoto === 'PASSPORT'
                                ? t('Inapakia...', 'Uploading...')
                                : profilePassportPhotoUrl
                                  ? t('Imepakiwa · Bofya kubadili', 'Uploaded · Click to replace')
                                  : t('Bofya kupakia picha ya uso', 'Click to upload face photo')}
                            </div>
                          </div>
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            onChange={(e) => void handlePickProfilePhoto('PASSPORT', e)}
                            className="hidden"
                          />
                        </label>
                        {profilePassportPhotoUrl && (
                          <button
                            type="button"
                            onClick={() => setProfilePassportPhotoUrl('')}
                            aria-label={t('Ondoa picha ya Passport', 'Remove passport photo')}
                            className="p-1.5 rounded-lg hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 flex items-center justify-between gap-2.5">
                        <label className="flex items-center gap-2.5 cursor-pointer min-w-0 flex-1">
                          {profileNidaPhotoUrl ? (
                            <img
                              src={profileNidaPhotoUrl}
                              alt="Kitambulisho cha NIDA"
                              className="w-14 h-11 rounded-lg object-cover border border-slate-300 shrink-0 bg-white"
                            />
                          ) : (
                            <div className="w-14 h-11 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                              <FileBadge2 className="w-4 h-4 text-amber-600" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-[11px] font-bold text-slate-800 truncate">
                              {t('Picha ya Kitambulisho cha NIDA', 'NIDA ID Card Photo')}
                            </div>
                            <div className="text-[10px] text-slate-500 truncate">
                              {uploadingProfilePhoto === 'NIDA'
                                ? t('Inapakia...', 'Uploading...')
                                : profileNidaPhotoUrl
                                  ? t('Imepakiwa · Bofya kubadili', 'Uploaded · Click to replace')
                                  : t('Bofya kupakia picha ya NIDA', 'Click to upload NIDA ID')}
                            </div>
                          </div>
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            onChange={(e) => void handlePickProfilePhoto('NIDA', e)}
                            className="hidden"
                          />
                        </label>
                        {profileNidaPhotoUrl && (
                          <button
                            type="button"
                            onClick={() => setProfileNidaPhotoUrl('')}
                            aria-label={t('Ondoa picha ya NIDA', 'Remove NIDA photo')}
                            className="p-1.5 rounded-lg hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </form>

                  {/* Change PIN */}
                  <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-bold text-[#071942] inline-flex items-center gap-1.5">
                        <KeyRound className="w-4 h-4 text-amber-600" />
                        <span>{t('Usalama wa PIN', 'PIN Security')}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowPinForm((v) => !v)}
                        className="text-[11px] font-semibold text-[#071942] underline cursor-pointer"
                      >
                        {showPinForm
                          ? t('Funga', 'Close')
                          : t('Badili PIN Yangu', 'Change PIN')}
                      </button>
                    </div>
                    {showPinForm && (
                      <form onSubmit={handleChangePin} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-100">
                        <input
                          required
                          type="password"
                          inputMode="numeric"
                          pattern="\d{4,6}"
                          maxLength={6}
                          value={currentPinInput}
                          onChange={(e) =>
                            setCurrentPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))
                          }
                          placeholder={t('PIN ya Sasa', 'Current PIN')}
                          className="px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                        />
                        <input
                          required
                          type="password"
                          inputMode="numeric"
                          pattern="\d{4,6}"
                          maxLength={6}
                          value={newPinInput}
                          onChange={(e) =>
                            setNewPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))
                          }
                          placeholder={t('PIN Mpya (4–6)', 'New PIN (4–6)')}
                          className="px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                        />
                        <input
                          required
                          type="password"
                          inputMode="numeric"
                          pattern="\d{4,6}"
                          maxLength={6}
                          value={confirmNewPinInput}
                          onChange={(e) =>
                            setConfirmNewPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))
                          }
                          placeholder={t('Rudia PIN Mpya', 'Confirm New PIN')}
                          className="px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                        />
                        <button
                          type="submit"
                          disabled={changingPin}
                          className="sm:col-span-3 py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold cursor-pointer disabled:opacity-60"
                        >
                          {changingPin
                            ? t('Inabadilisha PIN...', 'Updating PIN...')
                            : t('Thibitisha & Badili PIN', 'Update PIN')}
                        </button>
                      </form>
                    )}
                  </div>
                </>
              ) : (
                <form
                  onSubmit={handleCustomerLogin}
                  className="bg-white rounded-xl border border-slate-200 p-5 space-y-3.5"
                >
                  <div>
                    <h3 className="font-display font-bold text-base text-[#071942]">
                      {t('Ingia Kwenye Akaunti Yako ya Avalon Pay', 'Sign In to Your Avalon Pay Wallet')}
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {t(
                        'Weka namba yako ya simu au namba ya akaunti (AV-W-...) na PIN ili kuona salio lako na namba ya kuweka pesa kwa wakala.',
                        'Enter your phone number or account number (AV-W-...) and PIN to view your balance and agent deposit ID.'
                      )}
                    </p>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                      {t('Namba ya Simu au Namba ya Akaunti *', 'Phone or Account Number *')}
                    </label>
                    <input
                      required
                      value={loginIdentifier}
                      onChange={(e) => setLoginIdentifier(e.target.value)}
                      placeholder="0712345678 / AV-W-2026-XXXX"
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 font-mono text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                      {t('PIN Yako ya Siri (Tarakimu 4–6) *', 'Secret PIN (4–6 digits) *')}
                    </label>
                    <input
                      required
                      type="password"
                      inputMode="numeric"
                      pattern="\d{4,6}"
                      maxLength={6}
                      value={loginPin}
                      onChange={(e) =>
                        setLoginPin(e.target.value.replace(/\D/g, '').slice(0, 6))
                      }
                      placeholder="••••"
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 font-mono tracking-widest text-slate-900"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loginBusy}
                    className="w-full py-3 rounded-xl bg-[#071942] hover:bg-[#0d2763] disabled:opacity-60 text-amber-300 font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {loginBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <LogIn className="w-4 h-4" />
                    )}
                    <span>{t('Ingia & Angalia Salio', 'Sign In & View Balance')}</span>
                  </button>
                  <div className="text-center pt-1 text-[11px] text-slate-500">
                    {t('Huna akaunti bado?', 'Need an account?')}{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setInnerTab('OPEN_ACCOUNT');
                        setActionNotice(null);
                      }}
                      className="font-bold text-[#071942] underline cursor-pointer"
                    >
                      {t('Fungua Akaunti (Majaribio)', 'Open Trial Account')}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* TAB 2: REAL PERSISTENT TRIAL ACCOUNT REGISTRATION */}
          {innerTab === 'OPEN_ACCOUNT' && (
            <div className="space-y-4">
              {createdAccount ? (
                <div className="bg-white rounded-xl border border-emerald-200 p-5 space-y-3 text-center">
                  <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
                  <h3 className="font-display font-bold text-lg text-[#071942]">
                    {t('Akaunti Imefunguliwa!', 'Account Created!')}
                  </h3>
                  <div className="space-y-1">
                    <div className="text-[11px] text-slate-500">
                      {t(
                        'Hifadhi namba hii — ndiyo ya kumpa wakala wa Avalon:',
                        'Save this number — give it to an Avalon agent:'
                      )}
                    </div>
                    <div className="inline-flex items-center gap-2">
                      <span className="font-mono font-bold text-xl text-[#071942] tracking-wider tabular-nums">
                        {createdAccount.accountNo}
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText(createdAccount.accountNo, 'acc')}
                        className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-[#071942] cursor-pointer"
                        title={t('Nakili', 'Copy')}
                      >
                        {copiedField === 'acc' ? (
                          <Check className="w-4 h-4 text-emerald-600" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                  <div className="text-slate-700 font-semibold">{createdAccount.fullName}</div>
                  <p className="text-slate-600 leading-relaxed max-w-md mx-auto">
                    {createdAccount.message}
                  </p>
                  <div className="pt-2 flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setLoginIdentifier(createdAccount.accountNo);
                        setCreatedAccount(null);
                        setInnerTab('MY_ACCOUNT');
                      }}
                      className="px-4 py-2 rounded-lg bg-[#071942] text-amber-300 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      <span>{t('Ingia & Angalia Akaunti Yangu', 'Sign In to My Account')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCreatedAccount(null)}
                      className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                    >
                      {t('Fungua Nyingine', 'Open Another')}
                    </button>
                  </div>
                </div>
              ) : (
                <form
                  onSubmit={handleOpenAccount}
                  className="bg-white rounded-xl border border-slate-200 p-5 space-y-3.5"
                >
                  <div>
                    <h3 className="font-display font-bold text-base text-[#071942]">
                      {isRegistered
                        ? t('Fungua Akaunti ya Avalon Pay', 'Open Avalon Pay Account')
                        : t(
                            'Fungua Akaunti ya Majaribio (Avalon Pay)',
                            'Open Trial Avalon Pay Account'
                          )}
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {t(
                        'PIN yako inahifadhiwa kwa usalama wa hali ya juu (hashed) na haiwezi kusomwa na mtu yeyote.',
                        'Your PIN is securely hashed on the server and never stored in plain text.'
                      )}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                        {t('Jina Kamili *', 'Full Name *')}
                      </label>
                      <input
                        required
                        minLength={3}
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Mfano: Juma Mwinyi"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                        {t('Namba ya Simu *', 'Phone Number *')}
                      </label>
                      <input
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="0712345678"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                        {t('Namba ya NIDA (Si lazima sasa)', 'NIDA Number (Optional)')}
                      </label>
                      <input
                        value={nidaNumber}
                        onChange={(e) => setNidaNumber(e.target.value)}
                        placeholder="19950101-..."
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-700">
                        {t(
                          'Picha ya Passport Size & Kitambulisho cha NIDA (Hiari / KYC)',
                          'Passport Size Photo & NIDA ID Card Photo (Optional / KYC)'
                        )}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-2.5 flex items-center justify-between gap-2 hover:border-[#071942] transition-colors">
                          <label className="flex items-center gap-2.5 cursor-pointer min-w-0 flex-1">
                            {signupPassportPhotoUrl ? (
                              <img
                                src={signupPassportPhotoUrl}
                                alt="Passport Size"
                                className="w-11 h-11 rounded-lg object-cover border border-slate-300 shrink-0 bg-white"
                              />
                            ) : (
                              <div className="w-11 h-11 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                                <Camera className="w-4 h-4 text-[#071942]" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="text-[11px] font-bold text-slate-800 truncate">
                                {t('Picha ya Passport Size', 'Passport Size Photo')}
                              </div>
                              <div className="text-[10px] text-slate-500 truncate">
                                {uploadingSignupPhoto === 'PASSPORT'
                                  ? t('Inapakia picha...', 'Uploading photo...')
                                  : signupPassportPhotoUrl
                                    ? t('Imepakiwa (Tayari)', 'Uploaded (Ready)')
                                    : t('Pakia picha yako ya uso', 'Upload your face photo')}
                              </div>
                            </div>
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              onChange={(e) => void handlePickSignupPhoto('PASSPORT', e)}
                              className="hidden"
                            />
                          </label>
                          {signupPassportPhotoUrl && (
                            <button
                              type="button"
                              onClick={() => setSignupPassportPhotoUrl('')}
                              aria-label={t('Ondoa picha', 'Remove photo')}
                              className="p-1 rounded-md hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-2.5 flex items-center justify-between gap-2 hover:border-[#071942] transition-colors">
                          <label className="flex items-center gap-2.5 cursor-pointer min-w-0 flex-1">
                            {signupNidaPhotoUrl ? (
                              <img
                                src={signupNidaPhotoUrl}
                                alt="Kitambulisho cha NIDA"
                                className="w-14 h-11 rounded-lg object-cover border border-slate-300 shrink-0 bg-white"
                              />
                            ) : (
                              <div className="w-14 h-11 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
                                <FileBadge2 className="w-4 h-4 text-amber-600" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="text-[11px] font-bold text-slate-800 truncate">
                                {t('Picha ya Kitambulisho cha NIDA', 'NIDA ID Card Photo')}
                              </div>
                              <div className="text-[10px] text-slate-500 truncate">
                                {uploadingSignupPhoto === 'NIDA'
                                  ? t('Inapakia picha...', 'Uploading photo...')
                                  : signupNidaPhotoUrl
                                    ? t('Imepakiwa (Tayari)', 'Uploaded (Ready)')
                                    : t('Pakia picha ya NIDA yako', 'Upload your NIDA ID photo')}
                              </div>
                            </div>
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              onChange={(e) => void handlePickSignupPhoto('NIDA', e)}
                              className="hidden"
                            />
                          </label>
                          {signupNidaPhotoUrl && (
                            <button
                              type="button"
                              onClick={() => setSignupNidaPhotoUrl('')}
                              aria-label={t('Ondoa picha', 'Remove photo')}
                              className="p-1 rounded-md hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                        {t('PIN ya Siri (Tarakimu 4–6) *', 'Secret PIN (4–6 digits) *')}
                      </label>
                      <input
                        required
                        type="password"
                        inputMode="numeric"
                        pattern="\d{4,6}"
                        maxLength={6}
                        value={pin}
                        onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="••••"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono tracking-widest text-slate-900"
                      />
                    </div>
                  </div>
                  <label className="flex items-start gap-2.5 cursor-pointer rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2.5">
                    <input
                      type="checkbox"
                      required
                      checked={acceptedTrialTerms}
                      onChange={(e) => setAcceptedTrialTerms(e.target.checked)}
                      className="mt-0.5 accent-[#071942]"
                    />
                    <span className="text-[11px] text-slate-700 leading-snug">
                      {isRegistered
                        ? t(
                            'Nakubali masharti ya huduma ya Avalon Pay.',
                            'I accept Avalon Pay terms of service.'
                          )
                        : t(
                            'Naelewa kuwa akaunti hii ni ya MAJARIBIO kwa sasa. Avalon Pay haijasajiliwa rasmi na BoT bado — kuweka na kutoa pesa vitafunguliwa punde usajili utakapokamilika.',
                            'I understand this is a TRIAL account. Deposit and withdrawal stay disabled until BoT licensing is complete.'
                          )}
                    </span>
                  </label>
                  <button
                    type="submit"
                    disabled={submittingAccount || uploadingSignupPhoto !== null}
                    className="w-full py-3 rounded-xl bg-[#071942] hover:bg-[#0d2763] disabled:opacity-60 text-amber-300 font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {submittingAccount ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <UserPlus className="w-4 h-4" />
                    )}
                    <span>
                      {isRegistered
                        ? t('Fungua Akaunti', 'Create Account')
                        : t('Fungua Akaunti ya Majaribio', 'Create Trial Account')}
                    </span>
                  </button>
                </form>
              )}
            </div>
          )}

          {/* TAB 3: PREVIEW + GATED ACTIONS */}
          {innerTab === 'PREVIEW' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1.5">
                  <div className="font-bold text-[#071942] inline-flex items-center gap-1.5">
                    <ArrowLeftRight className="w-4 h-4 text-amber-600" />
                    <span>{t('Bila Akaunti (PIN + NIDA)', 'Cash-to-Cash (PIN + ID)')}</span>
                  </div>
                  <p className="text-slate-600 leading-relaxed">
                    {t(
                      'Mtumaji anakwenda kwa wakala na cash, anapewa namba ya muamala + PIN ya siri. Mpokeaji anaenda kwa wakala mwingine na PIN + kitambulisho halisi.',
                      'Sender pays cash at an agent and receives a Ref + secret PIN. Receiver collects cash with PIN + matching original ID.'
                    )}
                  </p>
                </div>
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1.5">
                  <div className="font-bold text-[#071942] inline-flex items-center gap-1.5">
                    <Wallet className="w-4 h-4 text-amber-600" />
                    <span>{t('Akaunti ya Avalon (Wallet)', 'Avalon Customer Wallet')}</span>
                  </div>
                  <p className="text-slate-600 leading-relaxed">
                    {t(
                      'Fungua akaunti na uingie kuona namba yako ya akaunti (AV-W-...) pamoja na salio lako. Kuweka, kutuma na kutoa pesa vitafunguka baada ya usajili wa BoT.',
                      'Open a wallet and sign in to view your account number (AV-W-...) and balance. Cash services unlock after BoT licensing.'
                    )}
                  </p>
                </div>
              </div>

              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-[#071942]">
                    {t('Kikokotoo cha Ada (1,000 / 2,000 / 5,000)', 'Flat-Fee Calculator')}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {liveStatus?.accountCount || 0} {t('akaunti za majaribio', 'accounts')}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                      {t('Kiasi Cha Mfano (TZS)', 'Sample Amount (TZS)')}
                    </label>
                    <input
                      type="number"
                      min={1000}
                      max={10000000}
                      step={1000}
                      value={sampleAmount}
                      onChange={(e) =>
                        setSampleAmount(
                          Math.min(10_000_000, Math.max(0, Number(e.target.value) || 0))
                        )
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold text-[#071942] tabular-nums"
                    />
                  </div>
                  <div className="flex flex-col justify-end">
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setFeeMode('SENDER_PAYS')}
                        className={`px-2 py-2 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                          feeMode === 'SENDER_PAYS'
                            ? 'bg-[#071942] text-amber-300 border-[#071942]'
                            : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        {t('Mtumaji Alipe', 'Sender Pays')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setFeeMode('DEDUCT_FROM_AMOUNT')}
                        className={`px-2 py-2 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                          feeMode === 'DEDUCT_FROM_AMOUNT'
                            ? 'bg-[#071942] text-amber-300 border-[#071942]'
                            : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        {t('Kata Kwenye Kiasi', 'Deduct Fee')}
                      </button>
                    </div>
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 grid grid-cols-3 gap-2 text-center">
                  <div>
                    <div className="text-[10px] text-slate-500">
                      {t('Mtumaji Anakatwa', 'Sender Debit')}
                    </div>
                    <div className="font-mono font-bold text-slate-900 tabular-nums">
                      {formatTzs(senderDebit)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">{t('Ada', 'Fee')}</div>
                    <div className="font-mono font-bold text-amber-700 tabular-nums">
                      {formatTzs(feeMeta.fee)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">
                      {t('Mpokeaji Anapata', 'Receiver Gets')}
                    </div>
                    <div className="font-mono font-bold text-emerald-700 tabular-nums">
                      {formatTzs(receiverGets)}
                    </div>
                  </div>
                </div>
                <div className="text-[10px] text-slate-500">
                  {lang === 'sw' ? feeMeta.tierSw : feeMeta.tierEn}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleServerGatedAction('deposit')}
                  className="py-2.5 px-3 rounded-xl border border-emerald-200 bg-white hover:bg-emerald-50 text-emerald-800 font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <ArrowDownLeft className="w-4 h-4 shrink-0" />
                  <span>{t('Weka Pesa (Deposit)', 'Deposit')}</span>
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleServerGatedAction('transfer')}
                  className="py-2.5 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-[#071942] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <ArrowLeftRight className="w-4 h-4 shrink-0" />
                  <span>{t('Tuma Pesa (Send)', 'Send Money')}</span>
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleServerGatedAction('withdraw')}
                  className="py-2.5 px-3 rounded-xl border border-blue-200 bg-white hover:bg-blue-50 text-blue-800 font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <ArrowUpRight className="w-4 h-4 shrink-0" />
                  <span>{t('Toa Pesa (Withdraw)', 'Withdraw')}</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 4: OFFICIAL AGENT PORTAL */}
          {innerTab === 'AGENT_PORTAL' && (
            <AvalonPayAgentPortalTab
              isActive={isOpen && innerTab === 'AGENT_PORTAL'}
              t={t}
              onNotice={setActionNotice}
            />
          )}
        </div>

        {/* Footer */}
        <div className="bg-white border-t border-slate-200 px-5 py-3 flex items-center justify-between gap-3 shrink-0 text-[11px] text-slate-500">
          <div className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>
              {isRegistered
                ? t('Leseni imethibitishwa na Mmiliki.', 'License verified by Owner.')
                : t(
                    'Hakuna pesa inayochukuliwa mpaka usajili wa BoT ukamilike.',
                    'Zero funds accepted until BoT registration completes.'
                  )}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold cursor-pointer shrink-0"
          >
            {t('Funga', 'Close')}
          </button>
        </div>
      </div>
    </div>
  );
};
