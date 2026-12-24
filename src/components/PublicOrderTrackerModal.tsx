import React, { useCallback, useEffect, useState } from 'react';
import {
  X,
  Search,
  CheckCircle2,
  Clock,
  Truck,
  Store,
  AlertCircle,
  Sparkles,
  PackageCheck,
  History,
  Trash2,
} from 'lucide-react';
import { formatTzs } from '../utils/formatters';
import { BankAndMobilePaymentHub } from './BankAndMobilePaymentHub';
import { QrCodeBox } from './QrCodeBox';
import {
  buildOrderTrackUrl,
  loadRecentCustomerOrders,
  removeRecentCustomerOrder,
  saveRecentCustomerOrder,
  type SavedCustomerOrder,
} from '../utils/customerOrdersStorage';

interface TrackedOrder {
  trackingCode: string;
  orderRef: string;
  customerFirstName: string;
  maskedPhone: string;
  fulfillmentType: 'DELIVERY' | 'PICKUP';
  isFreeDelivery: boolean;
  deliveryFeeTzs: number;
  items: Array<{
    productName: string;
    branchName?: string;
    quantity: number;
    unitPriceTzs: number;
    totalPriceTzs: number;
  }>;
  totalAmountTzs: number;
  isMultiStore?: boolean;
  multiStoreCount?: number;
  status: 'PENDING' | 'ACCEPTED' | 'PROCESSING' | 'PROCESSED' | 'CANCELLED';
  paymentStatus: 'UNPAID' | 'PAID';
  paymentMethod: 'PAY_AT_STORE' | 'ONLINE';
  acceptedAt: string | null;
  expiresAt: string | null;
  remainingHours: number | null;
  isActive: boolean;
  createdAt: string;
}

interface PublicOrderTrackerModalProps {
  onClose: () => void;
  initialCode?: string;
}

