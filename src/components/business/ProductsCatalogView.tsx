import React, { useCallback, useMemo, useState } from 'react';
import {
  Archive,
  CheckSquare,
  Download,
  Edit3,
  FileSpreadsheet,
  FolderPlus,
  HelpCircle,
  Layers,
  Lock,
  PackagePlus,
  RefreshCw,
  RotateCcw,
  ScanBarcode,
  Search,
  ShieldCheck,
  Sparkles,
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
import { exportGenericCsv } from '../../utils/storage.ts';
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
  onAiAutoCatalog?: (payload: { businessId: string; branchId: string; customTopic?: string }) => Promise<{ ok: boolean; addedCategories?: number; addedProducts?: number; error?: string }>;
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
  onAiAutoCatalog,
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
  const [pUom, setPUom] = useState('Unit');
  const [pTaxable, setPTaxable] = useState(business.defaultTaxRatePct > 0);
  const [pTaxRate, setPTaxRate] = useState(String(business.defaultTaxRatePct));
  const [pTrackStock, setPTrackStock] = useState(true);
  const [pMinStock, setPMinStock] = useState('5');
  const [pExpiryDate, setPExpiryDate] = useState('');
  const [pExpiryAlertDays, setPExpiryAlertDays] = useState('30');
  const [pSupplierId, setPSupplierId] = useState('');
  const [pOpeningBranchId, setPOpeningBranchId] = useState(branches[0]?.id || '');
  const [pOpeningQty, setPOpeningQty] = useState('0');
  const [pStockBranchId, setPStockBranchId] = useState(branches[0]?.id || '');
  const [pCurrentStockQty, setPCurrentStockQty] = useState('0');
  const [pStockEditReason, setPStockEditReason] = useState('');
  const [pVariants, setPVariants] = useState<ProductVariant[]>([]);
  const [pModifiers, setPModifiers] = useState<ProductModifier[]>([]);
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
  const [aiTopic, setAiTopic] = useState('');
  const [scannerMode, setScannerMode] = useState<'SEARCH' | 'FORM' | null>(null);

  const handleAiAutoCatalogSubmit = async (customTopic?: string) => {
    if (!onAiAutoCatalog) return;
    setIsAiGeneratingCatalog(true);
    setFeedback(null);
    const topicToUse = (customTopic !== undefined ? customTopic : aiTopic).trim();
    try {
      const res = await onAiAutoCatalog({
        businessId: business.id,
        branchId: selectedBranchId !== 'ALL' ? selectedBranchId : branches[0]?.id || '',
        customTopic: topicToUse || undefined,
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Imeshindwa kuzalisha katalogi ya AI.' });
        return;
      }
      setShowAiModal(false);
      setFeedback({
        type: 'ok',
        text: `SUCCESSFUL: AI imejaza makundi ${res.addedCategories ?? 0} na bidhaa ${res.addedProducts ?? 0} halisi za Tanzania kwa ${business.name}${topicToUse ? ` (${topicToUse})` : ''}!`,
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
    setPUom('Unit');
    setPTaxable(business.defaultTaxRatePct > 0);
    setPTaxRate(String(business.defaultTaxRatePct));
    setPTrackStock(true);
    setPMinStock('5');
    setPExpiryDate('');
    setPExpiryAlertDays('30');
    setPSupplierId(bizSuppliers[0]?.id || '');
    setPOpeningBranchId(
      selectedBranchId !== 'ALL' ? selectedBranchId : branches[0]?.id || ''
    );
    setPOpeningQty('0');
    setPVariants([]);
    setPModifiers([]);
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
    setPUom(prod.unitOfMeasure);
    setPTaxable(prod.taxable);
    setPTaxRate(String(prod.taxRatePct));
    setPTrackStock(prod.trackStock);
    setPMinStock(String(prod.minStockLevel));
    setPExpiryDate(prod.expiryDate || '');
    setPExpiryAlertDays(String(prod.expiryAlertDays ?? 30));
    setPSupplierId(prod.preferredSupplierId || '');
    setPVariants(prod.variants);
    setPModifiers(prod.modifiers);
    const initBranchId = selectedBranchId !== 'ALL' ? selectedBranchId : branches[0]?.id || '';
    setPStockBranchId(initBranchId);
    const curInv = state.inventory.find(
      (i) => i.branchId === initBranchId && i.productId === prod.id && !i.variantId
    );
    setPCurrentStockQty(String(curInv ? curInv.quantityOnHand : 0));
    setPStockEditReason('');
    setShowProductModal(true);
  };

  const handleStockBranchChange = (branchId: string) => {
    setPStockBranchId(branchId);
    if (editingProduct) {
      const curInv = state.inventory.find(
        (i) => i.branchId === branchId && i.productId === editingProduct.id && !i.variantId
      );
      setPCurrentStockQty(String(curInv ? curInv.quantityOnHand : 0));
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
      categoryId: pCatId,
      subcategory: pSubcat.trim(),
      purchaseCostTzs: safeCost,
      sellingPriceTzs: safePrice,
      wholesalePriceTzs: safeWholesale,
      unitOfMeasure: pUom.trim() || 'Unit',
      taxable: pTaxable,
      taxRatePct: pTaxable && Number.isFinite(Number(pTaxRate)) ? Number(pTaxRate || 0) : 0,
      trackStock: pTrackStock,
      minStockLevel: safeMinStock,
      expiryDate: pExpiryDate.trim() || null,
      expiryAlertDays: Number.isFinite(Number(pExpiryAlertDays))
        ? Math.max(1, Math.min(365, Math.floor(Number(pExpiryAlertDays || 30))))
        : 30,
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
                    if (!aiTopic) {
                      const combined = (business.industry + ' ' + business.name).toLowerCase();
                      if (/pharmacy|dldm|dawa|afya|hospital|dispensary/i.test(combined)) {
                        setAiTopic('DLDM and pharmacy goods (Madawa ya Binadamu)');
                      } else if (/hardware|ujenzi|vyuma|mabomba/i.test(combined)) {
                        setAiTopic('Hardware na vifaa vya ujenzi na mabomba');
                      } else if (/electrical|umeme|solar/i.test(combined)) {
                        setAiTopic('Vifaa vya umeme, nyaya na taa LED');
                      } else if (/stationery|vitabu|ofisi/i.test(combined)) {
                        setAiTopic('Stationery na vifaa vya ofisi na shule');
                      } else if (/salon|saluni|vipodozi/i.test(combined)) {
                        setAiTopic('Saluni, vipodozi na huduma za nywele');
                      }
                    }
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
                  return (
                    <tr
                      key={p.id}
                      className={`transition-colors ${
                        p.archived
                          ? 'bg-amber-50/40 hover:bg-amber-50/70 border-l-4 border-amber-400'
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
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-royal-950">{p.name}</span>
                          {p.archived && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs">
                              ⚠️ Imehifadhiwa (Archived)
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {p.sku} · {p.barcode} · {p.unitOfMeasure}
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
                          {formatTzs(p.purchaseCostTzs)}
                        </td>
                      )}
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold tabular-nums text-royal-950">
                        {formatTzs(p.sellingPriceTzs)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-600">
                        {formatTzs(p.wholesalePriceTzs)}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums">
                        {!p.trackStock ? (
                          <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                            Service
                          </span>
                        ) : (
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
                          <div className="inline-flex items-center gap-1.5">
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

              <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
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
                    Biashara: <span className="font-semibold text-slate-800">{business.name}</span> · Sekta: {business.industry}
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
                    <span>🚀 Jaza Bidhaa 35-50+ Sasa</span>
                  </>
                )}
              </button>
            </div>
          </div>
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
