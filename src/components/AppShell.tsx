import React from 'react';
import {
  BarChart3,
  Boxes,
  Building2,
  ClipboardList,
  Clock,
  Database,
  Eye,
  FileSpreadsheet,
  Layers,
  LayoutDashboard,
  LogOut,
  Mail,
  Navigation,
  Package,
  PlusCircle,
  RefreshCw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Store,
  Trophy,
  Users,
  Wallet,
  Wifi,
  WifiOff,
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
  onOpenAdmin?: (tab: 'DEVICES' | 'STAFF' | 'FLEET' | 'BACKUPS') => void;
  onLogout: () => void;
  demoModeAllowed?: boolean;
  outboxPendingCount?: number;
  children: React.ReactNode;
}

interface MoneyNavItem {
  id: AppRoute;
  label: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: Array<UserAccount['role']>;
}

const MONEY_NAV_ITEMS: MoneyNavItem[] = [
  {
    id: 'DASHBOARD',
    label: 'Dashboard',
    mobileLabel: 'Home',
    icon: LayoutDashboard,
    roles: ['OWNER', 'MANAGER', 'CASHIER', 'AUDITOR'],
  },
  {
    id: 'RECORD',
    label: 'New Transaction',
    mobileLabel: 'New Tx',
    icon: PlusCircle,
    roles: ['OWNER', 'MANAGER', 'CASHIER'],
  },
  {
    id: 'LEDGER',
    label: 'Transactions',
    mobileLabel: 'Ledger',
    icon: ClipboardList,
    roles: ['OWNER', 'MANAGER', 'CASHIER', 'AUDITOR'],
  },
  {
    id: 'FLOATS',
    label: 'Cash & Floats',
    mobileLabel: 'Floats',
    icon: Wallet,
    roles: ['OWNER', 'MANAGER', 'CASHIER', 'AUDITOR'],
  },
  {
    id: 'REPORTS',
    label: 'Reports & Recon',
    mobileLabel: 'Reports',
    icon: FileSpreadsheet,
    roles: ['OWNER', 'MANAGER', 'CASHIER', 'AUDITOR'],
  },
  {
    id: 'BRANCHES',
    label: 'Branches',
    mobileLabel: 'Branches',
    icon: Building2,
    roles: ['OWNER', 'MANAGER', 'AUDITOR'],
  },
  {
    id: 'AUDIT',
    label: 'Audit Logs',
    mobileLabel: 'Audit',
    icon: ShieldAlert,
    roles: ['OWNER', 'MANAGER', 'AUDITOR'],
  },
];

interface BizNavItem {
  id: BusinessRoute;
  label: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  isAllowed: (user: UserAccount) => boolean;
}

