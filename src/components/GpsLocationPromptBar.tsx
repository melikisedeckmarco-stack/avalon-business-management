import React, { useState } from 'react';
import { BellRing, MapPin, X } from 'lucide-react';
import type { GpsPermissionStatus, PushAlarmStatus } from '../hooks/useDevicePresence.ts';
import { useLanguage } from '../i18n.tsx';

interface GpsLocationPromptBarProps {
  gpsStatus: GpsPermissionStatus;
  onRequestGps: () => Promise<{ ok: boolean; error?: string }>;
  pushStatus?: PushAlarmStatus;
  onEnableBackgroundAlarms?: () => Promise<{ ok: boolean; status: PushAlarmStatus }>;
}

export const GpsLocationPromptBar: React.FC<GpsLocationPromptBarProps> = ({
  gpsStatus,
  onRequestGps,
  pushStatus = 'UNSUPPORTED',
  onEnableBackgroundAlarms,
}) => {
  const { t } = useLanguage();
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  const needsGps = gpsStatus !== 'GRANTED' && gpsStatus !== 'UNAVAILABLE';
  const needsPush = pushStatus === 'PROMPT' && Boolean(onEnableBackgroundAlarms);

  if (dismissed || (!needsGps && !needsPush)) {
    return null;
  }

  const handleEnableGps = async () => {
    setBusy(true);
    try {
      const res = await onRequestGps();
      if (!res.ok) {
        setShowHelp(true);
      }
      if (needsPush && onEnableBackgroundAlarms) {
        await onEnableBackgroundAlarms();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleEnablePush = async () => {
    if (!onEnableBackgroundAlarms) return;
    setPushBusy(true);
    try {
      await onEnableBackgroundAlarms();
    } finally {
      setPushBusy(false);
    }
  };

  const isDenied = gpsStatus === 'DENIED';
  const pushOnly = !needsGps && needsPush;

  return (
    <div className="fixed bottom-20 lg:bottom-4 left-3 right-3 sm:left-auto sm:right-4 sm:max-w-sm z-40 rounded-2xl border border-amber-300 bg-amber-50/95 backdrop-blur-md shadow-lg p-3 text-xs text-amber-950">
      <div className="flex items-start gap-2.5">
        <div className="w-8 h-8 rounded-xl bg-amber-200/80 text-amber-900 flex items-center justify-center shrink-0">
          {pushOnly ? <BellRing className="w-4 h-4" /> : <MapPin className="w-4 h-4" />}
        </div>
        <div className="flex-1 min-w-0 space-y-1">
          <div className="font-bold leading-tight">
            {pushOnly
              ? t('Washa Alarm ya Simu (App Ikifungwa)', 'Enable Background Alarms (App Closed)')
              : isDenied
              ? t('GPS imezuiwa kwenye kivinjari', 'GPS is blocked in your browser')
              : t('Washa Mahali (GPS) & Alarm za Kifaa', 'Enable Location (GPS) & Device Alarms')}
          </div>
          <p className="text-[11px] text-amber-900/90 leading-snug">
            {pushOnly
              ? t(
                  'Ruhusu arifa (Notifications) ili Owner akipiga alarm simu yako itoe mlio hata app ikiwa imefungwa.',
                  'Allow notifications so Owner alarms wake your phone even when the app is closed.'
                )
              : isDenied || showHelp
              ? t(
                  'Bonyeza alama ya kufuli/mipangilio kando ya anwani ya tovuti (URL) → Location / Mahali → chagua Allow / Ruhusu, kisha bonyeza Jaribu Tena.',
                  'Tap the padlock/site-settings icon beside the URL → Location → select Allow, then tap Try Again.'
                )
              : t(
                  'Bonyeza "Washa GPS" ili Owner aone mahali halisi na akupigie alarm hata ukiwa nje ya app.',
                  'Tap "Enable GPS" so the Owner can see live location and reach you with alarms.'
                )}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {needsGps && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleEnableGps()}
                className="min-h-[32px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-60"
              >
                {busy
                  ? t('Inatafuta...', 'Checking...')
                  : isDenied || showHelp
                  ? t('Jaribu Tena', 'Try Again')
                  : t('Washa GPS', 'Enable GPS')}
              </button>
            )}
            {needsPush && (
              <button
                type="button"
                disabled={pushBusy}
                onClick={() => void handleEnablePush()}
                className="min-h-[32px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer disabled:opacity-60"
              >
                {pushBusy
                  ? t('Inawasha...', 'Enabling...')
                  : t('Washa Alarm', 'Enable Alarm')}
              </button>
            )}
            <button
              type="button"
              onClick={() => setDismissed(true)}
              className="min-h-[32px] px-2.5 rounded-lg border border-amber-300 bg-white/80 text-amber-900 font-semibold cursor-pointer"
            >
              {t('Baadaye', 'Later')}
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label={t('Funga', 'Close')}
          className="text-amber-700 hover:text-amber-950 p-0.5 cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
