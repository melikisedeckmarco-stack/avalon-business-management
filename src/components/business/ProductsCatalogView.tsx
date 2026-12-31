import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Camera,
  Check,
  CheckSquare,
  Download,
  Edit3,
  FileSpreadsheet,
  FolderPlus,
  Globe,
  HelpCircle,
  Image as ImageIcon,
  Layers,
  Link2,
  Lock,
  MapPin,
  PackagePlus,
  RefreshCw,
  RotateCcw,
  ScanBarcode,
  Search,
  ShieldCheck,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  Business,
  BusinessAppState,
  BusinessBranch,
  Product,
  ProductModifier,
  ProductVariant,
} from '../../businessTypes.ts';
import { useLanguage } from '../../i18n';
import type { UserAccount } from '../../types.ts';
import { formatTzs } from '../../utils/formatters.ts';
import { compressProductImageSource } from '../../utils/imageCompression.ts';
import { exportGenericCsv } from '../../utils/storage.ts';
import { resolveEffectiveProductPrices } from '../../utils/pricing.ts';
import { SuccessNoticeBanner } from '../SuccessNoticeBanner';
import { ConfirmDeleteModal } from '../ConfirmDeleteModal';
import { CameraBarcodeModal } from './CameraBarcodeModal.tsx';

interface ProductsCatalogViewProps {
  user: UserAccount;
  business: Business;
  branches: BusinessBranch[];
  selectedBranchId: string;
  state: BusinessAppState;
  onCreateCategory: (payload: { businessId: string; name: string; colorHex: string }) => Promise<{ ok: boolean; error?: string }>;
  onDeleteCategory?: (categoryId: string) => Promise<{ ok: boolean; error?: string }>;
  onCreateProduct: (payload: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
  onUpdateProduct: (productId: string, payload: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
  onDeleteProduct?: (productId: string) => Promise<{ ok: boolean; error?: string }>;
  onBulkDeleteProducts?: (payload: {
    businessId: string;
    productIds: string[];
  }) => Promise<{ ok: boolean; deletedCount?: number; error?: string }>;
  onBulkUpdateProducts: (payload: {
    businessId: string;
    productIds: string[];
    priceAdjustmentPct?: number;
    minStockLevel?: number;
    archived?: boolean;
    categoryId?: string;
  }) => Promise<{ ok: boolean; updatedCount?: number; error?: string }>;
  onImportCsvProducts: (payload: {
    businessId: string;
    branchId?: string;
    rows: Array<{
      name: string;
      sku: string;
      barcode?: string;
      category?: string;
      purchaseCostTzs?: number;
      sellingPriceTzs: number;
      wholesalePriceTzs?: number;
      unitOfMeasure?: string;
      minStockLevel?: number;
      openingQty?: number;
      expiryDate?: string | null;
      expiryAlertDays?: number;
    }>;
  }) => Promise<{ ok: boolean; importedCount?: number; error?: string }>;
  onSaveBranchPrice?: (
    productId: string,
    payload: {
      branchId: string;
      purchaseCostTzs?: number | null;
      sellingPriceTzs?: number | null;
      wholesalePriceTzs?: number | null;
      reset?: boolean;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  onAiAutoCatalog?: (payload: {
    businessId: string;
    branchId: string;
    customTopic?: string;
    catalogMode?: 'RETAIL' | 'WHOLESALE' | 'BOTH';
  }) => Promise<{
    ok: boolean;
    addedCategories?: number;
    addedProducts?: number;
    businessName?: string;
    error?: string;
  }>;
  authFetch?: (url: string, init?: RequestInit) => Promise<Response>;
}

type CatalogSector = 'PHARMACY' | 'HARDWARE' | 'ELECTRICAL' | 'STATIONERY' | 'SALON' | 'GROCERY';

const SECTOR_DEFAULT_TOPIC: Record<CatalogSector, string> = {
  PHARMACY: 'DLDM and pharmacy goods (Madawa ya Binadamu)',
  HARDWARE: 'Hardware na vifaa vya ujenzi na mabomba',
  ELECTRICAL: 'Vifaa vya umeme, nyaya na taa LED',
  STATIONERY: 'Stationery na vifaa vya ofisi na shule',
  SALON: 'Saluni, vipodozi na huduma za nywele',
  GROCERY: 'Duka la vyakula, nafaka na supermarket',
};

function detectCatalogSector(rawText: string): CatalogSector | null {
  const s = (rawText || '').toLowerCase();
  if (!s.trim()) return null;
  if (/pharmacy|dldm|dawa|afya|hospital|dispensary|medical|clinic|drug/i.test(s)) return 'PHARMACY';
  if (/electrical|electric|umeme|solar|cable|wiring/i.test(s)) return 'ELECTRICAL';
  if (/hardware|ujenzi|vyuma|mabomba|building|cement|saruji/i.test(s)) return 'HARDWARE';
  if (/stationery|vitabu|kalamu|ofisi|printing/i.test(s)) return 'STATIONERY';
  if (/salon|saluni|vipodozi|nywele|cosmetics|beauty/i.test(s)) return 'SALON';
  if (/grocery|vyakula|nafaka|supermarket|fmcg|duka la chakula/i.test(s)) return 'GROCERY';
  return null;
}

function getDefaultTopicForBusiness(biz: Pick<Business, 'industry' | 'name'>): string {
  const sector = detectCatalogSector(`${biz.industry || ''} ${biz.name || ''}`);
  return sector ? SECTOR_DEFAULT_TOPIC[sector] : '';
}

const SAMPLE_CSV = `name,sku,barcode,category,purchaseCostTzs,sellingPriceTzs,wholesalePriceTzs,unitOfMeasure,minStockLevel,openingQty,expiryDate,expiryAlertDays
Zinc Sulfate 20mg Blister,DLDM-ZNC-20,620100009101,Essential Medicines,1500,2500,2100,Pack,15,40,2027-06-30,30
Hand Sanitizer 500ml,DLDM-SAN-500,620100009102,OTC & First Aid,4500,7500,6500,Bottle,10,24,,30`;

export const ProductsCatalogView: React.FC<ProductsCatalogViewProps> = ({
  user,
  business,
  branches,
  selectedBranchId,
  state,
  onCreateCategory,
  onDeleteCategory,
  onCreateProduct,
  onUpdateProduct,
  onDeleteProduct,
  onBulkDeleteProducts,
  onBulkUpdateProducts,
  onImportCsvProducts,
  onSaveBranchPrice,
  onAiAutoCatalog,
  authFetch,
}) => {
  const { t } = useLanguage();
  const canManage =
    user.role === 'OWNER' ||
    user.role === 'BUSINESS_MANAGER' ||
    Boolean(user.permissions?.canManageProducts);
  const canViewCost =
    user.role === 'OWNER' ||
    user.role === 'AUDITOR' ||
    user.role === 'BUSINESS_MANAGER' ||
    Boolean(user.permissions?.canViewCostAndProfit);

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<string>('ALL');
  const [showArchived, setShowArchived] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [productToDelete, setProductToDelete] = useState<Product | null>(null);
  const [isDeletingProduct, setIsDeletingProduct] = useState(false);
  const [confirmBulkDeleteOpen, setConfirmBulkDeleteOpen] = useState(false);
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  // Category quick modal
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [catName, setCatName] = useState('');
  const [catColor, setCatColor] = useState('#1849ab');

  // Product Create / Edit modal
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [showProductModal, setShowProductModal] = useState(false);
  const [pName, setPName] = useState('');
  const [pSku, setPSku] = useState('');
  const [pBarcode, setPBarcode] = useState('');
  const [pCatId, setPCatId] = useState('');
  const [pSubcat, setPSubcat] = useState('');
  const [pCost, setPCost] = useState('0');
  const [pPrice, setPPrice] = useState('0');
  const [pWholesale, setPWholesale] = useState('0');
  const [pMinWholesaleQty, setPMinWholesaleQty] = useState('');
  const [pUom, setPUom] = useState('Unit');
  const [pTaxable, setPTaxable] = useState(business.defaultTaxRatePct > 0);
  const [pTaxRate, setPTaxRate] = useState(String(business.defaultTaxRatePct));
  const [pTrackStock, setPTrackStock] = useState(true);
  const [pMinStock, setPMinStock] = useState('5');
  const [pExpiryDate, setPExpiryDate] = useState('');
  const [pExpiryAlertDays, setPExpiryAlertDays] = useState('30');
  const [pStaffCommPct, setPStaffCommPct] = useState('0');
  const [pSupplierId, setPSupplierId] = useState('');
  const [pOpeningBranchId, setPOpeningBranchId] = useState(branches[0]?.id || '');
  const [pOpeningQty, setPOpeningQty] = useState('0');
  const [pStockBranchId, setPStockBranchId] = useState(branches[0]?.id || '');
  const [pCurrentStockQty, setPCurrentStockQty] = useState('0');
  const [pStockEditReason, setPStockEditReason] = useState('');
  const [pVariants, setPVariants] = useState<ProductVariant[]>([]);
  const [pModifiers, setPModifiers] = useState<ProductModifier[]>([]);
  const [pImageUrl, setPImageUrl] = useState('');
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoSearching, setPhotoSearching] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [photoSizeLabel, setPhotoSizeLabel] = useState<string | null>(null);
  const [photoCandidates, setPhotoCandidates] = useState<
    Array<{ thumbUrl: string; title: string; source: string }>
  >([]);
  const [showPhotoUrlInput, setShowPhotoUrlInput] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Bulk Edit modal
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkPricePct, setBulkPricePct] = useState('');
  const [bulkMinStock, setBulkMinStock] = useState('');
  const [bulkCategoryId, setBulkCategoryId] = useState('');
  const [bulkArchiveState, setBulkArchiveState] = useState<'KEEP' | 'ARCHIVE' | 'UNARCHIVE'>('KEEP');

  // CSV Import modal
  const [showCsvModal, setShowCsvModal] = useState(false);
  const [csvText, setCsvText] = useState(SAMPLE_CSV);
  const [csvBranchId, setCsvBranchId] = useState(branches[0]?.id || '');
  const [isAiGeneratingCatalog, setIsAiGeneratingCatalog] = useState(false);
  const [showAiModal, setShowAiModal] = useState(false);
  const [aiTopic, setAiTopic] = useState(() => getDefaultTopicForBusiness(business));
  const [aiCatalogMode, setAiCatalogMode] = useState<'RETAIL' | 'WHOLESALE' | 'BOTH'>('BOTH');
  const [aiTargetBusinessId, setAiTargetBusinessId] = useState<string>(business.id);
  const [aiTargetBranchId, setAiTargetBranchId] = useState<string>(
    selectedBranchId !== 'ALL' ? selectedBranchId : branches[0]?.id || ''
  );
  const [scannerMode, setScannerMode] = useState<'SEARCH' | 'FORM' | null>(null);

  // Reset AI modal target store, branch, and topic whenever the active business changes
  // so a previous store's preset (e.g. Stationery) never leaks into another store (e.g. DLDM).
  useEffect(() => {
    setAiTargetBusinessId(business.id);
    setAiTargetBranchId(
      selectedBranchId !== 'ALL' && branches.some((b) => b.id === selectedBranchId)
        ? selectedBranchId
        : branches[0]?.id || ''
    );
    setAiTopic(getDefaultTopicForBusiness(business));
  }, [business.id, business.industry, business.name, branches, selectedBranchId]);

  const aiTargetBusiness = useMemo(
    () => state.businesses.find((b) => b.id === aiTargetBusinessId) || business,
    [state.businesses, aiTargetBusinessId, business]
  );

  const aiTargetBranches = useMemo(
    () => state.branches.filter((b) => b.businessId === aiTargetBusiness.id),
    [state.branches, aiTargetBusiness.id]
  );

  const aiTopicSector = useMemo(() => detectCatalogSector(aiTopic), [aiTopic]);
  const aiTargetSector = useMemo(
    () => detectCatalogSector(`${aiTargetBusiness.industry || ''} ${aiTargetBusiness.name || ''}`),
    [aiTargetBusiness.industry, aiTargetBusiness.name]
  );
  const aiSuggestedBusiness = useMemo(() => {
    if (user.role !== 'OWNER' || !aiTopicSector || aiTopicSector === aiTargetSector) return null;
    return (
      state.businesses.find(
        (b) =>
          b.id !== aiTargetBusiness.id &&
          detectCatalogSector(`${b.industry || ''} ${b.name || ''}`) === aiTopicSector
      ) || null
    );
  }, [user.role, state.businesses, aiTopicSector, aiTargetSector, aiTargetBusiness.id]);

  // Quick inline price edit state
  const [inlineEditId, setInlineEditId] = useState<string | null>(null);
  const [inlineScope, setInlineScope] = useState<'DEFAULT' | 'BRANCH'>('DEFAULT');
  const [inlineCost, setInlineCost] = useState('');
  const [inlineSell, setInlineSell] = useState('');
  const [inlineWholesale, setInlineWholesale] = useState('');
  const [inlineUom, setInlineUom] = useState('');
  const [inlineSaving, setInlineSaving] = useState(false);

  // Branch/Location price override modal
  const [branchPriceProduct, setBranchPriceProduct] = useState<Product | null>(null);
  const [bpBranchId, setBpBranchId] = useState<string>('');
  const [bpCost, setBpCost] = useState('');
  const [bpSell, setBpSell] = useState('');
  const [bpWholesale, setBpWholesale] = useState('');
  const [bpSaving, setBpSaving] = useState(false);

  const startInlineEdit = (prod: Product) => {
    const useBranch = selectedBranchId !== 'ALL' && Boolean(onSaveBranchPrice);
    const resolved = resolveEffectiveProductPrices(
      prod,
      useBranch ? selectedBranchId : undefined
    );
    setInlineEditId(prod.id);
    setInlineScope(useBranch && resolved.hasBranchOverride ? 'BRANCH' : 'DEFAULT');
    setInlineCost(String(resolved.purchaseCostTzs));
    setInlineSell(String(resolved.sellingPriceTzs));
    setInlineWholesale(String(resolved.wholesalePriceTzs));
    setInlineUom(prod.unitOfMeasure);
  };

  const handleSaveInlinePrice = async (prod: Product) => {
    if (inlineSaving) return;
    const sell = Number(inlineSell);
    const ws = Number(inlineWholesale);
    const cost = Number(inlineCost);
    if (!Number.isFinite(sell) || sell < 0 || !Number.isFinite(ws) || ws < 0 || (canViewCost && (!Number.isFinite(cost) || cost < 0))) {
      setFeedback({ type: 'err', text: 'Weka bei sahihi zisizo chini ya 0.' });
      return;
    }
    setInlineSaving(true);
    setFeedback(null);
    try {
      if (inlineScope === 'BRANCH' && selectedBranchId !== 'ALL' && onSaveBranchPrice) {
        const res = await onSaveBranchPrice(prod.id, {
          branchId: selectedBranchId,
          sellingPriceTzs: Math.round(sell),
          wholesalePriceTzs: Math.round(ws),
          ...(canViewCost ? { purchaseCostTzs: Math.round(cost) } : {}),
        });
        if (!res.ok) {
          setFeedback({ type: 'err', text: res.error || 'Imeshindwa kuhifadhi bei ya tawi.' });
          return;
        }
        const brName = branches.find((b) => b.id === selectedBranchId)?.name || 'tawi';
        setFeedback({
          type: 'ok',
          text: `Bei ya "${prod.name}" kwa ${brName} imesasishwa (${formatTzs(Math.round(sell))} rejareja / ${formatTzs(Math.round(ws))} jumla).`,
        });
      } else {
        const res = await onUpdateProduct(prod.id, {
          sellingPriceTzs: Math.round(sell),
          wholesalePriceTzs: Math.round(ws),
          ...(canViewCost ? { purchaseCostTzs: Math.round(cost) } : {}),
          unitOfMeasure: inlineUom.trim() || prod.unitOfMeasure,
        });
        if (!res.ok) {
          setFeedback({ type: 'err', text: res.error || 'Imeshindwa kuhifadhi bei.' });
          return;
        }
        setFeedback({
          type: 'ok',
          text: `Bei ya "${prod.name}" imesasishwa (${formatTzs(Math.round(sell))} rejareja / ${formatTzs(Math.round(ws))} jumla).`,
        });
      }
      setInlineEditId(null);
    } finally {
      setInlineSaving(false);
    }
  };

  const openBranchPriceModal = (prod: Product) => {
    const initBr =
      selectedBranchId !== 'ALL' && branches.some((b) => b.id === selectedBranchId)
        ? selectedBranchId
        : branches[0]?.id || '';
    const ov = prod.branchPrices?.[initBr];
    setBranchPriceProduct(prod);
    setBpBranchId(initBr);
    setBpCost(ov?.purchaseCostTzs !== undefined ? String(ov.purchaseCostTzs) : '');
    setBpSell(ov?.sellingPriceTzs !== undefined ? String(ov.sellingPriceTzs) : '');
    setBpWholesale(ov?.wholesalePriceTzs !== undefined ? String(ov.wholesalePriceTzs) : '');
    setModalError(null);
  };

  const handleBranchPriceBranchChange = (nextBrId: string) => {
    setBpBranchId(nextBrId);
    if (!branchPriceProduct) return;
    const ov = branchPriceProduct.branchPrices?.[nextBrId];
    setBpCost(ov?.purchaseCostTzs !== undefined ? String(ov.purchaseCostTzs) : '');
    setBpSell(ov?.sellingPriceTzs !== undefined ? String(ov.sellingPriceTzs) : '');
    setBpWholesale(ov?.wholesalePriceTzs !== undefined ? String(ov.wholesalePriceTzs) : '');
  };

  const handleSaveBranchPriceModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchPriceProduct || !onSaveBranchPrice || !bpBranchId || bpSaving) return;
    setBpSaving(true);
    setModalError(null);
    try {
      const payload: {
        branchId: string;
        purchaseCostTzs?: number | null;
        sellingPriceTzs?: number | null;
        wholesalePriceTzs?: number | null;
      } = { branchId: bpBranchId };
      if (bpSell.trim() !== '') payload.sellingPriceTzs = Math.max(0, Math.round(Number(bpSell)));
      if (bpWholesale.trim() !== '') payload.wholesalePriceTzs = Math.max(0, Math.round(Number(bpWholesale)));
      if (canViewCost && bpCost.trim() !== '') payload.purchaseCostTzs = Math.max(0, Math.round(Number(bpCost)));
      const res = await onSaveBranchPrice(branchPriceProduct.id, payload);
      if (!res.ok) {
        setModalError(res.error || 'Imeshindwa kuhifadhi bei ya tawi.');
        return;
      }
      const brName = branches.find((b) => b.id === bpBranchId)?.name || 'tawi';
      setFeedback({
        type: 'ok',
        text: `Bei maalum ya "${branchPriceProduct.name}" kwa ${brName} imehifadhiwa na kurekodiwa kwenye kumbukumbu.`,
      });
      setBranchPriceProduct(null);
    } finally {
      setBpSaving(false);
    }
  };

