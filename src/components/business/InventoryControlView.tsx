import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  ClipboardCheck,
  History,
  Package,
  ScanBarcode,
  Search,
  Sliders,
  Truck,
  X,
} from 'lucide-react';
import type {
  Business,
  BusinessAppState,
  BusinessBranch,
  StockTransfer,
} from '../../businessTypes.ts';
import type { UserAccount } from '../../types.ts';
import { formatDateTime, formatTzs } from '../../utils/formatters.ts';
import { useLanguage } from '../../i18n.tsx';
import { CameraBarcodeModal } from './CameraBarcodeModal.tsx';

interface InventoryControlViewProps {
  user: UserAccount;
  business: Business;
  branches: BusinessBranch[];
  selectedBranchId: string;
  onSelectBranch: (id: string) => void;
  state: BusinessAppState;
  onAdjustStock: (payload: {
    businessId: string;
    branchId: string;
    productId: string;
    variantId?: string | null;
    delta: number;
    reason: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onSubmitStockCount: (payload: {
    businessId: string;
    branchId: string;
    scope: 'FULL' | 'PARTIAL';
    notes: string;
    items: Array<{ productId: string; variantId?: string | null; countedQty: number; note?: string }>;
  }) => Promise<{ ok: boolean; error?: string }>;
  onCreateTransfer: (payload: {
    businessId: string;
    fromBranchId: string;
    toBranchId: string;
    notes: string;
    dispatchImmediately: boolean;
    items: Array<{ productId: string; variantId?: string | null; quantity: number }>;
  }) => Promise<{ ok: boolean; error?: string }>;
  onTransitionTransfer: (
    transferId: string,
    status: StockTransfer['status']
  ) => Promise<{ ok: boolean; error?: string }>;
  onOpenBranchAssets?: () => void;
}

export const InventoryControlView: React.FC<InventoryControlViewProps> = ({
  user,
  business,
  branches,
  selectedBranchId,
  onSelectBranch,
  state,
  onAdjustStock,
  onSubmitStockCount,
  onCreateTransfer,
  onTransitionTransfer,
  onOpenBranchAssets,
}) => {
  const { t } = useLanguage();
  const effectiveBranchId =
    selectedBranchId !== 'ALL' && branches.some((b) => b.id === selectedBranchId)
      ? selectedBranchId
      : branches[0]?.id || '';

  const canAdjust =
    user.role === 'OWNER' ||
    user.role === 'BUSINESS_MANAGER' ||
    Boolean(user.permissions?.canAdjustStock);
  const canTransfer =
    user.role === 'OWNER' ||
    user.role === 'BUSINESS_MANAGER' ||
    Boolean(user.permissions?.canApproveTransfers);
  const canViewCost =
    user.role === 'OWNER' ||
    user.role === 'AUDITOR' ||
    user.role === 'BUSINESS_MANAGER' ||
    Boolean(user.permissions?.canViewCostAndProfit);

  const [tab, setTab] = useState<'STOCK' | 'COUNTS' | 'TRANSFERS' | 'MOVEMENTS'>('STOCK');
  const [stockFilter, setStockFilter] = useState<'ALL' | 'LOW' | 'OUT' | 'EXPIRING'>('ALL');
  const [stockSearch, setStockSearch] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Adjustment modal
  const [adjTarget, setAdjTarget] = useState<{
    productId: string;
    variantId: string | null;
    label: string;
    currentQty: number;
  } | null>(null);
  const [adjDelta, setAdjDelta] = useState('0');
  const [adjReason, setAdjReason] = useState('');

  // Stock Count state
  const [countScope, setCountScope] = useState<'FULL' | 'PARTIAL'>('PARTIAL');
  const [countNotes, setCountNotes] = useState('');
  const [countedMap, setCountedMap] = useState<Record<string, string>>({});

  // Transfer modal
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [trfFromId, setTrfFromId] = useState(effectiveBranchId);
  const [trfToId, setTrfToId] = useState(
    branches.find((b) => b.id !== effectiveBranchId)?.id || ''
  );
  const [trfItemKey, setTrfItemKey] = useState('');
  const [trfQty, setTrfQty] = useState('5');
  const [trfNotes, setTrfNotes] = useState('');
  const [trfDispatchNow, setTrfDispatchNow] = useState(true);

  const branchNameMap = useMemo(
    () => new Map(branches.map((b) => [b.id, b.name])),
    [branches]
  );

  // Flatten tracked product/variant stock rows for selected branch
  const stockRows = useMemo(() => {
    const prods = state.products.filter(
      (p) => p.businessId === business.id && !p.archived && p.trackStock
    );
    const rows: Array<{
      key: string;
      productId: string;
      variantId: string | null;
      name: string;
      sku: string;
      barcode: string;
      uom: string;
      costTzs: number;
      priceTzs: number;
      minStock: number;
      qty: number;
      expiryDate: string | null;
      expiryStatus: 'NONE' | 'OK' | 'EXPIRING' | 'EXPIRED';
      daysUntilExpiry: number | null;
    }> = [];

    const classifyExpiry = (expiryDate?: string | null, alertDays = 30) => {
      if (!expiryDate) return { expiryDate: null, expiryStatus: 'NONE' as const, daysUntilExpiry: null };
      const expMs = Date.parse(`${expiryDate}T23:59:59Z`);
      if (!Number.isFinite(expMs)) {
        return { expiryDate: null, expiryStatus: 'NONE' as const, daysUntilExpiry: null };
      }
      const daysLeft = Math.ceil((expMs - Date.now()) / 86400_000);
      const expiryStatus =
        daysLeft < 0
          ? ('EXPIRED' as const)
          : daysLeft <= Math.max(1, alertDays)
          ? ('EXPIRING' as const)
          : ('OK' as const);
      return { expiryDate, expiryStatus, daysUntilExpiry: daysLeft };
    };

    for (const p of prods) {
      const expInfo = classifyExpiry(p.expiryDate, p.expiryAlertDays ?? 30);
      if (p.variants.length > 0) {
        const pooledInv = state.inventory.find(
          (i) =>
            i.branchId === effectiveBranchId &&
            i.productId === p.id &&
            !i.variantId
        );
        if (pooledInv && pooledInv.quantityOnHand > 0) {
          rows.push({
            key: `${p.id}::pooled`,
            productId: p.id,
            variantId: null,
            name: `${p.name} · ${t('Stoki ya Pamoja', 'Pooled Stock')}`,
            sku: p.sku,
            barcode: p.barcode || '',
            uom: p.unitOfMeasure,
            costTzs: p.purchaseCostTzs,
            priceTzs: p.sellingPriceTzs,
            minStock: p.minStockLevel,
            qty: pooledInv.quantityOnHand,
            ...expInfo,
          });
        }
        for (const v of p.variants) {
          const inv = state.inventory.find(
            (i) =>
              i.branchId === effectiveBranchId &&
              i.productId === p.id &&
              i.variantId === v.id
          );
          rows.push({
            key: `${p.id}::${v.id}`,
            productId: p.id,
            variantId: v.id,
            name: `${p.name} · ${v.name}`,
            sku: v.sku,
            barcode: v.barcode || p.barcode || '',
            uom: p.unitOfMeasure,
            costTzs: v.costTzs,
            priceTzs: v.priceTzs,
            minStock: p.minStockLevel,
            qty: inv?.quantityOnHand ?? 0,
            ...expInfo,
          });
        }
      } else {
        const inv = state.inventory.find(
          (i) =>
            i.branchId === effectiveBranchId &&
            i.productId === p.id &&
            !i.variantId
        );
        rows.push({
          key: `${p.id}::base`,
          productId: p.id,
          variantId: null,
          name: p.name,
          sku: p.sku,
          barcode: p.barcode || '',
          uom: p.unitOfMeasure,
          costTzs: p.purchaseCostTzs,
          priceTzs: p.sellingPriceTzs,
          minStock: p.minStockLevel,
          qty: inv?.quantityOnHand ?? 0,
          ...expInfo,
        });
      }
    }
    return rows;
  }, [state.products, state.inventory, business.id, effectiveBranchId, t]);

  const filteredStockRows = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return stockRows.filter((r) => {
      if (stockFilter === 'OUT' && r.qty > 0) return false;
      if (stockFilter === 'LOW' && (r.qty <= 0 || r.qty > r.minStock)) return false;
      if (stockFilter === 'EXPIRING' && r.expiryStatus !== 'EXPIRING' && r.expiryStatus !== 'EXPIRED') {
        return false;
      }
      if (
        q &&
        !r.name.toLowerCase().includes(q) &&
        !r.sku.toLowerCase().includes(q) &&
        !r.barcode.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [stockRows, stockFilter, stockSearch]);

  const valuation = useMemo(() => {
    let costValue = 0;
    let retailValue = 0;
    for (const r of stockRows) {
      if (r.qty > 0) {
        costValue += Math.round(r.qty * r.costTzs);
        retailValue += Math.round(r.qty * r.priceTzs);
      }
    }
    return {
      costValue,
      retailValue,
      potentialProfit: retailValue - costValue,
      lowCount: stockRows.filter((r) => r.qty > 0 && r.qty <= r.minStock).length,
      outCount: stockRows.filter((r) => r.qty <= 0).length,
      expiringCount: stockRows.filter(
        (r) => r.expiryStatus === 'EXPIRING' || r.expiryStatus === 'EXPIRED'
      ).length,
    };
  }, [stockRows]);

  const bizTransfers = useMemo(
    () => state.stockTransfers.filter((trf) => trf.businessId === business.id),
    [state.stockTransfers, business.id]
  );

  const bizMovements = useMemo(
    () =>
      state.stockMovements.filter(
        (m) =>
          m.businessId === business.id &&
          (selectedBranchId === 'ALL' || m.branchId === selectedBranchId)
      ),
    [state.stockMovements, business.id, selectedBranchId]
  );

  const bizCounts = useMemo(
    () => state.stockCounts.filter((c) => c.businessId === business.id),
    [state.stockCounts, business.id]
  );

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjTarget || submitting) return;
    setSubmitting(true);
    try {
      const res = await onAdjustStock({
        businessId: business.id,
        branchId: effectiveBranchId,
        productId: adjTarget.productId,
        variantId: adjTarget.variantId,
        delta: Number(adjDelta),
        reason: adjReason.trim(),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || t('Marekebisho yameshindikana.', 'Adjustment failed.') });
        return;
      }
      setAdjTarget(null);
      setAdjDelta('0');
      setAdjReason('');
      setFeedback({ type: 'ok', text: t('Salio la stoki limerekebishwa na kurekodiwa.', 'Stock balance adjusted and logged.') });
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmStockCount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const itemsToSubmit = stockRows
      .filter((r) =>
        countScope === 'FULL' ? true : countedMap[r.key] !== undefined && countedMap[r.key] !== ''
      )
      .map((r) => ({
        productId: r.productId,
        variantId: r.variantId,
        countedQty:
          countedMap[r.key] !== undefined && countedMap[r.key] !== ''
            ? Number(countedMap[r.key])
            : r.qty,
      }));

    if (itemsToSubmit.length === 0) {
      setFeedback({ type: 'err', text: t('Weka idadi iliyohesabiwa kwa angalau bidhaa moja.', 'Enter counted quantities for at least one item.') });
      return;
    }

    setSubmitting(true);
    try {
      const res = await onSubmitStockCount({
        businessId: business.id,
        branchId: effectiveBranchId,
        scope: countScope,
        notes: countNotes.trim(),
        items: itemsToSubmit,
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || t('Uhakiki wa stoki umeshindikana.', 'Stock count submission failed.') });
        return;
      }
      setCountedMap({});
      setCountNotes('');
      setFeedback({ type: 'ok', text: t('Hesabu halisi ya stoki imethibitishwa na tofauti zimewekwa.', 'Physical stock count confirmed & variances posted.') });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const chosen = stockRows.find((r) => r.key === trfItemKey) || stockRows[0];
    if (!chosen) return;
    setSubmitting(true);
    try {
      const res = await onCreateTransfer({
        businessId: business.id,
        fromBranchId: trfFromId,
        toBranchId: trfToId,
        notes: trfNotes.trim(),
        dispatchImmediately: trfDispatchNow,
        items: [
          {
            productId: chosen.productId,
            variantId: chosen.variantId,
            quantity: Number(trfQty),
          },
        ],
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || t('Uhamisho umeshindikana.', 'Transfer failed.') });
        return;
      }
      setShowTransferModal(false);
      setTrfNotes('');
      setFeedback({
        type: 'ok',
        text: trfDispatchNow
          ? t('Uhamisho umetumwa (NJIANI). Duka pokezi linapaswa kuthibitisha kupokea.', 'Transfer dispatched (IN TRANSIT). Destination store must confirm receipt.')
          : t('Uhamisho umeundwa kama UNASUBIRI.', 'Transfer created as PENDING.'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransitionTransferSafe = async (
    transferId: string,
    status: 'IN_TRANSIT' | 'RECEIVED' | 'CANCELLED'
  ) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const res = await onTransitionTransfer(transferId, status);
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || t('Kusasisha uhamisho kumeshindikana.', 'Transfer update failed.') });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-royal-950">
            {t('Usimamizi wa Stoki', 'Inventory Control')} · {business.name}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            {t('Salio la stoki kwa duka, thamani, uhakiki wa hesabu, na uhamisho ndani ya biashara moja.', 'Store-level stock balances, valuation, counts, and same-business transfers.')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t('Chagua duka kwa ajili ya stoki', 'Select store for inventory')}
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

          {onOpenBranchAssets && (
            <button
              type="button"
              onClick={onOpenBranchAssets}
              className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow"
            >
              <Package className="w-4 h-4 text-amber-300" />
              <span>{t('Vifaa & Vitendea Kazi (Assets)', 'Branch Assets & Barcodes')}</span>
            </button>
          )}

          {canTransfer && branches.length >= 2 && (
            <button
              type="button"
              onClick={() => {
                setTrfFromId(effectiveBranchId);
                setTrfToId(branches.find((b) => b.id !== effectiveBranchId)?.id || '');
                setTrfItemKey(stockRows[0]?.key || '');
                setShowTransferModal(true);
              }}
              className="min-h-[44px] px-4 rounded-xl bg-royal-900 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeftRight className="w-4 h-4 text-amber-400" />
              <span>{t('Hamisha Stoki', 'Transfer Stock')}</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500 font-medium">{t('Tahadhari: Ndogo / Imeisha / Expire', 'Low / Out / Expiry Alerts')}</div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2 tabular-nums">
            <span className="font-display text-xl font-bold text-amber-700">
              {valuation.lowCount} {t('Ndogo', 'Low')}
            </span>
            <span className="text-xs font-semibold text-red-700">
              {valuation.outCount} {t('Imeisha', 'Out')}
            </span>
            {valuation.expiringCount > 0 && (
              <span className="text-xs font-semibold text-rose-700">
                · {valuation.expiringCount} {t('Expire', 'Expiring')}
              </span>
            )}
          </div>
        </div>
        {canViewCost && (
          <>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500 font-medium">{t('Thamani ya Stoki (Gharama)', 'Stock Valuation (Cost)')}</div>
              <div className="mt-1 font-display text-xl font-bold text-royal-950 tabular-nums">
                {formatTzs(valuation.costValue)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500 font-medium">{t('Thamani ya Mauzo ya Rejareja', 'Retail Stock Value')}</div>
              <div className="mt-1 font-display text-xl font-bold text-royal-950 tabular-nums">
                {formatTzs(valuation.retailValue)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="text-xs text-slate-500 font-medium">{t('Faida Tarajiwa', 'Potential Margin')}</div>
              <div className="mt-1 font-display text-xl font-bold text-emerald-700 tabular-nums">
                {formatTzs(valuation.potentialProfit)}
              </div>
            </div>
          </>
        )}
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-medium flex items-center justify-between ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { id: 'STOCK' as const, label: t('Salio la Stoki kwa Tawi', 'Branch Stock Levels'), icon: Package },
          { id: 'COUNTS' as const, label: t('Hesabu Halisi ya Stoki', 'Physical Stock Counts'), icon: ClipboardCheck },
          { id: 'TRANSFERS' as const, label: t(`Uhamisho wa Stoki (${bizTransfers.length})`, `Stock Transfers (${bizTransfers.length})`), icon: Truck },
          { id: 'MOVEMENTS' as const, label: t(`Historia ya Mwenendo (${bizMovements.length})`, `Movement History (${bizMovements.length})`), icon: History },
        ].map((tabItem) => {
          const Icon = tabItem.icon;
          const active = tab === tabItem.id;
          return (
            <button
              key={tabItem.id}
              type="button"
              onClick={() => setTab(tabItem.id)}
              className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                active
                  ? 'bg-royal-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tabItem.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab 1: Stock Levels */}
      {tab === 'STOCK' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              {(['ALL', 'LOW', 'OUT', 'EXPIRING'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setStockFilter(f)}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                    stockFilter === f
                      ? 'bg-amber-400 text-royal-950'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {f === 'ALL'
                    ? t('Bidhaa Zote', 'All Items')
                    : f === 'LOW'
                    ? t('Stoki Ndogo', 'Low Stock')
                    : f === 'OUT'
                    ? t('Imeisha', 'Out of Stock')
                    : t(`Expire (${valuation.expiringCount})`, `Expiring (${valuation.expiringCount})`)}
                </button>
              ))}
            </div>
            <span className="text-xs text-slate-500">
              {t('Kuuza stoki hasi:', 'Negative stock selling:')}{' '}
              <strong className={business.allowNegativeStock ? 'text-amber-700' : 'text-emerald-700'}>
                {business.allowNegativeStock ? t('Inaruhusiwa', 'Allowed') : t('Imezuiwa', 'Blocked')}
              </strong>
            </span>
          </div>

          <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/60 flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={stockSearch}
                onChange={(e) => setStockSearch(e.target.value)}
                placeholder={t('Tafuta bidhaa, SKU, au barcode...', 'Search item, SKU, or barcode...')}
                className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 bg-white text-xs"
              />
            </div>
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-royal-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <ScanBarcode className="w-4 h-4" />
              <span>{t('Skana Barcode', 'Scan Barcode')}</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">{t('Bidhaa', 'Item')}</th>
                  <th className="py-3 px-4 text-right">{t('Iliyopo', 'On Hand')}</th>
                  <th className="py-3 px-4 text-right">{t('Kiwango cha Tahadhari', 'Min Alert')}</th>
                  {canViewCost && <th className="py-3 px-4 text-right">{t('Thamani ya Gharama', 'Cost Valuation')}</th>}
                  <th className="py-3 px-4 text-right">{t('Thamani ya Rejareja', 'Retail Value')}</th>
                  {canAdjust && <th className="py-3 px-4 text-right">{t('Rekebisha', 'Adjust')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredStockRows.map((r) => {
                  const isOut = r.qty <= 0;
                  const isLow = r.qty > 0 && r.qty <= r.minStock;
                  return (
                    <tr key={r.key} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-royal-950">{r.name}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {r.sku}
                          {r.expiryDate && (
                            <span
                              className={`ml-2 font-sans font-semibold ${
                                r.expiryStatus === 'EXPIRED'
                                  ? 'text-red-700'
                                  : r.expiryStatus === 'EXPIRING'
                                  ? 'text-amber-700'
                                  : 'text-slate-500'
                              }`}
                            >
                              · Exp {r.expiryDate}
                              {r.expiryStatus === 'EXPIRED'
                                ? ` (${t('Imepita Muda', 'Expired')})`
                                : r.expiryStatus === 'EXPIRING' && r.daysUntilExpiry !== null
                                ? ` (${r.daysUntilExpiry}d)`
                                : ''}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums">
                        <span
                          className={`font-mono font-bold text-xs px-2 py-0.5 rounded-md ${
                            isOut
                              ? 'bg-red-100 text-red-800'
                              : isLow
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-emerald-50 text-emerald-800'
                          }`}
                        >
                          {r.qty} {r.uom}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 tabular-nums">
                        {r.minStock}
                      </td>
                      {canViewCost && (
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-700">
                          {formatTzs(Math.max(0, r.qty) * r.costTzs)}
                        </td>
                      )}
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold tabular-nums text-royal-950">
                        {formatTzs(Math.max(0, r.qty) * r.priceTzs)}
                      </td>
                      {canAdjust && (
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setAdjTarget({
                                productId: r.productId,
                                variantId: r.variantId,
                                label: r.name,
                                currentQty: r.qty,
                              });
                              setAdjDelta('0');
                              setAdjReason('');
                            }}
                            className="min-h-[36px] px-3 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-royal-900 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Sliders className="w-3.5 h-3.5" />
                            <span>{t('Rekebisha', 'Adjust')}</span>
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 2: Physical Stock Counts */}
      {tab === 'COUNTS' && (
        <div className="space-y-5">
          {canAdjust && (
            <form
              onSubmit={handleConfirmStockCount}
              className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-bold text-royal-950">
                    {t('Hesabu Mpya ya Stoki', 'New Physical Stock Count')} · {branchNameMap.get(effectiveBranchId)}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {t('Weka idadi halisi iliyopo rafuni; tofauti zinarekebisha stoki na kumbukumbu za ukaguzi moja kwa moja.', 'Enter physical shelf counts; variances automatically adjust stock and audit logs.')}
                  </p>
                </div>
                <select
                  value={countScope}
                  onChange={(e) => setCountScope(e.target.value as 'FULL' | 'PARTIAL')}
                  className="h-10 px-3 rounded-xl border border-slate-200 text-xs font-semibold bg-slate-50"
                >
                  <option value="PARTIAL">{t('Hesabu ya Sehemu (bidhaa zilizojazwa)', 'Partial Count (entered items)')}</option>
                  <option value="FULL">{t('Hesabu Kamili ya Duka', 'Full Store Count')}</option>
                </select>
              </div>

              <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-slate-500 uppercase">
                    <tr>
                      <th className="py-2.5 px-3">{t('Bidhaa', 'Product')}</th>
                      <th className="py-2.5 px-3 text-right">{t('Kwenye Mfumo', 'System Expected')}</th>
                      <th className="py-2.5 px-3 text-right">{t('Iliyohesabiwa', 'Counted Qty')}</th>
                      <th className="py-2.5 px-3 text-right">{t('Tofauti', 'Variance')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {stockRows.map((r) => {
                      const raw = countedMap[r.key];
                      const hasVal = raw !== undefined && raw !== '';
                      const counted = hasVal ? Number(raw) : r.qty;
                      const variance = hasVal ? counted - r.qty : 0;
                      return (
                        <tr key={r.key}>
                          <td className="py-2 px-3 font-medium text-royal-950">
                            {r.name} <span className="text-slate-400 font-mono">({r.sku})</span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{r.qty}</td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="number"
                              min={0}
                              placeholder={String(r.qty)}
                              value={raw ?? ''}
                              onChange={(e) =>
                                setCountedMap((prev) => ({
                                  ...prev,
                                  [r.key]: e.target.value,
                                }))
                              }
                              className="w-24 h-8 px-2 text-right rounded-lg border border-slate-200 font-mono"
                            />
                          </td>
                          <td
                            className={`py-2 px-3 text-right font-mono font-bold tabular-nums ${
                              variance < 0
                                ? 'text-red-700'
                                : variance > 0
                                ? 'text-emerald-700'
                                : 'text-slate-400'
                            }`}
                          >
                            {variance > 0 ? `+${variance}` : variance}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
                <input
                  type="text"
                  value={countNotes}
                  onChange={(e) => setCountNotes(e.target.value)}
                  placeholder={t('Maelezo ya hesabu (mf., Uhakiki wa rafu wa mwezi)', 'Count notes (e.g., Monthly shelf verification)')}
                  className="flex-1 h-11 px-3 rounded-xl border border-slate-200 text-xs"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {submitting ? t('Inatuma...', 'Submitting...') : t('Thibitisha Hesabu ya Stoki', 'Confirm Stock Count')}
                </button>
              </div>
            </form>
          )}

          {/* Count History */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <h3 className="font-display text-sm font-bold text-royal-950">
              {t(`Hesabu Zilizokamilika (${bizCounts.length})`, `Completed Stock Counts (${bizCounts.length})`)}
            </h3>
            {bizCounts.length === 0 ? (
              <p className="text-xs text-slate-500">{t('Hakuna hesabu ya stoki iliyorekodiwa bado.', 'No stock counts recorded yet.')}</p>
            ) : (
              <div className="space-y-2">
                {bizCounts.map((c) => (
                  <div
                    key={c.id}
                    className="p-3 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <span className="font-mono font-bold text-royal-950">{c.countNumber}</span>{' '}
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                        {c.scope}
                      </span>{' '}
                      <span className="text-slate-600">
                        {branchNameMap.get(c.branchId)} · {c.items.length} {t('bidhaa', 'item(s)')}
                      </span>
                    </div>
                    <div className="text-slate-500">
                      {c.performedByName} · {formatDateTime(c.createdAt)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Same-Business Stock Transfers */}
      {tab === 'TRANSFERS' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-bold text-royal-950">
                {t('Uhamisho Kati ya Matawi', 'Inter-Branch Transfers')} · {business.name} {t('Pekee', 'Only')}
              </h2>
              <p className="text-xs text-slate-500">
                {t('Uhamisho wa stoki kati ya biashara tofauti umezuiwa kabisa na mfumo.', 'Cross-business stock transfers are strictly blocked by backend isolation.')}
              </p>
            </div>
          </div>

          {bizTransfers.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">{t('Hakuna uhamisho wa stoki bado.', 'No stock transfers yet.')}</p>
          ) : (
            <div className="space-y-3">
              {bizTransfers.map((trf) => (
                <div
                  key={trf.id}
                  className="p-4 rounded-xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-sm text-royal-950">
                        {trf.transferNumber}
                      </span>
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
                          trf.status === 'RECEIVED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : trf.status === 'IN_TRANSIT'
                            ? 'bg-amber-100 text-amber-900'
                            : trf.status === 'CANCELLED'
                            ? 'bg-red-100 text-red-800'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {trf.status}
                      </span>
                    </div>
                    <div className="text-xs font-medium text-slate-700">
                      {branchNameMap.get(trf.fromBranchId) || trf.fromBranchId} →{' '}
                      {branchNameMap.get(trf.toBranchId) || trf.toBranchId}
                    </div>
                    <div className="text-xs text-slate-500">
                      {trf.items.map((i) => `${i.productName} × ${i.quantity}`).join(', ')}
                    </div>
                  </div>

                  {canTransfer && (
                    <div className="flex flex-wrap gap-2">
                      {trf.status === 'PENDING' && (
                        <>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void handleTransitionTransferSafe(trf.id, 'IN_TRANSIT')}
                            className="min-h-[38px] px-3 rounded-lg bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                          >
                            {t('Tuma Sasa', 'Dispatch Now')}
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void handleTransitionTransferSafe(trf.id, 'CANCELLED')}
                            className="min-h-[38px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer disabled:opacity-60"
                          >
                            {t('Ghairi', 'Cancel')}
                          </button>
                        </>
                      )}
                      {trf.status === 'IN_TRANSIT' && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleTransitionTransferSafe(trf.id, 'RECEIVED')}
                          className="min-h-[38px] px-3.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{t('Thibitisha Kupokea', 'Confirm Receipt')}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 4: Movement History */}
      {tab === 'MOVEMENTS' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                  <th className="py-3 px-4">{t('Muda', 'Time')}</th>
                  <th className="py-3 px-4">{t('Tawi', 'Branch')}</th>
                  <th className="py-3 px-4">{t('Bidhaa', 'Product')}</th>
                  <th className="py-3 px-4">{t('Aina ya Mwenendo', 'Movement Type')}</th>
                  <th className="py-3 px-4 text-right">{t('Tofauti', 'Delta')}</th>
                  <th className="py-3 px-4 text-right">{t('Salio Baada', 'Balance After')}</th>
                  <th className="py-3 px-4">{t('Kumb / Sababu', 'Ref / Reason')}</th>
                  <th className="py-3 px-4">{t('Na', 'By')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {bizMovements.slice(0, 100).map((m) => (
                  <tr key={m.id}>
                    <td className="py-2.5 px-4 text-slate-500 whitespace-nowrap">
                      {formatDateTime(m.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-700">
                      {branchNameMap.get(m.branchId) || m.branchId}
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-royal-950">{m.productName}</td>
                    <td className="py-2.5 px-4 font-mono text-[11px]">{m.type}</td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums ${
                        m.quantityDelta >= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {m.balanceAfter}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600">
                      <span className="font-mono text-[11px] text-royal-800">{m.referenceCode}</span>{' '}
                      · {m.reason}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600">{m.performedByName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Stock Adjustment Modal */}
      {adjTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleAdjustSubmit}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950">
                {t('Rekebisha Stoki', 'Adjust Stock')} · {adjTarget.label}
              </h2>
              <button
                type="button"
                onClick={() => setAdjTarget(null)}
                className="p-1 text-slate-400 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="text-xs text-slate-600 bg-slate-50 rounded-xl p-3">
              {t('Duka:', 'Store:')} <strong>{branchNameMap.get(effectiveBranchId)}</strong> · {t('Iliyopo Sasa:', 'Current On Hand:')}{' '}
              <strong className="font-mono">{adjTarget.currentQty}</strong>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('Mabadiliko ya Idadi (+ kuongeza, - kupunguza)', 'Quantity Delta (+ to add, - to deduct)')}
              </label>
              <input
                type="number"
                required
                value={adjDelta}
                onChange={(e) => setAdjDelta(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('Maelezo ya Lazima (angalau herufi 5)', 'Mandatory Explanation (min 5 characters)')}
              </label>
              <textarea
                rows={3}
                required
                minLength={5}
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
                placeholder={t('mf., Katoni iliyoharibika wakati wa kuhifadhi', 'e.g., Damaged carton during storage handling')}
                className="w-full p-3 rounded-xl border border-slate-200 text-xs"
              />
            </div>
            <div className="flex items-center gap-2 text-[11px] text-amber-800">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{t('Marekebisho yote ya stoki yanarekodiwa daima kwenye daftari la mwenendo.', 'All stock adjustments are permanently recorded in the movement ledger.')}</span>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdjTarget(null)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {submitting ? t('Inahifadhi...', 'Saving...') : t('Thibitisha Marekebisho', 'Confirm Adjustment')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Stock Transfer Modal */}
      {showTransferModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateTransfer}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950">
                {t('Uhamisho Mpya Kati ya Matawi', 'New Inter-Branch Transfer')}
              </h2>
              <button
                type="button"
                onClick={() => setShowTransferModal(false)}
                className="p-1 text-slate-400 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{t('Kutoka Duka', 'From Store')}</label>
                <select
                  value={trfFromId}
                  onChange={(e) => setTrfFromId(e.target.value)}
                  className="w-full h-11 px-2.5 rounded-xl border border-slate-200 text-xs bg-white"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{t('Kwenda Duka', 'To Store')}</label>
                <select
                  value={trfToId}
                  onChange={(e) => setTrfToId(e.target.value)}
                  className="w-full h-11 px-2.5 rounded-xl border border-slate-200 text-xs bg-white"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{t('Bidhaa / Aina', 'Product / Variant')}</label>
              <select
                value={trfItemKey}
                onChange={(e) => setTrfItemKey(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs bg-white"
              >
                {stockRows.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.name} ({r.sku}) · {t('Zilizopo:', 'Avail:')} {r.qty}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{t('Idadi', 'Quantity')}</label>
              <input
                type="number"
                min={1}
                required
                value={trfQty}
                onChange={(e) => setTrfQty(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{t('Maelezo ya Uhamisho', 'Transfer Notes')}</label>
              <input
                type="text"
                value={trfNotes}
                onChange={(e) => setTrfNotes(e.target.value)}
                placeholder={t('Sababu au namba ya msafirishaji', 'Reason or courier ref')}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
              />
            </div>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={trfDispatchNow}
                onChange={(e) => setTrfDispatchNow(e.target.checked)}
                className="w-4 h-4 accent-royal-900"
              />
              <span>{t('Tuma mara moja (inapunguza stoki chanzo & kuweka NJIANI)', 'Dispatch immediately (deducts source stock & sets IN TRANSIT)')}</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowTransferModal(false)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {submitting ? t('Inaunda...', 'Creating...') : t('Unda Uhamisho', 'Create Transfer')}
              </button>
            </div>
          </form>
        </div>
      )}

      <CameraBarcodeModal
        open={scannerOpen}
        title={t('Skana Barcode Kwenye Stoo', 'Scan Stock Barcode')}
        onDetected={(code) => {
          setStockSearch(code);
          const clean = code.trim().toLowerCase();
          const matched = stockRows.find(
            (r) => r.barcode.toLowerCase() === clean || r.sku.toLowerCase() === clean
          );
          if (matched) {
            setFeedback({
              type: 'ok',
              text: `${matched.name} · ${t('Iliyopo:', 'On hand:')} ${matched.qty} ${matched.uom}`,
            });
          }
        }}
        onClose={() => setScannerOpen(false)}
      />
    </div>
  );
};
