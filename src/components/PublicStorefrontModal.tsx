import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Store,
  ShoppingBag,
  ShoppingCart,
  MapPin,
  Phone,
  User,
  Truck,
  CheckCircle2,
  AlertCircle,
  Plus,
  Minus,
  Trash2,
  Sparkles,
  CreditCard,
  Search,
  Calculator,
  Check,
  Package,
  ZoomIn,
} from 'lucide-react';
import { formatTzs } from '../utils/formatters';
import {
  resolveEffectiveProductPrices,
  type PriceTier,
  type PublicBranchPriceOverride,
} from '../utils/pricing';
import { useLanguage } from '../i18n';
import { BankAndMobilePaymentHub } from './BankAndMobilePaymentHub';
import { QrCodeBox } from './QrCodeBox';
import { buildOrderTrackUrl, saveRecentCustomerOrder } from '../utils/customerOrdersStorage';

interface BusinessItem {
  id: string;
  name: string;
  industry?: string;
  allowNegativeStock: boolean;
}

interface BranchItem {
  id: string;
  name: string;
  code?: string;
  region: string;
  address: string;
  businessId?: string;
  businessName?: string;
  type: 'business';
}

interface CategoryItem {
  id: string;
  businessId: string;
  name: string;
}

interface ProductVariantItem {
  id: string;
  name: string;
  sku: string;
  priceTzs: number;
  wholesalePriceTzs?: number;
}

interface ProductModifierItem {
  id: string;
  name: string;
  priceDeltaTzs: number;
}

interface InventoryItem {
  businessId: string;
  branchId: string;
  productId: string;
  variantId: string | null;
  quantityOnHand: number;
}

interface ProductItem {
  id: string;
  businessId: string;
  categoryId?: string;
  name: string;
  sku?: string;
  imageUrl?: string;
  sellingPriceTzs: number;
  wholesalePriceTzs?: number;
  minWholesaleQty?: number;
  branchPrices?: Record<string, PublicBranchPriceOverride>;
  unitOfMeasure: string;
  minStockLevel: number;
  taxable?: boolean;
  taxRatePct?: number;
  trackStock: boolean;
  variants: ProductVariantItem[];
  modifiers: ProductModifierItem[];
}

interface CartLineItem {
  key: string;
  branchId: string;
  branchName: string;
  businessId: string;
  businessName: string;
  product: ProductItem;
  variant: ProductVariantItem | null;
  modifiers: ProductModifierItem[];
  quantity: number;
  unitPriceTzs: number;
}

interface PublicStorefrontModalProps {
  onClose: () => void;
  initialSearchQuery?: string;
  initialBranchId?: string;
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
      aria-label={`Idadi (${unit})`}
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
      className="w-16 h-8 px-1.5 rounded-lg border border-slate-300 text-center font-mono font-bold tabular-nums text-xs text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#071942]"
    />
  );
};

function makeLineKey(
  branchId: string,
  productId: string,
  variantId: string | null,
  modifiers: ProductModifierItem[]
): string {
  const modKey = modifiers
    .map((m) => m.id)
    .sort()
    .join(',');
  return `${branchId}::${productId}::${variantId || 'BASE'}::${modKey}`;
}

function formatLineLabel(line: CartLineItem): string {
  const parts: string[] = [line.product.name];
  if (line.variant) parts.push(`(${line.variant.name})`);
  if (line.modifiers.length > 0) {
    parts.push(`[+${line.modifiers.map((m) => m.name).join(', ')}]`);
  }
  return parts.join(' ');
}

