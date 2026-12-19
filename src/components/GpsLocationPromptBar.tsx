import React, { useState } from 'react';
import { MapPin, X } from 'lucide-react';
import type { GpsPermissionStatus } from '../hooks/useDevicePresence.ts';
import { useLanguage } from '../i18n.tsx';

interface GpsLocationPromptBarProps {
  gpsStatus: GpsPermissionStatus;
  onRequestGps: () => Promise<{ ok: boolean; error?: string }>;
}

export const GpsLocationPromptBar: React.FC<GpsLocationPromptBarProps> = ({
  gpsStatus,
  onRequestGps,
}) => {
  const { t } = useLanguage();
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  if (dismissed || gpsStatus === 'GRANTED' || gpsStatus === 'UNAVAILABLE') {
    return null;
  }

  const handleEnable = async () => {
    setBusy(true);
    try {
      const res = await onRequestGps();
      if (!res.ok) {
        setShowHelp(true);
      }
    } finally {
      setBusy(false);
    }
  };

  const isDenied = gpsStatus === 'DENIED';

  return (
    <div className="fixed bottom-20 lg:bottom-4 left-3 right-3 sm:left-auto sm:right-4 sm:max-w-sm z-40 rounded-2xl border border-amber-300 bg-amber-50/95 backdrop-blur-md shadow-lg p-3 text-xs text-amber-950">
      <div className="flex items-start gap-2.5">
        <div className="w-8 h-8 rounded-xl bg-amber-200/80 text-amber-900 flex items-center justify-center shrink-0">
          <MapPin className="w-4 h-4" />
        </div>
        <div className="flex-1 min-w-0 space-y-1">
          <div className="font-bold leading-tight">
            {isDenied
              ? t('GPS imezuiwa kwenye kivinjari', 'GPS is blocked in your browser')
              : t('Washa Mahali (GPS) kwa Kifaa Hiki', 'Enable Location (GPS) for This Device')}
          </div>
          <p className="text-[11px] text-amber-900/90 leading-snug">
            {isDenied || showHelp
              ? t(
                  'Bonyeza alama ya kufuli/mipangilio kando ya anwani ya tovuti (URL) → Location / Mahali → chagua Allow / Ruhusu, kisha bonyeza Jaribu Tena.',
                  'Tap the padlock/site-settings icon beside the URL → Location → select Allow, then tap Try Again.'
                )
              : t(
                  'Bonyeza "Washa GPS" ili Owner aone mahali halisi kifaa kilipo online.',
                  'Tap "Enable GPS" so the Owner can see your device location while online.'
                )}
          </p>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleEnable()}
              className="min-h-[32px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-60"
            >
              {busy
                ? t('Inatafuta...', 'Checking...')
                : isDenied || showHelp
                ? t('Jaribu Tena', 'Try Again')
                : t('Washa GPS', 'Enable GPS')}
            </button>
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
