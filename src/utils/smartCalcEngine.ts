import type { ProviderId, TransactionType } from '../types';
import { estimateCommissionTzs } from './formatters';

export type CalcEvalResult =
  | { ok: true; value: number; formatted: string }
  | { ok: false; error: string };

type Token =
  | { type: 'NUM'; value: number }
  | { type: 'OP'; value: '+' | '-' | '*' | '/' | '^' }
  | { type: 'LPAREN' }
  | { type: 'RPAREN' }
  | { type: 'PERCENT' }
  | { type: 'SQRT' };

const roundClean = (n: number): number => {
  if (!Number.isFinite(n)) return 0;
  // Eliminate binary IEEE-754 drift (e.g. 0.1 + 0.2 -> 0.3, 10000 * 1.18 -> 11800)
  const fixed = Number(n.toPrecision(12));
  return Object.is(fixed, -0) ? 0 : fixed;
};

export const formatCalcNumber = (n: number): string => {
  if (!Number.isFinite(n)) return '0';
  const clean = roundClean(n);
  const abs = Math.abs(clean);
  if (abs >= 1e14 || (abs > 0 && abs < 1e-6)) {
    return clean.toExponential(6).replace(/\.?0+e/, 'e');
  }
  const [intPart, decPart] = String(clean).split('.');
  const formattedInt = Number(intPart).toLocaleString('en-US');
  if (decPart === undefined) return formattedInt;
  return `${formattedInt}.${decPart}`;
};

function tokenizeExpression(raw: string, ans: number): Token[] {
  const normalized = raw
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/√/g, 'sqrt')
    .replace(/\bAns\b/gi, `(${String(Number.isFinite(ans) ? ans : 0)})`)
    .trim();

  const tokens: Token[] = [];
  let i = 0;

  while (i < normalized.length) {
    const ch = normalized[i];

    if (/\s/.test(ch) || ch === ',') {
      i += 1;
      continue;
    }

    if (normalized.slice(i, i + 4).toLowerCase() === 'sqrt') {
      tokens.push({ type: 'SQRT' });
      i += 4;
      continue;
    }

    if (/\d/.test(ch) || (ch === '.' && /\d/.test(normalized[i + 1] || ''))) {
      let numStr = '';
      let seenDot = false;
      while (i < normalized.length) {
        const c = normalized[i];
        if (/\d/.test(c)) {
          numStr += c;
          i += 1;
        } else if (c === ',' && /\d/.test(normalized[i + 1] || '')) {
          i += 1;
        } else if (c === '.' && !seenDot) {
          seenDot = true;
          numStr += '.';
          i += 1;
        } else {
          break;
        }
      }
      const parsed = Number(numStr);
      if (!Number.isFinite(parsed)) {
        throw new Error('Namba si sahihi / Invalid number');
      }
      tokens.push({ type: 'NUM', value: parsed });
      continue;
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      tokens.push({ type: 'OP', value: ch });
      i += 1;
      continue;
    }

    if (ch === '(') {
      // Implicit multiplication e.g. 2(500) or 10%(200)
      const prev = tokens[tokens.length - 1];
      if (prev && (prev.type === 'NUM' || prev.type === 'RPAREN' || prev.type === 'PERCENT')) {
        tokens.push({ type: 'OP', value: '*' });
      }
      tokens.push({ type: 'LPAREN' });
      i += 1;
      continue;
    }

    if (ch === ')') {
      tokens.push({ type: 'RPAREN' });
      i += 1;
      continue;
    }

    if (ch === '%') {
      tokens.push({ type: 'PERCENT' });
      i += 1;
      continue;
    }

    throw new Error(`Alama haijatambuliwa: "${ch}"`);
  }

  return tokens;
}

type ExprResult = { value: number; isPercent: boolean };

/**
 * Zero-eval recursive-descent mathematical & financial expression evaluator.
 * Supports:
 *  - Precedence: (), sqrt(), unary +/-, ^, *, /, +, -
 *  - Financial %:
 *      50000 - 10% => 45000
 *      100000 + 18% => 118000
 *      50000 * 20% => 10000
 *      20% => 0.2
 */
