import React, { useEffect, useState } from 'react';
import {
  ShoppingBag,
  Truck,
  CheckCircle2,
  Trash2,
  Phone,
  User,
  MapPin,
  Sparkles,
  AlertCircle,
  RefreshCw,
  Smartphone,
  ShieldCheck,
  Link2,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
  Printer,
  MessageCircle,
  QrCode,
} from 'lucide-react';
import QRCode from 'qrcode';
import { formatTzs } from '../utils/formatters';
import { useLanguage } from '../i18n';
import { formatPaymentAccountsForSms } from '../constants/paymentChannels';
import {
  buildOrderTrackUrl,
  normalizeWhatsappTzPhone,
} from '../utils/customerOrdersStorage';
import { QrCodeBox } from './QrCodeBox';

interface CustomerOrderItem {
  productId: string;
  productName: string;
  quantity: number;
  unitPriceTzs: number;
  totalPriceTzs: number;
}

interface CustomerOrder {
  id: string;
  trackingCode?: string;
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
  paymentStatus: 'UNPAID' | 'PAID';
  paymentMethod?: 'PAY_AT_STORE' | 'ONLINE';
  paymentProvider?: string | null;
  paymentRef?: string | null;
  paymentReceivedLine?: string | null;
  paidAmountTzs?: number;
  paidAt?: string | null;
  paymentSmsRaw?: string | null;
  acceptedAt?: string | null;
  expiresAt?: string | null;
  posSaleId?: string | null;
  posReceiptNumber?: string | null;
  createdAt: string;
  updatedAt: string;
}

interface OrderPaymentEvent {
  id: string;
  source: string;
  provider: string;
  txRef: string;
  senderPhone: string;
  senderName: string;
  receivedLine: string;
  amountTzs: number;
  rawText: string;
  matchedOrderId: string | null;
  status: 'MATCHED' | 'UNMATCHED' | 'IGNORED_DEBIT';
  createdAt: string;
}

interface CustomerOrdersAdminViewProps {
  currentUser: {
    role: string;
    branchNames?: string[];
  };
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
  onOrdersChanged?: () => void;
}

