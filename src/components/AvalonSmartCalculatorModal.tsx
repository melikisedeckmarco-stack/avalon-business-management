import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Calculator,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Delete,
  History,
  Minus,
  Package,
  Plus,
  RotateCcw,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { useLanguage } from '../i18n';
import type { Product } from '../businessTypes';
import type { ProviderId, TransactionType } from '../types';
import {
  ALL_PROVIDER_IDS,
  formatTzs,
  PROVIDER_NAMES,
  TRANSACTION_TYPE_LABELS,
} from '../utils/formatters';
import {
  calculateEquipmentQuote,
  calculateMiamalaBreakdown,
  evaluateCalcExpression,
  formatCalcNumber,
  suggestChangeDenominations,
  TZS_DENOMINATIONS_LIST,
  type CalcEquipmentLine,
} from '../utils/smartCalcEngine';

export type SmartCalcTab = 'STANDARD' | 'ITEMS' | 'MIAMALA' | 'DENOM';

export interface SmartCalcApplyContext {
  label?: string;
  feeTzs?: number;
  netCashTzs?: number;
  grossAmountTzs?: number;
}

export interface AvalonSmartCalculatorModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: SmartCalcTab;
  initialAmount?: number;
  initialTxType?: TransactionType;
  initialProvider?: ProviderId;
  products?: Product[];
  expectedCashTzs?: number;
  applyButtonLabel?: string;
  onApplyAmount?: (amountTzs: number, context?: SmartCalcApplyContext) => void;
}

interface CalcTapeEntry {
  id: string;
  expr: string;
  result: number;
  label: string;
  at: string;
}

const STORAGE_KEY = 'avalon_smart_calc_state_v1';

const DEFAULT_EQUIP_LINES: CalcEquipmentLine[] = [
  { id: 'eq-1', name: 'Kifaa / Bidhaa 1', qty: 1, unitPriceTzs: 0, costPriceTzs: 0 },
];

