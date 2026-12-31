import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { TransactionType } from './types.ts';

export type AppLang = 'sw' | 'en';

const LANG_STORAGE_KEY = 'avalon.ui.lang.v1';

interface LanguageContextValue {
  lang: AppLang;
  setLang: (lang: AppLang) => void;
  toggleLang: () => void;
  t: (sw: string, en: string) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'sw',
  setLang: () => {},
  toggleLang: () => {},
  t: (sw) => sw,
});

function readStoredLang(): AppLang {
  if (typeof window === 'undefined') return 'sw';
  try {
    const raw = window.localStorage.getItem(LANG_STORAGE_KEY);
    return raw === 'en' ? 'en' : 'sw';
  } catch {
    return 'sw';
  }
}

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [lang, setLangState] = useState<AppLang>(readStoredLang);

  const setLang = useCallback((next: AppLang) => {
    setLangState(next);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(LANG_STORAGE_KEY, next);
      } catch {
        // Ignore storage restrictions
      }
      document.documentElement.lang = next === 'sw' ? 'sw' : 'en';
    }
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang === 'sw' ? 'sw' : 'en';
    }
  }, [lang]);

  const toggleLang = useCallback(() => {
    setLang(lang === 'sw' ? 'en' : 'sw');
  }, [lang, setLang]);

  const t = useCallback(
    (sw: string, en: string) => (lang === 'sw' ? sw : en),
    [lang]
  );

  return (
    <LanguageContext.Provider value={{ lang, setLang, toggleLang, t }}>
      {children}
    </LanguageContext.Provider>
  );
};

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}

export function getTxTypeLabel(type: TransactionType, lang: AppLang): string {
  if (lang === 'en') {
    switch (type) {
      case 'CASH_IN':
        return 'Cash In (Deposit)';
      case 'CASH_OUT':
        return 'Cash Out (Withdraw)';
      case 'LIPA_CASHOUT':
        return 'Lipa Namba Cash-Out';
      case 'MONEY_TRANSFER':
        return 'Customer Transfer';
      case 'BANK_DEPOSIT':
        return 'Bank Deposit';
      case 'BANK_WITHDRAWAL':
        return 'Bank Withdrawal';
      case 'FLOAT_TRANSFER':
        return 'Provider / Bank Transfer';
      case 'REVERSAL':
        return 'Reversal Entry';
    }
  }
  switch (type) {
    case 'CASH_IN':
      return 'Weka Pesa (Cash In)';
    case 'CASH_OUT':
      return 'Toa Pesa (Cash Out)';
    case 'LIPA_CASHOUT':
      return 'Toa Kwa Lipa Namba';
    case 'MONEY_TRANSFER':
      return 'Tuma Pesa (Transfer)';
    case 'BANK_DEPOSIT':
      return 'Weka Benki (Deposit)';
    case 'BANK_WITHDRAWAL':
      return 'Toa Benki (Withdraw)';
    case 'FLOAT_TRANSFER':
      return 'Hamisha Float / Benki';
    case 'REVERSAL':
      return 'Rejesha Muamala (Reversal)';
  }
}

export const LanguageToggle: React.FC<{
  variant?: 'light' | 'dark';
  compact?: boolean;
}> = ({ variant = 'light', compact = false }) => {
  const { lang, setLang } = useLanguage();
  const isDark = variant === 'dark';

  return (
    <div
      role="group"
      aria-label="Language Switcher"
      className={`inline-flex items-center rounded-lg border p-0.5 text-[11px] font-bold shrink-0 ${
        isDark
          ? 'border-white/20 bg-white/10 text-white'
          : 'border-slate-200 bg-slate-100 text-slate-700'
      }`}
    >
      <button
        type="button"
        onClick={() => setLang('sw')}
        className={`px-2 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
          lang === 'sw'
            ? isDark
              ? 'bg-amber-400 text-royal-950'
              : 'bg-royal-900 text-white'
            : isDark
            ? 'text-blue-100 hover:bg-white/10'
            : 'text-slate-600 hover:bg-white'
        }`}
      >
        {compact ? 'SW' : 'Kiswahili'}
      </button>
      <button
        type="button"
        onClick={() => setLang('en')}
        className={`px-2 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
          lang === 'en'
            ? isDark
              ? 'bg-amber-400 text-royal-950'
              : 'bg-royal-900 text-white'
            : isDark
            ? 'text-blue-100 hover:bg-white/10'
            : 'text-slate-600 hover:bg-white'
        }`}
      >
        {compact ? 'EN' : 'English'}
      </button>
    </div>
  );
};
