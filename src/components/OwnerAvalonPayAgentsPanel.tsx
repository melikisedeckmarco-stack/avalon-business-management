import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Camera,
  CheckCircle2,
  Copy,
  FileBadge2,
  KeyRound,
  Lock,
  Search,
  ShieldCheck,
  Store,
  Trash2,
  Undo2,
  Unlock,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import type { OfficialIdType } from '../types';
import { formatTzs } from '../utils/formatters';

async function compressAgentKycPhoto(
  file: File,
  maxDim: number,
  maxBytes: number
): Promise<string> {
  if (!/^image\/(jpeg|jpg|png|webp)$/i.test(file.type)) {
    throw new Error('Chagua picha halisi ya JPG, PNG au WebP.');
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
    throw new Error('Picha ni kubwa sana. Chagua picha ndogo zaidi.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface OwnerAvalonPayAgent {
  id: string;
  agentCode: string;
  tillNumber: string;
  businessName: string;
  ownerName: string;
  phone: string;
  idType?: OfficialIdType;
  idNumber?: string;
  nidaNumber: string;
  dob?: string;
  address?: string;
  photoUrl?: string;
  idPhotoUrl?: string;
  region: string;
  districtArea: string;
  guarantorName: string;
  guarantorPhone: string;
  floatBalanceTzs: number;
  commissionEarnedTzs?: number;
  dailyLimitTzs: number;
  status: 'TRIAL' | 'ACTIVE' | 'FROZEN';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface OwnerAvalonPayOtcTransfer {
  id: string;
  refCode: string;
  senderAgentCode: string;
  senderBusinessName: string;
  receiverName: string;
  receiverPhone: string;
  receiverIdNumber: string;
  amountTzs: number;
  feeTzs: number;
  senderCommissionTzs: number;
  receiverCommissionTzs: number;
  hqFeeTzs: number;
  pinAttempts: number;
  status: 'PENDING' | 'PAID_OUT' | 'LOCKED' | 'CANCELLED';
  isTrial: boolean;
  receivingAgentCode: string | null;
  receivingBusinessName: string | null;
  createdAt: string;
}

export interface OwnerAvalonPayAuditItem {
  id: string;
  actor: string;
  action: string;
  summary: string;
  createdAt: string;
}

interface OwnerAvalonPayAgentsPanelProps {
  authFetch: (input: string, init?: RequestInit) => Promise<Response>;
  agents: OwnerAvalonPayAgent[];
  otcTransfers?: OwnerAvalonPayOtcTransfer[];
  onAgentsChange: (next: OwnerAvalonPayAgent[]) => void;
  onOtcTransfersChange?: (next: OwnerAvalonPayOtcTransfer[]) => void;
  onAuditChange?: (next: OwnerAvalonPayAuditItem[]) => void;
  isRegistered: boolean;
  t: (sw: string, en: string) => string;
}

export const OwnerAvalonPayAgentsPanel: React.FC<OwnerAvalonPayAgentsPanelProps> = ({
  authFetch,
  agents,
  otcTransfers = [],
  onAgentsChange,
  onOtcTransfersChange,
  onAuditChange,
  isRegistered,
  t,
}) => {
  const [businessName, setBusinessName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [phone, setPhone] = useState('');
  const [idType, setIdType] = useState<OfficialIdType>('NIDA');
  const [nidaNumber, setNidaNumber] = useState('');
  const [dob, setDob] = useState('');
  const [address, setAddress] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [idPhotoUrl, setIdPhotoUrl] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState<'FACE' | 'ID' | null>(null);
  const [zoomedAgentImage, setZoomedAgentImage] = useState<{ title: string; url: string } | null>(null);
  const [region, setRegion] = useState('Dar es Salaam');
  const [districtArea, setDistrictArea] = useState('');
  const [guarantorName, setGuarantorName] = useState('');
  const [guarantorPhone, setGuarantorPhone] = useState('');
  const [dailyLimitTzs, setDailyLimitTzs] = useState('5000000');
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdAgent, setCreatedAgent] = useState<OwnerAvalonPayAgent | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'TRIAL' | 'ACTIVE' | 'FROZEN'>('ALL');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [resetPinId, setResetPinId] = useState<string | null>(null);
  const [resetPinValue, setResetPinValue] = useState('');
  const [floatEditId, setFloatEditId] = useState<string | null>(null);
  const [floatAmountInput, setFloatAmountInput] = useState('500000');
  const [floatNoteInput, setFloatNoteInput] = useState('');
  const [otcBusyId, setOtcBusyId] = useState<string | null>(null);

  const handleAdjustFloat = async (id: string, direction: 'TOPUP' | 'DEDUCT') => {
    const amt = Math.round(Number(floatAmountInput) || 0);
    if (amt < 1000) {
      setError(t('Weka kiasi cha float angalau TZS 1,000.', 'Enter at least TZS 1,000.'));
      return;
    }
    setBusyId(id);
    setError(null);
    try {
      const res = await authFetch(`/api/owner/avalon-pay/agents/${encodeURIComponent(id)}/float`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amountTzs: amt, direction, note: floatNoteInput.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        agents?: OwnerAvalonPayAgent[];
        audit?: OwnerAvalonPayAuditItem[];
      };
      if (!res.ok) {
        setError(data.error || t('Imeshindwa kubadili float.', 'Could not adjust float.'));
        return;
      }
      if (Array.isArray(data.agents)) onAgentsChange(data.agents);
      if (Array.isArray(data.audit) && onAuditChange) onAuditChange(data.audit);
      setFloatEditId(null);
      setFloatNoteInput('');
    } catch {
      setError(t('Tatizo la mtandao.', 'Network error.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleOtcAction = async (id: string, action: 'unlock' | 'cancel') => {
    setOtcBusyId(id);
    setError(null);
    try {
      const res = await authFetch(
        `/api/owner/avalon-pay/otc-transfers/${encodeURIComponent(id)}/${action}`,
        { method: 'POST' }
      );
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        agents?: OwnerAvalonPayAgent[];
        otcTransfers?: OwnerAvalonPayOtcTransfer[];
        audit?: OwnerAvalonPayAuditItem[];
      };
      if (!res.ok) {
        setError(data.error || t('Imeshindwa kutekeleza amri.', 'Action failed.'));
        return;
      }
      if (Array.isArray(data.agents)) onAgentsChange(data.agents);
      if (Array.isArray(data.otcTransfers) && onOtcTransfersChange) {
        onOtcTransfersChange(data.otcTransfers);
      }
      if (Array.isArray(data.audit) && onAuditChange) onAuditChange(data.audit);
    } catch {
      setError(t('Tatizo la mtandao.', 'Network error.'));
    } finally {
      setOtcBusyId(null);
    }
  };

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const kpis = useMemo(() => {
    const active = agents.filter((a) => a.status === 'ACTIVE').length;
    const trial = agents.filter((a) => a.status === 'TRIAL').length;
    const frozen = agents.filter((a) => a.status === 'FROZEN').length;
    return { total: agents.length, active, trial, frozen };
  }, [agents]);

  const filteredAgents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return agents.filter((a) => {
      if (statusFilter !== 'ALL' && a.status !== statusFilter) return false;
      if (!q) return true;
      return (
        a.businessName.toLowerCase().includes(q) ||
        a.ownerName.toLowerCase().includes(q) ||
        a.agentCode.toLowerCase().includes(q) ||
        a.tillNumber.toLowerCase().includes(q) ||
        a.phone.toLowerCase().includes(q) ||
        a.nidaNumber.toLowerCase().includes(q) ||
        a.region.toLowerCase().includes(q)
      );
    });
  }, [agents, searchQuery, statusFilter]);

  const handlePickAgentPhoto = async (
    target: 'FACE' | 'ID',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setUploadingPhoto(target);
    try {
      const dataUrl = await compressAgentKycPhoto(
        file,
        target === 'FACE' ? 480 : 880,
        target === 'FACE' ? 220_000 : 320_000
      );
      if (target === 'FACE') setPhotoUrl(dataUrl);
      else setIdPhotoUrl(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Imeshindwa kupakia picha.', 'Failed to upload photo.'));
    } finally {
      setUploadingPhoto(null);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreatedAgent(null);
    setSubmitting(true);
    try {
      const res = await authFetch('/api/owner/avalon-pay/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessName: businessName.trim(),
          ownerName: ownerName.trim(),
          phone: phone.trim(),
          idType,
          idNumber: nidaNumber.trim(),
          nidaNumber: nidaNumber.trim(),
          dob: dob.trim(),
          address: address.trim(),
          photoUrl,
          idPhotoUrl,
          region: region.trim() || 'Dar es Salaam',
          districtArea: districtArea.trim(),
          guarantorName: guarantorName.trim(),
          guarantorPhone: guarantorPhone.trim(),
          dailyLimitTzs: Number(dailyLimitTzs) || 5_000_000,
          pin: pin.trim(),
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        agent?: OwnerAvalonPayAgent;
        agents?: OwnerAvalonPayAgent[];
        audit?: OwnerAvalonPayAuditItem[];
      };
      if (!res.ok) {
        setError(data.error || t('Imeshindwa kusajili wakala.', 'Could not register agent.'));
        return;
      }
      if (Array.isArray(data.agents)) onAgentsChange(data.agents);
      if (Array.isArray(data.audit) && onAuditChange) onAuditChange(data.audit);
      if (data.agent) setCreatedAgent(data.agent);
      setBusinessName('');
      setOwnerName('');
      setPhone('');
      setIdType('NIDA');
      setNidaNumber('');
      setDob('');
      setAddress('');
      setPhotoUrl('');
      setIdPhotoUrl('');
      setDistrictArea('');
      setGuarantorName('');
      setGuarantorPhone('');
      setPin('');
    } catch {
      setError(t('Tatizo la mtandao. Jaribu tena.', 'Network error. Please retry.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (id: string, status: 'TRIAL' | 'ACTIVE' | 'FROZEN') => {
    setBusyId(id);
    setError(null);
    try {
      const res = await authFetch(`/api/owner/avalon-pay/agents/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const data = (await res.json()) as {
        error?: string;
        agents?: OwnerAvalonPayAgent[];
        audit?: OwnerAvalonPayAuditItem[];
      };
      if (!res.ok) {
        setError(data.error || t('Imeshindwa kubadili hali.', 'Could not update status.'));
        return;
      }
      if (Array.isArray(data.agents)) onAgentsChange(data.agents);
      if (Array.isArray(data.audit) && onAuditChange) onAuditChange(data.audit);
    } catch {
      setError(t('Tatizo la mtandao.', 'Network error.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleResetPin = async (id: string) => {
    if (!/^\d{4,6}$/.test(resetPinValue.trim())) {
      setError(t('PIN mpya lazima iwe tarakimu 4 hadi 6.', 'New PIN must be 4 to 6 digits.'));
      return;
    }
    setBusyId(id);
    setError(null);
    try {
      const res = await authFetch(`/api/owner/avalon-pay/agents/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPin: resetPinValue.trim() }),
      });
      const data = (await res.json()) as {
        error?: string;
        agents?: OwnerAvalonPayAgent[];
        audit?: OwnerAvalonPayAuditItem[];
      };
      if (!res.ok) {
        setError(data.error || t('Imeshindwa kubadili PIN.', 'Could not reset PIN.'));
        return;
      }
      if (Array.isArray(data.agents)) onAgentsChange(data.agents);
      if (Array.isArray(data.audit) && onAuditChange) onAuditChange(data.audit);
      setResetPinId(null);
      setResetPinValue('');
    } catch {
      setError(t('Tatizo la mtandao.', 'Network error.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      const res = await authFetch(`/api/owner/avalon-pay/agents/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as {
        error?: string;
        agents?: OwnerAvalonPayAgent[];
        audit?: OwnerAvalonPayAuditItem[];
      };
      if (!res.ok) {
        setError(data.error || t('Imeshindwa kufuta wakala.', 'Could not delete agent.'));
        return;
      }
      if (Array.isArray(data.agents)) onAgentsChange(data.agents);
      if (Array.isArray(data.audit) && onAuditChange) onAuditChange(data.audit);
      setConfirmDeleteId(null);
    } catch {
      setError(t('Tatizo la mtandao.', 'Network error.'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="space-y-4">
      <div className="bg-gradient-to-br from-[#071942] via-[#0c2863] to-[#081b44] text-white rounded-2xl p-5 border border-amber-400/35">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-amber-300">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{t('Sajili ya Mawakala Kwenye Seva (Owner Pekee)', 'Official Server Agent Registry (Owner Only)')}</span>
            </div>
            <h2 className="font-display font-extrabold text-lg sm:text-xl mt-1">
              {t(
                'Akaunti Rasmi za Mawakala — NIDA, Till & Kodi (AV-AG)',
                'Official Agent Accounts — NIDA, Till & Code (AV-AG)'
              )}
            </h2>
            <p className="text-xs text-blue-100 mt-1 max-w-2xl leading-relaxed">
              {t(
                'Kila wakala anayesajiliwa hapa anahifadhiwa kwenye seva na kupewa Kodi ya Wakala (AV-AG-XXXX) pamoja na Namba ya Till ya tarakimu 6 na PIN ya kuingia. Kuweka na kutoa pesa halisi zinabaki zimefungwa hadi leseni ya BoT ikamilike.',
                'Each agent registered here is saved on the server with a unique Agent Code (AV-AG-XXXX), 6-digit Till number, and login PIN. Live cash-in/cash-out stay locked until BoT licensing completes.'
              )}
            </p>
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-400/15 border border-amber-300/40 text-amber-200 text-[11px] font-bold shrink-0">
            <Lock className="w-3.5 h-3.5" />
            <span>
              {isRegistered
                ? t('LIVE — Bank Rail Inasubiriwa', 'LIVE — Bank Rail Pending')
                : t('Majaribio — Miamala Imefungwa', 'Pre-Licensed — Cash Locked')}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-4">
          <div className="rounded-xl bg-white/10 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-blue-200">{t('Jumla', 'Total')}</div>
            <div className="font-display text-lg font-extrabold text-white">{kpis.total}</div>
          </div>
          <div className="rounded-xl bg-emerald-500/20 border border-emerald-400/30 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-emerald-200">{t('Hai (Active)', 'Active')}</div>
            <div className="font-display text-lg font-extrabold text-emerald-100">{kpis.active}</div>
          </div>
          <div className="rounded-xl bg-amber-400/20 border border-amber-300/30 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-amber-200">{t('Majaribio', 'Trial')}</div>
            <div className="font-display text-lg font-extrabold text-amber-100">{kpis.trial}</div>
          </div>
          <div className="rounded-xl bg-red-500/20 border border-red-400/30 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-red-200">{t('Imefungwa', 'Frozen')}</div>
            <div className="font-display text-lg font-extrabold text-red-100">{kpis.frozen}</div>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-semibold text-red-800">
          {error}
        </div>
      )}

      {createdAgent && (
        <div className="rounded-2xl bg-emerald-50 border border-emerald-300 p-4 space-y-2.5 text-xs">
          <div className="flex items-center gap-2 font-extrabold text-emerald-900">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              {t(
                `Wakala "${createdAgent.businessName}" amesajiliwa rasmi!`,
                `Agent "${createdAgent.businessName}" registered successfully!`
              )}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="rounded-xl bg-white border border-emerald-200 px-3 py-2 flex items-center justify-between gap-2">
              <div>
                <div className="text-[10px] font-bold uppercase text-slate-500">{t('Namba ya Till', 'Till Number')}</div>
                <div className="font-mono text-base font-extrabold text-[#071942]">{createdAgent.tillNumber}</div>
              </div>
              <button
                type="button"
                onClick={() => void handleCopy(`new-till`, createdAgent.tillNumber)}
                className="px-2 py-1.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-900 font-bold cursor-pointer inline-flex items-center gap-1"
              >
                <Copy className="w-3 h-3" />
                <span>{copiedKey === 'new-till' ? t('Imenakiliwa', 'Copied') : t('Nakili', 'Copy')}</span>
              </button>
            </div>
            <div className="rounded-xl bg-white border border-emerald-200 px-3 py-2 flex items-center justify-between gap-2">
              <div>
                <div className="text-[10px] font-bold uppercase text-slate-500">{t('Kodi ya Wakala', 'Agent Code')}</div>
                <div className="font-mono text-sm font-extrabold text-[#071942]">{createdAgent.agentCode}</div>
              </div>
              <button
                type="button"
                onClick={() => void handleCopy(`new-code`, createdAgent.agentCode)}
                className="px-2 py-1.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-900 font-bold cursor-pointer inline-flex items-center gap-1"
              >
                <Copy className="w-3 h-3" />
                <span>{copiedKey === 'new-code' ? t('Imenakiliwa', 'Copied') : t('Nakili', 'Copy')}</span>
              </button>
            </div>
            <div className="rounded-xl bg-white border border-emerald-200 px-3 py-2">
              <div className="text-[10px] font-bold uppercase text-slate-500">{t('NIDA & Simu', 'NIDA & Phone')}</div>
              <div className="font-mono font-bold text-slate-800">{createdAgent.phone}</div>
              <div className="font-mono text-[11px] text-slate-600">{createdAgent.nidaNumber}</div>
            </div>
          </div>
          <p className="text-[11px] text-emerald-800">
            {t(
              'Mpe wakala Namba ya Till/Kodi pamoja na PIN ya awali uliyoweka ili aingie kupitia "Mlango wa Wakala" na abadili PIN yake.',
              'Share the Till/Agent Code and initial PIN with the agent so they can log in via the Agent Portal and change their PIN.'
            )}
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 text-xs">
        <form
          onSubmit={handleRegister}
          className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3"
        >
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-[#071942]" />
            <h3 className="font-display font-bold text-base text-[#071942]">
              {t('Sajili Wakala Rasmi', 'Register Official Agent')}
            </h3>
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-700">{t('Jina la Duka / Kituo *', 'Shop / Kiosk Name *')}</label>
            <input
              required
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              placeholder="mf. Kariakoo Hub Wakala"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-700">{t('Jina Kamili la Wakala / Msimamizi *', 'Agent Full Name *')}</label>
            <input
              required
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              placeholder="mf. Juma Ally Mwalimu"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-700">{t('Simu Rasmi *', 'Official Phone *')}</label>
              <input
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="0712345678"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-700">{t('PIN ya Awali (4–6) *', 'Initial PIN (4–6) *')}</label>
              <input
                required
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="••••"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-700">{t('Aina ya Kitambulisho *', 'Official ID Type *')}</label>
              <select
                value={idType}
                onChange={(e) => setIdType(e.target.value as OfficialIdType)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-900"
              >
                <option value="NIDA">NIDA (Taifa)</option>
                <option value="VOTER_ID">{t('Mpiga Kura', 'Voter ID')}</option>
                <option value="DRIVING_LICENSE">{t('Leseni ya Udereva', 'Driving License')}</option>
                <option value="PASSPORT">{t('Pasipoti', 'Passport')}</option>
                <option value="ZANZIBAR_ID">{t('Mzanzibari', 'Zanzibar ID')}</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-700">{t('Namba ya Kitambulisho *', 'ID Number *')}</label>
              <input
                required
                value={nidaNumber}
                onChange={(e) => setNidaNumber(e.target.value)}
                placeholder="19900101-12345-00001-11"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-700">{t('Tarehe ya Kuzaliwa', 'Date of Birth')}</label>
              <input
                type="date"
                value={dob}
                onChange={(e) => setDob(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-700">{t('Makazi Halisi / Mtaa', 'Street Address')}</label>
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder={t('Kata / Mtaa / Nyumba', 'Ward / Street')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <label className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-2 flex items-center gap-2 cursor-pointer hover:border-[#071942]">
              {photoUrl ? (
                <img src={photoUrl} alt="Passport" className="w-9 h-9 rounded object-cover border border-slate-300 shrink-0" />
              ) : (
                <Camera className="w-4 h-4 text-[#071942] shrink-0" />
              )}
              <span className="text-[11px] font-semibold text-slate-800 truncate">
                {uploadingPhoto === 'FACE'
                  ? t('Inapakia...', 'Uploading...')
                  : photoUrl
                  ? t('Picha Uso (Tayari)', 'Face Photo (OK)')
                  : t('Pakia Passport Size', 'Upload Face Photo')}
              </span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => void handlePickAgentPhoto('FACE', e)}
                className="hidden"
              />
            </label>
            <label className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-2 flex items-center gap-2 cursor-pointer hover:border-[#071942]">
              {idPhotoUrl ? (
                <img src={idPhotoUrl} alt="ID" className="w-11 h-9 rounded object-cover border border-slate-300 shrink-0" />
              ) : (
                <FileBadge2 className="w-4 h-4 text-amber-600 shrink-0" />
              )}
              <span className="text-[11px] font-semibold text-slate-800 truncate">
                {uploadingPhoto === 'ID'
                  ? t('Inapakia...', 'Uploading...')
                  : idPhotoUrl
                  ? t('Picha ID (Tayari)', 'ID Photo (OK)')
                  : t('Pakia Picha ya ID', 'Upload ID Photo')}
              </span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => void handlePickAgentPhoto('ID', e)}
                className="hidden"
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-700">{t('Mkoa *', 'Region *')}</label>
              <input
                required
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                placeholder="Dar es Salaam"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-700">{t('Wilaya / Mtaa', 'District / Area')}</label>
              <input
                value={districtArea}
                onChange={(e) => setDistrictArea(e.target.value)}
                placeholder="Kariakoo"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-700">{t('Mdhamini', 'Guarantor')}</label>
              <input
                value={guarantorName}
                onChange={(e) => setGuarantorName(e.target.value)}
                placeholder={t('Jina kamili', 'Full name')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-700">{t('Simu Mdhamini', 'Guarantor Phone')}</label>
              <input
                value={guarantorPhone}
                onChange={(e) => setGuarantorPhone(e.target.value)}
                placeholder="0755000000"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
              />
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-700">{t('Ukomo wa Miamala kwa Siku (TZS)', 'Daily Transaction Limit (TZS)')}</label>
            <input
              type="number"
              min={100000}
              step={100000}
              value={dailyLimitTzs}
              onChange={(e) => setDailyLimitTzs(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[42px] rounded-xl bg-[#071942] hover:bg-[#0d2763] disabled:opacity-60 text-amber-300 font-extrabold cursor-pointer transition-colors"
          >
            {submitting
              ? t('Inasajili wakala...', 'Registering agent...')
              : t('Sajili & Toa Namba ya Till', 'Register & Issue Till Number')}
          </button>
        </form>

        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Store className="w-4 h-4 text-[#071942]" />
              <h3 className="font-display font-bold text-base text-[#071942]">
                {t('Mawakala Waliosajiliwa Kwenye Seva', 'Server-Registered Agents')} ({filteredAgents.length})
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('Tafuta till, kodi, NIDA, duka...', 'Search till, code, NIDA, shop...')}
                  className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-900 w-52"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as 'ALL' | 'TRIAL' | 'ACTIVE' | 'FROZEN')
                }
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-800 bg-white"
              >
                <option value="ALL">{t('Hali Zote', 'All Status')}</option>
                <option value="ACTIVE">{t('Hai (Active)', 'Active')}</option>
                <option value="TRIAL">{t('Majaribio (Trial)', 'Trial')}</option>
                <option value="FROZEN">{t('Imefungwa (Frozen)', 'Frozen')}</option>
              </select>
            </div>
          </div>

          {filteredAgents.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-slate-500">
              {t(
                'Hakuna wakala aliyesajiliwa bado kwenye seva. Tumia fomu ya kushoto kumsajili wakala kwa NIDA yake na kumpa Namba ya Till.',
                'No server-registered agents yet. Use the form on the left to register an agent with NIDA and issue a Till number.'
              )}
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
              {filteredAgents.map((ag) => (
                <div
                  key={ag.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      {ag.photoUrl ? (
                        <button
                          type="button"
                          onClick={() =>
                            setZoomedAgentImage({
                              title: `${ag.ownerName} (${ag.businessName})`,
                              url: ag.photoUrl!,
                            })
                          }
                          className="cursor-pointer shrink-0"
                        >
                          <img
                            src={ag.photoUrl}
                            alt={ag.ownerName}
                            className="w-10 h-10 rounded-xl object-cover border border-slate-300"
                          />
                        </button>
                      ) : null}
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display font-bold text-sm text-[#071942]">
                            {ag.businessName}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                              ag.status === 'ACTIVE'
                                ? 'bg-emerald-100 text-emerald-800'
                                : ag.status === 'FROZEN'
                                  ? 'bg-red-100 text-red-800'
                                  : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {ag.status}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600 mt-0.5">
                          {ag.ownerName} · {ag.region}
                          {ag.districtArea ? ` (${ag.districtArea})` : ''}
                          {ag.address ? ` · ${ag.address}` : ''}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleCopy(`till-${ag.id}`, ag.tillNumber)}
                        className="px-2 py-1 rounded-lg bg-[#071942] text-amber-300 font-mono text-[11px] font-bold cursor-pointer inline-flex items-center gap-1"
                        title={t('Nakili Namba ya Till', 'Copy Till Number')}
                      >
                        <span>Till: {ag.tillNumber}</span>
                        <Copy className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopy(`code-${ag.id}`, ag.agentCode)}
                        className="px-2 py-1 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-900 font-mono text-[11px] font-bold cursor-pointer"
                        title={t('Nakili Kodi ya Wakala', 'Copy Agent Code')}
                      >
                        {copiedKey === `code-${ag.id}` ? t('Imenakiliwa', 'Copied') : ag.agentCode}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <div className="rounded-lg bg-white border border-slate-200 px-2.5 py-1.5">
                      <div className="text-[10px] text-slate-500">{t('Simu', 'Phone')}</div>
                      <div className="font-mono font-bold text-slate-800">{ag.phone}</div>
                    </div>
                    <div className="rounded-lg bg-white border border-slate-200 px-2.5 py-1.5">
                      <div className="text-[10px] text-slate-500">{ag.idType || 'NIDA'}</div>
                      <div className="font-mono font-bold text-slate-800 break-all">{ag.idNumber || ag.nidaNumber}</div>
                      {ag.idPhotoUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setZoomedAgentImage({
                              title: `${ag.ownerName} — ${ag.idType || 'NIDA'} (${ag.idNumber || ag.nidaNumber})`,
                              url: ag.idPhotoUrl!,
                            })
                          }
                          className="text-[10px] text-blue-700 font-bold hover:underline cursor-pointer mt-0.5"
                        >
                          {t('Angalia Picha ya ID', 'View ID Photo')}
                        </button>
                      )}
                    </div>
                    <div className="rounded-lg bg-white border border-slate-200 px-2.5 py-1.5">
                      <div className="text-[10px] text-slate-500">{t('Float / Kamisheni', 'Float / Comm.')}</div>
                      <div className="font-mono font-bold text-[#071942]">
                        {formatTzs(ag.floatBalanceTzs)}
                      </div>
                      <div className="text-[10px] text-emerald-700 font-semibold">
                        +{formatTzs(ag.commissionEarnedTzs || 0)}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white border border-slate-200 px-2.5 py-1.5">
                      <div className="text-[10px] text-slate-500">{t('Mdhamini', 'Guarantor')}</div>
                      <div className="font-semibold text-slate-800 truncate">{ag.guarantorName || '-'}</div>
                      <div className="font-mono text-[10px] text-slate-500">{ag.guarantorPhone || ''}</div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {ag.status !== 'ACTIVE' && (
                      <button
                        type="button"
                        disabled={busyId === ag.id}
                        onClick={() => void handleStatusChange(ag.id, 'ACTIVE')}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-50"
                      >
                        {t('Washa (Active)', 'Activate')}
                      </button>
                    )}
                    {ag.status !== 'TRIAL' && (
                      <button
                        type="button"
                        disabled={busyId === ag.id}
                        onClick={() => void handleStatusChange(ag.id, 'TRIAL')}
                        className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-bold cursor-pointer disabled:opacity-50"
                      >
                        {t('Majaribio', 'Trial')}
                      </button>
                    )}
                    {ag.status !== 'FROZEN' && (
                      <button
                        type="button"
                        disabled={busyId === ag.id}
                        onClick={() => void handleStatusChange(ag.id, 'FROZEN')}
                        className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer disabled:opacity-50"
                      >
                        {t('Funga (Freeze)', 'Freeze')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setFloatEditId(floatEditId === ag.id ? null : ag.id);
                        setResetPinId(null);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#071942] hover:bg-[#0d2763] text-amber-300 font-bold cursor-pointer inline-flex items-center gap-1"
                    >
                      <Wallet className="w-3 h-3" />
                      <span>{t('Float ±', 'Float ±')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setResetPinId(resetPinId === ag.id ? null : ag.id);
                        setFloatEditId(null);
                        setResetPinValue('');
                      }}
                      className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-bold cursor-pointer inline-flex items-center gap-1"
                    >
                      <KeyRound className="w-3 h-3" />
                      <span>{t('Badili PIN', 'Reset PIN')}</span>
                    </button>
                    {confirmDeleteId === ag.id ? (
                      <div className="inline-flex items-center gap-1 ml-auto">
                        <span className="text-[11px] font-bold text-red-700">{t('Futa?', 'Delete?')}</span>
                        <button
                          type="button"
                          disabled={busyId === ag.id}
                          onClick={() => void handleDelete(ag.id)}
                          className="px-2 py-1 rounded-lg bg-red-700 text-white font-bold cursor-pointer"
                        >
                          {t('Ndiyo', 'Yes')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 font-bold cursor-pointer"
                        >
                          {t('Hapana', 'No')}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(ag.id)}
                        className="px-2.5 py-1 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 font-bold cursor-pointer inline-flex items-center gap-1 ml-auto"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{t('Futa', 'Delete')}</span>
                      </button>
                    )}
                  </div>

                  {floatEditId === ag.id && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200">
                      <input
                        type="number"
                        min={1000}
                        step={50000}
                        value={floatAmountInput}
                        onChange={(e) => setFloatAmountInput(e.target.value)}
                        placeholder={t('Kiasi (TZS)', 'Amount (TZS)')}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-xs w-36 text-slate-900"
                      />
                      <input
                        value={floatNoteInput}
                        onChange={(e) => setFloatNoteInput(e.target.value)}
                        placeholder={t('Sababu (si lazima)', 'Note (optional)')}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs flex-1 min-w-[140px] text-slate-900"
                      />
                      <button
                        type="button"
                        disabled={busyId === ag.id}
                        onClick={() => void handleAdjustFloat(ag.id, 'TOPUP')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer"
                      >
                        {t('+ Ongeza Float', '+ Top Up')}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === ag.id}
                        onClick={() => void handleAdjustFloat(ag.id, 'DEDUCT')}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
                      >
                        {t('- Punguza', '- Deduct')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setFloatEditId(null)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 font-bold cursor-pointer"
                      >
                        {t('Ghairi', 'Cancel')}
                      </button>
                    </div>
                  )}

                  {resetPinId === ag.id && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200">
                      <input
                        type="password"
                        inputMode="numeric"
                        maxLength={6}
                        value={resetPinValue}
                        onChange={(e) =>
                          setResetPinValue(e.target.value.replace(/\D/g, '').slice(0, 6))
                        }
                        placeholder={t('Weka PIN mpya (4–6)', 'Enter new PIN (4–6)')}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-xs w-44 text-slate-900"
                      />
                      <button
                        type="button"
                        disabled={busyId === ag.id}
                        onClick={() => void handleResetPin(ag.id)}
                        className="px-3 py-1.5 rounded-lg bg-[#071942] text-amber-300 font-bold cursor-pointer"
                      >
                        {t('Hifadhi PIN Mpya', 'Save New PIN')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setResetPinId(null)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 font-bold cursor-pointer"
                      >
                        {t('Ghairi', 'Cancel')}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Server-Backed Secret PIN OTC Transfers Oversight */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="w-4 h-4 text-[#071942]" />
            <h3 className="font-display font-bold text-base text-[#071942]">
              {t('Miamala ya Secret PIN Kwenye Seva (Owner Oversight)', 'Server Secret PIN Transfers')} ({otcTransfers.length})
            </h3>
          </div>
        </div>
        {otcTransfers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-slate-500">
            {t(
              'Hakuna muamala wa Secret PIN uliotolewa bado. Mpe wakala float kisha ajaribu kutoa & kulipa Secret PIN kupitia Mlango wa Wakala.',
              'No Secret PIN transfers issued yet. Top up an agent float and test issuing & redeeming via the Agent Portal.'
            )}
          </div>
        ) : (
          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {otcTransfers.map((tr) => (
              <div
                key={tr.id}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono font-extrabold text-[#071942]">{tr.refCode}</span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                        tr.status === 'PAID_OUT'
                          ? 'bg-emerald-100 text-emerald-800'
                          : tr.status === 'LOCKED'
                            ? 'bg-red-100 text-red-800'
                            : tr.status === 'CANCELLED'
                              ? 'bg-slate-200 text-slate-700'
                              : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {tr.status}
                    </span>
                    {tr.isTrial && (
                      <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 text-[9px] font-bold uppercase">
                        TRIAL
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-700">
                    <strong>{tr.senderAgentCode}</strong> →{' '}
                    <strong>{tr.receivingAgentCode || t('Inasubiri wakala', 'Awaiting agent')}</strong> ·{' '}
                    {tr.receiverName} ({formatTzs(tr.amountTzs)} + ada {formatTzs(tr.feeTzs)})
                  </div>
                  <div className="text-[10px] text-slate-500">
                    ID: {tr.receiverIdNumber || '-'} · PIN attempts: {tr.pinAttempts}/3 · HQ: +{formatTzs(tr.hqFeeTzs)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {tr.status === 'LOCKED' && (
                    <button
                      type="button"
                      disabled={otcBusyId === tr.id}
                      onClick={() => void handleOtcAction(tr.id, 'unlock')}
                      className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Unlock className="w-3 h-3" />
                      <span>{t('Fungua', 'Unlock')}</span>
                    </button>
                  )}
                  {(tr.status === 'PENDING' || tr.status === 'LOCKED') && (
                    <button
                      type="button"
                      disabled={otcBusyId === tr.id}
                      onClick={() => void handleOtcAction(tr.id, 'cancel')}
                      className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Undo2 className="w-3 h-3" />
                      <span>{t('Ghairi & Rejesha', 'Cancel & Refund')}</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {zoomedAgentImage && (
        <div
          className="fixed inset-0 z-[70] bg-slate-950/80 flex items-center justify-center p-4"
          onClick={() => setZoomedAgentImage(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 max-w-xl w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-[#071942] text-white flex items-center justify-between gap-2">
              <span className="font-semibold text-xs truncate">{zoomedAgentImage.title}</span>
              <button
                type="button"
                onClick={() => setZoomedAgentImage(null)}
                className="p-1 rounded hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 bg-slate-50 flex items-center justify-center max-h-[75vh] overflow-auto">
              <img
                src={zoomedAgentImage.url}
                alt={zoomedAgentImage.title}
                className="max-w-full max-h-[65vh] rounded-xl object-contain border border-slate-200"
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
