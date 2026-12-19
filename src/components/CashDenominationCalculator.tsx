import React, { useMemo, useState } from 'react';
import { Calculator, RotateCcw } from 'lucide-react';
import { useLanguage } from '../i18n';
import { formatTzs } from '../utils/formatters';

const TZS_DENOMINATIONS: Array<{ value: number; label: string; kind: 'Note' | 'Coin' }> = [
  { value: 10_000, label: 'TZS 10,000', kind: 'Note' },
  { value: 5_000, label: 'TZS 5,000', kind: 'Note' },
  { value: 2_000, label: 'TZS 2,000', kind: 'Note' },
  { value: 1_000, label: 'TZS 1,000', kind: 'Note' },
  { value: 500, label: 'TZS 500', kind: 'Note' },
  { value: 200, label: 'TZS 200', kind: 'Coin' },
  { value: 100, label: 'TZS 100', kind: 'Coin' },
  { value: 50, label: 'TZS 50', kind: 'Coin' },
];

interface CashDenominationCalculatorProps {
  onApplyTotal: (totalTzs: number, breakdownSummary: string) => void;
  expectedCashTzs?: number;
  compact?: boolean;
}

export const CashDenominationCalculator: React.FC<CashDenominationCalculatorProps> = ({
  onApplyTotal,
  expectedCashTzs,
  compact = false,
}) => {
  const { t } = useLanguage();
  const [counts, setCounts] = useState<Record<number, string>>({});

  const totalCounted = useMemo(() => {
    return TZS_DENOMINATIONS.reduce((sum, d) => {
      const qty = Math.max(0, Math.floor(Number(counts[d.value] || 0) || 0));
      return sum + d.value * qty;
    }, 0);
  }, [counts]);

  const breakdownSummary = useMemo(() => {
    const parts: string[] = [];
    for (const d of TZS_DENOMINATIONS) {
      const qty = Math.max(0, Math.floor(Number(counts[d.value] || 0) || 0));
      if (qty > 0) {
        parts.push(`${d.value.toLocaleString()}x${qty}`);
      }
    }
    return parts.join(', ');
  }, [counts]);

  const variance =
    typeof expectedCashTzs === 'number' ? totalCounted - expectedCashTzs : null;

  const handleReset = () => {
    setCounts({});
  };

  return (
    <div className="rounded-xl border border-blue-200 bg-slate-50/90 p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-royal-950">
          <Calculator className="w-4 h-4 text-royal-800" />
          <span>{t('Kikokotoo cha Noti & Sarafu (TZS)', 'Cash Denomination Counter (TZS)')}</span>
        </div>
        <button
          type="button"
          onClick={handleReset}
          className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-600 inline-flex items-center gap-1 cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" />
          <span>{t('Futa', 'Clear')}</span>
        </button>
      </div>

      <div className={`grid gap-2 ${compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'}`}>
        {TZS_DENOMINATIONS.map((d) => {
          const qty = Math.max(0, Math.floor(Number(counts[d.value] || 0) || 0));
          const sub = qty * d.value;
          return (
            <div
              key={d.value}
              className="rounded-lg border border-slate-200 bg-white p-2 space-y-1 text-xs"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-royal-950">{d.label}</span>
                <span className="text-[10px] text-slate-400">
                  {d.kind === 'Note' ? t('Noti', 'Note') : t('Sarafu', 'Coin')}
                </span>
              </div>
              <input
                type="number"
                min={0}
                step={1}
                placeholder="0"
                value={counts[d.value] ?? ''}
                onChange={(e) =>
                  setCounts((prev) => ({ ...prev, [d.value]: e.target.value }))
                }
                aria-label={t(`Idadi ya ${d.label}`, `Count of ${d.label}`)}
                className="w-full h-8 px-2 rounded-md border border-slate-300 font-mono text-xs font-bold text-center focus:outline-hidden focus:ring-1 focus:ring-royal-900"
              />
              <div className="text-[10px] font-mono text-slate-500 text-right tabular-nums">
                = {formatTzs(sub, true)}
              </div>
            </div>
          );
        })}
      </div>

      <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs space-y-0.5">
          <div>
            <span className="text-slate-600">{t('Jumla ya Fedha Taslimu: ', 'Total Cash Counted: ')}</span>
            <strong className="font-mono text-sm text-royal-950 tabular-nums">
              {formatTzs(totalCounted)}
            </strong>
          </div>
          {variance !== null && (
            <div
              className={`text-[11px] font-mono font-bold ${
                variance === 0
                  ? 'text-emerald-700'
                  : variance < 0
                  ? 'text-red-700'
                  : 'text-amber-800'
              }`}
            >
              {variance === 0
                ? t('Sawa na salio la mfumo (TZS 0)', 'Matches system balance (TZS 0)')
                : variance < 0
                ? `${t('Upungufu', 'Shortage')}: ${formatTzs(variance)}`
                : `${t('Ziada', 'Excess')}: +${formatTzs(variance)}`}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => onApplyTotal(totalCounted, breakdownSummary)}
          className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-bold cursor-pointer"
        >
          {t('Tumia Jumla Hii', 'Apply Total')} ({formatTzs(totalCounted, true)})
        </button>
      </div>
    </div>
  );
};
