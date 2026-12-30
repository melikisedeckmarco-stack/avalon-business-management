import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Package,
  Plus,
  Printer,
  Search,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import type { UserAccount } from '../../types';
import { formatDateTime } from '../../utils/formatters';
import { useLanguage } from '../../i18n';

interface BranchItem {
  id: string;
  name: string;
  code?: string;
  region?: string;
  groupLabel?: string;
}

interface StaffItem {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  role?: string;
  branchId?: string | null;
}

interface BranchAssetRecord {
  id: string;
  branchId: string;
  branchName: string;
  itemName: string;
  category: string;
  barcode: string;
  serialNumber: string;
  qty: number;
  condition: string;
  assignedStaffName: string;
  assignedStaffPhone: string;
  ownerSignature: string;
  staffSignature: string;
  notes: string;
  createdAt: string;
}

interface BranchAssetsModalProps {
  user: UserAccount;
  isOpen: boolean;
  onClose: () => void;
  branches: BranchItem[];
  staffList: StaffItem[];
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
}

// Standard Code 39 encoding table (bars and spaces alternating: 'w'=wide, 'n'=narrow)
const CODE39_PATTERNS: Record<string, string> = {
  '0': 'nnnwwnwnn',
  '1': 'wnnwnnnnw',
  '2': 'nnwwnnnnw',
  '3': 'wnwwnnnnn',
  '4': 'nnnwwnnnw',
  '5': 'wnnwwnnnn',
  '6': 'nnwwwnnnn',
  '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn',
  '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw',
  B: 'nnwnnwnnw',
  C: 'wnwnnwnnn',
  D: 'nnnnwwnnw',
  E: 'wnnnwwnnn',
  F: 'nnwnwwnnn',
  G: 'nnnnnwwnw',
  H: 'wnnnnwwnn',
  I: 'nnwnnwwnn',
  J: 'nnnnwwwnn',
  K: 'wnnnnnnww',
  L: 'nnwnnnnww',
  M: 'wnwnnnnwn',
  N: 'nnnnwnnww',
  O: 'wnnnwnnwn',
  P: 'nnwnwnnwn',
  Q: 'nnnnnnwww',
  R: 'wnnnnnwwn',
  S: 'nnwnnnwwn',
  T: 'nnnnwnwwn',
  U: 'wwnnnnnnw',
  V: 'nwwnnnnnw',
  W: 'wwwnnnnnn',
  X: 'nwnnwnnnw',
  Y: 'wwnnwnnnn',
  Z: 'nwwnwnnnn',
  '-': 'nwnnnnwnw',
  '.': 'wwnnnnwnn',
  ' ': 'nwwnnnwnn',
  '*': 'nwnnwnwnn',
};

const Code39Barcode: React.FC<{ value: string; height?: number; showText?: boolean }> = ({
  value,
  height = 46,
  showText = true,
}) => {
  const { bars, totalWidth } = useMemo(() => {
    const clean = `*${value.toUpperCase().replace(/[^0-9A-Z\- .]/g, '')}*`;
    const narrow = 1.6;
    const wide = 4;
    const gap = 1.6;
    let x = 8;
    const rects: Array<{ x: number; w: number }> = [];

    for (let c = 0; c < clean.length; c++) {
      const pattern = CODE39_PATTERNS[clean[c]] || CODE39_PATTERNS['-'];
      for (let i = 0; i < pattern.length; i++) {
        const w = pattern[i] === 'w' ? wide : narrow;
        if (i % 2 === 0) {
          rects.push({ x, w });
        }
        x += w;
      }
      x += gap;
    }
    return { bars: rects, totalWidth: Math.max(120, x + 6) };
  }, [value]);

  return (
    <div className="inline-flex flex-col items-center max-w-full">
      <svg
        viewBox={`0 0 ${totalWidth} ${height}`}
        className="w-full max-w-[300px] h-auto"
        role="img"
        aria-label={`Barcode ${value}`}
      >
        <rect x="0" y="0" width={totalWidth} height={height} fill="#ffffff" />
        {bars.map((b, idx) => (
          <rect key={idx} x={b.x} y={2} width={b.w} height={height - 4} fill="#0f172a" />
        ))}
      </svg>
      {showText && (
        <div className="font-mono text-xs font-bold tracking-[0.14em] text-slate-900 mt-1">
          {value}
        </div>
      )}
    </div>
  );
};

