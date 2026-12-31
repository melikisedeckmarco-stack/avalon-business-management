import React, { useEffect, useState } from 'react';
import { Calendar, ChevronDown, ChevronUp, Sparkles, X } from 'lucide-react';
import { useLanguage } from '../i18n';
import {
  getActiveTanzaniaHoliday,
  getTanzaniaHolidaySchedule,
} from '../utils/tanzaniaHolidays';

interface SeasonalHolidayBannerProps {
  /** Compact mode for narrower containers like the Wi-Fi captive portal or internal dashboard */
  compact?: boolean;
  /** When true (e.g. inside internal Dashboard), shows a collapsible button to inspect the full auto-schedule */
  showScheduleDrawer?: boolean;
}

export const SeasonalHolidayBanner: React.FC<SeasonalHolidayBannerProps> = ({
  compact = false,
  showScheduleDrawer = false,
}) => {
  const { lang, t } = useLanguage();
  const [now, setNow] = useState<Date>(() => new Date());
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);

  // Check every 60s so banners automatically turn ON and OFF at midnight without manual reload
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const holiday = getActiveTanzaniaHoliday(now);
  const schedule = showScheduleDrawer ? getTanzaniaHolidaySchedule(now) : [];

  const isVisible = Boolean(holiday && dismissedId !== holiday.id);

  if (!isVisible && !showScheduleDrawer) {
    return null;
  }

  const themeClasses = (() => {
    switch (holiday?.theme) {
      case 'GOLD':
        return 'bg-gradient-to-r from-[#071942] via-[#102d6e] to-[#071942] border-amber-400/60 text-white';
      case 'EMERALD':
        return 'bg-gradient-to-r from-emerald-950 via-emerald-900 to-emerald-950 border-emerald-400/50 text-white';
      case 'CRIMSON':
        return 'bg-gradient-to-r from-red-950 via-red-900 to-emerald-950 border-amber-400/55 text-white';
      default:
        return 'bg-gradient-to-r from-[#071942] via-[#0d2a64] to-[#071942] border-blue-400/45 text-white';
    }
  })();

  const categoryLabel = (() => {
    if (!holiday) return '';
    if (holiday.category === 'NATIONAL') return t('Sikukuu ya Taifa', 'National Holiday');
    if (holiday.category === 'CHRISTIAN') return t('Sikukuu ya Kidini', 'Religious Holiday');
    return t('Sikukuu ya Kiislamu', 'Islamic Holiday');
  })();

  return (
    <div className={compact ? 'space-y-2' : 'w-full'}>
      {isVisible && holiday && (
        <div
          role="region"
          aria-label={lang === 'sw' ? holiday.titleSw : holiday.titleEn}
          className={`border-b ${compact ? 'rounded-2xl border shadow-sm' : ''} ${themeClasses}`}
        >
          <div
            className={`${
              compact ? 'px-4 py-3' : 'max-w-6xl mx-auto px-4 sm:px-6 py-3'
            } flex items-start sm:items-center justify-between gap-3`}
          >
            <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
              <div className="w-9 h-9 rounded-xl bg-amber-400 text-[#071942] flex items-center justify-center shrink-0 shadow-xs">
                <Sparkles className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-display font-extrabold text-sm sm:text-base text-amber-300 tracking-tight">
                    {lang === 'sw' ? holiday.titleSw : holiday.titleEn}
                  </span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-white/15 text-blue-100 uppercase tracking-wide">
                    {categoryLabel}
                  </span>
                </div>
                <p className="text-xs text-blue-100/90 mt-0.5 leading-relaxed">
                  {lang === 'sw' ? holiday.messageSw : holiday.messageEn}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {showScheduleDrawer && (
                <button
                  type="button"
                  onClick={() => setScheduleOpen((v) => !v)}
                  className="min-h-[32px] px-2.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Calendar className="w-3.5 h-3.5 text-amber-300" />
                  <span>{t('Ratiba', 'Schedule')}</span>
                  {scheduleOpen ? (
                    <ChevronUp className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => setDismissedId(holiday.id)}
                aria-label={t('Funga bango', 'Dismiss banner')}
                className="p-1.5 rounded-lg text-blue-100/80 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {showScheduleDrawer && !isVisible && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setScheduleOpen((v) => !v)}
            className="min-h-[34px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-royal-950 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Calendar className="w-3.5 h-3.5 text-royal-800" />
            <span>{t('Ratiba ya Mabango ya Sikukuu (Auto)', 'Auto Holiday Banners Schedule')}</span>
            {scheduleOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      )}

      {showScheduleDrawer && scheduleOpen && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <div>
              <h3 className="font-display text-sm font-bold text-royal-950">
                {t(
                  'Mabango ya Sikukuu za Kidini & Kiserikali (Hujiwasha & Hujizima Kiotomatiki)',
                  'Religious & National Holiday Banners (Auto On / Auto Off)'
                )}
              </h3>
              <p className="text-[11px] text-slate-500">
                {t(
                  'Kila bango linajiwasha kwenye tovuti na lango la Wi-Fi siku zake zikifika, na hujifuta lenyewe muda ukipita.',
                  'Each banner automatically turns ON across the public website & Wi-Fi portal during its dates and turns OFF afterward.'
                )}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
            {schedule.map((item) => (
              <div
                key={item.id}
                className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 ${
                  item.isActiveNow
                    ? 'border-emerald-400 bg-emerald-50/70'
                    : 'border-slate-200 bg-slate-50/60'
                }`}
              >
                <div className="min-w-0">
                  <div className="font-semibold text-royal-950 truncate">
                    {lang === 'sw' ? item.nameSw : item.nameEn}
                  </div>
                  <div className="font-mono text-[10px] text-slate-500 mt-0.5">
                    {item.windowLabel} ·{' '}
                    {item.category === 'NATIONAL'
                      ? t('Serikali', 'National')
                      : item.category === 'CHRISTIAN'
                      ? t('Kikristo', 'Christian')
                      : t('Kiislamu', 'Islamic')}
                  </div>
                </div>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded shrink-0 ${
                    item.isActiveNow
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {item.isActiveNow ? t('IMEWAKA', 'ACTIVE') : t('INASUBIRI', 'AUTO')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
