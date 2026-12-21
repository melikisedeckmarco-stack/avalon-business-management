import React, { useEffect, useState } from 'react';
import {
  ShoppingBag,
  Truck,
  CheckCircle2,
  Clock,
  Trash2,
  Phone,
  User,
  MapPin,
  Sparkles,
  AlertCircle,
  RefreshCw,
  Store,
} from 'lucide-react';
import { formatTzs } from '../utils/formatters';
import { useLanguage } from '../i18n';
import { formatPaymentAccountsForSms } from '../constants/paymentChannels';

interface CustomerOrderItem {
  productId: string;
  productName: string;
  quantity: number;
  unitPriceTzs: number;
  totalPriceTzs: number;
}

interface CustomerOrder {
  id: string;
  businessId?: string;
  branchId?: string;
  customerName: string;
  customerPhone: string;
  fulfillmentType: 'DELIVERY' | 'PICKUP';
  deliveryAddress?: string;
  deliveryDistanceKm: number;
  isFreeDelivery: boolean;
  deliveryFeeTzs: number;
  items: CustomerOrderItem[];
  totalAmountTzs: number;
  status: 'PENDING' | 'ACCEPTED' | 'PROCESSING' | 'PROCESSED' | 'CANCELLED';
  createdAt: string;
  updatedAt: string;
}

interface CustomerOrdersAdminViewProps {
  currentUser: {
    role: string;
    branchNames?: string[];
  };
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
}