export function evaluateCalcExpression(raw: string, ans = 0): CalcEvalResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: 0, formatted: '0' };
  }

  let tokens: Token[];
  try {
    tokens = tokenizeExpression(trimmed, ans);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Mlinganyo si sahihi',
    };
  }

  if (tokens.length === 0) {
    return { ok: true, value: 0, formatted: '0' };
  }

  let pos = 0;
  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token | undefined => tokens[pos++];

  const parseAddSub = (): ExprResult => {
    let left = parseMulDiv();

    while (true) {
      const tok = peek();
      if (tok && tok.type === 'OP' && (tok.value === '+' || tok.value === '-')) {
        consume();
        const right = parseMulDiv();
        // Financial percentage rule: A + B% = A + (A * B), A - B% = A - (A * B)
        const rhsVal = right.isPercent ? left.value * right.value : right.value;
        const nextVal = tok.value === '+' ? left.value + rhsVal : left.value - rhsVal;
        left = { value: roundClean(nextVal), isPercent: false };
      } else {
        break;
      }
    }
    return left;
  };

  const parseMulDiv = (): ExprResult => {
    let left = parsePower();

    while (true) {
      const tok = peek();
      if (tok && tok.type === 'OP' && (tok.value === '*' || tok.value === '/')) {
        consume();
        const right = parsePower();
        if (tok.value === '/') {
          if (right.value === 0) {
            throw new Error('Haiwezekani kugawanya kwa 0 / Cannot divide by 0');
          }
          left = { value: roundClean(left.value / right.value), isPercent: false };
        } else {
          left = { value: roundClean(left.value * right.value), isPercent: false };
        }
      } else {
        break;
      }
    }
    return left;
  };

  const parsePower = (): ExprResult => {
    const base = parseUnary();
    const tok = peek();
    if (tok && tok.type === 'OP' && tok.value === '^') {
      consume();
      const exp = parsePower();
      const val = Math.pow(base.value, exp.value);
      if (!Number.isFinite(val)) {
        throw new Error('Hesabu imezidi kiwango / Math overflow');
      }
      return { value: roundClean(val), isPercent: false };
    }
    return base;
  };

  const parseUnary = (): ExprResult => {
    const tok = peek();
    if (tok && tok.type === 'OP' && (tok.value === '+' || tok.value === '-')) {
      consume();
      const inner = parseUnary();
      return {
        value: roundClean(tok.value === '-' ? -inner.value : inner.value),
        isPercent: inner.isPercent,
      };
    }
    if (tok && tok.type === 'SQRT') {
      consume();
      const inner = parseUnary();
      if (inner.value < 0) {
        throw new Error('Kipeuo cha pili hakiwezi kuwa hasi / Negative sqrt');
      }
      return { value: roundClean(Math.sqrt(inner.value)), isPercent: false };
    }
    return parsePostfix();
  };

  const parsePostfix = (): ExprResult => {
    let atom = parsePrimary();
    while (peek()?.type === 'PERCENT') {
      consume();
      atom = { value: roundClean(atom.value / 100), isPercent: true };
    }
    return atom;
  };

  const parsePrimary = (): ExprResult => {
    const tok = peek();
    if (!tok) {
      throw new Error('Mlinganyo haujakamilika / Incomplete expression');
    }
    if (tok.type === 'NUM') {
      consume();
      return { value: tok.value, isPercent: false };
    }
    if (tok.type === 'LPAREN') {
      consume();
      const inner = parseAddSub();
      if (peek()?.type !== 'RPAREN') {
        throw new Error('Mabano hayajafungwa / Missing closing ")"');
      }
      consume();
      return { value: inner.value, isPercent: false };
    }
    throw new Error('Muundo wa hesabu si sahihi / Invalid syntax');
  };

  try {
    const res = parseAddSub();
    if (pos < tokens.length) {
      return { ok: false, error: 'Alama ya ziada haieleweki / Unexpected token' };
    }
    if (!Number.isFinite(res.value)) {
      return { ok: false, error: 'Hesabu batili / Invalid result' };
    }
    return {
      ok: true,
      value: roundClean(res.value),
      formatted: formatCalcNumber(res.value),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Hesabu si sahihi',
    };
  }
}

