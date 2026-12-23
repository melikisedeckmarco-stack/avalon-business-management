import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Building2,
  Fingerprint,
  LogIn,
  MapPin,
  MessageCircle,
  Music,
  PackageCheck,
  QrCode,
  Search,
  Store,
  Trophy,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import { useLanguage } from '../i18n';
import { formatTzs } from '../utils/formatters';

interface StorefrontBusiness {
  id: string;
  name: string;
  industry?: string;
}

interface StorefrontBranch {
  id: string;
  name: string;
  region: string;
  address: string;
  businessId?: string;
  businessName?: string;
}

interface StorefrontCategory {
  id: string;
  businessId: string;
  name: string;
}

interface StorefrontProduct {
  id: string;
  businessId: string;
  categoryId?: string;
  name: string;
  sku?: string;
  sellingPriceTzs: number;
  unitOfMeasure: string;
  trackStock: boolean;
}

interface StorefrontInventory {
  businessId: string;
  branchId: string;
  productId: string;
  quantityOnHand: number;
}

interface PublicProfileSnippet {
  agencyBranches: Array<{ name: string; region: string; address: string }>;
  businesses: Array<{
    name: string;
    industry: string;
    branches: Array<{ name: string; region: string; address: string }>;
  }>;
  hotspotPlans: Array<{
    name: string;
    durationMinutes: number;
    priceTzs: number;
    speedLimitMbps: number;
  }>;
}

interface PublicSearchResult {
  id: string;
  kind: 'PRODUCT' | 'SERVICE' | 'WIFI' | 'BRANCH' | 'ORDER';
  title: string;
  subtitle: string;
  metaRight?: string;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
}

interface PublicSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  profile: PublicProfileSnippet | null;
  onOpenStorefront: (options?: { searchQuery?: string; branchId?: string }) => void;
  onOpenOrderTracker: (code?: string) => void;
  onOpenWifiPortal?: () => void;
  onOpenSpinLottery?: () => void;
  onOpenLogin: () => void;
  onOpenQr: () => void;
  onOpenPlaybook?: () => void;
  onScrollToSection: (sectionId: string) => void;
}

