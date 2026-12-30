import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Laptop,
  Plus,
  Printer,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { useLanguage } from '../i18n.tsx';
import { formatDateTime } from '../utils/formatters.ts';

interface AuthorizedBranchOption {
  id: string;
  name: string;
  groupLabel?: string;
}

interface BranchAuthorizedDevice {
  deviceToken: string;
  branchId: string;
  branchName: string;
  deviceName: string;
  deviceType: string;
  isApproved: boolean;
  lastActiveAt: string;
  createdAt: string;
}

interface AuthorizedBranchDevicesPanelProps {
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
  branches: AuthorizedBranchOption[];
}

const DEVICE_TYPE_LABELS: Record<string, { sw: string; en: string }> = {
  PC: { sw: 'Kompyuta (PC)', en: 'Desktop / PC' },
  POS: { sw: 'Mashine ya POS', en: 'POS Terminal' },
  PHONE_MACRODROID: { sw: 'Simu ya SMS (MacroDroid)', en: 'MacroDroid SMS Phone' },
  PHONE_STAFF: { sw: 'Simu ya Mfanyakazi', en: 'Staff Phone' },
  PRINTER: { sw: 'Printer / Scanner', en: 'Printer / Scanner' },
  OTHER: { sw: 'Kifaa Kingine', en: 'Other Device' },
};