export const CustomerOrdersAdminView: React.FC<CustomerOrdersAdminViewProps> = ({
  currentUser,
  authFetch,
  onOrdersChanged,
}) => {
  const { t } = useLanguage();
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [paymentEvents, setPaymentEvents] = useState<OrderPaymentEvent[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [confirmBulkDeleteOrders, setConfirmBulkDeleteOrders] = useState(false);
  const [deletingBulkOrders, setDeletingBulkOrders] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [showSmsPanel, setShowSmsPanel] = useState<boolean>(false);
  const [statusFilter, setStatusFilter] = useState<
    'ALL' | 'PENDING' | 'ACCEPTED' | 'PROCESSING' | 'PROCESSED'
  >('ALL');
  const [smsInput, setSmsInput] = useState<string>('');
  const [smsLine, setSmsLine] = useState<string>('0613601119');
  const [matchingSms, setMatchingSms] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [linkOrderChoice, setLinkOrderChoice] = useState<Record<string, string>>({});
  const [printOrder, setPrintOrder] = useState<CustomerOrder | null>(null);
  const [printQrUrl, setPrintQrUrl] = useState<string>('');
  const [qrPreviewOrder, setQrPreviewOrder] = useState<CustomerOrder | null>(null);

  const isOwner = currentUser.role.toUpperCase() === 'OWNER';
  const unpaidOrders = orders.filter(
    (o) => o.paymentStatus !== 'PAID' && o.status !== 'CANCELLED'
  );
  const filteredOrders =
    statusFilter === 'ALL'
      ? orders
      : orders.filter((o) => o.status === statusFilter);
  const deletableVisibleOrderIds = filteredOrders
    .filter((o) => isOwner || o.status !== 'PROCESSED')
    .map((o) => o.id);
  const selectedVisibleOrderIds = selectedOrderIds.filter((id) =>
    deletableVisibleOrderIds.includes(id)
  );
  const allDeletableOrdersMarked =
    deletableVisibleOrderIds.length > 0 &&
    selectedVisibleOrderIds.length === deletableVisibleOrderIds.length;
  const countByStatus = (st: CustomerOrder['status']) =>
    orders.filter((o) => o.status === st).length;

  const bridgeEndpoint =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/public/payments/sms-bridge`
      : 'https://avalon-tz.duckdns.org/api/public/payments/sms-bridge';

  const copySnippet = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((p) => (p === key ? null : p)), 2500);
    } catch {
      // ignore
    }
  };

  const fetchAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [ordRes, evRes] = await Promise.all([
        authFetch('/api/business/customer-orders'),
        authFetch('/api/business/customer-orders/payment-events'),
      ]);
      if (!ordRes.ok) throw new Error('Imeshindwa kupakia oda za wateja.');
      const ordData = await ordRes.json();
      setOrders(ordData.orders || []);
      if (evRes.ok) {
        const evData = await evRes.json();
        setPaymentEvents(evData.events || []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hitilafu imetokea.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchAll();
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
        const recNo = data.order?.posReceiptNumber;
        setSuccessMsg(
          `Oda #${orderId} imekamilika (PAID & PROCESSED)${
            recNo ? `, imeingizwa POS (${recNo}) & stoo imepunguzwa` : ''
          } na SMS ya uthibitisho imewekwa kwenye foleni.`
        );
      }
      onOrdersChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hitilafu imetokea.');
    } finally {
      setBusyId(null);
    }
  };

  const handlePrintReceipt = async (order: CustomerOrder) => {
    const code = order.trackingCode || `AV-${order.id.slice(-6).toUpperCase()}`;
    const trackUrl = buildOrderTrackUrl(code);
    try {
      const qr = await QRCode.toDataURL(trackUrl, {
        width: 160,
        margin: 1,
        color: { dark: '#000000', light: '#ffffff' },
      });
      setPrintQrUrl(qr);
    } catch {
      setPrintQrUrl('');
    }
    setPrintOrder(order);
    window.setTimeout(() => {
      window.print();
    }, 90);
  };

  const buildWhatsappHref = (order: CustomerOrder): string | null => {
    const waPhone = normalizeWhatsappTzPhone(order.customerPhone);
    if (!waPhone) return null;
    const code = order.trackingCode || `AV-${order.id.slice(-6).toUpperCase()}`;
    const trackUrl = buildOrderTrackUrl(code);
    const itemsSummary = order.items
      .map((it) => `• ${it.productName} x${it.quantity} = ${formatTzs(it.totalPriceTzs)}`)
      .join('\n');
    const statusLine =
      order.status === 'PROCESSED'
        ? 'IMELIPWA & IMEKAMILIKA (PROCESSED)'
        : order.paymentStatus === 'PAID'
        ? 'IMELIPWA (PAID) — Inaandaliwa'
        : order.status === 'ACCEPTED'
        ? 'IMEKUBALIWA (Inasubiri Malipo ndani ya masaa 72)'
        : 'IMEPOKEWA';
    const msg =
      `Habari ${order.customerName},\n` +
      `Oda yako ya AVALON: *${code}*\n` +
      `Hali: *${statusLine}*\n\n` +
      `Bidhaa:\n${itemsSummary}\n` +
      (order.deliveryFeeTzs > 0
        ? `Delivery: ${formatTzs(order.deliveryFeeTzs)}\n`
        : order.isFreeDelivery
        ? `Delivery: BURE (Free Delivery ≤ 3km)\n`
        : '') +
      `*Jumla Kuu: ${formatTzs(order.totalAmountTzs)}*\n\n` +
      `Fuatilia oda yako hapa: ${trackUrl}`;
    return `https://wa.me/${waPhone}?text=${encodeURIComponent(msg)}`;
  };

  const handleMatchSms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!smsInput.trim()) {
      setError('Tafadhali bandika SMS ya benki au simu kwanza.');
      return;
    }
    setMatchingSms(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await authFetch('/api/business/customer-orders/match-sms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText: smsInput.trim(),
          receivedLine: smsLine,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Imeshindwa kuchakata SMS.');

      if (data.duplicate) {
        setError('Muamala huu tayari ulishanaswa na kuwekwa kwenye mfumo.');
      } else if (data.matchedOrder) {
        setSuccessMsg(
          `Imelingana! Oda #${data.matchedOrder.id} imewekwa PAID (${data.event.provider} · ${formatTzs(
            data.event.amountTzs
          )} · Ref: ${data.event.txRef}). SMS ya uthibitisho imetumwa kwa mteja.`
        );
        setSmsInput('');
      } else {
        setSuccessMsg(
          `SMS imesomwa (${data.event.provider} · ${formatTzs(
            data.event.amountTzs
          )} · Ref: ${data.event.txRef}) lakini haijaunganishwa kiotomatiki: ${
            data.reason || 'Iangalie chini uiunganishe na oda.'
          }`
        );
        setSmsInput('');
      }
      await fetchAll();
      onOrdersChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hitilafu imetokea.');
    } finally {
      setMatchingSms(false);
    }
  };

  const handleLinkPayment = async (eventId: string) => {
    const orderId = linkOrderChoice[eventId];
    if (!orderId) {
      setError('Chagua oda kwanza kabla ya kuunganisha malipo.');
      return;
    }
    setBusyId(eventId);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await authFetch(`/api/business/customer-orders/${orderId}/link-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Imeshindwa kuunganisha malipo.');
      setSuccessMsg(`Oda #${orderId} imeunganishwa na malipo na kuwekwa PAID!`);
      await fetchAll();
      onOrdersChanged?.();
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
      setSelectedOrderIds((prev) => prev.filter((id) => id !== orderId));
      setConfirmDeleteId(null);
      setSuccessMsg(`Oda #${orderId} imefutwa kikamilifu.`);
      onOrdersChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hitilafu imetokea.');
    } finally {
      setBusyId(null);
    }
  };

  const handleBulkDeleteOrders = async () => {
    if (selectedVisibleOrderIds.length === 0) return;
    setDeletingBulkOrders(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await authFetch('/api/business/customer-orders/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: selectedVisibleOrderIds }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        deletedIds?: string[];
        deletedCount?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Imeshindwa kufuta oda zilizochaguliwa.');
      const deletedSet = new Set(data.deletedIds || selectedVisibleOrderIds);
      setOrders((prev) => prev.filter((o) => !deletedSet.has(o.id)));
      setSelectedOrderIds((prev) => prev.filter((id) => !deletedSet.has(id)));
      setConfirmBulkDeleteOrders(false);
      setSuccessMsg(
        `Oda ${data.deletedCount ?? deletedSet.size} zilizochaguliwa zimefutwa kikamilifu.`
      );
      onOrdersChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hitilafu imetokea.');
    } finally {
      setDeletingBulkOrders(false);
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
              {t(
                'Pokea oda, nasa SMS za NMB/CRDB/Equity/M-Pesa/HaloPesa kiotomatiki na uone PAID',
                'Manage customer orders and auto-capture bank/SIM payment SMS as PAID'
              )}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={fetchAll}
          disabled={loading}
          className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs inline-flex items-center gap-2 transition-colors cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t('Onyesha Upya', 'Refresh')}</span>
        </button>
      </div>

      {/* Automatic Bank & SIM SMS Bridge Panel */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <button
          type="button"
          onClick={() => setShowSmsPanel((v) => !v)}
          className="w-full px-5 py-3.5 bg-[#071942] text-white flex items-center justify-between gap-3 cursor-pointer"
        >
          <div className="flex items-center gap-2.5 text-left">
            <Smartphone className="w-5 h-5 text-amber-400 shrink-0" />
            <div>
              <p className="font-display font-bold text-sm text-amber-300">
                {t(
                  'Kituo cha Kunasa SMS za Malipo (Auto-PAID: 0613601119 & 0747401119)',
                  'Auto-PAID Bank & Mobile SMS Bridge (0613601119 & 0747401119)'
                )}
              </p>
              <p className="text-[11px] text-blue-200">
                {t(
                  '0613601119 (NMB, CRDB, HaloPesa) · 0747401119 (Equity, M-Pesa)',
                  '0613601119 (NMB, CRDB, HaloPesa) · 0747401119 (Equity, M-Pesa)'
                )}
              </p>
            </div>
          </div>
          {showSmsPanel ? (
            <ChevronUp className="w-4 h-4 text-amber-300 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-amber-300 shrink-0" />
          )}
        </button>

        {showSmsPanel && (
          <div className="p-5 space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Forwarding setup guide */}
              <div className="space-y-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div className="flex items-center gap-2 text-xs font-extrabold text-[#071942]">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  <span>{t('Jinsi ya Kuunganisha Simu Zako Mbili', 'Connect Your Two Alert Phones')}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                  <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                    <p className="font-mono font-extrabold text-[#071942]">SIM 0613601119</p>
                    <p className="text-slate-600 mt-0.5">
                      SMS za <strong>NMB</strong> (30310076487), <strong>CRDB</strong> (0152891261800) &amp; <strong>HaloPesa</strong>
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                    <p className="font-mono font-extrabold text-[#a32638]">SIM 0747401119</p>
                    <p className="text-slate-600 mt-0.5">
                      SMS za <strong>Equity</strong> (3017111380158) &amp; <strong>M-Pesa</strong>
                    </p>
                  </div>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  {t(
                    'Kwenye MacroDroid (iliyopo kwenye simu zako), weka Trigger: SMS Received (Any/NMB/CRDB/EQUITY/M-Pesa/HaloPesa), kisha Action: HTTP Request (POST):',
                    'In MacroDroid on your phones, set Trigger: SMS Received, then Action: HTTP Request (POST):'
                  )}
                </p>
                <div className="bg-slate-900 text-amber-300 font-mono text-[11px] p-3 rounded-lg space-y-1.5 break-all">
                  <div className="flex items-center justify-between gap-2">
                    <span>URL: {bridgeEndpoint}</span>
                    <button
                      type="button"
                      onClick={() => void copySnippet('url', bridgeEndpoint)}
                      className="text-white hover:text-amber-300 shrink-0 cursor-pointer"
                      title="Copy URL"
                    >
                      {copiedKey === 'url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <div className="text-emerald-300">Header: x-avalon-bridge-token: &lt;TOKEN YAKO&gt;</div>
                  <div className="text-sky-300">Content-Type: application/x-www-form-urlencoded</div>
                  <div className="text-slate-200 flex items-center justify-between gap-2">
                    <span>0613601119: rawText=[sms_message]&amp;receivedLine=0613601119</span>
                    <button
                      type="button"
                      onClick={() =>
                        void copySnippet(
                          'body1',
                          'rawText=[sms_message]&receivedLine=0613601119'
                        )
                      }
                      className="text-white hover:text-amber-300 shrink-0 cursor-pointer"
                      title="Copy 0613601119 Body"
                    >
                      {copiedKey === 'body1' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <div className="text-slate-200 flex items-center justify-between gap-2">
                    <span>0747401119: rawText=[sms_message]&amp;receivedLine=0747401119</span>
                    <button
                      type="button"
                      onClick={() =>
                        void copySnippet(
                          'body2',
                          'rawText=[sms_message]&receivedLine=0747401119'
                        )
                      }
                      className="text-white hover:text-amber-300 shrink-0 cursor-pointer"
                      title="Copy 0747401119 Body"
                    >
                      {copiedKey === 'body2' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
                <p className="text-[10px] text-slate-500">
                  {t(
                    'Kutumia x-www-form-urlencoded kunazuia makosa pindi SMS ya benki inapokuwa na mistari mingi au alama za nukuu. Token ya Bridge inatengenezwa kwenye Ujumbe & Risiti.',
                    'Using x-www-form-urlencoded prevents errors when bank SMS messages contain line breaks or quotes. Generate your Bridge Token in Messaging Center.'
                  )}
                </p>
              </div>

              {/* Manual SMS paste / test matcher */}
              <form
                onSubmit={handleMatchSms}
                className="space-y-3 bg-slate-50 p-4 rounded-xl border border-slate-200"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[#071942]">
                    {t('Bandika / Jaribu SMS ya Malipo', 'Paste or Test Bank/SIM SMS')}
                  </span>
                  <select
                    value={smsLine}
                    onChange={(e) => setSmsLine(e.target.value)}
                    className="px-2 py-1 rounded-lg border border-slate-300 text-[11px] font-bold bg-white"
                  >
                    <option value="0613601119">0613601119 (NMB/CRDB/Halo)</option>
                    <option value="0747401119">0747401119 (Equity/M-Pesa)</option>
                  </select>
                </div>
                <textarea
                  rows={4}
                  value={smsInput}
                  onChange={(e) => setSmsInput(e.target.value)}
                  placeholder="Mf. NMB: Account 30310076487 credited with TZS 25,000.00 from JUMA MWINYI Ref NMB12345678..."
                  className="w-full p-2.5 rounded-xl border border-slate-300 font-mono text-[11px] bg-white focus:ring-2 focus:ring-[#071942] outline-none"
                />
                <button
                  type="submit"
                  disabled={matchingSms}
                  className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer transition-colors"
                >
                  {matchingSms
                    ? t('Inasoma na kulinganisha...', 'Parsing & matching...')
                    : t('Soma SMS & Weka Oda PAID', 'Parse SMS & Mark Order PAID')}
                </button>
              </form>
            </div>

            {/* Recent Captured SMS Events */}
            {paymentEvents.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                  {t('SMS za Malipo Zilizokamatwa Hivi Karibuni', 'Recent Captured Payment SMS')} ({paymentEvents.length})
                </h3>
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {paymentEvents.map((ev) => (
                    <div
                      key={ev.id}
                      className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex flex-col md:flex-row md:items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded font-extrabold text-[10px] ${
                              ev.status === 'MATCHED'
                                ? 'bg-emerald-100 text-emerald-800'
                                : ev.status === 'IGNORED_DEBIT'
                                ? 'bg-slate-200 text-slate-700'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {ev.status === 'MATCHED'
                              ? 'PAID / MATCHED'
                              : ev.status === 'IGNORED_DEBIT'
                              ? 'DEBIT (PUUZWA)'
                              : 'HAIJAUNGANISHWA'}
                          </span>
                          <strong className="text-[#071942]">{ev.provider}</strong>
                          <span className="font-mono font-bold text-emerald-700">
                            {formatTzs(ev.amountTzs)}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            Ref: {ev.txRef}
                          </span>
                          {ev.receivedLine && (
                            <span className="text-[10px] text-slate-500">
                              SIM: {ev.receivedLine}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-600 truncate max-w-2xl">
                          {ev.rawText}
                        </p>
                      </div>

                      {ev.status === 'MATCHED' && ev.matchedOrderId ? (
                        <span className="font-mono text-[11px] font-bold text-emerald-700 shrink-0">
                          → #{ev.matchedOrderId}
                        </span>
                      ) : ev.status === 'UNMATCHED' && unpaidOrders.length > 0 ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <select
                            value={linkOrderChoice[ev.id] || ''}
                            onChange={(e) =>
                              setLinkOrderChoice((prev) => ({ ...prev, [ev.id]: e.target.value }))
                            }
                            className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px]"
                          >
                            <option value="">Chagua oda...</option>
                            {unpaidOrders.map((o) => (
                              <option key={o.id} value={o.id}>
                                #{o.id.slice(-6)} · {o.customerName} ({formatTzs(o.totalAmountTzs)})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={busyId === ev.id || !linkOrderChoice[ev.id]}
                            onClick={() => void handleLinkPayment(ev.id)}
                            className="px-2.5 py-1 rounded-lg bg-[#071942] hover:bg-[#0d2763] disabled:opacity-40 text-amber-300 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Link2 className="w-3 h-3" />
                            <span>Unganisha</span>
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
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

      {/* Order Status Filter Tabs (easy workflow: Accept first, Process later) */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 sm:flex-wrap">
        {(
          [
            { id: 'ALL', label: `Zote (${orders.length})` },
            { id: 'PENDING', label: `Oda Mpya (${countByStatus('PENDING')})` },
            { id: 'ACCEPTED', label: `Zilizokubaliwa (${countByStatus('ACCEPTED')})` },
            { id: 'PROCESSING', label: `Inashughulikiwa (${countByStatus('PROCESSING')})` },
            { id: 'PROCESSED', label: `Zilizokamilika (${countByStatus('PROCESSED')})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStatusFilter(tab.id)}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              statusFilter === tab.id
                ? 'bg-[#071942] text-amber-300 border-[#071942]'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Bulk Select / Delete Bar */}
      {deletableVisibleOrderIds.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs shadow-xs">
          <label className="inline-flex items-center gap-2 font-bold text-[#071942] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={allDeletableOrdersMarked}
              onChange={() => {
                setConfirmBulkDeleteOrders(false);
                setSelectedOrderIds(
                  allDeletableOrdersMarked ? [] : deletableVisibleOrderIds
                );
              }}
              className="w-4 h-4 accent-[#071942] rounded cursor-pointer"
            />
            <span>
              {allDeletableOrdersMarked
                ? `Ondoa Alama Zote (${deletableVisibleOrderIds.length})`
                : `Mark Zote Zinazofutika (${deletableVisibleOrderIds.length})`}
            </span>
          </label>

          {selectedVisibleOrderIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-amber-900 bg-amber-100 px-2.5 py-0.5 rounded-md tabular-nums">
                Zimechaguliwa: {selectedVisibleOrderIds.length}
              </span>
              {confirmBulkDeleteOrders ? (
                <>
                  <button
                    type="button"
                    disabled={deletingBulkOrders}
                    onClick={() => void handleBulkDeleteOrders()}
                    className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer disabled:opacity-50"
                  >
                    {deletingBulkOrders
                      ? 'Inafuta...'
                      : `Thibitisha Futa (${selectedVisibleOrderIds.length})`}
                  </button>
                  <button
                    type="button"
                    disabled={deletingBulkOrders}
                    onClick={() => setConfirmBulkDeleteOrders(false)}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                  >
                    Ghairi
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setSelectedOrderIds([])}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                  >
                    Ondoa Alama
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmBulkDeleteOrders(true)}
                    className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Futa Zilizochaguliwa ({selectedVisibleOrderIds.length})</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Orders List */}
      {loading && orders.length === 0 ? (
        <div className="py-16 text-center text-slate-500 font-medium">Inapakia oda za wateja...</div>
      ) : filteredOrders.length === 0 ? (
        <div className="bg-white p-12 text-center rounded-2xl border border-slate-200 shadow-sm space-y-3">
          <ShoppingBag className="w-12 h-12 text-slate-300 mx-auto" />
          <p className="font-bold text-slate-700 text-sm">
            {orders.length === 0
              ? 'Hakuna oda zilizowekwa bado.'
              : 'Hakuna oda kwenye kichujio hiki kwa sasa.'}
          </p>
          <p className="text-xs text-slate-500">Wateja wakiweka oda kupitia duka la mtandaoni utaziona hapa.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {filteredOrders.map((order) => {
            const isBusy = busyId === order.id;
            const isPaid = order.paymentStatus === 'PAID';
            const canDeleteOrder = isOwner || order.status !== 'PROCESSED';
            const isOrderSelected = selectedVisibleOrderIds.includes(order.id);
            return (
              <div
                key={order.id}
                className={`rounded-2xl border p-5 shadow-sm transition-all space-y-4 ${
                  isOrderSelected
                    ? 'bg-amber-50/60 border-amber-400'
                    : isPaid
                    ? 'bg-white border-emerald-300'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    {canDeleteOrder && (
                      <input
                        type="checkbox"
                        aria-label={`Mark oda ${order.trackingCode || order.id}`}
                        checked={isOrderSelected}
                        onChange={() =>
                          setSelectedOrderIds((prev) =>
                            prev.includes(order.id)
                              ? prev.filter((x) => x !== order.id)
                              : [...prev, order.id]
                          )
                        }
                        className="w-4 h-4 accent-[#071942] rounded cursor-pointer shrink-0"
                      />
                    )}
                    <span className="font-display font-extrabold text-sm text-[#071942] bg-blue-50 px-3 py-1 rounded-lg border border-blue-100">
                      {order.trackingCode ? `${order.trackingCode}` : `#${order.id}`}
                    </span>
                    <span
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1 ${
                        isPaid
                          ? 'bg-emerald-600 text-white'
                          : 'bg-amber-100 text-amber-800 border border-amber-200'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{isPaid ? 'PAID (IMELIPIWA)' : 'UNPAID'}</span>
                    </span>
                    {order.paymentMethod === 'PAY_AT_STORE' && !isPaid && (
                      <span className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-blue-100 text-[#071942] border border-blue-200">
                        LIPA DUKANI
                      </span>
                    )}
                    {order.posReceiptNumber && (
                      <span className="px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                        POS &amp; Stoo: {order.posReceiptNumber}
                      </span>
                    )}
                    {((order.status === 'ACCEPTED' && !isPaid) || order.status === 'PROCESSED') &&
                      order.expiresAt && (
                        <span
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                            order.status === 'PROCESSED'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          Inajifuta baada ya masaa{' '}
                          {Math.max(
                            0,
                            Math.ceil(
                              (new Date(order.expiresAt).getTime() - Date.now()) /
                                (60 * 60 * 1000)
                            )
                          )}
                        </span>
                      )}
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

                {/* Captured Payment Evidence Banner */}
                {isPaid && order.paymentProvider && (
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-emerald-800">
                        {order.paymentProvider === 'DUKANI (CASH/POS)'
                          ? 'Malipo yamethibitishwa dukani na mhudumu:'
                          : 'Malipo yamethibitishwa (SMS Auto):'}
                      </strong>
                      <span className="font-bold">{order.paymentProvider}</span>
                      {order.paidAmountTzs ? (
                        <span className="font-mono font-extrabold">{formatTzs(order.paidAmountTzs)}</span>
                      ) : null}
                      {order.paymentRef && (
                        <span className="font-mono text-[11px]">Ref: {order.paymentRef}</span>
                      )}
                      {order.paymentReceivedLine && (
                        <span className="text-[11px]">SIM: {order.paymentReceivedLine}</span>
                      )}
                    </div>
                    {order.paidAt && (
                      <span className="text-[11px] text-emerald-700">
                        {new Date(order.paidAt).toLocaleString()}
                      </span>
                    )}
                  </div>
                )}

                {/* Fulfillment & Items */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-1.5 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                    <p className="font-bold text-slate-900 flex items-center gap-1.5">
                      <Truck className="w-4 h-4 text-[#071942]" />
                      <span>
                        Aina:{' '}
                        {order.fulfillmentType === 'DELIVERY'
                          ? 'Kuletewa (Delivery)'
                          : 'Kufuata Dukani (Pickup)'}
                      </span>
                    </p>
                    {order.fulfillmentType === 'DELIVERY' && (
                      <>
                        <p className="text-slate-600 flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>
                            Anwani: {order.deliveryAddress || 'Haijawekwa'} ({order.deliveryDistanceKm} km)
                          </span>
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
                          <span>
                            {it.productName} x {it.quantity}
                          </span>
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
                      {order.paymentMethod === 'PAY_AT_STORE' && !isPaid
                        ? 'Thibitisha Amelipa & Mpe Order'
                        : 'Imelipiwa & Processed & SMS'}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handlePrintReceipt(order)}
                      className="px-3 py-1.5 rounded-lg bg-[#071942] hover:bg-[#0d2763] text-amber-300 font-bold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Chapa Risiti</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setQrPreviewOrder(order)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs inline-flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      <span>QR</span>
                    </button>
                    {(() => {
                      const waHref = buildWhatsappHref(order);
                      if (!waHref) return null;
                      return (
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 font-bold text-xs inline-flex items-center gap-1.5 transition-colors"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>WhatsApp</span>
                        </a>
                      );
                    })()}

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
              </div>
            );
          })}
        </div>
      )}

      {/* QR Code Quick Modal */}
      {qrPreviewOrder && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 no-print"
          onClick={() => setQrPreviewOrder(null)}
        >
          <div
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl p-6 max-w-xs w-full text-center space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="font-display font-extrabold text-sm text-[#071942]">
              QR Code ya Oda {qrPreviewOrder.trackingCode || `#${qrPreviewOrder.id.slice(-6)}`}
            </div>
            <p className="text-xs text-slate-500">
              Mteja anaweza kuscan QR hii kufuatilia oda yake moja kwa moja
            </p>
            <div className="flex justify-center">
              <QrCodeBox
                value={buildOrderTrackUrl(
                  qrPreviewOrder.trackingCode || `AV-${qrPreviewOrder.id.slice(-6).toUpperCase()}`
                )}
                size={160}
                caption={qrPreviewOrder.trackingCode || qrPreviewOrder.id}
              />
            </div>
            <button
              type="button"
              onClick={() => setQrPreviewOrder(null)}
              className="w-full py-2 rounded-xl bg-[#071942] text-amber-300 font-bold text-xs cursor-pointer"
            >
              Funga
            </button>
          </div>
        </div>
      )}

      {/* 80mm Thermal / PDF Print Receipt with Scannable Tracking QR */}
      {printOrder && (
        <div className="hidden print:block thermal-receipt-print font-mono text-[11px] leading-snug text-black p-2 max-w-[300px] mx-auto">
          <div className="text-center border-b border-dashed border-black pb-2 mb-2">
            <div className="font-bold text-sm">AVALON INVESTMENT</div>
            <div>0613 601 119 / 0747 401 119</div>
            <div className="text-[10px]">RISITI YA ODA YA MTEJA</div>
          </div>
          <div className="space-y-0.5 mb-2">
            <div>
              Kodi: <strong>{printOrder.trackingCode || `#${printOrder.id.slice(-6)}`}</strong>
            </div>
            {printOrder.posReceiptNumber && (
              <div>POS Ref: {printOrder.posReceiptNumber}</div>
            )}
            <div>Tarehe: {new Date(printOrder.createdAt).toLocaleString()}</div>
            <div>Mteja: {printOrder.customerName}</div>
            <div>Simu: {printOrder.customerPhone}</div>
            <div>
              Upokeaji:{' '}
              {printOrder.fulfillmentType === 'DELIVERY' ? 'Delivery' : 'Kuchukua Dukani'}
            </div>
            {printOrder.deliveryAddress && <div>Anwani: {printOrder.deliveryAddress}</div>}
          </div>
          <div className="border-t border-b border-dashed border-black py-1.5 my-1.5 space-y-1">
            {printOrder.items.map((it, i) => (
              <div key={i} className="flex justify-between gap-2">
                <span>
                  {it.productName} x{it.quantity}
                </span>
                <span>{formatTzs(it.totalPriceTzs)}</span>
              </div>
            ))}
            {printOrder.deliveryFeeTzs > 0 && (
              <div className="flex justify-between gap-2">
                <span>Delivery</span>
                <span>{formatTzs(printOrder.deliveryFeeTzs)}</span>
              </div>
            )}
          </div>
          <div className="flex justify-between font-bold text-xs mb-1">
            <span>JUMLA KUU:</span>
            <span>{formatTzs(printOrder.totalAmountTzs)}</span>
          </div>
          <div className="text-[10px] mb-2">
            Malipo:{' '}
            <strong>
              {printOrder.paymentStatus === 'PAID'
                ? `PAID (${printOrder.paymentProvider || 'DUKANI'})`
                : 'HAIJALIPWA (UNPAID)'}
            </strong>
          </div>
          {printQrUrl && (
            <div className="flex flex-col items-center border-t border-dashed border-black pt-2 mt-2">
              <img src={printQrUrl} alt="Order QR" width={110} height={110} />
              <div className="text-[9px] mt-1">Scan kufuatilia oda (Saa 72)</div>
            </div>
          )}
          <div className="text-center border-t border-dashed border-black pt-2 mt-2 text-[10px]">
            Asante kwa biashara na AVALON!
          </div>
        </div>
      )}
    </div>
  );
};