  const handleResetBranchPriceModal = async () => {
    if (!branchPriceProduct || !onSaveBranchPrice || !bpBranchId || bpSaving) return;
    setBpSaving(true);
    setModalError(null);
    try {
      const res = await onSaveBranchPrice(branchPriceProduct.id, {
        branchId: bpBranchId,
        reset: true,
      });
      if (!res.ok) {
        setModalError(res.error || 'Imeshindwa kurejesha bei ya kawaida.');
        return;
      }
      const brName = branches.find((b) => b.id === bpBranchId)?.name || 'tawi';
      setFeedback({
        type: 'ok',
        text: `"${branchPriceProduct.name}" kwenye ${brName} imerejeshwa kutumia bei ya kawaida ya biashara.`,
      });
      setBranchPriceProduct(null);
    } finally {
      setBpSaving(false);
    }
  };

  const handleAiAutoCatalogSubmit = async (customTopic?: string) => {
    if (!onAiAutoCatalog) return;
    setIsAiGeneratingCatalog(true);
    setFeedback(null);
    const topicToUse = (customTopic !== undefined ? customTopic : aiTopic).trim();
    const targetBizId = user.role === 'OWNER' ? aiTargetBusiness.id : business.id;
    const validBranchId =
      aiTargetBranchId === 'ALL_BRANCHES' && aiTargetBranches.length > 1
        ? 'ALL_BRANCHES'
        : aiTargetBranches.some((b) => b.id === aiTargetBranchId)
        ? aiTargetBranchId
        : aiTargetBranches[0]?.id || '';
    try {
      const res = await onAiAutoCatalog({
        businessId: targetBizId,
        branchId: validBranchId,
        customTopic: topicToUse || undefined,
        catalogMode: aiCatalogMode,
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Imeshindwa kuzalisha katalogi ya AI.' });
        return;
      }
      setShowAiModal(false);
      const modeText =
        aiCatalogMode === 'RETAIL'
          ? 'Rejareja'
          : aiCatalogMode === 'WHOLESALE'
          ? 'Jumla'
          : 'Rejareja + Pakiti za Jumla';
      const targetName = res.businessName || aiTargetBusiness.name;
      setFeedback({
        type: 'ok',
        text: `SUCCESSFUL: AI imejaza makundi ${res.addedCategories ?? 0} na bidhaa ${res.addedProducts ?? 0} (${modeText}) kwa ${targetName}${topicToUse ? ` (${topicToUse})` : ''}!`,
      });
    } catch {
      setFeedback({ type: 'err', text: 'Hitilafu ya mtandao wakati wa kuzalisha katalogi ya AI.' });
    } finally {
      setIsAiGeneratingCatalog(false);
    }
  };

  const bizCategories = useMemo(
    () => state.categories.filter((c) => c.businessId === business.id && !c.archived),
    [state.categories, business.id]
  );

  const bizSuppliers = useMemo(
    () => state.suppliers.filter((s) => s.businessId === business.id && s.active),
    [state.suppliers, business.id]
  );

  const bizProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.products.filter((p) => {
      if (p.businessId !== business.id) return false;
      if (!showArchived && p.archived) return false;
      if (catFilter !== 'ALL' && p.categoryId !== catFilter) return false;
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.sku.toLowerCase().includes(q) &&
        !p.barcode.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [state.products, business.id, showArchived, catFilter, search]);

  const catNameById = useMemo(
    () => new Map(bizCategories.map((c) => [c.id, c.name])),
    [bizCategories]
  );

  const getProductStockInScope = (prod: Product): number => {
    if (!prod.trackStock) return 0;
    return state.inventory
      .filter(
        (i) =>
          i.businessId === business.id &&
          i.productId === prod.id &&
          (selectedBranchId === 'ALL' || i.branchId === selectedBranchId)
      )
      .reduce((acc, i) => acc + i.quantityOnHand, 0);
  };

  const generateNextAvailableSku = useCallback(() => {
    const rawCode = (business.code || '').replace(/^BIZ-/i, '').trim();
    const prefix = rawCode.length > 0 ? rawCode.toUpperCase() : 'BIZ';
    const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const bizAllProducts = state.products.filter((p) => p.businessId === business.id);
    const existingSkus = new Set(
      bizAllProducts.map((p) => (p.sku || '').trim().toUpperCase())
    );

    let maxNum = 100;
    const skuPattern = new RegExp(`^${escapedPrefix}-(\\d+)$`, 'i');
    for (const p of bizAllProducts) {
      const match = (p.sku || '').trim().match(skuPattern);
      if (match) {
        const n = parseInt(match[1], 10);
        if (!isNaN(n) && n > maxNum) {
          maxNum = n;
        }
      }
    }
    let candidate = maxNum + 1;
    while (existingSkus.has(`${prefix}-${candidate}`.toUpperCase())) {
      candidate++;
    }
    return `${prefix}-${candidate}`;
  }, [business.code, business.id, state.products]);

  const openCreateModal = () => {
    setEditingProduct(null);
    setModalError(null);
    setPName('');
    setPSku(generateNextAvailableSku());
    setPBarcode('');
    setPCatId(bizCategories[0]?.id || '');
    setPSubcat('');
    setPCost('0');
    setPPrice('0');
    setPWholesale('0');
    setPMinWholesaleQty('');
    setPUom('Unit');
    setPTaxable(business.defaultTaxRatePct > 0);
    setPTaxRate(String(business.defaultTaxRatePct));
    setPTrackStock(true);
    setPMinStock('5');
    setPExpiryDate('');
    setPExpiryAlertDays('30');
    setPStaffCommPct('0');
    setPSupplierId(bizSuppliers[0]?.id || '');
    setPOpeningBranchId(
      selectedBranchId !== 'ALL' ? selectedBranchId : branches[0]?.id || ''
    );
    setPOpeningQty('0');
    setPVariants([]);
    setPModifiers([]);
    setPImageUrl('');
    setPhotoError(null);
    setPhotoSizeLabel(null);
    setPhotoCandidates([]);
    setShowPhotoUrlInput(false);
    setShowProductModal(true);
  };

  const openEditModal = (prod: Product) => {
    setEditingProduct(prod);
    setModalError(null);
    setPName(prod.name);
    setPSku(prod.sku);
    setPBarcode(prod.barcode);
    setPCatId(prod.categoryId);
    setPSubcat(prod.subcategory);
    setPCost(String(prod.purchaseCostTzs));
    setPPrice(String(prod.sellingPriceTzs));
    setPWholesale(String(prod.wholesalePriceTzs));
    setPMinWholesaleQty(prod.minWholesaleQty && prod.minWholesaleQty > 0 ? String(prod.minWholesaleQty) : '');
    setPUom(prod.unitOfMeasure);
    setPTaxable(prod.taxable);
    setPTaxRate(String(prod.taxRatePct));
    setPTrackStock(prod.trackStock);
    setPMinStock(String(prod.minStockLevel));
    setPExpiryDate(prod.expiryDate || '');
    setPExpiryAlertDays(String(prod.expiryAlertDays ?? 30));
    setPStaffCommPct(String(prod.staffCommissionPct ?? 0));
    setPSupplierId(prod.preferredSupplierId || '');
    setPVariants(prod.variants);
    setPModifiers(prod.modifiers);
    setPImageUrl(prod.imageUrl || '');
    setPhotoError(null);
    setPhotoSizeLabel(null);
    setPhotoCandidates([]);
    setShowPhotoUrlInput(false);
    const initBranchId = selectedBranchId !== 'ALL' ? selectedBranchId : branches[0]?.id || '';
    setPStockBranchId(initBranchId);
    const curTotalQty = state.inventory
      .filter((i) => i.branchId === initBranchId && i.productId === prod.id)
      .reduce((sum, i) => sum + i.quantityOnHand, 0);
    setPCurrentStockQty(String(Number(curTotalQty.toFixed(4))));
    setPStockEditReason('');
    setShowProductModal(true);
  };

  const uploadCompressedDataUrl = async (dataUrl: string, byteLength: number) => {
    if (!authFetch) {
      setPImageUrl(dataUrl);
      setPhotoSizeLabel(`${Math.max(1, Math.round(byteLength / 1024))} KB`);
      return;
    }
    const resp = await authFetch('/api/business/products/upload-photo', {
      method: 'POST',
      body: JSON.stringify({
        dataUrl,
        productName: pName.trim() || pSku.trim() || 'product',
      }),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      imageUrl?: string;
      byteLength?: number;
      error?: string;
    };
    if (!resp.ok || !json.imageUrl) {
      throw new Error(json.error || t('Imeshindikana kupakia picha.', 'Could not upload photo.'));
    }
    setPImageUrl(json.imageUrl);
    const finalKb = Math.max(1, Math.round((json.byteLength || byteLength) / 1024));
    setPhotoSizeLabel(`${finalKb} KB`);
  };

  const handleProductPhotoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoError(null);
    setPhotoUploading(true);
    try {
      const compressed = await compressProductImageSource(file, {
        maxDimension: 640,
        targetMaxBytes: 95 * 1024,
      });
      await uploadCompressedDataUrl(compressed.dataUrl, compressed.byteLength);
    } catch (err) {
      setPhotoError(
        err instanceof Error ? err.message : t('Imeshindikana kuandaa picha.', 'Could not process image.')
      );
    } finally {
      setPhotoUploading(false);
    }
  };

  const handleSuggestOnlinePhotos = async () => {
    const q = pName.trim();
    if (q.length < 2) {
      setPhotoError(
        t('Andika kwanza jina la bidhaa ndipo utafute picha.', 'Enter the product name first to search photos.')
      );
      return;
    }
    if (!authFetch) {
      setPhotoError(t('Mtandao wa seva unahitajika kutafuta picha mtandaoni.', 'Online connection required.'));
      return;
    }
    setPhotoError(null);
    setPhotoSearching(true);
    try {
      const resp = await authFetch('/api/business/products/suggest-photos', {
        method: 'POST',
        body: JSON.stringify({ query: q, industry: business.industry }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        candidates?: Array<{ thumbUrl: string; title: string; source: string }>;
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(json.error || t('Imeshindikana kutafuta picha.', 'Photo search failed.'));
      }
      const list = Array.isArray(json.candidates) ? json.candidates : [];
      setPhotoCandidates(list);
      if (list.length === 0) {
        setPhotoError(
          t(
            'Hatukupata picha ya moja kwa moja kwa jina hilo — tafadhali piga picha kwa kamera au chagua kutoka simu.',
            'No matching online image found — please capture with camera or upload a photo.'
          )
        );
      }
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : t('Imeshindikana kutafuta picha.', 'Photo search failed.'));
    } finally {
      setPhotoSearching(false);
    }
  };

  const handlePickSuggestedPhoto = async (thumbUrl: string) => {
    if (!authFetch) return;
    setPhotoError(null);
    setPhotoUploading(true);
    try {
      const fetchResp = await authFetch('/api/business/products/import-photo', {
        method: 'POST',
        body: JSON.stringify({ url: thumbUrl }),
      });
      const fetched = (await fetchResp.json().catch(() => ({}))) as {
        dataUrl?: string;
        error?: string;
      };
      if (!fetchResp.ok || !fetched.dataUrl) {
        throw new Error(fetched.error || t('Imeshindikana kuleta picha hiyo.', 'Could not import selected photo.'));
      }
      const compressed = await compressProductImageSource(fetched.dataUrl, {
        maxDimension: 640,
        targetMaxBytes: 95 * 1024,
      });
      await uploadCompressedDataUrl(compressed.dataUrl, compressed.byteLength);
      setPhotoCandidates([]);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : t('Imeshindikana kuleta picha.', 'Could not import photo.'));
    } finally {
      setPhotoUploading(false);
    }
  };

  const handleStockBranchChange = (branchId: string) => {
    setPStockBranchId(branchId);
    if (editingProduct) {
      const curTotalQty = state.inventory
        .filter((i) => i.branchId === branchId && i.productId === editingProduct.id)
        .reduce((sum, i) => sum + i.quantityOnHand, 0);
      setPCurrentStockQty(String(Number(curTotalQty.toFixed(4))));
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setModalError(null);
    setFeedback(null);
    const isOwner = user.role === 'OWNER';
    const safeCost = Number(pCost || 0);
    const safePrice = Number(pPrice || 0);
    const safeWholesale = Number(pWholesale || pPrice || 0);
    const safeMinStock = Number(pMinStock || 0);
    if (!Number.isFinite(safeCost) || !Number.isFinite(safePrice) || !Number.isFinite(safeWholesale) || !Number.isFinite(safeMinStock)) {
      setSubmitting(false);
      setModalError('Weka tarakimu sahihi kwa bei, gharama, na kiwango cha chini cha stoo.');
      return;
    }

    const payload: Record<string, unknown> = {
      businessId: business.id,
      name: pName.trim(),
      sku: pSku.trim(),
      barcode: pBarcode.trim() || pSku.trim(),
      imageUrl: pImageUrl.trim(),
      categoryId: pCatId,
      subcategory: pSubcat.trim(),
      purchaseCostTzs: safeCost,
      sellingPriceTzs: safePrice,
      wholesalePriceTzs: safeWholesale,
      minWholesaleQty:
        pMinWholesaleQty.trim() !== '' && Number.isFinite(Number(pMinWholesaleQty)) && Number(pMinWholesaleQty) > 0
          ? Math.round(Number(pMinWholesaleQty))
          : 0,
      unitOfMeasure: pUom.trim() || 'Unit',
      taxable: pTaxable,
      taxRatePct: pTaxable && Number.isFinite(Number(pTaxRate)) ? Number(pTaxRate || 0) : 0,
      trackStock: pTrackStock,
      minStockLevel: safeMinStock,
      expiryDate: pExpiryDate.trim() || null,
      expiryAlertDays: Number.isFinite(Number(pExpiryAlertDays))
        ? Math.max(1, Math.min(365, Math.floor(Number(pExpiryAlertDays || 30))))
        : 30,
      staffCommissionPct: Number.isFinite(Number(pStaffCommPct))
        ? Math.max(0, Math.min(80, Math.round(Number(pStaffCommPct))))
        : 0,
      preferredSupplierId: pSupplierId || null,
      variants: pVariants,
      modifiers: pModifiers,
      openingBranchId: !editingProduct ? pOpeningBranchId : undefined,
      openingQty: !editingProduct && Number.isFinite(Number(pOpeningQty)) ? Number(pOpeningQty || 0) : undefined,
    };

    if (editingProduct && pTrackStock && isOwner && pCurrentStockQty.trim() !== '') {
      const parsedQty = Number(pCurrentStockQty);
      if (!Number.isFinite(parsedQty) || parsedQty < 0) {
        setSubmitting(false);
        setModalError('Kiasi cha stoo lazima kiwe namba sahihi (>= 0).');
        return;
      }
      payload.targetStockQty = parsedQty;
      payload.stockBranchId = pStockBranchId;
      if (pStockEditReason.trim()) {
        payload.stockEditReason = pStockEditReason.trim();
      }
    }

    try {
      const res = editingProduct
        ? await onUpdateProduct(editingProduct.id, payload)
        : await onCreateProduct(payload);

      if (!res.ok) {
        setModalError(res.error || 'Imeshindikana kuhifadhi bidhaa.');
        return;
      }
      setShowProductModal(false);
      setFeedback({
        type: 'ok',
        text: editingProduct
          ? t(`Bidhaa "${pName}" imesasishwa kikamilifu.`, `Product "${pName}" updated successfully.`)
          : t(`Bidhaa mpya "${pName}" imeongezwa kikamilifu.`, `New product "${pName}" added successfully.`),
      });
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleArchive = async (prod: Product) => {
    setFeedback(null);
    const res = await onUpdateProduct(prod.id, { archived: !prod.archived });
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.error || 'Failed to update status.' });
    } else {
      setFeedback({
        type: 'ok',
        text: prod.archived
          ? t(`Bidhaa "${prod.name}" imerejeshwa iwe hai. Sasa inaonekana kwenye mauzo ya POS na stoo!`, `Product "${prod.name}" restored to active. Now visible in POS and inventory!`)
          : t(`Bidhaa "${prod.name}" imehifadhiwa kwenye kumbukumbu (Archived).`, `Product "${prod.name}" archived.`),
      });
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName.trim() || submitting) return;
    setSubmitting(true);
    try {
      const res = await onCreateCategory({
        businessId: business.id,
        name: catName.trim(),
        colorHex: catColor,
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Failed to add category.' });
        return;
      }
      const addedName = catName.trim();
      setCatName('');
      setShowCategoryModal(false);
      setFeedback({
        type: 'ok',
        text: t(`Kundi jipya "${addedName}" limeongezwa kikamilifu.`, `Category "${addedName}" added successfully.`),
      });
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteCategoryClick = async (categoryId: string, categoryName: string) => {
    if (!onDeleteCategory) return;
    setFeedback(null);
    const res = await onDeleteCategory(categoryId);
    setConfirmDeleteCatId(null);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.error || t('Imeshindikana kufuta kundi.', 'Could not delete category.'),
      });
      return;
    }
    if (catFilter === categoryId) setCatFilter('ALL');
    setFeedback({
      type: 'ok',
      text: t(`Kundi "${categoryName}" limefutwa.`, `Category "${categoryName}" deleted.`),
    });
  };

  const handleDeleteProductConfirm = async (prod: Product) => {
    if (!onDeleteProduct) return;
    setIsDeletingProduct(true);
    setFeedback(null);
    const res = await onDeleteProduct(prod.id);
    setIsDeletingProduct(false);
    setProductToDelete(null);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.error || t('Imeshindikana kufuta bidhaa.', 'Could not delete product.'),
      });
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setSelectedIds((prev) => prev.filter((id) => id !== prod.id));
    setFeedback({
      type: 'ok',
      text: t(`Bidhaa "${prod.name}" imefutwa kabisa kwenye mfumo na SKU (${prod.sku}) ipo huru.`, `Product "${prod.name}" permanently deleted and SKU (${prod.sku}) released.`),
    });
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBulkDeleteProductsConfirm = async () => {
    if (user.role !== 'OWNER' || !onBulkDeleteProducts || selectedIds.length === 0) return;
    setIsDeletingProduct(true);
    setFeedback(null);
    const count = selectedIds.length;
    const res = await onBulkDeleteProducts({
      businessId: business.id,
      productIds: selectedIds,
    });
    setIsDeletingProduct(false);
    setConfirmBulkDeleteOpen(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.error || t('Imeshindikana kufuta bidhaa zilizochaguliwa.', 'Could not delete selected products.'),
      });
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setSelectedIds([]);
    setFeedback({
      type: 'ok',
      text: t(
        `Bidhaa ${res.deletedCount ?? count} zimefutwa kabisa kwenye mfumo.`,
        `Permanently deleted ${res.deletedCount ?? count} product(s).`
      ),
    });
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      const payload: Parameters<typeof onBulkUpdateProducts>[0] = {
        businessId: business.id,
        productIds: selectedIds,
      };
      if (bulkPricePct.trim() !== '') payload.priceAdjustmentPct = Number(bulkPricePct);
      if (bulkMinStock.trim() !== '') payload.minStockLevel = Number(bulkMinStock);
      if (bulkCategoryId) payload.categoryId = bulkCategoryId;
      if (bulkArchiveState === 'ARCHIVE') payload.archived = true;
      if (bulkArchiveState === 'UNARCHIVE') payload.archived = false;

      const res = await onBulkUpdateProducts(payload);
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Bulk update failed.' });
        return;
      }
      setShowBulkModal(false);
      setSelectedIds([]);
      setBulkPricePct('');
      setBulkMinStock('');
      setBulkCategoryId('');
      setBulkArchiveState('KEEP');
      setFeedback({
        type: 'ok',
        text: `Bulk updated ${res.updatedCount ?? selectedIds.length} product(s).`,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const splitCsvLine = (line: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  };

  const safeCsvNum = (raw: string | undefined, fallback: number): number => {
    if (!raw) return fallback;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };

  const parseCsvRows = (raw: string) => {
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return [];
    const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
    const idx = (name: string) => headers.indexOf(name.toLowerCase());
    const out: Array<{
      name: string;
      sku: string;
      barcode?: string;
      category?: string;
      purchaseCostTzs?: number;
      sellingPriceTzs: number;
      wholesalePriceTzs?: number;
      unitOfMeasure?: string;
      minStockLevel?: number;
      openingQty?: number;
      expiryDate?: string | null;
      expiryAlertDays?: number;
    }> = [];

    for (let i = 1; i < lines.length; i++) {
      const cols = splitCsvLine(lines[i]);
      const name = cols[idx('name')] || '';
      const sku = cols[idx('sku')] || '';
      const sellingPriceTzs = safeCsvNum(cols[idx('sellingpricetzs')], 0);
      if (!name || !sku) continue;
      const rawExp = (cols[idx('expirydate')] || '').trim();
      out.push({
        name,
        sku,
        barcode: cols[idx('barcode')] || sku,
        category: cols[idx('category')] || 'General Stock',
        purchaseCostTzs: safeCsvNum(cols[idx('purchasecosttzs')], 0),
        sellingPriceTzs,
        wholesalePriceTzs: safeCsvNum(cols[idx('wholesalepricetzs')], sellingPriceTzs),
        unitOfMeasure: cols[idx('unitofmeasure')] || 'Unit',
        minStockLevel: safeCsvNum(cols[idx('minstocklevel')], 5),
        openingQty: safeCsvNum(cols[idx('openingqty')], 0),
        expiryDate: /^\d{4}-\d{2}-\d{2}$/.test(rawExp) ? rawExp : null,
        expiryAlertDays: safeCsvNum(cols[idx('expiryalertdays')], 30),
      });
    }
    return out;
  };

  const handleImportCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const rows = parseCsvRows(csvText);
    if (rows.length === 0) {
      setFeedback({ type: 'err', text: 'No valid CSV rows found. Include header + at least 1 product.' });
      return;
    }
    setSubmitting(true);
    try {
      const res = await onImportCsvProducts({
        businessId: business.id,
        branchId: csvBranchId || undefined,
        rows,
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'CSV import failed.' });
        return;
      }
      setShowCsvModal(false);
      setFeedback({
        type: 'ok',
        text: `Imported ${res.importedCount ?? 0} new product(s) from CSV.`,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportProductsCsv = () => {
    const headers = [
      'SKU',
      'Barcode',
      'Product Name',
      'Category',
      'UoM',
      ...(canViewCost ? ['Purchase Cost (TZS)'] : []),
      'Selling Price (TZS)',
      'Wholesale Price (TZS)',
      'Tax %',
      'Track Stock',
      'Min Stock Alert',
      'Stock In Scope',
      'Expiry Date',
      'Status',
    ];
    const rows = bizProducts.map((p) => [
      p.sku,
      p.barcode,
      p.name,
      catNameById.get(p.categoryId) || 'General',
      p.unitOfMeasure,
      ...(canViewCost ? [p.purchaseCostTzs] : []),
      p.sellingPriceTzs,
      p.wholesalePriceTzs,
      p.taxable ? p.taxRatePct : 0,
      p.trackStock ? 'Yes' : 'Service',
      p.minStockLevel,
      p.trackStock ? getProductStockInScope(p) : '-',
      p.expiryDate || '-',
      p.archived ? 'Archived' : 'Active',
    ]);
    exportGenericCsv(headers, rows, `${business.code.toLowerCase()}-products`);
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const allSelected =
    bizProducts.length > 0 && bizProducts.every((p) => selectedIds.includes(p.id));

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-royal-950">
            {t('Bidhaa na Makundi', 'Products & Categories')} · {business.name}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            {t(
              'Simamia bidhaa, bei ya kununua/kuuza/jumla, stoki ya mwanzo, makundi na ufutaji.',
              'Manage SKUs, barcodes, variants, wholesale pricing, deletions, and CSV imports.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportProductsCsv}
            className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </button>

          {canManage && (
            <>
              {onAiAutoCatalog && (
                <button
                  type="button"
                  onClick={() => {
                    setAiTargetBusinessId(business.id);
                    setAiTargetBranchId(
                      selectedBranchId !== 'ALL' && branches.some((b) => b.id === selectedBranchId)
                        ? selectedBranchId
                        : branches[0]?.id || ''
                    );
                    setAiTopic(getDefaultTopicForBusiness(business));
                    setShowAiModal(true);
                  }}
                  disabled={isAiGeneratingCatalog}
                  className="min-h-[44px] px-3.5 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 disabled:opacity-60 text-royal-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm transition-colors"
                >
                  <Sparkles className="w-4 h-4 text-royal-950 shrink-0" />
                  <span>
                    {isAiGeneratingCatalog
                      ? '🤖 AI Inajaza Bidhaa...'
                      : '🤖 Jaza AI Catalog (Deep)'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowCsvModal(true)}
                className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>Import CSV</span>
              </button>
              <button
                type="button"
                onClick={() => setShowCategoryModal(true)}
                className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <FolderPlus className="w-4 h-4" />
                <span>{t('Kundi Jipya', 'Category')}</span>
              </button>
              <button
                type="button"
                onClick={openCreateModal}
                className="min-h-[44px] px-4 rounded-xl bg-royal-900 hover:bg-royal-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <PackagePlus className="w-4 h-4 text-amber-400" />
                <span>{t('Ongeza Bidhaa', 'Add Product')}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {feedback && (
        feedback.type === 'ok' ? (
          <SuccessNoticeBanner
            title="SUCCESSFUL"
            subtitle={business.name}
            message={feedback.text}
            onDismiss={() => setFeedback(null)}
          />
        ) : (
          <div
            role="alert"
            className="px-4 py-3 rounded-xl border text-xs font-medium flex items-center justify-between bg-red-50 border-red-200 text-red-800"
          >
            <span>{feedback.text}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="p-1 cursor-pointer"
              aria-label="Dismiss notice"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )
      )}

      {/* Search, Category Filter & Bulk Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="flex flex-1 gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search product name, SKU, or barcode..."
                className="w-full h-11 pl-10 pr-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-royal-700"
              />
            </div>
            <button
              type="button"
              onClick={() => setScannerMode('SEARCH')}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-royal-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              title={t('Skana barcode kutafuta bidhaa', 'Scan barcode to search')}
            >
              <ScanBarcode className="w-4 h-4" />
              <span>{t('Skana', 'Scan')}</span>
            </button>
          </div>
          <select
            aria-label="Filter by category"
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            className="h-11 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800"
          >
            <option value="ALL">All Categories ({bizCategories.length})</option>
            {bizCategories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <label className="min-h-[44px] px-3 rounded-xl border border-slate-200 flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="w-4 h-4 accent-royal-900"
            />
            <span>Show Archived</span>
          </label>
        </div>

        {(() => {
          const trackedList = bizProducts.filter((p) => p.trackStock && !p.archived);
          if (trackedList.length === 0) return null;
          const inStockCount = trackedList.filter((p) => getProductStockInScope(p) > 0).length;
          const outCount = trackedList.length - inStockCount;
          const scopeLabel =
            selectedBranchId === 'ALL'
              ? t('Matawi Yote', 'All Branches')
              : branches.find((b) => b.id === selectedBranchId)?.name || selectedBranchId;
          return (
            <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-slate-500 font-medium">
                  {t('Hali ya Stoki', 'Stock Status')} ({scopeLabel}):
                </span>
                <span className="font-mono font-bold text-emerald-700 tabular-nums">
                  {inStockCount} {t('zina stoki', 'in stock')}
                </span>
                <span className="text-slate-300">·</span>
                <span
                  className={`font-mono font-bold tabular-nums ${
                    outCount > 0 ? 'text-red-600' : 'text-slate-500'
                  }`}
                >
                  {outCount} {t('salio 0', 'out (0)')}
                </span>
              </div>
              {outCount === trackedList.length && (
                <span className="text-[11px] font-semibold text-amber-800">
                  {t(
                    'Hakuna bidhaa yenye stoki > 0 kwenye tawi hili — jaza kupitia Stoo / Inventory au Hariri Bidhaa.',
                    'No items have stock > 0 in this branch — add stock via Inventory Control or Edit Product.'
                  )}
                </span>
              )}
            </div>
          );
        })()}

        {bizCategories.length > 0 && (
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-500">
              {t('Makundi (Categories):', 'Categories:')}
            </span>
            {bizCategories.map((c) => {
              const count = state.products.filter(
                (p) => p.businessId === business.id && p.categoryId === c.id && !p.archived
              ).length;
              const isConfirming = confirmDeleteCatId === c.id;
              return (
                <div
                  key={c.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => setCatFilter(catFilter === c.id ? 'ALL' : c.id)}
                    className={`font-semibold cursor-pointer ${
                      catFilter === c.id ? 'text-royal-900 underline' : 'text-slate-700'
                    }`}
                  >
                    {c.name} ({count})
                  </button>
                  {user.role === 'OWNER' && onDeleteCategory && (
                    isConfirming ? (
                      <div className="inline-flex items-center gap-1 ml-1">
                        <button
                          type="button"
                          onClick={() => void handleDeleteCategoryClick(c.id, c.name)}
                          className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold cursor-pointer"
                        >
                          {t('Futa', 'Delete')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCatId(null)}
                          className="px-1.5 py-0.5 rounded border border-slate-300 bg-white text-slate-600 text-[10px] cursor-pointer"
                        >
                          {t('Hapana', 'No')}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteCatId(c.id)}
                        title={t(`Futa kundi ${c.name}`, `Delete category ${c.name}`)}
                        aria-label={`Delete category ${c.name}`}
                        className="p-0.5 text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )
                  )}
                </div>
              );
            })}
          </div>
        )}

        {canManage && selectedIds.length > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-amber-950">
              {t(`Bidhaa ${selectedIds.length} zimechaguliwa`, `${selectedIds.length} product(s) selected`)}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowBulkModal(true)}
                className="min-h-[36px] px-3 rounded-lg bg-royal-900 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <CheckSquare className="w-3.5 h-3.5 text-amber-400" />
                <span>{t('Hariri Pamoja (Bulk Edit)', 'Bulk Edit Selected')}</span>
              </button>
              {user.role === 'OWNER' && onBulkDeleteProducts && (
                <button
                  type="button"
                  onClick={() => setConfirmBulkDeleteOpen(true)}
                  className="min-h-[36px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t(`Futa Zilizochaguliwa (${selectedIds.length})`, `Delete Selected (${selectedIds.length})`)}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="min-h-[36px] px-2.5 rounded-lg border border-amber-300 text-xs font-medium text-amber-900 cursor-pointer"
              >
                {t('Ondoa Alama', 'Clear')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Products Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                {canManage && (
                  <th className="py-3 px-4 w-10">
                    <input
                      type="checkbox"
                      aria-label="Select all visible products"
                      checked={allSelected}
                      onChange={() =>
                        setSelectedIds(
                          allSelected ? [] : bizProducts.map((p) => p.id)
                        )
                      }
                      className="w-4 h-4 accent-royal-900"
                    />
                  </th>
                )}
                <th className="py-3 px-4">Product &amp; SKU</th>
                <th className="py-3 px-4">Category</th>
                {canViewCost && <th className="py-3 px-4 text-right">Cost</th>}
                <th className="py-3 px-4 text-right">Selling Price</th>
                <th className="py-3 px-4 text-right">Wholesale</th>
                <th className="py-3 px-4 text-right">Stock</th>
                <th className="py-3 px-4">Config</th>
                {canManage && <th className="py-3 px-4 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {bizProducts.length === 0 ? (
                <tr>
                  <td
                    colSpan={canManage ? 9 : 7}
                    className="py-12 text-center text-sm text-slate-500"
                  >
                    No products match this filter.
                  </td>
                </tr>
              ) : (
                bizProducts.map((p) => {
                  const qty = getProductStockInScope(p);
                  const isLow = p.trackStock && qty > 0 && qty <= p.minStockLevel;
                  const isOut = p.trackStock && qty <= 0;
                  const isInlineEditing = inlineEditId === p.id;
                  const resolved = resolveEffectiveProductPrices(
                    p,
                    selectedBranchId !== 'ALL' ? selectedBranchId : undefined
                  );
                  const overrideCount = p.branchPrices ? Object.keys(p.branchPrices).length : 0;
                  return (
                    <tr
                      key={p.id}
                      className={`transition-colors ${
                        p.archived
                          ? 'bg-amber-50/40 hover:bg-amber-50/70'
                          : isInlineEditing
                          ? 'bg-blue-50/50'
                          : 'hover:bg-slate-50/70'
                      }`}
                    >
                      {canManage && (
                        <td className="py-3 px-4">
                          <input
                            type="checkbox"
                            aria-label={`Select ${p.name}`}
                            checked={selectedIds.includes(p.id)}
                            onChange={() => toggleSelected(p.id)}
                            className="w-4 h-4 accent-royal-900"
                          />
                        </td>
                      )}
                      <td className="py-3 px-4">
                        <div className="flex items-start gap-2.5">
                          {canManage ? (
                            <button
                              type="button"
                              onClick={() => openEditModal(p)}
                              title={t('Weka / badili picha ya bidhaa', 'Add / change product photo')}
                              className="w-10 h-10 rounded-xl border border-slate-200 bg-slate-50 hover:border-royal-700 overflow-hidden flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                            >
                              {p.imageUrl ? (
                                <img
                                  src={p.imageUrl}
                                  alt={p.name}
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <Camera className="w-4 h-4 text-slate-400" />
                              )}
                            </button>
                          ) : (
                            <div className="w-10 h-10 rounded-xl border border-slate-200 bg-slate-50 overflow-hidden flex items-center justify-center shrink-0">
                              {p.imageUrl ? (
                                <img
                                  src={p.imageUrl}
                                  alt={p.name}
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <ImageIcon className="w-4 h-4 text-slate-300" />
                              )}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-royal-950">{p.name}</span>
                              {p.archived && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs">
                                  Imehifadhiwa
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 flex items-center gap-1.5 flex-wrap">
                          {isInlineEditing && inlineScope === 'DEFAULT' ? (
                            <>
                              <span>{p.sku} ·</span>
                              <input
                                type="text"
                                aria-label="Kipimo"
                                value={inlineUom}
                                onChange={(e) => setInlineUom(e.target.value)}
                                className="h-7 px-2 w-28 rounded-md border border-slate-300 bg-white text-[11px] font-sans text-slate-900"
                              />
                            </>
                          ) : (
                            <>
                              <span>
                                {p.sku} · {p.barcode} · {p.unitOfMeasure}
                              </span>
                              {overrideCount > 0 && (
                                <span className="font-sans font-semibold text-royal-800">
                                  · {resolved.hasBranchOverride
                                    ? t('Bei ya tawi hili', 'Branch price')
                                    : t(`Bei maalum matawi ${overrideCount}`, `${overrideCount} branch override${overrideCount > 1 ? 's' : ''}`)}
                                </span>
                              )}
                            </>
                          )}
                        </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        {catNameById.get(p.categoryId) || 'General'}
                        {p.subcategory && (
                          <div className="text-[11px] text-slate-400">{p.subcategory}</div>
                        )}
                      </td>
                      {canViewCost && (
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-600">
                          {isInlineEditing ? (
                            <input
                              type="number"
                              min={0}
                              aria-label="Bei ya kununua"
                              value={inlineCost}
                              onChange={(e) => setInlineCost(e.target.value)}
                              className="h-8 w-24 px-2 rounded-md border border-slate-300 bg-white text-right font-mono text-xs text-slate-900"
                            />
                          ) : (
                            formatTzs(resolved.purchaseCostTzs)
                          )}
                        </td>
                      )}
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold tabular-nums text-royal-950">
                        {isInlineEditing ? (
                          <input
                            type="number"
                            min={0}
                            aria-label="Bei ya rejareja"
                            value={inlineSell}
                            onChange={(e) => setInlineSell(e.target.value)}
                            className="h-8 w-24 px-2 rounded-md border border-royal-700 bg-white text-right font-mono text-xs font-bold text-royal-950"
                          />
                        ) : (
                          <div>
                            <div>{formatTzs(resolved.sellingPriceTzs)}</div>
                            {resolved.hasBranchOverride && (
                              <div className="text-[10px] font-sans font-normal text-slate-400 line-through">
                                {formatTzs(p.sellingPriceTzs)}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-600">
                        {isInlineEditing ? (
                          <input
                            type="number"
                            min={0}
                            aria-label="Bei ya jumla"
                            value={inlineWholesale}
                            onChange={(e) => setInlineWholesale(e.target.value)}
                            className="h-8 w-24 px-2 rounded-md border border-slate-300 bg-white text-right font-mono text-xs text-slate-900"
                          />
                        ) : (
                          <div>
                            <div>{formatTzs(resolved.wholesalePriceTzs)}</div>
                            {p.minWholesaleQty && p.minWholesaleQty > 0 && resolved.hasWholesaleDiscount && (
                              <div className="text-[10px] font-sans text-slate-400">
                                ≥{p.minWholesaleQty} {p.unitOfMeasure.split(' ')[0]}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums">
                        {!p.trackStock ? (
                          <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                            Service
                          </span>
                        ) : (
                          <div className="inline-flex flex-col items-end gap-0.5">
                            <span
                              className={`text-xs font-mono font-bold px-2 py-0.5 rounded-md ${
                                isOut
                                  ? 'bg-red-100 text-red-800'
                                  : isLow
                                  ? 'bg-amber-100 text-amber-900'
                                  : 'bg-emerald-50 text-emerald-800'
                              }`}
                            >
                              {qty}
                            </span>
                            {selectedBranchId === 'ALL' && branches.length > 1 && qty > 0 && (() => {
                              const perBranch = branches.map((br) => ({
                                name: br.name,
                                q: state.inventory
                                  .filter(
                                    (i) =>
                                      i.businessId === business.id &&
                                      i.branchId === br.id &&
                                      i.productId === p.id
                                  )
                                  .reduce((acc, i) => acc + i.quantityOnHand, 0),
                              }));
                              const hasZeroBranch = perBranch.some((x) => x.q <= 0);
                              if (!hasZeroBranch) return null;
                              return (
                                <span
                                  className="text-[10px] font-sans text-amber-700 font-semibold leading-tight max-w-[160px] text-right"
                                  title={perBranch.map((x) => `${x.name}: ${x.q}`).join(' · ')}
                                >
                                  {perBranch
                                    .filter((x) => x.q <= 0)
                                    .map((x) => `${x.name}: 0`)
                                    .join(', ')}
                                </span>
                              );
                            })()}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-[11px] text-slate-600 space-y-0.5">
                        <div>{p.taxable ? `Tax ${p.taxRatePct}%` : 'Tax Exempt'}</div>
                        {(p.variants.length > 0 || p.modifiers.length > 0) && (
                          <div className="text-royal-800 font-medium">
                            {p.variants.length > 0 ? `${p.variants.length} var ` : ''}
                            {p.modifiers.length > 0 ? `${p.modifiers.length} mod` : ''}
                          </div>
                        )}
                        {p.expiryDate && (() => {
                          const expMs = Date.parse(`${p.expiryDate}T23:59:59Z`);
                          const daysLeft = Number.isFinite(expMs)
                            ? Math.ceil((expMs - Date.now()) / 86400_000)
                            : null;
                          const alertDays = p.expiryAlertDays ?? 30;
                          if (daysLeft !== null && daysLeft < 0) {
                            return (
                              <div className="text-red-700 font-bold">
                                Exp: {p.expiryDate} ({t('Imepita Muda', 'Expired')})
                              </div>
                            );
                          }
                          if (daysLeft !== null && daysLeft <= alertDays) {
                            return (
                              <div className="text-amber-700 font-semibold">
                                Exp: {p.expiryDate} ({daysLeft}d)
                              </div>
                            );
                          }
                          return <div className="text-slate-500">Exp: {p.expiryDate}</div>;
                        })()}
                      </td>
                      {canManage && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {isInlineEditing ? (
                            <div className="inline-flex items-center gap-1.5">
                              {selectedBranchId !== 'ALL' && onSaveBranchPrice && (
                                <select
                                  aria-label="Wigo wa bei"
                                  value={inlineScope}
                                  onChange={(e) =>
                                    setInlineScope(e.target.value === 'BRANCH' ? 'BRANCH' : 'DEFAULT')
                                  }
                                  className="h-9 px-2 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold text-slate-800"
                                >
                                  <option value="DEFAULT">{t('Duka zima', 'All stores')}</option>
                                  <option value="BRANCH">{t('Tawi hili', 'This branch')}</option>
                                </select>
                              )}
                              <button
                                type="button"
                                disabled={inlineSaving}
                                onClick={() => void handleSaveInlinePrice(p)}
                                className="min-h-[36px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>{inlineSaving ? '...' : t('Hifadhi', 'Save')}</span>
                              </button>
                              <button
                                type="button"
                                disabled={inlineSaving}
                                onClick={() => setInlineEditId(null)}
                                className="min-h-[36px] px-2 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs text-slate-600 cursor-pointer"
                                aria-label={t('Ghairi', 'Cancel')}
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => startInlineEdit(p)}
                                className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 hover:bg-blue-50 hover:border-royal-700 text-xs font-medium text-royal-900 inline-flex items-center gap-1 cursor-pointer"
                                title={t('Badili bei haraka hapa hapa', 'Quick inline price edit')}
                              >
                                <Tag className="w-3.5 h-3.5" />
                                <span>{t('Bei', 'Price')}</span>
                              </button>
                              {onSaveBranchPrice && branches.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => openBranchPriceModal(p)}
                                  className={`min-h-[36px] px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
                                    overrideCount > 0
                                      ? 'border-royal-700 bg-blue-50 text-royal-900'
                                      : 'border-slate-200 hover:bg-slate-100 text-slate-700'
                                  }`}
                                  title={t('Weka bei maalum kwa tawi/sehemu husika', 'Set location/branch-specific price')}
                                >
                                  <MapPin className="w-3.5 h-3.5" />
                                  <span>{t('Tawi', 'Branch')}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openEditModal(p)}
                                className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>{t('Hariri', 'Edit')}</span>
                              </button>
                              {p.archived ? (
                                <button
                                  type="button"
                                  onClick={() => void handleToggleArchive(p)}
                                  className="min-h-[36px] px-3 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-xs font-bold text-emerald-800 inline-flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors"
                                  title={t('Rejesha bidhaa iwe hai kwenye mauzo na stoo', 'Restore product to active in POS and stock')}
                                >
                                  <RotateCcw className="w-3.5 h-3.5 text-emerald-600" />
                                  <span>{t('Rejesha', 'Restore')}</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => void handleToggleArchive(p)}
                                  className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-medium text-slate-600 inline-flex items-center gap-1 cursor-pointer"
                                  title={t('Weka kwenye kumbukumbu (haitatokea POS)', 'Archive product')}
                                >
                                  <Archive className="w-3.5 h-3.5 text-slate-500" />
                                  <span>{t('Hifadhi', 'Archive')}</span>
                                </button>
                              )}
                              {user.role === 'OWNER' && onDeleteProduct && (
                                <button
                                  type="button"
                                  onClick={() => setProductToDelete(p)}
                                  className="min-h-[36px] px-2.5 rounded-lg border border-red-200 hover:bg-red-50 text-xs font-medium text-red-700 inline-flex items-center gap-1 cursor-pointer"
                                  title={t('Futa bidhaa kabisa', 'Delete product permanently')}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>{t('Futa', 'Delete')}</span>
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Category Modal */}
      {showCategoryModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateCategory}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950">
                New Product Category
              </h2>
              <button
                type="button"
                onClick={() => setShowCategoryModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Category Name
              </label>
              <input
                type="text"
                required
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="e.g., Antibiotics, Plumbing, Skincare"
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Accent Color
              </label>
              <input
                type="color"
                value={catColor}
                onChange={(e) => setCatColor(e.target.value)}
                className="h-10 w-20 rounded-lg border border-slate-200 cursor-pointer"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCategoryModal(false)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Saving...' : 'Save Category'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create / Edit Product Modal */}
      {showProductModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveProduct}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-2xl p-6 space-y-4 my-6 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="font-display text-lg font-bold text-royal-950">
                {editingProduct ? `Edit Product · ${editingProduct.sku}` : 'Add New Product'}
              </h2>
              <button
                type="button"
                onClick={() => setShowProductModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {modalError && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 flex items-start justify-between gap-2">
                <div className="flex items-start gap-1.5">
                  <span className="font-bold">⚠️</span>
                  <span>{modalError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setModalError(null)}
                  className="text-red-500 hover:text-red-700 text-sm font-bold cursor-pointer"
                >
                  ×
                </button>
              </div>
            )}

            <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-[11px] text-royal-950 flex items-start gap-2">
              <HelpCircle className="w-4 h-4 text-royal-800 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">
                  {t('Mwongozo Mfupi wa Kujaza Bidhaa:', 'Quick Field Guide:')}
                </span>{' '}
                {t(
                  'Weka "Opening Stock Qty" (> 0) ili bidhaa ionekane dukani na mfanyakazi aweze kuiuza kwenye POS.',
                  'Set "Opening Stock Qty" (> 0) so the item has shelf stock and staff can sell it in POS.'
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Jina la Bidhaa / Huduma *', 'Product / Service Name *')}
                </label>
                <input
                  type="text"
                  required
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm"
                />
              </div>

              {/* Product Photo Picker (Camera / Gallery / Lightweight Online Search) */}
              <div className="sm:col-span-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="w-20 h-20 rounded-xl border border-slate-200 bg-white overflow-hidden flex items-center justify-center shrink-0">
                    {pImageUrl ? (
                      <img
                        src={pImageUrl}
                        alt={pName || 'Product preview'}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <ImageIcon className="w-7 h-7 text-slate-300" />
                    )}
                  </div>
                  <div className="flex-1 space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <div className="text-xs font-bold text-royal-950">
                          {t('Picha ya Bidhaa (Inapunguzwa Uzito Kiotomatiki)', 'Product Photo (Auto-Compressed < 95 KB)')}
                        </div>
                        <p className="text-[11px] text-slate-500">
                          {photoSizeLabel
                            ? t(`Picha iko tayari · Ukubwa mwepesi: ${photoSizeLabel}`, `Ready · Lightweight size: ${photoSizeLabel}`)
                            : t(
                                'Wateja wataiona kwenye duka la mtandaoni. Hata picha kubwa za simu hubanwa kuwa nyepesi.',
                                'Shown to customers in the storefront. Large phone photos are automatically compressed.'
                              )}
                        </p>
                      </div>
                      {pImageUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            setPImageUrl('');
                            setPhotoSizeLabel(null);
                          }}
                          className="text-[11px] font-semibold text-red-600 hover:text-red-700 cursor-pointer"
                        >
                          {t('Ondoa Picha', 'Remove')}
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <label className="min-h-[36px] px-3 rounded-xl bg-[#071942] hover:bg-[#102a63] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                        <Camera className="w-3.5 h-3.5 text-amber-300" />
                        <span>{photoUploading ? t('Inapakia...', 'Uploading...') : t('Piga Picha', 'Camera')}</span>
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          disabled={photoUploading}
                          onChange={(e) => void handleProductPhotoFile(e)}
                          className="sr-only"
                        />
                      </label>

                      <label className="min-h-[36px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-royal-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                        <Upload className="w-3.5 h-3.5 text-royal-800" />
                        <span>{t('Chagua Picha', 'Gallery')}</span>
                        <input
                          type="file"
                          accept="image/*"
                          disabled={photoUploading}
                          onChange={(e) => void handleProductPhotoFile(e)}
                          className="sr-only"
                        />
                      </label>

                      <button
                        type="button"
                        disabled={photoSearching || photoUploading}
                        onClick={() => void handleSuggestOnlinePhotos()}
                        className="min-h-[36px] px-3 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Globe className="w-3.5 h-3.5 text-amber-700" />
                        <span>
                          {photoSearching
                            ? t('Inatafuta...', 'Searching...')
                            : t('Tafuta Mtandaoni', 'Find Online')}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowPhotoUrlInput((v) => !v)}
                        className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        <span>URL</span>
                      </button>
                    </div>
                  </div>
                </div>

                {showPhotoUrlInput && (
                  <input
                    type="url"
                    value={pImageUrl}
                    onChange={(e) => {
                      setPImageUrl(e.target.value);
                      setPhotoSizeLabel(null);
                    }}
                    placeholder="https://..."
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-mono"
                  />
                )}

                {photoError && (
                  <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                    {photoError}
                  </div>
                )}

                {photoCandidates.length > 0 && (
                  <div className="space-y-1.5 pt-1 border-t border-slate-200">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                      <span>
                        {t('Chagua picha moja hapa chini (itabebwa ikiwa nyepesi):', 'Pick a photo below (auto-compressed & saved locally):')}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPhotoCandidates([])}
                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {t('Funga', 'Close')}
                      </button>
                    </div>
                    <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
                      {photoCandidates.map((cand) => (
                        <button
                          key={cand.thumbUrl}
                          type="button"
                          disabled={photoUploading}
                          onClick={() => void handlePickSuggestedPhoto(cand.thumbUrl)}
                          title={`${cand.title} (${cand.source})`}
                          className="group relative aspect-square rounded-xl border border-slate-200 bg-white hover:border-[#071942] overflow-hidden cursor-pointer disabled:opacity-50"
                        >
                          <img
                            src={cand.thumbUrl}
                            alt={cand.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                          <span className="absolute inset-x-0 bottom-0 bg-slate-950/65 text-white text-[9px] px-1 py-0.5 truncate opacity-0 group-hover:opacity-100 transition-opacity">
                            {cand.source}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    SKU *
                  </label>
                  <button
                    type="button"
                    onClick={() => setPSku(generateNextAvailableSku())}
                    className="text-[11px] text-royal-700 hover:text-royal-900 font-semibold flex items-center gap-1 cursor-pointer"
                    title="Tengeneza SKU mpya inayofuata"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>{t('Tengeneza SKU Mpya', 'Generate Next SKU')}</span>
                  </button>
                </div>
                <input
                  type="text"
                  required
                  value={pSku}
                  onChange={(e) => setPSku(e.target.value.toUpperCase())}
                  placeholder="Mfano: A04-107"
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono focus:border-royal-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Barcode (EAN / UPC / Custom)
                  </label>
                  <button
                    type="button"
                    onClick={() => setScannerMode('FORM')}
                    className="text-[11px] text-royal-700 hover:text-royal-900 font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <ScanBarcode className="w-3.5 h-3.5" />
                    <span>{t('Skana kwa Kamera', 'Camera Scan')}</span>
                  </button>
                </div>
                <input
                  type="text"
                  value={pBarcode}
                  onChange={(e) => setPBarcode(e.target.value)}
                  placeholder="Defaults to SKU"
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Kundi (Category)', 'Category')}
                </label>
                <select
                  value={pCatId}
                  onChange={(e) => setPCatId(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white"
                >
                  {bizCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Kipimo cha Kuuza (Unit of Measure)', 'Unit of Measure')}
                </label>
                <input
                  type="text"
                  value={pUom}
                  onChange={(e) => setPUom(e.target.value)}
                  placeholder="kg, 1 kg, Unit, Pack, Bottle, Box"
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  {t(
                    'Andika jina la kipimo tu (mf. "kg" au "1 kg" kwa misumari, au Chupa/Pakiti). USIWEKE bei hapa — bei ya 1 kg unaweka kwenye Bei ya Kununulia na Bei ya Kuuza hapa chini.',
                    'Enter the unit name only (e.g. "kg" or "1 kg" for nails, Bottle, Pack). Do NOT enter price here — put the price per 1 kg in Purchase/Selling/Wholesale Price below.'
                  )}
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Bei ya Kununulia / Mtaji (Purchase Cost TZS)', 'Purchase Cost (TZS)')}
                </label>
                <input
                  type="number"
                  min={0}
                  value={pCost}
                  onChange={(e) => setPCost(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  {t(
                    'Bei uliyonunulia kwa msambazaji kwa kipimo 1 — inatumika kupima faida.',
                    'Cost paid to supplier per 1 unit — used to calculate profit.'
                  )}
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Bei ya Kuuza Rejareja (Selling Price TZS) *', 'Selling Price (TZS) *')}
                </label>
                <input
                  type="number"
                  min={0}
                  required
                  value={pPrice}
                  onChange={(e) => setPPrice(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  {t(
                    'Bei ya kawaida unayomuuzia mteja dukani.',
                    'Standard retail price charged to walk-in customers.'
                  )}
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Bei ya Jumla (Wholesale Price TZS)', 'Wholesale Price (TZS)')}
                </label>
                <input
                  type="number"
                  min={0}
                  value={pWholesale}
                  onChange={(e) => setPWholesale(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  {t(
                    'Bei kwa wanunuzi wa jumla (kama huuzi jumla weka sawa na Bei ya Kuuza).',
                    'Price for bulk buyers (if retail only, set equal to Selling Price).'
                  )}
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Idadi ya Chini ya Jumla (Min Wholesale Qty)', 'Min Qty for Auto-Wholesale')}
                </label>
                <input
                  type="number"
                  min={0}
                  value={pMinWholesaleQty}
                  onChange={(e) => setPMinWholesaleQty(e.target.value)}
                  placeholder="Mf. 5 au 10 (hiari)"
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  {t(
                    'Mteja akinunua kiasi hiki au zaidi, bei ya jumla inatumika kiotomatiki.',
                    'Auto-applies wholesale price once quantity reaches this threshold.'
                  )}
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Msambazaji (Preferred Supplier)', 'Preferred Supplier')}
                </label>
                <select
                  value={pSupplierId}
                  onChange={(e) => setPSupplierId(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white"
                >
                  <option value="">{t('Hajachaguliwa', 'None specified')}</option>
                  {bizSuppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-4 pt-2">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pTrackStock}
                    onChange={(e) => setPTrackStock(e.target.checked)}
                    className="w-4 h-4 accent-royal-900"
                  />
                  <span>{t('Fuatilia Stoki (Track Stock)', 'Track Inventory')}</span>
                </label>
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pTaxable}
                    onChange={(e) => setPTaxable(e.target.checked)}
                    className="w-4 h-4 accent-royal-900"
                  />
                  <span>{t('Ina Kodi (Taxable)', 'Taxable')}</span>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t('Kiwango cha Chini cha Tahadhari', 'Min Stock Alert')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    disabled={!pTrackStock}
                    value={pMinStock}
                    onChange={(e) => setPMinStock(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t('Asilimia ya Kodi (%)', 'Tax Rate (%)')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    disabled={!pTaxable}
                    value={pTaxRate}
                    onChange={(e) => setPTaxRate(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono disabled:bg-slate-100"
                  />
                </div>
              </div>

              <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t('Kamisheni ya Msusi / Mhudumu (%)', 'Stylist / Staff Commission (%)')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={80}
                    value={pStaffCommPct}
                    onChange={(e) => setPStaffCommPct(e.target.value)}
                    placeholder="Mf. 30 au 50"
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs font-mono bg-white"
                  />
                  <p className="mt-1 text-[10px] text-slate-500">
                    {t(
                      'Kwa Saloon/Huduma: asilimia inayokatwa kama mgao wa mfanyakazi (0–80%).',
                      'For Salon/Services: % paid to assigned staff from each sale (0–80%).'
                    )}
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t('Tarehe ya Mwisho wa Matumizi (Expiry Date - Hiari)', 'Expiry Date (Optional)')}
                  </label>
                  <input
                    type="date"
                    value={pExpiryDate}
                    onChange={(e) => setPExpiryDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t('Tahadhari Siku Kabla ya Ku-Expire', 'Expiry Alert Window (Days)')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    disabled={!pExpiryDate}
                    value={pExpiryAlertDays}
                    onChange={(e) => setPExpiryAlertDays(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs font-mono bg-white disabled:bg-slate-100"
                  />
                </div>
              </div>

              {!editingProduct && pTrackStock && (
                <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {t('Duka / Tawi la Stoki ya Mwanzo', 'Opening Stock Branch')}
                    </label>
                    <select
                      value={pOpeningBranchId}
                      onChange={(e) => setPOpeningBranchId(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs bg-white"
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {t('Idadi ya Stoki ya Mwanzo (Opening Stock Qty)', 'Opening Stock Qty')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={pOpeningQty}
                      onChange={(e) => setPOpeningQty(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs font-mono"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      {t(
                        'Idadi halisi iliyopo dukani leo. Ikiwa 0, mfanyakazi hataweza kuuza hadi uongeze stoki.',
                        'Actual shelf count today. If 0, cashiers cannot sell until stock is added.'
                      )}
                    </p>
                  </div>
                </div>
              )}

              {editingProduct && pTrackStock && (
                <div className="sm:col-span-2 p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <PackagePlus className="w-4 h-4 text-royal-700" />
                      <span>{t('Stoo Iliyopo Dukani (Stock on Hand)', 'Stock on Hand')}</span>
                    </label>
                    {user.role === 'OWNER' ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs">
                        <ShieldCheck className="w-3 h-3 text-amber-700" />
                        <span>👑 Mmiliki (Owner) · Ruhusa ya Kurekebisha Stoo</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 text-slate-700 border border-slate-300">
                        <Lock className="w-3 h-3 text-slate-600" />
                        <span>Mfanyakazi · Usomaji Tu (Read-only)</span>
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {t('Duka / Tawi', 'Store Branch')}
                      </label>
                      <select
                        value={pStockBranchId}
                        onChange={(e) => handleStockBranchChange(e.target.value)}
                        className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs bg-white"
                      >
                        {branches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {t('Idadi ya Bidhaa Iliyopo (Qty on Hand)', 'Quantity on Hand')} *
                      </label>
                      <input
                        type="number"
                        min={0}
                        disabled={user.role !== 'OWNER'}
                        value={pCurrentStockQty}
                        onChange={(e) => setPCurrentStockQty(e.target.value)}
                        className={`w-full h-10 px-3 rounded-lg border text-xs font-mono font-bold ${
                          user.role === 'OWNER'
                            ? 'border-royal-300 bg-white text-royal-950 focus:border-royal-600 focus:ring-1 focus:ring-royal-500'
                            : 'border-slate-200 bg-slate-100 text-slate-500 cursor-not-allowed'
                        }`}
                      />
                    </div>
                  </div>

                  {user.role === 'OWNER' ? (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        {t('Sababu ya Marekebisho ya Stoo (itaingia kwenye ripoti ya ukaguzi):', 'Reason for Adjustment (logged to audit trail):')}
                      </label>
                      <input
                        type="text"
                        value={pStockEditReason}
                        onChange={(e) => setPStockEditReason(e.target.value)}
                        placeholder="Mfano: Marekebisho ya hesabu ya duka, mzigo mpya uliowasili, n.k."
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white"
                      />
                    </div>
                  ) : (
                    <div className="rounded-lg bg-amber-50 border border-amber-200 p-2.5 text-[11px] text-amber-900 flex items-start gap-2">
                      <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <p className="leading-relaxed">
                        {t(
                          'Hauruhusiwi kubadilisha stoo ya bidhaa uliyokabidhiwa. Ni Mmiliki (Owner) pekee mwenye uwezo wa kurekebisha idadi ya stoo moja kwa moja hapa.',
                          'You are not authorized to modify assigned stock levels. Only the Owner can directly adjust stock here.'
                        )}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Variants Editor */}
            <div className="border-t border-slate-100 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-royal-950 inline-flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-royal-700" />
                  Product Variants ({pVariants.length})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setPVariants((prev) => [
                      ...prev,
                      {
                        id: `var-${Date.now()}-${prev.length + 1}`,
                        name: `Option ${prev.length + 1}`,
                        sku: `${pSku || 'SKU'}-V${prev.length + 1}`,
                        barcode: `${pBarcode || pSku || 'BAR'}${prev.length + 1}`,
                        costTzs: Number(pCost || 0),
                        priceTzs: Number(pPrice || 0),
                        wholesalePriceTzs: Number(pWholesale || pPrice || 0),
                      },
                    ])
                  }
                  className="text-xs font-semibold text-royal-800 hover:underline cursor-pointer"
                >
                  + Add Variant
                </button>
              </div>
              {pVariants.map((v, i) => (
                <div
                  key={v.id}
                  className="grid grid-cols-12 gap-2 items-center bg-slate-50 p-2 rounded-xl"
                >
                  <input
                    type="text"
                    value={v.name}
                    placeholder="Size / Color"
                    onChange={(e) =>
                      setPVariants((prev) =>
                        prev.map((row, idx) =>
                          idx === i ? { ...row, name: e.target.value } : row
                        )
                      )
                    }
                    className="col-span-4 h-9 px-2 rounded-lg border border-slate-200 text-xs"
                  />
                  <input
                    type="text"
                    value={v.sku}
                    placeholder="Variant SKU"
                    onChange={(e) =>
                      setPVariants((prev) =>
                        prev.map((row, idx) =>
                          idx === i ? { ...row, sku: e.target.value } : row
                        )
                      )
                    }
                    className="col-span-3 h-9 px-2 rounded-lg border border-slate-200 text-xs font-mono"
                  />
                  <input
                    type="number"
                    value={v.costTzs}
                    placeholder="Cost"
                    onChange={(e) =>
                      setPVariants((prev) =>
                        prev.map((row, idx) =>
                          idx === i ? { ...row, costTzs: Number(e.target.value) } : row
                        )
                      )
                    }
                    className="col-span-2 h-9 px-2 rounded-lg border border-slate-200 text-xs font-mono"
                  />
                  <input
                    type="number"
                    value={v.priceTzs}
                    placeholder="Price"
                    onChange={(e) =>
                      setPVariants((prev) =>
                        prev.map((row, idx) =>
                          idx === i ? { ...row, priceTzs: Number(e.target.value) } : row
                        )
                      )
                    }
                    className="col-span-2 h-9 px-2 rounded-lg border border-slate-200 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setPVariants((prev) => prev.filter((_, idx) => idx !== i))
                    }
                    className="col-span-1 text-red-600 flex justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>

            {/* Modifiers Editor */}
            <div className="border-t border-slate-100 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-royal-950 inline-flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                  Add-on Modifiers ({pModifiers.length})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setPModifiers((prev) => [
                      ...prev,
                      {
                        id: `mod-${Date.now()}-${prev.length + 1}`,
                        name: 'Add-on',
                        priceDeltaTzs: 1000,
                      },
                    ])
                  }
                  className="text-xs font-semibold text-royal-800 hover:underline cursor-pointer"
                >
                  + Add Modifier
                </button>
              </div>
              {pModifiers.map((m, i) => (
                <div
                  key={m.id}
                  className="grid grid-cols-12 gap-2 items-center bg-slate-50 p-2 rounded-xl"
                >
                  <input
                    type="text"
                    value={m.name}
                    placeholder="Modifier label"
                    onChange={(e) =>
                      setPModifiers((prev) =>
                        prev.map((row, idx) =>
                          idx === i ? { ...row, name: e.target.value } : row
                        )
                      )
                    }
                    className="col-span-7 h-9 px-2 rounded-lg border border-slate-200 text-xs"
                  />
                  <input
                    type="number"
                    value={m.priceDeltaTzs}
                    placeholder="+ TZS"
                    onChange={(e) =>
                      setPModifiers((prev) =>
                        prev.map((row, idx) =>
                          idx === i
                            ? { ...row, priceDeltaTzs: Number(e.target.value) }
                            : row
                        )
                      )
                    }
                    className="col-span-4 h-9 px-2 rounded-lg border border-slate-200 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setPModifiers((prev) => prev.filter((_, idx) => idx !== i))
                    }
                    className="col-span-1 text-red-600 flex justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowProductModal(false)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 hover:bg-royal-800 text-white text-xs font-semibold cursor-pointer"
              >
                {submitting ? 'Saving...' : editingProduct ? 'Save Changes' : 'Create Product'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Bulk Edit Modal */}
      {showBulkModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleBulkSubmit}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950">
                Bulk Edit {selectedIds.length} Product(s)
              </h2>
              <button
                type="button"
                onClick={() => setShowBulkModal(false)}
                className="p-1.5 text-slate-400 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Selling &amp; Wholesale Price Adjustment (%) — optional
              </label>
              <input
                type="number"
                step="0.5"
                value={bulkPricePct}
                onChange={(e) => setBulkPricePct(e.target.value)}
                placeholder="e.g. 10 for +10% or -5 for -5%"
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Set Minimum Stock Alert — optional
              </label>
              <input
                type="number"
                min={0}
                value={bulkMinStock}
                onChange={(e) => setBulkMinStock(e.target.value)}
                placeholder="Leave blank to keep existing"
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Reassign Category — optional
              </label>
              <select
                value={bulkCategoryId}
                onChange={(e) => setBulkCategoryId(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white"
              >
                <option value="">Keep current category</option>
                {bizCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Archive Status
              </label>
              <select
                value={bulkArchiveState}
                onChange={(e) =>
                  setBulkArchiveState(e.target.value as 'KEEP' | 'ARCHIVE' | 'UNARCHIVE')
                }
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white"
              >
                <option value="KEEP">No change</option>
                <option value="ARCHIVE">Archive selected</option>
                <option value="UNARCHIVE">Restore selected</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowBulkModal(false)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Applying...' : 'Apply Bulk Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CSV Import Modal */}
      {showCsvModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleImportCsv}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-royal-950 inline-flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-royal-800" />
                CSV Product Import · {business.name}
              </h2>
              <button
                type="button"
                onClick={() => setShowCsvModal(false)}
                className="p-1.5 text-slate-400 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>Duplicate SKUs are automatically skipped safely.</span>
              <button
                type="button"
                onClick={() => setCsvText(SAMPLE_CSV)}
                className="text-royal-800 font-semibold underline cursor-pointer"
              >
                Load Sample CSV Template
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Apply Opening Stock To Branch
                </label>
                <select
                  value={csvBranchId}
                  onChange={(e) => setCsvBranchId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs bg-white"
                >
                  <option value="">Catalog only (0 stock)</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Upload .csv File (optional)
                </label>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      if (typeof reader.result === 'string') {
                        setCsvText(reader.result);
                      }
                    };
                    reader.readAsText(file);
                  }}
                  className="w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-slate-100 file:text-slate-700"
                />
              </div>
            </div>

            <textarea
              rows={7}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              className="w-full p-3 rounded-xl border border-slate-200 font-mono text-xs"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCsvModal(false)}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 rounded-xl bg-royal-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Importing...' : 'Import Rows'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* AI Deep Catalog Modal */}
      {showAiModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-amber-100 flex items-center justify-center text-amber-700">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-display text-base font-bold text-royal-950">
                    Jaza AI Catalog (Deep Search & Presets)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Duka lengwa:{' '}
                    <span className="font-semibold text-royal-900">{aiTargetBusiness.name}</span> · Sekta:{' '}
                    {aiTargetBusiness.industry}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAiModal(false)}
                disabled={isAiGeneratingCatalog}
                className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer disabled:opacity-40"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              {/* Target Store & Branch Selectors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3 rounded-xl bg-royal-50/70 border border-royal-200/80">
                <div>
                  <label className="block text-[11px] font-bold text-royal-950 mb-1">
                    Duka / Biashara ya Kujaza Bidhaa *
                  </label>
                  {user.role === 'OWNER' ? (
                    <select
                      value={aiTargetBusiness.id}
                      disabled={isAiGeneratingCatalog}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        const nextBiz = state.businesses.find((b) => b.id === nextId);
                        const nextBranches = state.branches.filter((b) => b.businessId === nextId);
                        setAiTargetBusinessId(nextId);
                        setAiTargetBranchId(nextBranches[0]?.id || '');
                        if (nextBiz) {
                          setAiTopic(getDefaultTopicForBusiness(nextBiz));
                        }
                      }}
                      className="w-full h-10 px-2.5 rounded-lg border border-royal-200 bg-white text-xs font-semibold text-royal-950 focus:outline-none focus:ring-2 focus:ring-royal-700"
                    >
                      {state.businesses.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.industry})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="h-10 px-2.5 rounded-lg border border-royal-200 bg-white flex items-center text-xs font-semibold text-royal-950 truncate">
                      {business.name}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-royal-950 mb-1">
                    Tawi la Stoki ya Kuanzia
                  </label>
                  <select
                    value={
                      aiTargetBranchId === 'ALL_BRANCHES' && aiTargetBranches.length > 1
                        ? 'ALL_BRANCHES'
                        : aiTargetBranches.some((b) => b.id === aiTargetBranchId)
                        ? aiTargetBranchId
                        : aiTargetBranches[0]?.id || ''
                    }
                    disabled={isAiGeneratingCatalog || aiTargetBranches.length === 0}
                    onChange={(e) => setAiTargetBranchId(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-lg border border-royal-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-royal-700"
                  >
                    {aiTargetBranches.length === 0 ? (
                      <option value="">Hakuna tawi</option>
                    ) : (
                      <>
                        {aiTargetBranches.length > 1 && (
                          <option value="ALL_BRANCHES">
                            Matawi Yote ({aiTargetBranches.length}) — weka stoki kila tawi
                          </option>
                        )}
                        {aiTargetBranches.map((br) => (
                          <option key={br.id} value={br.id}>
                            {br.name}
                          </option>
                        ))}
                      </>
                    )}
                  </select>
                </div>
              </div>

              {aiTopicSector && aiTargetSector && aiTopicSector !== aiTargetSector && (
                <div className="p-3 rounded-xl border-2 border-amber-400 bg-amber-50 text-amber-950 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold">
                        Tahadhari: Bidhaa haziendani na duka lililochaguliwa!
                      </div>
                      <p className="text-[11px] text-amber-900 mt-0.5">
                        Umechagua mada ya <strong>{aiTopicSector}</strong>, lakini duka lengwa ni{' '}
                        <strong>{aiTargetBusiness.name}</strong> ({aiTargetBusiness.industry}).
                      </p>
                    </div>
                  </div>
                  {aiSuggestedBusiness && (
                    <button
                      type="button"
                      disabled={isAiGeneratingCatalog}
                      onClick={() => {
                        const nextBranches = state.branches.filter(
                          (b) => b.businessId === aiSuggestedBusiness.id
                        );
                        setAiTargetBusinessId(aiSuggestedBusiness.id);
                        setAiTargetBranchId(nextBranches[0]?.id || '');
                      }}
                      className="px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-royal-950 font-bold text-[11px] cursor-pointer shrink-0 whitespace-nowrap shadow-xs"
                    >
                      Badili kwenda {aiSuggestedBusiness.name}
                    </button>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Aina ya Uuzaji (Mfumo wa Kujaza Bidhaa &amp; Bei):
                </label>
                <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-slate-100 border border-slate-200">
                  {(
                    [
                      { id: 'RETAIL' as const, label: 'Rejareja Tu' },
                      { id: 'BOTH' as const, label: 'Rejareja & Jumla' },
                      { id: 'WHOLESALE' as const, label: 'Jumla Tu' },
                    ]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      disabled={isAiGeneratingCatalog}
                      onClick={() => setAiCatalogMode(m.id)}
                      className={`min-h-[40px] px-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                        aiCatalogMode === m.id
                          ? 'bg-royal-900 text-white shadow-xs'
                          : 'text-slate-700 hover:bg-white'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-[11px] text-slate-500 leading-snug">
                  {aiCatalogMode === 'RETAIL'
                    ? 'Bidhaa zitawekwa kwa kipimo kidogo cha rejareja (kalamu 1, strip 10, kg 1, mita 1, chupa 1).'
                    : aiCatalogMode === 'WHOLESALE'
                    ? 'Bidhaa zitawekwa kwa vifungashio vikubwa vya jumla (box, tin, bale, roll 100m, mfuko 25/50kg).'
                    : 'Kipimo kikuu kitakuwa rejareja (pamoja na bei ya jumla kwa ununuzi mwingi), na pakiti za jumla (box/tin/roll) zinawekwa kama chaguo la pili.'}
                </p>
              </div>

              <label className="block text-xs font-semibold text-slate-700">
                Chagua Aina ya Biashara ya Kitanzania (Quick Presets):
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {[
                  {
                    label: '💊 DLDM & Pharmacy Goods (Dawa za Binadamu)',
                    topic: 'DLDM and pharmacy goods (Madawa ya Binadamu)',
                    desc: 'ALU mseto, Panadol, Amoxicillin, Cipro, ORS, Spirit, Pamba, n.k.',
                  },
                  {
                    label: '🧱 Hardware & Vifaa vya Ujenzi',
                    topic: 'Hardware na vifaa vya ujenzi na mabomba',
                    desc: 'Saruji, Nondo, Misumari, Rangi, Mabomba PPR/PVC',
                  },
                  {
                    label: '⚡ Vifaa vya Umeme & Cables',
                    topic: 'Vifaa vya umeme, nyaya na taa LED',
                    desc: 'Nyaya 1.5/2.5/4mm, Swichi, Soketi, Breakers, Taa LED',
                  },
                  {
                    label: '📚 Stationery & Vifaa vya Ofisi',
                    topic: 'Stationery na vifaa vya ofisi na shule',
                    desc: 'Reams A4, Counter Books, BIC pens, Faili, Stapler',
                  },
                  {
                    label: '💇‍♀️ Saluni & Vipodozi',
                    topic: 'Saluni, vipodozi na huduma za nywele',
                    desc: 'Relaxers, Shampoos, Mafuta ya ngozi, Vinyozi clippers',
                  },
                  {
                    label: '🛒 Duka la Vyakula & FMCG',
                    topic: 'Duka la vyakula, nafaka na supermarket',
                    desc: 'Mchele Kyela, Unga Sembe, Sukari, Mafuta, Sabuni, Vinywaji',
                  },
                ].map((item) => (
                  <button
                    key={item.topic}
                    type="button"
                    disabled={isAiGeneratingCatalog}
                    onClick={() => {
                      setAiTopic(item.topic);
                    }}
                    className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all ${
                      aiTopic === item.topic
                        ? 'border-amber-500 bg-amber-50/80 ring-2 ring-amber-400/40 text-royal-950 font-semibold'
                        : 'border-slate-200 bg-slate-50 hover:bg-slate-100/80 text-slate-700'
                    }`}
                  >
                    <div className="text-xs font-bold leading-tight">{item.label}</div>
                    <div className="text-[10px] text-slate-500 mt-0.5">{item.desc}</div>
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Au Andika Maombi Maalum (Custom Search Prompt):
                </label>
                <input
                  type="text"
                  value={aiTopic}
                  onChange={(e) => setAiTopic(e.target.value)}
                  placeholder="Mfano: fill dldm and pharmacy goods au vifaa vya ujenzi"
                  disabled={isAiGeneratingCatalog}
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:border-royal-800 focus:ring-2 focus:ring-royal-800/10"
                />
              </div>

              <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-900 space-y-1">
                <div className="font-bold flex items-center gap-1.5 text-royal-950">
                  <span>✨ Utafutaji wa Kina wa AI (Deep Search & TMDA Presets)</span>
                </div>
                <p className="text-[11px] text-slate-700 leading-relaxed">
                  Mfumo hautoi tena bidhaa 3 au 5! Utazalisha <strong>bidhaa halisi 35 hadi 50+</strong> zilizopangwa kwenye makundi 5-7, zikiwa na kodi za SKU, bei za jumla na rejareja za Kitanzania (TZS), na vipimo sanifu (Box, Tin, Blister, Pack, Piece, n.k.).
                </p>
              </div>

              {isAiGeneratingCatalog && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2 animate-pulse">
                  <div className="w-4 h-4 border-2 border-amber-600 border-t-transparent rounded-full animate-spin shrink-0" />
                  <span>
                    🤖 AI inatafuta kwenye Google na kusajili bidhaa 35-50+ za Kitanzania... Tafadhali subiri sekunde chache.
                  </span>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowAiModal(false)}
                disabled={isAiGeneratingCatalog}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-40"
              >
                Ghairi
              </button>
              <button
                type="button"
                onClick={() => void handleAiAutoCatalogSubmit()}
                disabled={isAiGeneratingCatalog}
                className="min-h-[44px] px-5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-white text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center gap-2 shadow-sm"
              >
                {isAiGeneratingCatalog ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Inazalisha Bidhaa...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4 text-white" />
                    <span>🚀 Jaza kwa {aiTargetBusiness.name}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Branch / Location-Specific Price Override Modal */}
      {branchPriceProduct && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveBranchPriceModal}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="min-w-0">
                <h3 className="font-display text-base font-bold text-royal-950 flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-royal-800 shrink-0" />
                  <span>{t('Bei Maalum ya Tawi / Sehemu', 'Branch Price Override')}</span>
                </h3>
                <p className="text-xs text-slate-600 mt-0.5 truncate">
                  {branchPriceProduct.name} · <span className="font-mono">{branchPriceProduct.sku}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBranchPriceProduct(null)}
                className="w-9 h-9 rounded-lg hover:bg-slate-100 flex items-center justify-center cursor-pointer shrink-0"
                aria-label="Funga"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 font-medium">
                {modalError}
              </div>
            )}

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700 space-y-1">
              <div className="font-semibold text-royal-950">
                {t('Bei ya Kawaida ya Biashara (Default):', 'Default Business Price:')}
              </div>
              <div className="flex flex-wrap gap-3 font-mono tabular-nums text-[11px]">
                {canViewCost && (
                  <span>Mtaji: {formatTzs(branchPriceProduct.purchaseCostTzs)}</span>
                )}
                <span>Rejareja: {formatTzs(branchPriceProduct.sellingPriceTzs)}</span>
                <span>Jumla: {formatTzs(branchPriceProduct.wholesalePriceTzs)}</span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('Chagua Tawi / Sehemu', 'Select Branch / Location')}
              </label>
              <select
                value={bpBranchId}
                onChange={(e) => handleBranchPriceBranchChange(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm bg-white"
              >
                {branches.map((b) => {
                  const hasOv = Boolean(branchPriceProduct.branchPrices?.[b.id]);
                  return (
                    <option key={b.id} value={b.id}>
                      {b.name} {b.region ? `(${b.region})` : ''} {hasOv ? '· Bei maalum' : ''}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Bei ya Rejareja (TZS)', 'Retail Price (TZS)')}
                </label>
                <input
                  type="number"
                  min={0}
                  value={bpSell}
                  onChange={(e) => setBpSell(e.target.value)}
                  placeholder={String(branchPriceProduct.sellingPriceTzs)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('Bei ya Jumla (TZS)', 'Wholesale Price (TZS)')}
                </label>
                <input
                  type="number"
                  min={0}
                  value={bpWholesale}
                  onChange={(e) => setBpWholesale(e.target.value)}
                  placeholder={String(branchPriceProduct.wholesalePriceTzs)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono tabular-nums"
                />
              </div>
              {canViewCost && (
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t('Bei ya Kununulia / Mtaji (hiari, TZS)', 'Purchase Cost (optional, TZS)')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={bpCost}
                    onChange={(e) => setBpCost(e.target.value)}
                    placeholder={String(branchPriceProduct.purchaseCostTzs)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm font-mono tabular-nums"
                  />
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
              {branchPriceProduct.branchPrices?.[bpBranchId] ? (
                <button
                  type="button"
                  disabled={bpSaving}
                  onClick={() => void handleResetBranchPriceModal()}
                  className="min-h-[42px] px-3 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-900 cursor-pointer disabled:opacity-50"
                >
                  {t('Rudi Bei ya Kawaida', 'Reset to Default')}
                </button>
              ) : (
                <span className="text-[11px] text-slate-400">
                  {t('Acha wazi kutumia bei ya kawaida', 'Leave blank to use default')}
                </span>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setBranchPriceProduct(null)}
                  className="min-h-[42px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {t('Ghairi', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={bpSaving}
                  className="min-h-[42px] px-4 rounded-xl bg-royal-900 hover:bg-royal-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {bpSaving ? '...' : t('Hifadhi Bei ya Tawi', 'Save Branch Price')}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Permanent Delete & Restore Confirmation Modal */}
      {productToDelete && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center gap-3 text-red-600 border-b border-slate-100 pb-3">
              <div className="w-10 h-10 rounded-xl bg-red-100 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5 text-red-600" />
              </div>
              <div>
                <h3 className="font-bold text-base text-slate-900">
                  {t('Futa Bidhaa Kabisa?', 'Delete Product Permanently?')}
                </h3>
                <p className="text-xs font-mono text-slate-500">
                  {productToDelete.name} ({productToDelete.sku})
                </p>
              </div>
            </div>

            {productToDelete.archived ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-2">
                <div className="font-bold flex items-center gap-1.5">
                  <span>⚠️ Bidhaa Hii Imehifadhiwa (Archived)</span>
                </div>
                <p className="leading-relaxed">
                  Bidhaa hii kwa sasa haionekani kwenye mauzo ya POS wala stoo. Ukichagua{' '}
                  <strong>&quot;Futa Kabisa&quot;</strong>, itaondolewa kabisa kwenye mfumo na namba yake ya SKU ({productToDelete.sku}) itakuwa huru.
                </p>
                <p className="leading-relaxed">
                  Kama ulitaka kuitumia dukani, bofya kitufe cha kijani cha{' '}
                  <strong>&quot;Rejesha iwe Hai&quot;</strong> hapa chini ili irudi mara moja kwenye POS na stoo.
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 space-y-1">
                <p>
                  Unakaribia kuifuta kabisa{' '}
                  <strong>{productToDelete.name}</strong> yenye bei ya{' '}
                  <strong>TZS {productToDelete.sellingPriceTzs.toLocaleString()}</strong>.
                </p>
                <p className="text-slate-500 text-[11px]">
                  Ukifuta, itaondolewa kabisa kwenye stoo na ripoti zake zote za bidhaa.
                </p>
              </div>
            )}

            <div className="flex flex-col gap-2 pt-2">
              <button
                type="button"
                disabled={isDeletingProduct}
                onClick={() => void handleDeleteProductConfirm(productToDelete)}
                className="w-full h-11 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer shadow-sm disabled:opacity-50"
              >
                <Trash2 className="w-4 h-4" />
                <span>
                  {isDeletingProduct
                    ? t('Inafuta...', 'Deleting...')
                    : t('Ndio, Futa Kabisa Kwenye Mfumo', 'Yes, Delete Permanently')}
                </span>
              </button>

              {productToDelete.archived && (
                <button
                  type="button"
                  disabled={isDeletingProduct}
                  onClick={async () => {
                    await handleToggleArchive(productToDelete);
                    setProductToDelete(null);
                  }}
                  className="w-full h-11 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-4 h-4 text-emerald-600" />
                  <span>
                    {t('Rejesha iwe Hai Badala ya Kufuta', 'Restore to Active Instead')}
                  </span>
                </button>
              )}

              <button
                type="button"
                disabled={isDeletingProduct}
                onClick={() => setProductToDelete(null)}
                className="w-full h-10 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                {t('Ghairi (Usifute)', 'Cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        isOpen={confirmBulkDeleteOpen}
        itemLabel={t(
          `Bidhaa ${selectedIds.length} zilizochaguliwa`,
          `${selectedIds.length} selected product(s)`
        )}
        isDeleting={isDeletingProduct}
        onCancel={() => setConfirmBulkDeleteOpen(false)}
        onConfirm={() => void handleBulkDeleteProductsConfirm()}
      />

      <CameraBarcodeModal
        open={scannerMode !== null}
        title={
          scannerMode === 'FORM'
            ? t('Skana Barcode ya Bidhaa', 'Scan Product Barcode')
            : t('Tafuta Bidhaa kwa Barcode', 'Scan Barcode to Search')
        }
        onDetected={(code) => {
          if (scannerMode === 'FORM') {
            setPBarcode(code);
            if (!pSku.trim()) setPSku(code.toUpperCase());
          } else {
            setSearch(code);
          }
        }}
        onClose={() => setScannerMode(null)}
      />
    </div>
  );
};