export interface CalcEquipmentLine {
  id: string;
  name: string;
  qty: number;
  unitPriceTzs: number;
  costPriceTzs: number;
}

export interface CalcQuoteSummary {
  subtotalTzs: number;
  discountTzs: number;
  afterDiscountTzs: number;
  vatAmountTzs: number;
  grandTotalTzs: number;
  totalCostTzs: number;
  netProfitTzs: number;
  marginPct: number;
  markupPct: number;
  totalUnits: number;
}

export function calculateEquipmentQuote(params: {
  lines: CalcEquipmentLine[];
  discountMode: 'PERCENT' | 'FIXED';
  discountValue: number;
  vatMode: 'NONE' | 'EXCLUSIVE' | 'INCLUSIVE';
  vatRatePct: number;
}): CalcQuoteSummary {
  const { lines, discountMode, discountValue, vatMode, vatRatePct } = params;
  const safeRate = Math.max(0, Math.min(100, Number.isFinite(vatRatePct) ? vatRatePct : 18));

  let subtotalTzs = 0;
  let totalCostTzs = 0;
  let totalUnits = 0;

  for (const line of lines) {
    const q = Math.max(0, Number(line.qty) || 0);
    const p = Math.max(0, Number(line.unitPriceTzs) || 0);
    const c = Math.max(0, Number(line.costPriceTzs) || 0);
    subtotalTzs += Math.round(q * p);
    totalCostTzs += Math.round(q * c);
    totalUnits += q;
  }

  let discountTzs = 0;
  if (discountMode === 'PERCENT') {
    const pct = Math.max(0, Math.min(100, Number(discountValue) || 0));
    discountTzs = Math.round((subtotalTzs * pct) / 100);
  } else {
    discountTzs = Math.max(0, Math.min(subtotalTzs, Math.round(Number(discountValue) || 0)));
  }

  const afterDiscountTzs = Math.max(0, subtotalTzs - discountTzs);

  let vatAmountTzs = 0;
  let grandTotalTzs = afterDiscountTzs;
  let netRevenueExVat = afterDiscountTzs;

  if (vatMode === 'EXCLUSIVE' && safeRate > 0) {
    vatAmountTzs = Math.round((afterDiscountTzs * safeRate) / 100);
    grandTotalTzs = afterDiscountTzs + vatAmountTzs;
    netRevenueExVat = afterDiscountTzs;
  } else if (vatMode === 'INCLUSIVE' && safeRate > 0) {
    const netEx = afterDiscountTzs / (1 + safeRate / 100);
    vatAmountTzs = Math.round(afterDiscountTzs - netEx);
    grandTotalTzs = afterDiscountTzs;
    netRevenueExVat = Math.round(netEx);
  }

  const netProfitTzs = totalCostTzs > 0 ? netRevenueExVat - totalCostTzs : 0;
  const marginPct =
    totalCostTzs > 0 && netRevenueExVat > 0
      ? Number(((netProfitTzs / netRevenueExVat) * 100).toFixed(2))
      : 0;
  const markupPct =
    totalCostTzs > 0
      ? Number(((netProfitTzs / totalCostTzs) * 100).toFixed(2))
      : 0;

  return {
    subtotalTzs,
    discountTzs,
    afterDiscountTzs,
    vatAmountTzs,
    grandTotalTzs,
    totalCostTzs,
    netProfitTzs,
    marginPct,
    markupPct,
    totalUnits: roundClean(totalUnits),
  };
}

export interface CalcMiamalaBreakdown {
  grossAmountTzs: number;
  feeTzs: number;
  netCashTzs: number;
  feeEffectivePct: number;
  cashImpactTzs: number;
  floatImpactTzs: number;
}