export const PublicSearchModal: React.FC<PublicSearchModalProps> = ({
  isOpen,
  onClose,
  profile,
  onOpenStorefront,
  onOpenOrderTracker,
  onOpenWifiPortal,
  onOpenSpinLottery,
  onOpenLogin,
  onOpenQr,
  onOpenPlaybook,
  onScrollToSection,
}) => {
  const { lang, t } = useLanguage();
  const [query, setQuery] = useState('');
  const [filterKind, setFilterKind] = useState<'ALL' | 'PRODUCT' | 'SERVICE' | 'WIFI' | 'BRANCH'>('ALL');
  const [loadingStore, setLoadingStore] = useState(false);
  const [businesses, setBusinesses] = useState<StorefrontBusiness[]>([]);
  const [branches, setBranches] = useState<StorefrontBranch[]>([]);
  const [categories, setCategories] = useState<StorefrontCategory[]>([]);
  const [products, setProducts] = useState<StorefrontProduct[]>([]);
  const [inventory, setInventory] = useState<StorefrontInventory[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setFilterKind('ALL');
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || products.length > 0) return;
    let active = true;
    setLoadingStore(true);
    void fetch('/api/public/storefront/data')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setBusinesses(Array.isArray(data.businesses) ? data.businesses : []);
        setBranches(Array.isArray(data.branches) ? data.branches : []);
        setCategories(Array.isArray(data.categories) ? data.categories : []);
        setProducts(Array.isArray(data.products) ? data.products : []);
        setInventory(Array.isArray(data.inventory) ? data.inventory : []);
      })
      .catch(() => {
        // Silent fallback so services & branches remain searchable
      })
      .finally(() => {
        if (active) setLoadingStore(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, products.length]);

  const results = useMemo<PublicSearchResult[]>(() => {
    const trimmed = query.trim();
    const q = trimmed.toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const matches = (...fields: Array<string | number | undefined>) => {
      if (tokens.length === 0) return true;
      const hay = fields
        .filter((f) => f !== undefined)
        .map((f) => String(f).toLowerCase())
        .join(' ');
      return tokens.every((tok) => hay.includes(tok));
    };

    const items: PublicSearchResult[] = [];

    // Direct Order Tracking Code recognition (e.g. AV-XXXXXX)
    if (trimmed && /^av[-_a-z0-9]{2,}$/i.test(trimmed)) {
      const normalizedCode = trimmed.toUpperCase();
      items.push({
        id: `track-${normalizedCode}`,
        kind: 'ORDER',
        title: t(`Fuatilia Oda: ${normalizedCode}`, `Track Order: ${normalizedCode}`),
        subtitle: t('Bonyeza kuona hali ya oda yako moja kwa moja', 'Tap to check your live order status'),
        icon: PackageCheck,
        onSelect: () => {
          onClose();
          onOpenOrderTracker(normalizedCode);
        },
      });
    }

    // Storefront Products
    if (filterKind === 'ALL' || filterKind === 'PRODUCT') {
      const bizById = new Map(businesses.map((b) => [b.id, b.name]));
      const catById = new Map(categories.map((c) => [c.id, c.name]));
      const branchByBiz = new Map<string, StorefrontBranch>();
      for (const br of branches) {
        if (br.businessId && !branchByBiz.has(br.businessId)) {
          branchByBiz.set(br.businessId, br);
        }
      }

      const qtyByProduct = new Map<string, number>();
      for (const inv of inventory) {
        qtyByProduct.set(
          inv.productId,
          (qtyByProduct.get(inv.productId) || 0) + Number(inv.quantityOnHand || 0)
        );
      }

      let addedProducts = 0;
      for (const prod of products) {
        const bizName = bizById.get(prod.businessId) || t('Duka la AVALON', 'AVALON Store');
        const catName = prod.categoryId ? catById.get(prod.categoryId) || '' : '';
        if (matches(prod.name, prod.sku, bizName, catName, prod.unitOfMeasure)) {
          const defaultBranch = branchByBiz.get(prod.businessId);
          const totalStock = qtyByProduct.get(prod.id) ?? 0;
          items.push({
            id: `pub-prod-${prod.id}`,
            kind: 'PRODUCT',
            title: prod.name,
            subtitle: `${bizName}${catName ? ` · ${catName}` : ''}${prod.trackStock ? ` · ${t('Stoki', 'In stock')}: ${totalStock} ${prod.unitOfMeasure}` : ''}`,
            metaRight: formatTzs(prod.sellingPriceTzs),
            icon: Store,
            onSelect: () => {
              onClose();
              onOpenStorefront({
                searchQuery: prod.name,
                branchId: defaultBranch?.id,
              });
            },
          });
          addedProducts++;
          if (addedProducts >= (q ? 16 : 5)) break;
        }
      }
    }

    // Wi-Fi Hotspot Plans
    if ((filterKind === 'ALL' || filterKind === 'WIFI') && profile?.hotspotPlans) {
      for (const plan of profile.hotspotPlans) {
        if (matches(plan.name, 'wifi hotspot vocha internet bundle mbps', plan.priceTzs)) {
          items.push({
            id: `pub-wifi-${plan.name}`,
            kind: 'WIFI',
            title: `${t('Wi-Fi', 'Wi-Fi')}: ${plan.name}`,
            subtitle: `${plan.durationMinutes >= 60 ? `${Math.round((plan.durationMinutes / 60) * 10) / 10} ${t('saa', 'hrs')}` : `${plan.durationMinutes} ${t('dakika', 'min')}`} · ${plan.speedLimitMbps} Mbps`,
            metaRight: formatTzs(plan.priceTzs),
            icon: Wifi,
            onSelect: () => {
              onClose();
              if (onOpenWifiPortal) {
                onOpenWifiPortal();
              } else {
                onScrollToSection('install');
              }
            },
          });
        }
      }
    }

    // Core Avalon Public Services
    if (filterKind === 'ALL' || filterKind === 'SERVICE') {
      const services: PublicSearchResult[] = [
        {
          id: 'srv-shop',
          kind: 'SERVICE',
          title: t('Agiza Bidhaa Mtandaoni (Duka)', 'Order Products Online (Storefront)'),
          subtitle: t('Chagua duka, bidhaa au dose na uagize moja kwa moja', 'Browse store items, doses & place an order'),
          icon: Store,
          onSelect: () => {
            onClose();
            onOpenStorefront({ searchQuery: q || undefined });
          },
        },
        {
          id: 'srv-track',
          kind: 'SERVICE',
          title: t('Fuatilia Oda Yako (AV-XXXXXX)', 'Track Your Order (AV-XXXXXX)'),
          subtitle: t('Angalia hatua ya oda yako kwa namba ya ufuatiliaji', 'Check order progress using your tracking code'),
          icon: PackageCheck,
          onSelect: () => {
            onClose();
            onOpenOrderTracker(trimmed.toUpperCase().startsWith('AV-') ? trimmed.toUpperCase() : undefined);
          },
        },
        ...(onOpenSpinLottery
          ? [
              {
                id: 'srv-spin',
                kind: 'SERVICE' as const,
                title: t('Cheza Bahati Nasibu (Spin)', 'Play Avalon Spin Lottery'),
                subtitle: t('Makundi 1A–3B · Watu 5 · Sekunde 40 za ushindi', 'Groups 1A–3B · 5 players · 40s wheel'),
                icon: Trophy,
                onSelect: () => {
                  onClose();
                  onOpenSpinLottery();
                },
              },
            ]
          : []),
        ...(onOpenWifiPortal
          ? [
              {
                id: 'srv-wifi',
                kind: 'SERVICE' as const,
                title: t('Nunua Vocha ya Wi-Fi Hotspot', 'Buy Wi-Fi Hotspot Voucher'),
                subtitle: t('Intaneti ya kasi kupitia Halotel & routers za AVALON', 'Fast Wi-Fi internet access vouchers'),
                icon: Wifi,
                onSelect: () => {
                  onClose();
                  onOpenWifiPortal();
                },
              },
            ]
          : []),
        {
          id: 'srv-payments',
          kind: 'SERVICE',
          title: t('Njia za Malipo (M-Pesa, Airtel, Yas, CRDB, NMB)', 'Payment Channels (Mobile Money & Banks)'),
          subtitle: t('Namba rasmi za malipo na akaunti za AVALON', 'Official mobile money & bank payment numbers'),
          icon: Building2,
          onSelect: () => {
            onClose();
            onScrollToSection('malipo');
          },
        },
        {
          id: 'srv-community',
          kind: 'SERVICE',
          title: t('Ukumbi wa Wateja & Maoni', 'Customer Community Chat'),
          subtitle: t('Uliza swali au tuma maoni moja kwa moja', 'Ask questions or share feedback live'),
          icon: Users,
          onSelect: () => {
            onClose();
            onScrollToSection('community-chat');
          },
        },
        {
          id: 'srv-qr',
          kind: 'SERVICE',
          title: t('QR Code ya AVALON', 'Direct AVALON QR Code'),
          subtitle: t('Scan, nakili kiungo au pakua bango la QR', 'Scan, share link, or download QR poster'),
          icon: QrCode,
          onSelect: () => {
            onClose();
            onOpenQr();
          },
        },
        {
          id: 'srv-login',
          kind: 'SERVICE',
          title: t('Ingia Mfumo / Fingerprint / Face ID (Staff)', 'Staff Sign In / Fingerprint / Face ID'),
          subtitle: t('Fungua akaunti ya wafanyakazi kwa namba ya siri au alama ya kidole', 'Sign in with credentials or biometrics'),
          icon: Fingerprint,
          onSelect: () => {
            onClose();
            onOpenLogin();
          },
        },
        {
          id: 'srv-anthem',
          kind: 'SERVICE',
          title: t('AVALON ANTHEM (Mdundo wa Utulivu)', 'AVALON ANTHEM (Instrumental Beat)'),
          subtitle: t('Bonyeza alama ya muziki chini kulia kusikiliza au kupakua', 'Tap the bottom-right player to listen or download'),
          icon: Music,
          onSelect: () => {
            onClose();
          },
        },
        {
          id: 'srv-whatsapp',
          kind: 'SERVICE',
          title: t('Msaada WhatsApp (0613 601 119)', 'WhatsApp Support (0613 601 119)'),
          subtitle: t('Wasiliana na timu ya AVALON moja kwa moja', 'Chat directly with AVALON support'),
          icon: MessageCircle,
          onSelect: () => {
            onClose();
            window.location.href = 'https://wa.me/255613601119';
          },
        },
        {
          id: 'srv-playbook',
          kind: 'SERVICE',
          title: t('Mwongozo & Siri 10 za Biashara (TZS 20M PDF)', '20M Business Playbook & Secret Laws (PDF)'),
          subtitle: t('Hatua 7 za mkopo 20m, mtumishi wa serikali & pakua PDF', '7-step roadmap, capital split & downloadable PDF'),
          icon: BookOpen,
          onSelect: () => {
            onClose();
            if (onOpenPlaybook) onOpenPlaybook();
            else onScrollToSection('mwongozo-biashara');
          },
        },
      ];

      for (const s of services) {
        if (matches(s.title, s.subtitle, 'huduma service mwongozo loan mkopo 20m pdf siri sheria')) {
          items.push(s);
        }
      }
    }

    // Branches & Businesses
    if ((filterKind === 'ALL' || filterKind === 'BRANCH') && profile) {
      for (const ab of profile.agencyBranches) {
        if (matches(ab.name, ab.region, ab.address, 'wakala tawi branch')) {
          items.push({
            id: `pub-ab-${ab.name}`,
            kind: 'BRANCH',
            title: ab.name,
            subtitle: `${t('Tawi la Wakala', 'Agency Branch')} · ${ab.address || ab.region}`,
            icon: MapPin,
            onSelect: () => {
              onClose();
              onScrollToSection('install');
            },
          });
        }
      }
      for (const biz of profile.businesses) {
        const brNames = biz.branches.map((b) => `${b.name} ${b.region}`).join(' ');
        if (matches(biz.name, biz.industry, brNames, 'duka biashara')) {
          const matchingBranch = branches.find(
            (br) => br.businessName?.toLowerCase() === biz.name.toLowerCase()
          );
          items.push({
            id: `pub-biz-${biz.name}`,
            kind: 'BRANCH',
            title: biz.name,
            subtitle: `${biz.industry.replace(/_/g, ' ')}${biz.branches.length > 0 ? ` · ${biz.branches.map((b) => b.name).join(', ')}` : ''}`,
            icon: Store,
            onSelect: () => {
              onClose();
              onOpenStorefront({ branchId: matchingBranch?.id });
            },
          });
        }
      }
    }

    return items;
  }, [
    query,
    filterKind,
    businesses,
    branches,
    categories,
    products,
    inventory,
    profile,
    t,
    onClose,
    onOpenStorefront,
    onOpenOrderTracker,
    onOpenWifiPortal,
    onOpenSpinLottery,
    onOpenLogin,
    onOpenQr,
    onOpenPlaybook,
    onScrollToSection,
  ]);

  if (!isOpen) return null;

  const filterTabs: Array<{ id: typeof filterKind; label: string }> = [
    { id: 'ALL', label: t('Zote', 'All') },
    { id: 'PRODUCT', label: t('Bidhaa', 'Products') },
    { id: 'SERVICE', label: t('Huduma', 'Services') },
    { id: 'WIFI', label: 'Wi-Fi' },
    { id: 'BRANCH', label: t('Matawi & Maduka', 'Branches') },
  ];

  const kindLabel = (kind: PublicSearchResult['kind']) => {
    switch (kind) {
      case 'PRODUCT':
        return lang === 'sw' ? 'Bidhaa' : 'Product';
      case 'WIFI':
        return 'Wi-Fi';
      case 'BRANCH':
        return lang === 'sw' ? 'Duka / Tawi' : 'Branch';
      case 'ORDER':
        return lang === 'sw' ? 'Oda' : 'Order';
      case 'SERVICE':
        return lang === 'sw' ? 'Huduma' : 'Service';
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-6 pt-6 sm:pt-14"
      role="dialog"
      aria-modal="true"
      aria-label={t('Tafuta kwenye AVALON', 'Search AVALON')}
    >
      <div
        className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs"
        onClick={onClose}
      />

      <div className="relative w-full max-w-2xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[84vh]">
        <div className="px-4 py-3.5 bg-[#071942] text-white flex items-center gap-3 border-b border-amber-400/25 shrink-0">
          <Search className="w-5 h-5 text-amber-400 shrink-0" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t(
              'Tafuta bidhaa, dawa, bei, Wi-Fi, Spin, tawi au kodi ya oda AV-...',
              'Search products, medicines, prices, Wi-Fi, Spin, branches or AV- order code...'
            )}
            className="flex-1 bg-transparent text-sm sm:text-base text-white placeholder:text-blue-200/70 focus:outline-none min-w-0"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-blue-100 cursor-pointer shrink-0"
            >
              {t('Futa', 'Clear')}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Funga', 'Close')}
            className="min-h-[36px] min-w-[36px] rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-3 sm:px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center gap-1.5 overflow-x-auto shrink-0">
          {filterTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterKind(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filterKind === tab.id
                  ? 'bg-[#071942] text-amber-300 shadow-xs'
                  : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {loadingStore && products.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-slate-500">
              {t('Inapakia orodha ya bidhaa na huduma...', 'Loading products and services...')}
            </div>
          ) : results.length === 0 ? (
            <div className="px-6 py-10 text-center space-y-3">
              <Search className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-bold text-slate-700">
                {t(`Hatujapata "${query}"`, `No results for "${query}"`)}
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenStorefront({ searchQuery: query.trim() });
                  }}
                  className="px-4 py-2 rounded-xl bg-[#071942] text-amber-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Store className="w-3.5 h-3.5" />
                  <span>{t('Tafuta Dukani', 'Search Storefront')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenLogin();
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-100 text-[#071942] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>{t('Ingia Mfumo (Staff)', 'Staff Login')}</span>
                </button>
              </div>
            </div>
          ) : (
            results.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onSelect}
                  className="w-full px-4 py-3 text-left flex items-center gap-3 hover:bg-amber-50/80 transition-colors cursor-pointer"
                >
                  <div className="w-9 h-9 rounded-xl bg-slate-100 text-[#071942] flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-bold text-sm text-[#071942] truncate">
                        {item.title}
                      </span>
                      <span className="text-[11px] font-medium text-slate-400 shrink-0">
                        · {kindLabel(item.kind)}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 truncate mt-0.5">
                      {item.subtitle}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {item.metaRight && (
                      <span className="font-mono text-xs font-bold text-[#071942] tabular-nums">
                        {item.metaRight}
                      </span>
                    )}
                    <ArrowRight className="w-4 h-4 text-slate-400" />
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