export const CustomerOrdersAdminView: React.FC<CustomerOrdersAdminViewProps> = ({
  currentUser,
  authFetch,
}) => {
  const { t } = useLanguage();
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const isOwner = currentUser.role.toUpperCase() === 'OWNER';

  const fetchOrders = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/business/customer-orders');
      if (!res.ok) throw new Error('Imeshindwa kupakia oda za wateja.');
      const data = await res.json();
      setOrders(data.orders || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hitilafu imetokea.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchOrders();
  }, [authFetch]);

  const handleUpdateStatus = async (orderId: string, nextStatus: CustomerOrder['status']) => {
    setBusyId(orderId);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await authFetch(`/api/business/customer-orders/${orderId}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Imeshindwa kusasisha hali ya oda.');
      setOrders((prev) => prev.map((o) => (o.id === orderId ? data.order : o)));
      if (nextStatus === 'ACCEPTED') {
        setSuccessMsg(
          `Oda #${orderId} imekubaliwa! SMS ya malipo (NMB, EQUITY, CRDB, M-Pesa, HaloPesa — MERKISEDECK) imewekwa kwenye foleni.`
        );
      } else if (nextStatus === 'PROCESSED') {
        setSuccessMsg(`Oda #${orderId} imekamilika (PROCESSED) na SMS ya uthibitisho imewekwa kwenye foleni.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hitilafu imetokea.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteOrder = async (orderId: string, orderStatus: string) => {
    if (!isOwner && orderStatus === 'PROCESSED') {
      setError('Mmiliki wa mfumo pekee ndiye anayeweza kufuta oda zilizolipwa na kuwekwa processed.');
      return;
    }

    setBusyId(orderId);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await authFetch(`/api/business/customer-orders/${orderId}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Imeshindwa kufuta oda.');
      setOrders((prev) => prev.filter((o) => o.id !== orderId));
      setConfirmDeleteId(null);
      setSuccessMsg(`Oda #${orderId} imefutwa kikamilifu.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hitilafu imetokea.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-[#071942]/10 border border-[#071942]/20 flex items-center justify-center text-[#071942]">
            <ShoppingBag className="w-6 h-6" />
          </div>
          <div>
            <h2 className="font-display font-bold text-lg text-slate-900">
              {t('Oda za Wateja (Customer Orders)', 'Customer Orders Management')}
            </h2>
            <p className="text-xs text-slate-500">
              {t('Pokea, kubali na ushughulikie oda za wateja kutoka duka la mtandaoni', 'Manage customer storefront orders & automated SMS')}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={fetchOrders}
          disabled={loading}
          className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs inline-flex items-center gap-2 transition-colors cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t('Onyesha Upya', 'Refresh')}</span>
        </button>
      </div>

      <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-[#071942] font-medium">
        {formatPaymentAccountsForSms()}
      </div>

      {successMsg && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {error && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Orders List */}
      {loading && orders.length === 0 ? (
        <div className="py-16 text-center text-slate-500 font-medium">Inapakia oda za wateja...</div>
      ) : orders.length === 0 ? (
        <div className="bg-white p-12 text-center rounded-2xl border border-slate-200 shadow-sm space-y-3">
          <ShoppingBag className="w-12 h-12 text-slate-300 mx-auto" />
          <p className="font-bold text-slate-700 text-sm">Hakuna oda zilizowekwa bado.</p>
          <p className="text-xs text-slate-500">Wateja wakiweka oda kupitia duka la mtandaoni utaziona hapa.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {orders.map((order) => {
            const isBusy = busyId === order.id;
            return (
              <div
                key={order.id}
                className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm hover:border-slate-300 transition-all space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-3">
                    <span className="font-display font-extrabold text-sm text-[#071942] bg-blue-50 px-3 py-1 rounded-lg border border-blue-100">
                      #{order.id}
                    </span>
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
                      <User className="w-3.5 h-3.5 text-slate-400" />
                      <span>{order.customerName}</span>
                      <span className="text-slate-400">|</span>
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      <span>{order.customerPhone}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      className={`px-3 py-1 rounded-full text-xs font-extrabold ${
                        order.status === 'PROCESSED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : order.status === 'ACCEPTED'
                          ? 'bg-blue-100 text-blue-800'
                          : order.status === 'PROCESSING'
                          ? 'bg-amber-100 text-amber-800'
                          : order.status === 'CANCELLED'
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {order.status}
                    </span>
                    <span className="text-xs text-slate-400">
                      {new Date(order.createdAt).toLocaleString()}
                    </span>
                  </div>
                </div>

                {/* Fulfillment & Items */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-1.5 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                    <p className="font-bold text-slate-900 flex items-center gap-1.5">
                      <Truck className="w-4 h-4 text-[#071942]" />
                      <span>Aina: {order.fulfillmentType === 'DELIVERY' ? 'Kuletewa (Delivery)' : 'Kufuata Dukani (Pickup)'}</span>
                    </p>
                    {order.fulfillmentType === 'DELIVERY' && (
                      <>
                        <p className="text-slate-600 flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>Anwani: {order.deliveryAddress || 'Haijawekwa'} ({order.deliveryDistanceKm} km)</span>
                        </p>
                        {order.isFreeDelivery && (
                          <p className="text-amber-700 font-bold flex items-center gap-1 mt-1">
                            <Sparkles className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            <span>Offer ya Free Delivery (≤ 3km) imetumika!</span>
                          </p>
                        )}
                      </>
                    )}
                  </div>

                  <div className="space-y-1.5 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                    <p className="font-bold text-slate-900 mb-1">Bidhaa Zilizoagizwa:</p>
                    <ul className="space-y-1">
                      {order.items.map((it, idx) => (
                        <li key={idx} className="flex justify-between text-slate-700">
                          <span>{it.productName} x {it.quantity}</span>
                          <span className="font-bold">{formatTzs(it.totalPriceTzs)}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="border-t border-slate-200 pt-1.5 mt-1.5 flex justify-between font-extrabold text-slate-900">
                      <span>Jumla Kuu:</span>
                      <span className="text-amber-700">{formatTzs(order.totalAmountTzs)}</span>
                    </div>
                  </div>
                </div>

                {/* Action Controls */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-slate-500">Badilisha Hali:</span>
                    <button
                      type="button"
                      disabled={isBusy || order.status === 'ACCEPTED'}
                      onClick={() => handleUpdateStatus(order.id, 'ACCEPTED')}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-bold text-xs transition-colors cursor-pointer"
                    >
                      Kubali (Accept) & SMS
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || order.status === 'PROCESSING'}
                      onClick={() => handleUpdateStatus(order.id, 'PROCESSING')}
                      className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-bold text-xs transition-colors cursor-pointer"
                    >
                      Inashughulikiwa
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || order.status === 'PROCESSED'}
                      onClick={() => handleUpdateStatus(order.id, 'PROCESSED')}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs transition-colors cursor-pointer"
                    >
                      Imelipiwa & Processed & SMS
                    </button>
                  </div>

                  {/* Delete button (Owner only for PROCESSED, or owner can delete any) */}
                  {(isOwner || order.status !== 'PROCESSED') &&
                    (confirmDeleteId === order.id ? (
                      <div className="inline-flex items-center gap-2">
                        <span className="text-xs font-bold text-rose-700">Futa oda?</span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDeleteOrder(order.id, order.status)}
                          className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs cursor-pointer"
                        >
                          Ndio, Futa
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2.5 py-1 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold text-xs cursor-pointer"
                        >
                          Ghairi
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmDeleteId(order.id)}
                        className="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Futa Oda</span>
                      </button>
                    ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