export function calculateMiamalaBreakdown(params: {
  mode: 'GROSS_TO_NET' | 'NET_TO_GROSS';
  txType: TransactionType;
  provider: ProviderId;
  inputAmountTzs: number;
  feeMode: 'AUTO' | 'PERCENT' | 'FIXED';
  customFeeValue: number;
}): CalcMiamalaBreakdown {
  const { mode, txType, provider, inputAmountTzs, feeMode, customFeeValue } = params;
  const amount = Math.max(0, Math.round(Number(inputAmountTzs) || 0));

  if (amount <= 0) {
    return {
      grossAmountTzs: 0,
      feeTzs: 0,
      netCashTzs: 0,
      feeEffectivePct: 0,
      cashImpactTzs: 0,
      floatImpactTzs: 0,
    };
  }

  let grossAmountTzs = amount;
  let feeTzs = 0;
  let netCashTzs = amount;

  if (mode === 'GROSS_TO_NET') {
    grossAmountTzs = amount;
    if (feeMode === 'AUTO') {
      feeTzs = estimateCommissionTzs(txType, provider, grossAmountTzs);
    } else if (feeMode === 'PERCENT') {
      const pct = Math.max(0, Math.min(50, Number(customFeeValue) || 0));
      feeTzs = Math.round((grossAmountTzs * pct) / 100);
    } else {
      feeTzs = Math.max(0, Math.min(grossAmountTzs, Math.round(Number(customFeeValue) || 0)));
    }
    netCashTzs = Math.max(0, grossAmountTzs - feeTzs);
  } else {
    // NET_TO_GROSS: customer wants exact netCashTzs in hand (or exact transfer arrival)
    netCashTzs = amount;
    if (feeMode === 'PERCENT') {
      const pct = Math.max(0, Math.min(49, Number(customFeeValue) || 0));
      grossAmountTzs = pct > 0 ? Math.ceil(netCashTzs / (1 - pct / 100)) : netCashTzs;
      feeTzs = Math.max(0, grossAmountTzs - netCashTzs);
    } else if (feeMode === 'FIXED') {
      feeTzs = Math.max(0, Math.round(Number(customFeeValue) || 0));
      grossAmountTzs = netCashTzs + feeTzs;
    } else {
      // Iterative convergence using AVALON tariff curve
      let guessGross = netCashTzs + estimateCommissionTzs(txType, provider, netCashTzs);
      for (let step = 0; step < 4; step++) {
        const estFee = estimateCommissionTzs(txType, provider, guessGross);
        guessGross = netCashTzs + estFee;
      }
      grossAmountTzs = guessGross;
      feeTzs = Math.max(0, grossAmountTzs - netCashTzs);
    }
  }

  let cashImpactTzs = 0;
  let floatImpactTzs = 0;
  if (txType === 'CASH_IN' || txType === 'BANK_DEPOSIT' || txType === 'MONEY_TRANSFER') {
    cashImpactTzs = grossAmountTzs;
    floatImpactTzs = -grossAmountTzs;
  } else if (txType === 'CASH_OUT' || txType === 'BANK_WITHDRAWAL') {
    cashImpactTzs = -grossAmountTzs;
    floatImpactTzs = grossAmountTzs;
  } else if (txType === 'LIPA_CASHOUT') {
    cashImpactTzs = -netCashTzs;
    floatImpactTzs = grossAmountTzs;
  } else if (txType === 'FLOAT_TRANSFER') {
    cashImpactTzs = 0;
    floatImpactTzs = -grossAmountTzs;
  }

  const feeEffectivePct =
    grossAmountTzs > 0 ? Number(((feeTzs / grossAmountTzs) * 100).toFixed(2)) : 0;

  return {
    grossAmountTzs,
    feeTzs,
    netCashTzs,
    feeEffectivePct,
    cashImpactTzs,
    floatImpactTzs,
  };
}

export const TZS_DENOMINATIONS_LIST = [10_000, 5_000, 2_000, 1_000, 500, 200, 100, 50] as const;

export function suggestChangeDenominations(changeTzs: number): Array<{ denom: number; count: number }> {
  let remaining = Math.max(0, Math.round(changeTzs));
  const result: Array<{ denom: number; count: number }> = [];
  for (const denom of TZS_DENOMINATIONS_LIST) {
    if (remaining >= denom) {
      const count = Math.floor(remaining / denom);
      if (count > 0) {
        result.push({ denom, count });
        remaining -= count * denom;
      }
    }
  }
  return result;
}
