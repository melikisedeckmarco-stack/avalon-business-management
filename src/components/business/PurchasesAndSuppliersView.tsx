import React, { useMemo, useState } from 'react';
import {
  Building,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  PackageCheck,
  Plus,
  X,
} from 'lucide-react';
import type {
  Business,
  BusinessAppState,
  BusinessBranch,
  PurchaseOrder,
} from '../../businessTypes.ts';
import type { UserAccount } from '../../types.ts';
import { formatDateTime, formatTzs } from '../../utils/formatters.ts';
import { useLanguage } from '../../i18n.tsx';

interface PurchasesAndSuppliersViewProps {
  user: UserAccount;
  business: Business;
  branches: BusinessBranch[];
  selectedBranchId: string;
  state: BusinessAppState;
  onCreateSupplier: (payload: {
    businessId: string;
    name: string;
    contactPerson: string;
    phone: string;
    email: string;
    address: string;
    notes: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onCreatePurchaseOrder: (payload: {
    businessId: string;
    branchId: string;
    supplierId: string;
    supplierInvoiceRef: string;
    notes: string;
    items: Array<{ productId: string; variantId?: string | null; orderedQty: number; unitCostTzs: number }>;
  }) => Promise<{ ok: boolean; error?: string }>;
  onReceivePurchaseOrder: (
    poId: string,
    payload: {
      supplierInvoiceRef?: string;
      items: Array<{ poItemId: string; receiveQty: number; unitCostTzs?: number }>;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  onRecordSupplierPayment: (payload: {
    businessId: string;
    branchId: string;
    supplierId: string;
    purchaseOrderId?: string;
    amountTzs: number;
    method: 'CASH' | 'BANK' | 'MOBILE_MONEY';
    reference: string;
    notes: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}

export const PurchasesAndSuppliersView: React.FC<PurchasesAndSuppliersViewProps> = ({
  user,
  business,
  branches,
  selectedBranchId,
  state,
  onCreateSupplier,
  onCreatePurchaseOrder,
  onReceivePurchaseOrder,
  onRecordSupplierPayment,
}) => {
  const { t } = useLanguage();
  const effectiveBranchId =
    selectedBranchId !== 'ALL' && branches.some((b) => b.id === selectedBranchId)
      ? selectedBranchId
      : branches[0]?.id || '';

  const canManage =
    user.role === 'OWNER' ||
    user.role === 'BUSINESS_MANAGER' ||
    Boolean(user.permissions?.canManagePurchases);

  const [tab, setTab] = useState<'POS' | 'SUPPLIERS' | 'PAYMENTS'>('POS');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Create Supplier Modal
  const [showSupplierModal, setShowSupplierModal] = useState(false);
  const [supName, setSupName] = useState('');
  const [supContact, setSupContact] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supEmail, setSupEmail] = useState('');
  const [supAddress, setSupAddress] = useState('');
  const [supNotes, setSupNotes] = useState('');

  // Create PO Modal
  const [showPoModal, setShowPoModal] = useState(false);
  const [poBranchId, setPoBranchId] = useState(effectiveBranchId);
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poInvoiceRef, setPoInvoiceRef] = useState('');
  const [poNotes, setPoNotes] = useState('');
  const [poItems, setPoItems] = useState<
    Array<{ productId: string; variantId: string | null; orderedQty: number; unitCostTzs: number }>
  >([]);

  // Receive PO Modal
  const [receivingPo, setReceivingPo] = useState<PurchaseOrder | null>(null);
  const [recvInvoiceRef, setRecvInvoiceRef] = useState('');
  const [recvQuantities, setRecvQuantities] = useState<Record<string, string>>({});
  const [recvCosts, setRecvCosts] = useState<Record<string, string>>({});

  // Supplier Payment Modal
  const [showPayModal, setShowPayModal] = useState(false);
  const [paySupplierId, setPaySupplierId] = useState('');
  const [payPoId, setPayPoId] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<'CASH' | 'BANK' | 'MOBILE_MONEY'>('BANK');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');

  const bizSuppliers = useMemo(
    () => state.suppliers.filter((s) => s.businessId === business.id),
    [state.suppliers, business.id]
  );

  const bizProducts = useMemo(
    () => state.products.filter((p) => p.businessId === business.id && !p.archived && p.trackStock),
    [state.products, business.id]
  );

  const poProductOptions = useMemo(() => {
    const opts: Array<{
      key: string;
      productId: string;
      variantId: string | null;
      label: string;
      costTzs: number;
    }> = [];
    for (const p of bizProducts) {
      if (p.variants.length > 0) {
        for (const v of p.variants) {
          opts.push({
            key: `${p.id}::${v.id}`,
            productId: p.id,
            variantId: v.id,
            label: `${p.name} · ${v.name}`,
            costTzs: v.costTzs,
          });
        }
      } else {
        opts.push({
          key: `${p.id}::null`,
          productId: p.id,
          variantId: null,
          label: p.name,
          costTzs: p.purchaseCostTzs,
        });
      }
    }
    return opts;
  }, [bizProducts]);

  const bizPos = useMemo(
    () => state.purchaseOrders.filter((po) => po.businessId === business.id),
    [state.purchaseOrders, business.id]
  );

  const bizPayments = useMemo(
    () => state.supplierPayments.filter((sp) => sp.businessId === business.id),
    [state.supplierPayments, business.id]
  );

  const branchNameMap = useMemo(
    () => new Map(branches.map((b) => [b.id, b.name])),
    [branches]
  );

  const totalOwedTzs = bizSuppliers.reduce((acc, s) => acc + s.balanceOwedTzs, 0);

  const openPoModal = () => {
    setPoBranchId(effectiveBranchId);
    setPoSupplierId(bizSuppliers[0]?.id || '');
    setPoInvoiceRef('');
    setPoNotes('');
    const firstOpt = poProductOptions[0];
    setPoItems(
      firstOpt
        ? [
            {
              productId: firstOpt.productId,
              variantId: firstOpt.variantId,
              orderedQty: 20,
              unitCostTzs: firstOpt.costTzs,
            },
          ]
        : []
    );
    setShowPoModal(true);
  };

  const openReceiveModal = (po: PurchaseOrder) => {
    setReceivingPo(po);
    setRecvInvoiceRef(po.supplierInvoiceRef);
    const qMap: Record<string, string> = {};
    const cMap: Record<string, string> = {};
    for (const li of po.items) {
      qMap[li.id] = String(Math.max(0, li.orderedQty - li.receivedQty));
      cMap[li.id] = String(li.unitCostTzs);
    }
    setRecvQuantities(qMap);
    setRecvCosts(cMap);
  };

  const handleCreateSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const res = await onCreateSupplier({
        businessId: business.id,
        name: supName.trim(),
        contactPerson: supContact.trim(),
        phone: supPhone.trim(),
        email: supEmail.trim(),
        address: supAddress.trim(),
        notes: supNotes.trim(),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || t('Imeshindwa kuongeza msambazaji.', 'Could not add supplier.') });
        return;
      }
      setShowSupplierModal(false);
      setSupName('');
      setSupContact('');
      setSupPhone('');
      setSupEmail('');
      setSupAddress('');
      setSupNotes('');
      setFeedback({ type: 'ok', text: t('Msambazaji ameongezwa.', 'Supplier added.') });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!poSupplierId || poItems.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      const res = await onCreatePurchaseOrder({
        businessId: business.id,
        branchId: poBranchId,
        supplierId: poSupplierId,
        supplierInvoiceRef: poInvoiceRef.trim(),
        notes: poNotes.trim(),
        items: poItems,
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || t('Imeshindwa kuunda oda ya manunuzi.', 'Failed to create Purchase Order.') });
        return;
      }
      setShowPoModal(false);
      setFeedback({
        type: 'ok',
        text: t('Oda ya manunuzi imeundwa (stoki haibadiliki hadi mzigo upokelewe).', 'Purchase Order created (stock remains unchanged until confirmed received).'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receivingPo || submitting) return;
    const items = receivingPo.items
      .map((li) => ({
        poItemId: li.id,
        receiveQty: Number(recvQuantities[li.id] || 0),
        unitCostTzs: Number(recvCosts[li.id] || li.unitCostTzs),
      }))
      .filter((x) => x.receiveQty > 0);

    setSubmitting(true);
    try {
      const res = await onReceivePurchaseOrder(receivingPo.id, {
        supplierInvoiceRef: recvInvoiceRef.trim(),
        items,
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || t('Kupokea oda kumeshindikana.', 'PO receiving failed.') });
        return;
      }
      setReceivingPo(null);
      setFeedback({
        type: 'ok',
        text: t('Mzigo umepokelewa, stoki imeongezeka, na deni limesasishwa.', 'PO stock received, inventory increased, and supplier payable updated.'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const res = await onRecordSupplierPayment({
        businessId: business.id,
        branchId: effectiveBranchId,
        supplierId: paySupplierId,
        purchaseOrderId: payPoId || undefined,
        amountTzs: Number(payAmount),
        method: payMethod,
        reference: payRef.trim(),
        notes: payNotes.trim(),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || t('Malipo yameshindikana.', 'Payment failed.') });
        return;
      }
      setShowPayModal(false);
      setPayAmount('');
      setPayRef('');
      setPayNotes('');
      setFeedback({ type: 'ok', text: t('Malipo ya msambazaji yamerekodiwa.', 'Supplier payment recorded.') });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-royal-950">
            {t('Manunuzi & Wasambazaji', 'Purchasing & Suppliers')} · {business.name}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            {t('Oda za manunuzi, kupokea bidhaa kwa sehemu au zote, madeni ya wasambazaji, na malipo.', 'Purchase orders, partial or full goods receiving, supplier payables, and payments.')}
          </p>
        </div>

        {canManage && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowSupplierModal(true)}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
            >
              <Building className="w-4 h-4" />
              <span>{t('Msambazaji Mpya', 'New Supplier')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPaySupplierId(bizSuppliers[0]?.id || '');
                setPayPoId('');
                setShowPayModal(true);
              }}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
            >
              <CreditCard className="w-4 h-4" />
              <span>{t('Lipa Msambazaji', 'Pay Supplier')}</span>
            </button>
            <button
              type="button"
              onClick={openPoModal}
              className="min-h-[44px] px-4 rounded-xl bg-royal-900 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4 text-amber-400" />
              <span>{t('Oda Mpya ya Manunuzi', 'New Purchase Order')}</span>
            </button>
          </div>
        )}
      </div>

      {/* KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500 font-medium">{t('Wasambazaji Hai', 'Active Suppliers')}</div>
          <div className="mt-1 font-display text-xl font-bold text-royal-950 tabular-nums">
            {bizSuppliers.length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500 font-medium">{t('Oda Wazi / Kiasi', 'Open / Partial POs')}</div>
          <div className="mt-1 font-display text-xl font-bold text-royal-950 tabular-nums">
            {bizPos.filter((p) => p.status === 'ORDERED' || p.status === 'PARTIAL').length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <div className="text-xs text-slate-500 font-medium">{t('Jumla ya Madeni', 'Total Supplier Payables')}</div>
          <div className="mt-1 font-display text-xl font-bold text-amber-800 tabular-nums">
            {formatTzs(totalOwedTzs)}
          </div>
        </div>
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

      <div className="flex gap-2 border-b border-slate-200 pb-3 overflow-x-auto">
        {[
          { id: 'POS' as const, label: t(`Oda za Manunuzi (${bizPos.length})`, `Purchase Orders (${bizPos.length})`), icon: ClipboardList },
          { id: 'SUPPLIERS' as const, label: t(`Wasambazaji (${bizSuppliers.length})`, `Suppliers (${bizSuppliers.length})`), icon: Building },
          { id: 'PAYMENTS' as const, label: t(`Malipo (${bizPayments.length})`, `Payments (${bizPayments.length})`), icon: CreditCard },
        ].map((tabItem) => {
          const Icon = tabItem.icon;
          return (
            <button
              key={tabItem.id}
              type="button"
              onClick={() => setTab(tabItem.id)}
              className={`min-h-[44px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer ${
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

      {tab === 'POS' && (
        <div className="space-y-3">
          {bizPos.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
              {t(`Hakuna oda za manunuzi bado kwa ${business.name}.`, `No purchase orders yet for ${business.name}.`)}
            </div>
          ) : (
            bizPos.map((po) => (
              <div
                key={po.id}
                className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-sm text-royal-950">
                        {po.poNumber}
                      </span>
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
                          po.status === 'RECEIVED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : po.status === 'PARTIAL'
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-blue-100 text-royal-900'
                        }`}
                      >
                        {po.status}
                      </span>
                      {po.supplierInvoiceRef && (
                        <span className="text-[11px] font-mono text-slate-500">
                          {t('Ankara:', 'Inv:')} {po.supplierInvoiceRef}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-700 mt-1">
                      {po.supplierName} · {t('Duka:', 'Store:')} <strong>{branchNameMap.get(po.branchId)}</strong>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {t('Imeundwa na', 'Created by')} {po.createdByName} · {formatDateTime(po.createdAt)}
                    </div>
                  </div>

                  <div className="text-right space-y-1">
                    <div className="font-mono font-bold text-sm text-royal-950 tabular-nums">
                      {t('Jumla:', 'Total:')} {formatTzs(po.totalCostTzs)}
                    </div>
                    <div className="text-[11px] text-slate-600 tabular-nums">
                      {t('Imepokelewa:', 'Received:')} {formatTzs(po.receivedValueTzs)}
                    </div>
                    {canManage && po.status !== 'RECEIVED' && po.status !== 'CANCELLED' && (
                      <button
                        type="button"
                        onClick={() => openReceiveModal(po)}
                        className="mt-1 min-h-[36px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <PackageCheck className="w-3.5 h-3.5" />
                        <span>{t('Pokea Mzigo', 'Receive Goods')}</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="border-t border-slate-100 pt-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                  {po.items.map((it) => (
                    <div
                      key={it.id}
                      className="bg-slate-50 rounded-lg px-3 py-2 flex items-center justify-between"
                    >
                      <div className="min-w-0 pr-2">
                        <div className="font-medium text-royal-950 truncate">{it.productName}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {formatTzs(it.unitCostTzs)} / {t('kipimo', 'unit')}
                        </div>
                      </div>
                      <span className="font-mono font-bold text-xs tabular-nums shrink-0">
                        {it.receivedQty}/{it.orderedQty}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'SUPPLIERS' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {bizSuppliers.map((s) => (
            <div key={s.id} className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-display font-bold text-sm text-royal-950">{s.name}</h3>
                  <div className="text-xs text-slate-600">
                    {s.contactPerson} · {s.phone}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] text-slate-500">{t('Deni Linalodaiwa', 'Balance Owed')}</div>
                  <div className="font-mono font-bold text-sm text-amber-800 tabular-nums">
                    {formatTzs(s.balanceOwedTzs)}
                  </div>
                </div>
              </div>
              <div className="text-xs text-slate-500">{s.address}</div>
              {s.notes && <div className="text-[11px] text-slate-500 italic">{s.notes}</div>}
            </div>
          ))}
        </div>
      )}

      {tab === 'PAYMENTS' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase text-slate-500">
                <th className="py-3 px-4">{t('Tarehe', 'Date')}</th>
                <th className="py-3 px-4">{t('Msambazaji', 'Supplier')}</th>
                <th className="py-3 px-4">{t('Njia & Kumb', 'Method & Ref')}</th>
                <th className="py-3 px-4 text-right">{t('Kiasi', 'Amount')}</th>
                <th className="py-3 px-4">{t('Ilirekodiwa Na', 'Recorded By')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {bizPayments.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    {t('Hakuna malipo ya wasambazaji yaliyorekodiwa bado.', 'No supplier payments recorded yet.')}
                  </td>
                </tr>
              ) : (
                bizPayments.map((sp) => (
                  <tr key={sp.id}>
                    <td className="py-3 px-4 text-slate-500">{formatDateTime(sp.createdAt)}</td>
                    <td className="py-3 px-4 font-semibold text-royal-950">{sp.supplierName}</td>
                    <td className="py-3 px-4">
                      {sp.method} · <span className="font-mono">{sp.reference}</span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-emerald-700 tabular-nums">
                      {formatTzs(sp.amountTzs)}
                    </td>
                    <td className="py-3 px-4 text-slate-600">{sp.recordedByName}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* New Supplier Modal */}
      {showSupplierModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateSupplier}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-6 space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950">{t('Ongeza Msambazaji', 'Add Supplier')}</h2>
              <button type="button" onClick={() => setShowSupplierModal(false)} className="cursor-pointer">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <input
              type="text"
              required
              placeholder={t('Jina la Kampuni *', 'Supplier Company Name *')}
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="text"
                placeholder={t('Mtu wa Mawasiliano', 'Contact Person')}
                value={supContact}
                onChange={(e) => setSupContact(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
              />
              <input
                type="text"
                placeholder={t('Simu', 'Phone')}
                value={supPhone}
                onChange={(e) => setSupPhone(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
              />
            </div>
            <input
              type="email"
              placeholder={t('Barua pepe', 'Email')}
              value={supEmail}
              onChange={(e) => setSupEmail(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
            />
            <input
              type="text"
              placeholder={t('Anuani', 'Physical Address')}
              value={supAddress}
              onChange={(e) => setSupAddress(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
            />
            <input
              type="text"
              placeholder={t('Masharti ya malipo / maelezo', 'Payment terms / notes')}
              value={supNotes}
              onChange={(e) => setSupNotes(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowSupplierModal(false)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {submitting ? t('Inahifadhi...', 'Saving...') : t('Hifadhi Msambazaji', 'Save Supplier')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create PO Modal */}
      {showPoModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreatePo}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950">{t('Unda Oda ya Manunuzi', 'Create Purchase Order')}</h2>
              <button type="button" onClick={() => setShowPoModal(false)} className="cursor-pointer">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{t('Duka Linalopokea', 'Receiving Store')}</label>
                <select
                  value={poBranchId}
                  onChange={(e) => setPoBranchId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs bg-white"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{t('Msambazaji', 'Supplier')}</label>
                <select
                  value={poSupplierId}
                  onChange={(e) => setPoSupplierId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs bg-white"
                >
                  {bizSuppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                placeholder={t('Kumb ya Ankara / Nukuu', 'Supplier Invoice / Quote Ref')}
                value={poInvoiceRef}
                onChange={(e) => setPoInvoiceRef(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs font-mono"
              />
              <input
                type="text"
                placeholder={t('Maelezo ya Oda', 'PO Notes')}
                value={poNotes}
                onChange={(e) => setPoNotes(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-royal-950">{t('Bidhaa za Oda', 'Order Items')}</span>
                <button
                  type="button"
                  onClick={() => {
                    const opt = poProductOptions[0];
                    if (opt) {
                      setPoItems((prev) => [
                        ...prev,
                        {
                          productId: opt.productId,
                          variantId: opt.variantId,
                          orderedQty: 10,
                          unitCostTzs: opt.costTzs,
                        },
                      ]);
                    }
                  }}
                  className="text-xs font-semibold text-royal-800 cursor-pointer"
                >
                  {t('+ Ongeza Mstari', '+ Add Line')}
                </button>
              </div>

              {poItems.map((it, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center bg-slate-50 p-2 rounded-xl">
                  <select
                    value={`${it.productId}::${it.variantId ?? 'null'}`}
                    onChange={(e) => {
                      const opt = poProductOptions.find((o) => o.key === e.target.value);
                      if (!opt) return;
                      setPoItems((prev) =>
                        prev.map((row, i) =>
                          i === idx
                            ? {
                                ...row,
                                productId: opt.productId,
                                variantId: opt.variantId,
                                unitCostTzs: opt.costTzs,
                              }
                            : row
                        )
                      );
                    }}
                    className="col-span-6 h-9 px-2 rounded-lg border border-slate-200 text-xs bg-white"
                  >
                    {poProductOptions.map((o) => (
                      <option key={o.key} value={o.key}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    value={it.orderedQty}
                    onChange={(e) =>
                      setPoItems((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, orderedQty: Number(e.target.value) } : row
                        )
                      )
                    }
                    className="col-span-2 h-9 px-2 rounded-lg border border-slate-200 text-xs font-mono"
                  />
                  <input
                    type="number"
                    min={0}
                    value={it.unitCostTzs}
                    onChange={(e) =>
                      setPoItems((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, unitCostTzs: Number(e.target.value) } : row
                        )
                      )
                    }
                    className="col-span-3 h-9 px-2 rounded-lg border border-slate-200 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setPoItems((prev) => prev.filter((_, i) => i !== idx))}
                    className="col-span-1 text-red-600 flex justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex justify-between items-center pt-2 border-t border-slate-100">
              <span className="font-mono font-bold text-sm text-royal-950">
                {t('Jumla:', 'Total:')}{' '}
                {formatTzs(
                  poItems.reduce((acc, it) => acc + it.orderedQty * it.unitCostTzs, 0)
                )}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowPoModal(false)}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
                >
                  {t('Ghairi', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {submitting ? t('Inatuma...', 'Submitting...') : t('Wasilisha Oda', 'Submit PO')}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Receive PO Modal */}
      {receivingPo && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmReceive}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950">
                {t('Pokea Mzigo', 'Receive Goods')} · {receivingPo.poNumber}
              </h2>
              <button type="button" onClick={() => setReceivingPo(null)} className="cursor-pointer">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('Kumb ya Ankara / Delivery Note', 'Supplier Invoice / Delivery Note Ref')}
              </label>
              <input
                type="text"
                value={recvInvoiceRef}
                onChange={(e) => setRecvInvoiceRef(e.target.value)}
                placeholder={t('mf., INV-88321', 'e.g., INV-88321')}
                className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs font-mono"
              />
            </div>
            <div className="space-y-2">
              {receivingPo.items.map((li) => {
                const remaining = li.orderedQty - li.receivedQty;
                return (
                  <div
                    key={li.id}
                    className="grid grid-cols-12 gap-2 items-center bg-slate-50 p-2.5 rounded-xl text-xs"
                  >
                    <div className="col-span-6">
                      <div className="font-semibold text-royal-950">{li.productName}</div>
                      <div className="text-[11px] text-slate-500">
                        {t(`Zilizobaki: ${remaining} kati ya ${li.orderedQty}`, `Remaining: ${remaining} of ${li.orderedQty}`)}
                      </div>
                    </div>
                    <div className="col-span-3">
                      <label className="block text-[10px] text-slate-500">{t('Idadi Pokelewa', 'Receive Qty')}</label>
                      <input
                        type="number"
                        min={0}
                        max={remaining}
                        disabled={remaining <= 0}
                        value={recvQuantities[li.id] ?? '0'}
                        onChange={(e) =>
                          setRecvQuantities((prev) => ({ ...prev, [li.id]: e.target.value }))
                        }
                        className="w-full h-9 px-2 rounded-lg border border-slate-200 font-mono"
                      />
                    </div>
                    <div className="col-span-3">
                      <label className="block text-[10px] text-slate-500">{t('Bei Kimoja', 'Unit Cost')}</label>
                      <input
                        type="number"
                        min={0}
                        disabled={remaining <= 0}
                        value={recvCosts[li.id] ?? String(li.unitCostTzs)}
                        onChange={(e) =>
                          setRecvCosts((prev) => ({ ...prev, [li.id]: e.target.value }))
                        }
                        className="w-full h-9 px-2 rounded-lg border border-slate-200 font-mono"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReceivingPo(null)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-xl bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{submitting ? t('Inapokea...', 'Receiving...') : t('Thibitisha & Sasisha Stoki', 'Confirm Receipt & Update Stock')}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Record Supplier Payment Modal */}
      {showPayModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleRecordPayment}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-6 space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950">
                {t('Rekodi Malipo ya Msambazaji', 'Record Supplier Payment')}
              </h2>
              <button type="button" onClick={() => setShowPayModal(false)} className="cursor-pointer">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <select
              value={paySupplierId}
              onChange={(e) => setPaySupplierId(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs bg-white"
            >
              {bizSuppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({t('Deni:', 'Owed:')} {formatTzs(s.balanceOwedTzs)})
                </option>
              ))}
            </select>
            <select
              value={payPoId}
              onChange={(e) => setPayPoId(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs bg-white"
            >
              <option value="">{t('Malipo ya Akaunti ya Jumla', 'General Account Payment')}</option>
              {bizPos
                .filter((po) => po.supplierId === paySupplierId)
                .map((po) => (
                  <option key={po.id} value={po.id}>
                    {po.poNumber} ({formatTzs(po.receivedValueTzs)})
                  </option>
                ))}
            </select>
            <input
              type="number"
              min={1}
              required
              placeholder={t('Kiasi Kilicholipwa (TZS) *', 'Amount Paid (TZS) *')}
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <select
                value={payMethod}
                onChange={(e) =>
                  setPayMethod(e.target.value as 'CASH' | 'BANK' | 'MOBILE_MONEY')
                }
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs bg-white"
              >
                <option value="BANK">{t('Benki', 'Bank Transfer')}</option>
                <option value="MOBILE_MONEY">{t('Fedha za Simu', 'Mobile Money')}</option>
                <option value="CASH">{t('Taslimu ya Biashara', 'Business Cash')}</option>
              </select>
              <input
                type="text"
                placeholder={t('Kumb ya Malipo', 'Payment Ref')}
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs font-mono"
              />
            </div>
            <input
              type="text"
              placeholder={t('Maelezo', 'Notes')}
              value={payNotes}
              onChange={(e) => setPayNotes(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-slate-200 text-xs"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowPayModal(false)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {submitting ? t('Inarekodi...', 'Recording...') : t('Rekodi Malipo', 'Record Payment')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
