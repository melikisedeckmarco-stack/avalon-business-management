import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SuccessNoticeBanner } from '../SuccessNoticeBanner';
import {
  AvalonSmartCalculatorModal,
  type SmartCalcTab,
} from '../AvalonSmartCalculatorModal';
import {
  AlertTriangle,
  Calculator,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  FileText,
  Mail,
  MessageCircle,
  Minus,
  PauseCircle,
  Plus,
  Printer,
  RotateCcw,
  ScanBarcode,
  Search,
  Share2,
  ShoppingCart,
  Smartphone,
  Trash2,
  UserCheck,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  Business,
  BusinessAppState,
  BusinessBranch,
  PaymentMethodPos,
  PosPaymentSplit,
  PosSale,
  PosSaleLineModifier,
  Product,
  ProductVariant,
  QueuedPosSalePayload,
} from '../../businessTypes.ts';
import type { UserAccount } from '../../types.ts';
import { useLanguage } from '../../i18n';
import {
  formatDateTime,
  formatTzs,
} from '../../utils/formatters.ts';
import {
  resolveEffectiveProductPrices,
  type PriceTier,
} from '../../utils/pricing.ts';
import {
  loadUiSubState,
  removeUiSubState,
  saveUiSubState,
} from '../../utils/storage.ts';
import {
  classifyProductExpiry,
  getTodayEatIsoDate,
} from '../../utils/posStorage.ts';
import type {
  DirectMessagePayload,
  DirectMessageResult,
} from '../../utils/messagingClient.ts';
import {
  printPosSaleThermalReceipt,
  type ThermalPaperWidth,
} from '../../utils/thermalReceipt.ts';
import { AvalonOfficialSeal } from '../AvalonOfficialSeal.tsx';
import {
  generatePosReceiptMedia,
  shareReceiptFileOrDownload,
  triggerDownloadBlob,
} from '../../utils/receiptMedia.ts';
import { SmsPaymentPasteBox } from './SmsPaymentPasteBox.tsx';

interface CartLine {
  key: string;
  product: Product;
  variant: ProductVariant | null;
  modifiers: PosSaleLineModifier[];
  quantity: number;
  discountType: 'NONE' | 'PERCENT' | 'FIXED';
  discountValue: number;
  serviceStaffUserId?: string | null;
  staffCommissionPct?: number;
}

interface PosTerminalViewProps {
  user: UserAccount;
  business: Business;
  branches: BusinessBranch[];
  activeBranchId: string;
  onSelectBranch: (id: string) => void;
  state: BusinessAppState;
  offlinePosSales: QueuedPosSalePayload[];
  isOffline: boolean;
  onCompleteOrHoldSale: (payload: {
    mode: 'COMPLETE' | 'HOLD';
    heldSaleId?: string;
    businessId: string;
    branchId: string;
    terminalId?: string | null;
    shiftId: string | null;
    customerId: string | null;
    ticketName: string;
    priceTier?: PriceTier;
    items: Array<{
      productId: string;
      variantId: string | null;
      quantity: number;
      modifiers: PosSaleLineModifier[];
      discountType: 'NONE' | 'PERCENT' | 'FIXED';
      discountValue: number;
      serviceStaffUserId?: string | null;
      staffCommissionPct?: number;
    }>;
    receiptDiscountType: 'NONE' | 'PERCENT' | 'FIXED';
    receiptDiscountValue: number;
    payments: PosPaymentSplit[];
    notes: string;
    customerPhone?: string;
    deferAutoWhatsappToClient?: boolean;
  }) => Promise<{
    ok: boolean;
    error?: string;
    sale?: PosSale;
    queued?: boolean;
    promoSpinToken?: { promoCode: string; tokenAmountTzs: number } | null;
    autoReceiptQueued?: boolean;
    autoReceiptChannel?: string | null;
    autoWhatsappPending?: boolean;
  }>;
  onCancelHeldTicket: (saleId: string, reason: string) => Promise<{ ok: boolean; error?: string }>;
  onRefundSale: (
    saleId: string,
    payload: {
      reason: string;
      restockItems: boolean;
      refundMethod: 'CASH' | 'BANK' | 'MOBILE_MONEY' | 'CREDIT';
      items: Array<{ lineItemId: string; quantity: number }>;
    }
  ) => Promise<{ ok: boolean; error?: string; sale?: PosSale }>;
  onRetryOfflineSale?: (saleQueueId: string) => Promise<{ ok: boolean; error?: string }>;
  onSendDirectMessage?: (payload: DirectMessagePayload) => Promise<DirectMessageResult>;
}

interface QtyInputProps {
  value: number;
  unit: string;
  onCommit: (nextQty: number) => void;
}

const QtyInput: React.FC<QtyInputProps> = ({ value, unit, onCommit }) => {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(String(value));
    }
  }, [value, focused]);

  return (
    <input
      type="number"
      step="any"
      min={0.01}
      aria-label={`Quantity (${unit})`}
      value={focused ? draft : String(value)}
      onFocus={() => {
        setFocused(true);
        setDraft(String(value));
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > 0) {
          onCommit(Number(parsed.toFixed(4)));
        }
      }}
      onBlur={() => {
        setFocused(false);
        const parsed = Number(draft);
        if (Number.isFinite(parsed) && parsed > 0) {
          const rounded = Number(parsed.toFixed(4));
          onCommit(rounded);
          setDraft(String(rounded));
        } else {
          setDraft(String(value));
        }
      }}
      className="w-20 h-10 px-2 rounded-xl border-2 border-slate-300 text-center font-mono font-bold tabular-nums text-sm text-royal-950 bg-white focus:outline-none focus:ring-2 focus:ring-royal-700 shadow-xs"
    />
  );
};

