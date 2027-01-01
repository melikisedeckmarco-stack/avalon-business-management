import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  Boxes,
  Building2,
  Calculator,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Database,
  Eye,
  FileSpreadsheet,
  Fingerprint,
  Layers,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Navigation,
  Package,
  PlusCircle,
  QrCode,
  RefreshCw,
  Scale,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Stamp,
  Store,
  Trophy,
  Users,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  Business,
  BusinessBranch,
  BusinessRoute,
} from '../businessTypes.ts';
import type { AppModule, AppRoute, Branch, UserAccount } from '../types';
import { LanguageToggle, useLanguage } from '../i18n';
import { BrandMark } from './BrandMark';
import { PWAInstallButton } from './PWAControls';
import { AvalonQrShareModal } from './AvalonQrShareModal';
import { AvalonAnthemControl } from './AvalonAnthemControl';
import { AvalonBusinessPlaybookModal } from './AvalonBusinessPlaybookModal';
import { AvalonSealModal } from './AvalonOfficialSeal';

interface AppShellProps {
  user: UserAccount;
  activeModule: AppModule;
  onSelectModule: (mod: AppModule) => void;
  // Money Services props
  branches: Branch[];
  selectedBranchId: string;
  onSelectBranch: (branchId: string) => void;
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  // Business Management props
  businesses: Business[];
  selectedBusinessId: string;
  onSelectBusiness: (bizId: string) => void;
  businessBranches: BusinessBranch[];
  selectedBizBranchId: string;
  onSelectBizBranch: (branchId: string) => void;
  activeBizRoute: BusinessRoute;
  onNavigateBiz: (route: BusinessRoute) => void;
  // Unified offline & sync props
  isOffline: boolean;
  onToggleOffline: () => void;
  pendingSyncCount: number;
  failedSyncCount: number;
  isSyncing: boolean;
  onTriggerSync: () => void;
  onOpenAdmin?: (tab: 'DEVICES' | 'STAFF' | 'FLEET' | 'BACKUPS' | 'LAUNCH') => void;
  onLogout: () => void;
  demoModeAllowed?: boolean;
  outboxPendingCount?: number;
  pendingCustomerOrdersCount?: number;
  canGoBack?: boolean;
  onGoBack?: () => void;
  backLabel?: string;
  onOpenSearch?: () => void;
  qrModalOpen?: boolean;
  onOpenQrModal?: () => void;
  onCloseQrModal?: () => void;
  playbookModalOpen?: boolean;
  onOpenPlaybookModal?: () => void;
  onClosePlaybookModal?: () => void;
  onOpenCalculator?: () => void;
  authFetch?: (url: string, options?: RequestInit) => Promise<Response>;
  children: React.ReactNode;
}

interface MoneyNavItem {
  id: AppRoute;
  label: string;
  swLabel: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: Array<UserAccount['role']>;
}

const MONEY_NAV_ITEMS: MoneyNavItem[] = [
  {
    id: 'DASHBOARD',
    label: 'Dashboard',
    swLabel: 'Dashibodi',
    mobileLabel: 'Home',
    icon: LayoutDashboard,
    roles: ['OWNER', 'MANAGER', 'CASHIER', 'AUDITOR'],
  },
  {
    id: 'RECORD',
    label: 'New Transaction',
    swLabel: 'Muamala Mpya',
    mobileLabel: 'Mpya',
    icon: PlusCircle,
    roles: ['OWNER', 'MANAGER', 'CASHIER'],
  },
  {
    id: 'LEDGER',
    label: 'Transactions',
    swLabel: 'Miamala',
    mobileLabel: 'Miamala',
    icon: ClipboardList,
    roles: ['OWNER', 'MANAGER', 'CASHIER', 'AUDITOR'],
  },
  {
    id: 'FLOATS',
    label: 'Cash & Floats',
    swLabel: 'Cash & Float',
    mobileLabel: 'Float',
    icon: Wallet,
    roles: ['OWNER', 'MANAGER', 'CASHIER', 'AUDITOR'],
  },
  {
    id: 'REPORTS',
    label: 'Reports & Recon',
    swLabel: 'Ripoti & Hesabu',
    mobileLabel: 'Ripoti',
    icon: FileSpreadsheet,
    roles: ['OWNER', 'MANAGER', 'CASHIER', 'AUDITOR'],
  },
  {
    id: 'BRANCHES',
    label: 'Branches',
    swLabel: 'Matawi',
    mobileLabel: 'Matawi',
    icon: Building2,
    roles: ['OWNER', 'MANAGER', 'AUDITOR'],
  },
  {
    id: 'AUDIT',
    label: 'Audit Logs',
    swLabel: 'Kumbukumbu',
    mobileLabel: 'Audit',
    icon: ShieldAlert,
    roles: ['OWNER', 'MANAGER', 'AUDITOR'],
  },
];

interface BizNavItem {
  id: BusinessRoute;
  label: string;
  swLabel: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  isAllowed: (user: UserAccount) => boolean;
}

const BIZ_NAV_ITEMS: BizNavItem[] = [
  {
    id: 'BIZ_DASHBOARD',
    label: 'Business Dashboard',
    swLabel: 'Dashibodi',
    mobileLabel: 'Home',
    icon: LayoutDashboard,
    isAllowed: () => true,
  },
  {
    id: 'POS',
    label: 'POS Register',
    swLabel: 'Keshia (POS)',
    mobileLabel: 'POS',
    icon: ShoppingCart,
    isAllowed: (u) => u.role !== 'AUDITOR' && (u.permissions?.canProcessPosSales ?? true),
  },
  {
    id: 'PRODUCTS',
    label: 'Products & Prices',
    swLabel: 'Bidhaa & Bei',
    mobileLabel: 'Bidhaa',
    icon: Package,
    isAllowed: () => true,
  },
  {
    id: 'INVENTORY',
    label: 'Inventory & Transfers',
    swLabel: 'Stoki & Uhamisho',
    mobileLabel: 'Stoki',
    icon: Boxes,
    isAllowed: () => true,
  },
  {
    id: 'PURCHASES',
    label: 'Purchases & Suppliers',
    swLabel: 'Manunuzi & PO',
    mobileLabel: 'Manunuzi',
    icon: ShoppingBag,
    isAllowed: (u) =>
      u.role === 'OWNER' ||
      u.role === 'AUDITOR' ||
      u.role === 'BUSINESS_MANAGER' ||
      Boolean(u.permissions?.canManagePurchases),
  },
  {
    id: 'CUSTOMERS',
    label: 'Customers & Loyalty',
    swLabel: 'Wateja & Pointi',
    mobileLabel: 'Wateja',
    icon: Users,
    isAllowed: () => true,
  },
  {
    id: 'STAFF_SHIFTS',
    label: 'Shifts & Expenses',
    swLabel: 'Zamu & Matumizi',
    mobileLabel: 'Zamu',
    icon: Clock,
    isAllowed: () => true,
  },
  {
    id: 'BIZ_REPORTS',
    label: 'Business Reports',
    swLabel: 'Ripoti za Biashara',
    mobileLabel: 'Ripoti',
    icon: BarChart3,
    isAllowed: () => true,
  },
  {
    id: 'BIZ_SETTINGS',
    label: 'Stores & Settings',
    swLabel: 'Maduka & Mipangilio',
    mobileLabel: 'Mipangilio',
    icon: Settings2,
    isAllowed: (u) =>
      u.role === 'OWNER' || u.role === 'BUSINESS_MANAGER' || u.role === 'AUDITOR',
  },
];

