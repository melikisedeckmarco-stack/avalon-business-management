import React, { useEffect, useState } from 'react';
import { BellRing, CheckCircle2, Volume2, VolumeX } from 'lucide-react';
import {
  getOrCreateSharedAudioContext,
  playAlarmPulse,
  unlockSharedAudioContext,
} from '../hooks/useDevicePresence.ts';
import { useLanguage } from '../i18n.tsx';
import type { DeviceAlarmRecord } from '../presenceTypes.ts';
import { formatDateTime } from '../utils/formatters.ts';

interface DeviceAlarmOverlayProps {
  alarms: DeviceAlarmRecord[];
  onAcknowledge: (alarmId: string) => Promise<void> | void;
}

export const DeviceAlarmOverlay: React.FC<DeviceAlarmOverlayProps> = ({
  alarms,
  onAcknowledge,
}) => {
  const { t } = useLanguage();
  const [muted, setMuted] = useState(false);
  const [ackingId, setAckingId] = useState<string | null>(null);

  const primary = alarms[0] || null;

  useEffect(() => {
    if (!primary) {
      setMuted(false);
      return;
    }

    let step = 0;
    const tick = () => {
      if (!muted) {
        unlockSharedAudioContext();
        const ctx = getOrCreateSharedAudioContext();
        if (ctx && ctx.state === 'running') {
          playAlarmPulse(ctx, step % 2 === 0);
        }
      }
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate([450, 150, 450, 150, 600]);
        } catch {
          // Ignore unsupported vibration
        }
      }
      step += 1;
    };

    tick();
    const interval = window.setInterval(tick, 950);
    return () => {
      window.clearInterval(interval);
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(0);
        } catch {
          // Ignore
        }
      }
    };
  }, [primary, muted]);

  if (!primary) return null;

  const handleAck = async () => {
    setAckingId(primary.id);
    try {
      await onAcknowledge(primary.id);
    } finally {
      setAckingId(null);
    }
  };

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-live="assertive"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-red-950/85 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-md rounded-3xl bg-white shadow-2xl border-4 border-red-500 overflow-hidden">
        <div className="bg-red-600 text-white px-6 py-5 flex items-center justify-between gap-3 animate-pulse">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-white/20 flex items-center justify-center shrink-0">
              <BellRing className="w-7 h-7 text-white" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-widest text-red-100">
                {t('Wito wa Haraka', 'Urgent Alert')}
                {alarms.length > 1 ? ` · (${alarms.length})` : ''}
              </div>
              <h2 className="font-display font-extrabold text-xl leading-tight truncate">
                {t('ALARM KUTOKA KWA OWNER', 'OWNER ALARM')}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? t('Washa sauti', 'Unmute') : t('Nyamazisha', 'Mute')}
            className="w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center shrink-0 cursor-pointer"
          >
            {muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
          </button>
        </div>

        <div className="p-6 space-y-5 text-center">
          <div className="space-y-1">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              {t('Kutoka kwa', 'From')}:{' '}
              <span className="text-royal-950 font-bold">{primary.senderName}</span>
            </div>
            <div className="text-[11px] text-slate-400 tabular-nums">
              {formatDateTime(primary.createdAt)}
            </div>
          </div>

          <div className="rounded-2xl bg-red-50 border border-red-200 px-4 py-4 text-base font-bold text-red-950 leading-snug break-words">
            {primary.message}
          </div>

          <p className="text-xs text-slate-600">
            {t(
              'Bonyeza kitufe hapa chini kuzima alarm na kumjulisha Owner kuwa umeona wito huu.',
              'Tap below to stop the alarm and notify the Owner that you received this alert.'
            )}
          </p>

          <button
            type="button"
            disabled={ackingId === primary.id}
            onClick={() => void handleAck()}
            className="w-full min-h-[56px] px-6 rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white font-display font-extrabold text-base shadow-lg inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-70"
          >
            <CheckCircle2 className="w-6 h-6" />
            <span>
              {ackingId === primary.id
                ? t('Inazima...', 'Stopping...')
                : t('NIMEONA · ZIMA ALARM', 'GOT IT · STOP ALARM')}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