export const BranchAssetsModal: React.FC<BranchAssetsModalProps> = ({
  user,
  isOpen,
  onClose,
  branches,
  staffList,
  authFetch,
}) => {
  const { t } = useLanguage();
  const [assets, setAssets] = useState<BranchAssetRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedBranchFilter, setSelectedBranchFilter] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [selectedAssetForPrint, setSelectedAssetForPrint] = useState<BranchAssetRecord | null>(null);

  // New Asset Form state
  const [branchId, setBranchId] = useState(branches[0]?.id || 'MAIN');
  const [itemName, setItemName] = useState('');
  const [category, setCategory] = useState('VITENDEA KAZI (POS/PC/SIM)');
  const [serialNumber, setSerialNumber] = useState('');
  const [qty, setQty] = useState('1');
  const [condition, setCondition] = useState('MPYA / BRAND NEW');
  const [assignedStaffId, setAssignedStaffId] = useState(staffList[0]?.id || '');
  const [notes, setNotes] = useState('');
  const [staffSignature, setStaffSignature] = useState('');
  const [ownerSignature, setOwnerSignature] = useState(user.name || user.username || 'Owner');

  // Canvas refs for signatures
  const ownerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const staffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingSideRef = useRef<'owner' | 'staff' | null>(null);

  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Keep selected branch/staff in sync when modal opens or lists load
  useEffect(() => {
    if (!isOpen) return;
    if (branches.length > 0 && !branches.some((b) => b.id === branchId)) {
      setBranchId(branches[0].id);
    }
    if (staffList.length > 0 && !staffList.some((s) => s.id === assignedStaffId)) {
      setAssignedStaffId(staffList[0].id);
    }
  }, [isOpen, branches, staffList, branchId, assignedStaffId]);

  const fetchAssets = useCallback(async () => {
    try {
      setLoading(true);
      const res = await authFetch(
        `/api/owner/avalon-pay/branch-assets?branchId=${encodeURIComponent(selectedBranchFilter)}`
      );
      const data = await res.json();
      if (res.ok && data.ok && Array.isArray(data.assets)) {
        setAssets(data.assets);
      } else if (!res.ok) {
        setMsg({
          type: 'err',
          text:
            data?.error ||
            t('Imeshindikana kupakia orodha ya vifaa.', 'Failed to load branch assets.'),
        });
      }
    } catch {
      setMsg({
        type: 'err',
        text: t('Hitilafu ya mtandao wakati wa kupakia vifaa.', 'Network error while loading assets.'),
      });
    } finally {
      setLoading(false);
    }
  }, [authFetch, selectedBranchFilter, t]);

  useEffect(() => {
    if (isOpen) {
      fetchAssets();
    }
  }, [isOpen, fetchAssets]);

  // Configure signature canvas stroke style
  useEffect(() => {
    if (!showAddForm) return;
    const initCanvas = (canvas: HTMLCanvasElement | null) => {
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.strokeStyle = '#1e3a8a';
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
    };
    initCanvas(ownerCanvasRef.current);
    initCanvas(staffCanvasRef.current);
  }, [showAddForm]);

  const getCanvasPoint = (
    e: React.PointerEvent<HTMLCanvasElement>,
    canvas: HTMLCanvasElement
  ) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (
    e: React.PointerEvent<HTMLCanvasElement>,
    isOwner: boolean
  ) => {
    e.preventDefault();
    const canvas = isOwner ? ownerCanvasRef.current : staffCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    canvas.setPointerCapture(e.pointerId);
    drawingSideRef.current = isOwner ? 'owner' : 'staff';
    const { x, y } = getCanvasPoint(e, canvas);
    ctx.strokeStyle = '#1e3a8a';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 0.1, y + 0.1);
    ctx.stroke();
    if (isOwner) {
      setOwnerSignature(canvas.toDataURL('image/png'));
    } else {
      setStaffSignature(canvas.toDataURL('image/png'));
    }
  };

  const handlePointerMove = (
    e: React.PointerEvent<HTMLCanvasElement>,
    isOwner: boolean
  ) => {
    if (drawingSideRef.current !== (isOwner ? 'owner' : 'staff')) return;
    e.preventDefault();
    const canvas = isOwner ? ownerCanvasRef.current : staffCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { x, y } = getCanvasPoint(e, canvas);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const handlePointerUp = (
    e: React.PointerEvent<HTMLCanvasElement>,
    isOwner: boolean
  ) => {
    if (drawingSideRef.current !== (isOwner ? 'owner' : 'staff')) return;
    const canvas = isOwner ? ownerCanvasRef.current : staffCanvasRef.current;
    drawingSideRef.current = null;
    if (!canvas) return;
    if (canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    if (isOwner) {
      setOwnerSignature(canvas.toDataURL('image/png'));
    } else {
      setStaffSignature(canvas.toDataURL('image/png'));
    }
  };

  const clearCanvas = (isOwner: boolean) => {
    const canvas = isOwner ? ownerCanvasRef.current : staffCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (isOwner) setOwnerSignature(user.name || user.username || 'Owner');
    else setStaffSignature('');
  };

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);

    const chosenBranch = branches.find((b) => b.id === branchId);
    const chosenStaff = staffList.find((s) => s.id === assignedStaffId);

    if (!itemName.trim()) {
      setMsg({
        type: 'err',
        text: t(
          'Tafadhali jaza jina la mali au kifaa (mf. POS Machine, PC ya Stationery, Simu ya Miamala).',
          'Please enter the item or device name.'
        ),
      });
      return;
    }
    if (!chosenStaff) {
      setMsg({
        type: 'err',
        text: t(
          'Tafadhali chagua mfanyakazi wa kumkabidhi mali hii.',
          'Please select the staff member receiving this asset.'
        ),
      });
      return;
    }
    if (!staffSignature) {
      setMsg({
        type: 'err',
        text: t(
          'Tafadhali weka sahihi ya mfanyakazi kukiri kupokea mali.',
          'Please add the staff handover signature to confirm receipt.'
        ),
      });
      return;
    }

    try {
      setLoading(true);
      const res = await authFetch('/api/owner/avalon-pay/branch-assets', {
        method: 'POST',
        body: JSON.stringify({
          branchId: chosenBranch?.id || branchId || 'MAIN',
          branchName: chosenBranch?.name || 'Duka Kuu',
          itemName: itemName.trim(),
          category,
          serialNumber: serialNumber.trim() || 'S/N-N/A',
          qty: Number(qty) || 1,
          condition,
          assignedStaffName: chosenStaff.name,
          assignedStaffPhone: chosenStaff.phone || chosenStaff.email || '—',
          ownerSignature: ownerSignature || user.name || 'Owner',
          staffSignature,
          notes:
            notes.trim() ||
            'Imekabidhiwa rasmi kwa ajili ya kazi za duka/kituo.',
          filterBranchId: selectedBranchFilter,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setMsg({
          type: 'ok',
          text: t(
            `Mali imesajiliwa na kukabidhiwa rasmi kwa ${chosenStaff.name}!`,
            `Asset registered and officially handed over to ${chosenStaff.name}!`
          ),
        });
        setAssets(Array.isArray(data.assets) ? data.assets : []);
        setShowAddForm(false);
        setItemName('');
        setSerialNumber('');
        setNotes('');
        setQty('1');
        setStaffSignature('');
        setOwnerSignature(user.name || user.username || 'Owner');
        clearCanvas(true);
        clearCanvas(false);
        if (data.asset) {
          setSelectedAssetForPrint(data.asset);
        }
      } else {
        setMsg({
          type: 'err',
          text: data.error || t('Imeshindikana kusajili mali.', 'Failed to register asset.'),
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Hitilafu ya mtandao.';
      setMsg({ type: 'err', text: message });
    } finally {
      setLoading(false);
    }
  };

  const handlePrintCertificate = () => {
    document.body.classList.add('printing-branch-asset');
    const cleanup = () => {
      document.body.classList.remove('printing-branch-asset');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.setTimeout(() => {
      window.print();
      window.setTimeout(cleanup, 1200);
    }, 60);
  };

  const filteredAssets = assets.filter((a) => {
    if (selectedBranchFilter !== 'ALL' && a.branchId !== selectedBranchFilter) return false;
    if (!searchTerm.trim()) return true;
    const q = searchTerm.toLowerCase();
    return (
      a.itemName.toLowerCase().includes(q) ||
      a.barcode.toLowerCase().includes(q) ||
      a.serialNumber.toLowerCase().includes(q) ||
      a.assignedStaffName.toLowerCase().includes(q) ||
      a.branchName.toLowerCase().includes(q)
    );
  });

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-3 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden border border-slate-200">
        {/* Header */}
        <div className="bg-gradient-to-r from-blue-900 via-indigo-900 to-slate-900 text-white p-5 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center font-bold text-lg shadow-lg shrink-0">
              <Package className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-bold">
                {t('Vifaa, Vitendea Kazi & Barcode za Maduka', 'Branch Assets, Equipment & Barcodes')}
              </h2>
              <p className="text-xs text-blue-200">
                {t(
                  'Usimamizi wa mali za matawi, ukabidhiwaji (Handover Signatures), na usalama wa vifaa vya kazi',
                  'Track branch equipment, printable barcodes, and signed handover certificates'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Funga', 'Close')}
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={t('Tafuta kifaa, barcode, mfanyakazi...', 'Search device, barcode, staff...')}
                className="pl-9 pr-4 py-2 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 w-64"
              />
            </div>

            <select
              value={selectedBranchFilter}
              onChange={(e) => setSelectedBranchFilter(e.target.value)}
              className="py-2 px-3 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 font-medium text-slate-700"
            >
              <option value="ALL">
                {t('Maduka & Vituo Vyote', 'All Stores & Branches')} ({branches.length})
              </option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                  {b.groupLabel ? ` · ${b.groupLabel}` : ''}
                  {b.region ? ` (${b.region})` : ''}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => {
              setMsg(null);
              setShowAddForm(true);
            }}
            className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm rounded-xl shadow-md flex items-center gap-2 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{t('Kabidhi Kifaa / Mali Mpya', 'Assign New Asset')}</span>
          </button>
        </div>

        {/* Notification banner */}
        {msg && (
          <div
            className={`mx-5 mt-4 p-3 rounded-xl text-sm font-medium flex items-center justify-between gap-2 ${
              msg.type === 'ok'
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}
          >
            <span>{msg.text}</span>
            <button
              type="button"
              onClick={() => setMsg(null)}
              className="text-xs font-bold underline cursor-pointer shrink-0"
            >
              {t('Funga', 'Dismiss')}
            </button>
          </div>
        )}

        {/* Content Body */}
        <div className="p-5 overflow-y-auto flex-1 bg-slate-100/60">
          {showAddForm && (
            <div className="bg-white rounded-2xl p-6 shadow-lg border border-slate-200 max-w-3xl mx-auto mb-6">
              <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-200">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-blue-600" />
                  <h3 className="font-bold text-slate-800 text-lg">
                    {t('Fomu ya Usajili na Ukabidhiwaji wa Kifaa/Mali', 'Register & Hand Over Branch Asset')}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="text-slate-500 hover:text-slate-700 text-sm font-semibold cursor-pointer"
                >
                  {t('Ghairi', 'Cancel')}
                </button>
              </div>

              <form onSubmit={handleCreateAsset} className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1">
                      {t('Chagua Duka / Store / Kituo *', 'Select Store / Branch *')}
                    </label>
                    <select
                      value={branchId}
                      onChange={(e) => setBranchId(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-600"
                    >
                      {branches.length === 0 ? (
                        <option value="MAIN">{t('Duka Kuu', 'Main Branch')}</option>
                      ) : (
                        branches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                            {b.groupLabel ? ` · ${b.groupLabel}` : ''}
                            {b.region ? ` - ${b.region}` : ''}
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1">
                      {t('Kundi la Kifaa / Aina *', 'Asset Category *')}
                    </label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-600"
                    >
                      <option value="VITENDEA KAZI (POS/PC/SIM)">
                        VITENDEA KAZI (POS / PC / SIM / Router)
                      </option>
                      <option value="VIFAA VYA STATIONERY">
                        VIFAA VYA STATIONERY (Printer, Laminator, Copier)
                      </option>
                      <option value="SIMU YA MIAMALA (MACRODROID SMS)">
                        SIMU YA MIAMALA (MacroDroid SMS Forwarding Phone)
                      </option>
                      <option value="MALI YA KAMPUNI">
                        MALI YA KAMPUNI (Cash Drawer, Safe, Furniture)
                      </option>
                    </select>
                  </div>

                  <div className="md:col-span-2">
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1">
                      {t(
                        'Jina la Kifaa / Mali (mf. PC ya Stationery, Simu ya Miamala, Printer) *',
                        'Asset / Device Name *'
                      )}
                    </label>
                    <input
                      type="text"
                      value={itemName}
                      onChange={(e) => setItemName(e.target.value)}
                      placeholder={t(
                        'Mfano: Simu ya Samsung Galaxy A14 (Tigo/M-Pesa Line)',
                        'e.g. Samsung Galaxy A14 (M-Pesa/Yas Line)'
                      )}
                      required
                      className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1">
                      {t('Namba ya Serial (Serial Number / IMEI)', 'Serial Number / IMEI')}
                    </label>
                    <input
                      type="text"
                      value={serialNumber}
                      onChange={(e) => setSerialNumber(e.target.value)}
                      placeholder="Mfano: SN-883920192 au IMEI 356..."
                      className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1">
                      {t('Hali ya Kifaa (Condition)', 'Condition')}
                    </label>
                    <select
                      value={condition}
                      onChange={(e) => setCondition(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-600"
                    >
                      <option value="MPYA / BRAND NEW">MPYA / BRAND NEW</option>
                      <option value="NZURI SANA / EXCELLENT">NZURI SANA / EXCELLENT</option>
                      <option value="INATUMIKA / GOOD WORKING">INATUMIKA / GOOD WORKING</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1">
                      {t('Mfanyakazi wa Kumkabidhi (Assigned To) *', 'Assigned Staff *')}
                    </label>
                    <select
                      value={assignedStaffId}
                      onChange={(e) => setAssignedStaffId(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-600"
                    >
                      {staffList.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.role || 'Staff'}) {s.phone ? `· ${s.phone}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1">
                      {t('Idadi (Quantity)', 'Quantity')}
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={qty}
                      onChange={(e) => setQty(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div className="md:col-span-2">
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1">
                      {t('Maelezo / Masharti ya Matumizi (Notes)', 'Notes / Terms of Use')}
                    </label>
                    <textarea
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder={t(
                        'Mfano: Kifaa hiki kitatumiwa na muhudumu kwa kupokea SMS za miamala na kutuma server...',
                        'e.g. Dedicated phone for MacroDroid SMS forwarding at this branch...'
                      )}
                      rows={2}
                      className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>

                {/* Digital Signature Pads */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-200">
                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
                    <div className="flex items-center justify-between mb-2">
                      <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        {t('Sahihi ya Mmiliki (Owner Signature)', 'Owner Signature')}
                      </label>
                      <button
                        type="button"
                        onClick={() => clearCanvas(true)}
                        className="text-xs text-rose-600 font-semibold underline cursor-pointer"
                      >
                        {t('Futa', 'Clear')}
                      </button>
                    </div>
                    <div className="bg-white border-2 border-dashed border-slate-300 rounded-lg overflow-hidden">
                      <canvas
                        ref={ownerCanvasRef}
                        width={420}
                        height={130}
                        onPointerDown={(e) => handlePointerDown(e, true)}
                        onPointerMove={(e) => handlePointerMove(e, true)}
                        onPointerUp={(e) => handlePointerUp(e, true)}
                        onPointerCancel={(e) => handlePointerUp(e, true)}
                        className="w-full h-[120px] cursor-crosshair bg-white touch-none block"
                      />
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">
                      {t('Chora sahihi yako hapo juu (au jina lako litatumika kama hujachora).', 'Draw your signature above.')}
                    </p>
                  </div>

                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
                    <div className="flex items-center justify-between mb-2">
                      <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                        {t('Sahihi ya Mfanyakazi (Staff Signature) *', 'Staff Handover Signature *')}
                      </label>
                      <button
                        type="button"
                        onClick={() => clearCanvas(false)}
                        className="text-xs text-rose-600 font-semibold underline cursor-pointer"
                      >
                        {t('Futa', 'Clear')}
                      </button>
                    </div>
                    <div className="bg-white border-2 border-dashed border-slate-300 rounded-lg overflow-hidden">
                      <canvas
                        ref={staffCanvasRef}
                        width={420}
                        height={130}
                        onPointerDown={(e) => handlePointerDown(e, false)}
                        onPointerMove={(e) => handlePointerMove(e, false)}
                        onPointerUp={(e) => handlePointerUp(e, false)}
                        onPointerCancel={(e) => handlePointerUp(e, false)}
                        className="w-full h-[120px] cursor-crosshair bg-white touch-none block"
                      />
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">
                      {t('Muhudumu lazima asaini hapa kukiri kupokea mali.', 'Staff must sign here to confirm receipt.')}
                    </p>
                  </div>
                </div>

                <div className="flex justify-end gap-3 pt-3">
                  <button
                    type="button"
                    onClick={() => setShowAddForm(false)}
                    className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold text-sm rounded-xl cursor-pointer"
                  >
                    {t('Ghairi', 'Cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-bold text-sm rounded-xl shadow-lg flex items-center gap-2 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{t('Hifadhi & Tengeneza Barcode', 'Save & Generate Barcode')}</span>
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Asset List Grid */}
          {loading && assets.length === 0 ? (
            <div className="text-center py-16 text-slate-500">
              {t('Inapakia vitendea kazi na mali za matawi...', 'Loading branch assets...')}
            </div>
          ) : filteredAssets.length === 0 ? (
            <div className="bg-white rounded-2xl p-12 text-center border border-slate-200 shadow-sm max-w-md mx-auto">
              <div className="w-16 h-16 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center mx-auto mb-4">
                <Package className="w-8 h-8" />
              </div>
              <h3 className="font-bold text-slate-800 text-lg mb-1">
                {t('Hakuna Vifaa Vilivyosajiliwa', 'No Assets Registered Yet')}
              </h3>
              <p className="text-xs text-slate-500 mb-6">
                {t(
                  'Bado hakuna vitendea kazi au mali zilizowekwa kwa tawi hili. Bofya kitufe hapo juu kuongeza kifaa na kukabidhi.',
                  'No equipment or assets recorded for this branch yet. Click below to register and hand over your first item.'
                )}
              </p>
              <button
                type="button"
                onClick={() => setShowAddForm(true)}
                className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-sm font-semibold shadow cursor-pointer"
              >
                + {t('Weka Kifaa cha Kwanza', 'Add First Asset')}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredAssets.map((asset) => (
                <div
                  key={asset.id}
                  className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm hover:shadow-md transition-all flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <span className="px-2.5 py-1 bg-blue-50 text-blue-800 rounded-lg text-[11px] font-bold">
                        {asset.category}
                      </span>
                      <span className="text-xs font-bold text-slate-600 text-right">
                        {asset.branchName}
                      </span>
                    </div>

                    <h4 className="font-bold text-slate-900 text-base mb-1">{asset.itemName}</h4>
                    <p className="text-xs text-slate-500 mb-3">
                      S/N: <span className="font-mono text-slate-700">{asset.serialNumber || 'N/A'}</span> · Qty: <strong>{asset.qty}</strong>
                    </p>

                    {/* Barcode badge */}
                    <div className="bg-white p-2.5 rounded-xl border border-slate-200 mb-3 flex flex-col items-center gap-2">
                      <Code39Barcode value={asset.barcode} height={36} />
                      <button
                        type="button"
                        onClick={() => setSelectedAssetForPrint(asset)}
                        className="w-full py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
                        title="Print Barcode & Handover Certificate"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>{t('Print Barcode & Hati', 'Print Barcode & Receipt')}</span>
                      </button>
                    </div>

                    <div className="space-y-1.5 text-xs text-slate-600 mb-4 bg-slate-50 p-3 rounded-xl border border-slate-200">
                      <div className="flex items-center gap-2">
                        <UserCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>
                          {t('Kukabidhiwa kwa:', 'Assigned to:')}{' '}
                          <strong className="text-slate-800">{asset.assignedStaffName}</strong>
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 pl-6">
                        {t('Simu:', 'Phone:')} {asset.assignedStaffPhone}
                      </div>
                      <div className="text-[11px] text-slate-500 pl-6">
                        {t('Tarehe:', 'Date:')} {formatDateTime(asset.createdAt)}
                      </div>
                      {asset.notes && (
                        <div className="text-[11px] text-slate-500 pl-6 italic">"{asset.notes}"</div>
                      )}
                    </div>
                  </div>

                  {/* Signatures status */}
                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-[11px]">
                    <span className="text-emerald-700 font-semibold flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{t('Imetiwa Sahihi', 'Handover Signed')}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedAssetForPrint(asset)}
                      className="text-blue-600 font-bold hover:underline cursor-pointer"
                    >
                      {t('Tazama Hati', 'View Certificate')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Barcode & Handover Certificate Print Preview Modal */}
        {selectedAssetForPrint && (
          <div className="fixed inset-0 z-[65] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 text-slate-800">
              <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-200">
                <div className="flex items-center gap-2">
                  <Award className="w-6 h-6 text-amber-500" />
                  <h3 className="font-bold text-lg">
                    {t('Hati ya Makabidhiano ya Kifaa / Mali', 'Asset Handover Certificate')}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedAssetForPrint(null)}
                  className="text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div
                id="handover-print-receipt"
                className="space-y-4 bg-slate-50 p-5 rounded-xl border border-slate-200"
              >
                <div className="text-center pb-3 border-b border-dashed border-slate-300">
                  <h4 className="font-extrabold text-base text-slate-900">
                    AVALON BUSINESS NETWORK
                  </h4>
                  <p className="text-xs text-slate-600">
                    {t(
                      'Hati Rasmi ya Kukabidhi Mali na Vitendea Kazi vya Tawi',
                      'Official Branch Equipment & Asset Handover Certificate'
                    )}
                  </p>
                  <p className="text-[11px] font-bold text-blue-700 mt-1">
                    {selectedAssetForPrint.branchName}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-slate-500">{t('Jina la Mali:', 'Item Name:')}</span>
                    <div className="font-bold text-slate-800">{selectedAssetForPrint.itemName}</div>
                  </div>
                  <div>
                    <span className="text-slate-500">{t('Kundi / Aina:', 'Category:')}</span>
                    <div className="font-bold text-slate-800">{selectedAssetForPrint.category}</div>
                  </div>
                  <div>
                    <span className="text-slate-500">Serial No / IMEI:</span>
                    <div className="font-mono font-bold text-slate-800">
                      {selectedAssetForPrint.serialNumber}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500">{t('Hali / Idadi:', 'Condition / Qty:')}</span>
                    <div className="font-bold text-emerald-700">
                      {selectedAssetForPrint.condition} · x{selectedAssetForPrint.qty}
                    </div>
                  </div>
                </div>

                {/* Printable Barcode Label Box */}
                <div className="bg-white p-4 rounded-xl border-2 border-slate-900 text-center space-y-1">
                  <Code39Barcode value={selectedAssetForPrint.barcode} height={54} />
                  <p className="text-[10px] text-slate-500">
                    {t(
                      'Kata na ubandike Barcode hii kwenye kifaa husika ofisini.',
                      'Cut and stick this barcode label onto the assigned device.'
                    )}
                  </p>
                </div>

                <div className="text-xs space-y-1">
                  <div>
                    <strong>{t('Mpokeaji (Staff):', 'Received by:')}</strong>{' '}
                    {selectedAssetForPrint.assignedStaffName} (
                    {selectedAssetForPrint.assignedStaffPhone})
                  </div>
                  <div>
                    <strong>{t('Tarehe ya Makabidhiano:', 'Handover Date:')}</strong>{' '}
                    {formatDateTime(selectedAssetForPrint.createdAt)}
                  </div>
                  {selectedAssetForPrint.notes && (
                    <div className="text-slate-600 italic">"{selectedAssetForPrint.notes}"</div>
                  )}
                </div>

                {/* Signatures Box */}
                <div className="grid grid-cols-2 gap-4 pt-3 border-t border-dashed border-slate-300">
                  <div>
                    <div className="text-[11px] font-bold text-slate-600 mb-1">
                      {t('Mmiliki / Mtoa Kifaa:', 'Owner / Issuer:')}
                    </div>
                    <div className="h-16 bg-white border border-slate-300 rounded flex items-center justify-center p-1">
                      {selectedAssetForPrint.ownerSignature.startsWith('data:image') ? (
                        <img
                          src={selectedAssetForPrint.ownerSignature}
                          alt="Owner Signature"
                          className="max-h-14 object-contain"
                        />
                      ) : (
                        <span className="font-serif italic text-xs text-slate-800">
                          {selectedAssetForPrint.ownerSignature}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      {t('Sahihi ya Usimamizi', 'Management Signature')}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-bold text-slate-600 mb-1">
                      {t('Muhudumu / Mpokeaji:', 'Staff / Receiver:')}
                    </div>
                    <div className="h-16 bg-white border border-slate-300 rounded flex items-center justify-center p-1">
                      {selectedAssetForPrint.staffSignature.startsWith('data:image') ? (
                        <img
                          src={selectedAssetForPrint.staffSignature}
                          alt="Staff Signature"
                          className="max-h-14 object-contain"
                        />
                      ) : (
                        <span className="font-serif italic text-xs text-slate-800">
                          {selectedAssetForPrint.assignedStaffName}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      {t('Sahihi ya Mfanyakazi', 'Staff Signature')}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-3 mt-5">
                <button
                  type="button"
                  onClick={() => setSelectedAssetForPrint(null)}
                  className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl text-sm font-semibold cursor-pointer"
                >
                  {t('Funga', 'Close')}
                </button>
                <button
                  type="button"
                  onClick={handlePrintCertificate}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-sm font-bold flex items-center gap-2 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>{t('Chapisha Hati & Barcode', 'Print Certificate & Barcode')}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