interface ModuleMeta {
  id: AppModule;
  swLabel: string;
  enLabel: string;
  shortSw: string;
  shortEn: string;
  icon: React.ComponentType<{ className?: string }>;
  group: 'CORE' | 'SERVICES';
  badge?: number;
}

export const AppShell: React.FC<AppShellProps> = ({
  user,
  activeModule,
  onSelectModule,
  branches,
  selectedBranchId,
  onSelectBranch,
  activeRoute,
  onNavigate,
  businesses,
  selectedBusinessId,
  onSelectBusiness,
  businessBranches,
  selectedBizBranchId,
  onSelectBizBranch,
  activeBizRoute,
  onNavigateBiz,
  isOffline,
  onToggleOffline,
  pendingSyncCount,
  failedSyncCount,
  isSyncing,
  onTriggerSync,
  onOpenAdmin,
  onLogout,
  demoModeAllowed = true,
  outboxPendingCount = 0,
  pendingCustomerOrdersCount = 0,
  canGoBack = false,
  onGoBack,
  backLabel,
  onOpenSearch,
  qrModalOpen,
  onOpenQrModal,
  onCloseQrModal,
  playbookModalOpen,
  onOpenPlaybookModal,
  onClosePlaybookModal,
  onOpenCalculator,
  authFetch,
  children,
}) => {
  const { lang, t } = useLanguage();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [internalQrOpen, setInternalQrOpen] = useState(false);
  const [internalPlaybookOpen, setInternalPlaybookOpen] = useState(false);
  const [sealModalOpen, setSealModalOpen] = useState(false);
  const topRibbonRef = useRef<HTMLDivElement | null>(null);
  const ribbonDragRef = useRef<{
    active: boolean;
    startX: number;
    startScrollLeft: number;
    moved: boolean;
  }>({ active: false, startX: 0, startScrollLeft: 0, moved: false });
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const syncRibbonScrollState = () => {
    const el = topRibbonRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  };

  const scrollTopRibbon = (direction: 'left' | 'right') => {
    const el = topRibbonRef.current;
    if (!el) return;
    el.scrollBy({
      left: direction === 'left' ? -240 : 240,
      behavior: 'smooth',
    });
  };

  useEffect(() => {
    const el = topRibbonRef.current;
    if (!el) return;
    syncRibbonScrollState();

    const onScroll = () => syncRibbonScrollState();
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 2) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && !e.ctrlKey) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    const onResize = () => syncRibbonScrollState();

    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', onResize);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(syncRibbonScrollState);
      observer.observe(el);
    }

    return () => {
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
    };
  }, [activeModule, activeRoute, activeBizRoute, user.role, isOffline, pendingSyncCount]);

  const handleRibbonMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest('select, option, input')) return;
    const el = topRibbonRef.current;
    if (!el) return;
    ribbonDragRef.current = {
      active: true,
      startX: e.clientX,
      startScrollLeft: el.scrollLeft,
      moved: false,
    };
  };

  const handleRibbonMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const drag = ribbonDragRef.current;
    const el = topRibbonRef.current;
    if (!drag.active || !el) return;
    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) > 6) {
      drag.moved = true;
    }
    if (drag.moved) {
      el.scrollLeft = drag.startScrollLeft - dx;
    }
  };

  const handleRibbonMouseUpOrLeave = () => {
    const drag = ribbonDragRef.current;
    if (!drag.active) return;
    drag.active = false;
    if (drag.moved) {
      // Clear moved flag right after click capture runs
      window.setTimeout(() => {
        ribbonDragRef.current.moved = false;
      }, 0);
    }
  };

  const handleRibbonClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (ribbonDragRef.current.moved) {
      e.preventDefault();
      e.stopPropagation();
      ribbonDragRef.current.moved = false;
    }
  };

  const showAvalonQrModal = qrModalOpen ?? internalQrOpen;
  const openAvalonQrModal = () => {
    if (onOpenQrModal) onOpenQrModal();
    else setInternalQrOpen(true);
  };
  const closeAvalonQrModal = () => {
    if (onCloseQrModal) onCloseQrModal();
    else setInternalQrOpen(false);
  };
  const showPlaybookModal = playbookModalOpen ?? internalPlaybookOpen;
  const openPlaybookModal = () => {
    if (onOpenPlaybookModal) onOpenPlaybookModal();
    else setInternalPlaybookOpen(true);
  };
  const closePlaybookModal = () => {
    if (onClosePlaybookModal) onClosePlaybookModal();
    else setInternalPlaybookOpen(false);
  };

  // Lock background scroll while mobile drawer sheet is open
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileMenuOpen]);

  // Global Ctrl+K / Cmd+K shortcut to open search, and Alt+C for Pro Calculator
  useEffect(() => {
    if (!onOpenSearch && !onOpenCalculator) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (onOpenSearch && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenSearch();
      } else if (onOpenCalculator && e.altKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        onOpenCalculator();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onOpenSearch, onOpenCalculator]);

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

  const allowedMoneyNav = MONEY_NAV_ITEMS.filter((item) =>
    item.roles.includes(user.role)
  );
  const allowedBizNav = BIZ_NAV_ITEMS.filter((item) => item.isAllowed(user));

  const coreModules: ModuleMeta[] = [
    ...(canSeeConsolidated
      ? [
          {
            id: 'OWNER_CONSOLIDATED' as AppModule,
            swLabel: 'Muhtasari Mkuu',
            enLabel: 'Executive Overview',
            shortSw: 'Muhtasari',
            shortEn: 'Overview',
            icon: Layers,
            group: 'CORE' as const,
          },
        ]
      : []),
    ...(hasMoneyAccess
      ? [
          {
            id: 'MONEY_SERVICES' as AppModule,
            swLabel: 'Wakala wa Fedha',
            enLabel: 'Money Services',
            shortSw: 'Fedha',
            shortEn: 'Money',
            icon: Wallet,
            group: 'CORE' as const,
          },
        ]
      : []),
    ...(hasBizAccess
      ? [
          {
            id: 'BUSINESS_MANAGEMENT' as AppModule,
            swLabel: 'Biashara & POS',
            enLabel: 'Business & POS',
            shortSw: 'POS',
            shortEn: 'POS',
            icon: Store,
            group: 'CORE' as const,
          },
        ]
      : []),
    ...(!isWifiOnly
      ? [
          {
            id: 'CUSTOMER_ORDERS' as AppModule,
            swLabel: 'Oda za Wateja',
            enLabel: 'Customer Orders',
            shortSw: 'Oda',
            shortEn: 'Orders',
            icon: ShoppingBag,
            group: 'CORE' as const,
            badge: pendingCustomerOrdersCount > 0 ? pendingCustomerOrdersCount : undefined,
          },
        ]
      : []),
  ];

  const serviceModules: ModuleMeta[] = [
    ...(user.role === 'OWNER'
      ? [
          {
            id: 'EMPLOYMENT_CONTRACTS' as AppModule,
            swLabel: 'Mikataba ya Ajira',
            enLabel: 'Staff Contracts',
            shortSw: 'Mikataba',
            shortEn: 'Contracts',
            icon: Scale,
            group: 'SERVICES' as const,
          },
          {
            id: 'AVALON_PAY_BLUEPRINT' as AppModule,
            swLabel: 'Avalon Pay & Akaunti',
            enLabel: 'Avalon Pay & Accounts',
            shortSw: 'Avalon Pay',
            shortEn: 'Avalon Pay',
            icon: ArrowLeftRight,
            group: 'SERVICES' as const,
          },
        ]
      : []),
    {
      id: 'HOTSPOT_WIFI',
      swLabel: 'Wi-Fi & Hotspot',
      enLabel: 'Wi-Fi Hotspot',
      shortSw: 'Wi-Fi',
      shortEn: 'Wi-Fi',
      icon: Wifi,
      group: 'SERVICES',
    },
    ...(!isWifiOnly
      ? [
          {
            id: 'GPS_CENTER' as AppModule,
            swLabel: 'GPS & Ramani',
            enLabel: 'GPS & Live Map',
            shortSw: 'GPS',
            shortEn: 'GPS',
            icon: Navigation,
            group: 'SERVICES' as const,
          },
          {
            id: 'MESSAGING_CENTER' as AppModule,
            swLabel: 'Ujumbe & Risiti',
            enLabel: 'Messages & Outbox',
            shortSw: 'Ujumbe',
            shortEn: 'Messages',
            icon: Mail,
            group: 'SERVICES' as const,
            badge: outboxPendingCount > 0 ? outboxPendingCount : undefined,
          },
          {
            id: 'SPIN_COMMUNITY' as AppModule,
            swLabel: 'Bahati Nasibu',
            enLabel: 'Spin & Chat',
            shortSw: 'Spin',
            shortEn: 'Spin',
            icon: Trophy,
            group: 'SERVICES' as const,
          },
        ]
      : []),
  ];

  const allModules = [...coreModules, ...serviceModules];

  const handleSelectModuleClose = (mod: AppModule) => {
    onSelectModule(mod);
    setMobileMenuOpen(false);
  };

  const handleNavigateMoneyClose = (route: AppRoute) => {
    onNavigate(route);
    setMobileMenuOpen(false);
  };

  const handleNavigateBizClose = (route: BusinessRoute) => {
    onNavigateBiz(route);
    setMobileMenuOpen(false);
  };

  const canSelectAllMoneyBranches =
    user.role === 'OWNER' || user.role === 'AUDITOR';
  const canSelectBusiness =
    (user.role === 'OWNER' || (user.role === 'AUDITOR' && user.moduleAccess === 'BOTH')) &&
    businesses.length > 0;
  const canSelectAllBizBranches =
    user.role === 'OWNER' || user.role === 'AUDITOR';

  const activeMoneyBranchName =
    selectedBranchId === 'ALL'
      ? t('Matawi Yote', 'All Branches')
      : branches.find((b) => b.id === selectedBranchId)?.name || user.branchName;

  const activeBusiness =
    businesses.find((b) => b.id === selectedBusinessId) || businesses[0];
  const scopedBizBranches = businessBranches.filter(
    (b) => !activeBusiness || b.businessId === activeBusiness.id
  );
  const activeBizBranchName =
    selectedBizBranchId === 'ALL'
      ? t('Maduka Yote', 'All Stores')
      : scopedBizBranches.find((b) => b.id === selectedBizBranchId)?.name ||
        user.branchName;

  const brandTitle =
    activeModule === 'MONEY_SERVICES'
      ? 'AVALON MONEY'
      : activeModule === 'BUSINESS_MANAGEMENT'
      ? 'AVALON BUSINESS'
      : activeModule === 'HOTSPOT_WIFI'
      ? 'AVALON HOTSPOT'
      : activeModule === 'MESSAGING_CENTER'
      ? 'AVALON UJUMBE'
      : activeModule === 'GPS_CENTER'
      ? 'AVALON GPS'
      : activeModule === 'SPIN_COMMUNITY'
      ? 'AVALON SPIN'
      : activeModule === 'CUSTOMER_ORDERS'
      ? 'AVALON ODA'
      : activeModule === 'EMPLOYMENT_CONTRACTS'
      ? 'AVALON MIKATABA'
      : activeModule === 'AVALON_PAY_BLUEPRINT'
      ? 'AVALON PAY'
      : 'AVALON SYSTEM';

  const brandSubtitle =
    activeModule === 'MONEY_SERVICES'
      ? 'Subsidiary of AVALON INVESTMENT'
      : activeModule === 'HOTSPOT_WIFI'
      ? 'Multi-Router Wi-Fi Billing'
      : activeModule === 'MESSAGING_CENTER'
      ? 'Email, SMS (0613601119) & Outbox'
      : activeModule === 'GPS_CENTER'
      ? t('Ramani, Routers & Geofencing', 'Live Map, Routers & Geofencing')
      : activeModule === 'SPIN_COMMUNITY'
      ? t('Bahati Nasibu & Ukumbi', 'Spin Lottery & Chat')
      : activeModule === 'CUSTOMER_ORDERS'
      ? t('Kubali & Shughulikia Oda', 'Accept & Process Orders')
      : activeModule === 'EMPLOYMENT_CONTRACTS'
      ? t('Sheria ya Ajira & Fidia (Cap. 366)', 'Master Employment Contracts & Legal')
      : activeModule === 'AVALON_PAY_BLUEPRINT'
      ? t('Akaunti za Wateja, Ruhusa ya BoT & Sandbox', 'Accounts, Activation & Sandbox')
      : activeBusiness && activeModule === 'BUSINESS_MANAGEMENT'
      ? activeBusiness.name
      : 'Money Services & Multi-Business';

  const headerPageTitle =
    activeModule === 'OWNER_CONSOLIDATED'
      ? t('Muhtasari Mkuu', 'Executive Overview')
      : activeModule === 'HOTSPOT_WIFI'
      ? t('Wi-Fi & Hotspot', 'Wi-Fi & Hotspot Billing')
      : activeModule === 'MESSAGING_CENTER'
      ? t('Ujumbe & Risiti', 'Messages & Receipts')
      : activeModule === 'GPS_CENTER'
      ? t('GPS & Ramani (GIS)', 'Live GPS & GIS Center')
      : activeModule === 'SPIN_COMMUNITY'
      ? t('Bahati Nasibu (Spin)', 'Spin Lottery & Community')
      : activeModule === 'CUSTOMER_ORDERS'
      ? t('Oda za Wateja', 'Customer Orders')
      : activeModule === 'EMPLOYMENT_CONTRACTS'
      ? t('Mikataba ya Ajira (Owner)', 'Master Staff Contracts')
      : activeModule === 'AVALON_PAY_BLUEPRINT'
      ? t('Avalon Pay & Usimamizi wa Akaunti', 'Avalon Pay & Account Management')
      : activeModule === 'MONEY_SERVICES'
      ? (() => {
          const item = allowedMoneyNav.find((n) => n.id === activeRoute);
          return item ? (lang === 'sw' ? item.swLabel : item.label) : 'Money Services';
        })()
      : (() => {
          const item = allowedBizNav.find((n) => n.id === activeBizRoute);
          return item ? (lang === 'sw' ? item.swLabel : item.label) : 'Business Management';
        })();

  const compactMobileTitle =
    activeModule === 'MONEY_SERVICES'
      ? allowedMoneyNav.find((n) => n.id === activeRoute)?.mobileLabel || 'AVALON'
      : activeModule === 'BUSINESS_MANAGEMENT'
      ? allowedBizNav.find((n) => n.id === activeBizRoute)?.mobileLabel || 'AVALON'
      : headerPageTitle;

  // Prefetch helpers to warm dynamic module chunks before the user finishes tapping
  const prefetchBizRoute = (route: BusinessRoute) => {
    try {
      switch (route) {
        case 'PRODUCTS':
          void import('./business/ProductsCatalogView');
          break;
        case 'POS':
          void import('./business/PosTerminalView');
          break;
        case 'BIZ_DASHBOARD':
          void import('./business/BusinessDashboardView');
          break;
        case 'INVENTORY':
          void import('./business/InventoryControlView');
          break;
        case 'PURCHASES':
          void import('./business/PurchasesAndSuppliersView');
          break;
        case 'CUSTOMERS':
          void import('./business/CustomersAndLoyaltyView');
          break;
        case 'STAFF_SHIFTS':
          void import('./business/StaffAndShiftsView');
          break;
        case 'BIZ_REPORTS':
          void import('./business/BusinessReportsView');
          break;
        case 'BIZ_SETTINGS':
          void import('./business/BusinessSettingsView');
          break;
        default:
          break;
      }
    } catch {
      // Ignore background prefetch errors
    }
  };

  const prefetchModule = (mod: AppModule) => {
    try {
      switch (mod) {
        case 'CUSTOMER_ORDERS':
          void import('./CustomerOrdersAdminView');
          break;
        default:
          break;
      }
    } catch {
      // Ignore background prefetch errors
    }
  };

  // Build always-visible 4 primary tabs + "Menyu" tab for Android & iPhone thumb navigation
  type BottomTab = {
    key: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    active: boolean;
    onClick: () => void;
    onPrefetch?: () => void;
    badge?: number;
  };

  const mobileTabs: BottomTab[] = (() => {
    if (activeModule === 'MONEY_SERVICES') {
      return allowedMoneyNav.slice(0, 4).map((item) => ({
        key: `m-${item.id}`,
        label: item.mobileLabel,
        icon: item.icon,
        active: activeRoute === item.id,
        onClick: () => onNavigate(item.id),
      }));
    }
    if (activeModule === 'BUSINESS_MANAGEMENT') {
      const bizCore: BottomTab[] = allowedBizNav.slice(0, 3).map((item) => ({
        key: `b-${item.id}`,
        label: item.mobileLabel,
        icon: item.icon,
        active: activeBizRoute === item.id,
        onClick: () => onNavigateBiz(item.id),
        onPrefetch: () => prefetchBizRoute(item.id),
      }));
      bizCore.push({
        key: 'mod-orders',
        label: t('Oda', 'Orders'),
        icon: ShoppingBag,
        active: false,
        onClick: () => onSelectModule('CUSTOMER_ORDERS'),
        onPrefetch: () => prefetchModule('CUSTOMER_ORDERS'),
        badge: pendingCustomerOrdersCount > 0 ? pendingCustomerOrdersCount : undefined,
      });
      return bizCore;
    }
    // In secondary modules (Orders, Hotspot, GPS, Messages, Spin, Overview), keep top modules 1 tap away
    const quickCandidates: AppModule[] = [
      ...(hasMoneyAccess ? (['MONEY_SERVICES'] as AppModule[]) : []),
      ...(hasBizAccess ? (['BUSINESS_MANAGEMENT'] as AppModule[]) : []),
      'CUSTOMER_ORDERS',
      'SPIN_COMMUNITY',
      'HOTSPOT_WIFI',
    ];
    const quickMods = quickCandidates.slice(0, 4);

    return quickMods.map((modId) => {
      const meta = allModules.find((m) => m.id === modId)!;
      return {
        key: `mod-${modId}`,
        label: lang === 'sw' ? meta.shortSw : meta.shortEn,
        icon: meta.icon,
        active: activeModule === modId,
        onClick: () => onSelectModule(modId),
        onPrefetch: () => prefetchModule(modId),
        badge: meta.badge,
      };
    });
  })();

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Desktop Sidebar (Luxury Royal Navy & Gold Accent) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-gradient-to-b from-[#051330] via-[#071942] to-[#040e24] text-white z-30 no-print border-r border-amber-400/15 shadow-xl">
        <div className="px-5 py-4 border-b border-amber-400/20 bg-black/10 shrink-0">
          <BrandMark
            variant="light"
            title={brandTitle}
            subtitle={brandSubtitle}
          />
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
          {onOpenSearch && (
            <button
              type="button"
              onClick={onOpenSearch}
              className="w-full px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-blue-100 text-xs font-medium flex items-center justify-between gap-2 cursor-pointer transition-colors"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Search className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span className="truncate">{t('Tafuta kitu chochote...', 'Search anything...')}</span>
              </span>
              <span className="font-mono text-[10px] text-amber-300/80 shrink-0">Ctrl K</span>
            </button>
          )}

          {/* Core Operations Group */}
          <div className="space-y-0.5">
            <div className="px-2.5 pb-1 text-[11px] font-semibold text-blue-300/75">
              {t('Biashara & Uendeshaji', 'Operations')}
            </div>
            {coreModules.map((mod) => {
              const Icon = mod.icon;
              const active = activeModule === mod.id;
              return (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => onSelectModule(mod.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-all duration-200 cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-gradient-to-r from-amber-400 via-amber-300 to-amber-500 text-royal-950 font-bold shadow-md shadow-amber-500/20 ring-1 ring-amber-300'
                      : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{lang === 'sw' ? mod.swLabel : mod.enLabel}</span>
                  </span>
                  {mod.badge && (
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] tabular-nums shrink-0 ${
                        active
                          ? 'bg-royal-950 text-amber-300'
                          : mod.id === 'CUSTOMER_ORDERS'
                          ? 'bg-rose-500 text-white'
                          : 'bg-amber-400 text-royal-950'
                      }`}
                    >
                      {mod.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Active Module Sub-Pages (elevated directly beneath Core Operations for fast workflow) */}
          {(activeModule === 'MONEY_SERVICES' || activeModule === 'BUSINESS_MANAGEMENT') && (
            <div className="space-y-0.5 pt-3 border-t border-white/10">
              <div className="px-2.5 pb-1 text-[11px] font-semibold text-amber-300/90">
                {activeModule === 'MONEY_SERVICES'
                  ? t('Kurasa za Wakala', 'Agency Pages')
                  : t('Kurasa za Duka / POS', 'Store & POS Pages')}
              </div>
              {activeModule === 'MONEY_SERVICES' &&
                allowedMoneyNav.map((item) => {
                  const Icon = item.icon;
                  const active = activeRoute === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onNavigate(item.id)}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-amber-400/20 text-amber-300 font-bold border-l-2 border-amber-400 shadow-xs'
                          : 'text-blue-100/80 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{lang === 'sw' ? item.swLabel : item.label}</span>
                    </button>
                  );
                })}
              {activeModule === 'BUSINESS_MANAGEMENT' &&
                allowedBizNav.map((item) => {
                  const Icon = item.icon;
                  const active = activeBizRoute === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onNavigateBiz(item.id)}
                      onMouseEnter={() => prefetchBizRoute(item.id)}
                      onTouchStart={() => prefetchBizRoute(item.id)}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-amber-400/20 text-amber-300 font-bold border-l-2 border-amber-400 shadow-xs'
                          : 'text-blue-100/80 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{lang === 'sw' ? item.swLabel : item.label}</span>
                    </button>
                  );
                })}
            </div>
          )}

          {/* Services & Tools Group */}
          <div className="space-y-0.5 pt-3 border-t border-white/10">
            <div className="px-2.5 pb-1 text-[11px] font-semibold text-blue-300/75">
              {t('Huduma & Zana', 'Services & Tools')}
            </div>
            {serviceModules.map((mod) => {
              const Icon = mod.icon;
              const active = activeModule === mod.id;
              return (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => onSelectModule(mod.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-all duration-200 cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-gradient-to-r from-amber-400 via-amber-300 to-amber-500 text-royal-950 font-bold shadow-md shadow-amber-500/20 ring-1 ring-amber-300'
                      : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{lang === 'sw' ? mod.swLabel : mod.enLabel}</span>
                  </span>
                  {mod.badge && (
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] tabular-nums shrink-0 ${
                        active
                          ? 'bg-royal-950 text-amber-300'
                          : 'bg-amber-400 text-royal-950'
                      }`}
                    >
                      {mod.badge}
                    </span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              onClick={openPlaybookModal}
              className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-[13px] font-medium text-amber-200/95 hover:bg-white/10 hover:text-amber-200 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <BookOpen className="w-4 h-4 text-amber-300 shrink-0" />
                <span className="truncate">{t('Mwongozo & Siri (20M PDF)', '20M Business Playbook')}</span>
              </span>
              <span className="font-mono text-[10px] text-amber-300/80 shrink-0">PDF</span>
            </button>
            {user.role === 'OWNER' && (
              <button
                type="button"
                onClick={() => setSealModalOpen(true)}
                className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-[13px] font-medium text-amber-200/95 hover:bg-white/10 hover:text-amber-200 transition-colors cursor-pointer whitespace-nowrap"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Stamp className="w-4 h-4 text-amber-300 shrink-0" />
                  <span className="truncate">{t('Muhuri wa AVALON', 'AVALON Official Seal')}</span>
                </span>
                <span className="font-mono text-[10px] text-amber-300/80 shrink-0">SEAL</span>
              </button>
            )}
          </div>

          {activeModule === 'OWNER_CONSOLIDATED' && businesses.length > 0 && (
            <div className="space-y-1 pt-3 border-t border-white/10">
              <div className="px-2.5 pb-0.5 text-[11px] font-semibold text-blue-300/75">
                {t('Biashara Zilizopo', 'Quick Jump')}
              </div>
              {businesses.map((biz) => (
                <button
                  key={biz.id}
                  type="button"
                  onClick={() => {
                    onSelectBusiness(biz.id);
                    onSelectModule('BUSINESS_MANAGEMENT');
                    onNavigateBiz('BIZ_DASHBOARD');
                  }}
                  className="w-full text-left px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs text-blue-100 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="truncate font-medium">{biz.name}</span>
                  <span className="font-mono text-[10px] text-amber-300 shrink-0">
                    {biz.code.replace('BIZ-', '')}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Compact Offline Sync Strip */}
        <div className="px-3 py-2.5 mx-3 mb-2 rounded-xl bg-royal-900/90 border border-white/10 space-y-2 shrink-0">
          <div className="flex items-center justify-between text-xs gap-2">
            <span className="text-blue-100/90 font-medium truncate">
              {t('Mtandao', 'Sync')} ·{' '}
              <span className="font-mono tabular-nums text-white">{pendingSyncCount}</span>
              {failedSyncCount > 0 && (
                <span className="font-mono tabular-nums text-red-300 ml-1">
                  ({failedSyncCount}!)
                </span>
              )}
            </span>
            <button
              type="button"
              onClick={onToggleOffline}
              className={`px-2 py-0.5 rounded font-semibold text-[11px] cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                isOffline
                  ? 'bg-amber-400 text-royal-950'
                  : 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30'
              }`}
            >
              {isOffline ? 'Offline' : 'Online'}
            </button>
          </div>
          {user.role !== 'AUDITOR' && pendingSyncCount > 0 && (
            <button
              type="button"
              disabled={isOffline || isSyncing}
              onClick={onTriggerSync}
              className="w-full py-1.5 px-2.5 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 bg-white/10 hover:bg-white/20 disabled:opacity-45 disabled:cursor-not-allowed text-white transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? t('Inasawazisha...', 'Syncing...') : t('Sawazisha Sasa', 'Sync Now')}</span>
            </button>
          )}
        </div>

        {/* User Profile & Admin Footer */}
        <div className="px-4 py-3.5 border-t border-white/10 bg-royal-950 space-y-2.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {user.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.name}
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-xl object-cover border border-amber-400/40 shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-xl bg-amber-400 text-royal-950 font-display font-bold text-xs flex items-center justify-center shrink-0">
                {user.name.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white truncate">
                {user.name}
              </div>
              <div className="text-[11px] text-amber-300 font-medium truncate">
                {user.role.replace('_', ' ')} · {user.businessName || user.branchName}
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              {onOpenAdmin && (
                <button
                  type="button"
                  onClick={() => onOpenAdmin('DEVICES')}
                  title={t('Fingerprint, Vifaa & Usalama', 'Fingerprint, Devices & Security')}
                  className="flex-1 py-1.5 px-2 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-medium text-blue-100 flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Fingerprint className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <span>{t('Fingerprint / Usalama', 'Biometrics / Security')}</span>
                </button>
              )}
              {onOpenAdmin && user.role === 'OWNER' && (
                <button
                  type="button"
                  onClick={() => onOpenAdmin('STAFF')}
                  title={t('Wafanyakazi & Backups', 'Staff, Fleet & Backups')}
                  className="flex-1 py-1.5 px-2 rounded-lg bg-amber-400/15 border border-amber-400/30 hover:bg-amber-400/25 text-[11px] font-semibold text-amber-200 flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Database className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <span>{t('Admin', 'Admin')}</span>
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={onLogout}
              aria-label={t('Toka / Badili Akaunti', 'Sign Out')}
              className="w-full py-2 px-3 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-100 text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span>{t('Toka (Logout)', 'Sign Out')}</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div
        className={`flex-1 min-w-0 lg:pl-64 flex flex-col min-h-screen ${
          showAvalonQrModal || showPlaybookModal || sealModalOpen ? 'print:hidden' : ''
        }`}
      >
        {/* Clean Two-Row Sticky Top Bar: Pinned Logout + Left/Right Scrollable Quick Bar */}
        <header className="sticky top-0 z-20 pt-safe bg-white border-b border-amber-200/60 shadow-xs no-print">
          {/* Row 1: Primary Bar — Menu, Back, Title + Search + Always-Visible Logout */}
          <div className="h-[52px] lg:h-14 px-2.5 sm:px-4 lg:px-6 flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 overflow-hidden">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label={t('Fungua menyu', 'Open menu')}
                className="lg:hidden min-h-[38px] min-w-[38px] -ml-1 flex items-center justify-center rounded-xl text-royal-950 hover:bg-slate-100 active:bg-slate-200 cursor-pointer shrink-0"
              >
                <Menu className="w-5 h-5" />
              </button>

              {canGoBack && onGoBack && (
                <button
                  type="button"
                  onClick={onGoBack}
                  aria-label={backLabel ? t(`Rudi: ${backLabel}`, `Back to ${backLabel}`) : t('Rudi nyuma', 'Go back')}
                  title={backLabel ? t(`Rudi: ${backLabel}`, `Back to ${backLabel}`) : t('Rudi nyuma', 'Go back')}
                  className="min-h-[36px] px-2.5 flex items-center justify-center gap-1 rounded-xl bg-slate-100 hover:bg-slate-200 active:bg-slate-300 text-royal-950 border border-slate-200/80 text-xs font-bold transition-colors cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">{t('Rudi', 'Back')}</span>
                </button>
              )}

              <div className="lg:hidden flex items-center gap-1.5 min-w-0 overflow-hidden">
                <BrandMark variant="dark" compact title="AVALON" />
                <span className="text-slate-300 text-xs shrink-0" aria-hidden="true">/</span>
                <span className="font-display font-bold text-xs text-royal-950 truncate">
                  {compactMobileTitle}
                </span>
              </div>

              <div className="hidden lg:flex items-center gap-2 text-sm min-w-0 flex-1 overflow-hidden">
                <span className="font-display font-bold text-royal-950 truncate min-w-0">
                  {headerPageTitle}
                </span>
                <span className="text-slate-300 shrink-0" aria-hidden="true">·</span>
                <span
                  className={`text-xs font-semibold whitespace-nowrap shrink-0 ${
                    demoModeAllowed ? 'text-amber-700' : 'text-emerald-700'
                  }`}
                >
                  {demoModeAllowed ? 'Demo' : 'Live'}
                </span>
                {user.role === 'AUDITOR' && (
                  <span className="inline-flex items-center gap-1 text-xs text-emerald-700 font-semibold whitespace-nowrap shrink-0">
                    <Eye className="w-3.5 h-3.5" />
                    Read-only
                  </span>
                )}
              </div>
            </div>

            {/* Pinned Right Actions: Always clearly visible on every screen */}
            <div className="flex items-center gap-1.5 shrink-0">
              {onOpenSearch && (
                <button
                  type="button"
                  onClick={onOpenSearch}
                  aria-label={t('Tafuta kwenye AVALON', 'Search AVALON')}
                  title={t('Tafuta bidhaa, mteja, muamala, risiti... (Ctrl+K)', 'Search products, customers, transactions... (Ctrl+K)')}
                  className="min-h-[38px] lg:min-h-[36px] px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-royal-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Search className="w-4 h-4 lg:w-3.5 lg:h-3.5 text-royal-900 shrink-0" />
                  <span className="hidden sm:inline">{t('Tafuta', 'Search')}</span>
                </button>
              )}

              <button
                type="button"
                onClick={onLogout}
                aria-label={t('Toka / Logout', 'Sign Out')}
                title={t('Toka kwenye akaunti (Logout)', 'Sign out of account')}
                className="min-h-[38px] lg:min-h-[36px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 active:bg-rose-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <LogOut className="w-4 h-4 lg:w-3.5 lg:h-3.5 shrink-0" />
                <span>{t('Toka', 'Logout')}</span>
              </button>
            </div>
          </div>

          {/* Row 2: Horizontally Scrollable Controls & Quick Actions Ribbon (Left <-> Right) */}
          <div className="border-t border-slate-100 bg-slate-50/95 px-1 sm:px-2.5 lg:px-4 pt-1 pb-1.5 flex items-center gap-1">
            <button
              type="button"
              onClick={() => scrollTopRibbon('left')}
              disabled={!canScrollLeft}
              aria-label={t('Sogeza kushoto', 'Scroll left')}
              title={t('Sogeza kushoto', 'Scroll left')}
              className={`flex w-8 h-8 rounded-lg items-center justify-center border transition-colors shrink-0 ${
                canScrollLeft
                  ? 'border-slate-300 bg-white text-royal-950 hover:bg-amber-50 hover:border-amber-300 cursor-pointer shadow-xs'
                  : 'border-transparent bg-transparent text-slate-300 cursor-default'
              }`}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div
              ref={topRibbonRef}
              onMouseDown={handleRibbonMouseDown}
              onMouseMove={handleRibbonMouseMove}
              onMouseUp={handleRibbonMouseUpOrLeave}
              onMouseLeave={handleRibbonMouseUpOrLeave}
              onClickCapture={handleRibbonClickCapture}
              className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto ribbon-scrollbar touch-pan-x py-1 px-0.5 select-none"
            >
              {activeModule === 'MONEY_SERVICES' && canSelectAllMoneyBranches && (
                <select
                  aria-label="Filter active branch"
                  value={selectedBranchId}
                  onChange={(e) => onSelectBranch(e.target.value)}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold cursor-pointer shrink-0"
                >
                  <option value="ALL">
                    {t('Matawi Yote', 'All Branches')} ({branches.length})
                  </option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              )}

              {activeModule === 'BUSINESS_MANAGEMENT' && canSelectBusiness && (
                <select
                  aria-label="Select business"
                  value={activeBusiness?.id || ''}
                  onChange={(e) => onSelectBusiness(e.target.value)}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-royal-950 text-xs font-bold cursor-pointer shrink-0"
                >
                  {businesses.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              )}

              {activeModule === 'BUSINESS_MANAGEMENT' && canSelectAllBizBranches && (
                <select
                  aria-label="Select business store"
                  value={selectedBizBranchId}
                  onChange={(e) => onSelectBizBranch(e.target.value)}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold cursor-pointer shrink-0"
                >
                  <option value="ALL">
                    {t('Maduka Yote', 'All Stores')} ({scopedBizBranches.length})
                  </option>
                  {scopedBizBranches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              )}

              {activeModule === 'MONEY_SERVICES' &&
                user.role !== 'AUDITOR' &&
                activeRoute !== 'RECORD' && (
                  <button
                    type="button"
                    onClick={() => onNavigate('RECORD')}
                    className="h-8 px-3 rounded-lg bg-gradient-to-r from-royal-950 to-royal-900 hover:from-royal-900 hover:to-royal-800 text-white border border-amber-400/40 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <PlusCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>{t('Muamala Mpya', 'Record Transaction')}</span>
                  </button>
                )}

              {activeModule === 'BUSINESS_MANAGEMENT' &&
                user.role !== 'AUDITOR' &&
                activeBizRoute !== 'POS' && (
                  <button
                    type="button"
                    onClick={() => onNavigateBiz('POS')}
                    className="h-8 px-3 rounded-lg bg-gradient-to-r from-royal-950 to-royal-900 hover:from-royal-900 hover:to-royal-800 text-white border border-amber-400/40 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <ShoppingCart className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>{t('Fungua POS', 'Open POS Register')}</span>
                  </button>
                )}

              {user.role === 'OWNER' && activeModule !== 'AVALON_PAY_BLUEPRINT' && (
                <button
                  type="button"
                  onClick={() => onSelectModule('AVALON_PAY_BLUEPRINT')}
                  className="h-8 px-2.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-royal-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  <span>{t('Avalon Pay & Akaunti', 'Avalon Pay & Accounts')}</span>
                </button>
              )}

              <button
                type="button"
                onClick={openAvalonQrModal}
                title={t('Fungua QR Code ya kuingia Avalon moja kwa moja', 'Open direct Avalon QR Code')}
                className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-royal-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <QrCode className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                <span>{t('QR ya Avalon', 'Avalon QR')}</span>
              </button>

              {onOpenCalculator && (
                <button
                  type="button"
                  onClick={onOpenCalculator}
                  title={t('Kikokotoo cha Kisasa (Alt+C)', 'AVALON Pro Calculator (Alt+C)')}
                  className="h-8 px-2.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-royal-950 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Calculator className="w-3.5 h-3.5 text-royal-900 shrink-0" />
                  <span>{t('Kikokotoo', 'Calculator')}</span>
                </button>
              )}

              <div className="shrink-0">
                <AvalonAnthemControl variant="header" />
              </div>

              <button
                type="button"
                onClick={onToggleOffline}
                aria-label={isOffline ? 'Offline mode' : 'Online mode'}
                className={`h-8 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  isOffline
                    ? 'bg-amber-50 border-amber-300 text-amber-900'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {isOffline ? (
                  <WifiOff className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                ) : (
                  <Wifi className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                )}
                <span>{isOffline ? 'Offline' : 'Online'}</span>
                {(pendingSyncCount > 0 || failedSyncCount > 0) && (
                  <span className="font-mono text-[11px] tabular-nums text-amber-800">
                    {pendingSyncCount}
                    {failedSyncCount > 0 ? `/${failedSyncCount}!` : ''}
                  </span>
                )}
              </button>

              <div className="shrink-0">
                <LanguageToggle compact />
              </div>

              <div className="shrink-0">
                <PWAInstallButton compact />
              </div>

              {onOpenAdmin && (
                <button
                  type="button"
                  onClick={() => onOpenAdmin('DEVICES')}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>{t('Usalama', 'Security')}</span>
                </button>
              )}

              {onOpenAdmin && user.role === 'OWNER' && (
                <button
                  type="button"
                  onClick={() => onOpenAdmin('STAFF')}
                  className="h-8 px-2.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Database className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  <span>{t('Admin & Backups', 'Admin & Backups')}</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => scrollTopRibbon('right')}
              disabled={!canScrollRight}
              aria-label={t('Sogeza kulia', 'Scroll right')}
              title={t('Sogeza kulia', 'Scroll right')}
              className={`flex w-8 h-8 rounded-lg items-center justify-center border transition-colors shrink-0 ${
                canScrollRight
                  ? 'border-slate-300 bg-white text-royal-950 hover:bg-amber-50 hover:border-amber-300 cursor-pointer shadow-xs'
                  : 'border-transparent bg-transparent text-slate-300 cursor-default'
              }`}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Slim Desktop Notice Banner / Mobile Pending Sync Alert */}
        <div
          className={`${
            pendingSyncCount > 0 || failedSyncCount > 0 ? 'flex' : 'hidden lg:flex'
          } border-b px-4 lg:px-8 py-1.5 text-xs flex-wrap items-center justify-between gap-2 no-print ${
            demoModeAllowed
              ? 'bg-amber-50 border-amber-200/80 text-amber-950'
              : 'bg-slate-50 border-slate-200 text-slate-600'
          }`}
        >
          <span className="hidden lg:inline">
            {demoModeAllowed ? (
              <>
                <strong>DEMO:</strong> Local SQLite via Express API. Agency floats and POS drawers are strictly separated.
              </>
            ) : (
              <>
                <strong>LIVE:</strong> Encrypted SQLite persistence active. Agency floats and POS drawers are strictly separated.
              </>
            )}
          </span>
          <div className="flex items-center gap-3">
            {pendingSyncCount > 0 && !isOffline && user.role !== 'AUDITOR' && (
              <button
                type="button"
                onClick={onTriggerSync}
                disabled={isSyncing}
                className="text-xs font-semibold text-royal-900 underline hover:text-royal-700 cursor-pointer whitespace-nowrap"
              >
                {isSyncing
                  ? t('Inasawazisha...', 'Syncing...')
                  : t(
                      `Sawazisha vitu ${pendingSyncCount}`,
                      `Sync ${pendingSyncCount} pending item${pendingSyncCount > 1 ? 's' : ''}`
                    )}
              </button>
            )}
            {failedSyncCount > 0 && (
              <span className="text-xs font-semibold text-red-700 whitespace-nowrap">
                {failedSyncCount} {t('imeshindwa kusawazisha', 'Sync Failed')}
              </span>
            )}
          </div>
        </div>

        {/* Viewport Container (extra bottom padding on mobile so fixed tab bar never covers buttons) */}
        <main className="flex-1 w-full max-w-7xl mx-auto px-3 py-4 sm:px-6 sm:py-6 lg:px-8 lg:py-7 pb-[calc(5.25rem+env(safe-area-inset-bottom,0px))] lg:pb-8">
          {children}
        </main>
      </div>

      {/* Fixed Mobile Bottom Tab Bar — Always present across ALL modules */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-gradient-to-t from-[#040e24] via-[#06183e] to-[#071942] border-t border-amber-400/25 shadow-2xl pb-safe no-print"
      >
        <div
          className={`grid h-14 items-stretch ${
            mobileTabs.length + 1 === 5
              ? 'grid-cols-5'
              : mobileTabs.length + 1 === 4
              ? 'grid-cols-4'
              : mobileTabs.length + 1 === 3
              ? 'grid-cols-3'
              : 'grid-cols-2'
          }`}
        >
          {mobileTabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={tab.onClick}
                onMouseEnter={tab.onPrefetch}
                onTouchStart={tab.onPrefetch}
                onPointerDown={tab.onPrefetch}
                className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-1 transition-colors cursor-pointer ${
                  tab.active
                    ? 'text-amber-400 font-bold'
                    : 'text-slate-400 active:text-amber-300'
                }`}
              >
                {tab.active && (
                  <span className="w-6 h-0.5 rounded-full bg-gradient-to-r from-amber-400 to-amber-300 mb-0.5 shadow-xs" aria-hidden="true" />
                )}
                <div className="relative flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                  {tab.badge && (
                    <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-amber-400 text-royal-950 font-mono font-bold text-[10px] leading-4 text-center tabular-nums">
                      {tab.badge}
                    </span>
                  )}
                </div>
                <span className="text-[10px] tracking-tight leading-none whitespace-nowrap truncate max-w-full">
                  {tab.label}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-1 transition-colors cursor-pointer ${
              mobileMenuOpen
                ? 'text-amber-400 font-bold'
                : 'text-slate-400 active:text-amber-300'
            }`}
          >
            {mobileMenuOpen && (
              <span className="w-6 h-0.5 rounded-full bg-gradient-to-r from-amber-400 to-amber-300 mb-0.5 shadow-xs" aria-hidden="true" />
            )}
            <div className="relative flex items-center justify-center">
              <Menu className="w-5 h-5" />
              {pendingCustomerOrdersCount > 0 && (
                <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white font-mono font-bold text-[10px] leading-4 text-center tabular-nums">
                  {pendingCustomerOrdersCount}
                </span>
              )}
            </div>
            <span className="text-[10px] tracking-tight leading-none whitespace-nowrap">
              {t('Menyu', 'Menu')}
            </span>
          </button>
        </div>
      </nav>

      {/* Mobile Full Navigation Drawer / Bottom Sheet */}
      {mobileMenuOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex flex-col justify-end no-print"
          role="dialog"
          aria-modal="true"
          aria-label={t('Menyu ya AVALON', 'AVALON Navigation Menu')}
        >
          <div
            className="absolute inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />

          <div className="relative bg-white rounded-t-3xl shadow-2xl max-h-[86vh] flex flex-col overflow-hidden pb-safe">
            {/* Drag Handle */}
            <div className="pt-2.5 pb-1 flex justify-center shrink-0">
              <div className="w-10 h-1.5 rounded-full bg-slate-300" />
            </div>

            {/* Sheet Header: User Card */}
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.name}
                    referrerPolicy="no-referrer"
                    className="w-10 h-10 rounded-xl object-cover border border-amber-400/60 shrink-0"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-xl bg-royal-950 text-amber-400 font-display font-bold text-sm flex items-center justify-center shrink-0">
                    {user.name.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="font-display font-bold text-sm text-royal-950 truncate">
                    {user.name}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {user.role.replace('_', ' ')} · {user.businessName || user.branchName} ·{' '}
                    <span className={demoModeAllowed ? 'text-amber-700 font-semibold' : 'text-emerald-700 font-semibold'}>
                      {demoModeAllowed ? 'Demo' : 'Live'}
                    </span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onLogout();
                  }}
                  className="min-h-[40px] px-3 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span>{t('Toka', 'Logout')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label={t('Funga menyu', 'Close menu')}
                  className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Scrollable Sheet Body */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
              {onOpenSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenSearch();
                  }}
                  className="w-full min-h-[46px] px-3.5 rounded-2xl bg-[#071942] text-amber-300 text-xs font-extrabold flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <Search className="w-4 h-4 shrink-0" />
                    <span>{t('Tafuta Bidhaa, Mteja, Muamala au Ukurasa', 'Search Products, Customers, Transactions...')}</span>
                  </span>
                </button>
              )}

              {/* All Workspace Modules Grid */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-500">
                  {t('Sehemu Kuu (Modules)', 'Workspace Modules')}
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {allModules.map((mod) => {
                    const Icon = mod.icon;
                    const active = activeModule === mod.id;
                    return (
                      <button
                        key={mod.id}
                        type="button"
                        onClick={() => handleSelectModuleClose(mod.id)}
                        className={`min-h-[52px] px-3 py-2.5 rounded-2xl border text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                          active
                            ? 'bg-royal-950 border-royal-950 text-amber-300 shadow-sm'
                            : 'bg-slate-50 border-slate-200 text-royal-950 hover:bg-slate-100'
                        }`}
                      >
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                            active ? 'bg-amber-400 text-royal-950' : 'bg-white text-royal-900 border border-slate-200'
                          }`}
                        >
                          <Icon className="w-4.5 h-4.5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold truncate">
                            {lang === 'sw' ? mod.swLabel : mod.enLabel}
                          </div>
                          {mod.badge && (
                            <div className="text-[10px] font-mono tabular-nums text-amber-600 font-bold">
                              {mod.badge} {t('inasubiri', 'pending')}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Current Module Full Sub-Pages */}
              {activeModule === 'MONEY_SERVICES' && (
                <div className="space-y-2 pt-3 border-t border-slate-100">
                  <div className="text-xs font-bold text-slate-500">
                    {t('Kurasa za Wakala wa Fedha', 'Money Services Pages')}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {allowedMoneyNav.map((item) => {
                      const Icon = item.icon;
                      const active = activeRoute === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleNavigateMoneyClose(item.id)}
                          className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors ${
                            active
                              ? 'bg-amber-100 border-amber-400 text-royal-950 font-bold'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0 text-royal-900" />
                          <span className="truncate">{lang === 'sw' ? item.swLabel : item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {activeModule === 'BUSINESS_MANAGEMENT' && (
                <div className="space-y-2 pt-3 border-t border-slate-100">
                  <div className="text-xs font-bold text-slate-500">
                    {t('Kurasa za Biashara & POS', 'Business & POS Pages')}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {allowedBizNav.map((item) => {
                      const Icon = item.icon;
                      const active = activeBizRoute === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleNavigateBizClose(item.id)}
                          onMouseEnter={() => prefetchBizRoute(item.id)}
                          onTouchStart={() => prefetchBizRoute(item.id)}
                          className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors ${
                            active
                              ? 'bg-amber-100 border-amber-400 text-royal-950 font-bold'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0 text-royal-900" />
                          <span className="truncate">{lang === 'sw' ? item.swLabel : item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Settings, Sync, Security & Install */}
              <div className="space-y-2.5 pt-3 border-t border-slate-100">
                <div className="text-xs font-bold text-slate-500">
                  {t('Mipangilio & Usalama', 'Settings & Tools')}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-3 rounded-2xl border border-slate-200">
                  <LanguageToggle />
                  <PWAInstallButton compact />
                </div>

                <AvalonAnthemControl variant="card" />

                {onOpenCalculator && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onOpenCalculator();
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-xs font-bold text-royal-950 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Calculator className="w-4 h-4 text-royal-900" />
                      <span>{t('AVALON Pro Calculator (Miamala & Vifaa)', 'AVALON Pro Calculator')}</span>
                    </span>
                    <span className="text-[11px] font-semibold text-amber-800">{t('Fungua', 'Open')}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    openAvalonQrModal();
                  }}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-xs font-bold text-royal-950 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <QrCode className="w-4 h-4 text-amber-700" />
                    <span>{t('QR Code ya Moja kwa Moja (AVALON)', 'Direct Avalon QR Code')}</span>
                  </span>
                  <span className="text-[11px] font-semibold text-amber-800">{t('Scan / Pakua', 'Scan / Save')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    openPlaybookModal();
                  }}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-bold text-royal-950 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-[#071942]" />
                    <span>{t('Mwongozo & Siri za Biashara (20M PDF)', '20M Business Playbook & Secrets')}</span>
                  </span>
                  <span className="text-[11px] font-semibold text-amber-700">PDF</span>
                </button>

                {user.role === 'OWNER' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setSealModalOpen(true);
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-amber-300/80 text-xs font-bold text-royal-950 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Stamp className="w-4 h-4 text-amber-700" />
                      <span>{t('Muhuri Rasmi wa AVALON', 'AVALON Official Seal')}</span>
                    </span>
                    <span className="text-[11px] font-semibold text-amber-700">PNG / SVG</span>
                  </button>
                )}

                {onOpenAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onOpenAdmin('DEVICES');
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-royal-950 hover:bg-royal-900 border border-amber-400/40 text-xs font-bold text-amber-300 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Fingerprint className="w-4 h-4 text-amber-400" />
                      <span>{t('Sajili Fingerprint / Face ID', 'Register Fingerprint / Face ID')}</span>
                    </span>
                    <span className="text-[11px] font-semibold text-amber-200">{t('Usalama', 'Biometrics')}</span>
                  </button>
                )}

                {user.role !== 'AUDITOR' && (
                  <button
                    type="button"
                    disabled={isOffline || pendingSyncCount === 0 || isSyncing}
                    onClick={() => {
                      onTriggerSync();
                      setMobileMenuOpen(false);
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-xs font-bold text-royal-950 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
                      <span>{t('Sawazisha Foleni (Sync Queue)', 'Sync Pending Queue')}</span>
                    </span>
                    <span className="font-mono tabular-nums">{pendingSyncCount}</span>
                  </button>
                )}

                {onOpenAdmin && (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        onOpenAdmin('DEVICES');
                      }}
                      className="min-h-[44px] px-3 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-bold text-royal-950 flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>{t('Vifaa & Usalama', 'Security')}</span>
                    </button>
                    {user.role === 'OWNER' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMobileMenuOpen(false);
                          onOpenAdmin('STAFF');
                        }}
                        className="min-h-[44px] px-3 rounded-xl bg-amber-50 border border-amber-300 hover:bg-amber-100 text-xs font-bold text-amber-950 flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Database className="w-4 h-4 text-amber-700 shrink-0" />
                        <span>{t('Admin & Backups', 'Admin & Backups')}</span>
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onLogout();
                  }}
                  className="w-full min-h-[46px] px-4 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>{t('Toka / Badili Akaunti', 'Switch / Sign Out')}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showAvalonQrModal && (
        <AvalonQrShareModal
          onClose={closeAvalonQrModal}
          businessName={activeBusiness?.name || 'AVALON INVESTMENT'}
        />
      )}
      <AvalonBusinessPlaybookModal
        isOpen={showPlaybookModal}
        onClose={closePlaybookModal}
      />
      {user.role === 'OWNER' && (
        <AvalonSealModal
          isOpen={sealModalOpen}
          onClose={() => setSealModalOpen(false)}
          canRevealHiddenKey={user.role === 'OWNER'}
          authFetch={authFetch}
        />
      )}
    </div>
  );
};
