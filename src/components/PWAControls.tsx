import React, { useState } from 'react';
import { Download, Share2, Smartphone, WifiOff, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useLanguage } from '../i18n';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { t } = useLanguage();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  // If already running inside standalone PWA window, suppress install prompt
  if (isInstalled) {
    return null;
  }

  // Chromium / Android / Windows Chrome / Edge install prompt
  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`inline-flex items-center gap-1.5 font-semibold text-royal-950 bg-amber-400 hover:bg-amber-300 transition-colors shadow-sm cursor-pointer rounded-xl ${
          compact ? 'px-2.5 py-1.5 text-xs min-h-[36px]' : 'px-3.5 py-2 text-xs min-h-[44px]'
        }`}
        title={t('Sakinisha AVALON kama programu kwenye simu au kompyuta yako', 'Install AVALON as a standalone application on your phone or PC')}
      >
        <Download className="w-4 h-4 text-royal-950" />
        <span>{t('Sakinisha App', 'Install App')}</span>
      </button>
    );
  }

  // iOS Safari flow (Apple requires user-initiated 'Add to Home Screen')
  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`inline-flex items-center gap-1.5 font-semibold text-white bg-royal-800 hover:bg-royal-750 border border-amber-400/30 transition-colors cursor-pointer rounded-xl ${
            compact ? 'px-2.5 py-1.5 text-xs min-h-[36px]' : 'px-3.5 py-2 text-xs min-h-[44px]'
          }`}
          title={t('Sakinisha kwenye iPhone / iPad', 'Install on iPhone / iPad')}
        >
          <Smartphone className="w-4 h-4 text-amber-300" />
          <span>{t('Sakinisha iOS', 'Install iOS')}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs">
            <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl border border-slate-200 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Smartphone className="w-5 h-5 text-royal-900" />
                  <h3 className="font-display font-bold text-base text-royal-950">
                    {t('Sakinisha kwenye iPhone / iPad', 'Install on iPhone / iPad')}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="text-slate-400 hover:text-slate-600 cursor-pointer p-1"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-3 text-xs text-slate-600">
                <div className="flex items-start gap-2.5 bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div className="w-6 h-6 rounded-full bg-royal-900 text-amber-400 font-bold flex items-center justify-center shrink-0">
                    1
                  </div>
                  <div>
                    {t('Bonyeza kitufe cha', 'Tap the')} <strong>{t('Shiriki (Share)', 'Share')}</strong> <Share2 className="w-3.5 h-3.5 inline text-royal-900" /> {t('kwenye Safari (chini au juu ya skrini yako).', 'in the Safari toolbar (at the bottom or top of your screen).')}
                  </div>
                </div>

                <div className="flex items-start gap-2.5 bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div className="w-6 h-6 rounded-full bg-royal-900 text-amber-400 font-bold flex items-center justify-center shrink-0">
                    2
                  </div>
                  <div>
                    {t('Shuka chini kisha bonyeza', 'Scroll down and tap')} <strong>{t('Add to Home Screen', 'Add to Home Screen')}</strong>.
                  </div>
                </div>

                <div className="flex items-start gap-2.5 bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div className="w-6 h-6 rounded-full bg-royal-900 text-amber-400 font-bold flex items-center justify-center shrink-0">
                    3
                  </div>
                  <div>
                    {t('Bonyeza', 'Tap')} <strong>{t('Add', 'Add')}</strong> {t('kona ya juu kulia ili kufungua AVALON kama programu kamili.', 'in the top-right corner to launch AVALON with standalone full-screen capabilities.')}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-[44px] rounded-xl bg-royal-900 text-white font-semibold text-xs cursor-pointer"
              >
                {t('Nimeelewa', 'Got It')}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const PWAOfflineBanner: React.FC<{ isOffline: boolean }> = ({ isOffline }) => {
  const { t } = useLanguage();
  if (!isOffline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 lg:bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:max-w-md z-40 bg-amber-500 text-royal-950 font-semibold text-xs px-4 py-3 rounded-2xl shadow-xl flex items-center gap-3 border border-amber-600/30"
    >
      <WifiOff className="w-4 h-4 shrink-0 text-royal-950" />
      <div className="flex-1">
        <span className="font-bold">{t('Hali ya Bila Mtandao (Offline)', 'Offline Mode Active')}</span> — {t('Kumbukumbu ya ndani na foleni ya kusubiri zinafanya kazi. Mabadiliko yatasawazishwa mtandao ukirudi.', 'Local cache & pending queues are active. Financial updates will sync when connection resumes.')}
      </div>
    </div>
  );
};