export const AuthorizedBranchDevicesPanel: React.FC<AuthorizedBranchDevicesPanelProps> = ({
  authFetch,
  branches,
}) => {
  const { t } = useLanguage();
  const [devices, setDevices] = useState<BranchAuthorizedDevice[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [branchFilter, setBranchFilter] = useState('ALL');
  const [showAdd, setShowAdd] = useState(false);
  const [confirmDeleteToken, setConfirmDeleteToken] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [newBranchId, setNewBranchId] = useState(branches[0]?.id || 'MAIN');
  const [newDeviceName, setNewDeviceName] = useState('');
  const [newDeviceType, setNewDeviceType] = useState('PC');

  useEffect(() => {
    if (branches.length > 0 && !branches.some((b) => b.id === newBranchId)) {
      setNewBranchId(branches[0].id);
    }
  }, [branches, newBranchId]);

  const loadDevices = useCallback(async () => {
    try {
      setLoading(true);
      const res = await authFetch(
        `/api/owner/avalon-pay/authorized-devices?branchId=${encodeURIComponent(branchFilter)}`
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok && Array.isArray(data.devices)) {
        setDevices(data.devices);
      }
    } catch {
      setNotice({
        type: 'err',
        text: t('Imeshindikana kupakia vifaa vilivyoidhinishwa.', 'Failed to load authorized devices.'),
      });
    } finally {
      setLoading(false);
    }
  }, [authFetch, branchFilter, t]);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  const handleAddDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDeviceName.trim() || saving) return;
    setSaving(true);
    setNotice(null);
    const chosen = branches.find((b) => b.id === newBranchId);
    try {
      const res = await authFetch('/api/owner/avalon-pay/authorized-devices', {
        method: 'POST',
        body: JSON.stringify({
          branchId: chosen?.id || newBranchId || 'MAIN',
          branchName: chosen?.name || 'Duka Kuu',
          deviceName: newDeviceName.trim(),
          deviceType: newDeviceType,
          isApproved: true,
          filterBranchId: branchFilter,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        setDevices(Array.isArray(data.devices) ? data.devices : []);
        setNewDeviceName('');
        setShowAdd(false);
        setNotice({
          type: 'ok',
          text: t(
            'Kifaa kimeidhinishwa na kupewa token yake rasmi.',
            'Device authorized and issued a token.'
          ),
        });
      } else {
        setNotice({
          type: 'err',
          text: data.error || t('Imeshindikana kuongeza kifaa.', 'Could not add device.'),
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToggleApprove = async (dev: BranchAuthorizedDevice) => {
    setSaving(true);
    setNotice(null);
    try {
      const res = await authFetch(
        `/api/owner/avalon-pay/authorized-devices/${encodeURIComponent(dev.deviceToken)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            isApproved: !dev.isApproved,
            filterBranchId: branchFilter,
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        setDevices(Array.isArray(data.devices) ? data.devices : []);
        setNotice({
          type: 'ok',
          text: !dev.isApproved
            ? t(`${dev.deviceName} kimeruhusiwa tena.`, `${dev.deviceName} approved.`)
            : t(`${dev.deviceName} kimesitishwa.`, `${dev.deviceName} suspended.`),
        });
      } else {
        setNotice({
          type: 'err',
          text: data.error || t('Imeshindikana kubadili hali ya kifaa.', 'Update failed.'),
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (token: string) => {
    setSaving(true);
    setNotice(null);
    try {
      const res = await authFetch(
        `/api/owner/avalon-pay/authorized-devices/${encodeURIComponent(token)}?branchId=${encodeURIComponent(branchFilter)}`,
        { method: 'DELETE' }
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        setDevices(Array.isArray(data.devices) ? data.devices : []);
        setConfirmDeleteToken(null);
        setNotice({
          type: 'ok',
          text: t('Kifaa kimeondolewa kwenye orodha.', 'Device removed from allowlist.'),
        });
      } else {
        setNotice({
          type: 'err',
          text: data.error || t('Imeshindikana kufuta kifaa.', 'Delete failed.'),
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCopyToken = (token: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(token).then(() => {
        setCopiedToken(token);
        window.setTimeout(() => setCopiedToken(null), 1800);
      });
    }
  };

  const renderIcon = (deviceType: string) => {
    if (deviceType.startsWith('PHONE')) return <Smartphone className="w-4 h-4 text-indigo-600" />;
    if (deviceType === 'PRINTER') return <Printer className="w-4 h-4 text-slate-600" />;
    return <Laptop className="w-4 h-4 text-royal-800" />;
  };

  return (
    <div className="pt-4 mt-4 border-t border-slate-200 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-display font-bold text-sm text-royal-950 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span>
              {t(
                'Vifaa Vilivyoidhinishwa kwa Kila Duka (PC & Simu za MacroDroid)',
                'Authorized Branch Devices (PCs & MacroDroid Phones)'
              )}{' '}
              ({devices.length})
            </span>
          </h3>
          <p className="text-xs text-slate-500">
            {t(
              'Orodha rasmi ya vifaa unavyovitambua kwa kila tawi. Unaweza kuruhusu, kusitisha au kufuta kifaa muda wowote.',
              'Approved per-branch devices allowlist. Approve, suspend, or remove any device anytime.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700"
          >
            <option value="ALL">{t('Maduka Yote', 'All Branches')}</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
                {b.groupLabel ? ` · ${b.groupLabel}` : ''}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              setNotice(null);
              setShowAdd((v) => !v);
            }}
            className="h-9 px-3 rounded-lg bg-royal-900 hover:bg-royal-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t('Idhinisha Kifaa', 'Authorize Device')}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`p-2.5 rounded-xl border font-medium flex items-center justify-between gap-2 ${
            notice.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[11px] font-bold underline cursor-pointer"
          >
            {t('Funga', 'Dismiss')}
          </button>
        </div>
      )}

      {showAdd && (
        <form
          onSubmit={handleAddDevice}
          className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end"
        >
          <div className="sm:col-span-1">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {t('Duka / Kituo', 'Branch / Store')}
            </label>
            <select
              value={newBranchId}
              onChange={(e) => setNewBranchId(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
            >
              {branches.length === 0 ? (
                <option value="MAIN">{t('Duka Kuu', 'Main Branch')}</option>
              ) : (
                branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                    {b.groupLabel ? ` · ${b.groupLabel}` : ''}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="sm:col-span-1">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {t('Aina ya Kifaa', 'Device Type')}
            </label>
            <select
              value={newDeviceType}
              onChange={(e) => setNewDeviceType(e.target.value)}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
            >
              <option value="PC">{t('Kompyuta (PC)', 'Desktop / PC')}</option>
              <option value="POS">{t('Mashine ya POS', 'POS Terminal')}</option>
              <option value="PHONE_MACRODROID">
                {t('Simu ya SMS (MacroDroid)', 'MacroDroid SMS Phone')}
              </option>
              <option value="PHONE_STAFF">{t('Simu ya Mfanyakazi', 'Staff Phone')}</option>
              <option value="PRINTER">{t('Printer / Scanner', 'Printer / Scanner')}</option>
              <option value="OTHER">{t('Kifaa Kingine', 'Other')}</option>
            </select>
          </div>

          <div className="sm:col-span-1">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {t('Jina la Kifaa', 'Device Label')}
            </label>
            <input
              type="text"
              required
              maxLength={120}
              value={newDeviceName}
              onChange={(e) => setNewDeviceName(e.target.value)}
              placeholder={t('Mf. PC Kaunta 1 / Simu M-Pesa', 'e.g. Counter PC 1')}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
            />
          </div>

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold cursor-pointer"
            >
              {t('Hifadhi', 'Save')}
            </button>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="h-9 px-3 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold cursor-pointer"
            >
              {t('Ghairi', 'Cancel')}
            </button>
          </div>
        </form>
      )}

      <div className="border border-slate-200 rounded-2xl divide-y divide-slate-100">
        {loading && devices.length === 0 ? (
          <div className="p-4 text-slate-500">
            {t('Inapakia orodha ya vifaa...', 'Loading authorized devices...')}
          </div>
        ) : devices.length === 0 ? (
          <div className="p-4 text-slate-500">
            {t(
              'Bado hakuna vifaa vilivyoidhinishwa kwa tawi hili. Bofya "Idhinisha Kifaa" kusajili PC au simu ya MacroDroid.',
              'No authorized devices registered for this branch yet.'
            )}
          </div>
        ) : (
          devices.map((dev) => {
            const typeLabel = DEVICE_TYPE_LABELS[dev.deviceType] || DEVICE_TYPE_LABELS.OTHER;
            return (
              <div
                key={dev.deviceToken}
                className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                    {renderIcon(dev.deviceType)}
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-bold text-royal-950 flex flex-wrap items-center gap-1.5">
                      <span>{dev.deviceName}</span>
                      <span className="font-normal text-slate-500">· {t(typeLabel.sw, typeLabel.en)}</span>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                          dev.isApproved ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {dev.isApproved ? (
                          <>
                            <CheckCircle2 className="w-3 h-3" />
                            <span>{t('IMERUHUSIWA', 'APPROVED')}</span>
                          </>
                        ) : (
                          <>
                            <ShieldAlert className="w-3 h-3" />
                            <span>{t('IMESITISHWA', 'SUSPENDED')}</span>
                          </>
                        )}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-700">{dev.branchName}</span>
                      <span className="font-mono">{dev.deviceToken}</span>
                      <button
                        type="button"
                        onClick={() => handleCopyToken(dev.deviceToken)}
                        className="inline-flex items-center gap-1 text-blue-600 hover:underline font-semibold cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        <span>
                          {copiedToken === dev.deviceToken
                            ? t('Imenakiliwa', 'Copied')
                            : t('Nakili', 'Copy')}
                        </span>
                      </button>
                      <span className="tabular-nums text-slate-400">
                        {formatDateTime(dev.lastActiveAt)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 self-start sm:self-auto shrink-0">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleToggleApprove(dev)}
                    className={`h-8 px-2.5 rounded-lg border font-semibold cursor-pointer disabled:opacity-60 ${
                      dev.isApproved
                        ? 'border-amber-200 text-amber-800 hover:bg-amber-50'
                        : 'border-emerald-200 text-emerald-800 hover:bg-emerald-50'
                    }`}
                  >
                    {dev.isApproved ? t('Sitisha', 'Suspend') : t('Ruhusu', 'Approve')}
                  </button>

                  {confirmDeleteToken === dev.deviceToken ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleDelete(dev.deviceToken)}
                        className="h-8 px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer"
                      >
                        {t('Thibitisha', 'Confirm')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteToken(null)}
                        className="h-8 px-2 rounded-lg bg-slate-200 text-slate-700 font-semibold cursor-pointer"
                      >
                        {t('Hapana', 'No')}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteToken(dev.deviceToken)}
                      className="h-8 px-2.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t('Futa', 'Delete')}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
