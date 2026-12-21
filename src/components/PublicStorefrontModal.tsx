import React, { useEffect, useState } from 'react';
import {
  X,
  Store,
  ShoppingBag,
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
} from 'lucide-react';
import { formatTzs } from '../utils/formatters';
import { useLanguage } from '../i18n';
import { BankAndMobilePaymentHub } from './BankAndMobilePaymentHub';

interface BranchItem {
  id: string;
  name: string;
  region: string;
  address: string;
  businessId?: string;
  type: 'money' | 'business';
}

interface ProductItem {
  id: string;
  businessId?: string;
  branchId?: string | null;
  name: string;
  categoryId?: string;
  sku?: string;
  sellingPriceTzs: number;
  stockQuantity: number;
}

interface CartLineItem {
  product: ProductItem;
  quantity: number;
}

interface PublicStorefrontModalProps {
  onClose: () => void;
}

export const PublicStorefrontModal: React.FC<PublicStorefrontModalProps> = ({ onClose }) => {
  const { t } = useLanguage();
  const [branches, setBranches] = useState<BranchItem[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [cart, setCart] = useState<CartLineItem[]>([]);
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [fulfillmentType, setFulfillmentType] = useState<'DELIVERY' | 'PICKUP'>('DELIVERY');
  const [deliveryAddress, setDeliveryAddress] = useState<string>('');
  const [deliveryDistanceKm, setDeliveryDistanceKm] = useState<number>(1.5);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [successOrder, setSuccessOrder] = useState<any | null>(null);
  const [showPaymentChannels, setShowPaymentChannels] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    void fetch('/api/public/storefront/data')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) {
          setBranches(data.branches || []);
          setProducts(data.products || []);
          if (data.branches && data.branches.length > 0) {
            setSelectedBranchId(data.branches[0].id);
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

  const selectedBranch = branches.find((b) => b.id === selectedBranchId);

  const branchProducts = products.filter(
    (p) => !selectedBranchId || !p.branchId || p.branchId === selectedBranchId
  );

  const addToCart = (product: ProductItem) => {
    setCart((prev) => {
      const existing = prev.find((item) => item.product.id === product.id);
      if (existing) {
        return prev.map((item) =>
          item.product.id === product.id
            ? { ...item, quantity: item.quantity + 1 }
            : item
        );
      }
      return [...prev, { product, quantity: 1 }];
    });
  };

  const updateQuantity = (productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.product.id === productId) {
            const nextQty = item.quantity + delta;
            return nextQty > 0 ? { ...item, quantity: nextQty } : null;
          }
          return item;
        })
        .filter(Boolean) as CartLineItem[]
    );
  };

  const removeFromCart = (productId: string) => {
    setCart((prev) => prev.filter((item) => item.product.id !== productId));
  };

  const itemsTotalTzs = cart.reduce(
    (sum, item) => sum + item.quantity * item.product.sellingPriceTzs,
    0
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
        deliveryAddress: deliveryAddress.trim(),
        deliveryDistanceKm,
        branchId: selectedBranchId || undefined,
        businessId: selectedBranch?.businessId || undefined,
        items: cart.map((item) => ({
          productId: item.product.id,
          productName: item.product.name,
          quantity: item.quantity,
          unitPriceTzs: item.product.sellingPriceTzs,
          totalPriceTzs: item.quantity * item.product.sellingPriceTzs,
        })),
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

      setSuccessOrder(data.order);
      setCart([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Imeshindwa kutuma oda.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden border border-slate-200">
        {/* Header */}
        <div className="bg-[#071942] text-white px-5 py-4 flex items-center justify-between border-b border-amber-400/20 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-amber-400/20 border border-amber-400/40 flex items-center justify-center text-amber-300">
              <Store className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display font-bold text-base sm:text-lg text-amber-300">
                {t('Duka la Mtandaoni (Storefront)', 'Online Storefront & Ordering')}
              </h2>
              <p className="text-xs text-blue-200">
                {t('Chagua duka, agiza bidhaa na uletewe au uchukue mwenyewe', 'Select store branch, browse products and order')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {successOrder ? (
            <div className="py-4 sm:py-6 space-y-6">
              <div className="text-center space-y-3 max-w-xl mx-auto">
                <div className="w-14 h-14 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <h3 className="font-display font-extrabold text-xl sm:text-2xl text-slate-900">
                  Oda Yako Imepokewa Mafanikio!
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Namba ya Oda: <strong className="text-emerald-700 font-mono">#{successOrder.id}</strong>. Mhudumu wa duka ataikagua na kukutumia SMS kwenye namba{' '}
                  <strong className="text-slate-900">{successOrder.customerPhone}</strong>. Unaweza kulipia sasa kupitia benki au simu hapa chini (jina: <strong>MERKISEDECK</strong>).
                </p>
                {successOrder.isFreeDelivery && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 font-bold flex items-center justify-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Umepewa OFFER YA FREE DELIVERY (kwa kuwa upo ndani ya km 3)!</span>
                  </div>
                )}
              </div>

              <div className="bg-slate-50 p-4 sm:p-5 rounded-2xl border border-slate-200">
                <BankAndMobilePaymentHub
                  amountTzs={Number(successOrder.totalAmountTzs || 0)}
                  orderRef={String(successOrder.id || '').slice(-6)}
                  compact
                />
              </div>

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
            <div className="py-16 text-center text-slate-500 font-medium">
              Inapakia maduka na bidhaa...
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Column: Branch selector & Products */}
              <div className="lg:col-span-7 space-y-5">
                {error && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                {/* Branch Selector */}
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    1. Chagua Duka / Tawi (Store Branch)
                  </label>
                  <select
                    value={selectedBranchId}
                    onChange={(e) => setSelectedBranchId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-medium bg-white focus:ring-2 focus:ring-[#071942] outline-none"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.region}) - {b.address}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Products Grid */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display font-bold text-sm text-slate-800">
                      2. Bidhaa Zinazopatikana ({branchProducts.length})
                    </h3>
                  </div>

                  {branchProducts.length === 0 ? (
                    <div className="p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200 text-slate-500 text-xs font-medium">
                      Hakuna bidhaa zilizopatikana kwenye duka hili kwa sasa.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[380px] overflow-y-auto pr-1">
                      {branchProducts.map((p) => (
                        <div
                          key={p.id}
                          className="bg-slate-50 hover:bg-white p-3.5 rounded-xl border border-slate-200 hover:border-[#071942]/40 transition-all flex flex-col justify-between gap-2 shadow-sm"
                        >
                          <div>
                            <h4 className="font-bold text-slate-900 text-sm truncate">{p.name}</h4>
                            <p className="text-xs text-emerald-700 font-extrabold mt-0.5">
                              {formatTzs(p.sellingPriceTzs)}
                            </p>
                            <p className="text-[11px] text-slate-500 mt-1">
                              Stoku: {p.stockQuantity} {p.sku ? `| SKU: ${p.sku}` : ''}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => addToCart(p)}
                            className="w-full py-2 rounded-lg bg-[#071942] hover:bg-[#0b2459] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Weka Kikosini</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Right Column: Cart & Checkout Form */}
              <div className="lg:col-span-5 bg-slate-50 p-4 sm:p-5 rounded-2xl border border-slate-200 flex flex-col justify-between space-y-4">
                <div className="space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                    <h3 className="font-display font-bold text-sm text-slate-900 flex items-center gap-2">
                      <ShoppingBag className="w-4 h-4 text-[#071942]" />
                      <span>Kikapu Chako ({cart.reduce((s, i) => s + i.quantity, 0)})</span>
                    </h3>
                  </div>

                  {cart.length === 0 ? (
                    <div className="py-8 text-center text-slate-400 text-xs italic">
                      Kikapu chako hakina bidhaa bado. Bonyeza "Weka Kikosini" kwenye bidhaa hapo kushoto.
                    </div>
                  ) : (
                    <div className="space-y-2.5 max-h-[180px] overflow-y-auto pr-1">
                      {cart.map((item) => (
                        <div
                          key={item.product.id}
                          className="bg-white p-2.5 rounded-xl border border-slate-200 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="font-bold text-slate-900 truncate">{item.product.name}</p>
                            <p className="text-[11px] text-slate-500">
                              {formatTzs(item.product.sellingPriceTzs)} x {item.quantity} = <strong className="text-emerald-700">{formatTzs(item.quantity * item.product.sellingPriceTzs)}</strong>
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => updateQuantity(item.product.id, -1)}
                              className="w-6 h-6 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center font-bold cursor-pointer"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="w-5 text-center font-bold text-slate-900">{item.quantity}</span>
                            <button
                              type="button"
                              onClick={() => updateQuantity(item.product.id, 1)}
                              className="w-6 h-6 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center font-bold cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeFromCart(item.product.id)}
                              className="w-6 h-6 rounded bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center ml-1 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Customer Checkout Form */}
                  <form onSubmit={handleSubmitOrder} id="storefront-checkout-form" className="space-y-3 pt-2">
                    <h4 className="font-display font-bold text-xs uppercase tracking-wider text-slate-700">
                      3. Taarifa za Mteja & Usafirishaji
                    </h4>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Jina Lako *</label>
                      <div className="relative">
                        <User className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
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
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Namba ya Simu (SMS) *</label>
                      <div className="relative">
                        <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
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

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Aina ya Kupokea Bidhaa</label>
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
                          Chukua Dukani (Pickup)
                        </button>
                      </div>
                    </div>

                    {fulfillmentType === 'DELIVERY' && (
                      <div className="space-y-2.5 bg-white p-3 rounded-xl border border-slate-200">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">Anwani / Eneo la Kuletewa</label>
                          <div className="relative">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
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
                          <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 mb-1">
                            <span>Umbali uliopo (Km): {deliveryDistanceKm} km</span>
                            <span className={deliveryDistanceKm <= 3.0 ? 'text-emerald-600 font-extrabold' : 'text-slate-500'}>
                              {deliveryDistanceKm <= 3.0 ? '🎉 Free Delivery (≤ 3km)' : 'Standard Delivery Fee (3,000 TZS)'}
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
                  </form>
                </div>

                {/* Summary & Submit */}
                <div className="border-t border-slate-200 pt-3 space-y-3">
                  <div className="space-y-1 text-xs">
                    <div className="flex justify-between text-slate-600">
                      <span>Jumla ya Bidhaa:</span>
                      <span className="font-bold">{formatTzs(itemsTotalTzs)}</span>
                    </div>
                    {fulfillmentType === 'DELIVERY' && (
                      <div className="flex justify-between text-slate-600">
                        <span>Gharama ya Usafiri (Delivery):</span>
                        <span className={isFreeDelivery ? 'text-emerald-600 font-extrabold' : 'font-bold'}>
                          {isFreeDelivery ? 'BURE (Free ≤ 3km)' : formatTzs(deliveryFeeTzs)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between text-sm font-extrabold text-slate-900 border-t border-slate-200 pt-1.5">
                      <span>Jumla Kuu (Grand Total):</span>
                      <span className="text-amber-700">{formatTzs(grandTotalTzs)}</span>
                    </div>
                  </div>

                  <button
                    type="submit"
                    form="storefront-checkout-form"
                    disabled={submitting || cart.length === 0}
                    className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-extrabold text-xs sm:text-sm shadow-md transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Truck className="w-4 h-4" />
                    <span>{submitting ? 'Inatuma Oda...' : `Weka Oda Sasa (${formatTzs(grandTotalTzs)})`}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowPaymentChannels((prev) => !prev)}
                    className="w-full py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-[#071942] font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <CreditCard className="w-3.5 h-3.5 text-amber-600" />
                    <span>
                      {showPaymentChannels
                        ? t('Ficha Akaunti za Malipo', 'Hide Payment Accounts')
                        : t('Tazama Akaunti za Malipo (NMB, Equity, CRDB, Simu)', 'View Payment Accounts (Banks & Mobile)')}
                    </span>
                  </button>
                </div>
              </div>

              {showPaymentChannels && (
                <div className="lg:col-span-12 bg-slate-50 p-4 sm:p-5 rounded-2xl border border-slate-200">
                  <BankAndMobilePaymentHub
                    amountTzs={grandTotalTzs > 0 ? grandTotalTzs : undefined}
                    compact
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
