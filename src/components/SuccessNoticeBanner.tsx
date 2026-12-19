import React from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { useLanguage } from '../i18n.tsx';

interface SuccessNoticeBannerProps {
  title?: string;
  subtitle?: string;
  message: string;
  onDismiss?: () => void;
  rightAction?: React.ReactNode;
  children?: React.ReactNode;
}

export const SuccessNoticeBanner: React.FC<SuccessNoticeBannerProps> = ({
  title,
  subtitle,
  message,
  onDismiss,
  rightAction,
  children,
}) => {
  const { t } = useLanguage();
  const displayTitle = title ?? t('IMEFANIKIWA', 'SUCCESSFUL');
  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-2xl border-2 border-emerald-400 bg-gradient-to-br from-emerald-50 via-white to-emerald-50/90 p-4 sm:p-5 shadow-md space-y-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 sm:gap-4 min-w-0">
          <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm">
            <CheckCircle2 className="w-7 h-7 sm:w-8 sm:h-8" />
          </div>
          <div className="min-w-0">
            <div className="font-display text-2xl sm:text-3xl font-extrabold tracking-wide uppercase text-emerald-700 leading-none">
              {displayTitle}
            </div>
            {subtitle && (
              <div className="mt-1 text-xs sm:text-sm font-bold text-emerald-950">
                {subtitle}
              </div>
            )}
            <p className="mt-1 text-xs sm:text-sm font-medium text-emerald-900 break-words">
              {message}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {rightAction}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label={t('Funga taarifa ya mafanikio', 'Dismiss success notice')}
              className="p-2 rounded-xl text-emerald-700 hover:bg-emerald-100 cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {children}
    </div>
  );
};