export const PublicStorefrontModal: React.FC<PublicStorefrontModalProps> = ({
  onClose,
  initialSearchQuery = '',
  initialBranchId = '',
}) => {
  const { t } = useLanguage();
  const [businesses, setBusinesses] = useState<BusinessItem[]>([]);
  const [branches, setBranches] = useState<BranchItem[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(initialBranchId);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState<string>(initialSearchQuery);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('ALL');
  const [priceTier, setPriceTier] = useState<PriceTier>('RETAIL');

  const [cart, setCart] = useState<CartLineItem[]>([]);
  const [mobileCartOpen, setMobileCartOpen] = useState<boolean>(false);

  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [fulfillmentType, setFulfillmentType] = useState<'DELIVERY' | 'PICKUP'>('DELIVERY');
  const [paymentMethod, setPaymentMethod] = useState<'PAY_AT_STORE' | 'ONLINE'>('PAY_AT_STORE');
  const [deliveryAddress, setDeliveryAddress] = useState<string>('');
  const [deliveryDistanceKm, setDeliveryDistanceKm] = useState<number>(1.5);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [successOrder, setSuccessOrder] = useState<any | null>(null);
  const [showPaymentChannels, setShowPaymentChannels] = useState<boolean>(false);

  // Variant / modifier picker modal (matching PosTerminalView)
  const [pickerProduct, setPickerProduct] = useState<ProductItem | null>(null);
  const [pickerVariantId, setPickerVariantId] = useState<string | null>(null);
  const [pickerModifiers, setPickerModifiers] = useState<string[]>([]);
  const [zoomProduct, setZoomProduct] = useState<ProductItem | null>(null);
  const [brokenImageIds, setBrokenImageIds] = useState<Record<string, boolean>>({});

  // Dose & Quick Quantity Calculator Modal (matching PosTerminalView)
  const [doseModal, setDoseModal] = useState<{
    product: ProductItem;
    variant: ProductVariantItem | null;
    modifiers: ProductModifierItem[];
    lineKey?: string;
    unitPrice: number;
    initialQty: number;
  } | null>(null);
  const [doseMode, setDoseMode] = useState<'BY_QTY' | 'BY_AMOUNT'>('BY_QTY');
  const [doseQtyInput, setDoseQtyInput] = useState<string>('10');
  const [doseAmountInput, setDoseAmountInput] = useState<string>('1000');

  useEffect(() => {
    let active = true;
    void fetch('/api/public/storefront/data')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) {
          setBusinesses(Array.isArray(data.businesses) ? data.businesses : []);
          setBranches(Array.isArray(data.branches) ? data.branches : []);
          setCategories(Array.isArray(data.categories) ? data.categories : []);
          setProducts(Array.isArray(data.products) ? data.products : []);
          setInventory(Array.isArray(data.inventory) ? data.inventory : []);
          if (Array.isArray(data.branches) && data.branches.length > 0) {
            const hasRequested =
              initialBranchId && data.branches.some((b: BranchItem) => b.id === initialBranchId);
            setSelectedBranchId(hasRequested ? initialBranchId : data.branches[0].id);
          }
        }
      })
      .catch(() => {
        if (active) setError('Imeshindwa kupakia maduka na bidhaa.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const selectedBranch = useMemo(
    () => branches.find((b) => b.id === selectedBranchId) || null,
    [branches, selectedBranchId]
  );

  const selectedBusiness = useMemo(
    () => businesses.find((biz) => biz.id === selectedBranch?.businessId) || null,
    [businesses, selectedBranch]
  );

  const handleBranchChange = (nextBranchId: string) => {
    if (nextBranchId === selectedBranchId) return;
    setSelectedBranchId(nextBranchId);
    setSelectedCategoryId('ALL');
    setSearch('');
    setError(null);
  };

  const getBranchQty = (productId: string, variantId: string | null): number => {
    if (!selectedBranchId) return 0;
    const hit = inventory.find(
      (inv) =>
        inv.branchId === selectedBranchId &&
        inv.productId === productId &&
        (inv.variantId || null) === (variantId || null)
    );
    return hit ? Number(hit.quantityOnHand || 0) : 0;
  };

  const getProductTotalBranchQty = (productId: string): number => {
    if (!selectedBranchId) return 0;
    return Number(
      inventory
        .filter((inv) => inv.branchId === selectedBranchId && inv.productId === productId)
        .reduce((sum, inv) => sum + Number(inv.quantityOnHand || 0), 0)
        .toFixed(4)
    );
  };

  const getOtherBranchesQty = (productId: string): number => {
    if (!selectedBranch?.businessId) return 0;
    return inventory
      .filter(
        (inv) =>
          inv.businessId === selectedBranch.businessId &&
          inv.branchId !== selectedBranchId &&
          inv.productId === productId &&
          inv.quantityOnHand > 0
      )
      .reduce((sum, inv) => sum + Number(inv.quantityOnHand || 0), 0);
  };

  const bizCategories = useMemo(() => {
    if (!selectedBranch?.businessId) return categories;
    return categories.filter((c) => c.businessId === selectedBranch.businessId);
  }, [categories, selectedBranch]);

  const bizProducts = useMemo(() => {
    if (!selectedBranch?.businessId) return products;
    return products.filter((p) => p.businessId === selectedBranch.businessId);
  }, [products, selectedBranch]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bizProducts.filter((p) => {
      if (selectedCategoryId !== 'ALL' && p.categoryId !== selectedCategoryId) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q)
      );
    });
  }, [bizProducts, selectedCategoryId, search]);

  const addProductToCart = (
    product: ProductItem,
    variant: ProductVariantItem | null,
    modifiers: ProductModifierItem[],
    qtyToAdd = 1
  ) => {
    const branchId = selectedBranch?.id || selectedBranchId || '';
    const branchName = selectedBranch?.name || 'Duka';
    const businessId = selectedBranch?.businessId || product.businessId || '';
    const businessName = selectedBranch?.businessName || selectedBusiness?.name || '';
    const pricing = resolveEffectiveProductPrices(product, branchId, variant, {
      requestedTier: priceTier,
      quantity: qtyToAdd,
    });
    const modTotal = modifiers.reduce((s, m) => s + Number(m.priceDeltaTzs || 0), 0);
    const unitPriceTzs = pricing.unitPriceTzs + modTotal;
    const key = makeLineKey(branchId, product.id, variant?.id || null, modifiers);
    const roundedQty = Math.max(0.01, Number(qtyToAdd.toFixed(4)));

    setCart((prev) => {
      const existing = prev.find((item) => item.key === key);
      if (existing) {
        return prev.map((item) =>
          item.key === key
            ? { ...item, quantity: Number((item.quantity + roundedQty).toFixed(4)) }
            : item
        );
      }
      return [
        ...prev,
        {
          key,
          branchId,
          branchName,
          businessId,
          businessName,
          product,
          variant,
          modifiers,
          quantity: roundedQty,
          unitPriceTzs,
        },
      ];
    });
  };

  const setLineQuantity = (key: string, nextQty: number) => {
    if (nextQty <= 0) {
      setCart((prev) => prev.filter((item) => item.key !== key));
      return;
    }
    const rounded = Number(nextQty.toFixed(4));
    setCart((prev) =>
      prev.map((item) => (item.key === key ? { ...item, quantity: rounded } : item))
    );
  };

  const removeFromCart = (key: string) => {
    setCart((prev) => prev.filter((item) => item.key !== key));
  };

  const handleProductClick = (product: ProductItem) => {
    if (product.variants.length > 0 || product.modifiers.length > 0) {
      setPickerProduct(product);
      setPickerVariantId(product.variants[0]?.id || null);
      setPickerModifiers([]);
      return;
    }
    addProductToCart(product, null, [], 1);
  };

  const openDoseModalForProduct = (product: ProductItem) => {
    const defaultVariant = product.variants[0] || null;
    const existing = cart.find(
      (c) =>
        c.branchId === selectedBranchId &&
        c.product.id === product.id &&
        (c.variant?.id || null) === (defaultVariant?.id || null)
    );
    const initQty = existing ? existing.quantity : 1;
    const pricing = resolveEffectiveProductPrices(product, selectedBranchId, defaultVariant, {
      requestedTier: priceTier,
      quantity: initQty,
    });
    const modTotal = (existing?.modifiers || []).reduce((s, m) => s + Number(m.priceDeltaTzs || 0), 0);
    const unitPrice = pricing.unitPriceTzs + modTotal;
    setDoseModal({
      product,
      variant: defaultVariant,
      modifiers: existing?.modifiers || [],
      lineKey: existing?.key,
      unitPrice,
      initialQty: initQty,
    });
    setDoseMode('BY_QTY');
    setDoseQtyInput(String(initQty));
    setDoseAmountInput(String(Math.round(initQty * unitPrice)));
  };

  const openDoseModalForCartLine = (line: CartLineItem) => {
    const pricing = resolveEffectiveProductPrices(line.product, line.branchId, line.variant, {
      requestedTier: priceTier,
      quantity: line.quantity,
    });
    const modTotal = line.modifiers.reduce((s, m) => s + Number(m.priceDeltaTzs || 0), 0);
    const unitPrice = pricing.unitPriceTzs + modTotal;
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

  const commitDoseModal = () => {
    if (!doseModal) return;
    let finalQty = 1;
    if (doseMode === 'BY_QTY') {
      const q = Number(doseQtyInput);
      finalQty = Number.isFinite(q) && q > 0 ? Number(q.toFixed(4)) : 1;
    } else {
      const a = Number(doseAmountInput);
      if (Number.isFinite(a) && a > 0 && doseModal.unitPrice > 0) {
        finalQty = Math.max(0.01, Number((a / doseModal.unitPrice).toFixed(4)));
      }
    }

    if (doseModal.lineKey) {
      setLineQuantity(doseModal.lineKey, finalQty);
    } else {
      addProductToCart(doseModal.product, doseModal.variant, doseModal.modifiers, finalQty);
    }
    setDoseModal(null);
  };

  const getProductQtyInCart = (productId: string): number =>
    cart
      .filter((item) => item.branchId === selectedBranchId && item.product.id === productId)
      .reduce((sum, item) => sum + item.quantity, 0);

  const distinctCartBranches = useMemo(() => {
    const map = new Map<string, { branchId: string; branchName: string; count: number }>();
    for (const item of cart) {
      const existing = map.get(item.branchId);
      if (existing) {
        existing.count += item.quantity;
      } else {
        map.set(item.branchId, {
          branchId: item.branchId,
          branchName: item.branchName,
          count: item.quantity,
        });
      }
    }
    return Array.from(map.values());
  }, [cart]);

  const isMultiStoreCart = distinctCartBranches.length > 1;

  const getLinePricing = (item: CartLineItem) => {
    const pricing = resolveEffectiveProductPrices(item.product, item.branchId, item.variant, {
      requestedTier: priceTier,
      quantity: item.quantity,
    });
    const modTotal = item.modifiers.reduce((s, m) => s + Number(m.priceDeltaTzs || 0), 0);
    return {
      ...pricing,
      unitPriceWithMods: pricing.unitPriceTzs + modTotal,
    };
  };

  const itemsTotalTzs = cart.reduce(
    (sum, item) => sum + Math.round(item.quantity * getLinePricing(item).unitPriceWithMods),
    0
  );
  const totalUnitsInCart = Number(
    cart.reduce((sum, item) => sum + item.quantity, 0).toFixed(2)
  );

  const isDelivery = fulfillmentType === 'DELIVERY';
  const isFreeDelivery = isDelivery && deliveryDistanceKm <= 3.0;
  const deliveryFeeTzs = isDelivery && !isFreeDelivery ? 3000 : 0;
  const grandTotalTzs = itemsTotalTzs + deliveryFeeTzs;

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim() || !customerPhone.trim()) {
      setError('Tafadhali jaza jina lako na namba ya simu.');
      return;
    }
    if (cart.length === 0) {
      setError('Kikapu chako hakina bidhaa.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const payload = {
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        fulfillmentType,
        paymentMethod,
        deliveryAddress: deliveryAddress.trim(),
        deliveryDistanceKm,
        branchId: cart[0]?.branchId || selectedBranchId || undefined,
        businessId: cart[0]?.businessId || selectedBranch?.businessId || undefined,
        priceTier,
        items: cart.map((item) => {
          const lp = getLinePricing(item);
          return {
            productId: item.product.id,
            variantId: item.variant?.id || undefined,
            modifierIds: item.modifiers.map((m) => m.id),
            branchId: item.branchId,
            branchName: item.branchName,
            businessId: item.businessId,
            businessName: item.businessName,
            productName: formatLineLabel(item),
            quantity: item.quantity,
            unitPriceTzs: lp.unitPriceWithMods,
            totalPriceTzs: Math.round(item.quantity * lp.unitPriceWithMods),
            priceTier: lp.appliedTier,
          };
        }),
      };

      const res = await fetch('/api/public/storefront/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Imeshindwa kuweka oda.');
      }

      if (data.order?.trackingCode) {
        saveRecentCustomerOrder({
          trackingCode: data.order.trackingCode,
          orderId: data.order.id,
          totalAmountTzs: Number(data.order.totalAmountTzs || 0),
          status: data.order.status,
          paymentStatus: data.order.paymentStatus,
          storeName: data.order.isMultiStore
            ? `Maduka ${data.order.multiStoreCount || distinctCartBranches.length}`
            : selectedBranch?.name || selectedBusiness?.name || 'AVALON',
          createdAt: data.order.createdAt || new Date().toISOString(),
          expiresAt: data.order.expiresAt || null,
        });
      }

      setSuccessOrder(data.order);
      setCart([]);
      setMobileCartOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Imeshindwa kutuma oda.');
    } finally {
      setSubmitting(false);
    }
  };

  const allowNegativeStock = selectedBusiness?.allowNegativeStock ?? true;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-1.5 sm:p-4 overflow-hidden">
      <div className="bg-slate-50 rounded-2xl shadow-2xl max-w-7xl w-full h-[96vh] sm:h-[94vh] flex flex-col overflow-hidden border border-slate-200">
        {/* Header */}
        <div className="bg-[#071942] text-white px-4 sm:px-5 py-3 flex items-center justify-between border-b border-amber-400/20 shrink-0 gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-amber-400/20 border border-amber-400/40 flex items-center justify-center text-amber-300 shrink-0">
              <Store className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display font-bold text-sm sm:text-lg text-amber-300 truncate">
                {t('Duka la Mtandaoni — Chagua Duka & Bidhaa', 'Online Storefront — POS View')}
              </h2>
              <p className="text-[11px] sm:text-xs text-blue-200 truncate">
                {t(
                  'Chagua duka, bonyeza box ya bidhaa au "Dose / Idadi" kisha weka oda',
                  'Select a store, tap product boxes or "Dose / Idadi", then place order'
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!successOrder && !loading && (
              <button
                type="button"
                onClick={() => setMobileCartOpen((prev) => !prev)}
                className="lg:hidden min-h-[38px] px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#071942] font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer shadow-sm whitespace-nowrap shrink-0"
              >
                <ShoppingCart className="w-4 h-4 shrink-0" />
                <span>{cart.length > 0 ? `Weka Order (${totalUnitsInCart})` : 'Kikapu (0)'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Funga dirisha"
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-5">
          {successOrder ? (
            <div className="py-4 sm:py-6 space-y-6 max-w-3xl mx-auto">
              <div className="text-center space-y-3 max-w-xl mx-auto">
                <div className="w-14 h-14 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <h3 className="font-display font-extrabold text-xl sm:text-2xl text-slate-900">
                  Oda Yako Imepokewa Mafanikio!
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Namba ya Oda:{' '}
                  <strong className="text-emerald-700 font-mono">#{successOrder.id}</strong> · Jumla Kuu:{' '}
                  <strong className="text-slate-900 font-mono">
                    {formatTzs(Number(successOrder.totalAmountTzs || 0))}
                  </strong>
                  . Mhudumu wa duka ataikagua na kukutumia SMS kwenye namba{' '}
                  <strong className="text-slate-900">{successOrder.customerPhone}</strong>.
                </p>

                {successOrder.isMultiStore && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 font-semibold flex items-center justify-center gap-2">
                    <Store className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>
                      Oda ya Maduka Tofauti ({successOrder.multiStoreCount || 2} Maduka) — Malipo
                      yako ya jumla yataunganishwa kwa maduka yote yanayohusika.
                    </span>
                  </div>
                )}

                {successOrder.trackingCode && (
                  <div className="p-4 rounded-2xl bg-[#071942] text-white flex flex-col sm:flex-row items-center justify-between gap-4 text-left">
                    <div className="space-y-1 flex-1 min-w-0 text-center sm:text-left">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                        Code ya Kufuatilia Oda Yako (Imehifadhiwa kwenye Simu Hii)
                      </div>
                      <div className="font-mono font-extrabold text-xl sm:text-2xl tracking-widest text-amber-400">
                        {successOrder.trackingCode}
                      </div>
                      <div className="text-[11px] text-blue-200 leading-relaxed">
                        Scan QR hii au tumia &ldquo;Fuatilia Oda&rdquo; ukurasa wa mwanzo. Oda isiyolipiwa au iliyokamilika hufutwa baada ya masaa 72.
                      </div>
                    </div>
                    <QrCodeBox
                      value={buildOrderTrackUrl(successOrder.trackingCode)}
                      size={88}
                    />
                  </div>
                )}

                {successOrder.paymentMethod === 'PAY_AT_STORE' ? (
                  <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm text-emerald-900 font-medium space-y-1.5 text-left">
                    <div className="font-extrabold text-emerald-800 flex items-center gap-2">
                      <Store className="w-4 h-4 shrink-0" />
                      <span>Umechagua: Kulipia Dukani (Pay at Store)</span>
                    </div>
                    <p className="leading-relaxed">
                      Oda yako imetumwa kwa mhudumu wa duka. Ukifika dukani taja namba ya oda{' '}
                      <strong className="font-mono">#{String(successOrder.id || '').slice(-6)}</strong>,
                      lipa kiasi chako na mhudumu atathibitisha malipo (PAID) na kukukabidhi mzigo wako.
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-slate-600">
                    Unaweza kulipia sasa kupitia benki au simu hapa chini (jina:{' '}
                    <strong>MERKISEDECK</strong>).
                  </p>
                )}

                {successOrder.isFreeDelivery && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 font-bold flex items-center justify-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Umepewa OFFER YA FREE DELIVERY (kwa kuwa upo ndani ya km 3)!</span>
                  </div>
                )}
              </div>

              {successOrder.paymentMethod === 'PAY_AT_STORE' ? (
                <div className="space-y-3">
                  <div className="text-center">
                    <button
                      type="button"
                      onClick={() => setShowPaymentChannels((prev) => !prev)}
                      className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#071942] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <CreditCard className="w-3.5 h-3.5 text-amber-600" />
                      <span>
                        {showPaymentChannels
                          ? 'Ficha Akaunti za Malipo ya Simu/Benki'
                          : 'Ungependa kulipia kwa Benki/Simu badala yake? Bonyeza hapa'}
                      </span>
                    </button>
                  </div>
                  {showPaymentChannels && (
                    <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200">
                      <BankAndMobilePaymentHub
                        amountTzs={Number(successOrder.totalAmountTzs || 0)}
                        orderRef={String(successOrder.id || '').slice(-6)}
                        compact
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200">
                  <BankAndMobilePaymentHub
                    amountTzs={Number(successOrder.totalAmountTzs || 0)}
                    orderRef={String(successOrder.id || '').slice(-6)}
                    compact
                  />
                </div>
              )}

              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={() => setSuccessOrder(null)}
                  className="px-6 py-2.5 rounded-xl bg-[#071942] hover:bg-[#0b2459] text-white font-bold text-sm shadow cursor-pointer transition-colors"
                >
                  Agiza Tena / Endelea
                </button>
              </div>
            </div>
          ) : loading ? (
            <div className="py-20 text-center text-slate-500 font-medium text-sm">
              Inapakia maduka na bidhaa...
            </div>
          ) : branches.length === 0 ? (
            <div className="py-16 text-center max-w-md mx-auto space-y-2">
              <Store className="w-10 h-10 text-slate-300 mx-auto" />
              <h3 className="font-display font-bold text-base text-slate-800">
                Hakuna Duka Lililosajiliwa Bado
              </h3>
              <p className="text-xs text-slate-500">
                Ukurasa huu ni wa maduka na store pekee. Tafadhali rudi baadaye mara maduka
                yatakaposajiliwa.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {error && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setError(null)}
                    className="p-1 hover:opacity-70 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Step 1: POS-style Store / Branch Selector Header Bar */}
              <div className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    1. Chagua Duka / Tawi
                  </div>
                  <div className="font-display font-bold text-sm sm:text-base text-[#071942] truncate">
                    {selectedBranch
                      ? `${selectedBranch.businessName ? `${selectedBranch.businessName} — ` : ''}${selectedBranch.name}`
                      : 'Hakuna duka lililochaguliwa'}
                  </div>
                  {selectedBranch && (
                    <div className="text-[11px] text-slate-500 truncate">
                      {selectedBranch.region} · {selectedBranch.address}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Chagua Duka"
                    value={selectedBranchId}
                    onChange={(e) => handleBranchChange(e.target.value)}
                    className="h-10 px-3 rounded-xl border border-slate-300 bg-slate-50 text-xs sm:text-sm font-semibold text-[#071942] focus:outline-none focus:ring-2 focus:ring-[#071942] max-w-full"
                  >
                    {branches.map((b) => {
                      const inCartCount = cart
                        .filter((it) => it.branchId === b.id)
                        .reduce((s, it) => s + it.quantity, 0);
                      return (
                        <option key={b.id} value={b.id}>
                          {b.businessName ? `${b.businessName} · ` : ''}
                          {b.name}
                          {b.region ? ` (${b.region})` : ''}
                          {inCartCount > 0 ? ` — Kikapuni: ×${Number(inCartCount.toFixed(1))}` : ''}
                        </option>
                      );
                    })}
                  </select>

                  <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 shrink-0">
                    <button
                      type="button"
                      onClick={() => setPriceTier('RETAIL')}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-all ${
                        priceTier === 'RETAIL'
                          ? 'bg-[#071942] text-white shadow-xs'
                          : 'text-slate-700 hover:bg-white'
                      }`}
                    >
                      Rejareja
                    </button>
                    <button
                      type="button"
                      onClick={() => setPriceTier('WHOLESALE')}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-all ${
                        priceTier === 'WHOLESALE'
                          ? 'bg-amber-400 text-[#071942] shadow-xs'
                          : 'text-slate-700 hover:bg-white'
                      }`}
                    >
                      Jumla
                    </button>
                  </div>

                  <span className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold whitespace-nowrap">
                    {bizProducts.length} Bidhaa
                  </span>
                </div>
              </div>

              {/* POS Main Layout: Left Product Grid Boxes | Right Ticket / Cart & Checkout */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                {/* LEFT COLUMN: Search, Category Chips & POS Boxed Product Grid */}
                <div className="lg:col-span-7 xl:col-span-8 space-y-3">
                  {/* Search & Category Chips */}
                  <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2.5">
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Tafuta jina la bidhaa au SKU..."
                        className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#071942]"
                      />
                    </div>

                    <div className="flex items-center gap-2 overflow-x-auto pb-1">
                      <button
                        type="button"
                        onClick={() => setSelectedCategoryId('ALL')}
                        className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                          selectedCategoryId === 'ALL'
                            ? 'bg-[#071942] text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        Zote ({bizProducts.length})
                      </button>
                      {bizCategories.map((cat) => (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setSelectedCategoryId(cat.id)}
                          className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                            selectedCategoryId === cat.id
                              ? 'bg-[#071942] text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {cat.name}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* POS Product Grid Boxes */}
                  {filteredProducts.length === 0 ? (
                    <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center text-slate-500 text-xs sm:text-sm font-medium">
                      Hakuna bidhaa zilizopatikana kwenye duka hili kwa kigezo ulichochagua.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 pt-2">
                      {filteredProducts.map((prod) => {
                        const hasInventoryRows = inventory.some(
                          (inv) => inv.branchId === selectedBranchId && inv.productId === prod.id
                        );
                        const onHandQty =
                          prod.trackStock && hasInventoryRows
                            ? getProductTotalBranchQty(prod.id)
                            : null;
                        const inCartQty = getProductQtyInCart(prod.id);
                        const remainingQty =
                          onHandQty !== null
                            ? Number((onHandQty - inCartQty).toFixed(4))
                            : null;
                        const otherBranchQty =
                          prod.trackStock && onHandQty !== null && onHandQty <= 0
                            ? getOtherBranchesQty(prod.id)
                            : 0;
                        const isOut =
                          prod.trackStock &&
                          !allowNegativeStock &&
                          remainingQty !== null &&
                          remainingQty <= 0;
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
                              if (!isOut) handleProductClick(prod);
                            }}
                            onKeyDown={(e) => {
                              if (!isOut && (e.key === 'Enter' || e.key === ' ')) {
                                e.preventDefault();
                                handleProductClick(prod);
                              }
                            }}
                            className={`relative text-left border rounded-2xl p-3 flex flex-col justify-between gap-2.5 min-h-[144px] transition-all shadow-xs ${
                              isOut
                                ? inCartQty > 0
                                  ? 'border-red-400 ring-1 ring-red-500/20 bg-red-50/20 opacity-85 cursor-not-allowed'
                                  : 'border-red-200/80 bg-slate-50/70 opacity-70 cursor-not-allowed'
                                : inCartQty > 0
                                ? 'border-red-500 ring-2 ring-red-500/25 bg-red-50/20 hover:border-red-600 hover:shadow-md active:scale-[0.99] cursor-pointer'
                                : 'bg-white border-slate-200 hover:border-[#071942] hover:shadow-md active:scale-[0.99] cursor-pointer'
                            }`}
                          >
                            {inCartQty > 0 && (
                              <span
                                aria-label="Tayari ipo kikosini"
                                title="Bidhaa hii tayari umeichagua kikosini"
                                className="absolute -top-2 -right-2 z-10 w-6 h-6 rounded-full bg-red-600 text-white flex items-center justify-center shadow-md ring-2 ring-white pointer-events-none"
                              >
                                <Check className="w-3.5 h-3.5 stroke-[3]" />
                              </span>
                            )}
                            <div>
                              {prod.imageUrl && !brokenImageIds[prod.id] ? (
                                <div className="relative h-28 w-full rounded-xl bg-slate-100 border border-slate-100 overflow-hidden mb-2">
                                  <img
                                    src={prod.imageUrl}
                                    alt={prod.name}
                                    loading="lazy"
                                    referrerPolicy="no-referrer"
                                    onError={() =>
                                      setBrokenImageIds((prev) => ({ ...prev, [prod.id]: true }))
                                    }
                                    className="w-full h-full object-cover"
                                  />
                                  <button
                                    type="button"
                                    aria-label={t(`Kuza picha ya ${prod.name}`, `Zoom ${prod.name}`)}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setZoomProduct(prod);
                                    }}
                                    className="absolute bottom-1.5 right-1.5 w-7 h-7 rounded-lg bg-slate-950/65 hover:bg-slate-950/85 text-white flex items-center justify-center cursor-pointer transition-colors"
                                  >
                                    <ZoomIn className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <div className="h-14 w-full rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-center mb-2">
                                  <Package className="w-6 h-6 text-slate-300" />
                                </div>
                              )}
                              <div className="flex items-center justify-between gap-1 text-[10px] font-mono text-slate-500">
                                <span className="truncate">{prod.sku || 'BIDHAA'}</span>
                                {inCartQty > 0 ? (
                                  <span className="inline-flex items-center gap-0.5 font-sans font-extrabold text-red-600 tabular-nums pr-3 shrink-0">
                                    <Check className="w-3 h-3 stroke-[3] shrink-0" />
                                    <span>Kikosini: ×{Number(inCartQty.toFixed(2))}</span>
                                  </span>
                                ) : prod.taxable ? (
                                  <span className="text-[#071942] font-semibold">
                                    +{prod.taxRatePct}%
                                  </span>
                                ) : null}
                              </div>
                              <div className="mt-1 font-display font-bold text-xs sm:text-sm text-[#071942] line-clamp-2 leading-snug">
                                {prod.name}
                              </div>
                              {(prod.variants.length > 0 || prod.modifiers.length > 0) && (
                                <div className="mt-1 text-[10px] text-amber-700 font-semibold">
                                  {prod.variants.length > 0
                                    ? `${prod.variants.length} aina`
                                    : ''}
                                  {prod.variants.length > 0 && prod.modifiers.length > 0
                                    ? ' · '
                                    : ''}
                                  {prod.modifiers.length > 0
                                    ? `${prod.modifiers.length} nyongeza`
                                    : ''}
                                </div>
                              )}
                              {otherBranchQty > 0 && (
                                <div className="mt-1 text-[10px] text-amber-700 font-semibold">
                                  Stoki ({otherBranchQty}) ipo tawi jingine
                                </div>
                              )}
                            </div>

                            <div className="space-y-2 pt-2 border-t border-slate-100">
                              {remainingQty !== null ? (
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between gap-1 text-[11px] leading-none">
                                    <span className="text-slate-500 font-medium">Stoki:</span>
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
                                          ? '0 (Zote kikapuni)'
                                          : '0 (Imeisha)'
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
                                  <span>Stoki:</span>
                                  <span>Inapatikana</span>
                                </div>
                              )}

                              <div className="flex flex-col gap-1.5 pt-0.5">
                                {(() => {
                                  const displayPricing = resolveEffectiveProductPrices(
                                    prod,
                                    selectedBranchId,
                                    null,
                                    { requestedTier: priceTier, quantity: 1 }
                                  );
                                  return (
                                    <div className="flex items-baseline justify-between gap-1.5 min-w-0 flex-wrap">
                                      <span className="font-mono font-extrabold text-xs sm:text-sm text-[#071942] tabular-nums whitespace-nowrap">
                                        {formatTzs(displayPricing.unitPriceTzs)}
                                      </span>
                                      <span className="text-[10px] text-slate-500 whitespace-nowrap">
                                        / {prod.unitOfMeasure}
                                        {displayPricing.appliedTier === 'WHOLESALE' &&
                                        displayPricing.hasWholesaleDiscount
                                          ? ' · Jumla'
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
                                  className="w-full h-7 px-2 rounded-lg bg-amber-100 hover:bg-amber-200 disabled:opacity-50 text-[#071942] text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors shadow-xs"
                                  title="Chagua idadi au hesabu dose ya pesa"
                                >
                                  <Calculator className="w-3 h-3 shrink-0" />
                                  <span>Dose / Idadi</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Mobile Backdrop for Cart Drawer */}
                {mobileCartOpen && (
                  <div
                    className="lg:hidden fixed inset-0 z-40 bg-slate-950/50 backdrop-blur-xs"
                    onClick={() => setMobileCartOpen(false)}
                  />
                )}

                {/* RIGHT COLUMN: Live Cart Ticket & Checkout Form */}
                <aside
                  className={`lg:col-span-5 xl:col-span-4 bg-white border border-slate-200 rounded-2xl p-4 space-y-4 ${
                    mobileCartOpen
                      ? 'fixed inset-x-3 bottom-3 top-16 z-50 shadow-2xl overflow-y-auto lg:static lg:inset-auto lg:z-auto lg:shadow-none'
                      : 'hidden lg:block'
                  }`}
                >
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <div>
                      <h3 className="font-display font-bold text-sm sm:text-base text-[#071942] flex items-center gap-2">
                        <ShoppingBag className="w-4 h-4 text-[#071942]" />
                        <span>Kikapu Chako</span>
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        {isMultiStoreCart
                          ? `Maduka ${distinctCartBranches.length} tofauti`
                          : selectedBranch?.name || 'Duka'}{' '}
                        · {totalUnitsInCart} bidhaa
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {cart.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setCart([])}
                          className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                        >
                          Futa Zote
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setMobileCartOpen(false)}
                        className="lg:hidden p-1 rounded-lg bg-slate-100 text-slate-700 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {isMultiStoreCart && (
                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-[11px] text-amber-950 font-medium leading-snug">
                      <span className="font-extrabold text-amber-900">
                        Oda ya Maduka Tofauti ({distinctCartBranches.length} Maduka):
                      </span>{' '}
                      Bidhaa zako zote zitawekwa kwenye oda moja na utalipa{' '}
                      <strong>Jumla Kuu moja tu</strong> ({formatTzs(grandTotalTzs)}).
                    </div>
                  )}

                  {/* Cart Lines */}
                  {cart.length === 0 ? (
                    <div className="py-6 text-center text-slate-400 text-xs italic bg-slate-50 rounded-xl border border-dashed border-slate-200 px-3">
                      Kikapu hakina bidhaa bado. Bonyeza box ya bidhaa au kitufe cha{' '}
                      <strong className="text-slate-600">Dose / Idadi</strong> kushoto (unaweza kuchanganya bidhaa za maduka tofauti).
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-[240px] overflow-y-auto pr-1">
                      {cart.map((item) => {
                        const lp = getLinePricing(item);
                        return (
                          <div
                            key={item.key}
                            className="bg-slate-50 p-2.5 rounded-xl border border-slate-200 space-y-2 text-xs"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <p className="font-bold text-slate-900 leading-snug">
                                  {formatLineLabel(item)}
                                </p>
                                <p className="text-[11px] text-slate-500 font-mono">
                                  {formatTzs(lp.unitPriceWithMods)} / {item.product.unitOfMeasure}
                                  {lp.appliedTier === 'WHOLESALE' && lp.hasWholesaleDiscount && (
                                    <span className="ml-1.5 font-sans font-semibold text-amber-800">
                                      {lp.autoWholesaleTriggered ? '(Jumla auto)' : '(Jumla)'}
                                    </span>
                                  )}
                                </p>
                                <p className="text-[10px] text-[#071942] font-semibold truncate">
                                  Duka: {item.businessName ? `${item.businessName} · ` : ''}
                                  {item.branchName}
                                </p>
                              </div>
                              <div className="text-right shrink-0">
                                <p className="font-mono font-extrabold text-emerald-700">
                                  {formatTzs(Math.round(item.quantity * lp.unitPriceWithMods))}
                                </p>
                              </div>
                            </div>

                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setLineQuantity(
                                    item.key,
                                    Number((item.quantity - 1).toFixed(4))
                                  )
                                }
                                className="w-8 h-8 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 flex items-center justify-center cursor-pointer"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <QtyInput
                                value={item.quantity}
                                unit={item.product.unitOfMeasure}
                                onCommit={(next) => setLineQuantity(item.key, next)}
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setLineQuantity(
                                    item.key,
                                    Number((item.quantity + 1).toFixed(4))
                                  )
                                }
                                className="w-8 h-8 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 flex items-center justify-center cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openDoseModalForCartLine(item)}
                                className="h-8 px-2 rounded-lg bg-amber-100 hover:bg-amber-200 text-[#071942] font-bold text-[10px] inline-flex items-center gap-1 cursor-pointer"
                                title="Badili idadi au dose ya pesa"
                              >
                                <Calculator className="w-3 h-3" />
                                <span>Dose</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => removeFromCart(item.key)}
                                className="w-8 h-8 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center cursor-pointer"
                                aria-label="Ondoa bidhaa"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Customer Checkout Form */}
                  <form
                    onSubmit={handleSubmitOrder}
                    id="storefront-checkout-form"
                    className="space-y-2.5 pt-2 border-t border-slate-100"
                  >
                    <h4 className="font-display font-bold text-[11px] uppercase tracking-wider text-slate-700">
                      3. Taarifa za Mteja &amp; Usafirishaji
                    </h4>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Jina Lako *
                        </label>
                        <div className="relative">
                          <User className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                          <input
                            type="text"
                            required
                            placeholder="Mf. Juma Mwinyi"
                            value={customerName}
                            onChange={(e) => setCustomerName(e.target.value)}
                            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-xs bg-white focus:ring-2 focus:ring-[#071942] outline-none font-medium"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Namba ya Simu (SMS) *
                        </label>
                        <div className="relative">
                          <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                          <input
                            type="tel"
                            required
                            placeholder="Mf. 0712345678"
                            value={customerPhone}
                            onChange={(e) => setCustomerPhone(e.target.value)}
                            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-xs bg-white focus:ring-2 focus:ring-[#071942] outline-none font-medium"
                          />
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Aina ya Kupokea Bidhaa
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setFulfillmentType('DELIVERY')}
                          className={`py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                            fulfillmentType === 'DELIVERY'
                              ? 'bg-[#071942] text-white border-[#071942]'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          Lete (Delivery)
                        </button>
                        <button
                          type="button"
                          onClick={() => setFulfillmentType('PICKUP')}
                          className={`py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                            fulfillmentType === 'PICKUP'
                              ? 'bg-[#071942] text-white border-[#071942]'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          Chukua Dukani
                        </button>
                      </div>
                    </div>

                    {fulfillmentType === 'DELIVERY' && (
                      <div className="space-y-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            Anwani / Eneo la Kuletewa
                          </label>
                          <div className="relative">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                            <input
                              type="text"
                              placeholder="Mf. Kariakoo, Msimbazi Street"
                              value={deliveryAddress}
                              onChange={(e) => setDeliveryAddress(e.target.value)}
                              className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs bg-white focus:ring-2 focus:ring-[#071942] outline-none"
                            />
                          </div>
                        </div>

                        <div>
                          <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 mb-1 gap-2">
                            <span>Umbali: {deliveryDistanceKm} km</span>
                            <span
                              className={
                                deliveryDistanceKm <= 3.0
                                  ? 'text-emerald-600 font-extrabold'
                                  : 'text-slate-500'
                              }
                            >
                              {deliveryDistanceKm <= 3.0
                                ? 'Free Delivery (≤ 3km)'
                                : '3,000 TZS'}
                            </span>
                          </div>
                          <input
                            type="range"
                            min="0.5"
                            max="15"
                            step="0.5"
                            value={deliveryDistanceKm}
                            onChange={(e) => setDeliveryDistanceKm(Number(e.target.value))}
                            className="w-full accent-[#071942] cursor-pointer"
                          />
                        </div>
                      </div>
                    )}
                    {/* 4. Payment Method Selector (Pay at Store vs Pay Online) */}
                    <div className="pt-2 border-t border-slate-100 space-y-1.5">
                      <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                        4. Njia ya Malipo
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
                        <button
                          type="button"
                          onClick={() => setPaymentMethod('PAY_AT_STORE')}
                          className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                            paymentMethod === 'PAY_AT_STORE'
                              ? 'bg-emerald-50 border-emerald-600 ring-1 ring-emerald-500/30'
                              : 'bg-white border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-extrabold text-[#071942]">
                              Lipa Dukani (Pay at Store)
                            </span>
                            {paymentMethod === 'PAY_AT_STORE' && (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                            )}
                          </div>
                          <p className="text-[10px] text-slate-600 mt-0.5 leading-snug">
                            Lipa ukiwa dukani — mhudumu atathibitisha malipo na kukupa oda yako.
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => setPaymentMethod('ONLINE')}
                          className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                            paymentMethod === 'ONLINE'
                              ? 'bg-blue-50 border-[#071942] ring-1 ring-[#071942]/20'
                              : 'bg-white border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-extrabold text-[#071942]">
                              Lipa Sasa (Benki / Simu)
                            </span>
                            {paymentMethod === 'ONLINE' && (
                              <CheckCircle2 className="w-4 h-4 text-[#071942] shrink-0" />
                            )}
                          </div>
                          <p className="text-[10px] text-slate-600 mt-0.5 leading-snug">
                            NMB, Equity, CRDB, M-Pesa, HaloPesa (jina: <strong>MERKISEDECK</strong>).
                          </p>
                        </button>
                      </div>
                    </div>
                  </form>

                  {/* Summary & Submit */}
                  <div className="border-t border-slate-200 pt-3 space-y-2.5">
                    <div className="space-y-1 text-xs">
                      <div className="flex justify-between text-slate-600">
                        <span>Jumla ya Bidhaa:</span>
                        <span className="font-mono font-bold">{formatTzs(itemsTotalTzs)}</span>
                      </div>
                      {fulfillmentType === 'DELIVERY' && (
                        <div className="flex justify-between text-slate-600">
                          <span>Usafiri (Delivery):</span>
                          <span
                            className={
                              isFreeDelivery
                                ? 'text-emerald-600 font-extrabold'
                                : 'font-mono font-bold'
                            }
                          >
                            {isFreeDelivery ? 'BURE (≤ 3km)' : formatTzs(deliveryFeeTzs)}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between text-sm font-extrabold text-slate-900 border-t border-slate-200 pt-1.5">
                        <span>Jumla Kuu:</span>
                        <span className="font-mono text-amber-700">
                          {formatTzs(grandTotalTzs)}
                        </span>
                      </div>
                    </div>

                    <button
                      type="submit"
                      form="storefront-checkout-form"
                      disabled={submitting || cart.length === 0}
                      className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-extrabold text-xs sm:text-sm shadow-md transition-colors flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Truck className="w-4 h-4" />
                      <span>
                        {submitting
                          ? 'Inatuma Oda...'
                          : `Weka Order Sasa (${formatTzs(grandTotalTzs)})`}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowPaymentChannels((prev) => !prev)}
                      className="w-full py-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-300 text-[#071942] font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <CreditCard className="w-3.5 h-3.5 text-amber-600" />
                      <span>
                        {showPaymentChannels
                          ? 'Ficha Akaunti za Malipo'
                          : 'Tazama Akaunti za Malipo (NMB, Equity, CRDB, Simu)'}
                      </span>
                    </button>
                  </div>
                </aside>
              </div>

              {showPaymentChannels && (
                <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200">
                  <BankAndMobilePaymentHub
                    amountTzs={grandTotalTzs > 0 ? grandTotalTzs : undefined}
                    compact
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Bottom "Weka Order Sasa / Place Order" Action Bar when items are selected */}
        {!successOrder && !loading && cart.length > 0 && !mobileCartOpen && (
          <div className="shrink-0 bg-[#071942] border-t-2 border-amber-400 px-3 sm:px-5 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom,0px))] flex items-center justify-between gap-3 shadow-2xl">
            <div className="min-w-0 text-white">
              <div className="text-[11px] text-amber-300 font-bold truncate">
                Umechagua bidhaa {totalUnitsInCart}
                {isMultiStoreCart ? ` (Maduka ${distinctCartBranches.length})` : ''} ·{' '}
                {paymentMethod === 'PAY_AT_STORE' ? 'Lipa Dukani' : 'Lipa Benki/Simu'}
              </div>
              <div className="font-mono font-extrabold text-sm sm:text-base text-white tabular-nums">
                {formatTzs(grandTotalTzs)}
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                  setMobileCartOpen(true);
                } else {
                  const formEl = document.getElementById('storefront-checkout-form');
                  formEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  const firstInput = formEl?.querySelector('input');
                  if (firstInput instanceof HTMLInputElement) {
                    firstInput.focus();
                  }
                }
              }}
              className="min-h-[44px] px-4 sm:px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-extrabold text-xs sm:text-sm inline-flex items-center gap-2 shadow-lg cursor-pointer shrink-0 transition-colors whitespace-nowrap"
            >
              <ShoppingBag className="w-4 h-4 shrink-0" />
              <span>Weka Order Sasa</span>
            </button>
          </div>
        )}
      </div>

      {/* MODAL: VARIANT / MODIFIER PICKER (matching PosTerminalView) */}
      {pickerProduct && (
        <div className="fixed inset-0 z-[60] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-[#071942]">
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
                <div className="text-xs font-semibold text-slate-700">Chagua Aina / Size</div>
                <div className="grid grid-cols-1 gap-2">
                  {pickerProduct.variants.map((v) => {
                    const ownQty = getBranchQty(pickerProduct.id, v.id);
                    const pooledQty = Math.max(0, getBranchQty(pickerProduct.id, null));
                    const qty = Number((ownQty + pooledQty).toFixed(4));
                    const inCartVar = cart
                      .filter(
                        (item) =>
                          item.branchId === selectedBranchId &&
                          item.product.id === pickerProduct.id &&
                          (item.variant?.id || null) === v.id
                      )
                      .reduce((sum, item) => sum + item.quantity, 0);
                    const hasInv = inventory.some(
                      (inv) =>
                        inv.branchId === selectedBranchId &&
                        inv.productId === pickerProduct.id &&
                        (inv.variantId === v.id || (inv.variantId || null) === null)
                    );
                    return (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => setPickerVariantId(v.id)}
                        className={`p-3 rounded-xl border text-left text-xs flex items-center justify-between cursor-pointer ${
                          pickerVariantId === v.id
                            ? inCartVar > 0
                              ? 'border-red-500 bg-red-50/40 ring-1 ring-red-500/20'
                              : 'border-[#071942] bg-blue-50/70'
                            : inCartVar > 0
                            ? 'border-red-300 bg-red-50/20 hover:bg-red-50/40'
                            : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <div>
                          <div className="font-bold text-[#071942] flex items-center gap-2 flex-wrap">
                            <span>{v.name}</span>
                            {inCartVar > 0 && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-red-600 tabular-nums">
                                <span className="w-4 h-4 rounded-full bg-red-600 text-white inline-flex items-center justify-center">
                                  <Check className="w-2.5 h-2.5 stroke-[3]" />
                                </span>
                                <span>Kikosini ×{Number(inCartVar.toFixed(2))}</span>
                              </span>
                            )}
                          </div>
                          <div className="text-slate-500 font-mono">
                            {v.sku}
                            {hasInv ? ` · Stoki: ${qty}` : ''}
                          </div>
                        </div>
                        <div className="text-right font-mono font-bold text-[#071942]">
                          {(() => {
                            const vp = resolveEffectiveProductPrices(
                              pickerProduct,
                              selectedBranchId,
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
                <div className="text-xs font-semibold text-slate-700">Nyongeza (Hiari)</div>
                <div className="space-y-1.5">
                  {pickerProduct.modifiers.map((m) => {
                    const checked = pickerModifiers.includes(m.id);
                    return (
                      <label
                        key={m.id}
                        className="flex items-center justify-between p-2.5 rounded-xl border border-slate-200 text-xs cursor-pointer hover:bg-slate-50"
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
                        <span className="font-mono text-[#071942]">
                          +{formatTzs(m.priceDeltaTzs)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  const variant =
                    pickerProduct.variants.find((v) => v.id === pickerVariantId) || null;
                  const mods = pickerProduct.modifiers.filter((m) =>
                    pickerModifiers.includes(m.id)
                  );
                  const vp = resolveEffectiveProductPrices(
                    pickerProduct,
                    selectedBranchId,
                    variant,
                    { requestedTier: priceTier, quantity: 1 }
                  );
                  const unitPrice =
                    vp.unitPriceTzs + mods.reduce((s, m) => s + m.priceDeltaTzs, 0);
                  setPickerProduct(null);
                  setDoseModal({
                    product: pickerProduct,
                    variant,
                    modifiers: mods,
                    unitPrice,
                    initialQty: 1,
                  });
                  setDoseMode('BY_QTY');
                  setDoseQtyInput('1');
                  setDoseAmountInput(String(Math.round(unitPrice)));
                }}
                className="min-h-[42px] rounded-xl bg-amber-100 hover:bg-amber-200 text-[#071942] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Calculator className="w-4 h-4" />
                <span>Dose / Idadi</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const variant =
                    pickerProduct.variants.find((v) => v.id === pickerVariantId) || null;
                  const mods = pickerProduct.modifiers.filter((m) =>
                    pickerModifiers.includes(m.id)
                  );
                  addProductToCart(pickerProduct, variant, mods, 1);
                  setPickerProduct(null);
                }}
                className="min-h-[42px] rounded-xl bg-[#071942] hover:bg-[#0b2459] text-white text-xs font-bold cursor-pointer"
              >
                Weka Kikosini
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: DOSE & QUANTITY CALCULATOR (matching PosTerminalView) */}
      {doseModal && (
        <div className="fixed inset-0 z-[60] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-5 sm:p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-display font-bold text-base sm:text-lg text-[#071942] flex items-center gap-2">
                  <Calculator className="w-5 h-5 text-amber-600" />
                  <span>Hesabu Idadi &amp; Dose ya Pesa</span>
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  <strong>{doseModal.product.name}</strong>
                  {doseModal.variant ? ` (${doseModal.variant.name})` : ''} · Bei:{' '}
                  <span className="font-mono font-bold text-[#071942]">
                    {formatTzs(doseModal.unitPrice)}
                  </span>{' '}
                  / {doseModal.product.unitOfMeasure}
                </p>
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
                    ? 'bg-white text-[#071942] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Weka Idadi ({doseModal.product.unitOfMeasure})
              </button>
              <button
                type="button"
                onClick={() => setDoseMode('BY_AMOUNT')}
                className={`min-h-[38px] rounded-lg transition-colors cursor-pointer ${
                  doseMode === 'BY_AMOUNT'
                    ? 'bg-white text-[#071942] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Pesa Yako (Dose TZS)
              </button>
            </div>

            {/* TAB 1: KWA IDADI */}
            {doseMode === 'BY_QTY' && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Idadi ya {doseModal.product.unitOfMeasure} unayotaka:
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
                    className="w-full h-12 px-4 rounded-xl border-2 border-[#071942] font-mono text-xl font-bold text-center text-[#071942] focus:outline-hidden focus:ring-2 focus:ring-[#071942]"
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
                            ? 'bg-[#071942] text-white border-[#071942]'
                            : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-amber-100 hover:border-amber-300'
                        }`}
                      >
                        {num}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200 text-xs flex items-center justify-between gap-2">
                  <span className="text-[#071942] font-medium">Hesabu ya Mfumo:</span>
                  <span className="font-mono font-extrabold text-sm text-[#071942]">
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
                    Una kiasi gani cha pesa (TZS)?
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
                        doseModal.unitPrice > 0
                          ? Number((a / doseModal.unitPrice).toFixed(2))
                          : 0;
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

                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs flex items-center justify-between gap-2">
                  <span className="text-emerald-950 font-medium">Idadi Utakayopata:</span>
                  <span className="font-mono font-extrabold text-sm text-emerald-900">
                    {doseQtyInput} {doseModal.product.unitOfMeasure} (TZS{' '}
                    {Number(doseAmountInput || 0).toLocaleString('en-US')})
                  </span>
                </div>
              </div>
            )}

            {/* Total Highlight & Confirmation */}
            <div className="p-3.5 rounded-xl bg-[#071942] text-white text-xs flex items-center justify-between">
              <div>
                <div className="text-[11px] text-amber-300 font-semibold uppercase">
                  Jumla ya Bidhaa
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
                  : formatTzs(Math.round(Number(doseAmountInput || 0)))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDoseModal(null)}
                className="min-h-[42px] rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-bold cursor-pointer"
              >
                Ghairi
              </button>
              <button
                type="button"
                onClick={commitDoseModal}
                className="min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold cursor-pointer"
              >
                {doseModal.lineKey ? 'Sasisha Kikapu' : 'Weka Kikosini'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Product Photo Zoom Modal */}
      {zoomProduct && (
        <div
          className="fixed inset-0 z-[70] bg-slate-950/75 flex items-center justify-center p-4"
          onClick={() => setZoomProduct(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-display font-bold text-base text-[#071942] truncate">
                  {zoomProduct.name}
                </h3>
                {zoomProduct.sku && (
                  <p className="text-[11px] font-mono text-slate-500">{zoomProduct.sku}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setZoomProduct(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-100 overflow-hidden flex items-center justify-center max-h-[55vh]">
              <img
                src={zoomProduct.imageUrl}
                alt={zoomProduct.name}
                referrerPolicy="no-referrer"
                className="max-h-[52vh] w-auto object-contain"
              />
            </div>
            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="font-mono font-extrabold text-base text-[#071942] tabular-nums">
                {formatTzs(
                  resolveEffectiveProductPrices(
                    zoomProduct,
                    selectedBranchId || undefined
                  ).sellingPriceTzs
                )}
                <span className="text-[11px] font-sans font-normal text-slate-500 ml-1">
                  / {zoomProduct.unitOfMeasure}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  const target = zoomProduct;
                  setZoomProduct(null);
                  handleProductClick(target);
                }}
                className="min-h-[40px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#071942] text-xs font-extrabold cursor-pointer"
              >
                {t('Weka Kikosini', 'Add to Cart')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
