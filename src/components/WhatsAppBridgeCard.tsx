import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  LogOut,
  MessageCircle,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { WhatsAppBridgeStatus } from '../hotspotAndMessagingTypes.ts';
import { useLanguage } from '../i18n.tsx';

interface WhatsAppBridgeCardProps {
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
  isOffline: boolean;
  onStatusChange?: (connected: boolean) => void;
}

export const WhatsAppBridgeCard: React.FC<WhatsAppBridgeCardProps> = ({
  authFetch,
  isOffline,
  onStatusChange,
}) => {
  const { t } = useLanguage();
  const [status, setStatus] = useState<WhatsAppBridgeStatus | null>(null);
  const [busy, setBusy] = useState<'CONNECT' | 'RESET' | 'DISCONNECT' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const onStatusChangeRef = useRef(onStatusChange);
  const lastConnectedRef = useRef<boolean | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    onStatusChangeRef.current = onStatusChange;
  }, [onStatusChange]);

  const notifyStatusChange = useCallback((connected: boolean) => {
    if (lastConnectedRef.current === connected) return;
    lastConnectedRef.current = connected;
    onStatusChangeRef.current?.(connected);
  }, []);

  const loadStatus = useCallback(async () => {
    if (isOffline || inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const res = await authFetch('/api/messages/whatsapp-bridge/status');
      if (!res.ok) return;
      const data = (await res.json()) as WhatsAppBridgeStatus;
      setStatus(data);
      notifyStatusChange(data.state === 'CONNECTED');
    } catch {
      // Ignore transient poll errors
    } finally {
      inFlightRef.current = false;
    }
  }, [authFetch, isOffline, notifyStatusChange]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (isOffline) return;
    const activePairing =
      status?.state === 'CONNECTING' || status?.state === 'QR_READY';
    const intervalMs = activePairing ? 2500 : 15000;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadStatus();
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isOffline, status?.state, loadStatus]);

  const handleConnect = async (reset = false) => {
    setBusy(reset ? 'RESET' : 'CONNECT');
    setErrorMsg(null);
    try {
      const res = await authFetch('/api/messages/whatsapp-bridge/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reset }),
      });
      const data = (await res.json().catch(() => ({}))) as WhatsAppBridgeStatus & {
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(
          data.error ||
            t('Imeshindikana kuanzisha WhatsApp QR.', 'Failed to start WhatsApp QR.')
        );
        return;
      }
      setStatus(data);
      notifyStatusChange(data.state === 'CONNECTED');
    } catch {
      setErrorMsg(
        t('Hitilafu ya mtandao wakati wa kuunganisha.', 'Network error while connecting.')
      );
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnect = async () => {
    setBusy('DISCONNECT');
    setErrorMsg(null);
    try {
      const res = await authFetch('/api/messages/whatsapp-bridge/disconnect', {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as WhatsAppBridgeStatus & {
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(
          data.error ||
            t('Imeshindikana kutenganisha WhatsApp.', 'Failed to disconnect WhatsApp.')
        );
        return;
      }
      setStatus(data);
      notifyStatusChange(false);
    } catch {
      setErrorMsg(
        t('Hitilafu ya mtandao wakati wa kutenganisha.', 'Network error while disconnecting.')
      );
    } finally {
      setBusy(null);
    }
  };

  const state = status?.state || 'DISCONNECTED';

  return (
    <section className="bg-white border border-emerald-200 rounded-2xl p-5 space-y-4 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-emerald-100">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
            <MessageCircle className="w-4 h-4 text-emerald-700" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-royal-950">
              {t(
                'WhatsApp Direct (Scan QR Mara Moja — Bila MacroDroid)',
                'WhatsApp Direct (One-Time QR Scan — No MacroDroid)'
              )}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              {t(
                'Scan QR kama WhatsApp Web ili server itume risiti kimyakimya bila kugusa simu wala UI interaction.',
                'Scan once like WhatsApp Web so the server sends receipts silently without touching your phone.'
              )}
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
            state === 'CONNECTED'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : state === 'QR_READY' || state === 'CONNECTING'
              ? 'bg-amber-50 text-amber-900 border-amber-200'
              : 'bg-slate-100 text-slate-700 border-slate-200'
          }`}
        >
          {state === 'CONNECTED' && <CheckCircle2 className="w-3.5 h-3.5" />}
          {(state === 'CONNECTING' || state === 'QR_READY') && (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          )}
          <span>
            {state === 'CONNECTED'
              ? t('IMEUNGANISHWA', 'CONNECTED')
              : state === 'QR_READY'
              ? t('SCAN QR SASA', 'SCAN QR NOW')
              : state === 'CONNECTING'
              ? t('INAUNGANISHA...', 'CONNECTING...')
              : state === 'LOGGED_OUT'
              ? t('IMETENGANISHWA', 'LOGGED OUT')
              : t('HAIJAUNGANISHWA', 'NOT CONNECTED')}
          </span>
        </span>
      </div>

      {(errorMsg || status?.lastError) && (
        <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs">
          {errorMsg || status?.lastError}
        </div>
      )}

      {state === 'CONNECTED' && (
        <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1 text-xs">
            <div className="font-bold text-emerald-950 text-sm">
              {status?.connectedPhone || t('Namba Imeunganishwa', 'Number Connected')}
              {status?.connectedName ? ` · ${status.connectedName}` : ''}
            </div>
            <div className="text-emerald-900">
              {t(
                'Risiti zote za WhatsApp sasa zinatumwa moja kwa moja kimyakimya kutoka server.',
                'All WhatsApp receipts now send silently from the server.'
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-emerald-800 pt-0.5">
              <span className="inline-flex items-center gap-1 font-medium">
                <ShieldCheck className="w-3.5 h-3.5" />
                {t(
                  `Ulinzi wa namba: ${status?.sentCountHour ?? 0}/${status?.maxPerHour ?? 150} saa hii`,
                  `Account guard: ${status?.sentCountHour ?? 0}/${status?.maxPerHour ?? 150} this hour`
                )}
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleDisconnect()}
            className="min-h-[38px] px-4 rounded-xl border border-red-200 bg-white hover:bg-red-50 disabled:opacity-50 text-red-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
          >
            {busy === 'DISCONNECT' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <LogOut className="w-3.5 h-3.5" />
            )}
            <span>{t('Tenganisha WhatsApp', 'Disconnect WhatsApp')}</span>
          </button>
        </div>
      )}

      {state === 'QR_READY' && status?.qrDataUrl && (
        <div className="flex flex-col sm:flex-row items-center gap-5 bg-slate-50 border border-slate-200 rounded-xl p-4">
          <div className="bg-white p-2 rounded-xl border border-slate-200 shadow-xs shrink-0">
            <img
              src={status.qrDataUrl}
              alt="WhatsApp QR Code"
              className="w-48 h-48 sm:w-52 sm:h-52 object-contain"
            />
          </div>
          <div className="space-y-3 text-xs text-slate-700">
            <ol className="list-decimal list-inside space-y-1.5 leading-relaxed">
              <li>
                {t(
                  'Fungua WhatsApp kwenye simu yako (mf. 0613601119).',
                  'Open WhatsApp on your phone (e.g. 0613601119).'
                )}
              </li>
              <li>
                {t(
                  'Bonyeza nukta 3 (Settings) → Linked Devices → Link a Device.',
                  'Tap Menu (Settings) → Linked Devices → Link a Device.'
                )}
              </li>
              <li>
                {t(
                  'Elekeza kamera kwenye QR code hii. Ikikubali, itaanza kutuma risiti yenyewe!',
                  'Point your camera at this QR code. Once linked, receipts send automatically!'
                )}
              </li>
            </ol>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleConnect(true)}
                className="min-h-[36px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-royal-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy === 'RESET' ? 'animate-spin' : ''}`} />
                <span>{t('Tengeneza QR Mpya', 'Regenerate QR')}</span>
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleDisconnect()}
                className="min-h-[36px] px-3 rounded-lg text-slate-600 hover:bg-slate-200/70 text-xs font-semibold cursor-pointer"
              >
                {t('Ghairi', 'Cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {state !== 'CONNECTED' && state !== 'QR_READY' && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-slate-600 leading-relaxed max-w-xl">
            {t(
              'Haitumii RAM ya VPS hadi utakapoiwasha. Ukishascan QR mara moja, utaendelea kutumia kitufe cha WhatsApp Direct bila kufungua screen ya simu. (Kwa tahadhari: itumie kwa risiti za kawaida za wateja, siyo kutuma matangazo kwa wingi).',
              'Uses zero extra RAM until enabled. After one QR scan, receipts send directly without touching your phone screen. (Tip: use for normal customer receipts, not bulk spam).'
            )}
          </p>
          <button
            type="button"
            disabled={isOffline || busy !== null || state === 'CONNECTING'}
            onClick={() => void handleConnect(false)}
            className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer shrink-0"
          >
            {busy === 'CONNECT' || state === 'CONNECTING' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <QrCode className="w-4 h-4" />
            )}
            <span>
              {state === 'CONNECTING'
                ? t('Inaandaa QR Code...', 'Preparing QR Code...')
                : t('Unganisha WhatsApp (Scan QR)', 'Connect WhatsApp (Scan QR)')}
            </span>
          </button>
        </div>
      )}
    </section>
  );
};