export const PublicOrderTrackerModal: React.FC<PublicOrderTrackerModalProps> = ({
  onClose,
  initialCode = '',
}) => {
  const [codeInput, setCodeInput] = useState(initialCode);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<TrackedOrder | null>(null);
  const [searched, setSearched] = useState(false);
  const [showPay, setShowPay] = useState(false);
  const [savedOrders, setSavedOrders] = useState<SavedCustomerOrder[]>(() =>
    loadRecentCustomerOrders()
  );

  const trackByCode = useCallback(async (rawCode: string) => {
    const cleaned = rawCode.trim().toUpperCase();
    if (!cleaned) {
      setError('Tafadhali weka code yako ya kufuatilia oda (mf. AV-834921).');
      return;
    }
    setCodeInput(cleaned);
    setLoading(true);
    setError(null);
    setOrder(null);
    setSearched(true);
    setShowPay(false);
    try {
      const res = await fetch(
        `/api/public/storefront/orders/track?code=${encodeURIComponent(cleaned)}`
      );
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 404) {
          setSavedOrders(removeRecentCustomerOrder(cleaned));
        }
        setError(
          data.error ||
            'Oda haijapatikana. Huenda code si sahihi au oda ilishapita masaa 72 ikafutwa kiotomatiki.'
        );
        return;
      }
      const found = data.order as TrackedOrder;
      setOrder(found);
      setSavedOrders(
        saveRecentCustomerOrder({
          trackingCode: found.trackingCode,
          totalAmountTzs: found.totalAmountTzs,
          status: found.status,
          paymentStatus: found.paymentStatus,
          createdAt: found.createdAt,
          expiresAt: found.expiresAt,
        })
      );
    } catch {
      setError('Imeshindwa kuwasiliana na server. Tafadhali jaribu tena.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialCode && initialCode.trim().length >= 4) {
      void trackByCode(initialCode);
    }
  }, [initialCode, trackByCode]);

  const handleTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    await trackByCode(codeInput);
  };

  const statusBadge = (o: TrackedOrder) => {
    if (o.status === 'PROCESSED') {
      return { label: 'IMELIPWA & IMEKAMILIKA (PROCESSED)', cls: 'bg-emerald-600 text-white' };
    }
    if (o.status === 'PROCESSING') {
      return { label: 'INASHUGHULIKIWA (PROCESSING)', cls: 'bg-amber-500 text-white' };
    }
    if (o.status === 'ACCEPTED') {
      return { label: 'ACTIVE — IMEKUBALIWA (INASUBIRI MALIPO)', cls: 'bg-blue-600 text-white' };
    }
    if (o.status === 'CANCELLED') {
      return { label: 'IMEGHAIRIWA', cls: 'bg-rose-600 text-white' };
    }
    return { label: 'INASUBIRI KUKUBALIWA (PENDING)', cls: 'bg-slate-600 text-white' };
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[92vh] flex flex-col overflow-hidden border border-slate-200">
        {/* Header */}
        <div className="bg-[#071942] text-white px-5 py-4 flex items-center justify-between border-b border-amber-400/20 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-amber-400/20 border border-amber-400/40 flex items-center justify-center text-amber-300">
              <PackageCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display font-bold text-base sm:text-lg text-amber-300">
                Fuatilia Oda Yako (Track Order)
              </h2>
              <p className="text-xs text-blue-200">
                Weka code uliyotumiwa kwenye SMS kuona kama oda yako bado ipo active
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Funga dirisha"
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] sm:p-6 space-y-5">
          <form onSubmit={handleTrack} className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                placeholder="Mf. AV-834921"
                className="w-full h-11 pl-10 pr-3 rounded-xl border-2 border-slate-300 focus:border-[#071942] font-mono font-bold text-sm uppercase tracking-wider outline-none"
                autoFocus
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="h-11 px-5 rounded-xl bg-[#071942] hover:bg-[#0d2763] disabled:opacity-50 text-amber-300 font-extrabold text-sm cursor-pointer shrink-0 transition-colors"
            >
              {loading ? 'Inatafuta...' : 'Angalia Oda'}
            </button>
          </form>

          <p className="text-[11px] text-slate-500 leading-relaxed">
            Kumbuka: Oda iliyokubaliwa (<strong>ACCEPTED</strong>) bila kulipiwa, pamoja na oda
            iliyokwisha lipwa na kukamilika (<strong>PROCESSED</strong>), hufutwa kiotomatiki baada
            ya <strong>masaa 72</strong>.
          </p>

          {savedOrders.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-[#071942] uppercase tracking-wide">
                <History className="w-3.5 h-3.5 text-amber-600" />
                <span>Oda Zangu za Hivi Karibuni (Saa 72)</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {savedOrders.map((sv) => {
                  const isActiveItem = order?.trackingCode === sv.trackingCode;
                  return (
                    <div
                      key={sv.trackingCode}
                      className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border transition-colors ${
                        isActiveItem
                          ? 'bg-blue-50 border-[#071942]'
                          : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void trackByCode(sv.trackingCode)}
                        className="flex-1 text-left min-w-0 cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-extrabold text-xs text-[#071942]">
                            {sv.trackingCode}
                          </span>
                          {sv.paymentStatus === 'PAID' && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9px] font-extrabold">
                              PAID
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-600 truncate">
                          {formatTzs(sv.totalAmountTzs)}
                          {sv.storeName ? ` · ${sv.storeName}` : ''}
                        </div>
                      </button>
                      <button
                        type="button"
                        aria-label={`Ondoa ${sv.trackingCode}`}
                        onClick={() => setSavedOrders(removeRecentCustomerOrder(sv.trackingCode))}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-white cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {error && (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {order && (
            <div className="space-y-4 border border-slate-200 rounded-2xl p-4 sm:p-5 bg-slate-50">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                <div className="flex items-center gap-3">
                  <QrCodeBox value={buildOrderTrackUrl(order.trackingCode)} size={68} />
                  <div>
                    <div className="text-[11px] font-bold text-slate-500 uppercase">Code ya Oda</div>
                    <div className="font-mono font-extrabold text-lg text-[#071942]">
                      {order.trackingCode}
                    </div>
                  </div>
                </div>
                <span className={`px-3 py-1.5 rounded-full text-[11px] font-extrabold ${statusBadge(order).cls}`}>
                  {statusBadge(order).label}
                </span>
              </div>

              {order.isMultiStore && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 font-semibold flex items-center gap-2">
                  <Store className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    Oda ya Maduka Tofauti ({order.multiStoreCount || 2} Maduka) — Malipo yako ni
                    jumla moja tu.
                  </span>
                </div>
              )}

              {/* 72-Hour Active Countdown Notice for Unpaid Accepted Orders */}
              {order.status === 'ACCEPTED' && order.paymentStatus !== 'PAID' && order.remainingHours !== null && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 flex items-start gap-2.5">
                  <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-extrabold">
                      Oda yako bado ipo ACTIVE — imebaki takribani masaa {order.remainingHours} kabla haijafutwa kiotomatiki.
                    </p>
                    <p className="text-[11px] text-amber-800 mt-0.5">
                      {order.paymentMethod === 'PAY_AT_STORE'
                        ? 'Tafadhali fika dukani ulipe ili mhudumu athibitishe malipo na kukupa oda yako.'
                        : 'Tafadhali kamilisha malipo yako ili oda yako iwe processed mara moja.'}
                    </p>
                  </div>
                </div>
              )}

              {order.status === 'PROCESSED' ? (
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-300 text-xs text-emerald-950 flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-extrabold text-emerald-900">
                      Oda yako ishalipiwa (PAID) na ipo PROCESSED kikamilifu!
                    </p>
                    <p className="text-[11px] text-emerald-800 flex items-center gap-1.5 flex-wrap">
                      <Clock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>
                        {order.remainingHours !== null
                          ? `Inasubiri masaa ${order.remainingHours} (kati ya 72) kujifuta yenyewe kiotomatiki.`
                          : 'Inasubiri masaa 72 kujifuta yenyewe kiotomatiki.'}
                      </span>
                    </p>
                  </div>
                </div>
              ) : (
                order.paymentStatus === 'PAID' && (
                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2 font-bold">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Malipo yako yamethibitishwa (PAID). Asante kwa kuchagua Avalon!</span>
                  </div>
                )
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="bg-white p-3 rounded-xl border border-slate-200 space-y-1">
                  <div className="font-bold text-slate-900">Mteja & Kupokea</div>
                  <p className="text-slate-600">
                    Jina: <strong>{order.customerFirstName}</strong> ({order.maskedPhone})
                  </p>
                  <p className="text-slate-600 flex items-center gap-1.5">
                    {order.fulfillmentType === 'DELIVERY' ? (
                      <Truck className="w-3.5 h-3.5 text-[#071942]" />
                    ) : (
                      <Store className="w-3.5 h-3.5 text-[#071942]" />
                    )}
                    <span>
                      {order.fulfillmentType === 'DELIVERY'
                        ? 'Kuletewa (Delivery)'
                        : 'Kuchukua Dukani (Pickup)'}
                    </span>
                  </p>
                  <p className="text-slate-600">
                    Malipo:{' '}
                    <strong>
                      {order.paymentMethod === 'PAY_AT_STORE'
                        ? 'Kulipia Dukani'
                        : 'Benki / Simu'}
                    </strong>
                  </p>
                  {order.isFreeDelivery && (
                    <p className="text-amber-700 font-bold flex items-center gap-1 pt-0.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Free Delivery (≤ 3km)</span>
                    </p>
                  )}
                </div>

                <div className="bg-white p-3 rounded-xl border border-slate-200 space-y-1.5">
                  <div className="font-bold text-slate-900">Bidhaa & Jumla</div>
                  <ul className="space-y-1">
                    {order.items.map((it, idx) => (
                      <li key={idx} className="flex justify-between gap-2 text-slate-700">
                        <span className="min-w-0 truncate">
                          {it.productName} × {it.quantity}
                          {it.branchName ? (
                            <span className="text-[10px] text-slate-400"> · {it.branchName}</span>
                          ) : null}
                        </span>
                        <span className="font-mono font-bold shrink-0">
                          {formatTzs(it.totalPriceTzs)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <div className="border-t border-slate-200 pt-1.5 flex justify-between font-extrabold text-slate-900">
                    <span>Jumla Kuu:</span>
                    <span className="font-mono text-amber-700">
                      {formatTzs(order.totalAmountTzs)}
                    </span>
                  </div>
                </div>
              </div>

              {order.paymentStatus !== 'PAID' && order.status !== 'CANCELLED' && (
                <div className="space-y-3 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowPay((p) => !p)}
                    className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold cursor-pointer transition-colors"
                  >
                    {showPay
                      ? 'Ficha Njia za Malipo'
                      : `Lipia Oda Hii Sasa (${formatTzs(order.totalAmountTzs)})`}
                  </button>
                  {showPay && (
                    <div className="bg-white p-4 rounded-xl border border-slate-200">
                      <BankAndMobilePaymentHub
                        amountTzs={order.totalAmountTzs}
                        orderRef={order.trackingCode}
                        compact
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {!searched && !order && !error && (
            <div className="p-6 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200 text-xs text-slate-500">
              Weka code yako kama <strong className="font-mono text-slate-700">AV-834921</strong>{' '}
              au herufi/namba 6 za mwisho za oda yako ili kukagua hali ya oda.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