export const AvalonSmartCalculatorModal: React.FC<AvalonSmartCalculatorModalProps> = ({
  isOpen,
  onClose,
  initialTab = 'STANDARD',
  initialAmount,
  initialTxType = 'CASH_OUT',
  initialProvider = 'M_PESA',
  products = [],
  expectedCashTzs,
  applyButtonLabel,
  onApplyAmount,
}) => {
  const { t } = useLanguage();

  const [activeTab, setActiveTab] = useState<SmartCalcTab>(initialTab);
  const [expr, setExpr] = useState<string>('');
  const [ans, setAns] = useState<number>(0);
  const [memory, setMemory] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [tape, setTape] = useState<CalcTapeEntry[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as { tape?: CalcTapeEntry[] };
      return Array.isArray(parsed?.tape) ? parsed.tape.slice(0, 60) : [];
    } catch {
      return [];
    }
  });

  // Tab 2: Equipment & Item Quote Builder + Margin/VAT checker
  const [equipLines, setEquipLines] = useState<CalcEquipmentLine[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { equipLines?: CalcEquipmentLine[] };
        if (Array.isArray(parsed?.equipLines) && parsed.equipLines.length > 0) {
          return parsed.equipLines;
        }
      }
    } catch {
      // Ignore storage error
    }
    return DEFAULT_EQUIP_LINES;
  });
  const [catalogSearch, setCatalogSearch] = useState('');
  const [discountMode, setDiscountMode] = useState<'PERCENT' | 'FIXED'>('PERCENT');
  const [discountValue, setDiscountValue] = useState<string>('0');
  const [vatMode, setVatMode] = useState<'NONE' | 'EXCLUSIVE' | 'INCLUSIVE'>('NONE');
  const [vatRatePct, setVatRatePct] = useState<string>('18');

  // Sub-panel inside Items: Quick Single Unit Profit & Target Selling Price
  const [unitCostInput, setUnitCostInput] = useState<string>('');
  const [unitSellInput, setUnitSellInput] = useState<string>('');
  const [targetMarginInput, setTargetMarginInput] = useState<string>('25');

  // Tab 3: Miamala (Agency Fees, Gross<->Net, Change & Split)
  const [txCalcMode, setTxCalcMode] = useState<'GROSS_TO_NET' | 'NET_TO_GROSS'>('GROSS_TO_NET');
  const [calcTxType, setCalcTxType] = useState<TransactionType>(initialTxType);
  const [calcProvider, setCalcProvider] = useState<ProviderId>(initialProvider);
  const [txAmountInput, setTxAmountInput] = useState<string>('50000');
  const [feeMode, setFeeMode] = useState<'AUTO' | 'PERCENT' | 'FIXED'>('AUTO');
  const [customFeeInput, setCustomFeeInput] = useState<string>('5');

  // Sub-tool inside Miamala: Split & Customer Change Helper
  const [billDueInput, setBillDueInput] = useState<string>('22422');
  const [cashTenderedInput, setCashTenderedInput] = useState<string>('30000');
  const [mobileBankInput, setMobileBankInput] = useState<string>('0');

  // Tab 4: Cash Denominations
  const [denomCounts, setDenomCounts] = useState<Record<number, string>>({});

  // Sync initial contextual values when opening
  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
    setCalcTxType(initialTxType);
    setCalcProvider(initialProvider);
    if (typeof initialAmount === 'number' && Number.isFinite(initialAmount) && initialAmount > 0) {
      const str = String(Math.round(initialAmount));
      setExpr(str);
      setTxAmountInput(str);
      setBillDueInput(str);
      setAns(Math.round(initialAmount));
    }
    setErrorMsg(null);
  }, [isOpen, initialTab, initialAmount, initialTxType, initialProvider]);

  // Persist tape, memory, and item rows locally
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          tape: tape.slice(0, 60),
          equipLines,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [tape, equipLines]);

  const liveEval = useMemo(() => evaluateCalcExpression(expr, ans), [expr, ans]);

  const copyFeedback = (key: string, text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text);
    }
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1500);
  };

  const pushTape = useCallback((entryExpr: string, result: number, label = 'Hesabu') => {
    const cleanTime = new Date().toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    setTape((prev) => [
      {
        id: `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        expr: entryExpr,
        result,
        label,
        at: cleanTime,
      },
      ...prev.slice(0, 59),
    ]);
  }, []);

  const handleEvaluate = useCallback(() => {
    if (!expr.trim()) return;
    const res = evaluateCalcExpression(expr, ans);
    if (!res.ok) {
      setErrorMsg(res.error);
      return;
    }
    setErrorMsg(null);
    pushTape(expr, res.value, t('Hesabu', 'Calc'));
    setAns(res.value);
    setExpr(String(res.value));
  }, [expr, ans, pushTape, t]);

  const handleAppendToken = useCallback((token: string) => {
    setErrorMsg(null);
    setExpr((prev) => {
      if (token === 'Ans') {
        return prev ? `${prev}Ans` : 'Ans';
      }
      return `${prev}${token}`;
    });
  }, []);

  const handleBackspace = useCallback(() => {
    setErrorMsg(null);
    setExpr((prev) => {
      if (prev.endsWith('Ans')) return prev.slice(0, -3);
      if (prev.endsWith('sqrt(')) return prev.slice(0, -5);
      return prev.slice(0, -1);
    });
  }, []);

  const handleClear = useCallback(() => {
    setErrorMsg(null);
    setExpr('');
  }, []);

  const handleToggleSign = useCallback(() => {
    setErrorMsg(null);
    if (!expr.trim()) {
      setExpr('-');
      return;
    }
    const evaluated = evaluateCalcExpression(expr, ans);
    if (evaluated.ok && evaluated.value !== 0) {
      setExpr(String(-evaluated.value));
      return;
    }
    setExpr((prev) => (prev.startsWith('-') ? prev.slice(1) : `-${prev}`));
  }, [expr, ans]);

  // Keyboard bindings on Standard mode (when not typing inside another text/number input)
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (activeTab !== 'STANDARD') return;
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) {
        if (e.key === 'Enter') {
          e.preventDefault();
          handleEvaluate();
        }
        return;
      }
      if (/^[0-9.()%+\-*/^]$/.test(e.key)) {
        e.preventDefault();
        handleAppendToken(e.key);
      } else if (e.key === 'Enter' || e.key === '=') {
        e.preventDefault();
        handleEvaluate();
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Delete') {
        e.preventDefault();
        handleClear();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isOpen,
    activeTab,
    onClose,
    handleEvaluate,
    handleAppendToken,
    handleBackspace,
    handleClear,
  ]);

  // Equipment & Item quote math
  const equipSummary = useMemo(
    () =>
      calculateEquipmentQuote({
        lines: equipLines,
        discountMode,
        discountValue: Number(discountValue) || 0,
        vatMode,
        vatRatePct: Number(vatRatePct) || 18,
      }),
    [equipLines, discountMode, discountValue, vatMode, vatRatePct]
  );

  const filteredCatalogProducts = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return products.slice(0, 8);
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.sku && p.sku.toLowerCase().includes(q)) ||
          (p.barcode && p.barcode.toLowerCase().includes(q))
      )
      .slice(0, 10);
  }, [products, catalogSearch]);

  const unitProfitStats = useMemo(() => {
    const cost = Math.max(0, Number(unitCostInput) || 0);
    const sell = Math.max(0, Number(unitSellInput) || 0);
    const targetM = Math.max(0, Math.min(99, Number(targetMarginInput) || 0));
    const profit = sell - cost;
    const marginPct = sell > 0 ? (profit / sell) * 100 : 0;
    const markupPct = cost > 0 ? (profit / cost) * 100 : 0;
    const suggestedSell =
      cost > 0 && targetM < 99 ? Math.round(cost / (1 - targetM / 100)) : 0;
    const sellPlusVat = Math.round(sell * 1.18);
    return { cost, sell, profit, marginPct, markupPct, suggestedSell, sellPlusVat };
  }, [unitCostInput, unitSellInput, targetMarginInput]);

  // Miamala math
  const miamalaSummary = useMemo(
    () =>
      calculateMiamalaBreakdown({
        mode: txCalcMode,
        txType: calcTxType,
        provider: calcProvider,
        inputAmountTzs: Number(txAmountInput) || 0,
        feeMode,
        customFeeValue: Number(customFeeInput) || 0,
      }),
    [txCalcMode, calcTxType, calcProvider, txAmountInput, feeMode, customFeeInput]
  );

  // Split & Change math
  const changeStats = useMemo(() => {
    const due = Math.max(0, Math.round(Number(billDueInput) || 0));
    const cash = Math.max(0, Math.round(Number(cashTenderedInput) || 0));
    const digital = Math.max(0, Math.round(Number(mobileBankInput) || 0));
    const totalPaid = cash + digital;
    const diff = totalPaid - due;
    const changeDue = diff > 0 ? diff : 0;
    const balanceShort = diff < 0 ? Math.abs(diff) : 0;
    const changeNotes = suggestChangeDenominations(changeDue);
    return { due, cash, digital, totalPaid, changeDue, balanceShort, changeNotes };
  }, [billDueInput, cashTenderedInput, mobileBankInput]);

  // Denomination counter math
  const denomTotals = useMemo(() => {
    let total = 0;
    const parts: string[] = [];
    for (const d of TZS_DENOMINATIONS_LIST) {
      const q = Math.max(0, Math.floor(Number(denomCounts[d] || 0) || 0));
      total += d * q;
      if (q > 0) parts.push(`${d.toLocaleString('en-US')}x${q}`);
    }
    return {
      total,
      summary: parts.join(', '),
      variance:
        typeof expectedCashTzs === 'number' ? total - expectedCashTzs : null,
    };
  }, [denomCounts, expectedCashTzs]);

  const sendAmountToKeypad = (amount: number, label: string) => {
    const rounded = Math.round(amount);
    setExpr(String(rounded));
    setAns(rounded);
    pushTape(`${label}`, rounded, label);
    setActiveTab('STANDARD');
  };

  // Determine active transferable value for contextual "Tumia Kiasi Hiki" callback
  const activeContextualResult = useMemo((): {
    amount: number;
    context: SmartCalcApplyContext;
  } | null => {
    if (activeTab === 'STANDARD') {
      if (!liveEval.ok || liveEval.value <= 0) return null;
      return {
        amount: Math.round(liveEval.value),
        context: { label: expr || 'Hesabu' },
      };
    }
    if (activeTab === 'ITEMS') {
      if (equipSummary.grandTotalTzs <= 0) return null;
      return {
        amount: equipSummary.grandTotalTzs,
        context: { label: `Vifaa (${equipLines.length})` },
      };
    }
    if (activeTab === 'MIAMALA') {
      if (miamalaSummary.grossAmountTzs <= 0) return null;
      return {
        amount: miamalaSummary.grossAmountTzs,
        context: {
          label: TRANSACTION_TYPE_LABELS[calcTxType],
          feeTzs: miamalaSummary.feeTzs,
          netCashTzs: miamalaSummary.netCashTzs,
          grossAmountTzs: miamalaSummary.grossAmountTzs,
        },
      };
    }
    if (denomTotals.total <= 0) return null;
    return {
      amount: denomTotals.total,
      context: { label: denomTotals.summary || 'Noti & Sarafu' },
    };
  }, [
    activeTab,
    liveEval,
    expr,
    equipSummary.grandTotalTzs,
    equipLines.length,
    miamalaSummary,
    calcTxType,
    denomTotals,
  ]);

  if (!isOpen) return null;

  const memoryAction = (op: 'MC' | 'MR' | 'M+' | 'M-') => {
    if (op === 'MC') {
      setMemory(0);
      return;
    }
    if (op === 'MR') {
      handleAppendToken(String(memory));
      return;
    }
    const val = liveEval.ok ? liveEval.value : ans;
    if (op === 'M+') setMemory((m) => Number((m + val).toPrecision(12)));
    if (op === 'M-') setMemory((m) => Number((m - val).toPrecision(12)));
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-label={t('AVALON Pro Calculator', 'AVALON Pro Calculator')}
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl max-h-[94dvh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Hardware Header + Mode Switcher */}
        <div className="bg-gradient-to-r from-[#051330] via-[#071942] to-[#0d2b6b] text-white px-4 py-3 sm:px-5 sm:py-3.5 border-b border-amber-400/25 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-400 text-[#071942] flex items-center justify-center shrink-0">
              <Calculator className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display font-bold text-sm sm:text-base text-white truncate">
                {t('AVALON Pro Calculator', 'AVALON Pro Calculator')}
              </h2>
              <p className="text-[11px] text-blue-200/85 truncate">
                {t(
                  'Hesabu za Miamala · Vifaa & Faida · Chenji · Noti & Sarafu',
                  'Transactions · Equipment & Margins · Change · TZS Cash Counter'
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden sm:inline font-mono text-[11px] text-amber-300/85">
              Alt + C
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('Funga Kikokotoo', 'Close Calculator')}
              className="min-h-[38px] min-w-[38px] rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Interactive Mode Tabs (Segmented Control) */}
        <div className="px-4 py-2.5 bg-slate-100 border-b border-slate-200 flex items-center gap-1.5 overflow-x-auto ribbon-scrollbar shrink-0">
          {(
            [
              {
                id: 'STANDARD',
                label: t('Hesabu & Mkanda', 'Keypad & Tape'),
                icon: Calculator,
              },
              {
                id: 'ITEMS',
                label: t('Vifaa, VAT & Faida', 'Equipment, VAT & Margin'),
                icon: Package,
              },
              {
                id: 'MIAMALA',
                label: t('Miamala & Chenji', 'Transactions & Change'),
                icon: ArrowLeftRight,
              },
              {
                id: 'DENOM',
                label: t('Noti & Sarafu (TZS)', 'Cash Notes Counter'),
                icon: Wallet,
              },
            ] as Array<{
              id: SmartCalcTab;
              label: string;
              icon: React.ComponentType<{ className?: string }>;
            }>
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-white text-royal-950 shadow-xs border border-slate-200'
                    : 'text-slate-600 hover:text-royal-950 hover:bg-white/60'
                }`}
              >
                <Icon className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Main Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 bg-slate-50">
          {/* TAB 1: STANDARD + SCIENTIFIC BUSINESS KEYPAD & RUNNING TAPE */}
          {activeTab === 'STANDARD' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Left: Dark Hardware Display & Keypad */}
              <div className="lg:col-span-7 space-y-3">
                {/* Dark Metallic Hardware Screen */}
                <div className="rounded-2xl bg-[#0F172A] border border-slate-800 p-4 text-right space-y-2 shadow-inner">
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                    <div className="flex items-center gap-3 tabular-nums">
                      <span>M: {formatCalcNumber(memory)}</span>
                      <span aria-hidden="true">·</span>
                      <span>Ans: {formatCalcNumber(ans)}</span>
                    </div>
                    {liveEval.ok && expr.trim() !== '' && (
                      <button
                        type="button"
                        onClick={() =>
                          copyFeedback('main', String(Math.round(liveEval.value)))
                        }
                        className="text-amber-300 hover:text-amber-200 inline-flex items-center gap-1 cursor-pointer font-sans font-semibold"
                      >
                        {copiedKey === 'main' ? (
                          <>
                            <Check className="w-3 h-3" />
                            <span>{t('Imenakiliwa', 'Copied')}</span>
                          </>
                        ) : (
                          <>
                            <ClipboardCopy className="w-3 h-3" />
                            <span>{t('Nakili', 'Copy')}</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  <input
                    type="text"
                    value={expr}
                    onChange={(e) => {
                      setErrorMsg(null);
                      setExpr(e.target.value);
                    }}
                    placeholder="0"
                    aria-label={t('Andika hesabu', 'Calculation expression')}
                    className="w-full bg-transparent text-right font-mono text-base sm:text-lg text-slate-300 focus:outline-none tabular-nums"
                  />

                  <div className="pt-1 border-t border-slate-800/90 flex items-baseline justify-between gap-2">
                    <span className="text-[11px] font-mono text-slate-500">
                      {errorMsg ? 'ERR' : '='}
                    </span>
                    <div
                      className={`font-mono text-2xl sm:text-3xl font-extrabold tabular-nums truncate ${
                        errorMsg
                          ? 'text-rose-400 text-sm sm:text-base font-semibold'
                          : 'text-amber-300'
                      }`}
                    >
                      {errorMsg
                        ? errorMsg
                        : expr.trim() === ''
                        ? formatCalcNumber(ans)
                        : liveEval.ok
                        ? liveEval.formatted
                        : '...'}
                    </div>
                  </div>
                </div>

                {/* Memory & Fast Financial Function Row */}
                <div className="grid grid-cols-6 gap-1.5 text-xs font-mono font-bold">
                  {(
                    [
                      { label: 'MC', fn: () => memoryAction('MC') },
                      { label: 'MR', fn: () => memoryAction('MR') },
                      { label: 'M+', fn: () => memoryAction('M+') },
                      { label: 'M-', fn: () => memoryAction('M-') },
                      { label: '+18%', fn: () => handleAppendToken('+18%') },
                      { label: '-5%', fn: () => handleAppendToken('-5%') },
                    ] as Array<{ label: string; fn: () => void }>
                  ).map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={item.fn}
                      className="min-h-[38px] rounded-lg border border-slate-200 bg-white hover:bg-amber-50 hover:border-amber-300 text-royal-950 transition-colors cursor-pointer"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {/* Scientific / Bracket Row */}
                <div className="grid grid-cols-5 gap-1.5 text-xs font-mono font-bold">
                  <button
                    type="button"
                    onClick={() => handleAppendToken('(')}
                    className="min-h-[40px] rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-800 cursor-pointer"
                  >
                    (
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAppendToken(')')}
                    className="min-h-[40px] rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-800 cursor-pointer"
                  >
                    )
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAppendToken('sqrt(')}
                    className="min-h-[40px] rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-800 cursor-pointer"
                  >
                    √(
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAppendToken('^')}
                    className="min-h-[40px] rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-800 cursor-pointer"
                  >
                    xʸ
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAppendToken('Ans')}
                    className="min-h-[40px] rounded-lg border border-slate-200 bg-blue-50 hover:bg-blue-100 text-royal-900 cursor-pointer"
                  >
                    Ans
                  </button>
                </div>

                {/* Main Business Numeric & Operator Keypad */}
                <div className="grid grid-cols-4 gap-2 font-mono font-bold text-base">
                  <button
                    type="button"
                    onClick={handleClear}
                    className="min-h-[48px] rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-sm cursor-pointer"
                  >
                    AC
                  </button>
                  <button
                    type="button"
                    onClick={handleBackspace}
                    aria-label={t('Futa tarakimu', 'Backspace')}
                    className="min-h-[48px] rounded-xl bg-slate-200/80 hover:bg-slate-300/80 text-slate-800 flex items-center justify-center cursor-pointer"
                  >
                    <Delete className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAppendToken('%')}
                    className="min-h-[48px] rounded-xl bg-slate-200/80 hover:bg-slate-300/80 text-royal-950 cursor-pointer"
                  >
                    %
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAppendToken('/')}
                    className="min-h-[48px] rounded-xl bg-royal-900 hover:bg-royal-800 text-amber-300 cursor-pointer"
                  >
                    ÷
                  </button>

                  {['7', '8', '9'].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => handleAppendToken(d)}
                      className="min-h-[48px] rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-royal-950 cursor-pointer"
                    >
                      {d}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => handleAppendToken('*')}
                    className="min-h-[48px] rounded-xl bg-royal-900 hover:bg-royal-800 text-amber-300 cursor-pointer"
                  >
                    ×
                  </button>

                  {['4', '5', '6'].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => handleAppendToken(d)}
                      className="min-h-[48px] rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-royal-950 cursor-pointer"
                    >
                      {d}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => handleAppendToken('-')}
                    className="min-h-[48px] rounded-xl bg-royal-900 hover:bg-royal-800 text-amber-300 cursor-pointer"
                  >
                    −
                  </button>

                  {['1', '2', '3'].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => handleAppendToken(d)}
                      className="min-h-[48px] rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-royal-950 cursor-pointer"
                    >
                      {d}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => handleAppendToken('+')}
                    className="min-h-[48px] rounded-xl bg-royal-900 hover:bg-royal-800 text-amber-300 cursor-pointer"
                  >
                    +
                  </button>

                  <button
                    type="button"
                    onClick={() => handleAppendToken('0')}
                    className="min-h-[48px] rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-royal-950 cursor-pointer"
                  >
                    0
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAppendToken('000')}
                    className="min-h-[48px] rounded-xl bg-white hover:bg-amber-50 border border-slate-200 text-royal-950 text-sm cursor-pointer"
                  >
                    000
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAppendToken('.')}
                    className="min-h-[48px] rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-royal-950 cursor-pointer"
                  >
                    .
                  </button>
                  <button
                    type="button"
                    onClick={handleEvaluate}
                    className="min-h-[48px] rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 font-extrabold cursor-pointer shadow-xs"
                  >
                    =
                  </button>
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-500 pt-0.5">
                  <button
                    type="button"
                    onClick={handleToggleSign}
                    className="hover:text-royal-900 font-semibold cursor-pointer"
                  >
                    ± {t('Badili Alama (+/-)', 'Toggle Sign')}
                  </button>
                  <span>
                    {t('Mfano: (12*4500)+18% au 50000-5%', 'Tip: (12*4500)+18% or 50000-5%')}
                  </span>
                </div>
              </div>

              {/* Right: Running History Tape (Mkanda wa Hesabu) */}
              <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-4 flex flex-col h-full min-h-[340px] max-h-[470px]">
                <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 shrink-0">
                  <div className="flex items-center gap-2">
                    <History className="w-4 h-4 text-royal-800" />
                    <h3 className="font-display font-bold text-sm text-royal-950">
                      {t('Mkanda wa Hesabu (Tape)', 'Calculation Tape')}
                    </h3>
                  </div>
                  {tape.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setTape([])}
                      className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                    >
                      {t('Futa Mkanda', 'Clear Tape')}
                    </button>
                  )}
                </div>

                {tape.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center p-6 text-xs text-slate-500 space-y-2">
                    <History className="w-7 h-7 text-slate-300" />
                    <p>
                      {t(
                        'Kila ukibonyeza "=", hesabu zako zote zinahifadhiwa hapa ili usisahau.',
                        'Every time you press "=", calculations are saved on this receipt tape.'
                      )}
                    </p>
                  </div>
                ) : (
                  <div className="flex-1 overflow-y-auto divide-y divide-slate-100 mt-2 pr-1">
                    {tape.map((entry) => (
                      <div
                        key={entry.id}
                        className="py-2.5 flex items-start justify-between gap-2 text-xs group"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setExpr(String(entry.result));
                            setErrorMsg(null);
                          }}
                          className="text-left min-w-0 flex-1 cursor-pointer hover:bg-slate-50 rounded-lg p-1 -m-1 transition-colors"
                          title={t('Bonyeza kutumia tena', 'Click to reuse value')}
                        >
                          <div className="text-[11px] text-slate-500 truncate">
                            {entry.label} · <span className="font-mono">{entry.at}</span>
                          </div>
                          <div className="font-mono text-slate-700 break-all">
                            {entry.expr}
                          </div>
                          <div className="font-mono font-extrabold text-sm text-royal-950 tabular-nums">
                            = {formatCalcNumber(entry.result)}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            copyFeedback(entry.id, String(Math.round(entry.result)))
                          }
                          className="p-1.5 rounded-lg text-slate-400 hover:text-royal-900 hover:bg-slate-100 cursor-pointer shrink-0"
                          title={t('Nakili matokeo', 'Copy result')}
                        >
                          {copiedKey === entry.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <ClipboardCopy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: VIFAA, BIDHAA, VAT & FAIDA (MULTI-ITEM QUOTE + MARGIN CHECKER) */}
          {activeTab === 'ITEMS' && (
            <div className="space-y-4">
              {/* Optional Quick Pick from Live Catalog */}
              {products.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-royal-950">
                      {t('Chagua Kutoka Kwenye Bidhaa / Vifaa Vyako:', 'Quick Add From Your Catalog:')}
                    </span>
                    <input
                      type="text"
                      value={catalogSearch}
                      onChange={(e) => setCatalogSearch(e.target.value)}
                      placeholder={t('Tafuta bidhaa au SKU...', 'Search product or SKU...')}
                      className="h-9 px-3 rounded-lg border border-slate-200 text-xs w-full sm:w-64 focus:outline-none focus:ring-2 focus:ring-royal-700"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {filteredCatalogProducts.map((prod) => (
                      <button
                        key={prod.id}
                        type="button"
                        onClick={() =>
                          setEquipLines((prev) => [
                            ...prev.filter(
                              (r) => !(r.id === 'eq-1' && r.unitPriceTzs === 0 && r.name === 'Kifaa / Bidhaa 1')
                            ),
                            {
                              id: `p-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                              name: prod.name,
                              qty: 1,
                              unitPriceTzs: prod.sellingPriceTzs,
                              costPriceTzs: prod.purchaseCostTzs || 0,
                            },
                          ])
                        }
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-amber-50 hover:border-amber-300 text-xs font-semibold text-royal-950 cursor-pointer transition-colors"
                      >
                        + {prod.name} ·{' '}
                        <span className="font-mono text-royal-800">
                          {formatTzs(prod.sellingPriceTzs, true)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                {/* Multi-line Equipment / Item Calculator */}
                <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                    <h3 className="font-display font-bold text-sm text-royal-950">
                      {t('Orodha ya Hesabu za Vifaa & Bidhaa', 'Equipment & Item Estimator')}
                    </h3>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setEquipLines((prev) => [
                            ...prev,
                            {
                              id: `eq-${Date.now()}`,
                              name: `${t('Kifaa', 'Item')} ${prev.length + 1}`,
                              qty: 1,
                              unitPriceTzs: 0,
                              costPriceTzs: 0,
                            },
                          ])
                        }
                        className="min-h-[34px] px-3 rounded-lg bg-royal-900 hover:bg-royal-800 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{t('Ongeza Mstari', 'Add Row')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setEquipLines(DEFAULT_EQUIP_LINES)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-600 cursor-pointer"
                      >
                        {t('Anza Upya', 'Reset')}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2 max-h-[320px] overflow-y-auto pr-1">
                    {equipLines.map((line, idx) => {
                      const rowTotal = Math.round(
                        (Number(line.qty) || 0) * (Number(line.unitPriceTzs) || 0)
                      );
                      return (
                        <div
                          key={line.id}
                          className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 grid grid-cols-12 gap-2 items-center text-xs"
                        >
                          <div className="col-span-12 sm:col-span-4">
                            <label className="block text-[10px] text-slate-500 mb-0.5">
                              {t('Kifaa / Bidhaa', 'Item')} #{idx + 1}
                            </label>
                            <input
                              type="text"
                              value={line.name}
                              onChange={(e) =>
                                setEquipLines((prev) =>
                                  prev.map((r) =>
                                    r.id === line.id ? { ...r, name: e.target.value } : r
                                  )
                                )
                              }
                              className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white font-medium text-royal-950"
                            />
                          </div>
                          <div className="col-span-4 sm:col-span-2">
                            <label className="block text-[10px] text-slate-500 mb-0.5">
                              {t('Idadi', 'Qty')}
                            </label>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={line.qty}
                              onChange={(e) =>
                                setEquipLines((prev) =>
                                  prev.map((r) =>
                                    r.id === line.id
                                      ? { ...r, qty: Math.max(0, Number(e.target.value) || 0) }
                                      : r
                                  )
                                )
                              }
                              className="w-full h-9 px-2 rounded-lg border border-slate-200 bg-white font-mono font-bold text-center tabular-nums"
                            />
                          </div>
                          <div className="col-span-4 sm:col-span-3">
                            <label className="block text-[10px] text-slate-500 mb-0.5">
                              {t('Bei (TZS)', 'Unit Price')}
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={line.unitPriceTzs || ''}
                              placeholder="0"
                              onChange={(e) =>
                                setEquipLines((prev) =>
                                  prev.map((r) =>
                                    r.id === line.id
                                      ? {
                                          ...r,
                                          unitPriceTzs: Math.max(0, Number(e.target.value) || 0),
                                        }
                                      : r
                                  )
                                )
                              }
                              className="w-full h-9 px-2 rounded-lg border border-slate-200 bg-white font-mono font-bold text-right tabular-nums"
                            />
                          </div>
                          <div className="col-span-4 sm:col-span-2">
                            <label className="block text-[10px] text-slate-500 mb-0.5">
                              {t('Mtaji (Hiari)', 'Cost')}
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={line.costPriceTzs || ''}
                              placeholder="0"
                              onChange={(e) =>
                                setEquipLines((prev) =>
                                  prev.map((r) =>
                                    r.id === line.id
                                      ? {
                                          ...r,
                                          costPriceTzs: Math.max(0, Number(e.target.value) || 0),
                                        }
                                      : r
                                  )
                                )
                              }
                              className="w-full h-9 px-2 rounded-lg border border-slate-200 bg-white font-mono text-right tabular-nums"
                            />
                          </div>
                          <div className="col-span-12 sm:col-span-1 flex sm:flex-col items-center sm:items-end justify-between gap-1 pt-1 sm:pt-3">
                            <span className="sm:hidden font-mono font-bold text-royal-950 tabular-nums">
                              = {formatTzs(rowTotal)}
                            </span>
                            {equipLines.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setEquipLines((prev) => prev.filter((r) => r.id !== line.id))
                                }
                                aria-label={t('Ondoa mstari', 'Remove row')}
                                className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Discount & VAT Controls */}
                  <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="space-y-1">
                      <label className="font-semibold text-slate-700 block">
                        {t('Punguzo (Discount)', 'Discount')}
                      </label>
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label="Discount mode"
                          value={discountMode}
                          onChange={(e) =>
                            setDiscountMode(e.target.value as 'PERCENT' | 'FIXED')
                          }
                          className="h-9 px-2 rounded-lg border border-slate-200 bg-white font-semibold"
                        >
                          <option value="PERCENT">% Off</option>
                          <option value="FIXED">TZS Off</option>
                        </select>
                        <input
                          type="number"
                          min={0}
                          value={discountValue}
                          onChange={(e) => setDiscountValue(e.target.value)}
                          className="flex-1 h-9 px-2.5 rounded-lg border border-slate-200 font-mono font-bold tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="font-semibold text-slate-700 block">
                        {t('Kodi (VAT TRA)', 'Tax / VAT')}
                      </label>
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label="VAT mode"
                          value={vatMode}
                          onChange={(e) =>
                            setVatMode(
                              e.target.value as 'NONE' | 'EXCLUSIVE' | 'INCLUSIVE'
                            )
                          }
                          className="flex-1 h-9 px-2 rounded-lg border border-slate-200 bg-white font-semibold"
                        >
                          <option value="NONE">{t('Bila VAT (0%)', 'No VAT (0%)')}</option>
                          <option value="EXCLUSIVE">
                            {t('Ongeza VAT (+%)', 'Add VAT (+%)')}
                          </option>
                          <option value="INCLUSIVE">
                            {t('Bei Tayari Ina VAT', 'VAT Inclusive')}
                          </option>
                        </select>
                        {vatMode !== 'NONE' && (
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={vatRatePct}
                            onChange={(e) => setVatRatePct(e.target.value)}
                            className="w-16 h-9 px-2 rounded-lg border border-slate-200 font-mono font-bold text-center tabular-nums"
                          />
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right: Totals & Single-Item Margin/Markup Calculator */}
                <div className="lg:col-span-4 space-y-4">
                  <div className="rounded-2xl bg-[#0F172A] text-white p-4 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between text-slate-400">
                      <span>{t('Jumla Ndogo', 'Subtotal')}</span>
                      <span className="font-mono tabular-nums">
                        {formatTzs(equipSummary.subtotalTzs)}
                      </span>
                    </div>
                    {equipSummary.discountTzs > 0 && (
                      <div className="flex items-center justify-between text-amber-300">
                        <span>{t('Punguzo', 'Discount')}</span>
                        <span className="font-mono tabular-nums">
                          -{formatTzs(equipSummary.discountTzs)}
                        </span>
                      </div>
                    )}
                    {vatMode !== 'NONE' && (
                      <div className="flex items-center justify-between text-blue-200">
                        <span>VAT ({vatRatePct || 18}%)</span>
                        <span className="font-mono tabular-nums">
                          {formatTzs(equipSummary.vatAmountTzs)}
                        </span>
                      </div>
                    )}
                    <div className="pt-2 border-t border-slate-800 flex items-baseline justify-between gap-2">
                      <span className="font-semibold text-slate-200">
                        {t('Jumla Kuu', 'Grand Total')}
                      </span>
                      <span className="font-mono text-xl font-extrabold text-amber-300 tabular-nums">
                        {formatTzs(equipSummary.grandTotalTzs)}
                      </span>
                    </div>

                    {equipSummary.totalCostTzs > 0 && (
                      <div className="pt-2 border-t border-slate-800 space-y-1 text-[11px]">
                        <div className="flex justify-between text-slate-300">
                          <span>{t('Jumla ya Mtaji:', 'Total Cost:')}</span>
                          <span className="font-mono tabular-nums">
                            {formatTzs(equipSummary.totalCostTzs)}
                          </span>
                        </div>
                        <div className="flex justify-between font-bold text-emerald-400">
                          <span>{t('Faida Halisi:', 'Net Profit:')}</span>
                          <span className="font-mono tabular-nums">
                            {formatTzs(equipSummary.netProfitTzs)} ({equipSummary.marginPct}%)
                          </span>
                        </div>
                      </div>
                    )}

                    <div className="pt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const linesText = equipLines
                            .filter((l) => l.unitPriceTzs > 0)
                            .map(
                              (l) =>
                                `${l.qty}x ${l.name} @ ${formatTzs(l.unitPriceTzs)} = ${formatTzs(
                                  Math.round(l.qty * l.unitPriceTzs)
                                )}`
                            )
                            .join('\n');
                          const quoteText = `MAKADIRIO YA VIFAA / BIDHAA (AVALON)\n${linesText}\nJumla Kuu: ${formatTzs(
                            equipSummary.grandTotalTzs
                          )}`;
                          copyFeedback('quote', quoteText);
                        }}
                        className="flex-1 min-h-[36px] px-3 rounded-xl bg-white/10 hover:bg-white/20 text-white font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        {copiedKey === 'quote' ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-300" />
                            <span>{t('Imenakiliwa', 'Copied Quote')}</span>
                          </>
                        ) : (
                          <>
                            <ClipboardCopy className="w-3.5 h-3.5" />
                            <span>{t('Nakili Orodha', 'Copy Quote')}</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          sendAmountToKeypad(
                            equipSummary.grandTotalTzs,
                            t('Jumla ya Vifaa', 'Items Quote')
                          )
                        }
                        className="min-h-[36px] px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 font-bold cursor-pointer"
                      >
                        {t('Weka Keypad', 'To Keypad')}
                      </button>
                    </div>
                  </div>

                  {/* Quick Margin, Markup & Recommended Selling Price Checker */}
                  <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5 text-xs">
                    <h4 className="font-display font-bold text-royal-950">
                      {t('Kipima Faida ya Kifaa Kimoja', 'Quick Unit Margin & Price')}
                    </h4>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">
                          {t('Bei Kununua', 'Buy Cost')}
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={unitCostInput}
                          onChange={(e) => setUnitCostInput(e.target.value)}
                          placeholder="15000"
                          className="w-full h-9 px-2 rounded-lg border border-slate-200 font-mono font-bold tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">
                          {t('Bei Kuuza', 'Sell Price')}
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={unitSellInput}
                          onChange={(e) => setUnitSellInput(e.target.value)}
                          placeholder="20000"
                          className="w-full h-9 px-2 rounded-lg border border-slate-200 font-mono font-bold tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-0.5">
                          {t('Lengo %', 'Target %')}
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={95}
                          value={targetMarginInput}
                          onChange={(e) => setTargetMarginInput(e.target.value)}
                          className="w-full h-9 px-2 rounded-lg border border-slate-200 font-mono font-bold text-center tabular-nums"
                        />
                      </div>
                    </div>
                    <div className="pt-2 border-t border-slate-100 space-y-1 text-[11px]">
                      <div className="flex justify-between">
                        <span className="text-slate-600">{t('Faida kwa Kimoja:', 'Unit Profit:')}</span>
                        <span
                          className={`font-mono font-bold tabular-nums ${
                            unitProfitStats.profit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {formatTzs(unitProfitStats.profit)} ({unitProfitStats.marginPct.toFixed(1)}% margin ·{' '}
                          {unitProfitStats.markupPct.toFixed(1)}% markup)
                        </span>
                      </div>
                      {unitProfitStats.suggestedSell > 0 && (
                        <div className="flex justify-between">
                          <span className="text-slate-600">
                            {t(`Bei ya kufikia faida ${targetMarginInput}%:`, `Price for ${targetMarginInput}% margin:`)}
                          </span>
                          <span className="font-mono font-bold text-royal-950 tabular-nums">
                            {formatTzs(unitProfitStats.suggestedSell)}
                          </span>
                        </div>
                      )}
                      {unitProfitStats.sell > 0 && (
                        <div className="flex justify-between text-slate-500">
                          <span>{t('Bei + 18% VAT:', 'Price + 18% VAT:')}</span>
                          <span className="font-mono tabular-nums">
                            {formatTzs(unitProfitStats.sellPlusVat)}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: MIAMALA, ADA (FEES), LIPA NAMBA & CHENJI */}
          {activeTab === 'MIAMALA' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* Left: Agency Transaction & Fee Reverse Calculator */}
              <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-4 space-y-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <h3 className="font-display font-bold text-sm text-royal-950">
                    {t('Kikokotoo cha Miamala, Makato & Lipa Namba', 'Agency Transaction & Fee Calculator')}
                  </h3>
                  <div className="inline-flex p-0.5 rounded-lg bg-slate-100 border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setTxCalcMode('GROSS_TO_NET')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                        txCalcMode === 'GROSS_TO_NET'
                          ? 'bg-white text-royal-950 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      {t('Jumla → Cash', 'Gross → Net')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setTxCalcMode('NET_TO_GROSS')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                        txCalcMode === 'NET_TO_GROSS'
                          ? 'bg-white text-royal-950 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      {t('Anataka Cash → Jumla', 'Target Cash → Gross')}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {t('Aina ya Muamala', 'Transaction Type')}
                    </label>
                    <select
                      aria-label="Calculator transaction type"
                      value={calcTxType}
                      onChange={(e) => setCalcTxType(e.target.value as TransactionType)}
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white font-semibold text-royal-950"
                    >
                      <option value="CASH_OUT">Cash Out (Kutoa Pesa)</option>
                      <option value="LIPA_CASHOUT">Lipa Namba Cash-Out (5% / Maokoto)</option>
                      <option value="CASH_IN">Cash In (Kuweka Pesa)</option>
                      <option value="MONEY_TRANSFER">Customer Transfer (Kutuma)</option>
                      <option value="BANK_DEPOSIT">Bank Deposit (CRDB / NMB)</option>
                      <option value="BANK_WITHDRAWAL">Bank Withdrawal (CRDB / NMB)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {t('Mtandao / Benki', 'Network / Bank')}
                    </label>
                    <select
                      aria-label="Calculator network"
                      value={calcProvider}
                      onChange={(e) => setCalcProvider(e.target.value as ProviderId)}
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white font-semibold text-royal-950"
                    >
                      {ALL_PROVIDER_IDS.map((pid) => (
                        <option key={pid} value={pid}>
                          {PROVIDER_NAMES[pid]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {txCalcMode === 'GROSS_TO_NET'
                        ? t('Kiasi cha Muamala (Gross TZS)', 'Transaction Gross Amount (TZS)')
                        : t('Cash Halisi Anayotaka Mteja (Net TZS)', 'Exact Cash Customer Wants (TZS)')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={txAmountInput}
                      onChange={(e) => setTxAmountInput(e.target.value)}
                      className="w-full h-11 px-3 rounded-xl border-2 border-royal-800 font-mono text-lg font-extrabold text-royal-950 tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {t('Kadirio la Ada / Kamisheni', 'Fee / Commission Rule')}
                    </label>
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label="Fee rule"
                        value={feeMode}
                        onChange={(e) =>
                          setFeeMode(e.target.value as 'AUTO' | 'PERCENT' | 'FIXED')
                        }
                        className="flex-1 h-11 px-2.5 rounded-xl border border-slate-200 bg-white font-semibold"
                      >
                        <option value="AUTO">{t('Tariff ya Mtandao', 'Network Tariff')}</option>
                        <option value="PERCENT">{t('Asilimia (%)', 'Percentage (%)')}</option>
                        <option value="FIXED">{t('Kiasi Kamili (TZS)', 'Fixed TZS')}</option>
                      </select>
                      {feeMode !== 'AUTO' && (
                        <input
                          type="number"
                          min={0}
                          value={customFeeInput}
                          onChange={(e) => setCustomFeeInput(e.target.value)}
                          className="w-24 h-11 px-2.5 rounded-xl border border-slate-200 font-mono font-bold text-center tabular-nums"
                        />
                      )}
                    </div>
                  </div>
                </div>

                {/* Live Miamala Breakdown Card */}
                <div className="rounded-2xl bg-[#0F172A] text-white p-4 space-y-2.5">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="p-2 rounded-xl bg-white/5">
                      <div className="text-[10px] text-slate-400">
                        {t('Kiasi Kikuu (Gross)', 'Gross Amount')}
                      </div>
                      <div className="font-mono font-bold text-sm sm:text-base text-white tabular-nums mt-0.5">
                        {formatTzs(miamalaSummary.grossAmountTzs)}
                      </div>
                    </div>
                    <div className="p-2 rounded-xl bg-white/5">
                      <div className="text-[10px] text-slate-400">
                        {t('Ada / Faida', 'Fee / Commission')}
                      </div>
                      <div className="font-mono font-bold text-sm sm:text-base text-amber-300 tabular-nums mt-0.5">
                        {formatTzs(miamalaSummary.feeTzs)}
                      </div>
                    </div>
                    <div className="p-2 rounded-xl bg-white/5">
                      <div className="text-[10px] text-slate-400">
                        {t('Cash Halisi (Net)', 'Net Cash')}
                      </div>
                      <div className="font-mono font-bold text-sm sm:text-base text-emerald-400 tabular-nums mt-0.5">
                        {formatTzs(miamalaSummary.netCashTzs)}
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
                    <span>
                      {t('Athari ya Cash:', 'Cash Impact:')}{' '}
                      <strong className="font-mono text-white tabular-nums">
                        {miamalaSummary.cashImpactTzs >= 0 ? '+' : ''}
                        {formatTzs(miamalaSummary.cashImpactTzs)}
                      </strong>
                    </span>
                    <span>
                      {t('Athari ya Float:', 'Float Impact:')}{' '}
                      <strong className="font-mono text-white tabular-nums">
                        {miamalaSummary.floatImpactTzs >= 0 ? '+' : ''}
                        {formatTzs(miamalaSummary.floatImpactTzs)}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        sendAmountToKeypad(
                          miamalaSummary.grossAmountTzs,
                          TRANSACTION_TYPE_LABELS[calcTxType]
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-royal-950 font-bold cursor-pointer"
                    >
                      {t('Weka Keypad', 'To Keypad')}
                    </button>
                  </div>
                </div>
              </div>

              {/* Right: Customer Change (Chenji) & Split Payment + Exact Note Suggestions */}
              <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-4 space-y-3 text-xs">
                <h3 className="font-display font-bold text-sm text-royal-950 pb-2 border-b border-slate-100">
                  {t('Chenji ya Mteja & Malipo Mseto', 'Customer Change & Split Tender')}
                </h3>

                <div className="space-y-2.5">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {t('Jumla ya Bili / Muamala (TZS)', 'Total Bill / Amount Due (TZS)')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={billDueInput}
                      onChange={(e) => setBillDueInput(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 font-mono font-bold text-royal-950 tabular-nums"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        {t('Cash Aliyotoa (TZS)', 'Cash Tendered')}
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={cashTenderedInput}
                        onChange={(e) => setCashTenderedInput(e.target.value)}
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 font-mono font-bold text-emerald-900 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        {t('Simu / Benki (Hiari)', 'Mobile / Bank')}
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={mobileBankInput}
                        onChange={(e) => setMobileBankInput(e.target.value)}
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 font-mono font-bold text-royal-900 tabular-nums"
                      />
                    </div>
                  </div>
                </div>

                <div
                  className={`rounded-xl border p-3.5 space-y-2 ${
                    changeStats.balanceShort > 0
                      ? 'bg-rose-50 border-rose-200 text-rose-950'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">
                      {changeStats.balanceShort > 0
                        ? t('Baki Anayodaiwa:', 'Remaining Balance:')
                        : t('Chenji ya Mteja:', 'Change Due to Customer:')}
                    </span>
                    <span className="font-mono text-lg font-extrabold tabular-nums">
                      {formatTzs(
                        changeStats.balanceShort > 0
                          ? changeStats.balanceShort
                          : changeStats.changeDue
                      )}
                    </span>
                  </div>

                  {changeStats.changeNotes.length > 0 && (
                    <div className="pt-2 border-t border-emerald-200/80 text-[11px] space-y-1">
                      <div className="font-semibold text-emerald-900">
                        {t('Noti/Sarafu za Kurudisha Chenji:', 'Suggested Change Breakdown:')}
                      </div>
                      <div className="font-mono font-bold text-emerald-950 tabular-nums">
                        {changeStats.changeNotes
                          .map((item) => `${item.denom.toLocaleString('en-US')} × ${item.count}`)
                          .join(' · ')}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: SMART TZS DENOMINATION COUNTER */}
          {activeTab === 'DENOM' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <div>
                  <h3 className="font-display font-bold text-sm text-royal-950">
                    {t('Kikokotoo cha Noti & Sarafu (TZS)', 'TZS Banknotes & Coins Counter')}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {t(
                      'Hesabu pesa za droo ya POS au meza ya Wakala bila kukosea.',
                      'Count cash drawer notes & coins rapidly with variance check.'
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDenomCounts({})}
                  className="min-h-[34px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-600 inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{t('Futa Yote', 'Clear All')}</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {TZS_DENOMINATIONS_LIST.map((denom) => {
                  const qty = Math.max(0, Math.floor(Number(denomCounts[denom] || 0) || 0));
                  const sub = qty * denom;
                  return (
                    <div
                      key={denom}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-royal-950">
                          {denom.toLocaleString('en-US')}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {denom >= 500 ? t('Noti', 'Note') : t('Sarafu', 'Coin')}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setDenomCounts((prev) => ({
                              ...prev,
                              [denom]: String(Math.max(0, qty - 1)),
                            }))
                          }
                          aria-label={`Decrease ${denom}`}
                          className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={denomCounts[denom] ?? ''}
                          placeholder="0"
                          onChange={(e) =>
                            setDenomCounts((prev) => ({ ...prev, [denom]: e.target.value }))
                          }
                          className="flex-1 min-w-0 h-8 px-1 rounded-lg border border-slate-300 bg-white font-mono font-bold text-center tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setDenomCounts((prev) => ({
                              ...prev,
                              [denom]: String(qty + 1),
                            }))
                          }
                          aria-label={`Increase ${denom}`}
                          className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="text-[11px] font-mono font-semibold text-royal-900 text-right tabular-nums">
                        = {formatTzs(sub)}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="rounded-xl bg-[#0F172A] text-white p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] text-slate-400">
                    {t('Jumla ya Fedha Taslimu', 'Total Cash Counted')}
                  </div>
                  <div className="font-mono text-xl font-extrabold text-amber-300 tabular-nums">
                    {formatTzs(denomTotals.total)}
                  </div>
                  {denomTotals.variance !== null && (
                    <div
                      className={`text-[11px] font-mono font-bold mt-0.5 tabular-nums ${
                        denomTotals.variance === 0
                          ? 'text-emerald-400'
                          : denomTotals.variance < 0
                          ? 'text-rose-400'
                          : 'text-amber-300'
                      }`}
                    >
                      {denomTotals.variance === 0
                        ? t('Sawa na salio la mfumo', 'Matches expected drawer')
                        : denomTotals.variance < 0
                        ? `${t('Upungufu', 'Shortage')}: ${formatTzs(denomTotals.variance)}`
                        : `${t('Ziada', 'Excess')}: +${formatTzs(denomTotals.variance)}`}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      copyFeedback(
                        'denom',
                        `${denomTotals.summary || '0'} = ${formatTzs(denomTotals.total)}`
                      )
                    }
                    className="min-h-[38px] px-3 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedKey === 'denom' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-300" />
                        <span>{t('Imenakiliwa', 'Copied')}</span>
                      </>
                    ) : (
                      <>
                        <ClipboardCopy className="w-3.5 h-3.5" />
                        <span>{t('Nakili Maelezo', 'Copy Breakdown')}</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      sendAmountToKeypad(denomTotals.total, t('Hesabu ya Noti', 'Cash Count'))
                    }
                    className="min-h-[38px] px-3.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 text-xs font-bold cursor-pointer"
                  >
                    {t('Weka Keypad', 'To Keypad')}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer with Optional Apply-to-Form Action */}
        <div className="px-4 py-3 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
          <span className="text-slate-500">
            {t(
              'Inahifadhi historia ya hesabu moja kwa moja hata ukibadilisha ukurasa.',
              'Calculation tape and equipment quotes stay saved as you switch modules.'
            )}
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 rounded-xl border border-slate-200 hover:bg-slate-50 font-semibold text-slate-700 cursor-pointer"
            >
              {t('Funga', 'Close')}
            </button>
            {onApplyAmount && activeContextualResult && (
              <button
                type="button"
                onClick={() => {
                  onApplyAmount(activeContextualResult.amount, activeContextualResult.context);
                  onClose();
                }}
                className="min-h-[40px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-royal-950 font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {applyButtonLabel || t('Tumia Kiasi Hiki', 'Use Amount')} (
                  {formatTzs(activeContextualResult.amount)})
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
