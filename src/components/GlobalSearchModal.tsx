import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Boxes,
  Building2,
  ClipboardList,
  Clock,
  CreditCard,
  Database,
  FileSpreadsheet,
  Fingerprint,
  Layers,
  LayoutDashboard,
  Mail,
  Music,
  Navigation,
  Package,
  PlusCircle,
  QrCode,
  Scale,
  Search,
  Settings2,
  ShieldAlert,
  ShoppingBag,
  ShoppingCart,
  Store,
  Trophy,
  Users,
  Wallet,
  Wifi,
  X,
} from 'lucide-react';
import type { BusinessAppState, BusinessRoute } from '../businessTypes';
import type { AppModule, AppRoute, AvalonAppState, Transaction, UserAccount } from '../types';
import { useLanguage } from '../i18n';
import { formatTzs } from '../utils/formatters';

type SearchCategory =
  | 'ALL'
  | 'PAGES'
  | 'PRODUCTS'
  | 'CUSTOMERS'
  | 'TRANSACTIONS'
  | 'SALES'
  | 'BRANCHES';

interface SearchResultItem {
  id: string;
  category: Exclude<SearchCategory, 'ALL'>;
  title: string;
  subtitle: string;
  metaRight?: string;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
}

interface GlobalSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: UserAccount;
  moneyState: AvalonAppState;
  transactions: Transaction[];
  businessState: BusinessAppState;
  staffAccounts: UserAccount[];
  onSelectModule: (mod: AppModule) => void;
  onNavigateMoney: (route: AppRoute) => void;
  onSelectMoneyBranch: (branchId: string) => void;
  onSelectBusiness: (bizId: string) => void;
  onSelectBizBranch: (branchId: string) => void;
  onNavigateBiz: (route: BusinessRoute) => void;
  onOpenAdmin: (tab: 'DEVICES' | 'STAFF' | 'FLEET' | 'BACKUPS' | 'LAUNCH') => void;
  onOpenQr?: () => void;
  onOpenPlaybook?: () => void;
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  isOpen,
  onClose,
  user,
  moneyState,
  transactions,
  businessState,
  staffAccounts,
  onSelectModule,
  onNavigateMoney,
  onSelectMoneyBranch,
  onSelectBusiness,
  onSelectBizBranch,
  onNavigateBiz,
  onOpenAdmin,
  onOpenQr,
  onOpenPlaybook,
}) => {
  const { lang, t } = useLanguage();
  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<SearchCategory>('ALL');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setActiveCategory('ALL');
    setHighlightedIndex(0);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  const isWifiOnly = user.role !== 'OWNER' && user.moduleAccess === 'HOTSPOT_WIFI';
  const hasMoneyAccess =
    !isWifiOnly && user.moduleAccess !== 'BUSINESS' && user.role !== 'BUSINESS_MANAGER';
  const hasBizAccess =
    !isWifiOnly &&
    (user.moduleAccess === 'BOTH' ||
      user.moduleAccess === 'BUSINESS' ||
      user.role === 'OWNER' ||
      user.role === 'BUSINESS_MANAGER');
  const canSeeConsolidated =
    !isWifiOnly &&
    (user.role === 'OWNER' ||
      (user.role === 'AUDITOR' && user.moduleAccess === 'BOTH'));

  const pageShortcuts = useMemo<SearchResultItem[]>(() => {
    const items: SearchResultItem[] = [];

    if (canSeeConsolidated) {
      items.push({
        id: 'page-overview',
        category: 'PAGES',
        title: t('Muhtasari Mkuu (Executive Overview)', 'Executive Overview'),
        subtitle: t('Mapato ya kampuni yote, matawi na biashara zote', 'Consolidated revenue across agency & stores'),
        icon: Layers,
        onSelect: () => {
          onSelectModule('OWNER_CONSOLIDATED');
          onClose();
        },
      });
    }

    if (user.role === 'OWNER') {
      items.push({
        id: 'page-employment-contracts',
        category: 'PAGES',
        title: t('Mikataba ya Ajira & Fidia (Owner)', 'Master Staff Contracts & Legal'),
        subtitle: t('Mkataba wa jumla, saini, PDF/WhatsApp & hasara (Cap. 366)', 'Universal employment contracts, loss recovery & legal'),
        icon: Scale,
        onSelect: () => {
          onSelectModule('EMPLOYMENT_CONTRACTS');
          onClose();
        },
      });
    }

    if (hasMoneyAccess) {
      items.push(
        {
          id: 'page-money-dash',
          category: 'PAGES',
          title: t('Dashibodi ya Wakala wa Fedha', 'Money Services Dashboard'),
          subtitle: 'M-Pesa · Airtel Money · Yas · HaloPesa · CRDB · NMB',
          icon: LayoutDashboard,
          onSelect: () => {
            onSelectModule('MONEY_SERVICES');
            onNavigateMoney('DASHBOARD');
            onClose();
          },
        },
        ...(user.role !== 'AUDITOR'
          ? [
              {
                id: 'page-money-record',
                category: 'PAGES' as const,
                title: t('Muamala Mpya (Wakala)', 'New Transaction (Agency)'),
                subtitle: t('Cash In, Cash Out, Benki, Float & Soma SMS', 'Cash In, Cash Out, Bank, Float & SMS Scan'),
                icon: PlusCircle,
                onSelect: () => {
                  onSelectModule('MONEY_SERVICES');
                  onNavigateMoney('RECORD');
                  onClose();
                },
              },
            ]
          : []),
        {
          id: 'page-money-ledger',
          category: 'PAGES',
          title: t('Orodha ya Miamala (Ledger)', 'Transactions Ledger'),
          subtitle: t('Tafuta miamala, kagua au fanya reversal', 'Inspect, edit, or reverse agency transactions'),
          icon: ClipboardList,
          onSelect: () => {
            onSelectModule('MONEY_SERVICES');
            onNavigateMoney('LEDGER');
            onClose();
          },
        },
        {
          id: 'page-money-floats',
          category: 'PAGES',
          title: t('Cash & Float Management', 'Cash & Float Management'),
          subtitle: t('Salio la cash na float kwa kila mtandao', 'Cash vault & network float balances'),
          icon: Wallet,
          onSelect: () => {
            onSelectModule('MONEY_SERVICES');
            onNavigateMoney('FLOATS');
            onClose();
          },
        },
        {
          id: 'page-money-reports',
          category: 'PAGES',
          title: t('Ripoti & Hesabu ya Wakala', 'Agency Reports & Reconciliation'),
          subtitle: t('Kamisheni, kufunga hesabu & PDF/Excel', 'Commissions, daily close & reconciliation'),
          icon: FileSpreadsheet,
          onSelect: () => {
            onSelectModule('MONEY_SERVICES');
            onNavigateMoney('REPORTS');
            onClose();
          },
        }
      );
      if (user.role === 'OWNER' || user.role === 'MANAGER' || user.role === 'AUDITOR') {
        items.push(
          {
            id: 'page-money-branches',
            category: 'PAGES',
            title: t('Matawi ya Wakala', 'Agency Branches'),
            subtitle: t('Simamia matawi na walengwa wa siku', 'Manage branches and daily targets'),
            icon: Building2,
            onSelect: () => {
              onSelectModule('MONEY_SERVICES');
              onNavigateMoney('BRANCHES');
              onClose();
            },
          },
          {
            id: 'page-money-audit',
            category: 'PAGES',
            title: t('Kumbukumbu za Usalama (Audit Logs)', 'Security Audit Logs'),
            subtitle: t('Historia ya mabadiliko na shughuli zote', 'Full trail of system actions'),
            icon: ShieldAlert,
            onSelect: () => {
              onSelectModule('MONEY_SERVICES');
              onNavigateMoney('AUDIT');
              onClose();
            },
          }
        );
      }
    }

    if (hasBizAccess) {
      items.push(
        {
          id: 'page-biz-dash',
          category: 'PAGES',
          title: t('Dashibodi ya Biashara & Duka', 'Business Dashboard'),
          subtitle: t('Mauzo ya leo, faida & tahadhari ya stoki', 'Daily sales, gross profit & stock alerts'),
          icon: Store,
          onSelect: () => {
            onSelectModule('BUSINESS_MANAGEMENT');
            onNavigateBiz('BIZ_DASHBOARD');
            onClose();
          },
        },
        ...(user.role !== 'AUDITOR'
          ? [
              {
                id: 'page-biz-pos',
                category: 'PAGES' as const,
                title: t('Keshia / POS Register', 'POS Cash Register'),
                subtitle: t('Uza bidhaa, print risiti, hold ticket & malipo', 'Ring up sales, receipts, held tickets'),
                icon: ShoppingCart,
                onSelect: () => {
                  onSelectModule('BUSINESS_MANAGEMENT');
                  onNavigateBiz('POS');
                  onClose();
                },
              },
            ]
          : []),
        {
          id: 'page-biz-products',
          category: 'PAGES',
          title: t('Bidhaa & Bei (Products)', 'Products & Pricing'),
          subtitle: t('Ongeza bidhaa, badili bei, SKU & CSV', 'Catalog, prices, SKUs, categories & CSV'),
          icon: Package,
          onSelect: () => {
            onSelectModule('BUSINESS_MANAGEMENT');
            onNavigateBiz('PRODUCTS');
            onClose();
          },
        },
        {
          id: 'page-biz-inventory',
          category: 'PAGES',
          title: t('Stoki & Uhamisho (Inventory)', 'Inventory & Stock Transfers'),
          subtitle: t('Hesabu stoki, uhamisho wa matawi & marekebisho', 'Stock counts, transfers & adjustments'),
          icon: Boxes,
          onSelect: () => {
            onSelectModule('BUSINESS_MANAGEMENT');
            onNavigateBiz('INVENTORY');
            onClose();
          },
        },
        {
          id: 'page-biz-purchases',
          category: 'PAGES',
          title: t('Manunuzi, PO & Wauzaji (Suppliers)', 'Purchases & Suppliers'),
          subtitle: t('Purchase Orders, pokea mzigo & malipo ya wasambazaji', 'POs, goods received & supplier payments'),
          icon: ShoppingBag,
          onSelect: () => {
            onSelectModule('BUSINESS_MANAGEMENT');
            onNavigateBiz('PURCHASES');
            onClose();
          },
        },
        {
          id: 'page-biz-customers',
          category: 'PAGES',
          title: t('Wateja, Pointi & Madeni (Customers)', 'Customers, Loyalty & Credit'),
          subtitle: t('Loyalty points, historia ya wateja & madeni', 'Customer profiles, points & credit repayment'),
          icon: Users,
          onSelect: () => {
            onSelectModule('BUSINESS_MANAGEMENT');
            onNavigateBiz('CUSTOMERS');
            onClose();
          },
        },
        {
          id: 'page-biz-shifts',
          category: 'PAGES',
          title: t('Zamu, Mahudhurio & Matumizi', 'Shifts, Attendance & Expenses'),
          subtitle: t('Fungua/funga zamu ya keshia & rekodi matumizi', 'POS shifts, clock-in & operating expenses'),
          icon: Clock,
          onSelect: () => {
            onSelectModule('BUSINESS_MANAGEMENT');
            onNavigateBiz('STAFF_SHIFTS');
            onClose();
          },
        },
        {
          id: 'page-biz-reports',
          category: 'PAGES',
          title: t('Ripoti za Biashara (P&L & Mauzo)', 'Business Reports & Analytics'),
          subtitle: t('Faida halisi, bidhaa zinazouzwa sana & mauzo', 'Net profit, top items & branch reports'),
          icon: BarChart3,
          onSelect: () => {
            onSelectModule('BUSINESS_MANAGEMENT');
            onNavigateBiz('BIZ_REPORTS');
            onClose();
          },
        }
      );

      if (user.role === 'OWNER' || user.role === 'BUSINESS_MANAGER' || user.role === 'AUDITOR') {
        items.push({
          id: 'page-biz-settings',
          category: 'PAGES',
          title: t('Maduka & Mipangilio ya Biashara', 'Stores & Business Settings'),
          subtitle: t('Ongeza duka/tawi jipya, kodi & mipangilio', 'Add stores, branches, tax & stock rules'),
          icon: Settings2,
          onSelect: () => {
            onSelectModule('BUSINESS_MANAGEMENT');
            onNavigateBiz('BIZ_SETTINGS');
            onClose();
          },
        });
      }
    }

    items.push(
      ...(!isWifiOnly
        ? [
            {
              id: 'page-orders',
              category: 'PAGES' as const,
              title: t('Oda za Wateja Mtandaoni', 'Online Customer Orders'),
              subtitle: t('Kubali, tuma & fuatilia oda zinazoingia', 'Review, confirm & dispatch online storefront orders'),
              icon: ShoppingBag,
              onSelect: () => {
                onSelectModule('CUSTOMER_ORDERS');
                onClose();
              },
            },
          ]
        : []),
      {
        id: 'page-hotspot',
        category: 'PAGES',
        title: t('Wi-Fi & Hotspot Billing', 'Wi-Fi Hotspot & Vouchers'),
        subtitle: t('Tengeneza vocha, vifurushi & routers', 'Generate Wi-Fi vouchers, plans & routers'),
        icon: Wifi,
        onSelect: () => {
          onSelectModule('HOTSPOT_WIFI');
          onClose();
        },
      },
      ...(!isWifiOnly
        ? [
            {
              id: 'page-gps',
              category: 'PAGES' as const,
              title: t('GPS & Ramani ya Vifaa (GIS)', 'GPS & Live Map Center'),
              subtitle: t('Fuatilia mahali simu za wafanyakazi na matawi yalipo', 'Track device locations, routers & geofences'),
              icon: Navigation,
              onSelect: () => {
                onSelectModule('GPS_CENTER');
                onClose();
              },
            },
            {
              id: 'page-messaging',
              category: 'PAGES' as const,
              title: t('Ujumbe, Risiti & Outbox', 'Messaging, SMS & Outbox'),
              subtitle: t('Tuma risiti za WhatsApp, SMS (0613601119) & Email', 'WhatsApp, SMS & Email outbox'),
              icon: Mail,
              onSelect: () => {
                onSelectModule('MESSAGING_CENTER');
                onClose();
              },
            },
            {
              id: 'page-spin',
              category: 'PAGES' as const,
              title: t('Bahati Nasibu (Spin & Ukumbi)', 'Spin Lottery & Community'),
              subtitle: t('Michezo ya gurudumu la ushindi & ukumbi wa wateja', 'Manage 5-player spin rounds & community chat'),
              icon: Trophy,
              onSelect: () => {
                onSelectModule('SPIN_COMMUNITY');
                onClose();
              },
            },
          ]
        : []),
      {
        id: 'page-security-biometrics',
        category: 'PAGES',
        title: t('Fingerprint / Face ID, Vifaa & AVALON ANTHEM', 'Fingerprint / Face ID, Devices & AVALON ANTHEM'),
        subtitle: t('Sajili alama ya kidole/uso, dhibiti vifaa & cheza Anthem', 'Manage biometric login, active sessions & Anthem'),
        icon: Fingerprint,
        onSelect: () => {
          onClose();
          onOpenAdmin('DEVICES');
        },
      },
      {
        id: 'page-anthem',
        category: 'PAGES',
        title: t('AVALON ANTHEM (Mdundo wa Kampuni)', 'AVALON ANTHEM (Company Beat)'),
        subtitle: t('Cheza, rekebisha sauti au pakua .WAV kwenye Mipangilio', 'Play, adjust volume, or download .WAV in Settings'),
        icon: Music,
        onSelect: () => {
          onClose();
          onOpenAdmin('DEVICES');
        },
      }
    );

    if (onOpenQr) {
      items.push({
        id: 'page-qr',
        category: 'PAGES',
        title: t('QR Code ya Moja kwa Moja (AVALON)', 'Direct AVALON QR Code'),
        subtitle: t('Scan, shiriki kiungo au chapisha bango la kaunta', 'Scan, share link, or print counter QR poster'),
        icon: QrCode,
        onSelect: () => {
          onClose();
          onOpenQr();
        },
      });
    }

    if (onOpenPlaybook) {
      items.push({
        id: 'page-playbook-20m-loan-siri-sheria-pdf',
        category: 'PAGES',
        title: t('Mwongozo & Siri 10 za Biashara (TZS 20M PDF)', '20M Business Playbook & Secret Laws (PDF)'),
        subtitle: t('Hatua 7 za kuanzisha biashara (mkopo 20m, mtumishi) & pakua PDF', '7-step roadmap, capital split & downloadable PDF'),
        icon: BookOpen,
        onSelect: () => {
          onClose();
          onOpenPlaybook();
        },
      });
    }

    if (user.role === 'OWNER') {
      items.push(
        {
          id: 'page-admin-staff',
          category: 'PAGES',
          title: t('Usimamizi wa Wafanyakazi (Staff)', 'Staff Accounts & Permissions'),
          subtitle: t('Ongeza mfanyakazi, badili ruhusa au namba ya siri', 'Create staff accounts & manage roles'),
          icon: Users,
          onSelect: () => {
            onClose();
            onOpenAdmin('STAFF');
          },
        },
        {
          id: 'page-admin-backups',
          category: 'PAGES',
          title: t('Backups & Hifadhi ya Wingu (Cloud Vault)', 'Backups & Cloud Vault'),
          subtitle: t('Pakua nakala ya data au sawazisha Google Cloud', 'Export recovery packs & sync cloud vault'),
          icon: Database,
          onSelect: () => {
            onClose();
            onOpenAdmin('BACKUPS');
          },
        }
      );
    }

    return items;
  }, [
    canSeeConsolidated,
    hasMoneyAccess,
    hasBizAccess,
    user.role,
    t,
    onSelectModule,
    onNavigateMoney,
    onNavigateBiz,
    onOpenAdmin,
    onOpenQr,
    onOpenPlaybook,
    onClose,
  ]);

  const results = useMemo<SearchResultItem[]>(() => {
    const q = query.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const matchesText = (...fields: Array<string | number | null | undefined>) => {
      if (tokens.length === 0) return true;
      const haystack = fields
        .filter((f) => f !== null && f !== undefined)
        .map((f) => String(f).toLowerCase())
        .join(' ');
      return tokens.every((tok) => haystack.includes(tok));
    };

    const collected: SearchResultItem[] = [];

    // 1. Pages & Quick Tools
    if (activeCategory === 'ALL' || activeCategory === 'PAGES') {
      const matchedPages = pageShortcuts.filter((p) =>
        matchesText(p.title, p.subtitle, p.id)
      );
      collected.push(...(q ? matchedPages.slice(0, 8) : matchedPages.slice(0, 6)));
    }

    // If query is empty on ALL tab, also show top products & branches preview so it feels alive right away
    // 2. Businesses & Branches
    if (activeCategory === 'ALL' || activeCategory === 'BRANCHES') {
      if (hasMoneyAccess) {
        for (const br of moneyState.branches) {
          if (matchesText(br.name, br.code, br.region, br.address, br.managerName, 'wakala tawi')) {
            collected.push({
              id: `money-br-${br.id}`,
              category: 'BRANCHES',
              title: `${br.name} (${br.code})`,
              subtitle: `${t('Tawi la Wakala', 'Agency Branch')} · ${br.region}${br.managerName ? ` · ${br.managerName}` : ''}`,
              metaRight: formatTzs(br.openingCashTzs),
              icon: Building2,
              onSelect: () => {
                onSelectMoneyBranch(br.id);
                onSelectModule('MONEY_SERVICES');
                onNavigateMoney('DASHBOARD');
                onClose();
              },
            });
          }
        }
      }

      if (hasBizAccess) {
        for (const biz of businessState.businesses) {
          if (matchesText(biz.name, biz.code, biz.industry, biz.description)) {
            collected.push({
              id: `biz-${biz.id}`,
              category: 'BRANCHES',
              title: biz.name,
              subtitle: `${t('Biashara', 'Business')} · ${biz.industry.replace(/_/g, ' ')} · ${biz.code}`,
              icon: Store,
              onSelect: () => {
                onSelectBusiness(biz.id);
                onSelectBizBranch('ALL');
                onSelectModule('BUSINESS_MANAGEMENT');
                onNavigateBiz('BIZ_DASHBOARD');
                onClose();
              },
            });
          }
        }

        for (const bbr of businessState.branches) {
          const parentBiz = businessState.businesses.find((b) => b.id === bbr.businessId);
          if (matchesText(bbr.name, bbr.code, bbr.region, bbr.address, parentBiz?.name)) {
            collected.push({
              id: `biz-br-${bbr.id}`,
              category: 'BRANCHES',
              title: `${bbr.name} (${bbr.code})`,
              subtitle: `${parentBiz?.name || t('Duka', 'Store')} · ${bbr.region}`,
              icon: Store,
              onSelect: () => {
                if (bbr.businessId) onSelectBusiness(bbr.businessId);
                onSelectBizBranch(bbr.id);
                onSelectModule('BUSINESS_MANAGEMENT');
                onNavigateBiz('POS');
                onClose();
              },
            });
          }
        }
      }

      if (user.role === 'OWNER') {
        for (const st of staffAccounts) {
          if (matchesText(st.name, st.username, st.email, st.phone, st.role, st.branchName)) {
            collected.push({
              id: `staff-${st.id}`,
              category: 'BRANCHES',
              title: st.name,
              subtitle: `${st.role.replace(/_/g, ' ')} · ${st.phone || st.email} · ${st.businessName || st.branchName}`,
              icon: Users,
              onSelect: () => {
                onClose();
                onOpenAdmin('STAFF');
              },
            });
          }
        }
      }
    }

    // 3. Products & Inventory
    if (hasBizAccess && (activeCategory === 'ALL' || activeCategory === 'PRODUCTS')) {
      const catById = new Map(businessState.categories.map((c) => [c.id, c.name]));
      const bizById = new Map(businessState.businesses.map((b) => [b.id, b.name]));
      const stockByProduct = new Map<string, number>();
      for (const inv of businessState.inventory) {
        stockByProduct.set(
          inv.productId,
          (stockByProduct.get(inv.productId) || 0) + Number(inv.quantityOnHand || 0)
        );
      }

      let productCount = 0;
      for (const prod of businessState.products) {
        if (prod.archived) continue;
        const catName = catById.get(prod.categoryId) || '';
        const bizName = bizById.get(prod.businessId) || '';
        const variantStr = prod.variants.map((v) => `${v.name} ${v.sku} ${v.barcode}`).join(' ');
        if (matchesText(prod.name, prod.sku, prod.barcode, prod.subcategory, catName, bizName, variantStr)) {
          const totalStock = stockByProduct.get(prod.id) ?? 0;
          collected.push({
            id: `prod-${prod.id}`,
            category: 'PRODUCTS',
            title: prod.name,
            subtitle: `${bizName}${catName ? ` · ${catName}` : ''}${prod.sku ? ` · ${prod.sku}` : ''} · ${t('Stoki', 'Stock')}: ${totalStock} ${prod.unitOfMeasure}`,
            metaRight: formatTzs(prod.sellingPriceTzs),
            icon: Package,
            onSelect: () => {
              onSelectBusiness(prod.businessId);
              onSelectModule('BUSINESS_MANAGEMENT');
              onNavigateBiz(user.role === 'AUDITOR' ? 'PRODUCTS' : 'POS');
              onClose();
            },
          });
          productCount++;
          if (productCount >= (q ? 15 : 4)) break;
        }
      }
    }

    // 4. Customers & Suppliers
    if (hasBizAccess && (activeCategory === 'ALL' || activeCategory === 'CUSTOMERS')) {
      const bizById = new Map(businessState.businesses.map((b) => [b.id, b.name]));
      let custCount = 0;
      for (const cust of businessState.customers) {
        if (matchesText(cust.name, cust.phone, cust.email, cust.notes, 'mteja customer')) {
          collected.push({
            id: `cust-${cust.id}`,
            category: 'CUSTOMERS',
            title: cust.name,
            subtitle: `${t('Mteja', 'Customer')} · ${cust.phone || cust.email} · ${bizById.get(cust.businessId) || ''} · ${cust.loyaltyPoints} pts`,
            metaRight:
              cust.creditBalanceTzs > 0
                ? `${t('Deni', 'Credit')}: ${formatTzs(cust.creditBalanceTzs)}`
                : formatTzs(cust.totalSpentTzs),
            icon: Users,
            onSelect: () => {
              onSelectBusiness(cust.businessId);
              onSelectModule('BUSINESS_MANAGEMENT');
              onNavigateBiz('CUSTOMERS');
              onClose();
            },
          });
          custCount++;
          if (custCount >= (q ? 10 : 3)) break;
        }
      }

      let supCount = 0;
      for (const sup of businessState.suppliers) {
        if (matchesText(sup.name, sup.contactPerson, sup.phone, sup.email, 'msambazaji supplier')) {
          collected.push({
            id: `sup-${sup.id}`,
            category: 'CUSTOMERS',
            title: sup.name,
            subtitle: `${t('Msambazaji', 'Supplier')} · ${sup.contactPerson || sup.phone} · ${bizById.get(sup.businessId) || ''}`,
            metaRight: sup.balanceOwedTzs > 0 ? formatTzs(sup.balanceOwedTzs) : undefined,
            icon: ShoppingBag,
            onSelect: () => {
              onSelectBusiness(sup.businessId);
              onSelectModule('BUSINESS_MANAGEMENT');
              onNavigateBiz('PURCHASES');
              onClose();
            },
          });
          supCount++;
          if (supCount >= (q ? 6 : 2)) break;
        }
      }
    }

    // 5. Agency Transactions
    if (hasMoneyAccess && (activeCategory === 'ALL' || activeCategory === 'TRANSACTIONS')) {
      const brById = new Map(moneyState.branches.map((b) => [b.id, b.name]));
      let txCount = 0;
      for (const tx of transactions) {
        if (
          matchesText(
            tx.reference,
            tx.customerIdentifier,
            tx.provider,
            tx.type,
            tx.notes,
            tx.userName,
            tx.amountTzs
          )
        ) {
          collected.push({
            id: `tx-${tx.id}`,
            category: 'TRANSACTIONS',
            title: `${tx.reference} · ${tx.provider.replace(/_/g, ' ')}`,
            subtitle: `${tx.type.replace(/_/g, ' ')} · ${tx.customerIdentifier || tx.userName} · ${brById.get(tx.branchId) || ''}`,
            metaRight: formatTzs(tx.amountTzs),
            icon: CreditCard,
            onSelect: () => {
              onSelectMoneyBranch(tx.branchId);
              onSelectModule('MONEY_SERVICES');
              onNavigateMoney('LEDGER');
              onClose();
            },
          });
          txCount++;
          if (txCount >= (q ? 10 : 3)) break;
        }
      }
    }

    // 6. POS Sales / Receipts
    if (hasBizAccess && (activeCategory === 'ALL' || activeCategory === 'SALES')) {
      const bizById = new Map(businessState.businesses.map((b) => [b.id, b.name]));
      let saleCount = 0;
      for (const sale of businessState.sales) {
        const itemNames = sale.items.map((i) => i.productName).join(' ');
        if (
          matchesText(
            sale.receiptNumber,
            sale.customerName,
            sale.ticketName,
            sale.cashierName,
            itemNames,
            sale.totalTzs
          )
        ) {
          collected.push({
            id: `sale-${sale.id}`,
            category: 'SALES',
            title: `${sale.receiptNumber}${sale.customerName ? ` · ${sale.customerName}` : ''}`,
            subtitle: `${bizById.get(sale.businessId) || ''} · ${sale.status} · ${sale.cashierName}`,
            metaRight: formatTzs(sale.totalTzs),
            icon: ShoppingCart,
            onSelect: () => {
              onSelectBusiness(sale.businessId);
              onSelectBizBranch(sale.branchId);
              onSelectModule('BUSINESS_MANAGEMENT');
              onNavigateBiz(sale.status === 'HELD' ? 'POS' : 'BIZ_REPORTS');
              onClose();
            },
          });
          saleCount++;
          if (saleCount >= (q ? 10 : 3)) break;
        }
      }
    }

    return collected;
  }, [
    query,
    activeCategory,
    pageShortcuts,
    hasMoneyAccess,
    hasBizAccess,
    moneyState.branches,
    businessState.businesses,
    businessState.branches,
    businessState.categories,
    businessState.products,
    businessState.inventory,
    businessState.customers,
    businessState.suppliers,
    businessState.sales,
    transactions,
    staffAccounts,
    user.role,
    t,
    onSelectMoneyBranch,
    onSelectModule,
    onNavigateMoney,
    onSelectBusiness,
    onSelectBizBranch,
    onNavigateBiz,
    onOpenAdmin,
    onClose,
  ]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [query, activeCategory]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlightedIndex((prev) =>
          results.length === 0 ? 0 : (prev + 1) % results.length
        );
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlightedIndex((prev) =>
          results.length === 0 ? 0 : (prev - 1 + results.length) % results.length
        );
      } else if (e.key === 'Enter' && results[highlightedIndex]) {
        e.preventDefault();
        results[highlightedIndex].onSelect();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, results, highlightedIndex, onClose]);

  if (!isOpen) return null;

  const categories: Array<{ id: SearchCategory; label: string }> = [
    { id: 'ALL', label: t('Zote', 'All') },
    { id: 'PAGES', label: t('Kurasa & Zana', 'Pages') },
    ...(hasBizAccess
      ? [
          { id: 'PRODUCTS' as const, label: t('Bidhaa', 'Products') },
          { id: 'CUSTOMERS' as const, label: t('Wateja', 'Customers') },
          { id: 'SALES' as const, label: t('Risiti', 'Sales') },
        ]
      : []),
    ...(hasMoneyAccess
      ? [{ id: 'TRANSACTIONS' as const, label: t('Miamala', 'Transactions') }]
      : []),
    { id: 'BRANCHES', label: t('Matawi & Watu', 'Branches') },
  ];

  const categoryLabel = (cat: Exclude<SearchCategory, 'ALL'>) => {
    switch (cat) {
      case 'PAGES':
        return lang === 'sw' ? 'Ukurasa' : 'Page';
      case 'PRODUCTS':
        return lang === 'sw' ? 'Bidhaa' : 'Product';
      case 'CUSTOMERS':
        return lang === 'sw' ? 'Mteja / Msambazaji' : 'Contact';
      case 'TRANSACTIONS':
        return lang === 'sw' ? 'Muamala' : 'Transaction';
      case 'SALES':
        return lang === 'sw' ? 'Mauzo POS' : 'POS Sale';
      case 'BRANCHES':
        return lang === 'sw' ? 'Tawi / Akaunti' : 'Branch / Staff';
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-6 pt-6 sm:pt-14 no-print"
      role="dialog"
      aria-modal="true"
      aria-label={t('Tafuta kwenye AVALON', 'Search AVALON')}
    >
      <div
        className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs"
        onClick={onClose}
      />

      <div className="relative w-full max-w-2xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[84vh]">
        {/* Search Input Header */}
        <div className="px-4 py-3.5 bg-[#071942] text-white flex items-center gap-3 border-b border-amber-400/25 shrink-0">
          <Search className="w-5 h-5 text-amber-400 shrink-0" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t(
              'Tafuta bidhaa, mteja, muamala, risiti, tawi, Fingerprint, QR...',
              'Search products, customers, transactions, receipts, pages...'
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

        {/* Category Filter Tabs */}
        <div className="px-3 sm:px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center gap-1.5 overflow-x-auto shrink-0">
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveCategory(cat.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeCategory === cat.id
                  ? 'bg-[#071942] text-amber-300 shadow-xs'
                  : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {/* Results List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {results.length === 0 ? (
            <div className="px-6 py-12 text-center space-y-2">
              <Search className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-bold text-slate-700">
                {t(
                  `Hakuna matokeo kwa "${query}"`,
                  `No matches found for "${query}"`
                )}
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {t(
                  'Jaribu kutafuta jina la bidhaa, namba ya risiti, simu ya mteja, kumbukumbu ya muamala, au jina la ukurasa kama POS, Float, Wi-Fi, QR.',
                  'Try a product name, receipt number, customer phone, transaction reference, or page name like POS, Float, Wi-Fi, QR.'
                )}
              </p>
            </div>
          ) : (
            results.map((item, idx) => {
              const Icon = item.icon;
              const isHighlighted = idx === highlightedIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onClick={item.onSelect}
                  className={`w-full px-4 py-3 text-left flex items-center gap-3 transition-colors cursor-pointer ${
                    isHighlighted ? 'bg-amber-50/90' : 'hover:bg-slate-50'
                  }`}
                >
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                      isHighlighted
                        ? 'bg-[#071942] text-amber-300'
                        : 'bg-slate-100 text-[#071942]'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-bold text-sm text-[#071942] truncate">
                        {item.title}
                      </span>
                      <span className="text-[11px] font-medium text-slate-400 shrink-0">
                        · {categoryLabel(item.category)}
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
                    <ArrowRight
                      className={`w-4 h-4 transition-transform ${
                        isHighlighted
                          ? 'text-[#071942] translate-x-0.5'
                          : 'text-slate-300'
                      }`}
                    />
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Clean Footer Hint */}
        <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500 shrink-0">
          <span>
            {t(
              `Matokeo ${results.length} yanayoonekana`,
              `Showing ${results.length} result${results.length === 1 ? '' : 's'}`
            )}
          </span>
          <span className="hidden sm:inline font-mono">
            ↑↓ {t('Chagua', 'Navigate')} · Enter {t('Fungua', 'Open')} · Esc {t('Funga', 'Close')}
          </span>
        </div>
      </div>
    </div>
  );
};