export const PosTerminalView: React.FC<PosTerminalViewProps> = ({
  user,
  business,
  branches,
  activeBranchId,
  onSelectBranch,
  state,
  offlinePosSales,
  isOffline,
  onCompleteOrHoldSale,
  onCancelHeldTicket,
  onRefundSale,
  onRetryOfflineSale,
  onSendDirectMessage,
}) => {
  const { t } = useLanguage();
  const effectiveBranchId =
    activeBranchId !== 'ALL' && branches.some((b) => b.id === activeBranchId)
      ? activeBranchId
      : branches[0]?.id || '';

  const activeBranch = branches.find((b) => b.id === effectiveBranchId);
  const branchTerminals = useMemo(
    () =>
      (state.terminals || []).filter(
        (t) =>
          t.businessId === business.id &&
          t.branchId === effectiveBranchId &&
          t.status === 'ACTIVE'
      ),
    [state.terminals, business.id, effectiveBranchId]
  );
  const posUiKey = `pos_ui:${user.id}:${business.id}:${effectiveBranchId || 'none'}`;
  const posDraftKey = `pos_draft:${user.id}:${business.id}:${effectiveBranchId || 'none'}`;

  const [selectedTerminalId, setSelectedTerminalId] = useState<string>(() => {
    const saved = loadUiSubState<{ selectedTerminalId?: string }>(posUiKey, {});
    return saved.selectedTerminalId || '';
  });
  useEffect(() => {
    if (branchTerminals.length === 0) {
      setSelectedTerminalId('');
      return;
    }
    setSelectedTerminalId((prev) => {
      if (prev && branchTerminals.some((t) => t.id === prev)) return prev;
      const saved = loadUiSubState<{ selectedTerminalId?: string }>(posUiKey, {});
      if (
        saved.selectedTerminalId &&
        branchTerminals.some((t) => t.id === saved.selectedTerminalId)
      ) {
        return saved.selectedTerminalId;
      }
      const assigned = user.assignedTerminalIds?.find((id) =>
        branchTerminals.some((t) => t.id === id)
      );
      return assigned || branchTerminals[0].id;
    });
  }, [branchTerminals, user.assignedTerminalIds, posUiKey]);

  const openShift = state.shifts.find(
    (s) =>
      s.branchId === effectiveBranchId &&
      s.status === 'OPEN' &&
      (selectedTerminalId ? s.terminalId === selectedTerminalId || !s.terminalId : true)
  );

  const [tab, setTab] = useState<'REGISTER' | 'TICKETS' | 'HISTORY'>(() => {
    const saved = loadUiSubState<{ tab?: string }>(posUiKey, {});
    return saved.tab === 'TICKETS' || saved.tab === 'HISTORY' ? saved.tab : 'REGISTER';
  });
  const [search, setSearch] = useState('');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(() => {
    const saved = loadUiSubState<{ selectedCategoryId?: string }>(posUiKey, {});
    return saved.selectedCategoryId || 'ALL';
  });
  const [priceTier, setPriceTier] = useState<PriceTier>('RETAIL');

  type PosDraftPayload = {
    cart: CartLine[];
    resumedHeldSaleId?: string;
    ticketName: string;
    customerId: string;
    walkInCustomerPhone: string;
    receiptDiscountType: 'NONE' | 'PERCENT' | 'FIXED';
    receiptDiscountValue: number;
    notes: string;
  };
  const initialDraft = loadUiSubState<Partial<PosDraftPayload>>(posDraftKey, {});
  const [cart, setCart] = useState<CartLine[]>(() =>
    Array.isArray(initialDraft.cart) ? initialDraft.cart : []
  );
  const [resumedHeldSaleId, setResumedHeldSaleId] = useState<string | undefined>(
    initialDraft.resumedHeldSaleId
  );
  const [ticketName, setTicketName] = useState(() => initialDraft.ticketName || '');
  const [customerId, setCustomerId] = useState<string>(() => initialDraft.customerId || '');
  const [walkInCustomerPhone, setWalkInCustomerPhone] = useState(
    () => initialDraft.walkInCustomerPhone || ''
  );
  const [receiptDiscountType, setReceiptDiscountType] = useState<'NONE' | 'PERCENT' | 'FIXED'>(
    () =>
      initialDraft.receiptDiscountType === 'PERCENT' ||
      initialDraft.receiptDiscountType === 'FIXED'
        ? initialDraft.receiptDiscountType
        : 'NONE'
  );
  const [receiptDiscountValue, setReceiptDiscountValue] = useState<number>(
    () => (typeof initialDraft.receiptDiscountValue === 'number' ? initialDraft.receiptDiscountValue : 0)
  );
  const [notes, setNotes] = useState(() => initialDraft.notes || '');

  // Reload POS UI preferences & branch cart draft if shop or branch changes
  const prevPosScopeRef = useRef<string>(`${business.id}:${effectiveBranchId || 'none'}`);
  useEffect(() => {
    const scope = `${business.id}:${effectiveBranchId || 'none'}`;
    if (prevPosScopeRef.current === scope) return;
    prevPosScopeRef.current = scope;
    const savedUi = loadUiSubState<{
      tab?: string;
      selectedCategoryId?: string;
      selectedTerminalId?: string;
    }>(posUiKey, {});
    setTab(savedUi.tab === 'TICKETS' || savedUi.tab === 'HISTORY' ? savedUi.tab : 'REGISTER');
    setSelectedCategoryId(savedUi.selectedCategoryId || 'ALL');
    if (savedUi.selectedTerminalId) {
      setSelectedTerminalId(savedUi.selectedTerminalId);
    }
    const draft = loadUiSubState<Partial<PosDraftPayload>>(posDraftKey, {});
    setCart(Array.isArray(draft.cart) ? draft.cart : []);
    setResumedHeldSaleId(draft.resumedHeldSaleId);
    setTicketName(draft.ticketName || '');
    setCustomerId(draft.customerId || '');
    setWalkInCustomerPhone(draft.walkInCustomerPhone || '');
    setReceiptDiscountType(
      draft.receiptDiscountType === 'PERCENT' || draft.receiptDiscountType === 'FIXED'
        ? draft.receiptDiscountType
        : 'NONE'
    );
    setReceiptDiscountValue(
      typeof draft.receiptDiscountValue === 'number' ? draft.receiptDiscountValue : 0
    );
    setNotes(draft.notes || '');
  }, [business.id, effectiveBranchId, posUiKey, posDraftKey]);

  useEffect(() => {
    saveUiSubState(posUiKey, {
      tab,
      selectedCategoryId,
      selectedTerminalId,
    });
  }, [posUiKey, tab, selectedCategoryId, selectedTerminalId]);

  useEffect(() => {
    if (
      cart.length === 0 &&
      !resumedHeldSaleId &&
      !ticketName &&
      !customerId &&
      !walkInCustomerPhone &&
      receiptDiscountType === 'NONE' &&
      receiptDiscountValue === 0 &&
      !notes
    ) {
      removeUiSubState(posDraftKey);
      return;
    }
    saveUiSubState<PosDraftPayload>(posDraftKey, {
      cart,
      resumedHeldSaleId,
      ticketName,
      customerId,
      walkInCustomerPhone,
      receiptDiscountType,
      receiptDiscountValue,
      notes,
    });
  }, [
    posDraftKey,
    cart,
    resumedHeldSaleId,
    ticketName,
    customerId,
    walkInCustomerPhone,
    receiptDiscountType,
    receiptDiscountValue,
    notes,
  ]);

  // Variant / modifier selection modal
  const [pickerProduct, setPickerProduct] = useState<Product | null>(null);
  const [pickerVariantId, setPickerVariantId] = useState<string | null>(null);
  const [pickerModifiers, setPickerModifiers] = useState<string[]>([]);

  // Dose & Quick Quantity Calculator Modal (DLDM/Pharmacy & All Retail Stores)
  const [doseModal, setDoseModal] = useState<{
    product: Product;
    variant: ProductVariant | null;
    modifiers: PosSaleLineModifier[];
    lineKey?: string;
    unitPrice: number;
    initialQty: number;
  } | null>(null);
  const [doseMode, setDoseMode] = useState<'BY_QTY' | 'BY_AMOUNT'>('BY_QTY');
  const [doseQtyInput, setDoseQtyInput] = useState('10');
  const [doseAmountInput, setDoseAmountInput] = useState('1000');

  // Checkout Split Payment Modal
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [paymentSplits, setPaymentSplits] = useState<PosPaymentSplit[]>([
    { method: 'CASH', amountTzs: 0 },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Camera Barcode Scanner Modal
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // Receipt Print/Share Modal & Optional Customer Contact
  const [receiptModalSale, setReceiptModalSale] = useState<PosSale | null>(null);
  const [receiptPromoToken, setReceiptPromoToken] = useState<{
    promoCode: string;
    tokenAmountTzs: number;
  } | null>(null);
  const [copiedReceipt, setCopiedReceipt] = useState(false);
  const [receiptCustomerPhone, setReceiptCustomerPhone] = useState('');
  const [receiptCustomerEmail, setReceiptCustomerEmail] = useState('');
  const [receiptIncludeThankYou, setReceiptIncludeThankYou] = useState(true);
  const [sendingReceiptChannel, setSendingReceiptChannel] = useState<string | null>(null);
  const [receiptSendNotice, setReceiptSendNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [thermalWidth, setThermalWidth] = useState<ThermalPaperWidth>(80);
  const [exportingReceiptMedia, setExportingReceiptMedia] = useState(false);

  // Refund Modal
  const [refundTarget, setRefundTarget] = useState<PosSale | null>(null);
  const [refundQtys, setRefundQtys] = useState<Record<string, number>>({});
  const [refundReason, setRefundReason] = useState('');
  const [refundRestock, setRefundRestock] = useState(true);
  const [refundMethod, setRefundMethod] = useState<'CASH' | 'BANK' | 'MOBILE_MONEY' | 'CREDIT'>('CASH');

  // Mobile cart toggle
  const [mobileCartOpen, setMobileCartOpen] = useState(false);

  // Global Pro Business Calculator (Items/Equipment, VAT, Margins & Change)
  const [proCalcTab, setProCalcTab] = useState<SmartCalcTab | null>(null);

  useEffect(() => {
    const anyModalOpen = Boolean(
      receiptModalSale || checkoutOpen || doseModal || pickerProduct || scannerOpen || refundTarget
    );
    if (!anyModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (receiptModalSale) setReceiptModalSale(null);
      else if (refundTarget) setRefundTarget(null);
      else if (scannerOpen) setScannerOpen(false);
      else if (checkoutOpen) setCheckoutOpen(false);
      else if (doseModal) setDoseModal(null);
      else if (pickerProduct) setPickerProduct(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [receiptModalSale, checkoutOpen, doseModal, pickerProduct, scannerOpen, refundTarget]);

  const canRefund =
    user.role === 'OWNER' ||
    user.role === 'BUSINESS_MANAGER' ||
    user.role === 'MANAGER' ||
    Boolean(user.permissions?.canProcessRefunds);

  const canApplyDiscounts =
    user.role === 'OWNER' ||
    user.role === 'BUSINESS_MANAGER' ||
    user.role === 'MANAGER' ||
    Boolean(user.permissions?.canApplyDiscounts);

  const bizCategories = useMemo(
    () =>
      state.categories.filter(
        (c) => c.businessId === business.id && !c.archived
      ),
    [state.categories, business.id]
  );

  const bizProducts = useMemo(
    () =>
      state.products.filter(
        (p) => p.businessId === business.id && !p.archived
      ),
    [state.products, business.id]
  );

  const bizCustomers = useMemo(
    () => state.customers.filter((c) => c.businessId === business.id),
    [state.customers, business.id]
  );

  const bizServiceStaff = useMemo(() => {
    const active = state.employees.filter(
      (e) => e.businessId === business.id && e.active
    );
    const list: Array<{ id: string; name: string; roleLabel: string }> = active.map((e) => ({
      id: e.id,
      name: e.name,
      roleLabel: e.role || 'Staff',
    }));
    if (!list.some((s) => s.id === user.id)) {
      list.push({ id: user.id, name: user.name, roleLabel: user.role });
    }
    return list;
  }, [state.employees, business.id, user.id, user.name, user.role]);

  const todayEatStr = getTodayEatIsoDate();

  const expiryAlertsSummary = useMemo(() => {
    let expiredCount = 0;
    let expiringCount = 0;
    for (const p of bizProducts) {
      const cls = classifyProductExpiry(p.expiryDate, p.expiryAlertDays, todayEatStr);
      if (cls.status === 'EXPIRED') expiredCount += 1;
      else if (cls.status === 'EXPIRING') expiringCount += 1;
    }
    return { expiredCount, expiringCount };
  }, [bizProducts, todayEatStr]);

  const selectedCustomer = bizCustomers.find((c) => c.id === customerId) || null;

  useEffect(() => {
    if (selectedCustomer) {
      setReceiptCustomerPhone(selectedCustomer.phone || '');
      setReceiptCustomerEmail(selectedCustomer.email || '');
    }
  }, [selectedCustomer]);

  useEffect(() => {
    if (!receiptModalSale) return;
    const cust = receiptModalSale.customerId
      ? bizCustomers.find((c) => c.id === receiptModalSale.customerId)
      : undefined;
    setReceiptCustomerPhone(cust?.phone || '');
    setReceiptCustomerEmail(cust?.email || '');
    setReceiptSendNotice(null);
  }, [receiptModalSale, bizCustomers]);

  const getExactBranchQty = (productId: string, variantId: string | null): number => {
    const exact = state.inventory.find(
      (i) =>
        i.branchId === effectiveBranchId &&
        i.productId === productId &&
        (i.variantId || null) === variantId
    );
    return exact ? exact.quantityOnHand : 0;
  };

  const getOtherBranchesQty = (productId: string): number =>
    state.inventory
      .filter((i) => i.branchId !== effectiveBranchId && i.productId === productId)
      .reduce((sum, i) => sum + i.quantityOnHand, 0);

  const getOtherBranchesLabel = (productId: string): string => {
    const totals = new Map<string, number>();
    for (const inv of state.inventory) {
      if (inv.branchId === effectiveBranchId || inv.productId !== productId) continue;
      if (inv.quantityOnHand <= 0) continue;
      totals.set(inv.branchId, Number(((totals.get(inv.branchId) || 0) + inv.quantityOnHand).toFixed(4)));
    }
    if (totals.size === 0) return '';
    return Array.from(totals.entries())
      .map(([bId, qty]) => {
        const brName =
          state.branches.find((b) => b.id === bId)?.name || bId;
        return `${brName}: ${qty}`;
      })
      .join(' · ');
  };

  const posStockSummary = useMemo(() => {
    const tracked = bizProducts.filter((p) => p.trackStock);
    let inStockCount = 0;
    let totalThisBranchRows = 0;
    let totalOtherBranchQty = 0;
    const bizProductIds = new Set(tracked.map((p) => p.id));

    const branchQtyByProd = new Map<string, number>();
    for (const inv of state.inventory) {
      if (!bizProductIds.has(inv.productId)) continue;
      if (inv.branchId === effectiveBranchId) {
        totalThisBranchRows += 1;
        branchQtyByProd.set(
          inv.productId,
          (branchQtyByProd.get(inv.productId) || 0) + inv.quantityOnHand
        );
      } else if (inv.quantityOnHand > 0) {
        totalOtherBranchQty += inv.quantityOnHand;
      }
    }
    for (const p of tracked) {
      if ((branchQtyByProd.get(p.id) || 0) > 0) inStockCount += 1;
    }
    const otherBranchesWithStock = Array.from(
      new Set(
        state.inventory
          .filter(
            (i) =>
              i.businessId === business.id &&
              i.branchId !== effectiveBranchId &&
              i.quantityOnHand > 0
          )
          .map((i) => state.branches.find((b) => b.id === i.branchId)?.name || i.branchId)
      )
    );
    return {
      trackedCount: tracked.length,
      inStockCount,
      outCount: tracked.length - inStockCount,
      totalThisBranchRows,
      totalOtherBranchQty: Number(totalOtherBranchQty.toFixed(4)),
      otherBranchesWithStock,
      allBizInventoryRows: state.inventory.filter((i) => i.businessId === business.id).length,
    };
  }, [bizProducts, state.inventory, state.branches, effectiveBranchId, business.id]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bizProducts.filter((p) => {
      if (selectedCategoryId !== 'ALL' && p.categoryId !== selectedCategoryId) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q)
      );
    });
  }, [bizProducts, selectedCategoryId, search]);

  const cartQtyMaps = useMemo(() => {
    const byProduct: Record<string, number> = {};
    const byVariant: Record<string, number> = {};
    for (const line of cart) {
      byProduct[line.product.id] = Number(
        ((byProduct[line.product.id] || 0) + line.quantity).toFixed(4)
      );
      if (line.variant) {
        const vk = `${line.product.id}__${line.variant.id}`;
        byVariant[vk] = Number(((byVariant[vk] || 0) + line.quantity).toFixed(4));
      }
    }
    return { byProduct, byVariant };
  }, [cart]);

  const getProductOnHandQty = (product: Product): number | null => {
    if (!product.trackStock) return null;
    // Sum ALL inventory rows for this product in the active branch (both variant-specific
    // and pooled variantId: null rows from AI Auto-Catalog, CSV import, or Owner edits).
    return Number(
      state.inventory
        .filter((i) => i.branchId === effectiveBranchId && i.productId === product.id)
        .reduce((sum, i) => sum + i.quantityOnHand, 0)
        .toFixed(4)
    );
  };

  const getVariantTotalSellableQty = (
    product: Product,
    variant: ProductVariant | null,
    excludeLineKey?: string
  ): number => {
    if (!variant) {
      const totalOnHand = state.inventory
        .filter((i) => i.branchId === effectiveBranchId && i.productId === product.id)
        .reduce((sum, i) => sum + i.quantityOnHand, 0);
      const otherInCart = cart
        .filter((c) => c.key !== excludeLineKey && c.product.id === product.id)
        .reduce((sum, c) => sum + c.quantity, 0);
      return Number((totalOnHand - otherInCart).toFixed(4));
    }

    const ownOnHand = getExactBranchQty(product.id, variant.id);
    const pooledOnHand = Math.max(0, getExactBranchQty(product.id, null));
    const qtyByVar: Record<string, number> = {};
    for (const c of cart) {
      if (c.key === excludeLineKey || c.product.id !== product.id) continue;
      const vk = c.variant ? c.variant.id : '__POOL__';
      qtyByVar[vk] = Number(((qtyByVar[vk] || 0) + c.quantity).toFixed(4));
    }
    const ownInCart = qtyByVar[variant.id] || 0;
    let pooledUsedByOthers = 0;
    for (const [vk, qty] of Object.entries(qtyByVar)) {
      if (vk === variant.id) continue;
      if (vk === '__POOL__') {
        pooledUsedByOthers += qty;
      } else {
        const otherOwn = Math.max(0, getExactBranchQty(product.id, vk));
        pooledUsedByOthers += Math.max(0, qty - otherOwn);
      }
    }
    const pooledAvailable = Math.max(0, pooledOnHand - pooledUsedByOthers);
    return Number((ownOnHand + pooledAvailable - ownInCart).toFixed(4));
  };

  const getAvailableAfterCart = (product: Product, variant: ProductVariant | null): number | null => {
    if (!product.trackStock) return null;
    return getVariantTotalSellableQty(product, variant);
  };

  const addProductToCart = (
    product: Product,
    variant: ProductVariant | null,
    modifiers: PosSaleLineModifier[],
    quantityToAdd: number = 1
  ): boolean => {
    const expCheck = classifyProductExpiry(product.expiryDate, product.expiryAlertDays, todayEatStr);
    if (expCheck.status === 'EXPIRED') {
      setFeedback({
        type: 'err',
        text: t(
          `Hairuhusiwi kuuza "${product.name}" — muda wa matumizi uliisha tarehe ${product.expiryDate}. Rekebisha stoo au tarehe kwanza.`,
          `Sale blocked: "${product.name}" expired on ${product.expiryDate}. Adjust stock or expiry date first.`
        ),
      });
      return false;
    }

    if (product.trackStock && !business.allowNegativeStock) {
      const available = getAvailableAfterCart(product, variant) ?? 0;
      if (available <= 0) {
        setFeedback({
          type: 'err',
          text: t(
            `Stoki ya ${product.name} imeisha kwenye tawi hili (zote ziko kwenye tiketi au stoo ni 0).`,
            `No remaining stock for ${product.name} in this branch.`
          ),
        });
        return false;
      }
      if (quantityToAdd > available + 1e-6) {
        setFeedback({
          type: 'err',
          text: t(
            `Stoki iliyobaki ya ${product.name} ni ${available} ${product.unitOfMeasure} pekee.`,
            `Only ${available} ${product.unitOfMeasure} remaining in stock for ${product.name}.`
          ),
        });
        return false;
      }
    }

    const modKey = modifiers
      .map((m) => m.id)
      .sort()
      .join(',');
    const lineKey = `${product.id}__${variant?.id || 'DEFAULT'}__${modKey}`;
    setCart((prev) => {
      const existing = prev.find((c) => c.key === lineKey);
      if (existing) {
        return prev.map((c) =>
          c.key === lineKey
            ? { ...c, quantity: Number((c.quantity + quantityToAdd).toFixed(4)) }
            : c
        );
      }
      return [
        ...prev,
        {
          key: lineKey,
          product,
          variant,
          modifiers,
          quantity: quantityToAdd,
          discountType: 'NONE',
          discountValue: 0,
          serviceStaffUserId: null,
          staffCommissionPct: Math.max(0, Math.min(80, Number(product.staffCommissionPct || 0))),
        },
      ];
    });
    setFeedback(null);
    return true;
  };

  const openDoseModalForProduct = (product: Product) => {
    const variant = product.variants[0] || null;
    const existing = cart.find(
      (c) => c.product.id === product.id && (c.variant?.id || null) === (variant?.id || null)
    );
    const availableLeft = getAvailableAfterCart(product, variant);
    const defaultSuggested =
      !business.allowNegativeStock && availableLeft !== null && availableLeft > 0 && availableLeft < 10
        ? availableLeft
        : 10;
    const initQty = existing ? existing.quantity : defaultSuggested;
    const pricing = resolveEffectiveProductPrices(product, effectiveBranchId, variant, {
      requestedTier: priceTier,
      quantity: initQty,
    });
    const unitPrice = pricing.unitPriceTzs;
    setDoseModal({
      product,
      variant,
      modifiers: [],
      lineKey: existing?.key,
      unitPrice,
      initialQty: initQty,
    });
    setDoseMode('BY_QTY');
    setDoseQtyInput(String(initQty));
    setDoseAmountInput(String(Math.round(initQty * unitPrice)));
  };

  const openDoseModalForCartLine = (line: CartLine) => {
    const pricing = resolveEffectiveProductPrices(line.product, effectiveBranchId, line.variant, {
      requestedTier: priceTier,
      quantity: line.quantity,
    });
    const modSum = line.modifiers.reduce((s, m) => s + m.priceDeltaTzs, 0);
    const unitPrice = pricing.unitPriceTzs + modSum;
    setDoseModal({
      product: line.product,
      variant: line.variant,
      modifiers: line.modifiers,
      lineKey: line.key,
      unitPrice,
      initialQty: line.quantity,
    });
    setDoseMode('BY_QTY');
    setDoseQtyInput(String(line.quantity));
    setDoseAmountInput(String(Math.round(line.quantity * unitPrice)));
  };

  const handleApplyDoseModal = () => {
    if (!doseModal) return;
    let finalQty = 1;
    if (doseMode === 'BY_QTY') {
      const q = Number(doseQtyInput);
      finalQty = Number.isFinite(q) && q > 0 ? Number(q.toFixed(4)) : 1;
    } else {
      const amt = Number(doseAmountInput);
      if (Number.isFinite(amt) && amt > 0 && doseModal.unitPrice > 0) {
        const raw = amt / doseModal.unitPrice;
        finalQty = Math.max(0.01, Number(raw.toFixed(4)));
      } else {
        finalQty = 1;
      }
    }

    if (doseModal.product.trackStock && !business.allowNegativeStock) {
      const maxAllowed = Math.max(
        0,
        getVariantTotalSellableQty(
          doseModal.product,
          doseModal.variant,
          doseModal.lineKey || undefined
        )
      );
      if (finalQty > maxAllowed + 1e-6) {
        setFeedback({
          type: 'err',
          text: t(
            `Huwezi kuuza ${finalQty} ${doseModal.product.unitOfMeasure} — stoki iliyobaki ni ${maxAllowed} pekee.`,
            `Cannot sell ${finalQty} ${doseModal.product.unitOfMeasure} — only ${maxAllowed} remaining in stock.`
          ),
        });
        setDoseModal(null);
        return;
      }
    }

    if (doseModal.lineKey) {
      setCart((prev) =>
        prev.map((c) =>
          c.key === doseModal.lineKey ? { ...c, quantity: finalQty } : c
        )
      );
    } else {
      const ok = addProductToCart(
        doseModal.product,
        doseModal.variant,
        doseModal.modifiers,
        finalQty
      );
      if (!ok) {
        setDoseModal(null);
        return;
      }
    }
    setFeedback({
      type: 'ok',
      text: `Imewekwa: ${finalQty} ${doseModal.product.unitOfMeasure} × ${formatTzs(doseModal.unitPrice)} = ${formatTzs(Math.round(finalQty * doseModal.unitPrice))}`,
    });
    setDoseModal(null);
  };

  const handleProductClick = (product: Product) => {
    if (product.variants.length > 0 || product.modifiers.length > 0) {
      const firstAvailableVar =
        product.variants.find((v) => {
          if (!product.trackStock || business.allowNegativeStock) return true;
          const rem = getAvailableAfterCart(product, v);
          return (rem ?? 0) > 0;
        }) ||
        product.variants[0] ||
        null;
      setPickerProduct(product);
      setPickerVariantId(firstAvailableVar?.id || null);
      setPickerModifiers([]);
    } else {
      addProductToCart(product, null, []);
    }
  };

  const handleBarcodeLookup = (code: string) => {
    const clean = code.trim().toLowerCase();
    if (!clean) return;
    for (const p of bizProducts) {
      if (p.barcode.toLowerCase() === clean || p.sku.toLowerCase() === clean) {
        const added = addProductToCart(p, p.variants[0] || null, []);
        setBarcodeInput('');
        if (added) {
          setFeedback({ type: 'ok', text: `Scanned & added ${p.name}` });
        }
        return;
      }
      const matchedVariant = p.variants.find(
        (v) => v.barcode.toLowerCase() === clean || v.sku.toLowerCase() === clean
      );
      if (matchedVariant) {
        const added = addProductToCart(p, matchedVariant, []);
        setBarcodeInput('');
        if (added) {
          setFeedback({
            type: 'ok',
            text: `Scanned & added ${p.name} · ${matchedVariant.name}`,
          });
        }
        return;
      }
    }
    setFeedback({
      type: 'err',
      text: `No SKU or barcode matched "${code}" in ${business.name}.`,
    });
  };

  // Camera Barcode Scanner Effect (native BarcodeDetector + fallback UI)
  useEffect(() => {
    if (!scannerOpen) return;
    let active = true;
    let stream: MediaStream | null = null;
    let rafId = 0;

    const startCamera = async () => {
      setScannerError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setScannerError('Camera access is not supported in this browser. Enter barcode manually below.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        const BarcodeDetectorCtor = (
          window as unknown as {
            BarcodeDetector?: new (opts?: { formats?: string[] }) => {
              detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue: string }>>;
            };
          }
        ).BarcodeDetector;

        if (!BarcodeDetectorCtor) {
          setScannerError(
            'Live camera preview ready, but automatic BarcodeDetector API is unavailable in this browser. Use manual or USB scanner input below.'
          );
          return;
        }
        const detector = new BarcodeDetectorCtor();
        const scanLoop = async () => {
          if (!active || !videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            if (codes.length > 0 && codes[0].rawValue) {
              handleBarcodeLookup(codes[0].rawValue);
              setScannerOpen(false);
              return;
            }
          } catch {
            // Ignore transient frame decode error
          }
          rafId = window.requestAnimationFrame(() => {
            void scanLoop();
          });
        };
        rafId = window.requestAnimationFrame(() => {
          void scanLoop();
        });
      } catch {
        setScannerError(
          'Camera permission denied or no camera available. Use manual barcode entry or USB barcode scanner.'
        );
      }
    };

    void startCamera();

    return () => {
      active = false;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scannerOpen]);

  // Cart Calculations
  const cartTotals = useMemo(() => {
    let subtotalTzs = 0;
    let itemDiscountsTzs = 0;
    let taxTotalTzs = 0;
    let rawStaffCommissionsTzs = 0;

    for (const line of cart) {
      const pricing = resolveEffectiveProductPrices(line.product, effectiveBranchId, line.variant, {
        requestedTier: priceTier,
        quantity: line.quantity,
      });
      const basePrice = pricing.unitPriceTzs;
      const modSum = line.modifiers.reduce((s, m) => s + m.priceDeltaTzs, 0);
      const gross = Math.round((basePrice + modSum) * line.quantity);
      let disc = 0;
      if (line.discountType === 'PERCENT') {
        disc = Math.round((gross * Math.max(0, Math.min(100, line.discountValue))) / 100);
      } else if (line.discountType === 'FIXED') {
        disc = Math.max(0, Math.min(gross, Math.round(line.discountValue)));
      }
      const afterItem = Math.max(0, gross - disc);
      const rate = line.product.taxable
        ? line.product.taxRatePct ?? business.defaultTaxRatePct
        : 0;
      const tax = Math.round((afterItem * rate) / 100);
      const commPct = Math.max(
        0,
        Math.min(80, Number(line.staffCommissionPct ?? line.product.staffCommissionPct ?? 0))
      );
      if (commPct > 0) {
        rawStaffCommissionsTzs += Math.round((afterItem * commPct) / 100);
      }
      subtotalTzs += gross;
      itemDiscountsTzs += disc;
      taxTotalTzs += tax;
    }

    const netBeforeReceipt = Math.max(0, subtotalTzs - itemDiscountsTzs);
    let receiptDiscTzs = 0;
    if (receiptDiscountType === 'PERCENT') {
      receiptDiscTzs = Math.round(
        (netBeforeReceipt * Math.max(0, Math.min(100, receiptDiscountValue))) / 100
      );
    } else if (receiptDiscountType === 'FIXED') {
      receiptDiscTzs = Math.max(
        0,
        Math.min(netBeforeReceipt, Math.round(receiptDiscountValue))
      );
    }
    const receiptScale =
      receiptDiscTzs > 0 && netBeforeReceipt > 0
        ? (netBeforeReceipt - receiptDiscTzs) / netBeforeReceipt
        : 1;
    if (receiptScale < 1 && taxTotalTzs > 0) {
      taxTotalTzs = Math.round(taxTotalTzs * receiptScale);
    }
    const totalStaffCommissionsTzs = Math.round(rawStaffCommissionsTzs * receiptScale);
    const netExTax = Math.max(0, netBeforeReceipt - receiptDiscTzs);
    const totalTzs = netExTax + taxTotalTzs;

    return {
      subtotalTzs,
      itemDiscountsTzs,
      receiptDiscTzs,
      taxTotalTzs,
      totalTzs,
      totalStaffCommissionsTzs,
    };
  }, [cart, receiptDiscountType, receiptDiscountValue, business.defaultTaxRatePct, effectiveBranchId, priceTier]);

  const clearCart = () => {
    setCart([]);
    setResumedHeldSaleId(undefined);
    setTicketName('');
    setCustomerId('');
    setWalkInCustomerPhone('');
    setReceiptDiscountType('NONE');
    setReceiptDiscountValue(0);
    setNotes('');
  };

  const openCheckoutModal = () => {
    if (cart.length === 0) return;
    setPaymentSplits([{ method: 'CASH', amountTzs: cartTotals.totalTzs }]);
    setCheckoutOpen(true);
  };

  const totalTendered = paymentSplits.reduce(
    (s, p) => s + (Number.isFinite(p.amountTzs) ? p.amountTzs : 0),
    0
  );
  const cashTendered = paymentSplits
    .filter((p) => p.method === 'CASH')
    .reduce((s, p) => s + p.amountTzs, 0);
  const remainingDue = Math.max(0, cartTotals.totalTzs - totalTendered);
  const changeDue = Math.max(0, totalTendered - cartTotals.totalTzs);

  const submitSale = async (mode: 'COMPLETE' | 'HOLD') => {
    if (cart.length === 0 || submitting) return;
    setSubmitting(true);
    setFeedback(null);

    const cleanWalkInPhone = walkInCustomerPhone.trim();
    const res = await onCompleteOrHoldSale({
      mode,
      heldSaleId: resumedHeldSaleId,
      businessId: business.id,
      branchId: effectiveBranchId,
      terminalId: selectedTerminalId || null,
      shiftId: openShift?.id || null,
      customerId: customerId || null,
      ticketName: ticketName.trim() || `Counter Ticket`,
      priceTier,
      items: cart.map((c) => ({
        productId: c.product.id,
        variantId: c.variant?.id || null,
        quantity: c.quantity,
        modifiers: c.modifiers,
        discountType: c.discountType,
        discountValue: c.discountValue,
        serviceStaffUserId: c.serviceStaffUserId || null,
        staffCommissionPct:
          c.staffCommissionPct ?? Math.max(0, Math.min(80, Number(c.product.staffCommissionPct || 0))),
      })),
      receiptDiscountType,
      receiptDiscountValue,
      payments: mode === 'HOLD' ? [] : paymentSplits.filter((p) => p.amountTzs > 0),
      notes,
      customerPhone: cleanWalkInPhone || undefined,
      deferAutoWhatsappToClient: Boolean(onSendDirectMessage),
    });

    setSubmitting(false);
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.error || 'Could not process POS sale.' });
      return;
    }

    setCheckoutOpen(false);
    setMobileCartOpen(false);
    clearCart();

    if (mode === 'HOLD') {
      setFeedback({ type: 'ok', text: `Ticket held cleanly (${res.sale?.ticketName}).` });
    } else if (res.queued) {
      setFeedback({
        type: 'ok',
        text: `Offline POS sale queued locally (Pending Sync). Will sync automatically when online.`,
      });
    } else if (res.sale) {
      const completedSale = res.sale;
      const matchedCust = completedSale.customerId
        ? state.customers.find((c) => c.id === completedSale.customerId)
        : undefined;
      const resolvedPhone = matchedCust?.phone || cleanWalkInPhone || '';
      setReceiptCustomerPhone(resolvedPhone);
      setReceiptCustomerEmail(matchedCust?.email || '');
      setReceiptPromoToken(res.promoSpinToken ?? null);
      const autoNotice = res.autoReceiptQueued
        ? `Risiti imetumwa/kuwekwa foleni kiotomatiki (${res.autoReceiptChannel || 'WHATSAPP'}).`
        : null;
      setReceiptSendNotice(
        autoNotice ? { type: 'ok', text: autoNotice } : null
      );
      setReceiptModalSale(completedSale);
      const promoNotice = res.promoSpinToken
        ? ` | Promo Spin Token: ${res.promoSpinToken.promoCode} (${formatTzs(res.promoSpinToken.tokenAmountTzs)})`
        : '';
      const autoTail = res.autoReceiptQueued
        ? ` · Auto-Receipt (${res.autoReceiptChannel || 'WHATSAPP'})`
        : '';
      setFeedback({
        type: 'ok',
        text: `Receipt ${completedSale.receiptNumber} completed (${formatTzs(completedSale.totalTzs)}).${promoNotice}${autoTail}`,
      });

      if (res.autoWhatsappPending && onSendDirectMessage && resolvedPhone) {
        void (async () => {
          try {
            const media = await generatePosReceiptMedia({
              business,
              branch: branches.find((b) => b.id === completedSale.branchId),
              sale: completedSale,
              customerPhone: resolvedPhone,
              promoToken: res.promoSpinToken ?? null,
              format: 'PNG',
            });
            const autoRes = await onSendDirectMessage({
              channel: 'WHATSAPP',
              recipient: resolvedPhone,
              subject: `Risiti ${completedSale.receiptNumber} · ${business.name}`,
              body: buildReceiptShareText(completedSale),
              relatedEntityType: 'POS_SALE',
              relatedEntityId: completedSale.id,
              messageKind: 'RECEIPT',
              alsoQueueThankYou: true,
              customerName: completedSale.customerName || 'Mteja Mpendwa',
              amountLabel: formatTzs(completedSale.totalTzs),
              receiptRef: completedSale.receiptNumber,
              mediaBase64: media.base64,
              mediaMimeType: media.mimeType,
              mediaFileName: media.fileName,
            });
            setReceiptSendNotice({
              type: autoRes.ok ? 'ok' : 'err',
              text: autoRes.notice,
            });
          } catch {
            // Non-fatal; cashier can still click WhatsApp / SMS / Email manually
          }
        })();
      }
    }
  };

  const heldTickets = useMemo(
    () =>
      state.sales.filter(
        (s) =>
          s.businessId === business.id &&
          s.branchId === effectiveBranchId &&
          s.status === 'HELD'
      ),
    [state.sales, business.id, effectiveBranchId]
  );

  const salesHistory = useMemo(
    () =>
      state.sales.filter(
        (s) =>
          s.businessId === business.id &&
          (activeBranchId === 'ALL' || s.branchId === activeBranchId) &&
          s.status !== 'HELD'
      ),
    [state.sales, business.id, activeBranchId]
  );

  const branchOfflineSales = useMemo(
    () =>
      offlinePosSales.filter(
        (q) =>
          q.businessId === business.id &&
          (activeBranchId === 'ALL' || q.branchId === activeBranchId)
      ),
    [offlinePosSales, business.id, activeBranchId]
  );

  const resumeHeldTicket = (sale: PosSale) => {
    const nextCart: CartLine[] = [];
    for (const li of sale.items) {
      const prod = bizProducts.find((p) => p.id === li.productId);
      if (!prod) continue;
      const variant = li.variantId
        ? prod.variants.find((v) => v.id === li.variantId) || null
        : null;
      nextCart.push({
        key: `${prod.id}__${variant?.id || 'DEFAULT'}__${li.id}`,
        product: prod,
        variant,
        modifiers: li.modifiers,
        quantity: li.quantity,
        discountType: li.discountType,
        discountValue: li.discountValue,
        serviceStaffUserId: li.serviceStaffUserId || null,
        staffCommissionPct:
          li.staffCommissionPct ?? Math.max(0, Math.min(80, Number(prod.staffCommissionPct || 0))),
      });
    }
    setCart(nextCart);
    setResumedHeldSaleId(sale.id);
    setTicketName(sale.ticketName);
    setCustomerId(sale.customerId || '');
    setReceiptDiscountType(sale.receiptDiscountType);
    setReceiptDiscountValue(sale.receiptDiscountValue);
    setNotes(sale.notes || '');
    setTab('REGISTER');
  };

  const openRefundDialog = (sale: PosSale) => {
    setRefundTarget(sale);
    const initial: Record<string, number> = {};
    for (const li of sale.items) {
      initial[li.id] = Math.max(0, li.quantity - li.refundedQty);
    }
    setRefundQtys(initial);
    setRefundReason('');
    setRefundRestock(true);
    setRefundMethod('CASH');
  };

  const submitRefund = async () => {
    if (!refundTarget) return;
    const items = Object.entries(refundQtys)
      .filter(([, q]) => q > 0)
      .map(([lineItemId, quantity]) => ({ lineItemId, quantity }));
    if (items.length === 0) return;

    setSubmitting(true);
    const res = await onRefundSale(refundTarget.id, {
      reason: refundReason,
      restockItems: refundRestock,
      refundMethod,
      items,
    });
    setSubmitting(false);
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.error || 'Refund failed.' });
      return;
    }
    setRefundTarget(null);
    setFeedback({
      type: 'ok',
      text: `Refund issued for Receipt ${refundTarget.receiptNumber}.`,
    });
  };

  const buildReceiptShareText = (sale: PosSale): string => {
    const lines = [
      `AVALON BUSINESS SYSTEM · ${business.name}`,
      `${branches.find((b) => b.id === sale.branchId)?.name || ''}`,
      `Receipt: ${sale.receiptNumber} · ${formatDateTime(sale.completedAt || sale.createdAt)}`,
      `Cashier: ${sale.cashierName}`,
      `Customer: ${sale.customerName || 'Walk-in'}`,
      '----------------------------------------',
      ...sale.items.map(
        (li) => `${li.quantity}x ${li.productName} — ${formatTzs(li.lineTotalTzs)}`
      ),
      '----------------------------------------',
      `Subtotal: ${formatTzs(sale.subtotalTzs)}`,
      ...(sale.itemDiscountsTzs + sale.receiptDiscountTzs > 0
        ? [`Discounts: -${formatTzs(sale.itemDiscountsTzs + sale.receiptDiscountTzs)}`]
        : []),
      ...(sale.taxTotalTzs > 0 ? [`Tax: ${formatTzs(sale.taxTotalTzs)}`] : []),
      `TOTAL: ${formatTzs(sale.totalTzs)}`,
      ...sale.payments.map((p) => `Paid (${p.method}): ${formatTzs(p.amountTzs)}`),
      ...(sale.changeDueTzs > 0 ? [`Change: ${formatTzs(sale.changeDueTzs)}`] : []),
      'Asante kwa kununua nasi!',
    ];
    return lines.join('\n');
  };

  const copyReceiptText = async (sale: PosSale) => {
    try {
      await navigator.clipboard.writeText(buildReceiptShareText(sale));
      setCopiedReceipt(true);
      window.setTimeout(() => setCopiedReceipt(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  if (user.role === 'AUDITOR') {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-6 text-sm text-slate-600">
        Auditor accounts are strictly read-only. Switch to <strong>Reports</strong> or{' '}
        <strong>Business Dashboard</strong> to inspect POS receipts and shift logs.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* POS Top Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-amber-200/50 rounded-2xl p-3 sm:p-4 shadow-xs no-print">
        <div className="flex flex-wrap items-center gap-2">
          {(['REGISTER', 'TICKETS', 'HISTORY'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`min-h-[40px] px-4 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                tab === t
                  ? 'bg-gradient-to-r from-royal-950 to-royal-900 text-amber-300 border border-amber-400/40 shadow-xs'
                  : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {t === 'REGISTER'
                ? 'POS Register'
                : t === 'TICKETS'
                ? `Held Tickets (${heldTickets.length})`
                : `Receipts & Refunds (${salesHistory.length})`}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            aria-label="Active POS Store"
            value={effectiveBranchId}
            onChange={(e) => onSelectBranch(e.target.value)}
            className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 font-semibold text-royal-950"
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.code})
              </option>
            ))}
          </select>

          {branchTerminals.length > 0 && (
            <select
              aria-label="Active POS Terminal"
              value={selectedTerminalId}
              onChange={(e) => setSelectedTerminalId(e.target.value)}
              className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 font-semibold text-royal-950"
            >
              {branchTerminals.map((trm) => (
                <option key={trm.id} value={trm.id}>
                  {trm.name} ({trm.code})
                </option>
              ))}
            </select>
          )}

          <span
            className={`px-2.5 py-2 rounded-xl font-semibold ${
              openShift
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-amber-50 text-amber-800 border border-amber-200'
            }`}
          >
            {openShift
              ? `Shift Open${openShift.terminalName ? ` (${openShift.terminalName})` : ''} · Drawer ${formatTzs(openShift.expectedCashTzs)}`
              : 'No Shift Open (Open in Staff & Shifts)'}
          </span>

          <button
            type="button"
            onClick={() => setProCalcTab('ITEMS')}
            title={t('Kikokotoo cha Kisasa (Vifaa, Faida, VAT & Chenji)', 'Pro Calculator (Items, Margins & Change)')}
            className="h-10 px-3 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-royal-950 font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
          >
            <Calculator className="w-4 h-4 text-royal-900 shrink-0" />
            <span>{t('Kikokotoo (Vifaa & Chenji)', 'Pro Calculator')}</span>
          </button>
        </div>
      </div>

      {isOffline && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 text-xs text-amber-950 flex items-center gap-2">
          <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
          <span>
            <strong>Offline POS Mode Active:</strong> Completed sales save to the device queue with{' '}
            <code>Pending Sync</code> status and auto-sync when internet returns without duplicate stock deduction.
          </span>
        </div>
      )}

      {feedback && (
        feedback.type === 'ok' ? (
          <SuccessNoticeBanner
            title="SUCCESSFUL"
            subtitle={business.name}
            message={feedback.text}
            onDismiss={() => setFeedback(null)}
          />
        ) : (
          <div
            role="alert"
            className="rounded-xl px-4 py-3 text-xs font-medium flex items-center justify-between gap-2 bg-red-50 border border-red-200 text-red-800"
          >
            <span>{feedback.text}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="p-1 hover:opacity-70 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )
      )}

      {/* Offline Queued POS Sales Banner */}
      {branchOfflineSales.length > 0 && (
        <div className="bg-white border border-amber-300 rounded-2xl p-4 space-y-2">
          <div className="text-xs font-bold text-amber-900">
            Local Device POS Offline Queue ({branchOfflineSales.length})
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {branchOfflineSales.map((qs) => (
              <div key={qs.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-slate-900">{qs.ticketName}</span>
                  <span className="text-slate-500 ml-2">
                    {qs.items.reduce((s, i) => s + i.quantity, 0)} items ·{' '}
                    {qs.syncStatus === 'SYNC_FAILED' ? (
                      <span className="text-red-700 font-semibold">
                        Sync Failed: {qs.syncError}
                      </span>
                    ) : (
                      <span className="text-amber-700 font-semibold">Pending Sync</span>
                    )}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-slate-600">{formatDateTime(qs.createdAt)}</span>
                  {qs.syncStatus === 'SYNC_FAILED' && !isOffline && onRetryOfflineSale && (
                    <button
                      type="button"
                      onClick={() => void onRetryOfflineSale(qs.id)}
                      className="px-2.5 py-1 rounded-lg bg-red-600 text-white font-semibold text-[11px] cursor-pointer"
                    >
                      Retry Sync
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 1: POS REGISTER */}
      {tab === 'REGISTER' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Search, Barcode & Product Grid */}
          <div className="lg:col-span-7 xl:col-span-8 space-y-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search product name, SKU..."
                    className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-royal-700"
                  />
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleBarcodeLookup(barcodeInput);
                  }}
                  className="flex gap-2"
                >
                  <div className="relative flex-1">
                    <ScanBarcode className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={barcodeInput}
                      onChange={(e) => setBarcodeInput(e.target.value)}
                      placeholder="Scan or type barcode + Enter"
                      className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-200 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-royal-700"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setScannerOpen(true)}
                    title="Camera Barcode Scanner"
                    className="min-h-[44px] min-w-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-royal-900 flex items-center justify-center gap-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Camera className="w-4 h-4" />
                    <span className="hidden sm:inline">Scan</span>
                  </button>
                </form>
              </div>

              {/* Price Tier Switch & Category Chips */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPriceTier('RETAIL')}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-all ${
                      priceTier === 'RETAIL'
                        ? 'bg-royal-900 text-white shadow-xs'
                        : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    {t('Bei ya Rejareja', 'Retail')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPriceTier('WHOLESALE')}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-all ${
                      priceTier === 'WHOLESALE'
                        ? 'bg-amber-500 text-royal-950 shadow-xs'
                        : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    {t('Bei ya Jumla', 'Wholesale')}
                  </button>
                </div>
                {priceTier === 'WHOLESALE' && (
                  <span className="text-[11px] font-semibold text-amber-800">
                    {t('Inatumia bei ya jumla kwa kikapu chote', 'Wholesale pricing active for ticket')}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setSelectedCategoryId('ALL')}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    selectedCategoryId === 'ALL'
                      ? 'bg-royal-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  All ({bizProducts.length})
                </button>
                {bizCategories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategoryId(cat.id)}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                      selectedCategoryId === cat.id
                        ? 'bg-royal-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>
            </div>

            {(expiryAlertsSummary.expiredCount > 0 || expiryAlertsSummary.expiringCount > 0) && (
              <div
                role="status"
                className={`rounded-xl px-4 py-2.5 border text-xs flex items-center gap-2.5 ${
                  expiryAlertsSummary.expiredCount > 0
                    ? 'bg-red-50 border-red-200 text-red-900'
                    : 'bg-amber-50 border-amber-200 text-amber-950'
                }`}
              >
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  {expiryAlertsSummary.expiredCount > 0 && (
                    <strong>
                      {t(
                        `Bidhaa ${expiryAlertsSummary.expiredCount} zimekwisha muda (EXPIRED) na zimezuiwa kuuzwa.`,
                        `${expiryAlertsSummary.expiredCount} expired item(s) blocked from sale.`
                      )}
                    </strong>
                  )}
                  {expiryAlertsSummary.expiredCount > 0 && expiryAlertsSummary.expiringCount > 0 && ' · '}
                  {expiryAlertsSummary.expiringCount > 0 && (
                    <span>
                      {t(
                        `Bidhaa ${expiryAlertsSummary.expiringCount} zinakaribia muda wa ku-expire.`,
                        `${expiryAlertsSummary.expiringCount} item(s) expiring soon.`
                      )}
                    </span>
                  )}
                </span>
              </div>
            )}

            {/* Contextual Branch / Zero-Stock Diagnostic Banner */}
            {branches.length === 0 ? (
              <div className="rounded-xl px-4 py-3 bg-red-50 border border-red-200 text-red-900 text-xs flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="font-bold">
                    {t(
                      'Akaunti hii haijapangiwa tawi la duka hili (Matawi: 0)',
                      'No store branch is assigned to this account (0 branches)'
                    )}
                  </div>
                  <p className="text-red-800">
                    {t(
                      `Bidhaa zote ${bizProducts.length} zinaonekana "Stock: 0" kwa sababu mfumo haujui ni tawi lipi la ${business.name} unalouza. Mmiliki aingie Akaunti / Wafanyakazi na akupangie tawi sahihi la duka hili.`,
                      `All ${bizProducts.length} items appear as "Stock: 0" because no branch of ${business.name} is linked to this user account. Ask the Owner to assign a valid branch in Staff Settings.`
                    )}
                  </p>
                </div>
              </div>
            ) : (
              posStockSummary.trackedCount > 0 &&
              posStockSummary.inStockCount === 0 && (
                <div className="rounded-xl px-4 py-3 bg-amber-50 border border-amber-300 text-amber-950 text-xs flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-bold">
                      {t(
                        `Tawi "${activeBranch?.name || effectiveBranchId}" lina salio 0 kwa bidhaa zote ${posStockSummary.trackedCount}`,
                        `Branch "${activeBranch?.name || effectiveBranchId}" has 0 stock across all ${posStockSummary.trackedCount} tracked items`
                      )}
                    </div>
                    <p className="text-amber-900">
                      {posStockSummary.totalOtherBranchQty > 0
                        ? t(
                            `Stoki ipo kwenye tawi jingine (${posStockSummary.otherBranchesWithStock.join(', ')}). Badilisha tawi hapo juu au hamisha mzigo kuja tawi hili.`,
                            `Stock exists in another branch (${posStockSummary.otherBranchesWithStock.join(', ')}). Switch branch above or transfer stock here.`
                          )
                        : user.role === 'OWNER' || user.role === 'BUSINESS_MANAGER' || user.role === 'MANAGER'
                        ? t(
                            `Hakuna stoki yenye idadi > 0 kwenye database ya tawi hili (rekodi za stoki: ${posStockSummary.totalThisBranchRows}, jumla biashara nzima: ${posStockSummary.allBizInventoryRows}). Nenda ukurasa wa Stoo / Inventory → Rekebisha Stoki au Pokea Mzigo (PO) kuingiza idadi halisi.`,
                            `No positive stock records exist for this branch in the database (branch rows: ${posStockSummary.totalThisBranchRows}, business total: ${posStockSummary.allBizInventoryRows}). Open Inventory Control → Adjust Stock or Receive PO to enter real stock.`
                          )
                        : t(
                            `Kwenye mfumo, tawi hili lina salio 0 kwa sasa (rekodi: ${posStockSummary.totalThisBranchRows}). Wasiliana na Mmiliki/Meneja aingize stoki kwenye Stoo / Inventory.`,
                            `This branch currently has 0 stock in the system (records: ${posStockSummary.totalThisBranchRows}). Contact the Owner/Manager to add stock in Inventory.`
                          )}
                    </p>
                  </div>
                </div>
              )
            )}

            {/* Product Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 pt-2">
              {filteredProducts.map((prod) => {
                const onHandQty = getProductOnHandQty(prod);
                const inCartQty = cartQtyMaps.byProduct[prod.id] || 0;
                const remainingQty =
                  onHandQty !== null
                    ? Number((onHandQty - inCartQty).toFixed(4))
                    : null;
                const otherBranchQty =
                  prod.trackStock && (onHandQty ?? 0) <= 0
                    ? getOtherBranchesQty(prod.id)
                    : 0;
                const expiryInfo = classifyProductExpiry(
                  prod.expiryDate,
                  prod.expiryAlertDays,
                  todayEatStr
                );
                const isExpired = expiryInfo.status === 'EXPIRED';
                const isOut =
                  isExpired ||
                  (prod.trackStock &&
                    !business.allowNegativeStock &&
                    (remainingQty ?? 0) <= 0);
                const isLow =
                  remainingQty !== null &&
                  remainingQty > 0 &&
                  remainingQty <= prod.minStockLevel;
                const stockBaseline =
                  onHandQty !== null
                    ? Math.max(onHandQty, prod.minStockLevel * 2, 10)
                    : 100;
                const stockPercent =
                  remainingQty !== null
                    ? Math.max(0, Math.min(100, (remainingQty / stockBaseline) * 100))
                    : 100;

                return (
                  <div
                    key={prod.id}
                    role="button"
                    tabIndex={isOut ? -1 : 0}
                    aria-disabled={isOut}
                    onClick={() => {
                      if (isExpired) {
                        void addProductToCart(prod, null, []);
                        return;
                      }
                      if (!isOut) handleProductClick(prod);
                    }}
                    onKeyDown={(e) => {
                      if (!isOut && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        handleProductClick(prod);
                      }
                    }}
                    className={`relative text-left border rounded-2xl p-3.5 flex flex-col justify-between gap-2.5 min-h-[144px] transition-all ${
                      isOut
                        ? inCartQty > 0
                          ? 'border-red-400 ring-1 ring-red-500/20 bg-red-50/20 opacity-85 cursor-not-allowed'
                          : 'border-red-200/80 bg-slate-50/70 opacity-70 cursor-not-allowed'
                        : inCartQty > 0
                        ? 'border-red-500 ring-2 ring-red-500/25 bg-red-50/20 hover:border-red-600 active:scale-[0.99] cursor-pointer shadow-xs'
                        : 'bg-white border-slate-200 hover:border-royal-700 active:scale-[0.99] cursor-pointer'
                    }`}
                  >
                    {inCartQty > 0 && (
                      <span
                        aria-label={t('Tayari ipo kikosini', 'Already in cart')}
                        title={t(
                          'Bidhaa hii tayari umeichagua kikosini',
                          'Already selected into ticket'
                        )}
                        className="absolute -top-2 -right-2 z-10 w-6 h-6 rounded-full bg-red-600 text-white flex items-center justify-center shadow-md ring-2 ring-white pointer-events-none"
                      >
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                      </span>
                    )}
                    <div>
                      {prod.imageUrl && (
                        <div className="h-24 w-full rounded-xl bg-slate-100 border border-slate-100 overflow-hidden mb-2">
                          <img
                            src={prod.imageUrl}
                            alt={prod.name}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              (e.currentTarget.parentElement as HTMLElement | null)?.classList.add('hidden');
                            }}
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-1 text-[10px] font-mono text-slate-500">
                        <span className="truncate">{prod.sku}</span>
                        {inCartQty > 0 ? (
                          <span className="inline-flex items-center gap-0.5 font-sans font-extrabold text-red-600 tabular-nums pr-3 shrink-0">
                            <Check className="w-3 h-3 stroke-[3] shrink-0" />
                            <span>
                              {t('Kikosini:', 'In cart:')} ×{Number(inCartQty.toFixed(2))}
                            </span>
                          </span>
                        ) : prod.taxable ? (
                          <span className="text-royal-800 font-semibold">
                            +{prod.taxRatePct}%
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-1 font-display font-bold text-sm text-royal-950 line-clamp-2">
                        {prod.name}
                      </div>
                      {(prod.variants.length > 0 || prod.modifiers.length > 0) && (
                        <div className="mt-1 text-[11px] text-amber-700 font-medium">
                          {prod.variants.length > 0
                            ? `${prod.variants.length} variants`
                            : ''}
                          {prod.variants.length > 0 && prod.modifiers.length > 0
                            ? ' · '
                            : ''}
                          {prod.modifiers.length > 0
                            ? `${prod.modifiers.length} add-ons`
                            : ''}
                        </div>
                      )}
                      {otherBranchQty > 0 && (
                        <div className="mt-1 text-[10px] text-amber-700 font-semibold leading-snug">
                          {t(
                            `Stoki ipo tawi jingine: ${getOtherBranchesLabel(prod.id)}`,
                            `In other branch: ${getOtherBranchesLabel(prod.id)}`
                          )}
                        </div>
                      )}
                      {expiryInfo.status === 'EXPIRED' && (
                        <div className="mt-1 text-[10px] font-bold text-red-700">
                          {t(
                            `IMEISHA MUDA (${prod.expiryDate}) · Usiuze`,
                            `EXPIRED (${prod.expiryDate}) · Blocked`
                          )}
                        </div>
                      )}
                      {expiryInfo.status === 'EXPIRING' && (
                        <div className="mt-1 text-[10px] font-semibold text-amber-700">
                          {t(
                            `Ina-expire baada ya siku ${expiryInfo.daysLeft}`,
                            `Expires in ${expiryInfo.daysLeft}d`
                          )}
                        </div>
                      )}
                    </div>

                    <div className="space-y-2 pt-2 border-t border-slate-100">
                      {/* Live Stock Meter Inside Product Box */}
                      {prod.trackStock && remainingQty !== null ? (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-1 text-[11px] leading-none">
                            <span className="text-slate-500 font-medium">
                              {t('Stoki:', 'Stock:')}
                            </span>
                            <span
                              className={`font-mono font-extrabold tabular-nums ${
                                remainingQty <= 0
                                  ? 'text-red-600'
                                  : isLow
                                  ? 'text-amber-700'
                                  : 'text-emerald-700'
                              }`}
                            >
                              {remainingQty <= 0
                                ? inCartQty > 0 && (onHandQty ?? 0) > 0
                                  ? t('0 (Zote tiketi)', '0 (All in cart)')
                                  : t('0 (Imeisha)', '0 (Out)')
                                : `${remainingQty} ${prod.unitOfMeasure}`}
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-sm bg-slate-100 overflow-hidden">
                            <div
                              className={`h-full transition-all duration-150 ${
                                remainingQty <= 0
                                  ? 'bg-red-500'
                                  : isLow
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-600'
                              }`}
                              style={{ width: `${stockPercent}%` }}
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between text-[11px] text-slate-400">
                          <span>{t('Stoki:', 'Stock:')}</span>
                          <span>{t('Haipimwi', 'Untracked')}</span>
                        </div>
                      )}

                      <div className="flex flex-col gap-1.5 pt-0.5">
                        {(() => {
                          const displayPricing = resolveEffectiveProductPrices(
                            prod,
                            effectiveBranchId,
                            null,
                            { requestedTier: priceTier, quantity: 1 }
                          );
                          return (
                            <div className="flex items-baseline justify-between gap-1.5 min-w-0 flex-wrap">
                              <span className="font-mono font-bold text-sm text-royal-900 tabular-nums whitespace-nowrap">
                                {formatTzs(displayPricing.unitPriceTzs)}
                              </span>
                              <span className="text-[10px] text-slate-500 whitespace-nowrap">
                                / {prod.unitOfMeasure}
                                {displayPricing.appliedTier === 'WHOLESALE' && displayPricing.hasWholesaleDiscount
                                  ? ' · Jumla'
                                  : displayPricing.hasBranchOverride
                                  ? ' · Tawi'
                                  : ''}
                              </span>
                            </div>
                          );
                        })()}

                        <button
                          type="button"
                          disabled={isOut}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!isOut) openDoseModalForProduct(prod);
                          }}
                          className="w-full h-7 px-2 rounded-lg bg-amber-100 hover:bg-amber-200 disabled:opacity-45 disabled:cursor-not-allowed text-royal-950 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors shadow-xs"
                          title="Hesabu vidonge au kiasi cha pesa (Dose)"
                        >
                          <Calculator className="w-3 h-3 text-royal-900 shrink-0" />
                          <span>Dose / Idadi</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Mobile backdrop when ticket is open */}
          {mobileCartOpen && (
            <div
              className="lg:hidden fixed inset-0 z-28 bg-slate-950/50 backdrop-blur-xs"
              onClick={() => setMobileCartOpen(false)}
            />
          )}

          {/* Right: Desktop Cart & Mobile Checkout Drawer */}
          <aside
            className={`lg:col-span-5 xl:col-span-4 bg-white border border-slate-200 rounded-2xl p-4 space-y-4 ${
              mobileCartOpen
                ? 'fixed inset-x-3 bottom-20 top-16 z-30 shadow-2xl overflow-y-auto lg:static lg:inset-auto lg:top-auto lg:bottom-auto lg:z-auto lg:overflow-visible lg:shadow-none'
                : 'hidden lg:block'
            }`}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="font-display font-bold text-base text-royal-950 flex items-center gap-2">
                  <ShoppingCart className="w-4 h-4 text-royal-800" />
                  <span>Current Ticket</span>
                </h2>
                <p className="text-[11px] text-slate-500">
                  {activeBranch?.name} · {cart.reduce((s, l) => s + l.quantity, 0)} items
                </p>
              </div>
              <div className="flex items-center gap-2">
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={clearCart}
                    className="text-xs font-semibold text-red-600 hover:underline cursor-pointer"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMobileCartOpen(false)}
                  aria-label="Close ticket drawer"
                  className="lg:hidden min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Customer & Ticket Label */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <select
                aria-label="Customer"
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="h-10 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-800"
              >
                <option value="">Walk-in Customer</option>
                {bizCustomers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.loyaltyPoints} pts)
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={ticketName}
                onChange={(e) => setTicketName(e.target.value)}
                placeholder="Ticket label (e.g. Table 2)"
                className="h-10 px-2.5 rounded-xl border border-slate-200 text-slate-800"
              />
            </div>

            {!customerId && (
              <input
                type="tel"
                value={walkInCustomerPhone}
                onChange={(e) => setWalkInCustomerPhone(e.target.value)}
                placeholder="Namba ya simu ya mteja (Hiari — kupokea Promo Spin Token ya bure)"
                className="w-full h-9 px-2.5 rounded-xl border border-slate-200 font-mono text-xs text-slate-800"
              />
            )}

            {selectedCustomer && (
              <div className="text-[11px] bg-blue-50/70 border border-blue-100 rounded-xl px-3 py-2 text-royal-900 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>
                    Loyalty: <strong>{selectedCustomer.loyaltyPoints} pts</strong>
                  </span>
                </span>
                {selectedCustomer.allowCreditSales && (
                  <span className="font-mono">
                    Credit Avail:{' '}
                    {formatTzs(
                      Math.max(
                        0,
                        selectedCustomer.creditLimitTzs - selectedCustomer.creditBalanceTzs
                      )
                    )}
                  </span>
                )}
              </div>
            )}

            {/* Cart Lines */}
            {cart.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                Tap products or scan a barcode to add items to the ticket.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[320px] overflow-y-auto pr-1">
                {cart.map((line) => {
                  const pricing = resolveEffectiveProductPrices(
                    line.product,
                    effectiveBranchId,
                    line.variant,
                    { requestedTier: priceTier, quantity: line.quantity }
                  );
                  const modSum = line.modifiers.reduce(
                    (s, m) => s + m.priceDeltaTzs,
                    0
                  );
                  const unitPrice = pricing.unitPriceTzs + modSum;
                  const lineGross = Math.round(unitPrice * line.quantity);
                  return (
                    <div key={line.key} className="py-2.5 space-y-1.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-royal-950 truncate">
                            {line.product.name}
                            {line.variant ? ` · ${line.variant.name}` : ''}
                          </div>
                          {line.modifiers.length > 0 && (
                            <div className="text-[11px] text-slate-500">
                              + {line.modifiers.map((m) => m.name).join(', ')}
                            </div>
                          )}
                          <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                            {formatTzs(unitPrice)} / {line.product.unitOfMeasure} × {line.quantity}
                            {pricing.appliedTier === 'WHOLESALE' && pricing.hasWholesaleDiscount && (
                              <span className="ml-1.5 font-sans font-semibold text-amber-800">
                                {pricing.autoWholesaleTriggered ? '(Jumla auto)' : '(Jumla)'}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="font-mono font-bold text-royal-950 tabular-nums shrink-0">
                          {formatTzs(lineGross)}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setCart((prev) =>
                                prev.flatMap((c) => {
                                  if (c.key !== line.key) return [c];
                                  const nextQty = Number((c.quantity - 1).toFixed(4));
                                  return nextQty <= 0 ? [] : [{ ...c, quantity: nextQty }];
                                })
                              )
                            }
                            className="w-10 h-10 rounded-xl border border-slate-200 flex items-center justify-center hover:bg-slate-50 cursor-pointer text-slate-700"
                            aria-label="Decrease quantity"
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <QtyInput
                            value={line.quantity}
                            unit={line.product.unitOfMeasure}
                            onCommit={(nextQty) => {
                              let boundedQty = nextQty;
                              if (line.product.trackStock && !business.allowNegativeStock) {
                                const maxAllowed = Math.max(
                                  0,
                                  getVariantTotalSellableQty(
                                    line.product,
                                    line.variant,
                                    line.key
                                  )
                                );
                                if (boundedQty > maxAllowed) {
                                  boundedQty = maxAllowed > 0 ? maxAllowed : line.quantity;
                                  setFeedback({
                                    type: 'err',
                                    text: t(
                                      `Stoki ya ${line.product.name} iliyobaki ni ${maxAllowed} ${line.product.unitOfMeasure} tu.`,
                                      `Maximum available stock for ${line.product.name} is ${maxAllowed} ${line.product.unitOfMeasure}.`
                                    ),
                                  });
                                }
                              }
                              setCart((prev) =>
                                prev.map((c) =>
                                  c.key === line.key ? { ...c, quantity: boundedQty } : c
                                )
                              );
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (line.product.trackStock && !business.allowNegativeStock) {
                                const available = getAvailableAfterCart(
                                  line.product,
                                  line.variant
                                );
                                if (available !== null && available < 1) {
                                  setFeedback({
                                    type: 'err',
                                    text: t(
                                      `Stoki ya ${line.product.name} imefika mwisho (${available} iliyobaki).`,
                                      `No more stock left for ${line.product.name} (${available} remaining).`
                                    ),
                                  });
                                  return;
                                }
                              }
                              setCart((prev) =>
                                prev.map((c) =>
                                  c.key === line.key
                                    ? {
                                        ...c,
                                        quantity: Number((c.quantity + 1).toFixed(4)),
                                      }
                                    : c
                                )
                              );
                            }}
                            className="w-10 h-10 rounded-xl border border-slate-200 flex items-center justify-center hover:bg-slate-50 cursor-pointer text-slate-700"
                            aria-label="Increase quantity"
                          >
                            <Plus className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => openDoseModalForCartLine(line)}
                            className="h-10 px-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-royal-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
                            title="Hesabu Idadi au Pesa ya Dose"
                          >
                            <Calculator className="w-3.5 h-3.5 text-royal-800" />
                            <span>Dose/Pesa</span>
                          </button>
                        </div>

                        {canApplyDiscounts && (
                          <div className="flex items-center gap-1">
                            <select
                              aria-label="Item discount type"
                              value={line.discountType}
                              onChange={(e) =>
                                setCart((prev) =>
                                  prev.map((c) =>
                                    c.key === line.key
                                      ? {
                                          ...c,
                                          discountType: e.target.value as
                                            | 'NONE'
                                            | 'PERCENT'
                                            | 'FIXED',
                                          discountValue: 0,
                                        }
                                      : c
                                  )
                                )
                              }
                              className="h-8 px-1.5 rounded border border-slate-200 text-[11px]"
                            >
                              <option value="NONE">No Disc</option>
                              <option value="PERCENT">% Off</option>
                              <option value="FIXED">TZS Off</option>
                            </select>
                            {line.discountType !== 'NONE' && (
                              <input
                                type="number"
                                min={0}
                                value={line.discountValue}
                                onChange={(e) =>
                                  setCart((prev) =>
                                    prev.map((c) =>
                                      c.key === line.key
                                        ? {
                                            ...c,
                                            discountValue: Math.max(
                                              0,
                                              Number(e.target.value || 0)
                                            ),
                                          }
                                        : c
                                    )
                                  )
                                }
                                className="w-16 h-8 px-1.5 rounded border border-slate-200 font-mono text-[11px]"
                              />
                            )}
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            setCart((prev) => prev.filter((c) => c.key !== line.key))
                          }
                          className="p-2 text-slate-400 hover:text-red-600 cursor-pointer"
                          aria-label="Remove item"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {(business.industry === 'SALON' ||
                        (line.product.staffCommissionPct ?? 0) > 0 ||
                        (line.staffCommissionPct ?? 0) > 0 ||
                        !line.product.trackStock) && (() => {
                        const effPct = Math.max(
                          0,
                          Math.min(
                            80,
                            Number(line.staffCommissionPct ?? line.product.staffCommissionPct ?? 0)
                          )
                        );
                        let itemDisc = 0;
                        if (line.discountType === 'PERCENT') {
                          itemDisc = Math.round((lineGross * Math.max(0, Math.min(100, line.discountValue))) / 100);
                        } else if (line.discountType === 'FIXED') {
                          itemDisc = Math.max(0, Math.min(lineGross, Math.round(line.discountValue)));
                        }
                        const commTzs = Math.round((Math.max(0, lineGross - itemDisc) * effPct) / 100);
                        return (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 text-[11px] bg-slate-50 rounded-lg px-2 py-1.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-slate-600 font-medium shrink-0">
                                {t('Msusi / Mhudumu:', 'Staff:')}
                              </span>
                              <select
                                aria-label="Service staff member"
                                value={line.serviceStaffUserId || ''}
                                onChange={(e) =>
                                  setCart((prev) =>
                                    prev.map((c) =>
                                      c.key === line.key
                                        ? { ...c, serviceStaffUserId: e.target.value || null }
                                        : c
                                    )
                                  )
                                }
                                className="h-7 px-1.5 rounded border border-slate-200 bg-white text-[11px] max-w-[140px]"
                              >
                                <option value="">{t('— Chagua —', '— Select —')}</option>
                                {bizServiceStaff.map((st) => (
                                  <option key={st.id} value={st.id}>
                                    {st.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="flex items-center gap-1.5 tabular-nums">
                              <span className="text-slate-600">{t('Mgao:', 'Comm:')}</span>
                              {canApplyDiscounts ? (
                                <input
                                  type="number"
                                  min={0}
                                  max={80}
                                  aria-label="Staff commission percentage"
                                  value={effPct}
                                  onChange={(e) =>
                                    setCart((prev) =>
                                      prev.map((c) =>
                                        c.key === line.key
                                          ? {
                                              ...c,
                                              staffCommissionPct: Math.max(
                                                0,
                                                Math.min(80, Math.round(Number(e.target.value || 0)))
                                              ),
                                            }
                                          : c
                                      )
                                    )
                                  }
                                  className="w-12 h-7 px-1 rounded border border-slate-200 bg-white font-mono text-[11px] text-center"
                                />
                              ) : (
                                <span className="font-mono font-semibold text-royal-950">{effPct}</span>
                              )}
                              <span className="text-slate-500">%</span>
                              {commTzs > 0 && (
                                <span className="font-mono font-semibold text-amber-800">
                                  ({formatTzs(commTzs)})
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Receipt Discount */}
            {canApplyDiscounts && cart.length > 0 && (
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-600 font-medium">Receipt Discount</span>
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Receipt discount type"
                    value={receiptDiscountType}
                    onChange={(e) => {
                      setReceiptDiscountType(
                        e.target.value as 'NONE' | 'PERCENT' | 'FIXED'
                      );
                      setReceiptDiscountValue(0);
                    }}
                    className="h-8 px-2 rounded border border-slate-200 text-xs"
                  >
                    <option value="NONE">None</option>
                    <option value="PERCENT">% Off</option>
                    <option value="FIXED">Fixed TZS</option>
                  </select>
                  {receiptDiscountType !== 'NONE' && (
                    <input
                      type="number"
                      min={0}
                      value={receiptDiscountValue}
                      onChange={(e) =>
                        setReceiptDiscountValue(Math.max(0, Number(e.target.value || 0)))
                      }
                      className="w-20 h-8 px-2 rounded border border-slate-200 font-mono text-xs"
                    />
                  )}
                </div>
              </div>
            )}

            {/* Totals Summary */}
            <div className="pt-3 border-t border-slate-200 space-y-1.5 text-xs tabular-nums">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="font-mono">{formatTzs(cartTotals.subtotalTzs)}</span>
              </div>
              {cartTotals.itemDiscountsTzs + cartTotals.receiptDiscTzs > 0 && (
                <div className="flex justify-between text-amber-700">
                  <span>Total Discounts</span>
                  <span className="font-mono">
                    -{formatTzs(cartTotals.itemDiscountsTzs + cartTotals.receiptDiscTzs)}
                  </span>
                </div>
              )}
              {cartTotals.taxTotalTzs > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Tax</span>
                  <span className="font-mono">{formatTzs(cartTotals.taxTotalTzs)}</span>
                </div>
              )}
              {cartTotals.totalStaffCommissionsTzs > 0 && (
                <div className="flex justify-between text-amber-800">
                  <span>{t('Mgao wa Wasusi / Wafanyakazi', 'Staff Commissions')}</span>
                  <span className="font-mono font-semibold">{formatTzs(cartTotals.totalStaffCommissionsTzs)}</span>
                </div>
              )}
              <div className="flex justify-between text-base font-bold text-royal-950 pt-1.5 border-t border-slate-100">
                <span>Total Due</span>
                <span className="font-mono">{formatTzs(cartTotals.totalTzs)}</span>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={cart.length === 0 || submitting || isOffline}
                onClick={() => void submitSale('HOLD')}
                className="min-h-[46px] px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-45 text-royal-950 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <PauseCircle className="w-4 h-4 text-amber-600" />
                <span>Hold Ticket</span>
              </button>

              <button
                type="button"
                disabled={cart.length === 0 || submitting}
                onClick={openCheckoutModal}
                className="min-h-[46px] px-3 rounded-xl bg-gradient-to-r from-amber-400 via-amber-300 to-amber-500 hover:from-amber-300 hover:to-amber-400 disabled:opacity-45 text-royal-950 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shadow-md shadow-amber-400/25 transition-all active:scale-98"
              >
                <CheckCircle2 className="w-4 h-4 text-royal-950" />
                <span>Charge {formatTzs(cartTotals.totalTzs)}</span>
              </button>
            </div>
          </aside>

          {/* Mobile Sticky Cart Summary Button */}
          {cart.length > 0 && (
            <div className="lg:hidden fixed bottom-16 left-0 right-0 z-25 px-4 py-2 bg-white/95 backdrop-blur-md shadow-lg border-t border-slate-200 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setMobileCartOpen((p) => !p)}
                className="flex-1 min-h-[46px] px-4 rounded-xl bg-royal-900 text-white text-xs font-bold flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <ShoppingCart className="w-4 h-4 text-amber-400" />
                  <span>
                    {mobileCartOpen
                      ? 'Hide Ticket'
                      : `View Ticket (${cart.reduce((s, l) => s + l.quantity, 0)})`}
                  </span>
                </span>
                <span className="font-mono text-amber-300 font-bold">
                  {formatTzs(cartTotals.totalTzs)}
                </span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: OPEN HELD TICKETS */}
      {tab === 'TICKETS' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <h2 className="font-display font-bold text-base text-royal-950 flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-600" />
            <span>Open Held Tickets ({activeBranch?.name})</span>
          </h2>
          {heldTickets.length === 0 ? (
            <p className="text-xs text-slate-500 py-6">No held tickets open at this store.</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {heldTickets.map((t) => (
                <div
                  key={t.id}
                  className="border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-sm text-royal-950">{t.ticketName}</div>
                      <div className="text-xs text-slate-500">
                        {t.receiptNumber} · {t.items.length} line(s) · {formatDateTime(t.createdAt)}
                      </div>
                    </div>
                    <div className="font-mono font-bold text-sm text-royal-900 tabular-nums">
                      {formatTzs(t.totalTzs)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => resumeHeldTicket(t)}
                      className="flex-1 min-h-[40px] px-3 rounded-lg bg-royal-900 text-white text-xs font-semibold cursor-pointer"
                    >
                      Resume in POS
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await onCancelHeldTicket(t.id, 'Customer abandoned held order');
                        if (!res.ok) setFeedback({ type: 'err', text: res.error || 'Failed to cancel.' });
                      }}
                      className="min-h-[40px] px-3 rounded-lg border border-red-200 text-red-700 text-xs font-semibold hover:bg-red-50 cursor-pointer"
                    >
                      Void Ticket
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: RECEIPTS & REFUNDS */}
      {tab === 'HISTORY' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <h2 className="font-display font-bold text-base text-royal-950">
              POS Sales &amp; Receipts History
            </h2>
            <span className="text-xs text-slate-500">
              Completed sales are immutable — refunds create audited adjustment entries
            </span>
          </div>
          <div className="divide-y divide-slate-100">
            {salesHistory.map((sale) => (
              <div
                key={sale.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-royal-950">
                      {sale.receiptNumber}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded font-semibold text-[11px] ${
                        sale.status === 'COMPLETED'
                          ? 'bg-emerald-50 text-emerald-800'
                          : sale.status === 'PARTIAL_REFUND'
                          ? 'bg-amber-50 text-amber-800'
                          : 'bg-red-50 text-red-700'
                      }`}
                    >
                      {sale.status}
                    </span>
                    <span className="text-slate-500">
                      {formatDateTime(sale.completedAt || sale.createdAt)} · {sale.cashierName}
                    </span>
                  </div>
                  <div className="text-slate-600">
                    {sale.items.map((i) => `${i.quantity}x ${i.productName}`).join(', ')}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Payments:{' '}
                    {sale.payments
                      .map((p) => `${p.method} ${formatTzs(p.amountTzs)}`)
                      .join(' + ')}
                    {sale.refunds.length > 0 && (
                      <span className="text-red-700 ml-2">
                        · Refunded:{' '}
                        {formatTzs(
                          sale.refunds.reduce((s, r) => s + r.refundAmountTzs, 0)
                        )}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="font-mono font-bold text-sm text-royal-950 tabular-nums mr-2">
                    {formatTzs(sale.totalTzs)}
                  </div>
                  <button
                    type="button"
                    onClick={() => setReceiptModalSale(sale)}
                    className="min-h-[38px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold text-royal-900 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Receipt</span>
                  </button>
                  {canRefund &&
                    (sale.status === 'COMPLETED' || sale.status === 'PARTIAL_REFUND') && (
                      <button
                        type="button"
                        onClick={() => openRefundDialog(sale)}
                        className="min-h-[38px] px-3 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Refund</span>
                      </button>
                    )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* MODAL: VARIANT / MODIFIER PICKER */}
      {pickerProduct && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
          onClick={() => setPickerProduct(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 max-w-md w-full max-h-[92dvh] overflow-y-auto p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-royal-950">
                {pickerProduct.name}
              </h3>
              <button
                type="button"
                onClick={() => setPickerProduct(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {pickerProduct.variants.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700">Select Variant</div>
                <div className="grid grid-cols-1 gap-2">
                  {pickerProduct.variants.map((v) => {
                    const inCartVar =
                      cartQtyMaps.byVariant[`${pickerProduct.id}__${v.id}`] || 0;
                    const remainingVar = getVariantTotalSellableQty(pickerProduct, v);
                    const onHand = Number((remainingVar + inCartVar).toFixed(4));
                    const varOut =
                      pickerProduct.trackStock &&
                      !business.allowNegativeStock &&
                      remainingVar <= 0;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        disabled={varOut}
                        onClick={() => setPickerVariantId(v.id)}
                        className={`p-3 rounded-xl border text-left text-xs flex items-center justify-between transition-colors ${
                          varOut
                            ? inCartVar > 0
                              ? 'border-red-300 bg-red-50/25 opacity-75 cursor-not-allowed'
                              : 'border-slate-200 bg-slate-50 opacity-55 cursor-not-allowed'
                            : pickerVariantId === v.id
                            ? inCartVar > 0
                              ? 'border-red-500 bg-red-50/40 ring-1 ring-red-500/20 cursor-pointer'
                              : 'border-royal-800 bg-blue-50/70 cursor-pointer'
                            : inCartVar > 0
                            ? 'border-red-300 bg-red-50/20 hover:border-red-400 cursor-pointer'
                            : 'border-slate-200 hover:border-slate-300 cursor-pointer'
                        }`}
                      >
                        <div>
                          <div className="font-bold text-royal-950 flex items-center gap-2 flex-wrap">
                            <span>{v.name}</span>
                            {inCartVar > 0 && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-red-600 tabular-nums">
                                <span className="w-4 h-4 rounded-full bg-red-600 text-white inline-flex items-center justify-center">
                                  <Check className="w-2.5 h-2.5 stroke-[3]" />
                                </span>
                                <span>
                                  {t(
                                    `Kikosini ×${Number(inCartVar.toFixed(2))}`,
                                    `In cart ×${Number(inCartVar.toFixed(2))}`
                                  )}
                                </span>
                              </span>
                            )}
                          </div>
                          <div className="text-slate-500 font-mono tabular-nums">
                            {v.sku} ·{' '}
                            {pickerProduct.trackStock ? (
                              <span
                                className={`font-semibold ${
                                  remainingVar <= 0
                                    ? 'text-red-600'
                                    : remainingVar <= pickerProduct.minStockLevel
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                                }`}
                              >
                                {t('Stoki iliyobaki:', 'Stock left:')} {remainingVar}
                                {inCartVar > 0 ? ` (${inCartVar} kikosini)` : ''}
                              </span>
                            ) : (
                              t('Haipimwi', 'Untracked')
                            )}
                          </div>
                        </div>
                        <div className="text-right font-mono font-bold text-royal-900 tabular-nums">
                          {(() => {
                            const vp = resolveEffectiveProductPrices(
                              pickerProduct,
                              effectiveBranchId,
                              v,
                              { requestedTier: priceTier, quantity: 1 }
                            );
                            return (
                              <>
                                <div>{formatTzs(vp.unitPriceTzs)}</div>
                                {vp.appliedTier === 'WHOLESALE' && vp.hasWholesaleDiscount && (
                                  <div className="text-[10px] font-sans font-semibold text-amber-800">
                                    Jumla
                                  </div>
                                )}
                              </>
                            );
                          })()}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {pickerProduct.modifiers.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700">Optional Add-ons</div>
                <div className="space-y-1.5">
                  {pickerProduct.modifiers.map((m) => {
                    const checked = pickerModifiers.includes(m.id);
                    return (
                      <label
                        key={m.id}
                        className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 text-xs cursor-pointer"
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setPickerModifiers((prev) =>
                                e.target.checked
                                  ? [...prev, m.id]
                                  : prev.filter((id) => id !== m.id)
                              )
                            }
                          />
                          <span className="font-medium text-slate-800">{m.name}</span>
                        </span>
                        <span className="font-mono text-royal-900">
                          +{formatTzs(m.priceDeltaTzs)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                const variant =
                  pickerProduct.variants.find((v) => v.id === pickerVariantId) || null;
                const mods = pickerProduct.modifiers.filter((m) =>
                  pickerModifiers.includes(m.id)
                );
                addProductToCart(pickerProduct, variant, mods);
                setPickerProduct(null);
              }}
              className="w-full min-h-[44px] rounded-xl bg-royal-900 hover:bg-royal-800 text-white text-xs font-bold cursor-pointer"
            >
              Add to Ticket
            </button>
          </div>
        </div>
      )}

      {/* MODAL: DOSE & QUANTITY CALCULATOR */}
      {doseModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
          onClick={() => setDoseModal(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 max-w-md w-full max-h-[92dvh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-display font-bold text-base sm:text-lg text-royal-950 flex items-center gap-2">
                  <Calculator className="w-5 h-5 text-amber-600" />
                  <span>Hesabu Idadi &amp; Dose ya Pesa</span>
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  <strong>{doseModal.product.name}</strong> · Bei:{' '}
                  <span className="font-mono font-bold text-royal-900">
                    {formatTzs(doseModal.unitPrice)}
                  </span>{' '}
                  kwa kila {doseModal.product.unitOfMeasure}
                </p>
                {doseModal.product.trackStock && (
                  <p className="text-[11px] font-mono font-semibold text-emerald-700 mt-1 tabular-nums">
                    {t('Stoki iliyopo rafuni:', 'Shelf stock available:')}{' '}
                    {Math.max(
                      0,
                      getVariantTotalSellableQty(
                        doseModal.product,
                        doseModal.variant,
                        doseModal.lineKey || undefined
                      )
                    )}{' '}
                    {doseModal.product.unitOfMeasure}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDoseModal(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Mode Switcher Tabs */}
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100 text-xs font-bold">
              <button
                type="button"
                onClick={() => setDoseMode('BY_QTY')}
                className={`min-h-[38px] rounded-lg transition-colors cursor-pointer ${
                  doseMode === 'BY_QTY'
                    ? 'bg-white text-royal-950 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                🔢 Weka Idadi ({doseModal.product.unitOfMeasure})
              </button>
              <button
                type="button"
                onClick={() => setDoseMode('BY_AMOUNT')}
                className={`min-h-[38px] rounded-lg transition-colors cursor-pointer ${
                  doseMode === 'BY_AMOUNT'
                    ? 'bg-white text-royal-950 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                💰 Pesa ya Mteja (Dose TZS)
              </button>
            </div>

            {/* TAB 1: KWA IDADI */}
            {doseMode === 'BY_QTY' && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Idadi ya {doseModal.product.unitOfMeasure} anazotaka mteja:
                  </label>
                  <input
                    type="number"
                    min={0.01}
                    step="any"
                    value={doseQtyInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDoseQtyInput(val);
                      const q = Number(val || 0);
                      setDoseAmountInput(String(Math.round(q * doseModal.unitPrice)));
                    }}
                    autoFocus
                    placeholder="Mfano: 10 au 20"
                    className="w-full h-12 px-4 rounded-xl border-2 border-royal-700 font-mono text-xl font-bold text-center text-royal-950 focus:outline-hidden focus:ring-2 focus:ring-royal-900"
                  />
                </div>

                <div>
                  <span className="text-[11px] font-semibold text-slate-500 mb-1.5 block">
                    Bonyeza Haraka Idadi:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {[1, 2, 4, 5, 10, 15, 20, 25, 30, 50, 100].map((num) => (
                      <button
                        key={num}
                        type="button"
                        onClick={() => {
                          setDoseQtyInput(String(num));
                          setDoseAmountInput(String(Math.round(num * doseModal.unitPrice)));
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold border transition-colors cursor-pointer ${
                          doseQtyInput === String(num)
                            ? 'bg-royal-900 text-white border-royal-900'
                            : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-amber-100 hover:border-amber-300'
                        }`}
                      >
                        {num}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200 text-xs flex items-center justify-between">
                  <span className="text-royal-950 font-medium">
                    Hesabu ya Mfumo:
                  </span>
                  <span className="font-mono font-extrabold text-sm text-royal-900">
                    {doseQtyInput || 0} × {formatTzs(doseModal.unitPrice)} ={' '}
                    {formatTzs(Math.round(Number(doseQtyInput || 0) * doseModal.unitPrice))}
                  </span>
                </div>
              </div>
            )}

            {/* TAB 2: KWA PESA / DOSE */}
            {doseMode === 'BY_AMOUNT' && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Mteja ana kiasi gani cha pesa taslimu (TZS)?
                  </label>
                  <input
                    type="number"
                    min={100}
                    step={100}
                    value={doseAmountInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDoseAmountInput(val);
                      const a = Number(val || 0);
                      const calculatedQty =
                        doseModal.unitPrice > 0 ? Number((a / doseModal.unitPrice).toFixed(2)) : 0;
                      setDoseQtyInput(String(calculatedQty));
                    }}
                    autoFocus
                    placeholder="Mfano: 1000 au 3000"
                    className="w-full h-12 px-4 rounded-xl border-2 border-emerald-600 font-mono text-xl font-bold text-center text-emerald-950 focus:outline-hidden focus:ring-2 focus:ring-emerald-800"
                  />
                </div>

                <div>
                  <span className="text-[11px] font-semibold text-slate-500 mb-1.5 block">
                    Bonyeza Haraka Pesa ya Dose:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {[200, 500, 1000, 1500, 2000, 3000, 4000, 5000, 10000].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => {
                          setDoseAmountInput(String(amt));
                          const calculatedQty =
                            doseModal.unitPrice > 0
                              ? Number((amt / doseModal.unitPrice).toFixed(2))
                              : 0;
                          setDoseQtyInput(String(calculatedQty));
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold border transition-colors cursor-pointer ${
                          doseAmountInput === String(amt)
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-950 hover:bg-emerald-100'
                        }`}
                      >
                        {formatTzs(amt, true)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs flex items-center justify-between">
                  <span className="text-emerald-950 font-medium">
                    Idadi Atakayopata:
                  </span>
                  <span className="font-mono font-extrabold text-sm text-emerald-900">
                    {doseQtyInput} {doseModal.product.unitOfMeasure} (TZS{' '}
                    {Number(doseAmountInput || 0).toLocaleString('en-US')})
                  </span>
                </div>
              </div>
            )}

            {/* Total Highlight & Confirmation */}
            <div className="p-3.5 rounded-xl bg-royal-950 text-white text-xs flex items-center justify-between">
              <div>
                <div className="text-[11px] text-amber-300 font-semibold uppercase">
                  Jumla ya Tiketi
                </div>
                <div className="font-bold">
                  {doseMode === 'BY_QTY'
                    ? `${doseQtyInput || 0} ${doseModal.product.unitOfMeasure}`
                    : `Dose ya TZS ${Number(doseAmountInput || 0).toLocaleString('en-US')}`}
                </div>
              </div>
              <div className="font-mono font-extrabold text-lg text-amber-400 tabular-nums">
                {doseMode === 'BY_QTY'
                  ? formatTzs(Math.round(Number(doseQtyInput || 0) * doseModal.unitPrice))
                  : formatTzs(Number(doseAmountInput || 0))}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDoseModal(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Ghairi
              </button>
              <button
                type="button"
                onClick={handleApplyDoseModal}
                className="min-h-[42px] px-6 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-bold flex items-center gap-2 cursor-pointer shadow-sm transition-colors"
              >
                <CheckCircle2 className="w-4 h-4 text-royal-950" />
                <span>Weka Kwenye Tiketi (Charge)</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {checkoutOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
          onClick={() => setCheckoutOpen(false)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full max-h-[92dvh] overflow-y-auto p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-display font-bold text-lg text-royal-950">
                  Complete Checkout
                </h3>
                <p className="text-xs text-slate-500">
                  Recorded payment methods (no direct bank/mobile API integration in DEMO)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCheckoutOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-royal-950 text-white rounded-xl p-4 flex items-center justify-between">
              <span className="text-xs uppercase tracking-wider text-blue-200">
                Total Receipt Due
              </span>
              <span className="font-mono text-2xl font-bold text-amber-300 tabular-nums">
                {formatTzs(cartTotals.totalTzs)}
              </span>
            </div>

            <SmsPaymentPasteBox
              compact
              onApply={(parsed) => {
                const smsAmount = parsed.amountTzs && parsed.amountTzs > 0 ? parsed.amountTzs : cartTotals.totalTzs;
                setPaymentSplits((prev) => {
                  const existingIdx = prev.findIndex(
                    (s) => s.method === 'MOBILE_MONEY' || s.method === 'BANK'
                  );
                  if (existingIdx >= 0) {
                    return prev.map((p, i) =>
                      i === existingIdx
                        ? {
                            ...p,
                            method: parsed.method,
                            amountTzs: smsAmount,
                            reference: parsed.reference || p.reference,
                          }
                        : p
                    );
                  }
                  if (prev.length === 1 && prev[0].method === 'CASH') {
                    if (smsAmount >= cartTotals.totalTzs) {
                      return [
                        {
                          method: parsed.method,
                          amountTzs: smsAmount,
                          reference: parsed.reference,
                        },
                      ];
                    }
                    return [
                      {
                        method: parsed.method,
                        amountTzs: smsAmount,
                        reference: parsed.reference,
                      },
                      {
                        method: 'CASH',
                        amountTzs: Math.max(0, cartTotals.totalTzs - smsAmount),
                      },
                    ];
                  }
                  return [
                    ...prev,
                    {
                      method: parsed.method,
                      amountTzs: smsAmount,
                      reference: parsed.reference,
                    },
                  ];
                });
                if (parsed.customerPhone && !receiptCustomerPhone) {
                  setReceiptCustomerPhone(parsed.customerPhone);
                }
              }}
            />

            <div className="space-y-2.5 max-h-[240px] overflow-y-auto">
              {paymentSplits.map((split, idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-xl border border-slate-200 space-y-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <select
                      value={split.method}
                      onChange={(e) => {
                        const m = e.target.value as PaymentMethodPos;
                        setPaymentSplits((prev) =>
                          prev.map((p, i) => (i === idx ? { ...p, method: m } : p))
                        );
                      }}
                      className="h-10 px-2.5 rounded-lg border border-slate-200 font-semibold"
                    >
                      <option value="CASH">Cash Drawer</option>
                      <option value="MOBILE_MONEY">Mobile Money (Recorded)</option>
                      <option value="BANK">Bank / Card (Recorded)</option>
                      {business.loyaltyEnabled && selectedCustomer && (
                        <option value="LOYALTY">
                          Loyalty Points ({selectedCustomer.loyaltyPoints} pts)
                        </option>
                      )}
                      {selectedCustomer?.allowCreditSales && (
                        <option value="CREDIT">Authorized Credit Account</option>
                      )}
                    </select>

                    <input
                      type="number"
                      min={0}
                      value={split.amountTzs}
                      onChange={(e) =>
                        setPaymentSplits((prev) =>
                          prev.map((p, i) =>
                            i === idx
                              ? { ...p, amountTzs: Math.max(0, Number(e.target.value || 0)) }
                              : p
                          )
                        )
                      }
                      className="flex-1 h-10 px-3 rounded-lg border border-slate-200 font-mono font-bold"
                    />

                    {paymentSplits.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setPaymentSplits((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="p-2 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  {(split.method === 'MOBILE_MONEY' || split.method === 'BANK') && (
                    <input
                      type="text"
                      value={split.reference || ''}
                      onChange={(e) =>
                        setPaymentSplits((prev) =>
                          prev.map((p, i) =>
                            i === idx ? { ...p, reference: e.target.value } : p
                          )
                        )
                      }
                      placeholder="Optional Lipa Namba / Bank slip ref"
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-200 font-mono text-xs"
                    />
                  )}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    setPaymentSplits((prev) => [
                      ...prev,
                      { method: 'MOBILE_MONEY', amountTzs: remainingDue },
                    ])
                  }
                  className="font-semibold text-royal-800 hover:underline cursor-pointer"
                >
                  + Add Split Payment Method
                </button>
                <button
                  type="button"
                  onClick={() => setProCalcTab('MIAMALA')}
                  className="font-semibold text-amber-800 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Calculator className="w-3.5 h-3.5" />
                  <span>{t('Kokotoa Chenji / Noti', 'Change / Notes Calc')}</span>
                </button>
              </div>
              <div className="font-mono font-bold tabular-nums">
                {remainingDue > 0 ? (
                  <span className="text-red-600">
                    Remaining: {formatTzs(remainingDue)}
                  </span>
                ) : (
                  <span className="text-emerald-700">
                    Change Due: {formatTzs(changeDue)}
                  </span>
                )}
              </div>
            </div>

            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional receipt notes..."
              className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs"
            />

            {changeDue > cashTendered && (
              <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                Change due cannot exceed cash tendered. Reduce non-cash payment amounts.
              </div>
            )}

            <button
              type="button"
              disabled={
                submitting || remainingDue > 0 || changeDue > cashTendered
              }
              onClick={() => void submitSale('COMPLETE')}
              className="w-full min-h-[48px] rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-45 text-royal-950 font-bold text-sm cursor-pointer"
            >
              {submitting ? 'Completing Sale...' : 'Confirm & Print Receipt'}
            </button>
          </div>
        </div>
      )}

      {/* MODAL: CAMERA BARCODE SCANNER */}
      {scannerOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
          onClick={() => setScannerOpen(false)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 max-w-md w-full max-h-[92dvh] overflow-y-auto p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-royal-950 flex items-center gap-2">
                <Camera className="w-4 h-4 text-royal-800" />
                <span>Barcode Scanner</span>
              </h3>
              <button
                type="button"
                onClick={() => setScannerOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-xl overflow-hidden bg-slate-900 aspect-video flex items-center justify-center">
              <video ref={videoRef} className="w-full h-full object-cover" muted playsInline />
            </div>

            {scannerError && (
              <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-3">
                {scannerError}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleBarcodeLookup(barcodeInput);
                setScannerOpen(false);
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={barcodeInput}
                onChange={(e) => setBarcodeInput(e.target.value)}
                placeholder="Type or paste barcode (e.g. 620100001001)"
                className="flex-1 h-11 px-3 rounded-xl border border-slate-200 font-mono text-xs"
              />
              <button
                type="submit"
                className="min-h-[44px] px-4 rounded-xl bg-royal-900 text-white text-xs font-bold cursor-pointer"
              >
                Add Item
              </button>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: PRINTABLE / SHAREABLE RECEIPT */}
      {receiptModalSale && (() => {
        const shareText = buildReceiptShareText(receiptModalSale);
        const mailTo = receiptCustomerEmail.trim();
        const mailSubject = `Risiti ${receiptModalSale.receiptNumber} · ${business.name}`;
        const dispatchReceipt = async (channel: 'WHATSAPP' | 'SMS' | 'EMAIL') => {
          if (!onSendDirectMessage) return;
          const recipient =
            channel === 'EMAIL' ? mailTo : receiptCustomerPhone.trim();
          if (!recipient) {
            setReceiptSendNotice({
              type: 'err',
              text:
                channel === 'EMAIL'
                  ? 'Weka barua pepe (Email) ya mteja kwanza.'
                  : 'Weka namba ya simu ya mteja kwanza.',
            });
            return;
          }
          setSendingReceiptChannel(channel);
          setReceiptSendNotice(null);
          let mediaPayload:
            | {
                mediaBase64: string;
                mediaMimeType: 'image/png';
                mediaFileName: string;
              }
            | undefined;
          if (channel === 'WHATSAPP' || channel === 'EMAIL') {
            try {
              const media = await generatePosReceiptMedia({
                business,
                branch: branches.find((b) => b.id === receiptModalSale.branchId),
                sale: receiptModalSale,
                customerPhone: receiptCustomerPhone.trim() || undefined,
                promoToken: receiptPromoToken,
                format: 'PNG',
              });
              mediaPayload = {
                mediaBase64: media.base64,
                mediaMimeType: media.mimeType,
                mediaFileName: media.fileName,
              };
            } catch {
              setReceiptSendNotice({
                type: 'err',
                text: 'Imeshindwa kuandaa picha ya risiti yenye muhuri. Inatuma ujumbe wa maandishi.',
              });
            }
          }
          const result = await onSendDirectMessage({
            channel,
            recipient,
            subject: mailSubject,
            body: shareText,
            relatedEntityType: 'POS_SALE',
            relatedEntityId: receiptModalSale.id,
            messageKind: 'RECEIPT',
            alsoQueueThankYou: receiptIncludeThankYou,
            customerName: receiptModalSale.customerName || 'Mteja Mpendwa',
            amountLabel: formatTzs(receiptModalSale.totalTzs),
            receiptRef: receiptModalSale.receiptNumber,
            ...mediaPayload,
          });
          setSendingReceiptChannel(null);
          setReceiptSendNotice({
            type: result.ok ? 'ok' : 'err',
            text: result.notice,
          });
        };
        const handleShareOrDownloadMedia = async (mode: 'SHARE' | 'DOWNLOAD') => {
          setExportingReceiptMedia(true);
          setReceiptSendNotice(null);
          try {
            const media = await generatePosReceiptMedia({
              business,
              branch: branches.find((b) => b.id === receiptModalSale.branchId),
              sale: receiptModalSale,
              customerPhone: receiptCustomerPhone.trim() || undefined,
              promoToken: receiptPromoToken,
              format: 'PNG',
            });
            if (mode === 'DOWNLOAD') {
              triggerDownloadBlob(media.blob, media.fileName);
              setReceiptSendNotice({
                type: 'ok',
                text: `${media.fileName} imepakuliwa ikiwa na Muhuri Rasmi wa AVALON.`,
              });
            } else {
              const outcome = await shareReceiptFileOrDownload(media, shareText);
              setReceiptSendNotice({
                type: 'ok',
                text:
                  outcome === 'SHARED'
                    ? 'Picha ya risiti yenye Muhuri wa AVALON imetumwa kupitia Share (WhatsApp).'
                    : `${media.fileName} imepakuliwa tayari kuituma kwa WhatsApp.`,
              });
            }
          } catch {
            setReceiptSendNotice({
              type: 'err',
              text: 'Imeshindwa kutengeneza picha ya risiti. Jaribu tena.',
            });
          } finally {
            setExportingReceiptMedia(false);
          }
        };

        return (
          <div
            className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
            onClick={() => setReceiptModalSale(null)}
          >
            <div
              className="bg-white rounded-2xl border border-slate-200 max-w-md w-full max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Sticky Top Header */}
              <div className="shrink-0 flex items-center justify-between gap-2 px-4 sm:px-5 py-3 border-b border-slate-100 bg-white no-print">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-display font-extrabold text-xs tracking-wider uppercase shrink-0">
                    SUCCESSFUL
                  </span>
                  <h3 className="font-display font-bold text-sm sm:text-base text-royal-950 truncate">
                    {t('Risiti ya Mauzo', 'Receipt Preview')}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setReceiptModalSale(null)}
                  className="min-h-[34px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                  <span>{t('Funga', 'Close')}</span>
                </button>
              </div>

              {/* Scrollable Middle Area (Receipt Paper + Share Controls) */}
              <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-3.5 space-y-3.5">
                <div className="border border-dashed border-slate-300 rounded-xl p-3.5 sm:p-4 font-mono text-xs space-y-2.5 bg-slate-50/50">
                  <div className="text-center border-b border-dashed border-slate-300 pb-2">
                    <div className="font-bold text-sm text-royal-950">
                      {business.name}
                    </div>
                    <div className="text-[11px] text-slate-600">
                      {branches.find((b) => b.id === receiptModalSale.branchId)?.name}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {receiptModalSale.receiptNumber} ·{' '}
                      {formatDateTime(
                        receiptModalSale.completedAt || receiptModalSale.createdAt
                      )}
                    </div>
                  </div>

                  <div className="space-y-1">
                    {receiptModalSale.items.map((li) => (
                      <div key={li.id} className="flex justify-between gap-2">
                        <span>
                          {li.quantity}× {li.productName}
                        </span>
                        <span className="tabular-nums shrink-0">{formatTzs(li.lineTotalTzs)}</span>
                      </div>
                    ))}
                  </div>

                  <div className="border-t border-dashed border-slate-300 pt-2 space-y-1 tabular-nums">
                    <div className="flex justify-between">
                      <span>Subtotal</span>
                      <span>{formatTzs(receiptModalSale.subtotalTzs)}</span>
                    </div>
                    {receiptModalSale.itemDiscountsTzs +
                      receiptModalSale.receiptDiscountTzs >
                      0 && (
                      <div className="flex justify-between text-amber-800">
                        <span>Discount</span>
                        <span>
                          -
                          {formatTzs(
                            receiptModalSale.itemDiscountsTzs +
                              receiptModalSale.receiptDiscountTzs
                          )}
                        </span>
                      </div>
                    )}
                    {receiptModalSale.taxTotalTzs > 0 && (
                      <div className="flex justify-between">
                        <span>Tax</span>
                        <span>{formatTzs(receiptModalSale.taxTotalTzs)}</span>
                      </div>
                    )}
                    <div className="flex justify-between font-bold text-sm text-royal-950 pt-1">
                      <span>TOTAL</span>
                      <span>{formatTzs(receiptModalSale.totalTzs)}</span>
                    </div>
                    {receiptModalSale.payments.map((p, idx) => (
                      <div key={idx} className="flex justify-between text-slate-600">
                        <span>Paid ({p.method})</span>
                        <span>{formatTzs(p.amountTzs)}</span>
                      </div>
                    ))}
                    {receiptModalSale.changeDueTzs > 0 && (
                      <div className="flex justify-between font-semibold">
                        <span>Change Due</span>
                        <span>{formatTzs(receiptModalSale.changeDueTzs)}</span>
                      </div>
                    )}
                  </div>

                  {receiptPromoToken && (
                    <div className="mt-2 rounded-lg bg-amber-50 border border-amber-300 px-3 py-2 text-center text-[11px] text-[#071942]">
                      <div className="font-extrabold uppercase tracking-wider text-amber-800">
                        ZAWADI YA PROMO SPIN TOKEN (BURE)
                      </div>
                      <div className="font-mono text-sm font-black mt-0.5">
                        {receiptPromoToken.promoCode} &middot; {formatTzs(receiptPromoToken.tokenAmountTzs)}
                      </div>
                      <div className="text-[10px] text-slate-600">
                        Kagua na tumia bure kwenye ukurasa wa /spin!
                      </div>
                    </div>
                  )}

                  <div className="pt-2 border-t border-dashed border-slate-300 flex items-center justify-between gap-3">
                    <div className="text-[10px] text-slate-500 leading-relaxed min-w-0">
                      <div>
                        Cashier: {receiptModalSale.cashierName} · Customer:{' '}
                        {receiptModalSale.customerName || 'Walk-in'}
                      </div>
                      <div className="font-semibold text-royal-900">
                        AVALON BUSINESS MANAGEMENT SYSTEM
                      </div>
                      <div className="text-[9px] text-slate-400">
                        {t('Imethibitishwa kwa Muhuri Rasmi', 'Verified Official Stamp')}
                      </div>
                    </div>
                    <AvalonOfficialSeal variant="royal_blue" size={68} rotateDeg={-10} />
                  </div>
                </div>

                <div className="space-y-2.5 no-print">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="tel"
                      value={receiptCustomerPhone}
                      onChange={(e) => setReceiptCustomerPhone(e.target.value)}
                      placeholder="Simu ya mteja (07XX / +255...)"
                      className="h-9 px-3 rounded-lg border border-slate-200 text-xs font-mono"
                    />
                    <input
                      type="email"
                      value={receiptCustomerEmail}
                      onChange={(e) => setReceiptCustomerEmail(e.target.value)}
                      placeholder="Email ya mteja (hiari)"
                      className="h-9 px-3 rounded-lg border border-slate-200 text-xs"
                    />
                  </div>

                  <label className="flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={receiptIncludeThankYou}
                      onChange={(e) => setReceiptIncludeThankYou(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>Ambatanisha ujumbe wa asante moja kwa moja kwa mteja</span>
                  </label>

                  {receiptSendNotice && (
                    <div
                      className={`text-[11px] rounded-xl px-3 py-2 border font-medium ${
                        receiptSendNotice.type === 'ok'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-red-50 border-red-200 text-red-800'
                      }`}
                    >
                      {receiptSendNotice.text}
                    </div>
                  )}

                  <div className="flex items-center gap-2 bg-emerald-50/70 border border-emerald-200 rounded-xl px-3 py-2 text-[11px] text-emerald-950 font-medium">
                    <FileText className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>
                      {t(
                        'WhatsApp & Email hutuma Picha ya Risiti (PNG) yenye Muhuri wa AVALON — inaonekana moja kwa moja bila kufungua PDF.',
                        'WhatsApp & Email automatically send a stamped AVALON PNG receipt image that opens inline.'
                      )}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={sendingReceiptChannel !== null || exportingReceiptMedia}
                      onClick={() => void dispatchReceipt('WHATSAPP')}
                      className="min-h-[40px] px-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {sendingReceiptChannel === 'WHATSAPP'
                          ? 'Inatuma...'
                          : 'WhatsApp Picha'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={sendingReceiptChannel !== null}
                      onClick={() => void dispatchReceipt('SMS')}
                      className="min-h-[40px] px-2 rounded-xl bg-royal-900 hover:bg-royal-800 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Smartphone className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                      <span>
                        {sendingReceiptChannel === 'SMS' ? 'Inatuma...' : 'SMS (0613)'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={sendingReceiptChannel !== null || exportingReceiptMedia}
                      onClick={() => void dispatchReceipt('EMAIL')}
                      className="min-h-[40px] px-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 disabled:opacity-60 text-xs font-semibold text-royal-950 flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Mail className="w-3.5 h-3.5 text-royal-800 shrink-0" />
                      <span>
                        {sendingReceiptChannel === 'EMAIL' ? 'Inatuma...' : 'Email Picha'}
                      </span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={exportingReceiptMedia}
                      onClick={() => void handleShareOrDownloadMedia('SHARE')}
                      className="min-h-[38px] px-2.5 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-60 text-xs font-bold text-emerald-950 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Share2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>
                        {exportingReceiptMedia
                          ? t('Inaandaa...', 'Preparing...')
                          : t('Shiriki Picha (PNG)', 'Share Image')}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={exportingReceiptMedia}
                      onClick={() => void handleShareOrDownloadMedia('DOWNLOAD')}
                      className="min-h-[38px] px-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-bold text-royal-950 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-royal-800 shrink-0" />
                      <span>
                        {t('Pakua Picha (PNG)', 'Download Image')}
                      </span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Sticky Bottom Action Bar (Always reachable without scrolling) */}
              <div className="shrink-0 px-4 sm:px-5 py-3 border-t border-slate-200 bg-slate-50 space-y-2 no-print">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center p-0.5 bg-slate-200/70 rounded-lg text-[11px] font-semibold">
                    {([58, 80] as const).map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => setThermalWidth(w)}
                        className={`px-2.5 py-1 rounded-md cursor-pointer ${
                          thermalWidth === w
                            ? 'bg-white text-royal-950 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        {w}mm
                      </button>
                    ))}
                  </div>
                  <span className="text-[11px] text-slate-500">
                    {t('Karatasi ya Thermal Printer', 'Thermal Printer Width')}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => void copyReceiptText(receiptModalSale)}
                    className="min-h-[40px] px-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-royal-900 flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>{copiedReceipt ? t('Imenakiliwa!', 'Copied!') : t('Nakili', 'Copy')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      printPosSaleThermalReceipt({
                        business,
                        branch: branches.find((b) => b.id === receiptModalSale.branchId),
                        sale: receiptModalSale,
                        promoToken: receiptPromoToken,
                        widthMm: thermalWidth,
                      })
                    }
                    className="min-h-[40px] px-2 rounded-xl bg-royal-900 hover:bg-royal-800 text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>{t(`Chapisha ${thermalWidth}mm`, `Print ${thermalWidth}mm`)}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setReceiptModalSale(null)}
                    className="min-h-[40px] px-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5 shrink-0" />
                    <span>{t('Funga', 'Close')}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL: ITEM-LEVEL OR FULL RECEIPT REFUND */}
      {refundTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
          onClick={() => setRefundTarget(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full max-h-[92dvh] overflow-y-auto p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-royal-950">
                Refund Receipt {refundTarget.receiptNumber}
              </h3>
              <button
                type="button"
                onClick={() => setRefundTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 max-h-[200px] overflow-y-auto text-xs">
              {refundTarget.items.map((li) => {
                const maxQty = Math.max(0, li.quantity - li.refundedQty);
                return (
                  <div
                    key={li.id}
                    className="p-2.5 rounded-xl border border-slate-200 flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold text-slate-900">{li.productName}</div>
                      <div className="text-slate-500">
                        Refundable: {maxQty} of {li.quantity}
                      </div>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={maxQty}
                      value={refundQtys[li.id] ?? 0}
                      onChange={(e) =>
                        setRefundQtys((prev) => ({
                          ...prev,
                          [li.id]: Math.max(0, Math.min(maxQty, Number(e.target.value || 0))),
                        }))
                      }
                      className="w-20 h-9 px-2 rounded-lg border border-slate-200 font-mono font-bold text-center"
                    />
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <select
                value={refundMethod}
                onChange={(e) =>
                  setRefundMethod(
                    e.target.value as 'CASH' | 'BANK' | 'MOBILE_MONEY' | 'CREDIT'
                  )
                }
                className="h-10 px-3 rounded-xl border border-slate-200 font-semibold"
              >
                <option value="CASH">Refund via Cash Drawer</option>
                <option value="MOBILE_MONEY">Refund via Mobile Money</option>
                <option value="BANK">Refund via Bank</option>
                <option value="CREDIT">Credit Account Adjustment</option>
              </select>

              <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={refundRestock}
                  onChange={(e) => setRefundRestock(e.target.checked)}
                />
                <span className="font-medium text-slate-800">Restock returned items</span>
              </label>
            </div>

            <textarea
              rows={2}
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              placeholder="Mandatory refund reason (min 5 characters)..."
              className="w-full p-3 rounded-xl border border-slate-200 text-xs"
            />

            <button
              type="button"
              disabled={submitting || refundReason.trim().length < 5}
              onClick={() => void submitRefund()}
              className="w-full min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-45 text-white text-xs font-bold cursor-pointer"
            >
              Confirm Audited Refund
            </button>
          </div>
        </div>
      )}

      {proCalcTab && (
        <AvalonSmartCalculatorModal
          isOpen={true}
          onClose={() => setProCalcTab(null)}
          initialTab={proCalcTab}
          initialAmount={cartTotals.totalTzs > 0 ? cartTotals.totalTzs : undefined}
          products={bizProducts}
          expectedCashTzs={openShift?.expectedCashTzs}
          applyButtonLabel={
            checkoutOpen
              ? t('Weka Kwenye Malipo ya Cash', 'Apply to Cash Payment')
              : undefined
          }
          onApplyAmount={
            checkoutOpen
              ? (amt) => {
                  setPaymentSplits((prev) => {
                    const cashIdx = prev.findIndex((p) => p.method === 'CASH');
                    if (cashIdx >= 0) {
                      return prev.map((p, i) =>
                        i === cashIdx ? { ...p, amountTzs: amt } : p
                      );
                    }
                    return [...prev, { method: 'CASH', amountTzs: amt }];
                  });
                }
              : undefined
          }
        />
      )}
    </div>
  );
};