const BIZ_NAV_ITEMS: BizNavItem[] = [
  {
    id: 'BIZ_DASHBOARD',
    label: 'Business Dashboard',
    mobileLabel: 'Home',
    icon: LayoutDashboard,
    isAllowed: () => true,
  },
  {
    id: 'POS',
    label: 'POS Register',
    mobileLabel: 'POS',
    icon: ShoppingCart,
    isAllowed: (u) => u.role !== 'AUDITOR' && (u.permissions?.canProcessPosSales ?? true),
  },
  {
    id: 'PRODUCTS',
    label: 'Products & Prices',
    mobileLabel: 'Products',
    icon: Package,
    isAllowed: () => true,
  },
  {
    id: 'INVENTORY',
    label: 'Inventory & Transfers',
    mobileLabel: 'Stock',
    icon: Boxes,
    isAllowed: () => true,
  },
  {
    id: 'PURCHASES',
    label: 'Purchases & Suppliers',
    mobileLabel: 'POs',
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
    mobileLabel: 'Loyalty',
    icon: Users,
    isAllowed: () => true,
  },
  {
    id: 'STAFF_SHIFTS',
    label: 'Shifts, Staff & Expenses',
    mobileLabel: 'Shifts',
    icon: Clock,
    isAllowed: () => true,
  },
  {
    id: 'BIZ_REPORTS',
    label: 'Business Reports',
    mobileLabel: 'Reports',
    icon: BarChart3,
    isAllowed: () => true,
  },
  {
    id: 'BIZ_SETTINGS',
    label: 'Stores & Settings',
    mobileLabel: 'Settings',
    icon: Settings2,
    isAllowed: (u) =>
      u.role === 'OWNER' || u.role === 'BUSINESS_MANAGER' || u.role === 'AUDITOR',
  },
];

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
  children,
}) => {
  const { t } = useLanguage();
  const hasMoneyAccess =
    user.moduleAccess !== 'BUSINESS' && user.role !== 'BUSINESS_MANAGER';
  const hasBizAccess =
    user.moduleAccess === 'BOTH' ||
    user.moduleAccess === 'BUSINESS' ||
    user.role === 'OWNER' ||
    user.role === 'BUSINESS_MANAGER';
  const canSeeConsolidated =
    user.role === 'OWNER' ||
    (user.role === 'AUDITOR' && user.moduleAccess === 'BOTH');

  const allowedMoneyNav = MONEY_NAV_ITEMS.filter((item) =>
    item.roles.includes(user.role)
  );
  const allowedBizNav = BIZ_NAV_ITEMS.filter((item) => item.isAllowed(user));

  const mobileBottomNav =
    activeModule === 'MONEY_SERVICES'
      ? allowedMoneyNav.slice(0, 5)
      : activeModule === 'BUSINESS_MANAGEMENT'
      ? allowedBizNav.slice(0, 5)
      : [];

  const overflowMoneyNav = allowedMoneyNav.slice(5);
  const overflowBizNav = allowedBizNav.slice(5);

  const canSelectAllMoneyBranches =
    user.role === 'OWNER' || user.role === 'AUDITOR';
  const canSelectBusiness =
    (user.role === 'OWNER' || (user.role === 'AUDITOR' && user.moduleAccess === 'BOTH')) &&
    businesses.length > 0;
  const canSelectAllBizBranches =
    user.role === 'OWNER' || user.role === 'AUDITOR';

  const activeMoneyBranchName =
    selectedBranchId === 'ALL'
      ? 'All Branches'
      : branches.find((b) => b.id === selectedBranchId)?.name || user.branchName;

  const activeBusiness =
    businesses.find((b) => b.id === selectedBusinessId) || businesses[0];
  const scopedBizBranches = businessBranches.filter(
    (b) => !activeBusiness || b.businessId === activeBusiness.id
  );
  const activeBizBranchName =
    selectedBizBranchId === 'ALL'
      ? 'All Stores'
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
      ? 'AVALON GPS & GIS'
      : activeModule === 'SPIN_COMMUNITY'
      ? 'AVALON SPIN & JAMII'
      : activeModule === 'CUSTOMER_ORDERS'
      ? 'AVALON ODA ZA WATEJA'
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
      ? t('Bahati Nasibu (5x40s) & Ukumbi', 'Spin Lottery (5x40s) & Chat')
      : activeModule === 'CUSTOMER_ORDERS'
      ? t('Kubali & Shughulikia Oda za Duka', 'Accept & Process Store Orders')
      : activeBusiness && activeModule === 'BUSINESS_MANAGEMENT'
      ? activeBusiness.name
      : 'Money Services & Multi-Business';

  const headerPageTitle =
    activeModule === 'OWNER_CONSOLIDATED'
      ? 'Group Executive Overview'
      : activeModule === 'HOTSPOT_WIFI'
      ? 'Wi-Fi & Hotspot Billing'
      : activeModule === 'MESSAGING_CENTER'
      ? 'Kituo cha Ujumbe & Risiti'
      : activeModule === 'GPS_CENTER'
      ? t('Kituo cha GPS & Ramani (GIS)', 'Live GPS & GIS Center')
      : activeModule === 'SPIN_COMMUNITY'
      ? t('Bahati Nasibu (Spin) & Ukumbi wa Wateja', 'Spin Lottery & Customer Community')
      : activeModule === 'CUSTOMER_ORDERS'
      ? t('Oda za Wateja (Placed Orders)', 'Customer Orders (Placed Orders)')
      : activeModule === 'MONEY_SERVICES'
      ? allowedMoneyNav.find((n) => n.id === activeRoute)?.label || 'Money Services'
      : allowedBizNav.find((n) => n.id === activeBizRoute)?.label ||
        'Business Management';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Desktop Sidebar (Royal Blue) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 lg:overflow-y-auto bg-royal-950 text-white z-30 no-print">
        <div className="px-5 py-5 border-b border-white/10 shrink-0">
          <BrandMark
            variant="light"
            title={brandTitle}
            subtitle={brandSubtitle}
          />
        </div>

        {/* Module Switcher */}
        <div className="px-3 pt-4 pb-2 border-b border-white/10 space-y-1 shrink-0">
          <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-blue-300/75">
            Workspace Module
          </div>
          {canSeeConsolidated && (
            <button
              type="button"
              onClick={() => onSelectModule('OWNER_CONSOLIDATED')}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                activeModule === 'OWNER_CONSOLIDATED'
                  ? 'bg-amber-400 text-royal-950'
                  : 'text-blue-100 hover:bg-white/10'
              }`}
            >
              <Layers className="w-4 h-4 shrink-0" />
              <span>{t('Muhtasari Mkuu', 'Executive Overview')}</span>
            </button>
          )}
          {hasMoneyAccess && (
            <button
              type="button"
              onClick={() => onSelectModule('MONEY_SERVICES')}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                activeModule === 'MONEY_SERVICES'
                  ? 'bg-amber-400 text-royal-950'
                  : 'text-blue-100 hover:bg-white/10'
              }`}
            >
              <Wallet className="w-4 h-4 shrink-0" />
              <span>{t('Wakala wa Fedha', 'Money Services')}</span>
            </button>
          )}
          {hasBizAccess && (
            <button
              type="button"
              onClick={() => onSelectModule('BUSINESS_MANAGEMENT')}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                activeModule === 'BUSINESS_MANAGEMENT'
                  ? 'bg-amber-400 text-royal-950'
                  : 'text-blue-100 hover:bg-white/10'
              }`}
            >
              <Store className="w-4 h-4 shrink-0" />
              <span>{t('Biashara & POS', 'Business & POS')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onSelectModule('HOTSPOT_WIFI')}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
              activeModule === 'HOTSPOT_WIFI'
                ? 'bg-amber-400 text-royal-950'
                : 'text-blue-100 hover:bg-white/10'
            }`}
          >
            <Wifi className="w-4 h-4 shrink-0" />
            <span>{t('Wi-Fi & Hotspot', 'Wi-Fi Hotspot')}</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectModule('GPS_CENTER')}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
              activeModule === 'GPS_CENTER'
                ? 'bg-amber-400 text-royal-950'
                : 'text-blue-100 hover:bg-white/10'
            }`}
          >
            <Navigation className="w-4 h-4 shrink-0" />
            <span>{t('GPS & Ramani (GIS)', 'GPS & Live Map')}</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectModule('MESSAGING_CENTER')}
            className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
              activeModule === 'MESSAGING_CENTER'
                ? 'bg-amber-400 text-royal-950'
                : 'text-blue-100 hover:bg-white/10'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Mail className="w-4 h-4 shrink-0" />
              <span>{t('Ujumbe & Risiti', 'Messages & Outbox')}</span>
            </span>
            {outboxPendingCount > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded font-mono text-[10px] tabular-nums ${
                  activeModule === 'MESSAGING_CENTER'
                    ? 'bg-royal-950 text-amber-300'
                    : 'bg-amber-400 text-royal-950'
                }`}
              >
                {outboxPendingCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => onSelectModule('SPIN_COMMUNITY')}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
              activeModule === 'SPIN_COMMUNITY'
                ? 'bg-amber-400 text-royal-950'
                : 'text-blue-100 hover:bg-white/10'
            }`}
          >
            <Trophy className="w-4 h-4 shrink-0" />
            <span>{t('Bahati Nasibu (Spin)', 'Spin Lottery & Chat')}</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectModule('CUSTOMER_ORDERS')}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
              activeModule === 'CUSTOMER_ORDERS'
                ? 'bg-amber-400 text-royal-950'
                : 'text-blue-100 hover:bg-white/10'
            }`}
          >
            <ShoppingBag className="w-4 h-4 shrink-0" />
            <span>{t('Oda za Wateja', 'Customer Orders')}</span>
          </button>
        </div>

        {/* Active Module Navigation */}
        <nav
          className="flex-1 min-h-[120px] px-3 py-4 space-y-1 overflow-y-auto"
          aria-label="Primary Navigation"
        >
          {activeModule === 'MONEY_SERVICES' &&
            allowedMoneyNav.map((item) => {
              const Icon = item.icon;
              const active = activeRoute === item.id;
              const navLabel =
                item.id === 'DASHBOARD'
                  ? t('Dashibodi', 'Dashboard')
                  : item.id === 'RECORD'
                  ? t('Muamala Mpya', 'New Transaction')
                  : item.id === 'LEDGER'
                  ? t('Miamala (Ledger)', 'Transactions')
                  : item.id === 'FLOATS'
                  ? t('Cash & Float', 'Cash & Floats')
                  : item.id === 'REPORTS'
                  ? t('Ripoti & Hesabu', 'Reports & Recon')
                  : item.id === 'BRANCHES'
                  ? t('Matawi', 'Branches')
                  : t('Kumbukumbu (Audit)', 'Audit Logs');
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-amber-400 text-royal-950 font-semibold shadow-xs'
                      : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{navLabel}</span>
                </button>
              );
            })}

          {activeModule === 'BUSINESS_MANAGEMENT' &&
            allowedBizNav.map((item) => {
              const Icon = item.icon;
              const active = activeBizRoute === item.id;
              const bizLabel =
                item.id === 'BIZ_DASHBOARD'
                  ? t('Dashibodi ya Biashara', 'Business Dashboard')
                  : item.id === 'POS'
                  ? t('Keshia (POS Register)', 'POS Register')
                  : item.id === 'PRODUCTS'
                  ? t('Bidhaa & Bei', 'Products & Prices')
                  : item.id === 'INVENTORY'
                  ? t('Stoki & Uhamisho', 'Inventory & Transfers')
                  : item.id === 'PURCHASES'
                  ? t('Manunuzi & Wasambazaji', 'Purchases & Suppliers')
                  : item.id === 'CUSTOMERS'
                  ? t('Wateja & Pointi', 'Customers & Loyalty')
                  : item.id === 'STAFF_SHIFTS'
                  ? t('Zamu, Wafanyakazi & Matumizi', 'Shifts, Staff & Expenses')
                  : item.id === 'BIZ_REPORTS'
                  ? t('Ripoti za Biashara', 'Business Reports')
                  : t('Maduka & Mipangilio', 'Stores & Settings');
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigateBiz(item.id)}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-amber-400 text-royal-950 font-semibold shadow-xs'
                      : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{bizLabel}</span>
                </button>
              );
            })}

          {activeModule === 'OWNER_CONSOLIDATED' && (
            <div className="px-2 space-y-2">
              <div className="text-[11px] text-blue-200/80 leading-relaxed">
                Viewing consolidated metrics across Money Services and all{' '}
                {businesses.length} independent businesses.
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
                  className="w-full text-left px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-xs text-blue-100 flex items-center justify-between cursor-pointer"
                >
                  <span className="truncate font-medium">{biz.name}</span>
                  <span className="font-mono text-[10px] text-amber-300">
                    {biz.code.replace('BIZ-', '')}
                  </span>
                </button>
              ))}
            </div>
          )}

          {activeModule === 'HOTSPOT_WIFI' && (
            <div className="px-2 space-y-2 text-[11px] text-blue-200/85 leading-relaxed">
              <p>
                Dhibiti wateja wa Wi-Fi Hotspot, router zako zote (MikroTik, OpenWrt, CPE), vifurushi vya muda, na auto-disconnect timer.
              </p>
            </div>
          )}

          {activeModule === 'MESSAGING_CENTER' && (
            <div className="px-2 space-y-2 text-[11px] text-blue-200/85 leading-relaxed">
              <p>
                Mtumaji Email: <strong className="text-amber-300">avalonpossystem@gmail.com</strong>
                <br />
                Laini ya SMS/WA: <strong className="text-amber-300">0613601119</strong>
              </p>
            </div>
          )}

          {activeModule === 'GPS_CENTER' && (
            <div className="px-2 space-y-2 text-[11px] text-blue-200/85 leading-relaxed">
              <p>
                {t(
                  'Fuatilia wafanyakazi live, pima geofence za matawi, na weka pin sahihi za Wi-Fi routers kupitia Setilaiti.',
                  'Track live staff locations, branch geofences, and pin Wi-Fi routers with satellite precision.'
                )}
              </p>
            </div>
          )}

          {activeModule === 'SPIN_COMMUNITY' && (
            <div className="px-2 space-y-2 text-[11px] text-blue-200/85 leading-relaxed">
              <p>
                {t(
                  'Pokea malipo ya token (500 / 1,000 / 2,000 TZS), unganisha wachezaji 5, zungusha sekunde 40, kata 10% na dhibiti ukumbi wa wateja.',
                  'Verify token payments (500 / 1,000 / 2,000 TZS), fill 5-player groups, run 40s spins, deduct 10% commission, and moderate public chat.'
                )}
              </p>
            </div>
          )}

          {activeModule === 'CUSTOMER_ORDERS' && (
            <div className="px-2 space-y-2 text-[11px] text-blue-200/85 leading-relaxed">
              <p>
                {t(
                  'Ona oda mpya zilizowekwa na wateja (Pending), zikubali (Accept & SMS), kisha thibitisha malipo (Lipa Dukani au Benki/Simu) na ukamilishe oda.',
                  'View newly placed customer orders (Pending), accept them with SMS, then confirm payment (Pay at Store or Bank/Mobile) and process.'
                )}
              </p>
            </div>
          )}
        </nav>

        {/* Offline-First Queue Panel */}
        <div className="px-4 py-3.5 mx-3 mb-3 rounded-xl bg-royal-900/90 border border-white/10 space-y-2.5 shrink-0">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-blue-100">Connection Mode</span>
            <button
              type="button"
              onClick={onToggleOffline}
              className={`px-2 py-0.5 rounded font-medium text-[11px] cursor-pointer transition-colors ${
                isOffline
                  ? 'bg-amber-400 text-royal-950'
                  : 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30'
              }`}
            >
              {isOffline ? 'Offline' : 'Online'}
            </button>
          </div>

          <div className="text-[11px] text-blue-200/80 space-y-1 tabular-nums">
            <div className="flex items-center justify-between">
              <span>Pending Sync</span>
              <span className="font-mono font-semibold text-white">
                {pendingSyncCount}
              </span>
            </div>
            {failedSyncCount > 0 && (
              <div className="flex items-center justify-between text-red-300">
                <span>Sync Failed</span>
                <span className="font-mono font-semibold">
                  {failedSyncCount}
                </span>
              </div>
            )}
          </div>

          {user.role !== 'AUDITOR' && (
            <button
              type="button"
              disabled={isOffline || pendingSyncCount === 0 || isSyncing}
              onClick={onTriggerSync}
              className="w-full py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 bg-white/10 hover:bg-white/20 disabled:opacity-45 disabled:cursor-not-allowed text-white transition-colors cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
              />
              <span>{isSyncing ? 'Syncing Queue...' : 'Sync Queue Now'}</span>
            </button>
          )}
        </div>

        {/* User Profile & Logout */}
        <div className="p-4 border-t border-white/10 bg-royal-950 space-y-2.5 shrink-0">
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
              <div className="text-[11px] font-mono text-blue-200/70 truncate mt-0.5">
                Device: {user.deviceId}
              </div>
            </div>
          </div>

          {onOpenAdmin && (
            <div className="grid grid-cols-1 gap-1.5">
              <button
                type="button"
                onClick={() => onOpenAdmin('DEVICES')}
                className="w-full py-1.5 px-3 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-blue-100 flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-amber-300" />
                <span>Devices &amp; Security</span>
              </button>
              {user.role === 'OWNER' && (
                <button
                  type="button"
                  onClick={() => onOpenAdmin('STAFF')}
                  className="w-full py-1.5 px-3 rounded-lg bg-amber-400/15 border border-amber-400/30 hover:bg-amber-400/25 text-xs font-semibold text-amber-200 flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Database className="w-3.5 h-3.5 text-amber-300" />
                  <span>Staff, Fleet &amp; Backups</span>
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={onLogout}
            className="w-full py-2 px-3 rounded-lg border border-white/15 hover:bg-white/10 text-xs font-medium text-blue-100 flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Switch / Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 lg:pl-64 flex flex-col min-h-screen pb-20 lg:pb-0">
        {/* Compact Sticky Top Bar */}
        <header className="sticky top-0 z-20 h-14 lg:h-16 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="lg:hidden">
              <BrandMark variant="dark" compact title={brandTitle} />
            </div>

            <div className="hidden lg:flex items-center gap-2.5 text-sm min-w-0">
              <span className="font-display font-bold text-royal-950 whitespace-nowrap">
                {headerPageTitle}
              </span>
              <span className="text-slate-300" aria-hidden="true">
                /
              </span>

              {activeModule === 'MONEY_SERVICES' && (
                <>
                  {canSelectAllMoneyBranches ? (
                    <select
                      aria-label="Filter active branch"
                      value={selectedBranchId}
                      onChange={(e) => onSelectBranch(e.target.value)}
                      className="h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 text-slate-800 text-xs font-semibold"
                    >
                      <option value="ALL">All Branches ({branches.length})</option>
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.code})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-slate-600 font-medium truncate">
                      {activeMoneyBranchName}
                    </span>
                  )}
                </>
              )}

              {activeModule === 'BUSINESS_MANAGEMENT' && (
                <>
                  {canSelectBusiness ? (
                    <select
                      aria-label="Select business"
                      value={activeBusiness?.id || ''}
                      onChange={(e) => onSelectBusiness(e.target.value)}
                      className="h-9 px-3 rounded-lg border border-slate-200 bg-royal-50 text-royal-950 text-xs font-bold"
                    >
                      {businesses.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="font-semibold text-royal-950 truncate">
                      {activeBusiness?.name}
                    </span>
                  )}

                  {canSelectAllBizBranches ? (
                    <select
                      aria-label="Select business store"
                      value={selectedBizBranchId}
                      onChange={(e) => onSelectBizBranch(e.target.value)}
                      className="h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 text-slate-800 text-xs font-semibold"
                    >
                      <option value="ALL">All Stores ({scopedBizBranches.length})</option>
                      {scopedBizBranches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.code})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-slate-600 font-medium truncate">
                      {activeBizBranchName}
                    </span>
                  )}
                </>
              )}

              {demoModeAllowed ? (
                <span className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded whitespace-nowrap">
                  DEMO DATA
                </span>
              ) : (
                <span className="text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded whitespace-nowrap">
                  LIVE PRODUCTION
                </span>
              )}
              {user.role === 'AUDITOR' && (
                <span className="text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded inline-flex items-center gap-1 whitespace-nowrap">
                  <Eye className="w-3 h-3" />
                  <span>READ-ONLY</span>
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <LanguageToggle compact />
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={onToggleOffline}
              className={`min-h-[40px] lg:min-h-[36px] px-2.5 sm:px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                isOffline
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {isOffline ? (
                <WifiOff className="w-3.5 h-3.5 text-amber-700" />
              ) : (
                <Wifi className="w-3.5 h-3.5 text-emerald-600" />
              )}
              <span className="hidden sm:inline">
                {isOffline ? 'Offline' : 'Online'}
              </span>
              {(pendingSyncCount > 0 || failedSyncCount > 0) && (
                <span className="font-mono text-[11px] text-amber-800">
                  ({pendingSyncCount}
                  {failedSyncCount > 0 ? `/${failedSyncCount}!` : ''})
                </span>
              )}
            </button>

            {activeModule === 'MONEY_SERVICES' &&
              user.role !== 'AUDITOR' &&
              activeRoute !== 'RECORD' && (
                <button
                  type="button"
                  onClick={() => onNavigate('RECORD')}
                  className="min-h-[40px] lg:min-h-[36px] px-3 sm:px-4 rounded-lg bg-royal-900 hover:bg-royal-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <PlusCircle className="w-4 h-4 text-amber-400" />
                  <span className="hidden sm:inline">Record Transaction</span>
                  <span className="sm:hidden">New Tx</span>
                </button>
              )}

            {activeModule === 'BUSINESS_MANAGEMENT' &&
              user.role !== 'AUDITOR' &&
              activeBizRoute !== 'POS' && (
                <button
                  type="button"
                  onClick={() => onNavigateBiz('POS')}
                  className="min-h-[40px] lg:min-h-[36px] px-3 sm:px-4 rounded-lg bg-royal-900 hover:bg-royal-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <ShoppingCart className="w-4 h-4 text-amber-400" />
                  <span className="hidden sm:inline">Open POS Register</span>
                  <span className="sm:hidden">POS</span>
                </button>
              )}

            <button
              type="button"
              onClick={onLogout}
              aria-label="Sign out"
              className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Mobile Secondary Context Strip (Module Switcher + Overflow Nav) */}
        <div className="lg:hidden bg-royal-950 text-white px-4 py-2 space-y-2 text-xs no-print">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-semibold truncate">
                {user.name} · {user.role.replace('_', ' ')}
              </div>
              <div className="text-blue-200/80 text-[11px] truncate">
                {activeModule === 'MONEY_SERVICES'
                  ? activeMoneyBranchName
                  : activeModule === 'BUSINESS_MANAGEMENT'
                  ? `${activeBusiness?.name || ''} · ${activeBizBranchName}`
                  : 'Group Executive Overview'}{' '}
                {demoModeAllowed ? ' · DEMO' : ' · LIVE'}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {activeModule === 'BUSINESS_MANAGEMENT' && canSelectBusiness && (
                <select
                  aria-label="Mobile select business"
                  value={activeBusiness?.id || ''}
                  onChange={(e) => onSelectBusiness(e.target.value)}
                  className="h-8 px-2 rounded-md bg-royal-900 border border-white/20 text-white text-[11px] font-medium max-w-[130px]"
                >
                  {businesses.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.code.replace('BIZ-', '')}
                    </option>
                  ))}
                </select>
              )}
              {activeModule === 'MONEY_SERVICES' && canSelectAllMoneyBranches && (
                <select
                  aria-label="Mobile select branch"
                  value={selectedBranchId}
                  onChange={(e) => onSelectBranch(e.target.value)}
                  className="h-8 px-2 rounded-md bg-royal-900 border border-white/20 text-white text-[11px] font-medium"
                >
                  <option value="ALL">All</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.code}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
              {canSeeConsolidated && (
                <button
                  type="button"
                  onClick={() => onSelectModule('OWNER_CONSOLIDATED')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap ${
                    activeModule === 'OWNER_CONSOLIDATED'
                      ? 'bg-amber-400 text-royal-950'
                      : 'bg-white/10 text-white'
                  }`}
                >
                  Overview
                </button>
              )}
              {hasMoneyAccess && (
                <button
                  type="button"
                  onClick={() => onSelectModule('MONEY_SERVICES')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap ${
                    activeModule === 'MONEY_SERVICES'
                      ? 'bg-amber-400 text-royal-950'
                      : 'bg-white/10 text-white'
                  }`}
                >
                  Money
                </button>
              )}
              {hasBizAccess && (
                <button
                  type="button"
                  onClick={() => onSelectModule('BUSINESS_MANAGEMENT')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap ${
                    activeModule === 'BUSINESS_MANAGEMENT'
                      ? 'bg-amber-400 text-royal-950'
                      : 'bg-white/10 text-white'
                  }`}
                >
                  Business POS
                </button>
              )}
              <button
                type="button"
                onClick={() => onSelectModule('HOTSPOT_WIFI')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap ${
                  activeModule === 'HOTSPOT_WIFI'
                    ? 'bg-amber-400 text-royal-950'
                    : 'bg-white/10 text-white'
                }`}
              >
                Wi-Fi Hotspot
              </button>
              <button
                type="button"
                onClick={() => onSelectModule('GPS_CENTER')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap ${
                  activeModule === 'GPS_CENTER'
                    ? 'bg-amber-400 text-royal-950'
                    : 'bg-white/10 text-white'
                }`}
              >
                GPS
              </button>
              <button
                type="button"
                onClick={() => onSelectModule('MESSAGING_CENTER')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap ${
                  activeModule === 'MESSAGING_CENTER'
                    ? 'bg-amber-400 text-royal-950'
                    : 'bg-white/10 text-white'
                }`}
              >
                Ujumbe{outboxPendingCount > 0 ? ` (${outboxPendingCount})` : ''}
              </button>
              <button
                type="button"
                onClick={() => onSelectModule('SPIN_COMMUNITY')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap ${
                  activeModule === 'SPIN_COMMUNITY'
                    ? 'bg-amber-400 text-royal-950'
                    : 'bg-white/10 text-white'
                }`}
              >
                Spin
              </button>
              <button
                type="button"
                onClick={() => onSelectModule('CUSTOMER_ORDERS')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap ${
                  activeModule === 'CUSTOMER_ORDERS'
                    ? 'bg-amber-400 text-royal-950'
                    : 'bg-white/10 text-white'
                }`}
              >
                Oda za Wateja
              </button>
              {activeModule === 'MONEY_SERVICES' &&
                overflowMoneyNav.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap ${
                      activeRoute === item.id
                        ? 'bg-amber-400 text-royal-950'
                        : 'bg-white/10 text-white'
                    }`}
                  >
                    {item.mobileLabel}
                  </button>
                ))}
              {activeModule === 'BUSINESS_MANAGEMENT' &&
                overflowBizNav.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigateBiz(item.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap ${
                      activeBizRoute === item.id
                        ? 'bg-amber-400 text-royal-950'
                        : 'bg-white/10 text-white'
                    }`}
                  >
                    {item.mobileLabel}
                  </button>
                ))}
              {onOpenAdmin && (
                <button
                  type="button"
                  onClick={() => onOpenAdmin('DEVICES')}
                  className="px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap bg-white/10 text-blue-100"
                >
                  Security
                </button>
              )}
              {onOpenAdmin && user.role === 'OWNER' && (
                <button
                  type="button"
                  onClick={() => onOpenAdmin('STAFF')}
                  className="px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap bg-amber-400/20 text-amber-200 border border-amber-400/30"
                >
                  Admin &amp; Backups
                </button>
              )}
            </div>
        </div>

        {/* Environment + Sync Banner */}
        <div
          className={`border-b px-4 lg:px-8 py-2 text-xs flex flex-wrap items-center justify-between gap-2 no-print ${
            demoModeAllowed
              ? 'bg-amber-50 border-amber-200/80 text-amber-950'
              : 'bg-slate-50 border-slate-200 text-slate-700'
          }`}
        >
          {demoModeAllowed ? (
            <span>
              <strong>DEMO ENVIRONMENT:</strong> Local SQLite persistence via Express
              API. Money Services floats and Business POS drawers are strictly
              separated. Live telco/bank APIs are not connected.
            </span>
          ) : (
            <span>
              <strong>LIVE PRODUCTION:</strong> Encrypted SQLite persistence active.
              Money Services agency floats and Business POS drawers are strictly
              separated.
            </span>
          )}
          <div className="flex items-center gap-3">
            {pendingSyncCount > 0 && !isOffline && user.role !== 'AUDITOR' && (
              <button
                type="button"
                onClick={onTriggerSync}
                disabled={isSyncing}
                className="text-xs font-semibold text-royal-900 underline hover:text-royal-700 cursor-pointer whitespace-nowrap"
              >
                {isSyncing
                  ? 'Syncing...'
                  : `Sync ${pendingSyncCount} pending item${
                      pendingSyncCount > 1 ? 's' : ''
                    }`}
              </button>
            )}
            {failedSyncCount > 0 && (
              <span className="text-xs font-semibold text-red-700 whitespace-nowrap">
                {failedSyncCount} Sync Failed — Retry inside{' '}
                {activeModule === 'MONEY_SERVICES' ? 'Ledger' : 'POS Register'}
              </span>
            )}
          </div>
        </div>

        {/* Viewport Container */}
        <main className="flex-1 w-full max-w-7xl mx-auto px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
          {children}
        </main>
      </div>

      {/* Fixed Mobile Bottom Tab Bar */}
      {mobileBottomNav.length > 0 && (
        <nav
          aria-label="Mobile Bottom Navigation"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe no-print"
        >
          <div
            className={`grid h-16 items-center ${
              mobileBottomNav.length === 5 ? 'grid-cols-5' : 'grid-cols-4'
            }`}
          >
            {mobileBottomNav.map((item) => {
              const Icon = item.icon;
              const active =
                activeModule === 'MONEY_SERVICES'
                  ? activeRoute === item.id
                  : activeBizRoute === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() =>
                    activeModule === 'MONEY_SERVICES'
                      ? onNavigate(item.id as AppRoute)
                      : onNavigateBiz(item.id as BusinessRoute)
                  }
                  className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-1 transition-colors cursor-pointer ${
                    active
                      ? 'text-royal-900 font-semibold'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <div
                    className={`px-3 py-1 rounded-full ${
                      active ? 'bg-amber-100 text-royal-950' : ''
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <span className="text-[10px] tracking-tight leading-none whitespace-nowrap">
                    {item.mobileLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
};
