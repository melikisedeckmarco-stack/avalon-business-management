export type PriceTier = 'RETAIL' | 'WHOLESALE';

export interface BranchPriceOverride {
  purchaseCostTzs?: number;
  sellingPriceTzs?: number;
  wholesalePriceTzs?: number;
  updatedAt?: string;
  updatedByName?: string;
}

export interface PublicBranchPriceOverride {
  sellingPriceTzs?: number;
  wholesalePriceTzs?: number;
  updatedAt?: string;
}

export interface PriceableProduct {
  purchaseCostTzs?: number;
  sellingPriceTzs: number;
  wholesalePriceTzs?: number;
  minWholesaleQty?: number;
  branchPrices?: Record<string, BranchPriceOverride | PublicBranchPriceOverride>;
}

export interface PriceableVariant {
  costTzs?: number;
  priceTzs: number;
  wholesalePriceTzs?: number;
}

export interface ResolvedProductPricing {
  purchaseCostTzs: number;
  sellingPriceTzs: number;
  wholesalePriceTzs: number;
  unitPriceTzs: number;
  appliedTier: PriceTier;
  hasBranchOverride: boolean;
  hasWholesaleDiscount: boolean;
  autoWholesaleTriggered: boolean;
  minWholesaleQty: number;
}

function asNonNegInt(val: unknown): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.round(n);
}

/**
 * Resolves authoritative retail, wholesale, and cost prices for a product
 * (optionally scoped to a branch/location override or specific pack variant).
 *
 * Variant pack prices (e.g. "Box of 50") take precedence over base-unit branch
 * overrides so a single-piece branch override never clobbers a bulk pack price.
 */
export function resolveEffectiveProductPrices(
  product: PriceableProduct,
  branchId?: string | null,
  variant?: PriceableVariant | null,
  options?: {
    requestedTier?: PriceTier;
    quantity?: number;
  }
): ResolvedProductPricing {
  const minWholesaleQty = Math.max(0, Math.round(Number(product.minWholesaleQty || 0) || 0));
  const requestedTier: PriceTier = options?.requestedTier === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL';
  const quantity = Number(options?.quantity ?? 1);
  const safeQty = Number.isFinite(quantity) && quantity > 0 ? quantity : 1;

  const branchOverride =
    !variant && branchId && product.branchPrices && typeof product.branchPrices === 'object'
      ? product.branchPrices[branchId]
      : undefined;

  const overrideSell = branchOverride ? asNonNegInt(branchOverride.sellingPriceTzs) : undefined;
  const overrideWholesale = branchOverride
    ? asNonNegInt(branchOverride.wholesalePriceTzs)
    : undefined;
  const overrideCost =
    branchOverride && 'purchaseCostTzs' in branchOverride
      ? asNonNegInt(branchOverride.purchaseCostTzs)
      : undefined;

  const hasBranchOverride = Boolean(
    overrideSell !== undefined || overrideWholesale !== undefined || overrideCost !== undefined
  );

  const baseSell = variant
    ? Math.max(0, Math.round(Number(variant.priceTzs || 0)))
    : overrideSell ?? Math.max(0, Math.round(Number(product.sellingPriceTzs || 0)));

  const rawWholesale = variant
    ? asNonNegInt(variant.wholesalePriceTzs)
    : overrideWholesale ?? asNonNegInt(product.wholesalePriceTzs);

  const baseWholesale =
    rawWholesale !== undefined && rawWholesale > 0 ? rawWholesale : baseSell;

  const baseCost = variant
    ? Math.max(0, Math.round(Number(variant.costTzs ?? product.purchaseCostTzs ?? 0)))
    : overrideCost ?? Math.max(0, Math.round(Number(product.purchaseCostTzs ?? 0)));

  const hasWholesaleDiscount = baseWholesale > 0 && baseWholesale < baseSell;
  const autoWholesaleTriggered =
    requestedTier !== 'WHOLESALE' &&
    minWholesaleQty > 0 &&
    safeQty >= minWholesaleQty &&
    hasWholesaleDiscount;

  const appliedTier: PriceTier =
    requestedTier === 'WHOLESALE' || autoWholesaleTriggered ? 'WHOLESALE' : 'RETAIL';

  const unitPriceTzs = appliedTier === 'WHOLESALE' ? baseWholesale : baseSell;

  return {
    purchaseCostTzs: baseCost,
    sellingPriceTzs: baseSell,
    wholesalePriceTzs: baseWholesale,
    unitPriceTzs,
    appliedTier,
    hasBranchOverride,
    hasWholesaleDiscount,
    autoWholesaleTriggered,
    minWholesaleQty,
  };
}

/**
 * Strips internal cost and staff audit metadata before returning branch price
 * overrides to public storefront endpoints.
 */
export function sanitizePublicBranchPrices(
  branchPrices?: Record<string, BranchPriceOverride> | null
): Record<string, PublicBranchPriceOverride> | undefined {
  if (!branchPrices || typeof branchPrices !== 'object') return undefined;
  const out: Record<string, PublicBranchPriceOverride> = {};
  let hasAny = false;
  for (const [bId, entry] of Object.entries(branchPrices)) {
    if (!entry || typeof entry !== 'object') continue;
    const sell = asNonNegInt(entry.sellingPriceTzs);
    const wholesale = asNonNegInt(entry.wholesalePriceTzs);
    if (sell === undefined && wholesale === undefined) continue;
    out[bId] = {
      ...(sell !== undefined ? { sellingPriceTzs: sell } : {}),
      ...(wholesale !== undefined ? { wholesalePriceTzs: wholesale } : {}),
      ...(typeof entry.updatedAt === 'string' && entry.updatedAt ? { updatedAt: entry.updatedAt } : {}),
    };
    hasAny = true;
  }
  return hasAny ? out : undefined;
}
