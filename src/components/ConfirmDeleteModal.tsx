import React from 'react';
import { AlertTriangle, Loader2, Trash2, X } from 'lucide-react';
import { useLanguage } from '../i18n.tsx';

interface ConfirmDeleteModalProps {
  isOpen: boolean;
  title?: string;
  itemLabel: string;
  warningText?: string;
  confirmLabel?: string;
  isDeleting?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ConfirmDeleteModal: React.FC<ConfirmDeleteModalProps> = ({
  isOpen,
  title,
  itemLabel,
  warningText,
  confirmLabel,
  isDeleting = false,
  onCancel,
  onConfirm,
}) => {
  const { t } = useLanguage();

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[120] bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-delete-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isDeleting) onCancel();
      }}
    >
      <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
        <div className="bg-red-50 border-b border-red-100 px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-red-600 text-white flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </span>
            <h2
              id="confirm-delete-title"
              className="font-display font-bold text-base text-red-950 truncate"
            >
              {title || t('Thibitisha Kufuta', 'Confirm Deletion')}
            </h2>
          </div>
          <button
            type="button"
            disabled={isDeleting}
            onClick={onCancel}
            aria-label={t('Funga', 'Close')}
            className="w-8 h-8 rounded-lg hover:bg-red-100 text-red-800 flex items-center justify-center cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-sm">
          <p className="text-slate-700 leading-relaxed">
            {t('Una uhakika unataka kufuta kabisa:', 'Are you sure you want to permanently delete:')}{' '}
            <strong className="text-royal-950 break-words">{itemLabel}</strong>?
          </p>
          <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 leading-relaxed">
            {warningText ||
              t(
                'Kitendo hiki ni cha Owner pekee na kitarekodiwa kwenye kumbukumbu ya ukaguzi (Audit Log).',
                'This action is restricted to the Owner and will be recorded in the Audit Log.'
              )}
          </p>
        </div>

        <div className="px-5 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={isDeleting}
            onClick={onCancel}
            className="min-h-[40px] px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            {t('Ghairi', 'Cancel')}
          </button>
          <button
            type="button"
            disabled={isDeleting}
            onClick={onConfirm}
            className="min-h-[40px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {isDeleting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" />
            )}
            <span>{confirmLabel || t('Futa Kabisa', 'Delete Permanently')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
